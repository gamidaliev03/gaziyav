import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import type { JobState } from "@/studio/client/api";
import type { MediaAsset } from "@/media/types";
import { createEngine } from "../engine";
import { type Board, type NodeOutput, nodeSig } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks } from "../types";

beforeAll(installOpenCutWasm);
const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) as Board;
const hooks: EngineHooks = {
	board: id => boardOf(S(), id), projectId: () => S().projectId ?? "",
	setOutput: (b, n, o) => S().setOutput(n, o, b), setJob: (b, n, j) => S().setJob(n, j, b),
	setRun: (n, r) => S().setRun(n, r), deferNodeChange: (p, b, n, c) => S().deferNodeChange(p, b, n, c),
};
async function until(predicate: () => boolean) {
	for (let i = 0; i < 500; i++) {
		if (predicate()) return;
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error("Fixture did not reach delivery boundary");
}

const cases = [
	{ name: "restored Voice", kind: "voice", existing: true, mode: "buffered" },
	{ name: "restored Lipsync", kind: "lipsync", existing: true, mode: "buffered" },
	{ name: "restored Dub final lipsync", kind: "dub", existing: true, mode: "buffered" },
	{ name: "fresh accepted Voice", kind: "voice", existing: false, mode: "buffered" },
	{ name: "restored Voice abortable transport", kind: "voice", existing: true, mode: "abort" },
	{ name: "restored Voice committed import", kind: "voice", existing: true, mode: "committed" },
] as const;

for (const [i, c] of cases.entries()) test(`${c.name}: ${c.mode === "committed" ? "Stop does not roll back an import already started" : "Stop during completed result download keeps receipt for same-ID Retry"}`, async () => {
	const { studioApi } = await import("@/studio/client/api");
	const downloads = await import("@/media/download-file");
	const bridge = await import("@/studio/client/editor-bridge");
	const common = await import("../run/common");
	const { voiceRunner } = await import("../run/voice");
	const { lipsyncRunner } = await import("../run/lipsync");
	const { dubRunner } = await import("../run/dub");
	const { useFal } = await import("@/fal/client");
	const previousFal = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const project = `fixture-result-download-${i}`, receipt = `fixture-complete-job-${i}`, fileId = `fixture-result-file-${i}`;
	const kind = c.kind === "voice" ? "audio" : "video";
	const model = c.kind === "voice" ? PAID_QWEN_TTS : PAID_SYNC_3;
	const state: JobState = { id: receipt, kind: c.kind === "voice" ? "voice" : "lipsync", status: "done", startedAt: 1, cost: .01, stages: [], result: { fileId, duration: 3 } };
	const file = new File(["synthetic"], kind === "audio" ? "voice.m4a" : "dub.mp4", { type: kind === "audio" ? "audio/mp4" : "video/mp4" });
	const asset: MediaAsset = { id: "synthetic-imported-result", name: file.name, file, type: kind, duration: 3 };
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		if (!c.existing && String(input) === "/api/studio/jobs/generate-voice") return Response.json(state);
		throw new Error("Unexpected external request");
	}) as unknown as typeof globalThis.fetch);
	const quote = spyOn(studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, cached: false, account: "fixture-account" });
	const read = spyOn(studioApi, "job").mockImplementation(async id => { expect(id).toBe(receipt); return state; });
	const cancel = spyOn(studioApi, "cancel").mockResolvedValue({ cancelled: false });
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const releases: string[] = [];
	const result = (tag: string) => ({ file, release: async () => { releases.push(tag); } });
	let resolve!: (value: ReturnType<typeof result>) => void, reject!: (error: Error) => void;
	const held = new Promise<ReturnType<typeof result>>((yes, no) => { resolve = yes; reject = no; });
	let retry = false;
	const get = spyOn(downloads, "downloadMediaFile").mockImplementation(async ({ url, signal }) => {
		expect(url).toBe(`/api/studio/file/${fileId}`);
		if (retry) return result("retry");
		if (c.mode === "committed") return result("first");
		if (c.mode === "abort") signal?.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")), { once: true });
		return held; // deliberately ignores signal for the buffered-file cases
	});
	let finishImport!: (value: MediaAsset) => void;
	const committed = new Promise<MediaAsset>(resolveImport => { finishImport = resolveImport; });
	const imported = spyOn(bridge, "importToMedia").mockImplementation(async (_editor, selectedFile, owner, origin, _id, useStoredFile) => {
		expect(owner).toBe(project); expect(selectedFile).toBe(file); expect(origin).toBe("result"); expect(useStoredFile).toBe(true);
		return c.mode === "committed" ? committed : asset;
	});
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const old: NodeOutput = { type: kind, mediaId: "earlier-take", madeAt: 1, sig: "earlier" };
		const id = S().addNode(c.kind, { x: 0, y: 0 }, { params: c.kind === "voice" ? { model, text: "Synthetic text", voice: "own:vivian" } : { model, language: "en" }, output: old });
		const node = () => board().nodes.find(n => n.id === id)!;
		const makeEngine = () => createEngine({ voice: voiceRunner, lipsync: lipsyncRunner, dub: dubRunner }, hooks);
		const engine = makeEngine();
		let pending: Promise<unknown>;
		if (c.existing) {
			S().setJob(id, { api: c.kind === "voice" ? "voice" : "studio", id: receipt, startedAt: 1, sig: nodeSig(board(), id), modelId: model });
			pending = engine.reattach(board(), id);
		} else {
			const plan = engine.plan(board(), id);
			pending = engine.run(plan, await engine.priceOf(plan, board()));
		}
		await until(() => c.mode === "committed" ? imported.mock.calls.length === 1 : get.mock.calls.length === 1);
		expect(engine.running()).toContain(id);
		expect(node().job?.id).toBe(receipt);
		engine.cancel(id);
		if (c.mode === "committed") {
			finishImport(asset); await pending;
			expect(node().output?.mediaId).toBe(asset.id);
			expect(node().job).toBeUndefined();
			expect(imported).toHaveBeenCalledTimes(1);
			expect(releases).toEqual(["first"]);
			expect(fetch).not.toHaveBeenCalled();
			return;
		}
		if (c.mode === "abort") reject(new DOMException("Stopped", "AbortError"));
		else resolve(result("first"));
		await pending;
		expect(node().output).toEqual(old);
		expect(node().job).toMatchObject({ id: receipt, waitStopped: true });
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		expect(imported).not.toHaveBeenCalled();
		expect(get.mock.calls[0]?.[0].signal?.aborted).toBe(true);
		expect(releases).toEqual(c.mode === "abort" ? [] : ["first"]);
		expect(cancel).not.toHaveBeenCalled(); // the job itself was already complete
		const posts = c.existing ? 0 : 1;
		expect(fetch).toHaveBeenCalledTimes(posts);
		expect(S().flushSave()).toBe(true);
		S().unload(); S().openFor(project, JSON.parse(saved!));
		const reopened = makeEngine(), reads = read.mock.calls.length;
		retry = true;
		await reopened.reattach(board());
		expect(read).toHaveBeenCalledTimes(reads);
		expect(get).toHaveBeenCalledTimes(1);
		expect(node().output).toEqual(old);
		expect(node().job).toMatchObject({ id: receipt, waitStopped: true });
		await reopened.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(reads + 1);
		expect(get).toHaveBeenCalledTimes(2);
		expect(get.mock.calls[1]?.[0].signal?.aborted).toBe(false);
		expect(imported).toHaveBeenCalledTimes(1);
		expect(node().output?.mediaId).toBe(asset.id);
		expect(node().job).toBeUndefined();
		expect(releases).toEqual(c.mode === "abort" ? ["retry"] : ["first", "retry"]);
		expect(fetch).toHaveBeenCalledTimes(posts);
	} finally {
		resolve(result("first")); finishImport(asset); S().unload(); off(); get.mockRestore(); imported.mockRestore(); read.mockRestore(); cancel.mockRestore(); fetch.mockRestore(); quote.mockRestore(); active.mockRestore(); useFal.setState({ status: previousFal });
	}
});

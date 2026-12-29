import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import type { MediaAsset } from "@/media/types";
import type { JobState } from "@/studio/client/api";
import { createEngine } from "../engine";
import { type Board, type BoardsDoc, type NodeJob, nodeSig } from "../model";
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
	for (let i = 0; i < 400; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
	throw new Error("Fixture did not reach accepted voice status");
}

const cases = [
	{ name: "disconnected wire while the accepted voice still runs", change: "disconnect", phase: "before", status: "running" },
	{ name: "replaced source before reopening a completed voice", change: "source", phase: "before", status: "done" },
	{ name: "changed dub language before reopening a completed voice", change: "language", phase: "before", status: "done" },
	{ name: "source changed during the voice status request", change: "source", phase: "initial", status: "done" },
	{ name: "source disconnected during the voice polling request", change: "disconnect", phase: "poll", status: "running" },
	{ name: "confirmed terminal cancellation with disconnected source", change: "disconnect", phase: "before", status: "cancelled" },
] as const;

for (const [i, c] of cases.entries()) test(`Dub recovery: ${c.name}`, async () => {
	const common = await import("../run/common");
	const { dubRunner } = await import("../run/dub");
	const { studioApi } = await import("@/studio/client/api");
	const project = `fixture-dub-original-${i}`;
	const receiptId = `fixture-paid-voice-${i}`;
	const voiceFile = `fixture-voice-file-${i}`;
	const videoFile = new File(["synthetic"], "clip.mp4", { type: "video/mp4" });
	const sourceAsset: MediaAsset = { id: "original-clip", name: "clip.mp4", type: "video", file: videoFile, duration: 3 };
	const voiceState = (status: JobState["status"]): JobState => ({ id: receiptId, kind: "voice", startedAt: 1, status, stages: [], cost: 0.1, ...(status === "done" && { result: { fileId: voiceFile, made: { modelId: PAID_QWEN_TTS } } }) });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	let release!: (s: JobState) => void;
	const held = new Promise<JobState>(resolve => { release = resolve; });
	let waiting = false, retry = false, reads = 0;
	const read = spyOn(studioApi, "job").mockImplementation(async id => {
		expect(id).toBe(receiptId);
		if (retry) return voiceState("done");
		reads++;
		if ((c.phase === "initial" && reads === 1) || (c.phase === "poll" && reads === 2)) { waiting = true; return held; }
		return voiceState(c.status);
	});
	const cancel = spyOn(studioApi, "cancel").mockResolvedValue({ cancelled: false });
	const lipsync = spyOn(studioApi, "startLipsync").mockResolvedValue({ id: "fixture-second-stage", kind: "lipsync", startedAt: 2, status: "done", stages: [], cost: 0.12, result: { fileId: "fixture-dub-result" } });
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const source = spyOn(common, "assetInProject").mockImplementation(async (owner, mediaId) => { expect(owner).toBe(project); expect(mediaId).toBe("original-clip"); return sourceAsset; });
	const uploaded = spyOn(common, "studioFile").mockResolvedValue({ fileId: "original-clip-service", duration: 3, hasAudio: true, hasVideo: true });
	const sound = spyOn(common, "soundFileId").mockImplementation(async (output, ctl) => { expect(output.mediaId).toBe(voiceFile); expect(ctl.projectId).toBe(project); return { fileId: voiceFile, seconds: 3 }; });
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (id, name, _type, owner) => { expect(owner).toBe(project); return { ...sourceAsset, id, name, type: id === voiceFile ? "audio" : "video" }; });
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const sourceId = S().addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "original-clip" } });
		const old = { type: "video" as const, mediaId: "earlier-dub", madeAt: 1, sig: "earlier" };
		const id = S().addNode("dub", { x: 400, y: 0 }, { params: { language: "en", model: PAID_SYNC_3 }, output: old });
		expect(S().connect({ node: sourceId, port: "out" }, { node: id, port: "video" }).ok).toBe(true);
		const node = () => board().nodes.find(n => n.id === id)!;
		const receipt: NodeJob = { api: "voice", id: receiptId, startedAt: 1, sig: nodeSig(board(), id), modelId: PAID_QWEN_TTS, nextLipsyncModelId: PAID_SYNC_3, dubBudgetUsd: 0.3 };
		S().setJob(id, receipt);
		const change = () => {
			if (c.change === "disconnect") S().disconnect(board().edges.filter(e => e.to.node === id).map(e => e.id));
			else if (c.change === "source") S().setSource(sourceId, { from: "media", id: "different-clip" });
			else S().setParams(id, { language: "ru" });
			expect(nodeSig(board(), id)).not.toBe(receipt.sig);
		};
		const engine = createEngine({ dub: dubRunner }, hooks);
		if (c.phase === "before") { change(); await engine.reattach(board()); }
		else {
			const pending = engine.reattach(board(), id);
			await until(() => waiting);
			change();
			release(voiceState("done"));
			await pending;
		}
		expect(node().output).toEqual(old);
		expect(lipsync).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
		expect(imported).not.toHaveBeenCalled();
		if (c.status === "cancelled") {
			expect(node().job).toBeUndefined(); // verified terminal status is not an active receipt
			expect(S().runs[id]?.status).toBe("error");
			return;
		}
		expect(node().job).toEqual(receipt);
		expect(S().runs[id]).toMatchObject({ status: "error", error: expect.stringContaining("Restore the original dub inputs") });
		expect(cancel).not.toHaveBeenCalled();
		expect(S().flushSave()).toBe(true);
		expect((JSON.parse(saved!) as BoardsDoc).list.flatMap(b => b.nodes).find(n => n.id === id)?.job).toEqual(receipt);
		// Undo reconstructs the exact original input signature; the accepted voice
		// is still the same receipt and not a second paid voice dispatch.
		S().undo();
		expect(nodeSig(board(), id)).toBe(receipt.sig);
		expect(node().job).toEqual(receipt);
		const polls = read.mock.calls.length;
		retry = true;
		await engine.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(polls + 1);
		expect(read.mock.calls.every(c => c[0] === receiptId)).toBe(true);
		expect(lipsync).toHaveBeenCalledTimes(1);
		const sent = lipsync.mock.calls[0]![0];
		expect(sent.video.fileId).toBe("original-clip-service");
		expect(sent.audioFileId).toBe(voiceFile);
		expect(sent.model).toBe(PAID_SYNC_3);
		expect(sent.maxUsd!).toBeCloseTo(0.2, 8);
		expect(imported.mock.calls.map(c => c[0])).toEqual([voiceFile, "fixture-dub-result"]);
		expect(node().output).toMatchObject({ mediaId: "fixture-dub-result", costUsd: 0.22 });
		expect(node().job).toBeUndefined();
		expect(S().runs[id]?.status).toBe("done");
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		release(voiceState("done")); S().unload(); off(); read.mockRestore(); cancel.mockRestore(); lipsync.mockRestore(); active.mockRestore(); source.mockRestore(); uploaded.mockRestore(); sound.mockRestore(); imported.mockRestore(); fetch.mockRestore();
	}
});

test("Dub recovery rechecks the original input after a buffered voice download and before import", async () => {
	const common = await import("../run/common");
	const downloads = await import("@/media/download-file");
	const bridge = await import("@/studio/client/editor-bridge");
	const { dubRunner } = await import("../run/dub");
	const { studioApi } = await import("@/studio/client/api");
	const project = "fixture-dub-download-owner", receiptId = "fixture-voice-accepted", voiceFile = "fixture-voice-result", dubFile = "fixture-dub-result";
	const asset: MediaAsset = { id: "original-clip", name: "clip.mp4", type: "video", file: new File(["synthetic"], "clip.mp4"), duration: 3 };
	const read = spyOn(studioApi, "job").mockImplementation(async id => {
		expect(id).toBe(receiptId);
		return { id, kind: "voice", startedAt: 1, status: "done", stages: [], cost: 0.1, result: { fileId: voiceFile, made: { modelId: PAID_QWEN_TTS } } };
	});
	const lipsync = spyOn(studioApi, "startLipsync").mockResolvedValue({ id: "fixture-lip-accepted", kind: "lipsync", startedAt: 2, status: "done", stages: [], cost: 0.12, result: { fileId: dubFile } });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const source = spyOn(common, "assetInProject").mockImplementation(async (owner, mediaId) => { expect(owner).toBe(project); expect(mediaId).toBe("original-clip"); return asset; });
	const uploaded = spyOn(common, "studioFile").mockResolvedValue({ fileId: "original-clip-service", duration: 3, hasAudio: true, hasVideo: true });
	const sound = spyOn(common, "soundFileId").mockResolvedValue({ fileId: voiceFile, seconds: 3 });
	const releases: string[] = [];
	const result = (id: string, name: string, type?: string) => ({ file: new File([id], name, { type }), release: async () => { releases.push(id); } });
	let release!: (value: ReturnType<typeof result>) => void;
	const held = new Promise<ReturnType<typeof result>>(resolve => { release = resolve; });
	let waiting = false;
	const get = spyOn(downloads, "downloadMediaFile").mockImplementation(async ({ url, name, type }) => {
		const id = url.endsWith(voiceFile) ? voiceFile : dubFile;
		if (!waiting) { waiting = true; return held; }
		return result(id, name, type);
	});
	const imports: string[] = [];
	const imported = spyOn(bridge, "importToMedia").mockImplementation(async (_editor, file, owner, origin, _id, useStoredFile) => {
		expect(owner).toBe(project); expect(origin).toBe("result"); expect(useStoredFile).toBe(true);
		const id = await file.text(); imports.push(id);
		return { ...asset, id, name: file.name, file, type: id === voiceFile ? "audio" : "video" };
	});
	S().openFor(project, undefined);
	const off = S().setSaver(() => true);
	try {
		const sourceId = S().addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: asset.id } });
		const old = { type: "video" as const, mediaId: "previous-dub", madeAt: 1, sig: "earlier" };
		const id = S().addNode("dub", { x: 400, y: 0 }, { params: { language: "en", model: PAID_SYNC_3 }, output: old });
		expect(S().connect({ node: sourceId, port: "out" }, { node: id, port: "video" }).ok).toBe(true);
		const node = () => board().nodes.find(n => n.id === id)!;
		const receipt: NodeJob = { api: "voice", id: receiptId, startedAt: 1, sig: nodeSig(board(), id), modelId: PAID_QWEN_TTS, nextLipsyncModelId: PAID_SYNC_3, dubBudgetUsd: 0.3 };
		S().setJob(id, receipt);
		const engine = createEngine({ dub: dubRunner }, hooks);
		const pending = engine.reattach(board(), id);
		await until(() => waiting);
		expect(get).toHaveBeenCalledTimes(1);
		// Status was done and the original graph was valid when the download began.
		// While it is buffered, the user picks another source video.
		S().setSource(sourceId, { from: "media", id: "different-clip" });
		release(result(voiceFile, "Voice.m4a", "audio/mp4"));
		await pending;
		expect(imported).not.toHaveBeenCalled();
		expect(imports).toEqual([]);
		expect(releases).toEqual([voiceFile]);
		expect(node().output).toEqual(old);
		expect(node().job).toEqual(receipt);
		expect(lipsync).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
		S().undo();
		expect(nodeSig(board(), id)).toBe(receipt.sig);
		await engine.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(2);
		expect(get).toHaveBeenCalledTimes(3);
		expect(imports).toEqual([voiceFile, dubFile]);
		expect(releases).toEqual([voiceFile, voiceFile, dubFile]);
		expect(lipsync).toHaveBeenCalledTimes(1);
		expect(lipsync.mock.calls[0]![0].maxUsd!).toBeCloseTo(0.2, 8);
		expect(node().output?.mediaId).toBe(dubFile);
		expect(node().job).toBeUndefined();
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		release(result(voiceFile, "Voice.m4a", "audio/mp4")); S().unload(); off(); read.mockRestore(); lipsync.mockRestore(); fetch.mockRestore(); active.mockRestore(); source.mockRestore(); uploaded.mockRestore(); sound.mockRestore(); get.mockRestore(); imported.mockRestore();
	}
});

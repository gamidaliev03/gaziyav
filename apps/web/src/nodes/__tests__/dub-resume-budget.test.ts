import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import type { MediaAsset } from "@/media/types";
import { createEngine } from "../engine";
import { type Board, type NodeJob, nodeSig } from "../model";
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

const cases = [
	{ name: "cold resume retains total approved cap and deducts actual speech cost", ceiling: 0.3, voiceCost: 0.1, expected: 0.2 },
	{ name: "no remaining spend is sent as an explicit zero rather than no cap", ceiling: 0.05, voiceCost: 0.05, expected: 0 },
	{ name: "original zero approval remains zero", ceiling: 0, voiceCost: 0, expected: 0 },
	{ name: "legacy receipt without a known cap cannot start another paid step", legacy: true, voiceCost: 0.05 },
	{ name: "malformed negative ceiling must not authorize a new paid step", legacy: true, malformed: -1, voiceCost: 0.05 },
];

for (const [i, c] of cases.entries()) test(c.name, async () => {
	const common = await import("../run/common");
	const { speak } = await import("../run/voice");
	const { dubRunner } = await import("../run/dub");
	const { studioApi } = await import("@/studio/client/api");
	const project = `fixture-dub-budget-owner-${i}`;
	const file = new File(["synthetic"], "clip.mp4", { type: "video/mp4" });
	const asset: MediaAsset = { id: "original-clip", name: "clip.mp4", type: "video", file, duration: 3 };
	const voice = { id: "saved-voice-fixture", kind: "voice", startedAt: 1, status: "done" as const, stages: [], cost: c.voiceCost, result: { fileId: "voice-file", made: { modelId: PAID_QWEN_TTS } } };
	const calls = spyOn(studioApi, "startLipsync").mockResolvedValue({ id: "saved-lipsync-fixture", kind: "lipsync", startedAt: 2, status: "done", stages: [], cost: 0, result: { fileId: "dub-file" } });
	const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ ...voice, status: "running" })).mockImplementation((async () => { throw new Error("No network in fixture"); }) as unknown as typeof globalThis.fetch);
	const job = spyOn(common, "studioJobOrNull").mockResolvedValue(voice);
	const follow = spyOn(common, "followStudio").mockImplementation(async state => {
		if (state.id === voice.id) throw new Error("Fixture stops after accepted voice receipt");
		return state;
	});
	const visible = spyOn(common, "activeIs").mockReturnValue(false);
	const source = spyOn(common, "assetInProject").mockResolvedValue(asset);
	const uploaded = spyOn(common, "studioFile").mockResolvedValue({ fileId: "clip-file", duration: 3, hasAudio: true, hasVideo: true });
	const sound = spyOn(common, "soundFileId").mockResolvedValue({ fileId: "voice-file", seconds: 3 });
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (id, name) => ({ ...asset, id, name, type: id === "voice-file" ? "audio" : "video" }));
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((p, doc) => { expect(p).toBe(project); saved = JSON.stringify(doc); return true; });
	try {
		const sourceId = S().addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "original-clip" } });
		const old = { type: "video" as const, mediaId: "previous-dub", madeAt: 1, sig: "previous" };
		const id = S().addNode("dub", { x: 400, y: 0 }, { params: { language: "en", model: PAID_SYNC_3 }, output: old });
		expect(S().connect({ node: sourceId, port: "out" }, { node: id, port: "video" }).ok).toBe(true);
		const sig = nodeSig(board(), id);
		const node = () => board().nodes.find(n => n.id === id)!;
		if (c.legacy) {
			S().setJob(id, { api: "voice", id: voice.id, startedAt: 1, sig, modelId: PAID_QWEN_TTS, nextLipsyncModelId: PAID_SYNC_3, ...(c.malformed !== undefined && { dubBudgetUsd: c.malformed }) } as NodeJob);
		} else {
			await expect(speak({ text: "Synthetic voice", model: PAID_QWEN_TTS }, { projectId: project, sig, signal: new AbortController().signal, onStage() {}, budgetUsd: c.ceiling, onJob: receipt => S().setJob(id, receipt) } as import("../engine").StepCtl, PAID_SYNC_3)).rejects.toThrow("Fixture stops after accepted voice receipt");
			expect(fetch).toHaveBeenCalledTimes(1);
			expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).maxUsd).toBe(c.ceiling);
		}
		expect(node().job?.id).toBe(voice.id);
		expect(S().flushSave()).toBe(true);
		expect(saved).toBeDefined();
		S().unload();
		S().openFor(project, JSON.parse(saved!));
		const receipt = node().job;
		const engine = createEngine({ dub: dubRunner }, hooks);
		await engine.reattach(board(), id);
		if (c.legacy) {
			expect(calls).not.toHaveBeenCalled();
			expect(receipt?.dubBudgetUsd).toBeUndefined();
			expect(node().job).toEqual(receipt);
			expect(node().output).toEqual(old);
			expect(S().runs[id]).toMatchObject({ status: "error", error: expect.stringContaining("approved dub budget cannot be restored") });
			await engine.reattach(board(), id);
			expect(calls).not.toHaveBeenCalled();
			expect(node().job).toEqual(receipt);
			expect(fetch).not.toHaveBeenCalled();
		} else {
			expect(receipt?.dubBudgetUsd).toBe(c.ceiling);
			expect(calls).toHaveBeenCalledTimes(1);
			const sent = calls.mock.calls[0]![0];
			expect(sent.model).toBe(PAID_SYNC_3);
			expect(typeof sent.maxUsd).toBe("number");
			expect(sent.maxUsd!).toBeCloseTo(c.expected!, 8);
			expect(node().output).toMatchObject({ mediaId: "dub-file", costUsd: c.voiceCost });
			expect(node().job).toBeUndefined();
			expect(S().runs[id]?.status).toBe("done");
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	} finally {
		S().unload(); off(); calls.mockRestore(); fetch.mockRestore(); job.mockRestore(); follow.mockRestore(); visible.mockRestore(); source.mockRestore(); uploaded.mockRestore(); sound.mockRestore(); imported.mockRestore();
	}
});

test("the real studio client serializes an explicit zero lipsync ceiling", async () => {
	const { studioApi } = await import("@/studio/client/api");
	const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "synthetic-lip" }));
	try {
		await studioApi.startLipsync({ video: { fileId: "face", start: 0, length: 3 }, audioFileId: "voice", model: PAID_SYNC_3, maxUsd: 0 });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0]?.[0]).toBe("/api/studio/jobs/lipsync");
		expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).maxUsd).toBe(0);
	} finally { fetch.mockRestore(); }
});

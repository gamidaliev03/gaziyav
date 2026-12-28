import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { MODAL_TTS } from "@/modal/models";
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

interface Case {
	name: string;
	voiceModel?: string;
	resultModel?: string;
	savedLip?: string;
	nodeLip?: string;
	expectedLip?: string;
}
const cases: Case[] = [
	{ name: "retired saved model cannot become another paid take", voiceModel: PAID_QWEN_TTS, resultModel: PAID_QWEN_TTS, savedLip: "retired/fixture-lipsync", nodeLip: PAID_SYNC_3 },
	{ name: "known voice provider mismatch cannot substitute its first lipsync", voiceModel: MODAL_TTS, resultModel: MODAL_TTS, savedLip: PAID_SYNC_3, nodeLip: PAID_SYNC_3 },
	{ name: "the original voice model receipt identifies the provider when old result metadata is missing", voiceModel: PAID_QWEN_TTS, savedLip: PAID_SYNC_3, nodeLip: PAID_SYNC_3, expectedLip: PAID_SYNC_3 },
	{ name: "the exact available saved model resumes", voiceModel: PAID_QWEN_TTS, resultModel: PAID_QWEN_TTS, savedLip: PAID_SYNC_3, expectedLip: PAID_SYNC_3 },
	{ name: "an older explicit model choice with saved budget resumes that model", voiceModel: PAID_QWEN_TTS, resultModel: PAID_QWEN_TTS, nodeLip: PAID_SYNC_3, expectedLip: PAID_SYNC_3 },
	{ name: "a receipt without any original lipsync choice cannot create a default paid take", voiceModel: PAID_QWEN_TTS, resultModel: PAID_QWEN_TTS },
	{ name: "an exact saved lipsync choice with budget survives unknown voice metadata", savedLip: PAID_SYNC_3, expectedLip: PAID_SYNC_3 },
];

for (const [i, c] of cases.entries()) test(c.name, async () => {
	const common = await import("../run/common");
	const voice = await import("../run/voice");
	const lip = await import("../run/lipsync");
	const { dubRunner } = await import("../run/dub");
	const calls: string[] = [];
	const denied = spyOn(globalThis, "fetch").mockImplementation((async () => { calls.push("unexpected network"); throw new Error("No external network in synthetic dub fixture"); }) as unknown as typeof globalThis.fetch);
	const job = spyOn(common, "studioJobOrNull").mockImplementation(async () => ({ id: "saved-voice-fixture", kind: "voice", startedAt: 1, status: "done", stages: [], cost: 0.05, result: { fileId: "voice-file", ...(c.resultModel && { made: { modelId: c.resultModel } }) } }));
	const result = spyOn(voice, "voiceResult").mockImplementation(async () => ({ type: "audio", mediaId: "voice-result", madeAt: 2, sig: "", seconds: 3, costUsd: 0.05 }));
	const lipsync = spyOn(lip, "lipsyncFiles").mockImplementation(async ({ model }) => { calls.push(model.id); return { type: "video", mediaId: "dub-result", madeAt: 3, sig: "", costUsd: 0.4 }; });
	S().openFor(`fixture-dub-owner-${i}`, undefined);
	const off = S().setSaver(() => true);
	try {
		const source = S().addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: "original-clip" } });
		const oldOutput = { type: "video" as const, mediaId: "previous-dub-result", madeAt: 1, sig: "previous" };
		const id = S().addNode("dub", { x: 400, y: 0 }, { params: { language: "en", ...(c.nodeLip && { model: c.nodeLip }) }, output: oldOutput });
		expect(S().connect({ node: source, port: "out" }, { node: id, port: "video" }).ok).toBe(true);
		const receipt: NodeJob = { api: "voice", id: "saved-voice-fixture", startedAt: 1, sig: nodeSig(board(), id), dubBudgetUsd: 1, ...(c.voiceModel && { modelId: c.voiceModel }), ...(c.savedLip && { nextLipsyncModelId: c.savedLip }) };
		S().setJob(id, receipt);
		const engine = createEngine({ dub: dubRunner }, hooks);
		await engine.reattach(board(), id);
		const node = board().nodes.find(n => n.id === id)!;
		if (c.expectedLip) {
			expect(calls).toEqual([c.expectedLip]);
			expect(node.output?.mediaId).toBe("dub-result");
			expect(node.job).toBeUndefined();
			expect(S().runs[id]?.status).toBe("done");
		} else {
			expect(calls).toEqual([]);
			expect(node.job).toEqual(receipt);
			expect(node.output).toEqual(oldOutput);
			expect(S().runs[id]).toMatchObject({ status: "error", error: expect.stringContaining("No new lipsync was started") });
		}
	} finally { S().unload(); off(); denied.mockRestore(); job.mockRestore(); result.mockRestore(); lipsync.mockRestore(); }
});

import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import type { MediaAsset } from "@/media/types";
import type { JobState } from "@/studio/client/api";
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
async function until(predicate: () => boolean) {
	for (let i = 0; i < 400; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
	throw new Error("Fixture did not reach the second-stage boundary");
}
function gate<T>() {
	let release!: (value: T) => void;
	const promise = new Promise<T>(resolve => { release = resolve; });
	return { promise, release };
}
const cases = [
	{ name: "restored voice, face preparation", existing: true, phase: "face" },
	{ name: "restored voice, sound preparation", existing: true, phase: "sound" },
	{ name: "restored voice, waiting for a lipsync slot", existing: true, phase: "slot" },
	{ name: "fresh dub, accepted voice then face preparation", existing: false, phase: "face" },
	{ name: "late accepted second-stage response", existing: true, phase: "accepted" },
] as const;

for (const [i, c] of cases.entries()) test(`Dub Stop: ${c.name}`, async () => {
	const common = await import("../run/common");
	const slots = await import("../run/slot");
	const { dubRunner } = await import("../run/dub");
	const { studioApi } = await import("@/studio/client/api");
	const transcribe = await import("@/transcribe/client");
	const assist = await import("@/assist/scenes");
	const { useFal } = await import("@/fal/client");
	const previousFal = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const project = `fixture-dub-between-${i}`;
	const voiceId = `fixture-accepted-voice-${i}`, lipId = `fixture-accepted-lip-${i}`, voiceFile = "fixture-voice-result", lipFile = "fixture-dub-result";
	const asset: MediaAsset = { id: "original-clip", name: "clip.mp4", type: "video", file: new File(["synthetic"], "clip.mp4", { type: "video/mp4" }), duration: 3 };
	const voice: JobState = { id: voiceId, kind: "voice", startedAt: 1, status: "done", stages: [], cost: 0.01, result: { fileId: voiceFile, duration: 3, made: { modelId: PAID_QWEN_TTS } } };
	const lip: JobState = { id: lipId, kind: "lipsync", startedAt: 2, status: "done", stages: [], cost: 0.12, result: { fileId: lipFile } };
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		if (!c.existing && String(input) === "/api/studio/jobs/generate-voice") return Response.json(voice);
		throw new Error("Unexpected external request");
	}) as unknown as typeof globalThis.fetch);
	const heard = spyOn(transcribe, "transcribeWords").mockResolvedValue({ words: [{ text: "Synthetic text", start: 0, end: 2 }], speech: [], language: "en", duration: 2 });
	const translated = spyOn(assist, "assistPost").mockImplementation((async () => ({ text: "Synthetic translation", language: "en" })) as typeof assist.assistPost);
	const read = spyOn(studioApi, "job").mockImplementation(async id => {
		expect([voiceId, lipId]).toContain(id);
		return id === voiceId ? voice : lip;
	});
	const cancel = spyOn(studioApi, "cancel").mockResolvedValue({ cancelled: false });
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const source = spyOn(common, "assetInProject").mockImplementation(async (owner, mediaId) => { expect(owner).toBe(project); expect(mediaId).toBe(asset.id); return asset; });
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (id, name, _type, owner) => { expect(owner).toBe(project); return { ...asset, id, name, type: id === voiceFile ? "audio" : "video" }; });
	const face = { fileId: "original-clip-service", duration: 3, hasAudio: true, hasVideo: true };
	const audio = { fileId: voiceFile, seconds: 3 };
	const faceGate = gate<typeof face>(), audioGate = gate<typeof audio>(), slotGate = gate<() => void>(), lipGate = gate<JobState>();
	let waiting = false, retry = false, slotReleases = 0;
	const releaseSlot = () => { slotReleases++; };
	const faceUpload = spyOn(common, "studioFile").mockImplementation(async () => {
		if (!retry && c.phase === "face") { waiting = true; return faceGate.promise; }
		return face;
	});
	const soundUpload = spyOn(common, "soundFileId").mockImplementation(async (out, ctl) => {
		expect(ctl.projectId).toBe(project); expect(out.mediaId).toBe(voiceFile);
		if (!retry && c.phase === "sound") { waiting = true; return audioGate.promise; }
		return audio;
	});
	const slot = spyOn(slots, "takeLipsyncSlot").mockImplementation(async () => {
		if (!retry && c.phase === "slot") { waiting = true; return slotGate.promise; }
		return releaseSlot;
	});
	const startLip = spyOn(studioApi, "startLipsync").mockImplementation(async () => {
		if (!retry && c.phase === "accepted") { waiting = true; return lipGate.promise; }
		return lip;
	});
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const sourceId = S().addNode("video", { x: 0, y: 0 }, { mode: "media", source: { from: "media", id: asset.id } });
		const old = { type: "video" as const, mediaId: "earlier-dub", madeAt: 1, sig: "earlier" };
		const id = S().addNode("dub", { x: 400, y: 0 }, { params: { language: "en", model: PAID_SYNC_3, voice: "own:vivian" }, output: old });
		expect(S().connect({ node: sourceId, port: "out" }, { node: id, port: "video" }).ok).toBe(true);
		const node = () => board().nodes.find(n => n.id === id)!;
		const makeEngine = () => createEngine({ dub: dubRunner }, hooks);
		const engine = makeEngine();
		let pending: Promise<unknown>;
		if (c.existing) {
			const receipt: NodeJob = { api: "voice", id: voiceId, startedAt: 1, sig: nodeSig(board(), id), modelId: PAID_QWEN_TTS, nextLipsyncModelId: PAID_SYNC_3, dubBudgetUsd: 0.3 };
			S().setJob(id, receipt);
			pending = engine.reattach(board(), id);
		} else {
			const plan = engine.plan(board(), id);
			pending = engine.run(plan, await engine.priceOf(plan, board()));
		}
		await until(() => waiting);
		const original = node().job!;
		expect(original).toMatchObject({ api: "voice", id: voiceId, nextLipsyncModelId: PAID_SYNC_3 });
		expect(typeof original.dubBudgetUsd).toBe("number");
		expect(imported.mock.calls.map(c => c[0])).toEqual([voiceFile]);
		expect(engine.running()).toContain(id);
		engine.cancel(id);
		faceGate.release(face); audioGate.release(audio); slotGate.release(releaseSlot); lipGate.release(lip);
		await pending;
		expect(node().output).toEqual(old);
		if (c.phase === "accepted") {
			expect(node().job).toMatchObject({ api: "studio", id: lipId, waitStopped: true });
			expect(startLip).toHaveBeenCalledTimes(1);
			expect(cancel).toHaveBeenCalledWith(lipId);
		} else {
			expect(node().job).toEqual({ ...original, waitStopped: true });
			expect(startLip).not.toHaveBeenCalled();
			expect(cancel).not.toHaveBeenCalled(); // completed voice, not a second dispatched job
		}
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		const posts = c.existing ? 0 : 1;
		expect(fetch).toHaveBeenCalledTimes(posts);
		expect(S().flushSave()).toBe(true);
		S().unload(); S().openFor(project, JSON.parse(saved!));
		const restarted = makeEngine(), polls = read.mock.calls.length;
		retry = true;
		await restarted.reattach(board());
		expect(read).toHaveBeenCalledTimes(polls);
		expect(node().output).toEqual(old);
		expect(node().job).toMatchObject({ id: c.phase === "accepted" ? lipId : voiceId, waitStopped: true });
		await restarted.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(polls + 1);
		expect(read.mock.calls[polls]?.[0]).toBe(c.phase === "accepted" ? lipId : voiceId);
		expect(startLip).toHaveBeenCalledTimes(1);
		const call = startLip.mock.calls[0]![0];
		expect(call.video.fileId).toBe(face.fileId);
		expect(call.audioFileId).toBe(voiceFile);
		expect(call.model).toBe(PAID_SYNC_3);
		expect(call.maxUsd!).toBeCloseTo(Math.max(0, original.dubBudgetUsd! - voice.cost), 8);
		expect(node().output?.mediaId).toBe(lipFile);
		expect(node().job).toBeUndefined();
		expect(S().runs[id]?.status).toBe("done");
		expect(imported.mock.calls.map(c => c[0])).toEqual(c.phase === "accepted" ? [voiceFile, lipFile] : [voiceFile, voiceFile, lipFile]);
		expect(fetch).toHaveBeenCalledTimes(posts);
		expect(heard).toHaveBeenCalledTimes(posts);
		expect(translated).toHaveBeenCalledTimes(posts);
		expect(slotReleases).toBe(c.phase === "slot" ? 2 : 1);
	} finally {
		faceGate.release(face); audioGate.release(audio); slotGate.release(releaseSlot); lipGate.release(lip);
		S().unload(); off(); fetch.mockRestore(); heard.mockRestore(); translated.mockRestore(); read.mockRestore(); cancel.mockRestore(); active.mockRestore(); source.mockRestore(); imported.mockRestore(); faceUpload.mockRestore(); soundUpload.mockRestore(); slot.mockRestore(); startLip.mockRestore(); useFal.setState({ status: previousFal });
	}
});

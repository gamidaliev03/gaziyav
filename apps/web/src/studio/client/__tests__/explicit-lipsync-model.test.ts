import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { FAL_DEFAULTS } from "@/fal/models";
import { mediaTimeFromSeconds } from "@/wasm";

beforeAll(installOpenCutWasm);
const retired = "retired/fixture-lipsync";
const error = "The selected lipsync model is unavailable. Choose a supported model and check the price again.";
const projectId = "synthetic-lip-project";
const clipId = "synthetic-lip-clip";
const key = `${projectId}|${clipId}`;

async function fixture() {
	const actions = await import("../actions");
	const api = await import("../api");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS, lipsync: PAID_SYNC_3 }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const zero = mediaTimeFromSeconds({ seconds: 0 }), length = mediaTimeFromSeconds({ seconds: 3 });
	const editor = {
		media: { getAssets: () => [{ id: "fixture-video", name: "Fixture.mp4", type: "video", width: 720, height: 1280, duration: 3, file: new File(["synthetic"], "Fixture.mp4") }] },
		scenes: { getActiveSceneOrNull: () => ({ id: "fixture-scene", tracks: { main: { id: "fixture-track", elements: [{ id: clipId, type: "video", mediaId: "fixture-video", duration: length, trimStart: zero, startTime: zero }] }, overlay: [], audio: [] } }) },
		project: { getActiveOrNull: () => ({ metadata: { id: projectId }, settings: { fps: { num: 30, den: 1 } } }) },
		command: { isRippleEnabled: false },
	} as unknown as EditorCore;
	const blockedFetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No network in model fixture"); }) as unknown as typeof globalThis.fetch);
	const quote = spyOn(api.studioApi, "preflight").mockResolvedValue({ checks: [], seconds: 3, typical: "a moment", total: 0.1, voiceUsd: .02 });
	const voice = spyOn(api.studioApi, "startVoiceover").mockImplementation(async () => { throw new Error("QA stops before voice inference"); });
	const lip = spyOn(api.studioApi, "startLipsync").mockImplementation(async () => { throw new Error("QA stops before lipsync inference"); });
	const upload = spyOn(api, "uploadOnce").mockResolvedValue({ fileId: "fixture-file", duration: 3, hasAudio: true, hasVideo: true });
	const status = spyOn(api.studioApi, "job").mockImplementation(async () => { throw new Error("QA stops after observing original receipt"); });
	useStudioStore.getState().patch(key, { source: "clip", voice: "file", text: "", speech: { fileId: "fixture-audio", name: "Voice", seconds: 3, text: "", voiceId: "file" } });
	return { actions, editor, store: useStudioStore, quote, voice, lip, upload, status, blockedFetch,
		close() { blockedFetch.mockRestore(); quote.mockRestore(); voice.mockRestore(); lip.mockRestore(); upload.mockRestore(); status.mockRestore(); useFal.setState({ status: prior }); useStudioStore.getState().setRun("lipsync", undefined, key); useStudioStore.getState().setRun("voiceover", undefined, key); },
	};
}

test("preflight never quotes a fallback for an explicit unavailable lipsync model", async () => {
	const f = await fixture();
	try {
		await expect(f.actions.preflight(f.editor, projectId, new AbortController().signal, clipId, { estimateSeconds: 3, modelId: retired })).rejects.toThrow(error);
		expect(f.quote).not.toHaveBeenCalled();
		await f.actions.preflight(f.editor, projectId, new AbortController().signal, clipId, { estimateSeconds: 3, modelId: PAID_SYNC_3 });
		expect(f.quote.mock.calls[0]?.[0].model).toBe(PAID_SYNC_3);
		expect(f.blockedFetch).not.toHaveBeenCalled();
	} finally { f.close(); }
});

test("explicit unavailable lipsync model cannot submit a fallback using the previous approved ceiling", async () => {
	const f = await fixture();
	try {
		const failed = await f.actions.lipsync(f.editor, projectId, undefined, { clipId, modelId: retired, maxUsd: .1 });
		expect(failed?.error).toBe(error);
		expect(f.upload).not.toHaveBeenCalled();
		expect(f.lip).not.toHaveBeenCalled();
		const valid = await f.actions.lipsync(f.editor, projectId, undefined, { clipId, modelId: PAID_SYNC_3, maxUsd: .1 });
		expect(valid?.error).toBe("QA stops before lipsync inference");
		expect(f.lip.mock.calls[0]?.[0]).toMatchObject({ model: PAID_SYNC_3, maxUsd: .1 });
		expect(f.blockedFetch).not.toHaveBeenCalled();
	} finally { f.close(); }
});

test("a new voice chain never spends the first stage when its explicit lipsync model is retired", async () => {
	const f = await fixture();
	try {
		f.store.getState().patch(key, { voice: "own:vivian", text: "Synthetic speech", speech: undefined });
		const result = await f.actions.speakAndLipsync(f.editor, projectId, clipId, { lipsyncModelId: retired, voice: { modelId: PAID_QWEN_TTS, voiceId: "own:vivian" }, agreedUsd: .1, voiceBudget: .02 });
		expect(result?.error).toBe(error);
		expect(f.voice).not.toHaveBeenCalled();
		expect(f.lip).not.toHaveBeenCalled();
		expect(f.blockedFetch).not.toHaveBeenCalled();
	} finally { f.close(); }
});

test("an existing accepted lipsync receipt is read even when the selected old model is no longer available", async () => {
	const f = await fixture();
	try {
		const accepted = { jobId: "accepted-fixture-job", startedAt: 1, meta: { name: "Paid clip", key, clip: { elementId: clipId, trackId: "fixture-track" } } } as Parameters<typeof f.actions.lipsync>[2];
		const result = await f.actions.lipsync(f.editor, projectId, accepted, { clipId, modelId: retired });
		expect(result?.error).toBe("QA stops after observing original receipt");
		expect(f.status).toHaveBeenCalledWith("accepted-fixture-job");
		expect(f.lip).not.toHaveBeenCalled();
		expect(f.blockedFetch).not.toHaveBeenCalled();
	} finally { f.close(); }
});

test("restoring a paid voice chain keeps its spoken audio but does not substitute the retired agreed lipsync model", async () => {
	const f = await fixture();
	const { studioApi } = await import("../api");
	const bridge = await import("../editor-bridge");
	const file = new File(["synthetic"], "Voice.m4a", { type: "audio/mp4" });
	const getFile = spyOn(studioApi, "fetchFile").mockResolvedValue(file);
	const save = spyOn(bridge, "importToMedia").mockResolvedValue({ id: "restored-voice", name: "Voice.m4a", type: "audio", file, duration: 3 });
	const refresh = spyOn(studioApi, "state").mockResolvedValue({ settings: {}, voices: [], tools: { ffmpeg: true, ytdlp: false } } as unknown as Awaited<ReturnType<typeof studioApi.state>>);
	const id = "accepted-voiceover-fixture";
	f.status.mockImplementation(async () => ({ id, kind: "voiceover", status: "done", startedAt: 1, stages: [], cost: .02, result: { voiceId: "own:vivian", fileId: "voice-file", duration: 3, text: "Synthetic speech" } }));
	try {
		f.store.getState().patch(key, { voice: "own:vivian", text: "Synthetic speech", speech: undefined });
		await f.actions.resumePaid(f.editor, { kind: "voiceover", projectId, jobId: id, startedAt: 1, meta: {
			name: "Voice.m4a", key, clipId, chain: true, modelId: PAID_QWEN_TTS,
			chainApproval: { total: .1, voiceMax: .02, lipsyncModel: retired },
		} });
		expect(f.store.getState().draft(key).speech?.mediaId).toBe("restored-voice");
		expect(f.store.getState().clipRuns[`voiceover|${key}`].done).toBeDefined();
		expect(f.store.getState().clipRuns[`lipsync|${key}`].error).toBe(error);
		expect(f.voice).not.toHaveBeenCalled();
		expect(f.lip).not.toHaveBeenCalled();
		expect(f.blockedFetch).not.toHaveBeenCalled();
		expect(save).toHaveBeenCalledTimes(1);
	} finally { getFile.mockRestore(); save.mockRestore(); refresh.mockRestore(); f.close(); }
});

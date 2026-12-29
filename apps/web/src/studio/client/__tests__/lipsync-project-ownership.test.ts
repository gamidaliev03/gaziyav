import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { FAL_DEFAULTS } from "@/fal/models";
import { mediaTimeFromSeconds } from "@/wasm";

beforeAll(installOpenCutWasm);

for (const mode of ["live-switch", "recovered-elsewhere", "during-upload", "same-owner", "live-scene-switch", "recovered-scene-elsewhere", "during-scene-upload", "accepted-pickup"] as const) test(`new lipsync stage uses only the approved project: ${mode}`, async () => {
	const actions = await import("../actions");
	const api = await import("../api");
	const bridge = await import("../editor-bridge");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS, lipsync: PAID_SYNC_3 }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const a = `synthetic-original-${mode}`, b = `synthetic-copy-${mode}`, clipId = "shared-element-id", key = `${a}|${clipId}`, bkey = `${b}|${clipId}`, id = `accepted-voice-${mode}`;
	let active = mode === "recovered-elsewhere" || mode === "accepted-pickup" ? b : a;
	let switchedScene = mode === "recovered-scene-elsewhere";
	const duringUpload = mode === "during-upload" || mode === "during-scene-upload";
	const zero = mediaTimeFromSeconds({ seconds: 0 }), length = mediaTimeFromSeconds({ seconds: 3 });
	const video = (owner: string) => ({ id: "shared-video-id", name: `${owner}.mp4`, type: "video", width: 720, height: 1280, duration: 3, file: new File([`video:${owner}`], `${owner}.mp4`, { type: "video/mp4" }) });
	const audio = (owner: string) => ({ id: "shared-voice-id", name: `${owner}.m4a`, type: "audio", duration: 3, file: new File([`audio:${owner}`], `${owner}.m4a`, { type: "audio/mp4" }) });
	const assets = { [a]: [video(a), audio(a)], [b]: [video(b), audio(b)] };
	const editor = {
		media: { getAssets: () => assets[active] },
		scenes: { getActiveSceneOrNull: () => ({ id: `${switchedScene ? "copy-scene" : "scene"}-${active}`, tracks: { main: { id: "shared-track", elements: [{ id: clipId, type: "video", mediaId: "shared-video-id", duration: length, trimStart: zero, startTime: zero }] }, overlay: [], audio: [] } }) },
		project: { getActiveOrNull: () => ({ metadata: { id: active }, settings: { fps: { num: 30, den: 1 } } }) },
		command: { isRippleEnabled: false },
	} as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { source: "clip", text: "Approved original", voice: "own:vivian" });
	s().patch(bkey, { text: "Other project text", voice: "file", speech: { fileId: "foreign-existing-voice", name: "Foreign voice", seconds: 3, text: "", voiceId: "file" } });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external network in ownership fixture"); }) as unknown as typeof globalThis.fetch);
	const completed = { id, kind: "voiceover", status: "done" as const, startedAt: Date.now(), stages: [], cost: .02, result: { voiceId: "own:vivian", fileId: "accepted-voice-file", duration: 3, text: "Approved original" } };
	const startVoice = spyOn(api.studioApi, "startVoiceover").mockResolvedValue(completed);
	const read = spyOn(api.studioApi, "job").mockResolvedValue(mode === "accepted-pickup" ? { ...completed, kind: "lipsync", result: { fileId: "accepted-lipsync-file", duration: 3 } } : completed);
	const startLip = spyOn(api.studioApi, "startLipsync").mockImplementation(async () => { throw new Error("Synthetic guard before actual provider"); });
	const uploads: string[] = [];
	const upload = spyOn(api, "uploadOnce").mockImplementation(async (_key, file) => {
		uploads.push(await file.text());
		if (mode === "during-upload") active = b;
		if (mode === "during-scene-upload") switchedScene = true;
		return { fileId: `local-${file.name}`, duration: 3, hasAudio: true, hasVideo: true };
	});
	const resultFile = new File(["synthetic spoken result"], "Voice.m4a", { type: "audio/mp4" });
	const download = spyOn(api.studioApi, "fetchFile").mockResolvedValue(resultFile);
	const save = spyOn(bridge, "importToMedia").mockImplementation(async (_editor, _file, owner) => {
		expect(owner).toBe(a);
		if (mode === "live-switch") active = b;
		if (mode === "live-scene-switch") switchedScene = true;
		return { id: "shared-voice-id", name: resultFile.name, type: "audio", file: resultFile, duration: 3 };
	});
	const refresh = spyOn(api.studioApi, "state").mockResolvedValue({ settings: {}, voices: [], tools: { ffmpeg: true, ytdlp: false } } as unknown as Awaited<ReturnType<typeof api.studioApi.state>>);
	try {
		if (mode === "accepted-pickup") {
			await actions.resumePaid(editor, { kind: "lipsync", projectId: a, jobId: id, startedAt: Date.now(), meta: { name: "Accepted result.mp4", key, source: "clip", clip: { elementId: clipId, trackId: "shared-track", at: 0, length: 3 }, piece: null, range: null, replace: true, muteOriginal: false, words: null, sceneId: `scene-${a}` } });
			expect(startVoice).not.toHaveBeenCalled();
		} else if (mode === "recovered-elsewhere" || mode === "recovered-scene-elsewhere") {
			await actions.resumePaid(editor, { kind: "voiceover", projectId: a, jobId: id, startedAt: Date.now(), meta: { name: "Voice.m4a", key, clipId, chain: true, modelId: PAID_QWEN_TTS, chainApproval: { total: .1, voiceMax: .02, lipsyncModel: PAID_SYNC_3, sceneId: `scene-${a}` } } });
			expect(startVoice).not.toHaveBeenCalled();
		} else if (duringUpload) {
			s().patch(key, { voice: "file", text: "", speech: { fileId: "origin-voice-file", mediaId: "shared-voice-id", name: "Origin voice", seconds: 3, text: "", voiceId: "file" } });
			await actions.lipsync(editor, a, undefined, { clipId, modelId: PAID_SYNC_3, maxUsd: .08 });
		} else {
			await actions.speakAndLipsync(editor, a, clipId, { voice: { modelId: PAID_QWEN_TTS, voiceId: "own:vivian" }, lipsyncModelId: PAID_SYNC_3, agreedUsd: .1, voiceBudget: .02 });
			expect(startVoice).toHaveBeenCalledTimes(1);
		}
		if (mode === "same-owner") {
			expect(startLip).toHaveBeenCalledTimes(1);
			expect(uploads).toEqual([`video:${a}`, `audio:${a}`]);
		} else {
			expect(startLip).not.toHaveBeenCalled();
			expect(uploads).toEqual(duringUpload ? [`video:${a}`] : []);
			if (mode === "accepted-pickup") expect(s().clipRuns[`lipsync|${key}`]?.done).toContain("Media of the project");
			else expect(s().clipRuns[`lipsync|${key}`]?.error).toContain("original project");
		}
		if (mode === "accepted-pickup") expect(save).toHaveBeenCalledTimes(1);
		else if (!duringUpload) {
			expect(s().draft(key).speech?.fileId).toBe("accepted-voice-file");
			expect(save).toHaveBeenCalledTimes(1);
		}
		expect(s().draft(bkey).speech?.fileId).toBe("foreign-existing-voice");
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		fetch.mockRestore(); startVoice.mockRestore(); read.mockRestore(); startLip.mockRestore(); upload.mockRestore(); download.mockRestore(); save.mockRestore(); refresh.mockRestore(); useFal.setState({ status: prior });
		s().setRun("voiceover", undefined, key); s().setRun("lipsync", undefined, key); s().removePending(id);
	}
});

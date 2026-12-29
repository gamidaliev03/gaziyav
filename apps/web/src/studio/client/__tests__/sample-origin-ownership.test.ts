import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { FAL_DEFAULTS } from "@/fal/models";
import { mediaTimeFromSeconds } from "@/wasm";
import type { PendingJob } from "../studio-store";

beforeAll(installOpenCutWasm);
for (const mode of ["other-project", "other-scene", "during-upload", "during-scene-upload", "same-owner", "accepted-pickup", "forgotten-other-project", "forgotten-other-scene"] as const) test(`sample owns its original project/scene: ${mode}`, async () => {
	const actions = await import("../actions");
	const api = await import("../api");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS, lipsync: PAID_SYNC_3 }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const a = `synthetic-sample-owner-${mode}`, b = `synthetic-sample-copy-${mode}`, clipId = "shared-element-id", key = `${a}|${clipId}`, skey = actions.sampleKey(key), bkey = `${b}|${clipId}`, id = `accepted-sample-${mode}`, originScene = `scene-${a}`;
	let active = mode === "other-project" || mode === "accepted-pickup" || mode === "forgotten-other-project" ? b : a;
	let scene = mode === "other-scene" || mode === "forgotten-other-scene" ? "duplicate-scene" : `scene-${active}`;
	const skippedOwner = mode !== "same-owner" && mode !== "accepted-pickup";
	const forgotten = mode.startsWith("forgotten-");
	const zero = mediaTimeFromSeconds({ seconds: 0 }), length = mediaTimeFromSeconds({ seconds: 3 });
	const video = (owner: string) => ({ id: "shared-video-id", name: `${owner}.mp4`, type: "video", width: 720, height: 1280, duration: 3, file: new File([`video:${owner}`], `${owner}.mp4`, { type: "video/mp4" }) });
	const audio = (owner: string) => ({ id: "shared-voice-id", name: `${owner}.m4a`, type: "audio", duration: 3, file: new File([`audio:${owner}`], `${owner}.m4a`, { type: "audio/mp4" }) });
	const assets = { [a]: [video(a), audio(a)], [b]: [video(b), audio(b)] };
	const editor = {
		media: { getAssets: () => assets[active] },
		scenes: { getActiveSceneOrNull: () => ({ id: scene, tracks: { main: { id: "shared-track", elements: [{ id: clipId, type: "video", mediaId: "shared-video-id", duration: length, trimStart: zero, startTime: zero }] }, overlay: [], audio: [] } }) },
		project: { getActiveOrNull: () => ({ metadata: { id: active }, settings: { fps: { num: 30, den: 1 } } }) }, command: { isRippleEnabled: false },
	} as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { source: "clip", voice: "file", speech: { fileId: "original-voice-receipt", mediaId: "shared-voice-id", name: "Origin voice", seconds: 3, text: "", voiceId: "file" } });
	s().patch(bkey, { voice: "file", speech: { fileId: "foreign-voice-receipt", mediaId: "shared-voice-id", name: "Foreign voice", seconds: 3, text: "", voiceId: "file" } });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external network in sample fixture"); }) as unknown as typeof globalThis.fetch);
	const completed = { id, kind: "lipsync", status: "done" as const, startedAt: Date.now(), stages: [], cost: .01, result: { fileId: "accepted-original-sample", duration: 3, cost: .01, sample: { from: 0, to: 3, model: PAID_SYNC_3 } } };
	const start = spyOn(api.studioApi, "startLipsync").mockResolvedValue(completed);
	const read = spyOn(api.studioApi, "job").mockImplementation(async () => { if (forgotten) throw new Error("Job not found"); return completed; });
	const uploads: string[] = [];
	const upload = spyOn(api, "uploadOnce").mockImplementation(async (_key, file) => {
		uploads.push(await file.text());
		if (mode === "during-upload") active = b;
		if (mode === "during-scene-upload") scene = "duplicate-scene-after-upload";
		return { fileId: `local-${file.name}`, duration: 3, hasAudio: true, hasVideo: true };
	});
	try {
		if (forgotten || mode === "accepted-pickup") {
			const receipt: PendingJob = { kind: "lipsync", projectId: a, jobId: id, startedAt: Date.now(), meta: { sample: true, sampleModel: PAID_SYNC_3, owner: key, key: skey, clipId, sceneId: originScene, beforeAssetId: "shared-video-id", beforeStart: 0 } };
			s().addPending(receipt);
			await actions.resumePaid(editor, receipt);
		} else {
			await actions.lipsyncSample(editor, a, clipId, undefined, { sampleModel: PAID_SYNC_3, maxUsd: .01, expectedSceneId: originScene });
		}
		if (skippedOwner) {
			expect(start).not.toHaveBeenCalled();
			expect(uploads).toEqual(mode === "during-upload" || mode === "during-scene-upload" ? [`video:${a}`] : []);
			if (forgotten) {
				expect(s().pending[id]).toMatchObject({ jobId: id, projectId: a });
				expect(typeof s().clipRuns[`lipsync|${skey}`]?.retry).toBe("function");
			}
			expect(s().clipRuns[`lipsync|${skey}`]?.error).toContain("original project");
		} else {
			expect(s().clipRuns[`lipsync|${skey}`]?.sample).toMatchObject({ fileId: "accepted-original-sample", model: PAID_SYNC_3 });
			expect(s().pending[id]).toBeUndefined();
			if (mode === "same-owner") {
				expect(start).toHaveBeenCalledTimes(1);
				expect(start.mock.calls[0]?.[0]).toMatchObject({ mode: "sample", model: PAID_SYNC_3, maxUsd: .01 });
				expect(uploads).toEqual([`video:${a}`, `audio:${a}`]);
			} else { expect(start).not.toHaveBeenCalled(); expect(uploads).toEqual([]); }
		}
		expect(s().clipRuns[`lipsync|${key}`]).toBeUndefined();
		expect(s().draft(key).speech?.fileId).toBe("original-voice-receipt");
		expect(s().draft(bkey).speech?.fileId).toBe("foreign-voice-receipt");
		expect(fetch).not.toHaveBeenCalled();
	} finally { fetch.mockRestore(); start.mockRestore(); read.mockRestore(); upload.mockRestore(); useFal.setState({ status: prior }); s().setRun("lipsync", undefined, skey); s().removePending(id); }
});

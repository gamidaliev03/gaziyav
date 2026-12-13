import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { MODAL_TTS } from "@/modal/models";
import { mediaTimeFromSeconds } from "@/wasm";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";

let voiceover: typeof import("../actions").voiceover;
let preflight: typeof import("../actions").preflight;
let speechIsCurrent: typeof import("../actions").speechIsCurrent;
let studioApi: typeof import("../api").studioApi;
let ondevice: typeof import("@/ondevice/client");
let useFal: typeof import("@/fal/client").useFal;
let useStudioStore: typeof import("../studio-store").useStudioStore;

beforeAll(async () => {
	await installOpenCutWasm();
	({ preflight, speechIsCurrent, voiceover } = await import("../actions"));
	({ studioApi } = await import("../api"));
	ondevice = await import("@/ondevice/client");
	({ useFal } = await import("@/fal/client"));
	({ useStudioStore } = await import("../studio-store"));
});

afterEach(() => mock.restore());

const editor = {
	media: { getAssets: () => [] },
	scenes: { getActiveSceneOrNull: () => null },
} as unknown as EditorCore;

for (const chain of [true, false]) {
	test(chain ? "Lipsync starts the approved voice without preparing optional speech recognition" : "Standalone voice keeps the speech timing preparation", async () => {
		const projectId = `voice-test-${chain}`;
		const clipId = "sample-clip";
		const key = `${projectId}|${clipId}`;
		useStudioStore.getState().patch(key, { text: "A local test", voice: "Ryan", captions: true });
		const speechModel = spyOn(ondevice, "requireModel").mockImplementation(() => Promise.reject(new Error("No space for the speech model")));
		spyOn(useFal.getState(), "refresh").mockResolvedValue(null);
		// Stop at the native request boundary. This test cannot submit to any provider.
		const start = spyOn(studioApi, "startVoiceover").mockImplementation(() => Promise.reject(new Error("QA stops before inference")));
		try {
			const result = await voiceover(editor, projectId, undefined, { clipId, chain, modelId: MODAL_TTS, maxUsd: 0.02 });
			expect(result?.error).toBe("QA stops before inference");
			expect(start).toHaveBeenCalledTimes(1);
			expect(start).toHaveBeenCalledWith(expect.objectContaining({ text: "A local test", model: MODAL_TTS, maxUsd: 0.02 }));
			expect(speechModel).toHaveBeenCalledTimes(chain ? 0 : 1);
		} finally {
			useStudioStore.getState().setRun("voiceover", undefined, key);
		}
	});
}

test("lipsync quotes and submits the visible WaveSpeed model, speaker and normalized language", async () => {
	const projectId = "voice-test-wavespeed";
	const clipId = "sample-video";
	const key = `${projectId}|${clipId}`;
	const text = "A local test";
	const videoEditor = {
		...editor,
		media: { getAssets: () => [{ id: "asset", name: "Clip.mp4", width: 1280, height: 720 }] },
		scenes: {
			getActiveSceneOrNull: () => ({
				tracks: {
					main: { id: "main", elements: [{ id: clipId, type: "video", mediaId: "asset", duration: mediaTimeFromSeconds({ seconds: 3 }) }] },
					overlay: [],
				},
			}),
		},
	} as unknown as EditorCore;
	useStudioStore.getState().patch(key, { text: "A previous edit", voice: "own:ryan" });
	// Without the explicit selection, this cold client uses Modal.
	const status = useFal.getState().status;
	useFal.setState({ status: null });
	spyOn(useFal.getState(), "refresh").mockResolvedValue(null);
	const quote = spyOn(studioApi, "preflight").mockResolvedValue({ checks: [], seconds: 1, typical: "a moment", voiceUsd: 0.01, voiceAccount: "test-account" });
	const start = spyOn(studioApi, "startVoiceover").mockImplementation(() => Promise.reject(new Error("QA stops before inference")));
	const selection = { modelId: PAID_QWEN_TTS, voiceId: "own:vivian" };
	const expected = { model: PAID_QWEN_TTS, voiceId: "own:vivian", text, language: "it" };
	try {
		const priced = await preflight(videoEditor, projectId, new AbortController().signal, clipId, {
			voice: { ...selection, chars: text.length, text, language: "Italian" }, estimateSeconds: 1,
		});
		expect(quote.mock.calls[0]?.[0].voice).toMatchObject(expected);
		expect(useStudioStore.getState().draft(key).text).toBe("A previous edit");
		useStudioStore.getState().patch(key, { text, dub: { text, language: "it" } });
		await voiceover(videoEditor, projectId, undefined, { ...selection, clipId, chain: true, maxUsd: priced?.voiceUsd, expectedAccount: priced?.voiceAccount });
		expect(start).toHaveBeenCalledWith(expect.objectContaining({ ...expected, maxUsd: 0.01, expectedAccount: "test-account" }));
	} finally {
		useFal.setState({ status });
		useStudioStore.getState().setRun("voiceover", undefined, key);
	}
});

test("a known prior provider does not satisfy a different selected TTS model; legacy audio still opens", () => {
	const key = "voice-test-speech-model|sample-video";
	const voiceId = "own:vivian";
	const text = "A local test";
	const speech = { text, voiceId, fileId: "test-file", name: "Test.wav", seconds: 1 };
	useStudioStore.getState().patch(key, { voice: voiceId, text, speech: { ...speech, modelId: MODAL_TTS } });
	expect(speechIsCurrent(key, { modelId: MODAL_TTS, voiceId })).toBe(true);
	expect(speechIsCurrent(key, { modelId: PAID_QWEN_TTS, voiceId })).toBe(false);
	useStudioStore.getState().patch(key, { speech });
	expect(speechIsCurrent(key, { modelId: PAID_QWEN_TTS, voiceId })).toBe(true);
});

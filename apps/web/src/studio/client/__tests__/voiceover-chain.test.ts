import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { MODAL_TTS } from "@/modal/models";

let voiceover: typeof import("../actions").voiceover;
let studioApi: typeof import("../api").studioApi;
let ondevice: typeof import("@/ondevice/client");
let useFal: typeof import("@/fal/client").useFal;
let useStudioStore: typeof import("../studio-store").useStudioStore;

beforeAll(async () => {
	await installOpenCutWasm();
	({ voiceover } = await import("../actions"));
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
		const speechModel = spyOn(ondevice, "requireModel").mockRejectedValue(new Error("No space for the speech model"));
		spyOn(useFal.getState(), "refresh").mockResolvedValue(null);
		// Stop at the native request boundary. This test cannot submit to any provider.
		const start = spyOn(studioApi, "startVoiceover").mockRejectedValue(new Error("QA stops before inference"));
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

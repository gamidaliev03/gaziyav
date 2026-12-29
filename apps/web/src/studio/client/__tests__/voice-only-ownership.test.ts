import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
beforeAll(async () => { await installOpenCutWasm(); core = await import("@/core"); });
afterAll(() => core.EditorCore.reset());

for (const mode of ["other-project", "other-scene", "same-owner"] as const) test(`Voice only must not edit a different open timeline: ${mode}`, async () => {
	const { EditorCore } = core;
	const { voiceOnly } = await import("../actions");
	const { useStudioStore } = await import("../studio-store");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const owner = `synthetic-owner-${mode}`, other = `synthetic-copy-${mode}`;
	const active = mode === "other-project" ? other : owner;
	const scene = buildDefaultScene({ name: "Duplicated timeline", isMain: true });
	const expectedScene = mode === "other-scene" ? "synthetic-original-scene" : scene.id;
	editor.project.setActiveProject({ project: { metadata: { id: active, name: active, createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 } as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const media = [ { id: "shared-video-id", name: `${active}.mp4`, type: "video", duration: 10, file: new File(["synthetic video"], "Video.mp4", { type: "video/mp4" }) }, { id: "shared-voice-id", name: `${active}.m4a`, type: "audio", duration: 4, file: new File(["synthetic audio"], "Voice.m4a", { type: "audio/mp4" }) } ] as unknown as MediaAsset[];
	const assets = spyOn(editor.media, "getAssets").mockReturnValue(media);
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No network in local timeline fixture"); }) as unknown as typeof globalThis.fetch);
	try {
		editor.timeline.insertElement({ element: buildElementFromMedia({ mediaId: "shared-video-id", mediaType: "video", name: "Synthetic original clip", duration: mediaTimeFromSeconds({ seconds: 10 }), startTime: mediaTimeFromSeconds({ seconds: 0 }) }), placement: { mode: "auto" } });
		const tracks = () => editor.scenes.getActiveScene().tracks;
		const clipId = tracks().main.elements[0]!.id;
		const key = `${owner}|${clipId}`;
		const s = useStudioStore.getState;
		s().patch(key, { source: "clip", voice: "file", text: "", muteOriginal: true, captions: false, speech: { fileId: "accepted-synthetic-voice", mediaId: "shared-voice-id", name: "A's voice", seconds: 4, text: "", voiceId: "file" } });
		const before = JSON.stringify(tracks());
		// Real production Voice only; the fourth argument is the origin scene of the earlier async voice intent.
		const placed = voiceOnly(editor, owner, clipId, expectedScene);
		const audio = tracks().audio.flatMap(t => t.elements);
		if (mode === "same-owner") {
			expect(placed).toBe(true);
			expect(audio).toHaveLength(1);
			expect((audio[0] as { mediaId?: string }).mediaId).toBe("shared-voice-id");
			expect(tracks().main.elements[0]?.params.muted).toBe(true);
			expect(s().draft(key).placed).toHaveLength(1);
			editor.command.undo();
			expect(tracks().audio.flatMap(t => t.elements)).toHaveLength(0);
			expect(tracks().main.elements[0]?.params.muted).not.toBe(true);
		} else {
			expect(JSON.stringify(tracks())).toBe(before);
			expect(audio).toHaveLength(0);
			expect(tracks().main.elements[0]?.params.muted).not.toBe(true);
			expect(s().draft(key).placed).toBeUndefined();
			expect(placed).toBe(false);
		}
		expect(s().draft(key).speech?.fileId).toBe("accepted-synthetic-voice");
		expect(fetch).not.toHaveBeenCalled();
	} finally { assets.mockRestore(); fetch.mockRestore(); EditorCore.reset(); }
});

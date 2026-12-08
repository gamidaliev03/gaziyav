import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { CreateUploadAudioElement, UploadAudioElement } from "@/timeline";

let core: typeof import("@/core");
let sound: typeof import("@/timeline/audio-state");
let elements: typeof import("@/timeline/element-utils");
let scenes: typeof import("@/timeline/scenes");
let neural: typeof import("@/neural/apply");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	sound = await import("@/timeline/audio-state");
	elements = await import("@/timeline/element-utils");
	scenes = await import("@/timeline/scenes");
	neural = await import("@/neural/apply");
});

function audio(id: string, sourceId?: string, label = "Voice", effect = "ai.separate"): MediaAsset {
	const file = new File([id], `${id}.wav`, { type: "audio/wav" });
	return {
		id, type: "audio", name: file.name, url: `blob:${id}`, file, duration: 4,
		...(sourceId ? { neural: { key: id, effect, label, sourceId, originalId: "song", params: {}, offset: 0, scope: "clip" } } : {}),
	};
}

function setup({ linked = true, later = false } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "separation-test", name: "Separation", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 } },
		version: 1,
	} as import("@/project/types").TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const song = audio("song");
	const voice = audio("voice", song.id);
	const music = audio("music", song.id, "Music");
	const newer = audio("newer", voice.id, "Changed voice", "ai.voiceChange");
	editor.media.setAssets({ assets: [song, voice, music, newer] });
	const insert = (media: MediaAsset, name: string, start: number, link?: UploadAudioElement["separatedMusic"]) => {
		const built = elements.buildElementFromMedia({ mediaId: media.id, mediaType: "audio", name, duration: 480000 as never, startTime: start as never }) as CreateUploadAudioElement;
		editor.timeline.insertElement({ element: { ...built, separatedMusic: link }, placement: { mode: "auto" } });
		return read(name)!;
	};
	const read = (name: string) => editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements.flatMap((element) =>
		element.name === name && element.sourceType === "upload" ? [{ trackId: track.id, elementId: element.id, element }] : [])).at(0);
	const parent = insert(later ? newer : voice, "Voice clip", 0);
	insert(music, "Stem", 0, linked ? { clipId: parent.elementId, voiceMediaId: voice.id } : undefined);
	insert(music, "Independent stem", 480000);
	return { editor, song, voice, parent, read };
}

test("bypassing uploaded separation mutes its companion and one Undo restores both", () => {
	const { editor, song, voice, parent, read } = setup();
	const depth = editor.command.depth();
	expect(neural.toggleAiResult(parent.trackId, parent.elementId)).toBe(true);
	expect(editor.command.depth()).toBe(depth + 1);
	expect(read("Voice clip")!.element).toMatchObject({ mediaId: song.id, aiOff: voice.id });
	expect(sound.isElementMuted({ element: read("Stem")!.element })).toBe(true);
	expect(sound.isElementMuted({ element: read("Independent stem")!.element })).toBe(false);
	expect(neural.aiStepsOf(editor.media.getAssets(), read("Stem")!.element)).toEqual([]);
	editor.command.undo();
	expect(read("Voice clip")!.element.mediaId).toBe(voice.id);
	expect(sound.isElementMuted({ element: read("Stem")!.element })).toBe(false);
});

test("removing a legacy separation follows the sole matching stem and preserves a later voice effect", async () => {
	const { editor, song, voice, parent, read } = setup({ linked: false, later: true });
	const depth = editor.command.depth();
	const rebuilt = audio("rebuilt", song.id, "Changed voice", "ai.voiceChange");
	expect(await neural.removeAiStep(parent.trackId, parent.elementId, voice.id, async ({ asset }) => {
		expect(asset.id).toBe(song.id);
		editor.media.setAssets({ assets: [...editor.media.getAssets(), rebuilt] });
		return { result: rebuilt, patch: { mediaId: rebuilt.id } };
	})).toBe(true);
	expect(editor.command.depth()).toBe(depth + 1);
	expect(read("Voice clip")!.element.mediaId).toBe(rebuilt.id);
	expect(read("Stem")).toBeUndefined();
	expect(read("Independent stem")).toBeDefined();
	editor.command.undo();
	expect(read("Voice clip")!.element.mediaId).toBe("newer");
	expect(read("Stem")).toBeDefined();
});

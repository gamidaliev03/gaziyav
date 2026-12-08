import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let preview: typeof import("../preview");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	preview = await import("../preview");
});

const S = 120000;
const video = (id: string, startTime: number) => ({
	id, type: "video", name: id, mediaId: id, startTime, duration: 8 * S,
	sourceDuration: 8 * S, trimStart: 0, trimEnd: 0, params: {},
	isSourceAudioEnabled: false,
} as unknown as TimelineElement);

function setup(magnet: boolean, linked: boolean) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const a = video("a", 0);
	const b = video("b", (magnet ? 8 : 10) * S);
	const still = {
		id: "still", name: "Cutaway", type: "image", mediaId: "photo", startTime: b.startTime + S,
		duration: S, trimStart: 0, trimEnd: 0, params: {},
	};
	const sound = { ...b, id: "sound", type: "audio", sourceType: "upload" };
	scene.tracks = {
		main: { ...scene.tracks.main, elements: [a, b] },
		overlay: [{ id: "over", type: "video", elements: [still] }],
		audio: [{ id: "sound-track", type: "audio", elements: [sound] }],
	} as unknown as SceneTracks;
	const project = {
		metadata: { id: "preview", name: "Preview", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 720, height: 1280 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: scene.id });
	editor.command.isRippleEnabled = magnet;
	editor.command.linkage = { enabled: linked, kinds: ["overlay", "audio"] };
	const ref = { trackId: scene.tracks.main.id, elementId: "a" };
	return { editor, ref };
}

const timingOf = (tracks: SceneTracks | null) => {
	if (!tracks) throw new Error("No open timeline");
	return Object.fromEntries([tracks.main, ...tracks.overlay, ...tracks.audio]
		.flatMap((track) => track.elements.map((element) => [element.id, {
			time: element.startTime / S, length: element.duration / S, trimEnd: element.trimEnd / S,
			rate: "retime" in element ? element.retime?.rate ?? 1 : 1,
		}])));
};

test("the Speed preview matches real commands, link settings and collision limits", () => {
	for (const [magnetic, linked, rate, length, next, overlay, sound] of [
		[true, true, 0.5, 16, 16, 17, 16],
		[true, true, 2, 4, 4, 5, 4],
		[true, false, 0.5, 16, 16, 9, 8],
		[false, true, 0.5, 10, 10, 11, 10],
	] as const) {
		const { editor, ref } = setup(magnetic, linked);
		const committed = () => timingOf(editor.scenes.getActiveScene().tracks);
		const baseline = committed();
		const depth = editor.command.depth();
		const retime = { rate };
		preview.previewRetimeUpdate({ editor, ...ref, retime, previous: new Set() });
		const live = timingOf(editor.timeline.getPreviewTracks());
		expect([live.a.length, live.a.rate, live.b.time, live.still.time, live.sound.time]).toEqual([length, rate, next, overlay, sound]);
		expect(committed()).toEqual(baseline);
		expect(editor.command.depth()).toBe(depth);
		editor.timeline.discardPreview();
		expect(timingOf(editor.timeline.getPreviewTracks())).toEqual(baseline);
		editor.timeline.updateElementRetime({ ...ref, retime });
		expect(committed()).toEqual(live);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(committed()).toEqual(baseline);
	}
});

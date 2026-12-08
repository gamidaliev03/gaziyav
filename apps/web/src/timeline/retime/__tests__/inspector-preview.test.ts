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

function setup(magnet: boolean, linked: boolean, collision = false, lockedLane = false) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const a = video("a", 0);
	const b = video("b", (magnet ? 8 : 10) * S);
	const still = {
		id: "still", name: "Cutaway", type: "image", mediaId: "photo", startTime: b.startTime + S,
		duration: (collision ? 5 : 1) * S, trimStart: 0, trimEnd: 0, params: {},
	};
	const images = collision ? [{ ...still, id: "steady", startTime: 3 * S }, still] : [still];
	const sound = { ...b, id: "sound", type: "audio", sourceType: "upload" };
	scene.tracks = {
		main: { ...scene.tracks.main, elements: [a, b] },
		overlay: [
			...(lockedLane ? [{
				id: "locked", type: "video", locked: true,
				elements: [{ ...still, id: "locked-photo", startTime: 19 * S }],
			}] : []),
			{ id: "over", type: "video", elements: images },
		],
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

test("colliding linked overlays change lanes only in the preview until the real speed command", () => {
	const { editor, ref } = setup(true, true, true);
	const before = editor.scenes.getActiveScene().tracks;
	const depth = editor.command.depth();
	const retime = { rate: 2 };
	const show = (rate: number, previous = new Set<string>()) =>
		preview.previewRetimeUpdate({ editor, ...ref, retime: { rate }, previous });

	let shown = show(2);
	const collision = editor.timeline.getPreviewTrackLayout();
	expect(collision?.overlay.map((track) => [track.id, track.elements.map((element) => element.id)])).toEqual([
		["track-still", ["still"]],
		["over", ["steady"]],
	]);
	expect(editor.timeline.getPreviewTracks()).toBe(collision);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	editor.timeline.commitPreview();
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);

	// Moving the held speed back outside the collision changes fields on the ordinary layout again.
	shown = show(0.5, shown);
	expect(editor.timeline.getPreviewTrackLayout()).toBeNull();
	expect(editor.timeline.getPreviewTracks()?.overlay).toHaveLength(1);
	expect(timingOf(editor.timeline.getPreviewTracks()).still.time).toBe(17);
	show(2, shown);
	editor.timeline.discardPreview();
	expect(editor.timeline.getPreviewTracks()).toBe(before);
	expect(editor.command.depth()).toBe(depth);

	show(2);
	editor.timeline.updateElementRetime({ ...ref, retime });
	expect(editor.timeline.getPreviewTrackLayout()).toBeNull();
	expect(editor.scenes.getActiveScene().tracks).toEqual(collision!);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});

test("a locked lane with room cannot swallow a linked clip displaced by a retime", () => {
	const { editor, ref } = setup(true, true, true, true);
	const before = editor.scenes.getActiveScene().tracks;
	const retime = { rate: 2 };
	preview.previewRetimeUpdate({ editor, ...ref, retime, previous: new Set() });
	const live = editor.timeline.getPreviewTracks();
	editor.timeline.updateElementRetime({ ...ref, retime });
	const landed = editor.scenes.getActiveScene().tracks;
	expect(landed.overlay.find((track) => track.id === "locked")).toEqual(before.overlay[0]);
	expect(landed.overlay.find((track) => track.elements.some((element) => element.id === "still"))?.id).toBe("track-still");
	expect(live).toEqual(landed);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});

test("a preview layout cannot cover another committed scene revision", () => {
	const { editor, ref } = setup(true, true, true);
	const before = editor.scenes.getActiveScene().tracks;
	preview.previewRetimeUpdate({ editor, ...ref, retime: { rate: 2 }, previous: new Set() });
	const draft = editor.timeline.getPreviewTrackLayout()!;
	expect(draft.overlay).toHaveLength(2);
	editor.scenes.updateSceneTracks({ tracks: { ...before, main: { ...before.main, name: "Updated" } } });
	const committed = editor.scenes.getActiveScene().tracks;
	expect(editor.timeline.getPreviewTrackLayout()).toBeNull();
	editor.timeline.previewTrackLayout({ before, tracks: draft });
	expect(editor.timeline.getPreviewTracks()).toBe(committed);
	expect(editor.timeline.isPreviewActive()).toBe(false);
});

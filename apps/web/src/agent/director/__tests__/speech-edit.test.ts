import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { AudioTrack, VideoElement } from "@/timeline";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");
let edit: typeof import("../speech-edit");
let review: typeof import("@/silence/remove");

beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes, wasm, edit, review] = await Promise.all([
		import("@/core"), import("@/timeline/scenes"), import("@/wasm"), import("../speech-edit"), import("@/silence/remove"),
	]);
});

const sec = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });

function start() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const clip: VideoElement = {
		id: "v", name: "Take", type: "video", mediaId: "file", startTime: sec(1),
		duration: sec(6), trimStart: sec(3), trimEnd: sec(4), params: {},
	};
	scene.tracks.main.elements = [clip];
	const audio: AudioTrack = {
		id: "a", name: "audio", label: "Mic", type: "audio", muted: false,
		elements: [{ ...clip, id: "mic", type: "audio", sourceType: "upload", mediaId: "mic" }],
	};
	const bed: AudioTrack = {
		id: "b", name: "bed", type: "audio", muted: false, locked: true,
		elements: [{ ...clip, id: "music", type: "audio", sourceType: "library", sourceUrl: "fixture" }],
	};
	scene.tracks.audio.push(audio, bed);
	const project: TProject = {
		metadata: { id: "movie", name: "Movie", createdAt: new Date(0), updatedAt: new Date(0), duration: sec(7) },
		scenes: [scene], currentSceneId: scene.id, version: 31,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const assets = ["file", "mic"].map(id => ({
		id, name: id, type: "video" as const, file: new File(["sample"], id), hasAudio: true,
	}));
	spyOn(editor.media, "getAssets").mockReturnValue(assets);
	const ref = { trackId: scene.tracks.main.id, elementId: clip.id };
	const scope = edit.captureSpeech(editor, ref);
	return { editor, project, ref, scope, audio, bed, assets };
}

afterEach(() => {
	core.EditorCore.peekInstance()?.save.stop();
	mock.restore();
	core.EditorCore.reset();
});

const request = [{ start: 3, end: 4 }, { start: 2.002, end: 3.2 }, { start: 4.3, end: 5 }];

test("snaps once, previews retained audio and applies one reversible ripple across tracks", () => {
	const { editor, scope, bed } = start();
	const plan = edit.prepareSpeechCut(editor, scope, request);
	expect(plan.ranges).toEqual([{ start: 2, end: 4 }, { start: 4.3, end: 5 }]);
	expect(plan.seconds).toBeCloseTo(2.7);
	expect(plan.trackNames).toEqual([scope.timeline.tracks.main.name, "Mic"]);
	expect(edit.speechJoinWindows(plan, 0)).toEqual([{ start: 1, end: 2 }, { start: 4, end: 4.3 }]);
	expect(edit.speechJoinWindows(plan, 1)).toEqual([{ start: 4, end: 4.3 }, { start: 5, end: 6 }]);
	expect(editor.command.depth()).toBe(0);
	const applied = edit.applySpeechCut(editor, plan);
	expect(editor.command.depth()).toBe(1);
	const after = editor.scenes.getActiveScene().tracks;
	expect(after.main.elements.map(c => c.startTime)).toEqual([sec(1), sec(2), sec(2.3)]);
	expect(after.audio[0].elements.map(c => c.trimStart)).toEqual([sec(3), sec(6), sec(7)]);
	expect(after.audio[1].elements).toEqual(bed.elements);
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("stale");
	review.undoReviewedCuts(editor, applied);
	expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
	expect(editor.scenes.getActiveScene().tracks.main.elements[0]).toEqual(expect.objectContaining(scope.clip));
	expect(edit.isSpeechCurrent(editor, scope)).toBe(false);
	editor.command.redo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(after);
});

test("cannot apply an old response after a project reload even with identical ids", () => {
	const { editor, scope, project } = start();
	const plan = edit.prepareSpeechCut(editor, scope, request);
	// Setting metadata on the current project is not a session change. Close and reopen it.
	editor.project.setActiveProject({ project: { ...project } });
	expect(edit.isSpeechCurrent(editor, scope)).toBe(true);
	editor.project.closeProject();
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: project.currentSceneId });
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("stale");
	expect(editor.command.depth()).toBe(0);
});

test("swapping the file, removing its audio or changing the frame rate invalidates review", () => {
	const { editor, scope, assets, project, ref } = start();
	const plan = edit.prepareSpeechCut(editor, scope, request);
	const old = assets[0].file;
	assets[0].file = new File(["sample"], "file");
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("stale");
	assets[0].file = old;
	assets[0].hasAudio = false;
	expect(() => edit.captureSpeech(editor, ref)).toThrow("source");
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("stale");
	assets[0].hasAudio = true;
	project.settings.fps = { numerator: 24, denominator: 1 };
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("stale");
});

test("a locked downstream track blocks a cut, a library bed starting before it is unaffected", () => {
	const { editor, scope, bed, audio } = start();
	const plan = edit.prepareSpeechCut(editor, scope, request);
	audio.locked = true;
	expect(() => edit.applySpeechCut(editor, plan)).toThrow("locked");
	audio.locked = false;
	bed.elements[0].startTime = sec(6);
	expect(() => edit.prepareSpeechCut(editor, scope, request)).toThrow("locked");
	expect(editor.command.depth()).toBe(0);
});

test("no destructive fallback for empty, invalid, out-of-clip or all-clip selection", async () => {
	const { editor, scope } = start();
	for (const cuts of [[], [{ start: 2.001, end: 2.002 }], [{ start: 1, end: Infinity }],
		[{ start: NaN, end: 2 }], [{ start: 0.99, end: 2 }], [{ start: 6, end: 8 }]]) {
		expect(() => edit.prepareSpeechCut(editor, scope, cuts)).toThrow("empty");
	}
	expect(() => edit.prepareSpeechCut(editor, scope, [{ start: 1, end: 7 }])).toThrow("whole");
	const plan = edit.prepareSpeechCut(editor, scope, [{ start: 1, end: 3 }]);
	expect(edit.speechJoinWindows(plan, 0)).toEqual([{ start: 3, end: 4 }]);
	await expect(edit.previewSpeechCut(editor, plan, AbortSignal.abort())).rejects.toHaveProperty("name", "AbortError");
	expect(editor.command.depth()).toBe(0);
});

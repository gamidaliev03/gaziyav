import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { Command } from "@/commands/base-command";
import type { EditorCore as Editor } from "@/core";
import type { TProject } from "@/project/types";
import type { VideoElement } from "@/timeline/types";

let core: typeof import("@/core");
let hearing: typeof import("@/hear/client");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");
let pauses: typeof import("./clip");
let cuts: typeof import("./remove");
let hearTools: typeof import("@/agent/hear-tools");
let video: VideoElement;

beforeAll(async () => {
	await installOpenCutWasm();
	[core, hearing, scenes, wasm, pauses, cuts, hearTools] = await Promise.all([
		import("@/core"), import("@/hear/client"), import("@/timeline/scenes"), import("@/wasm"), import("./clip"), import("./remove"), import("@/agent/hear-tools"),
	]);
	const { ZERO_MEDIA_TIME, mediaTimeFromSeconds } = wasm;
	video = {
		id: "voice-clip", name: "Synthetic voice", type: "video", mediaId: "media",
		startTime: ZERO_MEDIA_TIME, duration: mediaTimeFromSeconds({ seconds: 4 }), trimStart: ZERO_MEDIA_TIME, trimEnd: ZERO_MEDIA_TIME, params: {},
	};
});

function openProject(editor: Editor, id: string) {
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	scene.tracks.main.elements = [video];
	const project: TProject = {
		metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0), duration: video.duration },
		scenes: [scene], currentSceneId: scene.id, version: 31,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return editor.scenes.getActiveScene().tracks;
}

function start() {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	spyOn(editor.media, "getAssets").mockReturnValue([
		{ id: "media", name: "Synthetic", type: "video", file: new File([], "synthetic.mp4"), hasAudio: true },
	]);
	return { editor, tracks: openProject(editor, "Original") };
}

afterEach(() => {
	core.EditorCore.peekInstance()?.save.stop();
	mock.restore();
	core.EditorCore.reset();
});

test("a late clip pause plan cannot cut an opened project with the same clip IDs", async () => {
	const { editor, tracks } = start();
	const result = Promise.withResolvers<Awaited<ReturnType<typeof hearing.planPauses>>>();
	const plan = spyOn(hearing, "planPauses").mockReturnValue(result.promise);
	const pending = pauses.removePausesInClip({ trackId: tracks.main.id, elementId: video.id });
	expect(plan).toHaveBeenCalledTimes(1);
	const opened = openProject(editor, "Other");
	result.resolve({ cuts: [{ start: 1, end: 2, kind: "pause", kept: 0.2 }], rhythm: { pause: 0.2 } });
	const message = await pending;
	expect(editor.scenes.getActiveScene().tracks).toBe(opened);
	expect(editor.command.depth()).toBe(0);
	expect(message).toMatch(/timeline changed/i);
});

test("a late ChatGPT cut cannot cut tracks edited while snapping its ranges", async () => {
	const { editor, tracks } = start();
	const result = Promise.withResolvers<Awaited<ReturnType<typeof hearing.snapRanges>>>();
	spyOn(hearing, "snapRanges").mockReturnValue(result.promise);
	spyOn(hearing, "checkSeams").mockResolvedValue([]);
	const pending = hearTools.cutOutSeamless({ ranges: [{ from: 1, to: 2 }] }, new AbortController().signal);
	const observed = pending.catch((error: Error) => error.message);
	editor.timeline.updateTracks({ ...tracks, main: { ...tracks.main, elements: [{ ...video, name: "New edit" }] } });
	const edited = editor.scenes.getActiveScene().tracks;
	result.resolve([{ from: 1, to: 2, notes: [] }]);
	const message = await observed;
	expect(editor.scenes.getActiveScene().tracks).toBe(edited);
	expect(editor.command.depth()).toBe(0);
	expect(message).toMatch(/timeline changed/i);
});

test("unchecking the final pause leaves its review available to re-enable", () => {
	const { editor, tracks } = start();
	const { applyCuts, isCutReviewCurrent, reviseCuts } = cuts;
	const { TICKS_PER_SECOND, mediaTimeFromSeconds } = wasm;
	const range = { start: 1, end: 2 };
	const applied = applyCuts(editor, [range], TICKS_PER_SECOND);
	if (!applied) throw new Error("Expected a cut command");
	const cleared = reviseCuts(editor, applied, [], TICKS_PER_SECOND);
	if (!cleared) throw new Error("Expected the all-unchecked review to remain open");
	expect(cleared.applied).toBe(false);
	expect(isCutReviewCurrent(editor, cleared)).toBe(true);
	expect(editor.scenes.getActiveScene().tracks).toBe(tracks);
	expect(editor.command.depth()).toBe(0);
	expect(reviseCuts(editor, cleared, [range], TICKS_PER_SECOND)?.applied).toBe(true);
	expect(editor.command.depth()).toBe(1);
	expect(editor.timeline.getTotalDuration()).toBe(mediaTimeFromSeconds({ seconds: 3 }));
});

test("review Undo leaves newer commands alone even when they share its tracks", () => {
	const { editor } = start();
	const { applyCuts, reviseCuts, undoReviewedCuts } = cuts;
	const { TICKS_PER_SECOND } = wasm;
	const applied = applyCuts(editor, [{ start: 1, end: 2 }], TICKS_PER_SECOND);
	if (!applied) throw new Error("Expected a cut command");
	let renameValue = "Before";
	const unrelated = new class extends Command {
		execute() { renameValue = "After"; return undefined; }
		undo() { renameValue = "Before"; }
	}();
	editor.command.execute({ command: unrelated });
	expect(editor.scenes.getActiveScene().tracks).toBe(applied.timeline.tracks);
	undoReviewedCuts(editor, applied);
	expect(reviseCuts(editor, applied, [], TICKS_PER_SECOND)).toBeNull();
	expect(renameValue).toBe("After");
	expect(editor.command.latestCommand()).toBe(unrelated);
});

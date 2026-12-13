import { afterEach, beforeAll, expect, test } from "bun:test";
import { speechCuts, speechPhrases } from "@/agent/director/speech-plan";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TextElement, VideoElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");
let edit: typeof import("@/agent/director/speech-edit");
let subtitles: typeof import("@/agent/director/speech-subtitles");
let cuts: typeof import("@/silence/remove");

beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes, wasm, edit, subtitles, cuts] = await Promise.all([
		import("@/core"), import("@/timeline/scenes"), import("@/wasm"), import("@/agent/director/speech-edit"),
		import("@/agent/director/speech-subtitles"), import("@/silence/remove"),
	]);
});

afterEach(() => {
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

const sec = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });

function sceneWithSpeech(source: "video" | "audio") {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const { main, overlay, audio } = scene.tracks;
	const clip: VideoElement = {
		id: "video", name: "Take", type: "video", mediaId: "camera", startTime: sec(2), duration: sec(6),
		trimStart: sec(1), trimEnd: sec(2), params: {},
	};
	main.elements = [
		{ ...clip, id: "intro", startTime: sec(0), duration: sec(2) },
		clip,
		{ ...clip, id: "outro", startTime: sec(8), duration: sec(2) },
	];
	const caption = (id: string, start: number, end: number): TextElement => ({
		id, name: "Caption " + id, type: "text", startTime: sec(start), duration: sec(end - start),
		trimStart: sec(0), trimEnd: sec(0), params: { "caption.source": source },
	});
	overlay.push({
		id: "titles", name: "Titles", type: "text", hidden: false,
		elements: [caption("1", 2, 3.25), caption("2", 3.25, 6.5), caption("3", 6.5, 8)],
	});
	if (source === "video") {
		// This insert extends exactly one frame beyond the speech at either end.
		overlay.push({
			...main, id: "insert", name: "Insert",
			elements: [{ ...clip, id: "shot", startTime: sec(2 - 1 / 60), duration: sec(6 + 2 / 60) }],
		});
	}
	audio.push({
		id: "mic", name: "Mic", type: "audio", muted: false,
		elements: [{ ...clip, type: "audio", id: "audio", sourceType: "upload", mediaId: "mic", trimStart: sec(3), retime: { rate: 2 } }],
	}, {
		id: "bed", name: "Music", type: "audio", muted: false, locked: true,
		elements: [{
			id: "music", type: "audio", name: "Bed", sourceType: "library", sourceUrl: "music.wav",
			startTime: sec(0), duration: sec(10), trimStart: sec(0), trimEnd: sec(0), params: {},
		}],
	});
	const project: TProject = {
		metadata: { id: "movie", name: "Movie", createdAt: new Date(0), updatedAt: new Date(0), duration: sec(10) },
		scenes: [scene], currentSceneId: scene.id, version: 31,
		settings: { fps: { numerator: 60, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	};
	editor.media.setAssets({ assets: [
		{ id: "camera", name: "Camera", type: "video", file: new File(["v"], "camera.mp4"), hasAudio: true },
		{ id: "mic", name: "Mic", type: "audio", file: new File(["a"], "mic.wav"), hasAudio: true },
	] });
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const ref = { trackId: source === "video" ? main.id : "mic", elementId: source };
	editor.selection.setSelectedElements({ elements: [ref] });
	const scope = edit.captureSpeech(editor, ref);
	const lines = source === "audio" ? subtitles.subtitlePhrases({
		clip: scope.clip, fileName: "mic.srt",
		input: [
			"1\n00:00:02,000 --> 00:00:05,500\nСтарт.",
			"2\n00:00:05,500 --> 00:00:12,000\nОставить.",
			"3\n00:00:12,000 --> 00:00:16,000\nСтоп.",
		].join("\n\n"),
	}) : speechPhrases({ source: "clip", from: 2, to: 8, words: [
		{ text: "Старт.", start: 2, end: 3.25 },
		{ text: "Оставить.", start: 3.25, end: 6.5 },
		{ text: "Стоп.", start: 6.5, end: 8 },
	] }, true);
	const plan = (ids: string[]) => edit.prepareSpeechCut(editor, scope, speechCuts(lines, ids, true));
	return { editor, ref, scope, plan, tracks: () => editor.scenes.getActiveScene().tracks };
}

test("cutting both edge cues on a trimmed 2× mic keeps video and titles in sync and undoes in one step", () => {
	const { editor, ref, plan, tracks } = sceneWithSpeech("audio");
	editor.command.isRippleEnabled = true;
	const before = structuredClone(tracks());
	const cut = plan(["p3", "p1"]);
	expect(cut.ranges).toEqual([{ start: 2, end: 3.25 }, { start: 6.5, end: 8 }]);
	expect(cut.seconds).toBe(2.75);
	expect(cut.trackNames).toEqual(["Titles", before.main.name, "Mic"]);
	expect(edit.speechJoinWindows(cut, 0)).toEqual([{ start: 3.25, end: 4.25 }]);
	expect(edit.speechJoinWindows(cut, 1)).toEqual([{ start: 5.5, end: 6.5 }]);
	expect(editor.command.depth()).toBe(0);
	const review = edit.applySpeechCut(editor, cut);
	const after = tracks();
	expect(editor.command.depth()).toBe(1);
	expect(after.main.elements).toMatchObject([
		before.main.elements[0],
		{ id: "video", startTime: sec(2), duration: sec(3.25), trimStart: sec(2.25), trimEnd: sec(3.5) },
		{ ...before.main.elements[2], startTime: sec(5.25) },
	]);
	expect(after.audio[0].elements).toMatchObject([
		{ id: "audio", startTime: sec(2), duration: sec(3.25), trimStart: sec(5.5), trimEnd: sec(5) },
	]);
	expect(after.overlay[0].elements).toHaveLength(1);
	expect(after.overlay[0].elements[0]).toEqual({ ...before.overlay[0].elements[1], startTime: sec(2) });
	expect(after.audio[1]).toEqual(before.audio[1]);
	cuts.undoReviewedCuts(editor, review);
	expect(tracks()).toEqual(before);
	expect(editor.selection.getSelectedElements()).toEqual([ref]);
	expect(editor.command.isRippleEnabled).toBe(true);
	editor.command.redo();
	expect(tracks()).toEqual(after);
	expect(editor.command.isRippleEnabled).toBe(true);
});

for (const { id, head, tail, edge, kept } of [
	{ id: "p1", head: 1.25, tail: 0, edge: 0, kept: 2 - 1 / 60 },
	{ id: "p3", head: 0, tail: 1.5, edge: 1, kept: 6.5 },
]) {
	test(`cutting ${id} from the video retains the adjacent frame of a crossing overlay at 60 fps`, () => {
		const { editor, plan, tracks } = sceneWithSpeech("video");
		edit.applySpeechCut(editor, plan([id]));
		const { main, audio, overlay } = tracks();
		const duration = sec(6 - head - tail);
		expect(main.elements[1]).toMatchObject({
			id: "video", startTime: sec(2), duration, trimStart: sec(1 + head), trimEnd: sec(2 + tail),
		});
		expect(audio[0].elements[0]).toMatchObject({
			id: "audio", startTime: sec(2), duration, trimStart: sec(3 + 2 * head), trimEnd: sec(2 + 2 * tail),
		});
		expect(overlay[1].elements).toHaveLength(2);
		expect(overlay[1].elements[edge]).toMatchObject({ startTime: sec(kept), duration: sec(1 / 60) });
	});
}

test("one retained frame between two edge cuts survives review, both join windows and commit", () => {
	const { editor, scope, tracks } = sceneWithSpeech("video");
	const cut = edit.prepareSpeechCut(editor, scope, [{ start: 2, end: 4 }, { start: 4.017, end: 8 }]);
	const retained = [{ start: 4, end: 4 + 1 / 60 }];
	expect(edit.speechJoinWindows(cut, 0)).toEqual(retained);
	expect(edit.speechJoinWindows(cut, 1)).toEqual(retained);
	edit.applySpeechCut(editor, cut);
	expect(tracks().main.elements[1]).toMatchObject({ id: "video", startTime: sec(2), duration: sec(1 / 60) });
	expect(tracks().audio[0].elements[0]).toMatchObject({ id: "audio", startTime: sec(2), duration: sec(1 / 60) });
});

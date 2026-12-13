import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { Draft } from "../edit";
import { readStoryboard, storyboardPrompt, StoryboardCorrection } from "../storyboard";

let core: typeof import("@/core");
let director: typeof import("../edit");
let ticks: number;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	director = await import("../edit");
	ticks = (await import("@/wasm")).TICKS_PER_SECOND;
});

async function setup(brief = 'Fast 9:16, music only, 6s, title "Private birthday"') {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Private scene", isMain: true });
	const project = {
		metadata: { id: "private-project", name: "Private name", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const file = new File(["private content"], "private-name.mov");
	const video = { id: "private-take", name: "/Users/private/film.mov", type: "video" as const, width: 1280, height: 720, duration: 9, file };
	const assets: MediaAsset[] = [
		video,
		{ type: "audio", id: "private-track", name: "song.wav", duration: 4, file },
		{ type: "image", id: "private-photo", name: "family.jpeg", width: 600, height: 800, file },
		{ ...video, id: "not-selected" },
	];
	editor.media.getAssets = () => assets;
	const controller = new AbortController();
	const ids = [assets[1].id, assets[2].id, assets[0].id];
	const draft = await director.prepareCut(editor, { ids, brief, signal: controller.signal });
	return { editor, controller, draft, assets };
}

function sample(draft: Draft) {
	return JSON.parse(storyboardPrompt(draft, false).split("\n").at(-1)!) as {
		request: string;
		shots: { source: number; from: number; frames: number }[];
	};
}

const photo = { source: 2, from: 0, frames: 36 };
const excerpt = { source: 3, from: 60, frames: 12 };

describe("external storyboard", () => {
	test("prompts use selected order, real fit, marked frames and measured beats without any personal text or media", async () => {
		const { draft } = await setup('Быстрый рилс на 6 секунд под музыку, без обрезки, титр «Private», contact@example.org');
		draft.sources[2].range = { start: 1.01, end: 3.99 };
		draft.beats = [0, 0.5, 0.501, NaN, 2, 20];
		for (const asset of draft.byId.values()) {
			Object.defineProperty(asset, "file", { get() { throw new Error("Unexpected media access"); } });
		}
		for (const ru of [true, false]) {
			const prompt = storyboardPrompt(draft, ru);
			expect(prompt).not.toMatch(/private|users|family|song\.wav|\.mov|contact|example\.org|not-selected/i);
			expect(prompt).toContain(ru ? "целых кадрах" : "whole project frames");
			expect(prompt).toContain("1 audio 4.000s [0,120) MUSIC");
			expect(prompt).toContain("2 photo from=0 OK");
			expect(prompt).toContain("3 video 2.933s [31,119) OK");
			expect(prompt).toContain('"beatFrames":[15,60]');
			expect(prompt).toContain('"targetFrames":180');
			expect(prompt).toContain('"fit":true');
			expect(prompt).toContain('"pace":"fast"');
			expect(prompt).toContain('"width":1080,"height":1920');
			expect(prompt).toBe(storyboardPrompt(draft, ru));
		}
	});

	test("the final JSON is editable, works in one fenced block, preserves titles locally and supports further edits", async () => {
		const { draft } = await setup();
		const example = sample(draft);
		const fromExample = readStoryboard(draft, JSON.stringify(example), true);
		expect(fromExample.plan).toEqual(draft.plan);
		expect(fromExample.intent.title).toBe("Private birthday");
		const text = JSON.stringify({ ...example, shots: [excerpt, photo], title: "  Лето: 9:16 🌅  " });
		const next = readStoryboard(draft, "```json\n" + text + "\n```", true);
		expect(next.intent.title).toBe("Лето: 9:16 🌅");
		expect(storyboardPrompt(next, false)).not.toContain("Лето");
		const followUp = sample(next);
		expect(followUp.request).not.toBe(example.request);
		expect(() => readStoryboard(next, text, false)).toThrow("another plan");
		expect(readStoryboard(next, JSON.stringify({ ...followUp, title: "" }), false).intent.title).toBeUndefined();
		expect(draft.intent.title).toBe("Private birthday");
	});

	test("a single fenced chat reply can include prose but a second plan is never guessed", async () => {
		const { draft } = await setup();
		const json = JSON.stringify({ ...sample(draft), title: "Test {a}: 9:16" });
		const block = "```JSON\r\n" + json + "\r\n```";
		const read = (text: string) => readStoryboard(draft, text, false);
		expect(read("Here you go!\n  " + block + "\n\nГотово.").intent.title).toBe("Test {a}: 9:16");
		expect(read("\uFEFF" + block).plan).toEqual(draft.plan);
		for (const text of [
			json + "\n" + block, block + "\n" + json, block + "\n" + block,
			"\n```js\n" + json + "\n```", block + " extra", block.slice(0, -3),
			"Here is a plan\n" + json, "x".repeat(32768) + "\n" + block,
			block.replace('"shots":', '"shots":[],"shots":'),
		]) expect(() => read(text)).toThrow();
	});

	test("timing corrections are explicit, reversible and only available for a complete current plan", async () => {
		const { draft, editor, controller } = await setup("3s");
		const { request } = sample(draft);
		const overrun = { source: 3, from: 251, frames: 25 };
		const data = { request, title: "Вечер", shots: [overrun, { ...photo, from: 10 }, excerpt] };
		const text = JSON.stringify(data);
		const original = JSON.stringify(draft.plan);
		function failure(value: string) {
			try {
				readStoryboard(draft, value, true);
			} catch (error) {
				return error;
			}
			throw new Error("Unexpected acceptance");
		}
		const issue = failure(text);
		if (!(issue instanceof StoryboardCorrection)) throw issue;
		expect(issue.changes).toHaveLength(2);
		expect(issue.changes[0]).toContain("19");
		expect(issue.changes[1]).toContain("0");
		expect(JSON.parse(issue.corrected)).toEqual({ ...data, shots: [{ ...overrun, frames: 19 }, photo, excerpt] });
		expect(JSON.stringify(draft.plan)).toBe(original);
		expect(editor.command.canUndo()).toBe(false);
		for (const invalid of [
			{ ...data, request: "old" }, { ...data, title: "<title>" }, { ...data, mode: "replace" },
			...[{ ...excerpt, source: 1 }, { ...excerpt, source: 99 }, { ...excerpt, from: -1 },
				{ ...excerpt, from: 270 }, { ...excerpt, frames: 0 }, { ...photo, frames: 5400 },
				{ ...excerpt, extra: "ignored" }].map(shot => ({ ...data, shots: [overrun, shot] })),
		]) expect(failure(JSON.stringify(invalid))).not.toBeInstanceOf(StoryboardCorrection);
		const repaired = readStoryboard(draft, issue.corrected, true);
		expect(repaired.plan.frames).toBe(67);
		expect(repaired.intent.title).toBe("Вечер");
		expect(editor.command.canUndo()).toBe(false);
		director.applyCut(editor, repaired);
		editor.command.undo();
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		controller.abort();
		expect(() => readStoryboard(draft, issue.corrected, true)).toThrow("отменён");
	});

	test("clip order, exact trims, photo holds and repeats apply in a single undoable edit", async () => {
		const { draft, editor } = await setup();
		const before = JSON.stringify(draft.plan);
		const text = JSON.stringify({ request: sample(draft).request, title: "Dusk", shots: [excerpt, photo, excerpt] });
		const imported = readStoryboard(draft, text, false);
		expect(editor.command.canUndo()).toBe(false);
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		expect(JSON.stringify(draft.plan)).toBe(before);
		for (const key of ["projectId", "sceneId", "session", "revision", "tracks", "ids", "sources", "format", "byId", "music", "bpm", "beats", "signal", "at"] as const) {
			expect(imported[key]).toBe(draft[key]);
		}
		expect(imported.plan.shots).toEqual([
			{ id: "private-take", at: 0, from: 60, frames: 12 },
			{ id: "private-photo", at: 12, from: 0, frames: 36 },
			{ id: "private-take", at: 48, from: 60, frames: 12 },
		]);
		expect(director.applyCut(editor, imported).seconds).toBe(2);
		const tracks = editor.scenes.getActiveScene().tracks;
		expect(tracks.main.elements[0]).toMatchObject({ type: "video", trimStart: 2 * ticks, duration: ticks * 0.4, isSourceAudioEnabled: false });
		expect(tracks.main.elements[1]).toMatchObject({ type: "image", startTime: ticks * 0.4, duration: ticks * 1.2 });
		expect(tracks.main.elements[2]).toMatchObject({ type: "video", startTime: ticks * 1.6, trimStart: 2 * ticks });
		expect(tracks.main.elements[2].id).not.toBe(tracks.main.elements[0].id);
		expect(tracks.audio[0].elements[0]).toMatchObject({ mediaId: "private-track", duration: 2 * ticks });
		expect(tracks.overlay[0].elements[0].name).toBe("Dusk");
		expect(() => director.applyCut(editor, imported)).toThrow("stale");
		editor.command.undo();
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		expect(editor.command.canUndo()).toBe(false);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(tracks);
	});

	test("absolute source frames stay inside the marked interval and the requested media kind", async () => {
		const { draft } = await setup("videos only, 3s");
		draft.sources[2].range = { start: 1.01, end: 3.99 };
		const { request } = sample(draft);
		const read = (shot: unknown) => readStoryboard(draft, JSON.stringify({ request, shots: [shot] }), false);
		expect(read({ source: 3, from: 31, frames: 88 }).plan.frames).toBe(88);
		for (const shot of [
			photo, { ...excerpt, source: 1 }, { ...excerpt, source: 0 }, { ...excerpt, source: 4 },
			{ ...excerpt, from: 30 }, { ...excerpt, from: 31, frames: 89 }, { ...excerpt, from: 119 },
			{ ...excerpt, from: 270 }, { ...excerpt, from: Number.MAX_SAFE_INTEGER },
		]) expect(() => read(shot)).toThrow("Shot 1");
		expect(() => readStoryboard(draft, JSON.stringify({ request, shots: [excerpt, photo] }), true)).toThrow("Отрезок 2");
	});

	test("fractional fps never rounds beyond 180 seconds, even over hundreds of repeated holds", async () => {
		const { draft } = await setup("180s photos only");
		for (const fps of [1, 23.976, 25, 30_000 / 1001, 60, 240]) {
			const adjusted = { ...draft, fps };
			const { request } = sample(adjusted);
			const read = (frames: number[]) => readStoryboard(adjusted, JSON.stringify({
				request, shots: frames.map((count) => ({ ...photo, frames: count })),
			}), false);
			const max = Math.floor(180 * fps);
			expect(read([max]).plan.frames).toBe(max);
			expect(() => read([max, 1])).toThrow("180 seconds");
			if (fps >= 2) expect(read(Array(240).fill(1)).plan.frames).toBe(240);
			expect(() => read(Array(241).fill(1))).toThrow("240");
		}
		for (const fps of [NaN, Infinity, 0, 0.1, 241]) {
			expect(() => storyboardPrompt({ ...draft, fps }, true)).toThrow("кадров");
			expect(() => readStoryboard({ ...draft, fps }, "{}", false)).toThrow("frame rate");
		}
	});

	test("unsupported fields, strings posing as numbers, malformed JSON and hidden rounding are rejected", async () => {
		const { draft } = await setup("3s");
		const { request } = sample(draft);
		const data = { request, shots: [photo] };
		const read = (text: string) => readStoryboard(draft, text, false);
		for (const part of [
			{ ...photo, from: 1 }, { ...photo, from: -1 }, { ...photo, frames: 0 }, { ...photo, frames: 1.2 },
			{ ...excerpt, source: "3" }, { ...excerpt, frames: "one" }, { ...excerpt, frames: null }, null,
			{ ...excerpt, source: "../film.mp4" }, { ...excerpt, at: 0 }, { ...excerpt, file: "film.mov" },
		]) expect(() => read(JSON.stringify({ request, shots: [part] }))).toThrow();
		for (const extra of [
			{ fps: 1 }, { replace: true }, { mode: "replace" }, { projectId: "other" }, { url: "https://example.org" },
			{ shots: [] }, { shots: {} }, { title: false }, { title: "a".repeat(73) }, { title: "bad\nline" },
			{ title: "/Users/private" }, { title: "<b>text</b>" }, { title: "javascript:alert(1)" },
		]) expect(() => read(JSON.stringify({ ...data, ...extra }))).toThrow();
		const valid = JSON.stringify(data);
		for (const text of [
			"Not JSON", "Explanation: " + valid, valid + valid, " ".repeat(32_769) + valid,
			valid.replace('"from":0', '"from":0,"from":0'), valid.replace('"frames":36', '"frames":36.00000000000000001'),
			valid.replace('"frames":36', '"frames":1e-500'), valid.replace("{", '{"__proto__":{},'),
			"```json\n" + valid + "\n``` extra", JSON.stringify([{ ...data }]),
		]) expect(() => read(text)).toThrow();
	});

	test("a different draft, changed file or cancelled preview cannot redirect an import", async () => {
		const { editor, draft, controller, assets } = await setup("4s");
		const text = JSON.stringify(sample(draft));
		const other = { ...draft };
		storyboardPrompt(other, false);
		expect(() => readStoryboard(other, text, false)).toThrow("another plan");
		const answer = readStoryboard(draft, text, false);
		assets[0].file = new File(["other"], "private-name.mov");
		expect(() => director.applyCut(editor, answer)).toThrow("stale");
		controller.abort();
		expect(() => readStoryboard(draft, text, true)).toThrow("отменён");
		expect(editor.command.canUndo()).toBe(false);
	});
});

import { describe, expect, test } from "bun:test";
import type { Draft } from "../edit";
import { FORMATS, planShots, readCutBrief, sourceFrames, type CutSource } from "../plan";
import { buildVariations } from "../variations";

function draftFor(selection: CutSource[], brief: string, fps = 30, beats: number[] = []): Draft {
	const sources = selection.map(({ id, type, duration, range }) => ({
		id,
		type,
		duration,
		range: range ?? null,
	}));
	const byId: Draft["byId"] = new Map();
	for (const source of sources) {
		byId.set(source.id, {
			id: source.id,
			type: source.type,
			name: source.id,
			duration: source.duration,
			get file(): File {
				throw new Error("Variations cannot read the media again");
			},
		});
	}
	const intent = readCutBrief(brief);
	const music = sources.find((source) => source.type === "audio");
	const format = FORMATS[intent.aspect ?? "16:9"];
	return {
		projectId: "project",
		sceneId: "scene",
		revision: 11,
		session: 8,
		at: 0,
		tracks: {
			main: { id: "main", name: "Main", type: "video", elements: [], hidden: false, muted: false },
			audio: [],
			overlay: [],
		},
		canvas: format,
		format,
		fps,
		signal: new AbortController().signal,
		ids: sources.map((s) => s.id),
		sources,
		byId,
		intent,
		music: music ? { asset: byId.get(music.id)!, ...sourceFrames(music, fps) } : null,
		bpm: beats.length ? 120 : null,
		beats,
		plan: planShots(sources, intent, fps, beats),
	};
}

const photos: CutSource[] = ["a", "b", "c", "d", "e", "f"].map((id) => ({ type: "image", id }));
const beats = Array.from({ length: 50 }, (_, i) => 0.17 + i * 0.5);
const music: CutSource = { type: "audio", id: "track", duration: 35, range: { start: 5, end: 30 } };
const take: CutSource = { type: "video", id: "take", duration: 120, range: { start: 10.5, end: 99.6 } };

describe("local edit variations", () => {
	test("retains the exact original and all commit guards, soundtrack, title and format without reading files", () => {
		const draft = draftFor([...photos, music], '16s 9:16 with music, title "Forest", no crop', 30, beats);
		const initial = JSON.stringify(draft.plan);
		for (const shot of draft.plan.shots) Object.freeze(shot);
		Object.freeze(draft.plan.shots);
		Object.freeze(draft.sources);
		Object.freeze(draft.beats);
		const versions = buildVariations(draft, [...draft.byId.values()]);
		expect(versions.map(({ id }) => id)).toEqual(["original", "pulse", "story"]);
		expect(versions[0].draft).toBe(draft);
		expect(new Set(versions.map(({ draft }) => draft.plan.shots[0].id)).size).toBe(3);
		for (const { draft: variant } of versions) {
			for (const key of [
				"projectId",
				"sceneId",
				"session",
				"revision",
				"tracks",
				"ids",
				"sources",
				"format",
				"byId",
				"music",
				"bpm",
				"beats",
				"signal",
			] as const) {
				expect(variant[key]).toBe(draft[key]);
			}
			expect(variant.intent).toMatchObject({ title: "Forest", aspect: "9:16", fit: true, music: true });
			expect(variant.plan.frames).toBe(draft.plan.frames);
			expect(variant.plan.target).toBe(draft.plan.target);
			const hits = new Set(beats.map((b) => Math.round(b * draft.fps)));
			for (const shot of variant.plan.shots.slice(1)) expect(hits.has(shot.at)).toBe(true);
		}
		expect(JSON.stringify(draft.plan)).toBe(initial);
		expect(buildVariations(draft).map((v) => v.draft.plan)).toEqual(versions.map((v) => v.draft.plan));
	});

	test("uses different sections of one long take; all windows stay ordered and inside the marked range", () => {
		for (const fps of [23.976, 25, 29.97, 30, 60]) {
			const draft = draftFor([take, music], "15s with music", fps, beats);
			const versions = buildVariations(draft);
			expect(versions).toHaveLength(3);
			const [original, pulse, story] = versions.map(({ draft }) => draft.plan.shots);
			expect(pulse[0].from).toBeLessThan(original[0].from);
			expect(story[0].from).toBeGreaterThan(original[0].from);
			expect(pulse.length).toBeGreaterThan(original.length);
			expect(story.length).toBeLessThan(original.length);
			const { start, count } = sourceFrames(take, fps);
			for (const shots of [original, pulse, story]) {
				let end = start,
					cursor = 0;
				for (const shot of shots) {
					expect(shot.id).toBe(take.id);
					expect(shot.at).toBe(cursor);
					expect(shot.frames).toBeGreaterThan(0);
					expect(shot.from).toBeGreaterThanOrEqual(end);
					end = shot.from + shot.frames;
					expect(end).toBeLessThanOrEqual(start + count);
					cursor += shot.frames;
				}
				expect(cursor).toBe(draft.plan.frames);
			}
		}
	});

	test("uses only the requested sources, captures the marked range once and honours reverse order", () => {
		const draft = draftFor([take, ...photos, music], "14s reverse order, photos only");
		const provided = [{ id: "unselected" }, ...draft.sources.slice(0, 4)];
		for (const { draft: variant } of buildVariations(draft, provided).slice(1)) {
			const ids = variant.plan.shots.map((s) => s.id);
			expect(new Set(ids).size).toBe(ids.length);
			expect(ids.every((id) => ["a", "b", "c"].includes(id))).toBe(true);
			expect(ids.slice(1)).toEqual(["c", "b", "a"].filter((id) => id !== ids[0]).slice(0, ids.length - 1));
		}
		const single = draftFor([take], "2s");
		const changedMetadata = [{ ...take, range: { start: 0, end: 2 } }];
		for (const { draft: variant } of buildVariations(single, changedMetadata)) {
			expect(variant.plan.shots[0].from).toBeGreaterThanOrEqual(Math.ceil(take.range!.start * single.fps));
		}
	});

	test("a static image, exhausted clip or cancelled draft never gets decorative duplicates", () => {
		for (const source of [photos[0], { ...take, range: { start: 3, end: 5 } }]) {
			const draft = draftFor([source, music], "15s with music", 30, beats);
			expect(buildVariations(draft)).toHaveLength(1);
		}
		const cancelled = draftFor(photos, "20s");
		const controller = new AbortController();
		controller.abort();
		expect(buildVariations({ ...cancelled, signal: controller.signal })).toHaveLength(1);
	});

	test("two photos have distinct timings; a short selection keeps its honest length and target", () => {
		const teaser = buildVariations(draftFor(photos.slice(0, 2), "2s"));
		expect(teaser.map((v) => v.draft.plan.shots.map((s) => s.id))).toEqual([["a"], ["b", "a"], ["b"]]);
		const slides = buildVariations(draftFor(photos.slice(0, 2), "20s"));
		expect(new Set(slides.map(({ draft }) => draft.plan.shots[0].frames)).size).toBe(3);
		for (const { draft } of slides) {
			expect(draft.plan.shots.map((s) => s.id).sort()).toEqual(["a", "b"]);
			expect(draft.plan.shots[1].at + draft.plan.shots[1].frames).toBe(600);
		}
		const short = draftFor(
			photos.slice(0, 3).map(({ id }) => ({ id, type: "video", duration: 0.75 })),
			"30s",
		);
		const versions = buildVariations(short);
		expect(versions).toHaveLength(3);
		for (const { draft } of versions) {
			expect(draft.plan.frames).toBe(66);
			expect(draft.plan.target).toBe(900);
		}
	});
});

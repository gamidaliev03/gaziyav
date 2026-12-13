import { describe, expect, test } from "bun:test";
import { chatBrief } from "../brief";
import { planShots, readCutBrief, type CutSource } from "../plan";

describe("Auto edit brief and source windows", () => {
	test("Russian and English prompts agree and a title cannot override the edit", () => {
		const ru = readCutBrief('Динамичный рилс 15с под музыку, титр «60 секунд тишины»');
		expect(ru).toMatchObject({ seconds: 15, pace: "fast", title: "60 секунд тишины", music: true, aspect: "9:16" });
		expect(readCutBrief('Fast 15 s Shorts with music, title "60 секунд тишины"')).toEqual(ru);
		expect(readCutBrief("спокойный 1:1 без музыки, 1,5 мин")).toMatchObject({ seconds: 90, music: false, pace: "slow", aspect: "1:1" });
		expect(readCutBrief("16:9 slow, no music")).toMatchObject({ music: false, pace: "slow", aspect: "16:9" });
		expect(readCutBrief("1:1 с музыкой, 23 секунды")).toMatchObject({ seconds: 23, music: true, aspect: "1:1" });
		expect(readCutBrief("9:16 с музыкой")).toMatchObject({ seconds: 15, music: true, aspect: "9:16" });
		expect(readCutBrief("4:5, mute, reverse order, no crop")).toMatchObject({ mute: true, reverse: true, fit: true, aspect: "4:5" });
	});
	test("no looping, invalid durations and audio-only pools", () => {
		expect(planShots([{ type: "video", id: "a", duration: 2 }], readCutBrief("15s"), 30).frames).toBe(60);
		expect(planShots([{ type: "audio", id: "a", duration: 10 }, { type: "video", id: "x", duration: NaN }], readCutBrief("15s"), 30).frames).toBe(0);
		expect(planShots([{ type: "image", id: "a" }], readCutBrief("1 min"), 30).shots).toEqual([{ id: "a", at: 0, frames: 1800, from: 0 }]);
	});
	test("beat grid moves interior edits without changing requested end", () => {
		const sources: CutSource[] = Array.from({ length: 4 }, (_, i) => ({ id: String(i), type: "image" }));
		const plan = planShots(sources, readCutBrief("10 s with music"), 30, [2.3, 5, 7.7]);
		expect(plan.shots.map((s) => s.at)).toEqual([0, 69, 150, 231]);
		expect(plan.frames).toBe(300);
	});
	test("finite inputs, marked ranges, no overlap, no holes, all supported rates", () => {
		for (const fps of [23.976, 24, 25, 29.97, 30, 50, 60]) for (const brief of ["fast 3s", "15s", "slow 50s", "180s"]) {
			const a = { type: "video" as const, id: "a", duration: 100, range: { start: 1.53, end: 90.25 } };
			const b = { type: "video" as const, id: "b", duration: 1.23 };
			const plan = planShots([a, b], readCutBrief(brief), fps, [1, 2.7, 3.9, 5]);
			let at = 0;
			const used = new Map<string, number>();
			for (const shot of plan.shots) {
				expect(shot.at).toBe(at);
				expect(shot.frames).toBeGreaterThan(0);
				expect(shot.from).toBeGreaterThanOrEqual(used.get(shot.id) ?? (shot.id === "a" ? 1.53 * fps : 0));
				expect(shot.from + shot.frames).toBeLessThanOrEqual((shot.id === "a" ? 90.25 : 1.23) * fps);
				used.set(shot.id, shot.from + shot.frames);
				at += shot.frames;
			}
			expect(at).toBe(plan.frames);
			expect(at).toBeLessThanOrEqual(plan.target);
		}
	});
	test("each photo appears once in the requested order even in long edits", () => {
		const sources: CutSource[] = [
			{ type: "image", id: "a" },
			{ type: "video", id: "b", duration: 0.5 },
			{ type: "image", id: "c" },
		];
		const plan = planShots(sources, readCutBrief("60s reverse order"), 30);
		expect(plan.frames).toBe(1800);
		expect(plan.shots.map((s) => s.id)).toEqual(["c", "b", "a"]);
		expect(plan.shots.map((s) => s.frames)).toEqual([893, 15, 892]);
		expect(planShots(sources, readCutBrief("30s photos only"), 30).shots.map((s) => s.id)).toEqual(["a", "c"]);
		expect(planShots(sources, readCutBrief("30s video only"), 30).frames).toBe(15);
	});
	test("short videos are not reordered to fill gaps and fit within the actual footage", () => {
		const sources = Array.from({ length: 5 }, (_, i) => ({ type: "video" as const, id: String(i), duration: 0.65 }));
		const plan = planShots(sources, readCutBrief("slow 6s"), 30);
		expect(plan.shots.map((s) => s.id)).toEqual(["0", "1", "2", "3", "4"]);
		expect(plan.frames).toBe(95);
	});
	test("the external prompt contains counts, never asset ids, file names or file contents", () => {
		const sources = [{ type: "video" as const, id: "PRIVATE-ID", duration: 33.6, name: "PRIVATE-MOVIE.mp4", file: new File(["PRIVATE-FILE"], "PRIVATE-CLIP") }];
		for (const ru of [true, false]) {
			const prompt = chatBrief(sources, ru);
			expect(prompt).toContain("33");
			expect(prompt).not.toContain("PRIVATE");
		}
	});
});

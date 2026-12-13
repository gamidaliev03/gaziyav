import { describe, expect, test } from "bun:test";
import { episodeAtNight, isNightText } from "../night";
import { episodePrompt, planEpisode, readEpisode, suggestedRoles } from "../plan";

describe("episode lighting", () => {
	test("a spoken reveal sets the whole film, including imported dialogue", () => {
		for (const brief of [
			"Мультфильм про котят. Мама: Кто выключил свет? Малыш: Я поймал ночь! Папа: Тогда выпусти звёзды.",
			"Kittens. Mom: Who turned out the lights? Kid: I caught the night! Dad: Then let the stars out.",
		]) {
			const film = planEpisode(brief, true);
			expect(isNightText(film.title)).toBe(false);
			expect(episodeAtNight(film)).toBe(true);
			const json = episodePrompt(brief, true, "night-1").split("\n").at(-1)!;
			expect(episodeAtNight(readEpisode(json, "night-1", true))).toBe(true);
			const scenes = film.scenes.map(scene => ({ ...scene, line: "Hello!" }));
			expect(episodeAtNight({ ...film, scenes })).toBe(false);
			expect(episodeAtNight({ ...film, scenes, title: "Полночь" })).toBe(true);
		}
	});

	test("the brief can direct the lighting without changing a requested plot or quoted title", () => {
		for (const brief of ["Ночная гонка котят", "Kittens racing at night"]) {
			const film = planEpisode(brief, false);
			expect(film.title).toBe("First Prize");
			expect(episodeAtNight(film)).toBe(true);
			expect(episodeAtNight({ ...film, portrait: true })).toBe(true);
		}
		const script = "Котята ночью «Догонялки»\nМама: Где ты?\nМалыш: Угадай!\nПапа: Нашёл!";
		expect(planEpisode(script, true).title).toBe("Догонялки");
		expect(episodeAtNight(planEpisode(script, true))).toBe(true);
	});

	test("a night request has a bilingual story with voices and the requested timing", () => {
		for (const ru of [true, false]) {
			const film = planEpisode(ru ? "Котята ночью 9:16 12 с" : "Kittens at midnight 9:16 12s", ru);
			expect(film.cast).toBe("cats");
			expect(film.portrait).toBe(true);
			expect(isNightText(film.title)).toBe(true);
			expect(suggestedRoles(film)).toEqual(["mom", "kid", "dad", "kid", "mom", "kid"]);
			expect(film.scenes.reduce((sum, scene) => sum + Math.round(scene.seconds * 10), 0)).toBe(120);
		}
	});

	test("existing plots and incidental syllables keep their original lighting", () => {
		for (const text of ["ночник", "одиночка", "рыночный", "не ночью", "knight", "nightmare", "not at night"]) {
			expect(isNightText(text)).toBe(false);
		}
		for (const plot of ["stools", "boxes", "cups", "cats", "hide and seek", "race", "dance", "jump"]) {
			for (const ru of [true, false]) expect(episodeAtNight(planEpisode(plot, ru))).toBe(false);
		}
	});
});

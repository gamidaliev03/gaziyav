import { describe, expect, test } from "bun:test";
import { wantsEpisode } from "../intent";
import { episodePrompt, hasOwnDialogue, planEpisode, readEpisode, suggestedRoles } from "../plan";

const header = "Мультфильм про котят 9:16.";
const lines = ["Кто выключил свет?", "Я поймал ночь!", "Тогда выпусти звёзды."];
const speakers = ["Мама", "Малыш", "Папа"];
const dialogue = lines.map((line, i) => speakers[i] + ": " + line);
const brief = [header, ...dialogue].join(" ");

describe("a creator's own dialogue", () => {
	test("inline, pasted and CRLF dialogue give the same shot list and speakers", () => {
		const story = planEpisode(brief, true);
		expect(hasOwnDialogue(story)).toBe(true);
		expect(story).toMatchObject({ cast: "cats", title: lines[0], portrait: true });
		expect(story.scenes.map(s => s.line)).toEqual(lines);
		expect(story.scenes.map(s => s.action)).toEqual(["gather", "jump", "home"]);
		expect(story.scenes[2].seconds).toBeGreaterThan(story.scenes[1].seconds);
		for (const separator of [" ", "\n", "\r\n", "\n\n"]) {
			const text = [header, ...dialogue].join(separator);
			expect(wantsEpisode(text)).toBe(true);
			const film = planEpisode(text, false);
			expect(film).toEqual(story);
			expect(suggestedRoles(film)).toEqual(["mom", "kid", "dad"]);
			suggestedRoles(film)[0] = "dad";
			film.scenes[1].line = "Я поймал рассвет!";
			expect(suggestedRoles(film)).toEqual(["mom", "kid", "dad"]);
		}
	});

	test("direction comes from the brief even when a character says an edit command or a time", () => {
		const text = 'Cups 16:9, 10.5 seconds. “The clock”\nDad: Cut!\nMum: Cats at 9:16?\nKid: In 5 seconds — run!';
		expect(wantsEpisode(text)).toBe(true);
		const film = planEpisode(text, true);
		expect(film).toMatchObject({ cast: "cups", title: "The clock", portrait: false });
		expect(film.scenes.map(s => s.line)).toEqual(["Cut!", "Cats at 9:16?", "In 5 seconds — run!"]);
		expect(film.scenes.map(s => Math.round(s.seconds * 10)).reduce((a, b) => a + b)).toBe(105);
		expect(suggestedRoles(film)).toEqual(["dad", "mom", "kid"]);
	});

	test("dash-only lines preserve punctuation and alternate speakers", () => {
		const text = "Коробки\n— Прыгай!\n— Беги — я догоню!\n— Прячься!\n— Строим башню.\n— Танцуем!";
		expect(wantsEpisode(text)).toBe(true);
		const film = planEpisode(text, true);
		expect(film.cast).toBe("boxes");
		expect(film.scenes.map(s => s.action)).toEqual(["jump", "race", "hide", "stack", "dance"]);
		expect(film.scenes[1].line).toBe("Беги — я догоню!");
		expect(suggestedRoles(film)).toEqual(["kid", "mom", "kid", "mom", "kid"]);
		expect(suggestedRoles(planEpisode("— Папа: Идём!\n— Мама: Куда?\n— Ребёнок: Домой.", true))).toEqual(["dad", "mom", "kid"]);
	});

	test("pasted non-breaking spaces after dashes keep the author's shots and spacing", () => {
		for (const gap of ["\u00a0", "\u202f"]) {
			const replies = ["Какао\u00a0мне?", "А ты дул?", "На свечи!"];
			const text = ["Чашки", ...replies.map(line => "—" + gap + line)].join("\r\n");
			const film = planEpisode(text, true);
			expect(hasOwnDialogue(film)).toBe(true);
			expect(wantsEpisode(text)).toBe(true);
			expect(film.scenes.map(s => s.line)).toEqual(replies);
			expect(suggestedRoles(film)).toEqual(["kid", "mom", "kid"]);
		}
	});

	test("pasted speaker labels keep the first line and split inline dialogue", () => {
		const text = "Cartoon about boxes\nDad\u202f: It's a boat.\nKid: In the bath?\nMom: Why not?\nDad: All aboard!";
		const film = planEpisode(text, false);
		expect(film.scenes.map(s => s.line)).toEqual(["It's a boat.", "In the bath?", "Why not?", "All aboard!"]);
		expect(suggestedRoles(film)).toEqual(["dad", "kid", "mom", "dad"]);
		expect(planEpisode(dialogue.join("\u00a0"), true).scenes.map(s => s.line)).toEqual(lines);
	});

	test("the chat plan retains its strict schema with no casting metadata", () => {
		const request = "own-dialogue";
		const json = episodePrompt(brief, true, request).split("\n").at(-1)!;
		expect(Object.keys(JSON.parse(json)).sort()).toEqual(["cast", "portrait", "request", "scenes", "title"]);
		expect(readEpisode(json, request, true)).toEqual(planEpisode(brief, true));
		expect(hasOwnDialogue(planEpisode("Мультфильм про котят", true))).toBe(false);
	});

	test("chat keeps the lighting direction outside the JSON and the spoken lines", () => {
		const story = "Мультфильм про котят ночью.\nМама: Где мяч?\nПапа: Под столом.\nМалыш: Нашёл!";
		const json = episodePrompt(story, true, "light").split("\n").at(-1)!;
		expect(JSON.parse(json)).not.toHaveProperty("night");
		expect(readEpisode(json, "light", true, story).night).toBe(true);
		expect(readEpisode(json, "light", true, story.replace("ночью", "не ночью")).night).toBeUndefined();
		expect(readEpisode(json, "light", true, brief).night).toBeUndefined();
		expect(() => readEpisode(json.replace("{", '{"night":true,'), "light", true, story)).toThrow();
	});

	test("timestamps, media commands and links do not open a cartoon", () => {
		for (const text of [
			"Рилс 9:16 за 10 секунд", "Вырежи дубль. " + brief, "Subtitles from my clips. " + brief,
			"— Смонтируй видео\n— Добавь звук\n— Нарежь", "https://site.ru/cartoon", "cartoon.com", "www.cartoon.net",
		]) expect(wantsEpisode(text)).toBe(false);
	});

	test("bad input never becomes a stock story or a truncated scene", () => {
		for (const text of [
			"Мама: Привет! Папа: Пока!", brief + "\nЧто дальше?", brief.replace(lines[1], ""),
			brief.replace(lines[2], "я".repeat(49)), brief.replace(lines[2], "<b>Домой</b>"),
			brief.replace(lines[0], "https://example.com"), brief + " file:///music",
			Array(9).fill("— Дальше").join("\n"), "я".repeat(2001),
		]) expect(() => planEpisode(text, true)).toThrow();
	});

	test("all eight long lines fit the shared duration bound", () => {
		const long = Array.from({ length: 8 }, (_, i) => "— " + String(i) + "я".repeat(47));
		const film = planEpisode(["36 с", ...long].join("\n"), true);
		expect(film.scenes).toHaveLength(8);
		expect(film.scenes.every(s => s.seconds >= 1 && s.seconds <= 6 && Number.isInteger(s.seconds * 10))).toBe(true);
		expect(film.scenes.reduce((n, s) => n + s.seconds * 10, 0)).toBe(360);
	});
});

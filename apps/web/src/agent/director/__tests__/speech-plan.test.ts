import { describe, expect, test } from "bun:test";
import type { Word } from "@/transcribe/client";
import { findSpeech, isSpeechRequest, makeSpeechPrompt, readSpeechReply, speechCuts, speechPhrases } from "../speech-plan";

function transcript(words: Word[]) {
	return { words, source: "clip" as const, from: 10, to: 1000 };
}
function continuous(text: string) {
	return transcript(text.split(" ").map((word, i) => ({ text: word, start: 10 + i / 4, end: 10 + (i + 1) / 4 })));
}
const scene = () => speechPhrases(continuous("Начало. Мы в парке. Мы в парке! Конец."), true);

describe("speech segments", () => {
	test("keeps the mapped timeline seconds and inclusive word indices without touching the transcript", () => {
		const input = transcript([
			{ text: " Мы", start: 11.000041, end: 11.257 },
			{ text: "в", start: 11.257, end: 11.36 },
			{ text: "парке", start: 11.36, end: 11.997901 },
			{ text: "Ещё", start: 12.751, end: 13.454 },
			{ text: "раз!", start: 13.5, end: 13.751 },
			{ text: "Финал", start: 13.751, end: 14.23 },
		]);
		const before = JSON.stringify(input);
		expect(speechPhrases(input, true)).toEqual([
			{ id: "p1", text: "Мы в парке", start: 11.000041, end: 11.997901, firstWord: 0, lastWord: 2 },
			{ id: "p2", text: "Ещё раз!", start: 12.751, end: 13.751, firstWord: 3, lastWord: 4 },
			{ id: "p3", text: "Финал", start: 13.751, end: 14.23, firstWord: 5, lastWord: 5 },
		]);
		expect(JSON.stringify(input)).toBe(before);
	});
	test("unpunctuated continuous Whisper words separate repeated takes with surrounding context", () => {
		const input = continuous("сегодня мы в парке МЫ в парке мы в ПАРКЕ пора домой");
		const lines = speechPhrases(input, true);
		expect(lines.map((p) => p.text)).toEqual(["сегодня", "мы в парке", "МЫ в парке", "мы в ПАРКЕ", "пора домой"]);
		expect(lines.flatMap((p) => input.words.slice(p.firstWord, p.lastWord + 1))).toEqual(input.words);
		expect(findSpeech(lines, "удали второй дубль «мы в парке»").suggested).toEqual(["p3"]);
	});
	test("punctuation tokens, closing quotes, contractions and inline tags remain literal", () => {
		const inputs = continuous('“Hello world!” <b>Don’t</b> rush . Again?');
		expect(speechPhrases(inputs, false).map((p) => p.text)).toEqual(["“Hello world!”", "<b>Don’t</b> rush.", "Again?"]);
		const comma = transcript([
			{ text: "Oh,", start: 10, end: 10.3 },
			{ text: "hi", start: 10.55, end: 11 },
		]);
		expect(speechPhrases(comma, false)).toHaveLength(2);
	});
	test("bounds dense monologues while retaining every mapped word", () => {
		const input = continuous(Array.from({ length: 2400 }, (_, i) => "w" + i).join(" "));
		const lines = speechPhrases(input, false);
		expect(lines.every((p) => p.lastWord - p.firstWord < 18 && p.start < p.end)).toBe(true);
		expect(lines.map((p) => p.text).join(" ")).toBe(input.words.map((w) => w.text).join(" "));
	});
	test("overlapping words never produce overlapping cuts, empty speech stays empty", () => {
		const words = [{ text: "First.", start: 10, end: 11.1 }, { text: "Second.", start: 11, end: 12 }];
		expect(speechPhrases(transcript(words), false)).toMatchObject([{ start: 10, end: 12 }]);
		expect(speechPhrases(transcript([]), true)).toEqual([]);
	});
	test("rejects mixed audio, reversed, nonfinite and out-of-window word times", () => {
		expect(() => speechPhrases({ ...continuous("Hello"), source: "timeline" }, false)).toThrow(/one clip/);
		for (const [start, end] of [[9, 11], [11, 10], [10, 1001], [NaN, 11], [10, Infinity], [12, 12]]) {
			expect(() => speechPhrases(transcript([{ text: "bad", start, end }]), true)).toThrow(/время/);
		}
	});
});

describe("local speech requests", () => {
	test("routes commands about speech without taking over regular editing briefs", () => {
		for (const s of ["Убери первый дубль", "удали фразу", "вырежи слова", 'найди "тишина"', "найди реплики", "cut out the first take", "delete the second line", "find words"]) {
			expect(isSpeechRequest(s)).toBe(true);
		}
		for (const s of ["", "Сделай ролик 9:16 с титром «Мы в парке»", "убери музыку", "cut the first 10 seconds", "remove silence", "не удаляй фразу «да»"]) {
			expect(isSpeechRequest(s)).toBe(false);
		}
	});
	test("keeps alternative takes visible while only suggesting a requested take", () => {
		const lines = scene();
		for (const [query, id] of [
			["убери первый дубль “мы в парке”", "p2"],
			["Удали второй дубль мы в парке!", "p3"],
			["Убери 2-й дубль со словами „мы в парке“", "p3"],
			["Убери первый дубль с фразой «Мы в парке»", "p2"],
			["вырежи последний дубль «мы в парке»", "p3"],
			["убери первый дубль", "p2"],
		]) {
			const result = findSpeech(lines, query);
			expect(result.intent).toBe("remove");
			expect(result.matches.map((p) => p.id)).toEqual(["p2", "p3"]);
			expect(result.suggested).toEqual([id]);
		}
	});
	test("search, ambiguous matches, partial lines and missing ordinals never mark a cut", () => {
		const lines = scene();
		expect(findSpeech(lines, "").matches).toEqual(lines);
		expect(findSpeech(lines, "найди мы в парке").matches).toHaveLength(2);
		for (const q of ["найди вторую фразу «мы в парке»", "убери дубль «мы в парке»", "удали первый дубль «парке»",
			"удали третий дубль мы в парке", "не убери первый дубль «мы в парке»", "мы в парке", "", "удали первый дубль «Начало»"]) {
			expect(findSpeech(lines, q).suggested).toEqual([]);
		}
		const several = speechPhrases(continuous("Да. Да. Нет. Нет."), true);
		expect(findSpeech(several, "убери первый дубль").suggested).toEqual([]);
		expect(findSpeech(speechPhrases(continuous("Раз."), true), "удали фразу раз").suggested).toEqual([]);
	});
	test("an unfinished quote, mixed instructions or a non-speech command cannot mark anything", () => {
		for (const q of ["убери первый дубль «мы в парке", "удали первый дубль «мы в парке”", "убери первый дубль «…»",
			"удали первый дубль «мы в парке» и «начало»", "убери первый дубль кроме «мы в парке»"]) {
			expect(findSpeech(scene(), q).suggested).toEqual([]);
		}
		expect(findSpeech(speechPhrases(continuous("Music. Speech."), false), "remove music").suggested).toEqual([]);
	});
	test("normalizes ё, English contractions, whole words and explicit numbered takes", () => {
		const lines = speechPhrases(continuous("Ещё! We're here. We’re here. Her."), false);
		expect(findSpeech(lines, "найди еще").matches.map((p) => p.id)).toEqual(["p1"]);
		expect(findSpeech(lines, "find her").matches.map((p) => p.id)).toEqual(["p4"]);
		expect(findSpeech(lines, 'please cut out the second take "we’re here"').suggested).toEqual(["p3"]);
		expect(findSpeech(lines, 'remove the 1st take of "we’re here"').suggested).toEqual(["p2"]);
		expect(findSpeech(lines, "remove take 1 we're here").suggested).toEqual(["p2"]);
		expect(findSpeech(lines, "delete the line “her”").suggested).toEqual(["p4"]);
	});
});

describe("keep only one take", () => {
	const query = "оставь только вторую попытку";

	test("keeps the second greeting, context and every gap, including an exact 550 ms pause", () => {
		const lines = speechPhrases(transcript([
			{ text: "Начало.", start: 10, end: 10.1 },
			{ text: "Привет", start: 10.2, end: 10.4 },
			{ text: "привет", start: 10.95, end: 11.25 },
			{ text: "Привет", start: 11.8, end: 12.1 },
			{ text: "ПРИВЕТ!", start: 13, end: 13.25 },
			{ text: "Продолжим.", start: 14, end: 15 },
		]), true);
		expect(isSpeechRequest(query)).toBe(true);
		const before = structuredClone(lines);
		const review = findSpeech(lines, query);
		expect(review.intent).toBe("keep");
		expect(review.matches.map(p => p.start)).toEqual([10.2, 10.95, 11.8, 13]);
		expect(review.suggested).toEqual(["p2", "p4", "p5"]);
		expect(speechCuts(lines, review.suggested, true)).toEqual([
			{ start: 10.2, end: 10.4 }, { start: 11.8, end: 12.1 }, { start: 13, end: 13.25 },
		]);
		expect(lines).toEqual(before);
	});

	test("uses timeline order, never ID order or array order, without reordering the input", () => {
		const [a, b, c] = speechPhrases(continuous("Hi! Hi. Hi!"), false);
		const shuffled = [{ ...c, id: "p7" }, { ...a, id: "p12" }, { ...b, id: "p1" }];
		for (const request of ["Оставь только 2-ю попытку!", "Keep only the second take"]) {
			const review = findSpeech(shuffled, request);
			expect(review.matches.map(p => p.id)).toEqual(["p12", "p1", "p7"]);
			expect(review.suggested).toEqual(["p12", "p7"]);
		}
		expect(shuffled.map(p => p.id)).toEqual(["p7", "p12", "p1"]);
	});

	test("a short hesitation or one continuous repeated word is not a series of takes", () => {
		const short = speechPhrases(transcript([
			{ text: "Привет", start: 10, end: 10.4 },
			{ text: "привет", start: 10.949, end: 11.25 },
		]), true);
		expect(short).toHaveLength(1);
		const comma = (start: number) => speechPhrases(transcript([
			{ text: "Привет,", start: 10, end: 10.4 },
			{ text: "привет", start, end: 11.25 },
		]), true);
		expect(comma(10.579)).toHaveLength(1);
		expect(comma(10.58)).toHaveLength(2);
		const run = speechPhrases(continuous("привет привет привет привет"), true);
		expect(run).toHaveLength(1);
		expect(findSpeech(run, query).suggested).toEqual([]);
	});

	test("no inferred removals for ambiguous groups, separated greetings or a missing take", () => {
		const several = speechPhrases(continuous("Привет. Привет. Пока. Пока."), true);
		expect(findSpeech(several, query).suggested).toEqual([]);
		expect(findSpeech(several, query + " «Привет»").suggested).toEqual(["p1"]);
		expect(findSpeech(several, "оставь только третью попытку «Привет»").suggested).toEqual([]);
		const apart = speechPhrases(continuous("Привет. Привет. Новости. Привет."), true);
		expect(findSpeech(apart, query).suggested).toEqual([]);
		const [a, b] = several;
		expect(findSpeech([a, { ...b, start: a.start }], query).suggested).toEqual([]);
		expect(findSpeech([a], query).suggested).toEqual([]);
		expect(findSpeech(scene(), query + " «парке»").suggested).toEqual([]);
	});

	test("negation, extra instructions and non-speech briefs do not enter keep mode", () => {
		for (const request of ["не " + query, query + " и убери музыку", query + " кроме «Привет»",
			"оставь только попытку", "оставь только вторую дорожку", query + "?", query + " «Мы в парке»?", "keep only the second clip"]) {
			expect(isSpeechRequest(request)).toBe(false);
			expect(findSpeech(scene(), request).suggested).toEqual([]);
		}
	});
});

describe("review-only speech edits", () => {
	test("orders and combines only touching selected ranges, preserving all silence", () => {
		const lines = scene();
		expect(speechCuts(lines, ["p3", "p2"], true)).toEqual([{ start: 10.25, end: 11.75 }]);
		const gap = speechPhrases(transcript([
			{ text: "A", start: 10, end: 11 },
			{ text: "B.", start: 12, end: 13.987 },
			{ text: "C", start: 14, end: 15 },
		]), false);
		expect(speechCuts(gap, ["p2", "p1"], false)).toEqual([{ start: 10, end: 11 }, { start: 12, end: 13.987 }]);
	});
	test("rejects empty, duplicate, unknown, inconsistent or all-line manual selections", () => {
		const lines = scene();
		for (const ids of [[], ["p2", "p2"], ["p0"], ["p1", "p9999"], lines.map((p) => p.id)]) {
			expect(() => speechCuts(lines, ids, true)).toThrow();
		}
		expect(() => speechCuts([lines[0]], ["p1"], false)).toThrow(/Keep/);
		expect(() => speechCuts([...lines].reverse(), ["p1"], false)).toThrow();
		expect(() => speechCuts([lines[0], lines[0]], ["p1"], true)).toThrow();
	});
	test("shares only the explicit text and its IDs, with a fresh request per action", () => {
		const input = continuous("private.mov. <mark>Текст</mark>! Секрет.");
		const lines = speechPhrases(input, true);
		const a = makeSpeechPrompt(lines, ["p2"], true);
		const b = makeSpeechPrompt(lines, ["p2"], false);
		expect(a.prompt).toContain("<mark>Текст</mark>!");
		expect(a.prompt).not.toMatch(/private|Секрет|firstWord|start|p1|p3/);
		expect(a.request).not.toBe(b.request);
		expect(JSON.parse(a.prompt.split("\n").at(-1)!)).toEqual({ request: a.request, remove: [] });
		expect(() => makeSpeechPrompt(lines, [], false)).toThrow();
		expect(() => makeSpeechPrompt(lines, ["p1", "p1"], true)).toThrow();
		expect(() => makeSpeechPrompt([lines[0]], ["p1"], true)).toThrow();
	});
	test("accepts fenced JSON once, sorts by transcript order, and never executes edits", () => {
		const lines = scene();
		const before = JSON.stringify(lines);
		const a = makeSpeechPrompt(lines, ["p2", "p3"], true);
		const b = makeSpeechPrompt(lines, ["p2", "p3"], true);
		const reply = "\x60\x60\x60json\n" + JSON.stringify({ request: a.request, remove: ["p3", "p2"] }) + "\n\x60\x60\x60";
		expect(() => readSpeechReply(b, reply, true)).toThrow(/другому/);
		expect(() => readSpeechReply({ ...a }, reply, true)).toThrow();
		expect(readSpeechReply(a, reply, true)).toEqual(["p2", "p3"]);
		expect(() => readSpeechReply(a, reply, true)).toThrow();
		expect(readSpeechReply(b, JSON.stringify({ request: b.request, remove: [] }), false)).toEqual([]);
		expect(JSON.stringify(lines)).toBe(before);
	});
	test("rejects wrong, hidden, repeated or fabricated IDs, arbitrary timings, extra fields and duplicate keys", () => {
		const a = makeSpeechPrompt(scene(), ["p2", "p3"], false);
		const request = a.request;
		for (const reply of [
			"", "null", "[]", "invalid", "x".repeat(32769),
			JSON.stringify({ request, remove: ["p1"] }), JSON.stringify({ request, remove: ["p0"] }),
			JSON.stringify({ request, remove: ["p3", "p3"] }), JSON.stringify({ request, remove: [2] }),
			JSON.stringify({ request, remove: ["p2"], start: 2 }), JSON.stringify({ request, remove: [{ start: 1, end: 2 }] }),
			'{"request":"' + request + '","remove":["p1"],"remove":["p2"]}',
		]) expect(() => readSpeechReply(a, reply, false)).toThrow();
		expect(readSpeechReply(a, JSON.stringify({ request, remove: ["p2"] }), false)).toEqual(["p2"]);
	});
	test("all lines can be shared for comparison, but never cut together", () => {
		const lines = scene();
		const ids = lines.map((p) => p.id);
		const exchange = makeSpeechPrompt(lines, ids, false);
		expect(() => readSpeechReply(exchange, JSON.stringify({ request: exchange.request, remove: ids }), false)).toThrow(/Keep/);
	});
});

test("home speech presets show every line and never preselect an edit", () => {
	const phrases = scene();
	for (const query of ["Покажи реплики", "Show lines"]) {
		expect(isSpeechRequest(query)).toBe(true);
		const result = findSpeech(phrases, query);
		expect(result.intent).toBe("find");
		expect(result.matches).toEqual(phrases);
		expect(result.suggested).toEqual([]);
	}
});

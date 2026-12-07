/**
 *  - a kind in words, Russian or English, in any form or keyboard layout: «видео», «фотки», «картинки», «аудио»,
 *    «музыка», «голос», video, photos, "dbltj"…;
 *  - a name typed loosely: a part of it, a typo, the other layout, translit (the matcher of ./smart.ts);
 *  - the words spoken in a clip (when its captions or its voice text are in the project) and what a generated item was
 *    made from (its prompt);
 *  - length: «длинные», «короткие», «до 10 с», «> 1 мин», «от 10 до 30 с», "under 5s", "> 1:30".
 * Every typed word has to say something about the item: its kind, its length, or a word of its name / speech / prompt
 * («видео кот» = the videos named or speaking of a cat). Results are ranked, a name before speech; ties keep the list's
 * order. No React, no editor: the panel hands in plain fields, so thousands of items are matched in a few milliseconds.
 */
import { osaDistance, SmartQuery, swapLayout, tokenize, translit } from "./smart";

export type MediaKind = "video" | "image" | "audio";

/** What the search knows about one Media item. */
export interface MediaSearchFields {
	name: string;
	/** "video" | "image" | "audio" (another kind is matched by its own name only). */
	kind: string;
	/** Its length; none for a picture. */
	seconds?: number;
	/** Made by the app (a generated picture, clip or voice). */
	generated?: boolean;
	compound?: boolean;
	/** Other names it answers to (a web picture's title on its site). */
	titles?: readonly string[];
	tags?: readonly string[];
	/** What it was made from: the description of a generated picture or clip, the text of a generated voice. */
	prompt?: string;
	/** The words spoken in it, each once (uniqueWords): from the captions over its clips, from its voice text. */
	spoken?: string;
}

export const SHORT_SECONDS = 10;
export const LONG_SECONDS = 60;

interface Facet {
	kind?: MediaKind;
	/** «голос», voice: among the sounds, the ones with words come first. */
	voice?: boolean;
	/** «музыка», music: among the sounds, the ones without words come first. */
	music?: boolean;
	generated?: boolean;
	compound?: boolean;
	min?: number;
	max?: number;
}

/** One typed word: what it may say about an item's kind or length, and the word itself for names and speech. */
interface Term {
	facet: Facet | null;
	text: SmartQuery | null;
}

export interface MediaQuery {
	terms: Term[];
	min?: number;
	max?: number;
	/** Nothing asked: everything is shown. */
	empty: boolean;
}

// ---------- kinds in words ----------

// Russian: stems (any ending: «картинки», «картинок», «картинками»); English: the words themselves.
const RU_STEMS: Array<[string, Facet]> = [
	["видео", { kind: "video" }],
	["видос", { kind: "video" }],
	["ролик", { kind: "video" }],
	["клип", { kind: "video" }],
	["фото", { kind: "image" }],
	["фотк", { kind: "image" }],
	["фоток", { kind: "image" }],
	["фотограф", { kind: "image" }],
	["картин", { kind: "image" }],
	["изображен", { kind: "image" }],
	["снимк", { kind: "image" }],
	["снимок", { kind: "image" }],
	["рисун", { kind: "image" }],
	["аудио", { kind: "audio" }],
	["звук", { kind: "audio" }],
	["музык", { kind: "audio", music: true }],
	["песн", { kind: "audio", music: true }],
	["песен", { kind: "audio", music: true }],
	["трек", { kind: "audio", music: true }],
	["мелоди", { kind: "audio", music: true }],
	["голос", { kind: "audio", voice: true }],
	["озвуч", { kind: "audio", voice: true }],
	["длинн", { min: LONG_SECONDS }],
	["долг", { min: LONG_SECONDS }],
	["коротк", { max: SHORT_SECONDS }],
	["короток", { max: SHORT_SECONDS }],
	["сгенерир", { generated: true }],
	["нейросет", { generated: true }],
	["результат", { generated: true }],
	["исходн", { generated: false }],
	["импорт", { generated: false }],
	["составн", { compound: true }],
];
const EN_WORDS: Array<[string[], Facet]> = [
	[["video", "videos", "clip", "clips", "footage", "movie", "movies"], { kind: "video" }],
	[["photo", "photos", "picture", "pictures", "image", "images", "pic", "pics", "still", "stills"], { kind: "image" }],
	[["audio", "sound", "sounds"], { kind: "audio" }],
	[["music", "song", "songs", "track", "tracks"], { kind: "audio", music: true }],
	[["voice", "voices", "voiceover", "speech"], { kind: "audio", voice: true }],
	[["long", "longest"], { min: LONG_SECONDS }],
	[["short", "shortest"], { max: SHORT_SECONDS }],
	[["generated", "result", "results", "ai", "ии"], { generated: true }],
	[["source", "sources", "original", "originals", "imported"], { generated: false }],
	[["compound", "compounds"], { compound: true }],
];
const MAX_ENDING = 4;

const EXACT = new Map<string, Facet>();
const STEMS: Array<[string, Facet]> = [];
/** Whole words a one-letter typo may stand for («видоэ», "vidoe"): five letters and longer. */
const FUZZY: Array<{ chars: string[]; facet: Facet }> = [];
for (const [words, facet] of EN_WORDS) {
	for (const word of words) {
		EXACT.set(word, facet);
		if (word.length >= 5) FUZZY.push({ chars: Array.from(word), facet });
	}
}
for (const [stem, facet] of RU_STEMS) {
	STEMS.push([stem, facet]);
	// typed in Latin letters: «foto», «kartinki», «muzyka», «golos»
	const latin = translit(stem);
	if (latin !== stem && latin.length >= 4 && !EXACT.has(latin)) STEMS.push([latin, facet]);
	if (stem.length >= 5) FUZZY.push({ chars: Array.from(stem), facet });
}

function facetOfWord(word: string): Facet | null {
	const exact = EXACT.get(word);
	if (exact) return exact;
	for (const [stem, facet] of STEMS) {
		if (word.startsWith(stem) && word.length - stem.length <= MAX_ENDING) return facet;
	}
	if (word.length < 5) return null;
	// a typo keeps the first letter (or swaps the first two), as names do in ./smart.ts
	const chars = Array.from(word);
	for (const { chars: known, facet } of FUZZY) {
		if (!(chars[0] === known[0] || (chars[1] === known[0] && chars[0] === known[1]))) continue;
		// the typed word against the known one, and against the known one with an ending still to come
		if (osaDistance(chars, known, 1) <= 1 || (chars.length > known.length && osaDistance(chars.slice(0, known.length), known, 1) <= 1 && chars.length - known.length <= MAX_ENDING)) return facet;
	}
	return null;
}

/** What a typed word says about kind or length — as typed, or as the same keys on the other layout («dbltj» = «видео»). */
function facetOf(token: string): Facet | null {
	const words = tokenize(token);
	if (words.length !== 1) return null;
	const own = facetOfWord(words[0]);
	if (own) return own;
	const swapped = tokenize(swapLayout(token));
	return swapped.length === 1 ? facetOfWord(swapped[0]) : null;
}

// ---------- a length in figures ----------

const NUM = String.raw`(\d+:\d{2}|\d+(?:[.,]\d+)?)`;
const UNIT = String.raw`(секунд[аыу]?|сек|минут[аыу]?|мин|час(?:а|ов)?|seconds?|secs?|minutes?|mins?|hours?|hrs?|с|м|ч|s|m|h)`;
const START = String.raw`(?<![\p{L}\p{N}])`;
const END = String.raw`(?![\p{L}\p{N}])`;
const MAX_WORD = String.raw`(?:до|меньше|менее|короче|не\s+длиннее|не\s+дольше|under|below|up\s+to|less\s+than|shorter\s+than|at\s+most)`;
const MIN_WORD = String.raw`(?:от|больше|более|дольше|длиннее|не\s+короче|over|above|from|more\s+than|longer\s+than|at\s+least)`;
const RANGE = new RegExp(`${START}(?:(?:от|from)\\s+)?${NUM}\\s*${UNIT}?\\s*(?:-|–|—|до|to)\\s*${NUM}\\s*${UNIT}${END}`, "iu");
// a sign needs no unit («> 90» is seconds, «< 1:30» a clock); a word does («до 10 с» — «до 2024» is a name)
const MAX_SIGN = new RegExp(`(?:<=|<|≤)\\s*${NUM}\\s*${UNIT}?${END}`, "iu");
const MIN_SIGN = new RegExp(`(?:>=|>|≥)\\s*${NUM}\\s*${UNIT}?${END}`, "iu");
const MAX_WORDS = new RegExp(`${START}${MAX_WORD}\\s+${NUM}\\s*${UNIT}?${END}`, "iu");
const MIN_WORDS = new RegExp(`${START}${MIN_WORD}\\s+${NUM}\\s*${UNIT}?${END}`, "iu");

function unitSeconds(unit: string | undefined): number | null {
	if (!unit) return null;
	const u = unit.toLowerCase();
	if (/^(с|сек|секунд|s|sec)/.test(u)) return 1;
	if (/^(м|мин|m|min)/.test(u)) return 60;
	return 3600;
}

/** Seconds of «10», «1,5» or «1:30» in `unit`; null when a bare number may not stand for seconds. */
function toSeconds(num: string, unit: string | undefined, bare: boolean): number | null {
	if (num.includes(":")) {
		const [m, s] = num.split(":").map(Number);
		return m * 60 + s;
	}
	const scale = unitSeconds(unit) ?? (bare ? 1 : null);
	if (scale === null) return null;
	return Number(num.replace(",", ".")) * scale;
}

/** Takes the lengths asked in figures out of the text: what is left is words. */
function takeLength(raw: string): { rest: string; min?: number; max?: number } {
	let rest = raw;
	let min: number | undefined;
	let max: number | undefined;
	const cut = (m: RegExpExecArray) => {
		rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
	};
	const range = RANGE.exec(rest);
	if (range) {
		const hi = toSeconds(range[3], range[4], false);
		const lo = toSeconds(range[1], range[2] ?? range[4], false);
		if (lo !== null && hi !== null && hi >= lo) {
			min = lo;
			max = hi;
			cut(range);
		}
	}
	for (const [pattern, bare, side] of [
		[MAX_SIGN, true, "max"],
		[MIN_SIGN, true, "min"],
		[MAX_WORDS, false, "max"],
		[MIN_WORDS, false, "min"],
	] as const) {
		const m = pattern.exec(rest);
		if (!m) continue;
		const seconds = toSeconds(m[1], m[2], bare);
		if (seconds === null) continue;
		if (side === "max") max = max === undefined ? seconds : Math.min(max, seconds);
		else min = min === undefined ? seconds : Math.max(min, seconds);
		cut(m);
	}
	return { rest, min, max };
}

// ---------- the query ----------

export function parseMediaQuery(raw: string): MediaQuery {
	const { rest, min, max } = takeLength(raw);
	const terms: Term[] = [];
	for (const token of rest.split(/\s+/)) {
		if (!token) continue;
		const text = new SmartQuery(token);
		if (text.isEmpty) continue;
		terms.push({ facet: facetOf(token), text });
	}
	return { terms, min, max, empty: terms.length === 0 && min === undefined && max === undefined };
}

/** How well the typed word fits the item: 0 = not at all. A kind or a length said in words fits as a whole word does. */
function termScore(term: Term, item: MediaSearchFields): number {
	const facet = term.facet;
	if (facet) {
		let fits = true;
		if (facet.kind && item.kind !== facet.kind) fits = false;
		if (facet.generated !== undefined && Boolean(item.generated) !== facet.generated) fits = false;
		if (facet.compound && !item.compound) fits = false;
		if (facet.min !== undefined && !(item.seconds !== undefined && item.seconds >= facet.min)) fits = false;
		if (facet.max !== undefined && !(item.seconds !== undefined && item.seconds > 0 && item.seconds <= facet.max)) fits = false;
		if (fits) {
			// «голос»: the sounds with words first; «музыка»: the ones without
			const worded = !!item.spoken || !!item.prompt;
			return 1 + (facet.voice && worded ? 0.2 : 0) + (facet.music && !worded ? 0.1 : 0);
		}
	}
	const text = term.text;
	if (!text) return 0;
	const byName = text.score(item.titles?.length ? [item.name, ...item.titles] : [item.name]);
	if (byName > 0) return byName;
	const byPrompt = item.prompt ? text.score(["", item.prompt]) * 0.85 : 0;
	const bySpoken = item.spoken ? text.score(["", item.spoken]) * 0.8 : 0;
	const byTags = item.tags?.length ? text.score(["", ...item.tags]) * 0.75 : 0;
	return Math.max(byPrompt, bySpoken, byTags);
}

/** 0 = the item is not what was asked. */
export function scoreMedia(query: MediaQuery, item: MediaSearchFields): number {
	if (query.min !== undefined && !(item.seconds !== undefined && item.seconds >= query.min)) return 0;
	if (query.max !== undefined && !(item.seconds !== undefined && item.seconds > 0 && item.seconds <= query.max)) return 0;
	let total = query.terms.length === 0 ? 1 : 0;
	for (const term of query.terms) {
		const score = termScore(term, item);
		if (score === 0) return 0;
		total += score;
	}
	return total;
}

/** The items that are what was asked, best first (the list's own order for equal ones). Nothing asked: all of them. */
export function searchMedia<T>({ items, query, fieldsOf }: { items: readonly T[]; query: string; fieldsOf: (item: T) => MediaSearchFields }): T[] {
	const parsed = parseMediaQuery(query);
	if (parsed.empty) return [...items];
	const found: Array<{ item: T; score: number; index: number }> = [];
	for (let index = 0; index < items.length; index++) {
		const score = scoreMedia(parsed, fieldsOf(items[index]));
		if (score > 0) found.push({ item: items[index], score, index });
	}
	found.sort((a, b) => (a.score !== b.score ? b.score - a.score : a.index - b.index));
	return found.map((entry) => entry.item);
}

/** A text's words, each once, as one search field: a long transcript costs the search its vocabulary, not its length. */
export function uniqueWords(text: string, limit = 3000): string {
	const seen = new Set<string>();
	for (const word of tokenize(text)) {
		if (word.length < 2) continue;
		seen.add(word);
		if (seen.size >= limit) break;
	}
	return [...seen].join(" ");
}

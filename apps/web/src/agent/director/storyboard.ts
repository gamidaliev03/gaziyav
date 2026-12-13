import type { Draft } from "./edit";
import { exchangeWords } from "./exchange-words";
import { sourceFrames, type CutSource, type Shot } from "./plan";

const MAX_SHOTS = 240;
export const MAX_REPLY = 32_768;
// A random, local association. Two projects with identical source lengths
// must not accept one another's numbered lists. Never derive this from media.
const requests = new WeakMap<Draft, string>();

function frameLimit({ fps, signal, format }: Draft, ru: boolean) {
	if (signal.aborted) throw new Error(ru ? "Монтаж отменён. Создайте новый план." : "Edit cancelled. Prepare a new plan.");
	if (!Number.isFinite(fps) || fps < 1 || fps > 240)
		throw new Error(ru ? "Проверьте частоту кадров проекта." : "Check the project frame rate.");
	if (![format.width, format.height].every((n) => Number.isSafeInteger(n) && n > 0))
		throw new Error(ru ? "Проверьте размер кадра проекта." : "Check the project frame size.");
	// Rounding up at 29.97 fps would allow a movie slightly longer than 180 s.
	return Math.floor(180 * fps);
}

function windowFor(source: CutSource, draft: Draft) {
	const { start, count } = sourceFrames(source, draft.fps);
	const enabled = !draft.intent.only || draft.intent.only === source.type;
	if (source.type === "image") return { enabled, start: 0, end: 0 };
	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(start + count) ||
		!Number.isFinite(source.duration) || count <= 0) return { enabled: false, start: 0, end: 0 };
	return { enabled: enabled && source.type === "video", start, end: start + count };
}

/**
 * Only numeric timing and closed choices from the parsed brief leave the draft.
 * No free text, original title, names, project ids, thumbnails or file references.
 * The final line doubles as an editable, ready-to-paste example.
 */
export function storyboardPrompt(draft: Draft, ru: boolean): string {
	const limit = frameLimit(draft, ru);
	const { sources, fps, format, intent, music, plan } = draft;
	const request = requests.get(draft) ?? Array.from(crypto.getRandomValues(new Uint8Array(8)),
		(byte) => byte.toString(16).padStart(2, "0")).join("");
	requests.set(draft, request);

	const numbers = new Map<string, number>();
	const rows = sources.map((s, i) => {
		numbers.set(s.id, i + 1);
		const { enabled, start, end } = windowFor(s, draft);
		const kind = s.type === "image" ? "photo" : s.type === "video" ? "video" : "audio";
		const timing = s.type === "image" ? "from=0" : `${((end - start) / fps).toFixed(3)}s [${start},${end})`;
		const use = enabled ? "OK" : music?.asset.id === s.id ? "MUSIC" : "SKIP";
		return `${i + 1} ${kind} ${timing} ${use}`;
	});
	const beats = new Set<number>();
	if (music) {
		for (const seconds of draft.beats) {
			const hit = Math.round(seconds * fps);
			if (hit > 0 && hit < Math.min(limit, music.count)) beats.add(hit);
		}
	}
	const settings = JSON.stringify({
		fps, targetFrames: Math.min(limit, plan.target), maxFrames: limit,
		width: format.width, height: format.height,
		pace: intent.pace === "fast" ? "fast" : intent.pace === "slow" ? "slow" : "steady",
		reverseOrder: !!intent.reverse, fit: !!intent.fit, muteSource: !!intent.mute,
		music: !!music, beatFrames: [...beats].sort((a, b) => a - b),
	});
	const shots = plan.shots.filter((shot) => shot.at < limit).map((shot) => ({
		source: numbers.get(shot.id), from: shot.from, frames: Math.min(shot.frames, limit - shot.at),
	}));

	const instructions = ru ? [
		"Ты монтируешь ролик в Gaziyav. У тебя только тайминги. Не выдумывай содержание кадров. Предложи выразительное начало, развитие и финал. Учитывай мои указания по номерам исходников.",
		"Стремись к targetFrames. Подстраивай склейки под beatFrames, если они есть. Меняй порядок и отрезки. Повтор допустим по замыслу. Если материала мало, закончи раньше.",
		"Используй только строки OK. Время в целых кадрах проекта. source — номер строки, from — абсолютный кадр исходника с нуля, frames — число кадров от 1. Для видео [a,b) требуется a ≤ from и from + frames ≤ b. Для фото from = 0.",
		"Верни только JSON по образцу в конце. Скопируй request точно. В shots от 1 до 240 отрезков подряд, сумма frames не больше maxFrames. Если я прошу заголовок, добавь поле title на верхнем уровне, до 72 знаков. Без него мой титр сохранится. Другие поля запрещены.",
	] : [
		"You are editing a film in Gaziyav. You only have timing data. Do not invent what is shown. Design a strong opening, progression and ending. Follow my directions by source number.",
		"Aim for targetFrames. Align cuts to beatFrames when present. Vary order and excerpts. Repeat only for creative intent. Finish early if footage runs short.",
		"Use only rows marked OK. All timing is in whole project frames. source is the row number, from is the absolute zero-based source frame, frames is a positive frame count. For video [a,b), require a ≤ from and from + frames ≤ b. For photos from = 0.",
		"Return only JSON following the final example. Copy request exactly. Include 1 to 240 consecutive shots totalling at most maxFrames. Only if asked, add a top-level title of up to 72 characters. Otherwise my local title stays. No other fields.",
	];
	return [...instructions, settings, ...rows, JSON.stringify({ request, shots })].join("\n");
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value);
}

// Some chats add a sentence before and after the fenced answer. Never pick
// one of several blocks or search arbitrary prose for a plausible object.
function unwrap(input: string, words: typeof exchangeWords.ru | typeof exchangeWords.en) {
	if (!input.includes("```")) return input;
	const parts = input.split("```");
	const [before, body, after] = parts;
	const tag = /^(?:json)?[ \t]*\r?\n/i.exec(body);
	if (parts.length > 3 || (parts.length === 3 && /[{}]/.test(before + after))) throw new Error(words.onePlan);
	if (parts.length !== 3 || !tag ||
		before.slice(before.lastIndexOf("\n") + 1).trim() || (after && !/^[ \t]*\r?\n/.test(after)))
		throw new Error(words.json);
	return body.slice(tag[0].length);
}

function parseReply(text: string, ru: boolean) {
	if (typeof text !== "string" || text.length > MAX_REPLY)
		throw new Error(ru ? "Вставьте только JSON до 32 768 знаков." : "Paste only JSON, up to 32,768 characters.");
	const words = exchangeWords[ru ? "ru" : "en"];
	const json = unwrap(text.trim(), words);
	let data: unknown;
	try {
		data = JSON.parse(json);
	} catch {
		throw new Error(words.json);
	}
	if (!record(data) || typeof data.request !== "string" || !Array.isArray(data.shots) ||
		Object.keys(data).some((key) => !["request", "shots", "title"].includes(key))) throw new Error(words.fields);
	if (!data.shots.length || data.shots.length > MAX_SHOTS)
		throw new Error(ru ? "Нужно от 1 до 240 отрезков." : "Include between 1 and 240 shots.");

	// JSON.parse silently keeps the last duplicate key and can round decimals
	// to integers. Check the original tokens too. Colons in strings do not count.
	const tokens = json.replace(/"(?:[^"\\]|\\.)*"/g, "");
	const expected = Object.keys(data).length + 3 * data.shots.length;
	if ((tokens.match(/:/g)?.length ?? 0) !== expected || /[.eE-]/.test(tokens)) throw new Error(words.numbers);
	return { request: data.request, shots: data.shots as unknown[], title: data.title };
}

// A proposed correction is still a rejection. Only a second explicit action
// passes this text through the full validator again and produces a preview.
export class StoryboardCorrection extends Error {
	constructor(readonly changes: string[], readonly corrected: string) {
		super(changes.join("\n"));
	}
}

/**
 * Build a second preview, never a command. Only the shot list and optional
 * plain-text title come from the reply. applyCut still checks the original
 * project, scene, revision, tracks, source marks, files and abort signal.
 */
export function readStoryboard(draft: Draft, text: string, ru: boolean): Draft {
	const limit = frameLimit(draft, ru);
	const reply = parseReply(text, ru);
	const words = exchangeWords[ru ? "ru" : "en"];
	if (reply.request !== requests.get(draft)) throw new Error(words.stale);

	let title = draft.intent.title;
	if (reply.title !== undefined) {
		if (typeof reply.title !== "string" || Array.from(reply.title).length > 72 ||
			/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069<>\\/`]|^\s*(?:javascript|data|file|blob):/iu.test(reply.title))
			throw new Error(ru ? "Титр — одна строка до 72 знаков без ссылок и разметки." : "Use one plain title line, up to 72 characters, without links or markup.");
		title = reply.title.trim() || undefined;
	}
	const shots: Shot[] = [];
	const changes: string[] = [];
	let at = 0;
	for (const [i, part] of reply.shots.entries()) {
		const label = ru ? `Отрезок ${i + 1}.` : `Shot ${i + 1}.`;
		if (!record(part) || Object.keys(part).length !== 3 || !integer(part.source) ||
			!integer(part.from) || !integer(part.frames) || part.frames < 1)
			throw new Error(`${label} ${ru ? "Нужны целые source, from и frames. Минимум один кадр." : "Use integer source, from and frames. Include at least one frame."}`);
		const source = draft.sources[part.source - 1];
		const range = source && windowFor(source, draft);
		if (!range?.enabled) throw new Error(`${label} ${words.source(part.source)}`);
		// Check the original total, even if shortening a shot could bring it below the cap.
		if (part.frames > limit - at)
			throw new Error(`${label} ${ru ? "Общая длительность больше 180 секунд." : "Total duration exceeds 180 seconds."}`);
		if (source.type === "image") {
			if (part.from !== 0) {
				changes.push(`${label} ${words.photo(part.source, part.from)}`);
				reply.shots[i] = { ...part, from: 0 };
			}
		} else if (part.from < range.start || part.from >= range.end) {
			throw new Error(`${label} ${words.start(part.source, range.start, range.end - 1)}`);
		} else if (part.frames > range.end - part.from) {
			const frames = range.end - part.from;
			changes.push(`${label} ${words.trim(part.source, part.from, frames, part.frames)}`);
			reply.shots[i] = { ...part, frames };
		}
		shots.push({ id: source.id, at, from: part.from, frames: part.frames });
		at += part.frames;
	}
	if (changes.length) throw new StoryboardCorrection(changes, JSON.stringify(reply));
	// A follow-up prompt for this new version must get its own request id.
	return { ...draft, intent: { ...draft.intent, title }, plan: { shots, frames: at, target: at } };
}

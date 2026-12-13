// Local, deterministic shot planning shared by the browser, Mac and the editing agent.
// Each window is measured in project frames. No source is looped to fake the requested length.
import { secondsIn } from "@/production/brief-words";

export const FORMATS = {
	"9:16": { width: 1080, height: 1920 },
	"16:9": { width: 1920, height: 1080 },
	"4:5": { width: 1080, height: 1350 },
	"1:1": { width: 1080, height: 1080 },
} as const;

type Aspect = keyof typeof FORMATS;
export type CutSource = {
	id: string;
	type: "image" | "video" | "audio";
	duration?: number;
	range?: { start: number; end: number } | null;
};

function readCutAudio(words: string) {
	// Normalize only the audio request. Keep "mute music" separate from "mute source".
	const targets = words.trim().replace(/\s+/g, " ")
		.replace(/\b(?:do not|don['’]t|never) (?:mute|remove|turn off)\b/g, "keep")
		.replace(/\b(?:(?:the|any|an?) )?(?:(?:background|added|extra|original) )?(?:music|soundtrack|(?:backing|background) track)\b/g, "music")
		.replace(/(?<![а-яё])(?:(?:фонов|дополнительн|нов)[а-яё]+ )?(?:музык(?:[ауие]|ой|альн[а-яё]+)|(?:саунд)?трек(?:а|у|ом|и|ов)?)(?![а-яё])/gu, "music")
		.replace(/(?:исходн|оригинальн|родн)[а-яё]+ звук[а-яё]*|звук[а-яё]* (?:с )?(?:исходник|камер)[а-яё]*/gu, "source")
		.replace(/\b(?:the )?(?:original|camera|source) (?:audio|sound)\b/g, "source")
		.replace(/\bmute (?:the )?(?:original|camera|source)\b/g, "mute source");
	const audio = targets
		.replace(/(?<![а-яё])(?:(?:убери|удали|отключи|выключи|исключи)(?:те)?|убрать|удалить|отключить|выключить)(?![а-яё])/gu, "remove")
		.replace(/(?<![а-яё])не (?:(?:добавляй|ставь|накладывай|используй|включай)(?:те)?|добавлять|хочу|нужна|(?:нужно|надо)(?: добавлять)?)(?![а-яё])/gu, "remove")
		.replace(/\b(?:do not|don['’]t|never) (?:add|use|include|play)\b/g, "without")
		.replace(/(?:без|никакой|\b(?:no|remove|mute|turn off|skip)) (?:only )?(?=(?:music|source)\b)/g, "without ");

	// "Музыку убери" ends the command. In "с музыкой убери паузы" the verb has another object.
	const noMusic = /\bwithout (?:source (?:и|and|or) )?music\b|\bmusic off\b/.test(audio) ||
		/\bmusic remove(?=$|[,.;:!?—]| (?:и|но|а|пожалуйста)(?![а-яё]))/.test(audio);
	const musicOnly = !noMusic && /только music\b|\b(?:music only|only music)\b/.test(audio);
	const silent = /без звука|тихий ролик|\b(?:mute|silent|(?:no|without) (?:audio|sound))\b/.test(audio) ||
		/\bwithout music (?:и звук|(?:or|and) (?:audio|sound)\b)/.test(audio);
	const mute = silent || musicOnly || /\bwithout (?:music (?:и|and|or) )?source\b/.test(audio);
	const music = !silent && !noMusic && /(?:под|в) бит(?![а-яё])|под песн|\b(?:music|beats?)\b/.test(audio);
	return { music, mute };
}

export function readCutBrief(brief: string) {
	const titleText = /(?:титр\S*|заголов\S*|названи\S*|title|headline)\s*[:—-]?\s*[«"“]([^"”»\n]+)[»"”]/iu;
	const title = titleText.exec(brief)?.[1].trim().slice(0, 72);
	const words = brief.replace(titleText, "").toLowerCase();
	const aspect: Aspect | null =
		(words.match(/(?:^|[^\d])(9:16|16:9|4:5|1:1)(?!\d)/)?.[1] as Aspect | undefined)
		?? (/квадрат|square/.test(words) ? "1:1" :
			/рилс|reels?|шортс|shorts|вертикал|portrait|vertical|сторис|stories|тикток|tik\s?tok/.test(words) ? "9:16" :
			/ютуб|youtube|горизонтал|horizontal|landscape|wide/.test(words) ? "16:9" : null);
	const seconds = secondsIn(words.replace(/\b(?:9:16|16:9|4:5|1:1)\b/g, " ").replace(/(\d),(?=\d)/g, "$1.").replace(/(\d)\s*с(?![а-яё])/gu, "$1 сек"));
	const pace = /быстр|бодр|энерг|динами|клипова|fast|quick|energetic|dynamic/.test(words) ? "fast"
		: /медлен|плавн|споко|кино|slow|relaxed|cinematic|calm/.test(words) ? "slow" : "steady";
	const { music, mute } = readCutAudio(words);
	const only = /только (из )?(фото|картин)|из фото|photo(s)? only|from photos|слайдшоу|slideshow/.test(words) ? "image"
		: /только (из )?видео|videos? only/.test(words) ? "video" : null;
	return {
		title,
		aspect,
		seconds: Math.max(1, Math.min(180, seconds ?? 15)),
		requestedSeconds: seconds,
		pace,
		music,
		mute,
		only,
		fit: /без обрез|целиком|впис|no crop|fit (?:the )?frame|uncropped/.test(words),
		reverse: /обратн\S* поряд|reverse order/.test(words),
	};
}
export type CutIntent = ReturnType<typeof readCutBrief>;
export type Shot = { id: string; at: number; from: number; frames: number };

export function sourceFrames(asset: CutSource, fps: number) {
	const start = Math.ceil(Math.max(0, asset.range?.start ?? 0) * fps);
	const end = Math.floor(Math.min(asset.range?.end ?? Infinity, asset.duration ?? 0) * fps);
	return { start, count: asset.type === "image" ? Infinity : Number.isFinite(end - start) ? Math.max(0, end - start) : 0 };
}

export function planShots(sources: CutSource[], intent: CutIntent, fps: number, beats: number[] = []) {
	if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new Error("fps");
	const target = Math.round(intent.seconds * fps);
	const hold = intent.pace === "fast" ? 1.35 : intent.pace === "slow" ? 4.5 : 2.6;
	const candidates = sources
		.filter((a) => a.type !== "audio" && (!intent.only || a.type === intent.only))
		.map((a) => ({ id: a.id, ...sourceFrames(a, fps), used: 0, parts: [] as Shot[] }))
		.filter((s) => s.count > 0);
	if (intent.reverse) candidates.reverse();
	// Sample across the whole selection. When the sample is too short, fall back to
	// the full set in the same order rather than appending earlier shots at the end.
	const n = Math.min(candidates.length, Math.max(1, Math.round(intent.seconds / hold)));
	const sample = Array.from({ length: n }, (_, i) => candidates[Math.round(i * (candidates.length - 1) / Math.max(1, n - 1))]);
	const chosen = sample.reduce((sum, source) => sum + source.count, 0) >= target ? sample : candidates.slice();
	let videoLeft = chosen.reduce((sum, s) => sum + (Number.isFinite(s.count) ? s.count : 0), 0);
	let stills = chosen.filter((s) => !Number.isFinite(s.count)).length;
	const shots: Shot[] = [];
	let cursor = 0;
	let next = 0;
	const musicFrames = beats.filter(Number.isFinite).map((b) => Math.round(b * fps));
	while (chosen.length && cursor < target && shots.length < 240) {
		next %= chosen.length;
		const s = chosen[next];
		const still = !Number.isFinite(s.count);
		const left = target - cursor;
		const slots = videoLeft === 0 ? stills : Math.max(1, Math.round(left / (hold * fps)));
		const ideal = cursor + Math.max(1, Math.round(left / slots));
		const min = Math.max(1, Math.round(0.45 * fps));
		let end = ideal;
		if (slots > 1 && musicFrames.length) {
			let distance = Math.round(hold * fps * 0.35);
			for (const hit of musicFrames) {
				if (hit < cursor + min || hit > target - min || Math.abs(ideal - hit) > distance) continue;
				distance = Math.abs(ideal - hit);
				end = hit;
			}
		}
		const remaining = s.count - s.used;
		let frames = Math.min(remaining, end - cursor);
		if (remaining - frames < min) frames = Math.min(left, remaining);
		// Display each still once. Share any time that cannot be filled by the
		// moving footage among the remaining photos, without replaying them.
		if (still && videoLeft > 0) frames = Math.max(frames, Math.round((left - videoLeft) / stills));
		if (chosen.length === 1 && (remaining <= left || still)) frames = Math.min(left, remaining);
		const part = { id: s.id, at: cursor, from: 0, frames };
		shots.push(part);
		s.parts.push(part);
		cursor += frames;
		s.used += frames;
		if (still) stills--;
		else videoLeft -= frames;
		if (still || s.used === s.count) chosen.splice(next, 1);
		else next++;
	}
	// Select disjoint excerpts from the opening, middle and end of long takes.
	for (const source of candidates) {
		if (!Number.isFinite(source.count)) continue;
		let used = source.start;
		const spare = source.count - source.used;
		source.parts.forEach((part, i) => {
			part.from = used + Math.round(spare * (i + 0.5) / source.parts.length);
			used += part.frames;
		});
	}
	return { shots, frames: cursor, target };
}

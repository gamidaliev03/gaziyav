// The SMM optimiser's rules, pure (the server, the page and the tests use the same): what Claude is told about each
// platform, how its answer becomes editable fields within every limit, YouTube's chapter rules, the best hour from the
// account's own numbers, and which timeline parts are AI-made.
import { DELIVERY } from "@/platforms/delivery";
import { type PlatformId, platformSpec } from "@/platforms/table";
import { parseHashtags } from "../caption";
import type { AiParts, SmmChapter, SmmEntry, SmmPlan } from "./types";

/** The titles a platform shows (none: the post has only its text). */
export const TITLE_MAX: Partial<Record<PlatformId, number>> = { shorts: 100, youtube: 100, dzen: 140, rutube: 100, vk: 128 };

/** YouTube's assignable categories (id → name), as YouTube's API and Late list them. */
export const YT_CATEGORIES: Record<string, string> = {
	"1": "Film & Animation",
	"2": "Autos & Vehicles",
	"10": "Music",
	"15": "Pets & Animals",
	"17": "Sports",
	"19": "Travel & Events",
	"20": "Gaming",
	"22": "People & Blogs",
	"23": "Comedy",
	"24": "Entertainment",
	"25": "News & Politics",
	"26": "Howto & Style",
	"27": "Education",
	"28": "Science & Technology",
	"29": "Nonprofits & Activism",
};

const captionMax = (id: PlatformId) => platformSpec(id)?.text.caption ?? 2200;

/** One line per platform for Claude: its limits and what it has (title, tags, chapters). */
export function platformBrief(id: PlatformId, seconds: number): string {
	const spec = platformSpec(id);
	const d = DELIVERY[id];
	const parts = [
		`${id} (${spec?.label ?? id})`,
		TITLE_MAX[id] ? `title ≤ ${TITLE_MAX[id]} chars` : "no title",
		`description ≤ ${Math.min(captionMax(id), 1500)} chars, the first line carries the hook (≤ 125 chars)`,
		`hashtags: ${d.hashtags} at most`,
		d.tags ? "tags: YouTube tags, 500 chars in all, the search words" : "",
		d.chapters && seconds >= 30 ? "chapters: 3 or more, the first at 0, each at least 10 s, at the times the topic changes (from the timed speech)" : "",
		id === "youtube" || id === "shorts" ? `category: one id of ${Object.entries(YT_CATEGORIES).map(([k, v]) => `${k} ${v}`).join(", ")}` : "",
	];
	return `- ${parts.filter(Boolean).join("; ")}`;
}

export const SMM_TASK = `You are the SMM editor of a video editor. You get one finished video: its frames (pictures, each with its time),
its speech with times (or its captions), the text on screen, the clips' names, and the platforms it goes to together.
For each platform write the post that platform's audience finds and watches: by that platform's rules and limits,
in the words people type or say when they look for this subject (search and SEO), never a trend or a word the video
is not about. Use the skills above (SMM; Packaging for each network) as the rules.
- Every platform gets its own text: the same idea, worded for that platform and its limit. Don't copy one text to all.
- title (where the platform has one): names what the video shows, the search words first, no clickbait the video
  doesn't keep, no emoji.
- description: what the author would tell their own followers about the subject; its first line is the hook. Never
  describe how the video is made or ask to like, follow, subscribe or share.
- hashtags: words of this video (topic, names, genre, format), each with #, no spaces inside.
- cover: the time of ONE of the frames you were shown — the clearest face or the main object, readable when small.
- language: the language of the texts (BCP-47, e.g. ru). audioLanguage: the spoken language, null when nobody speaks.
- Don't invent facts, prices, names or numbers that aren't in the material.
Answer with JSON only:
{"summary": "<one line: what the video is about>", "language": "ru", "audioLanguage": "ru",
 "platforms": {"<platform id>": {"title": "...", "description": "...", "hashtags": ["#..."], "tags": ["..."],
 "chapters": [{"at": 0, "title": "..."}], "cover": 2.5, "category": "22"}}}`;

const clean = (v: unknown, max: number) =>
	(typeof v === "string" ? v : "")
		.replace(/[<>]/g, "")
		.replace(/[ \t]+\n/g, "\n")
		.trim()
		.slice(0, max);

const lang = (v: unknown): string | null => {
	const s = typeof v === "string" ? v.trim() : "";
	return /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(s) ? s : null;
};

/** YouTube's own rule: chapters show only when there are 3 or more, the first at 0:00, each at least 10 s. */
export function validChapters(list: SmmChapter[], seconds: number): { chapters: SmmChapter[]; problem: "fewer" | "short" | null } {
	const sorted = list
		.filter((c) => Number.isFinite(c.at) && c.at >= 0 && c.at < seconds && c.title.trim())
		.map((c) => ({ at: Math.floor(c.at), title: c.title.replace(/\s+/g, " ").trim().slice(0, 80) }))
		.sort((a, b) => a.at - b.at)
		.filter((c, i, all) => i === 0 || c.at > all[i - 1].at);
	if (!sorted.length) return { chapters: [], problem: null };
	sorted[0] = { ...sorted[0], at: 0 };
	if (sorted.length < 3) return { chapters: sorted, problem: "fewer" };
	const ends = [...sorted.slice(1).map((c) => c.at), seconds];
	return { chapters: sorted, problem: sorted.some((c, i) => ends[i] - c.at < 10) ? "short" : null };
}

const clock = (s: number) => {
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(Math.floor(s % 60)).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/** «0:00 Title» lines (YouTube's description chapters). */
export const chapterLines = (chapters: SmmChapter[]) => chapters.map((c) => `${clock(c.at)} ${c.title}`).join("\n");

/** «0:00 Intro\n1:20 …» typed by the person → chapters (lines that don't start with a time are left out). */
export function parseChapterLines(text: string): SmmChapter[] {
	const out: SmmChapter[] = [];
	for (const line of text.split("\n")) {
		const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s+(.+)$/.exec(line);
		if (!m) continue;
		out.push({ at: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), title: m[4].trim() });
	}
	return out;
}

const nearest = (t: number, frames: number[]) => (frames.length ? frames.reduce((best, f) => (Math.abs(f - t) < Math.abs(best - t) ? f : best), frames[0]) : null);

export interface ParseInput {
	platforms: PlatformId[];
	seconds: number;
	frameTimes: number[];
	ai: AiParts;
	/** The language heard (the recogniser's), the UI's when nothing was heard. */
	heardLanguage: string | null;
	fallbackLanguage: string;
	/** The project's own scene marks (YouTube chapters come from them first, Claude names them). */
	scenes?: SmmChapter[];
}

export const hasAi = (ai: AiParts) => ai.pictures + ai.videos + ai.sounds > 0;

/** Claude's JSON → one editable entry per platform, every field within that platform's limits. Throws when unusable. */
export function parseSmm(answer: string, input: ParseInput): Pick<SmmPlan, "summary" | "entries"> {
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as Record<string, unknown>;
	} catch {
		throw new Error("Gaziyav AI didn't manage this — nothing was changed.");
	}
	const per = (data.platforms && typeof data.platforms === "object" ? data.platforms : {}) as Record<string, Record<string, unknown>>;
	const language = lang(data.language) ?? input.heardLanguage ?? input.fallbackLanguage;
	const audioLanguage = data.audioLanguage === null ? null : (lang(data.audioLanguage) ?? input.heardLanguage);
	const entries: SmmEntry[] = [];
	for (const id of input.platforms) {
		const p = per[id] ?? per[platformSpec(id)?.label.toLowerCase() ?? ""] ?? {};
		const d = DELIVERY[id];
		const hashtags = parseHashtags(Array.isArray(p.hashtags) ? p.hashtags.map(String).join(" ") : String(p.hashtags ?? "")).slice(0, d.hashtags);
		const room = captionMax(id) - hashtags.join(" ").length - 2 - (d.chapters ? 600 : 0);
		let description = clean(p.description, 5000).replace(/#[\p{L}\p{N}_]+/gu, "").replace(/[ \t]{2,}/g, " ").trim();
		if (description.length > room) description = `${description.slice(0, Math.max(0, room - 1)).trimEnd()}…`;
		const titleMax = TITLE_MAX[id];
		const title = titleMax ? clean(p.title, titleMax) : "";
		const tags: string[] = [];
		if (d.tags && Array.isArray(p.tags)) {
			let total = 0;
			for (const raw of p.tags.map((x) => String(x).replace(/^#/, "").replace(/[<>,]/g, "").trim().slice(0, 100)).filter(Boolean)) {
				if (tags.some((x) => x.toLowerCase() === raw.toLowerCase())) continue;
				total += raw.length + (raw.includes(" ") ? 2 : 0) + (tags.length ? 1 : 0);
				if (total > 500) break;
				tags.push(raw);
			}
		}
		let chapters: SmmChapter[] = [];
		if (d.chapters) {
			const asked = Array.isArray(p.chapters) ? (p.chapters as Array<Record<string, unknown>>).map((c) => ({ at: Number(c?.at), title: String(c?.title ?? "") })) : [];
			// The project's own scene marks keep their times; Claude only names them.
			const own = input.scenes?.length ? input.scenes.map((s, i) => ({ at: s.at, title: s.title || asked[i]?.title || "" })) : asked;
			chapters = validChapters(own, input.seconds).chapters;
		}
		const cover = typeof p.cover === "number" || typeof p.cover === "string" ? nearest(Number(p.cover), input.frameTimes) : null;
		const category = (id === "youtube" || id === "shorts") && YT_CATEGORIES[String(p.category ?? "")] ? String(p.category) : null;
		entries.push({
			platform: id,
			title,
			description,
			hashtags,
			tags,
			chapters,
			cover: cover !== null && Number.isFinite(cover) ? cover : null,
			language,
			audioLanguage,
			category,
			ai: hasAi(input.ai),
		});
	}
	if (!entries.some((e) => e.title || e.description)) throw new Error("Gaziyav AI didn't manage this — nothing was changed.");
	return { summary: clean(data.summary, 240), entries };
}

/** The entry's description as posted: the description, YouTube's chapter lines (when YouTube would show them). */
export function postedDescription(e: SmmEntry, seconds: number): string {
	const { chapters, problem } = validChapters(e.chapters, seconds);
	const lines = DELIVERY[e.platform].chapters && chapters.length && !problem ? chapterLines(chapters) : "";
	return [e.description.trim(), lines].filter(Boolean).join("\n\n");
}

/** Late's best-time slots (UTC weekday 0 = Monday, hour) → the next such hour from `now` (ms), or null: too few posts. */
export function bestSlot(
	slots: Array<{ day_of_week?: unknown; hour?: unknown; avg_engagement?: unknown; post_count?: unknown }>,
	now = Date.now(),
	minPosts = 2,
): { at: number; day: number; hourUtc: number; posts: number } | null {
	const ok = slots
		.map((s) => ({ day: Number(s.day_of_week), hour: Number(s.hour), avg: Number(s.avg_engagement), posts: Number(s.post_count) }))
		.filter((s) => s.day >= 0 && s.day <= 6 && s.hour >= 0 && s.hour <= 23 && Number.isFinite(s.avg) && s.posts >= minPosts)
		.sort((a, b) => b.avg - a.avg || b.posts - a.posts);
	const best = ok[0];
	if (!best) return null;
	const d = new Date(now);
	// UTC weekday with Monday = 0
	const today = (d.getUTCDay() + 6) % 7;
	const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), best.hour);
	let at = start + ((best.day - today + 7) % 7) * 86400_000;
	if (at < now + 15 * 60_000) at += 7 * 86400_000;
	return { at, day: best.day, hourUtc: best.hour, posts: best.posts };
}

/** The table platform a Share → Post account goes to: Shorts for a vertical video of 3 minutes or less, else YouTube. */
export function tableIdOf(platform: "youtube" | "instagram" | "tiktok", vertical: boolean, seconds: number): PlatformId {
	if (platform === "instagram") return vertical ? "reels" : "feed";
	if (platform === "tiktok") return "tiktok";
	return vertical && seconds <= 180.05 ? "shorts" : "youtube";
}

/** A Media item made by the app's AI (a picture, video or voice generated, lipsync, voice change): needs the label. */
export function isAiMade(asset: { name: string; origin?: string; neural?: { effect: string }; motionProxy?: unknown; attribution?: unknown; librarySourceUrl?: string }): boolean {
	if (asset.motionProxy || asset.attribution || asset.librarySourceUrl) return false;
	// Effects on the person's own footage (background, colour, denoise…) are edits, not made-up content; a changed voice is.
	if (asset.neural) return asset.neural.effect === "ai.voiceChange";
	// YouTube pieces are «Title 0:12-0:27»: someone's real footage, not AI.
	if (/\s\d+:\d{2}(?:[.,]\d+)?-\d+:\d{2}(?:[.,]\d+)?(?:\.\w+)?$/.test(asset.name)) return false;
	if (asset.origin === "result") return true;
	return /^(Voice|Lipsync|Voice-over|AI|Голос|Липсинк|Озвучка|ИИ)\b/i.test(asset.name);
}

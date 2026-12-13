import { describe, expect, test } from "bun:test";
import { renderGroups, renderSpec } from "@/platforms/delivery";
import { artifactMediaRevision, lateBody, tiktokConsentDigest } from "../late";
import { bestSlot, isAiMade, parseSmm, postedDescription, tableIdOf, validChapters } from "../smm/rules";

const NO_AI = { pictures: 0, videos: 0, sounds: 0, names: [] };
const base = { seconds: 95, frameTimes: [0.8, 15.8, 31.7, 47.5, 63.3, 79.2], ai: NO_AI, heardLanguage: "ru", fallbackLanguage: "ru" };

describe("SMM: Claude's answer → each platform's fields within its limits", () => {
	const answer = JSON.stringify({
		summary: "Закат в горах",
		language: "ru",
		audioLanguage: "ru",
		platforms: {
			shorts: { title: "Закат в горах Дагестана <без> монтажа ".repeat(5), description: "Первая строка #лишний\nвторая", hashtags: ["#горы", "закат", "#Горы", "#a", "#b", "#c"], tags: ["горы", "закат", "Дагестан"], cover: 30, category: "19" },
			reels: { description: "Инста", hashtags: ["#1", "#2", "#3", "#4", "#5", "#6", "#7"], cover: 99 },
			youtube: { title: "Длинное", description: "Видео", hashtags: [], tags: [], chapters: [{ at: 3, title: "Начало" }, { at: 30, title: "Дорога" }, { at: 60, title: "Вершина" }], category: "999" },
		},
	});
	const r = parseSmm(answer, { ...base, platforms: ["shorts", "reels", "youtube", "tiktok"] });
	const of = (id: string) => r.entries.find((e) => e.platform === id);
	test("titles cut to the platform's limit, no < >", () => {
		expect(of("shorts")?.title.length).toBeLessThanOrEqual(100);
		expect(of("shorts")?.title).not.toMatch(/[<>]/);
		expect(of("reels")?.title).toBe("");
	});
	test("hashtags: no repeats, the platform's count; none inside the description", () => {
		expect(of("shorts")?.hashtags).toEqual(["#горы", "#закат", "#a"]);
		expect(of("reels")?.hashtags.length).toBe(5);
		expect(of("shorts")?.description).not.toContain("#");
	});
	test("cover snaps to a frame Claude saw; YouTube's category only when real", () => {
		expect(of("shorts")?.cover).toBe(31.7);
		expect(of("reels")?.cover).toBe(79.2);
		expect(of("shorts")?.category).toBe("19");
		expect(of("youtube")?.category).toBeNull();
	});
	test("chapters only for long YouTube, the first at 0", () => {
		expect(of("youtube")?.chapters[0]).toEqual({ at: 0, title: "Начало" });
		expect(of("shorts")?.chapters).toEqual([]);
		expect(postedDescription(of("youtube") as never, 95)).toBe("Видео\n\n0:00 Начало\n0:30 Дорога\n1:00 Вершина");
	});
	test("a platform Claude skipped still gets an entry; no AI label without AI parts", () => {
		expect(of("tiktok")).toBeDefined();
		expect(r.entries.every((e) => e.ai === false)).toBe(true);
		expect(parseSmm(answer, { ...base, platforms: ["shorts"], ai: { ...NO_AI, videos: 1 } }).entries[0].ai).toBe(true);
	});
	test("an unreadable answer throws", () => {
		expect(() => parseSmm("no json", { ...base, platforms: ["shorts"] })).toThrow();
	});
});

describe("SMM: YouTube's chapter rules", () => {
	test("fewer than three / shorter than 10 s are flagged", () => {
		expect(validChapters([{ at: 0, title: "a" }, { at: 20, title: "b" }], 60).problem).toBe("fewer");
		expect(validChapters([{ at: 0, title: "a" }, { at: 5, title: "b" }, { at: 30, title: "c" }], 60).problem).toBe("short");
		expect(validChapters([{ at: 0, title: "a" }, { at: 15, title: "b" }, { at: 30, title: "c" }], 60).problem).toBeNull();
	});
});

describe("SMM: the best hour from Late's slots (UTC, Monday = 0)", () => {
	// Wednesday 2026-11-25 10:00 UTC
	const now = Date.UTC(2026, 10, 25, 10);
	test("the best slot with 2+ posts, its next hour", () => {
		const r = bestSlot([{ day_of_week: 3, hour: 17, avg_engagement: 50, post_count: 4 }, { day_of_week: 0, hour: 9, avg_engagement: 90, post_count: 1 }], now);
		expect(r?.at).toBe(Date.UTC(2026, 10, 26, 17));
		expect(r?.posts).toBe(4);
	});
	test("an hour already past this week goes to next week; too few posts = null", () => {
		expect(bestSlot([{ day_of_week: 2, hour: 9, avg_engagement: 5, post_count: 3 }], now)?.at).toBe(Date.UTC(2026, 11, 2, 9));
		expect(bestSlot([{ day_of_week: 2, hour: 9, avg_engagement: 5, post_count: 1 }], now)).toBeNull();
		expect(bestSlot([], now)).toBeNull();
	});
});

describe("SMM: the file each platform gets", () => {
	const vertical = { canvas: { width: 1080, height: 1920 }, fps: 30, seconds: 40 };
	test("Shorts and TikTok share one render; a long Reel's bit rate fits Instagram's 300 MB", () => {
		const specs = (["shorts", "tiktok", "reels"] as const).map((id) => renderSpec(id, vertical));
		expect(renderGroups(specs).length).toBe(1);
		const long = renderSpec("reels", { ...vertical, seconds: 800 });
		expect(long.bitrate).not.toBeNull();
		expect(((long.bitrate as number) + 320_000) * 800 / 8).toBeLessThan(300_000_000);
	});
	test("too long for Shorts is blocked, a 4K vertical is scaled to Instagram's 1920 columns, a 16:9 project is made vertical", () => {
		expect(renderSpec("shorts", { ...vertical, seconds: 200 }).blocked).not.toBeNull();
		expect(renderSpec("reels", { ...vertical, canvas: { width: 2160, height: 3840 } }).size).toEqual({ width: 1920, height: 3414 });
		expect(renderSpec("tiktok", { ...vertical, canvas: { width: 1920, height: 1080 } }).vertical).toBe(true);
		expect(tableIdOf("youtube", true, 200)).toBe("youtube");
		expect(tableIdOf("youtube", true, 60)).toBe("shorts");
	});
});

describe("SMM: AI parts and the platforms' own AI fields", () => {
	test("generated media counts; edits of own footage and YouTube pieces don't", () => {
		expect(isAiMade({ name: "Sunset city", origin: "result" })).toBe(true);
		expect(isAiMade({ name: "clip.mp4", origin: "result", neural: { effect: "ai.removeBackground" } })).toBe(false);
		expect(isAiMade({ name: "voice", origin: "result", neural: { effect: "ai.voiceChange" } })).toBe(true);
		expect(isAiMade({ name: "Lecture 0:12-0:27.mp4", origin: "result" })).toBe(false);
		expect(isAiMade({ name: "my clip.mp4", origin: "source" })).toBe(false);
	});
	const t = { accountId: "a", title: "T", caption: "c", tags: [], privacy: "public" as const, extra: { ai: true, coverMs: 3200, category: "22", language: "ru", audioLanguage: "ru" } };
	const NOW = { kind: "now" } as const;
	test("YouTube: containsSyntheticMedia, category, languages, the thumbnail", () => {
		const b = lateBody({ ...t, platform: "youtube", madeForKids: false, thumbnail: "https://media.zernio.com/c.jpg" }, "https://media.zernio.com/v.mp4", NOW) as { platforms: Array<{ platformSpecificData: Record<string, unknown> }>; mediaItems: Array<Record<string, unknown>> };
		expect(b.platforms[0].platformSpecificData).toMatchObject({ containsSyntheticMedia: true, categoryId: "22", defaultLanguage: "ru", defaultAudioLanguage: "ru", madeForKids: false });
		expect(b.mediaItems[0].thumbnail).toBe("https://media.zernio.com/c.jpg");
	});
	test("TikTok videoMadeWithAi + cover time; Instagram isAiGenerated + thumbOffset", () => {
		const mediaRevision = artifactMediaRevision("b".repeat(64), 2048);
		const digest = tiktokConsentDigest({ accountId: "a", mediaRevision, renderVariant: "project", caption: "c", privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false });
		const tk = lateBody({ ...t, platform: "tiktok", tiktok: { privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, consent: { contentPreviewConfirmed: true, expressConsentGiven: true, mediaRevision, digest } } }, "u", NOW) as { platforms: Array<{ platformSpecificData: Record<string, unknown> }> };
		expect(tk.platforms[0].platformSpecificData).toMatchObject({ videoMadeWithAi: true, videoCoverTimestampMs: 3200 });
		const ig = lateBody({ ...t, platform: "instagram" }, "u", NOW) as { platforms: Array<{ platformSpecificData: Record<string, unknown> }> };
		expect(ig.platforms[0].platformSpecificData).toEqual({ isAiGenerated: true, thumbOffset: 3200 });
	});
});

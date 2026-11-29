// What each platform takes as a file and as a post, from the platforms' own published specs (dated), next to the
// platform table (table.ts): the file the SMM optimiser renders for it (size, frame rate, bit rate, loudness, length)
// and which AI-content field its posting API has. Pure; Share → Post, the Export window's «Оптимизировать (Claude)» and
// Claude's export / post read it.
//   Instagram Reels: Meta, IG User Media reference (seen 2026-11-28): MP4/MOV, H.264 or HEVC, 23–60 fps, at most 1920
//     columns, VBR 25 Mbps at most, AAC ≤ 48 kHz (128 kbps listed), 3 s – 15 min, 300 MB at most; is_ai_generated,
//     thumb_offset, cover_url.
//   TikTok: Content Posting API, media transfer guide (seen 2026-11-28): MP4 / H.264 recommended, 23–60 fps, 360–4096
//     px each side, up to 10 min through the API (each creator's own limit in creator info), 4 GB at most; no bit rate.
//     AI disclosure and cover through Late (zernio.com/openapi.json TikTokPlatformData: videoMadeWithAi,
//     videoCoverTimestampMs).
//   YouTube: «Recommended upload encoding settings» (seen 2026-11-28): MP4, H.264, AAC-LC 48 kHz, the recorded frame
//     rate, 1080p SDR 8 Mbps (24–30 fps) / 12 Mbps (48–60 fps); a vertical or square video of 3 minutes or less is a
//     Short. Late's YouTubePlatformData: containsSyntheticMedia, categoryId, defaultLanguage, defaultAudioLanguage;
//     a custom thumbnail through the media item (Shorts too, Late verified 2026-11-01).
//   VK, Telegram, Dzen, RuTube: no posting API in Gaziyav: the file and its texts are made, the person uploads them.
import { videoBitrateFor } from "@/export/bitrate";
import type { ExportQuality } from "@/export";
import { type PlatformAspect, type PlatformId, type PlatformSpec, platformSpec } from "./table";

export type AiField = "containsSyntheticMedia" | "videoMadeWithAi" | "isAiGenerated";

export interface Delivery {
	/** Posted through Late's API (Share → Post), or the person uploads the file. */
	via: "late" | "hand";
	fps: { min: number; max: number };
	/** The longest side and the widest the file may be (px), null: no published limit that matters. */
	maxWidth: number | null;
	maxSide: number | null;
	/** Video bits per second at most, null: none published. */
	maxVideoBitrate: number | null;
	/** File size at most (bytes), null: none that a short video reaches. */
	maxBytes: number | null;
	/** The posting API's AI-content field Gaziyav sets, null: the API has none (the person marks it on the site). */
	aiField: AiField | null;
	/** How the cover is chosen: an uploaded picture (YouTube), a frame of the file by its time (TikTok, Instagram), by hand. */
	cover: "picture" | "frame" | "hand";
	/** YouTube chapters in the description (long videos only). */
	chapters: boolean;
	/** YouTube's own tags (500 characters in all). */
	tags: boolean;
	/** How many hashtags are written for it. */
	hashtags: number;
}

const META = { fps: { min: 23, max: 60 }, maxWidth: 1920, maxSide: null, maxVideoBitrate: 25_000_000, maxBytes: 300_000_000, aiField: "isAiGenerated", cover: "frame", chapters: false, tags: false, hashtags: 5 } as const;
const YT = { fps: { min: 1, max: 60 }, maxWidth: null, maxSide: null, maxVideoBitrate: null, maxBytes: null, aiField: "containsSyntheticMedia", cover: "picture", tags: true, hashtags: 3 } as const;
const HAND = { via: "hand", fps: { min: 1, max: 60 }, maxWidth: null, maxSide: null, maxVideoBitrate: null, maxBytes: null, aiField: null, cover: "hand", chapters: false, tags: false, hashtags: 5 } as const;

export const DELIVERY: Record<PlatformId, Delivery> = {
	tiktok: { via: "late", fps: { min: 23, max: 60 }, maxWidth: null, maxSide: 4096, maxVideoBitrate: null, maxBytes: 4 * 1024 ** 3, aiField: "videoMadeWithAi", cover: "frame", chapters: false, tags: false, hashtags: 5 },
	reels: { via: "late", ...META },
	feed: { via: "late", ...META },
	shorts: { via: "late", ...YT, chapters: false },
	youtube: { via: "late", ...YT, chapters: true },
	vk: HAND,
	telegram: HAND,
	dzen: HAND,
	rutube: HAND,
};

/** The Share → Post / Late platform of a table row, null when the person uploads it. */
export const latePlatform = (id: PlatformId): "youtube" | "instagram" | "tiktok" | null => (DELIVERY[id].via === "late" ? (platformSpec(id)?.post ?? null) : null);

/** The size, frame rate, bit rate and loudness of the file made for one platform, and what keeps it from going there. */
export interface RenderSpec {
	platform: PlatformId;
	/** Output size; null: the canvas as it is. */
	size: { width: number; height: number } | null;
	/** The canvas isn't 9:16 and the platform is: the file is made vertical (the reframe, outside ⌘Z). */
	vertical: boolean;
	fps: number;
	quality: ExportQuality;
	/** Video bits per second when a limit asks for less than the quality's own; null: the quality's. */
	bitrate: number | null;
	lufs: number;
	/** Plain lines: what was changed for the platform (i18n keys with {vars}). */
	notes: Array<{ text: string; vars?: Record<string, string | number> }>;
	/** Why it can't go there (too long, too short), null: it can. */
	blocked: { text: string; vars?: Record<string, string | number> } | null;
	/** Same key = the same file: one render serves those platforms. */
	key: string;
}

const AUDIO_BPS = 320_000;

export const aspectOfSize = (size: { width: number; height: number }): PlatformAspect | "other" => {
	const r = size.width / size.height;
	return Math.abs(r - 9 / 16) < 0.02 ? "9:16" : Math.abs(r - 16 / 9) < 0.02 ? "16:9" : Math.abs(r - 4 / 5) < 0.02 ? "4:5" : "other";
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The canvas scaled down (never up) so it fits a platform's widest / longest side. */
function fitted(size: { width: number; height: number }, d: Delivery): { width: number; height: number } | null {
	let k = 1;
	if (d.maxWidth && size.width > d.maxWidth) k = Math.min(k, d.maxWidth / size.width);
	if (d.maxSide && Math.max(size.width, size.height) > d.maxSide) k = Math.min(k, d.maxSide / Math.max(size.width, size.height));
	return k < 1 ? { width: even(size.width * k), height: even(size.height * k) } : null;
}

const mbps = (bps: number) => Math.round(bps / 100_000) / 10;

/** The file for `id` from this project: its own size, frame rate, bit rate within the platform's limits, −14 LUFS. */
export function renderSpec(id: PlatformId, project: { canvas: { width: number; height: number }; fps: number; seconds: number }): RenderSpec {
	const spec = platformSpec(id) as PlatformSpec;
	const d = DELIVERY[id];
	const notes: RenderSpec["notes"] = [];
	const aspect = aspectOfSize(project.canvas);
	const vertical = spec.aspect === "9:16" && aspect !== "9:16";
	if (spec.aspect !== "9:16" && aspect !== spec.aspect) notes.push({ text: "{platform} plays {aspect}: this video shows with bars.", vars: { platform: spec.label, aspect: spec.aspect } });
	const base = vertical ? spec.size : project.canvas;
	const size = vertical ? null : fitted(base, d);
	if (size) notes.push({ text: "Scaled to {w}×{h}: {platform} takes no more.", vars: { w: size.width, h: size.height, platform: spec.label } });
	const out = size ?? base;
	let fps = project.fps;
	if (fps < d.fps.min || fps > d.fps.max + 0.01) {
		fps = 30;
		notes.push({ text: "{fps} fps: {platform} takes {min}–{max}, so 30.", vars: { fps: Math.round(project.fps * 100) / 100, platform: spec.label, min: d.fps.min, max: d.fps.max } });
	}
	const quality = spec.export.quality;
	const own = videoBitrateFor({ width: out.width, height: out.height, fps, format: "mp4", quality });
	let cap = d.maxVideoBitrate ?? Number.POSITIVE_INFINITY;
	// (10 % of the file kept for the container and the encoder overshooting its target)
	if (d.maxBytes && project.seconds > 0) cap = Math.min(cap, (d.maxBytes * 8 * 0.9) / project.seconds - AUDIO_BPS);
	const bitrate = cap < own ? Math.max(500_000, Math.floor(cap / 1000) * 1000) : null;
	if (bitrate) notes.push({ text: "Bit rate {mbps} Mbit/s: {platform} takes files up to {mb} MB.", vars: { mbps: mbps(bitrate), platform: spec.label, mb: Math.round((d.maxBytes ?? 0) / 1e6) } });
	const max = d.via === "late" ? spec.uploadMaxSeconds : spec.maxSeconds;
	let blocked: RenderSpec["blocked"] = null;
	if (max && project.seconds > max + 0.05) blocked = { text: "{platform}: up to {max} s, this video is {n} s.", vars: { platform: spec.label, max, n: Math.round(project.seconds) } };
	else if (project.seconds > 0 && project.seconds < spec.minSeconds) blocked = { text: "{platform}: at least {min} s.", vars: { platform: spec.label, min: spec.minSeconds } };
	const lufs = spec.export.lufs;
	const key = `${vertical ? "v" : ""}${out.width}x${out.height}@${Math.round(fps * 1000)}:${bitrate ?? quality}:${lufs}`;
	return { platform: id, size, vertical, fps, quality, bitrate, lufs, notes, blocked, key };
}

/** The renders a set of platforms needs: platforms whose files would be the same share one (Shorts and TikTok usually). */
export function renderGroups(specs: RenderSpec[]): RenderSpec[][] {
	const groups = new Map<string, RenderSpec[]>();
	for (const s of specs) {
		if (s.blocked) continue;
		groups.set(s.key, [...(groups.get(s.key) ?? []), s]);
	}
	return [...groups.values()];
}

/** One plain line of a file's settings: «1080×1920 · 30 fps · H.264 8 Mbit/s · AAC · −14 LUFS». */
export function specLine(s: RenderSpec, canvas: { width: number; height: number }): string {
	const size = s.size ?? (s.vertical ? (platformSpec(s.platform) as PlatformSpec).size : canvas);
	const bps = s.bitrate ?? videoBitrateFor({ width: size.width, height: size.height, fps: s.fps, format: "mp4", quality: s.quality });
	return `${size.width}×${size.height} · ${Math.round(s.fps * 100) / 100} fps · H.264 ${mbps(bps * 0.8)} Mbit/s · AAC · ${s.lufs} LUFS`;
}

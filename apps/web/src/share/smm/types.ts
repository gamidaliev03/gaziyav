// «Оптимизировать (Claude)»: what the SMM optimiser makes for each chosen platform, as the Post sheet, the Export
// window and Claude's post / export read it. Pure types.
import type { PlatformId } from "@/platforms/table";

/** The AI-made parts on the timeline (generated pictures, video, voices, lipsync, voice change), by kind. */
export interface AiParts {
	pictures: number;
	videos: number;
	sounds: number;
	/** Their names, a few (the line under the switch says what was found). */
	names: string[];
}

export interface SmmChapter {
	/** Seconds of the timeline. */
	at: number;
	title: string;
}

/** One platform's post, every field editable before it goes out. */
export interface SmmEntry {
	platform: PlatformId;
	title: string;
	description: string;
	/** «#word» each. */
	hashtags: string[];
	/** YouTube's own tags (no #). */
	tags: string[];
	/** YouTube (long): the description's chapter lines. */
	chapters: SmmChapter[];
	/** The cover: seconds of the timeline (one of the frames Claude looked at), null: the platform's own pick. */
	cover: number | null;
	/** The language of the texts (BCP-47: ru, en…). */
	language: string;
	/** The spoken language, null: no speech. */
	audioLanguage: string | null;
	/** YouTube's category id (22 People & Blogs…), null: YouTube's default. */
	category: string | null;
	/** The platform's AI-content label is set (its API field; by hand where there is none). */
	ai: boolean;
}

export interface SmmPlan {
	/** The project it was made for, and when. */
	projectId: string;
	made: number;
	/** The timeline's length then (a changed edit says «made for an earlier cut»). */
	seconds: number;
	/** What the video is about, one line (Claude's). */
	summary: string;
	/** What Claude heard: the captions, the recognised speech, or nothing (pictures only). */
	heard: "captions" | "speech" | "none";
	/** How many frames it looked at. */
	frames: number;
	/** The frames' times (the cover is one of them). */
	frameTimes: number[];
	ai: AiParts;
	entries: SmmEntry[];
}

/** The best hour from the account's own numbers (Late's analytics), or why there is none. */
export type SmmTiming =
	| { platform: "youtube" | "instagram" | "tiktok"; accountId: string; at: number; posts: number; hourUtc: number; day: number }
	| { platform: "youtube" | "instagram" | "tiktok"; accountId: string; at: null; why: "addon" | "few" | "error"; detail?: string };

/** Explicit artwork intent for YouTube (auto: platform pick, frame: rendered frame JPEG, custom: user-supplied JPEG). */
export type ArtworkIntent =
	| { kind: "auto" }
	| { kind: "frame"; frameMs: number; coverImage?: string; checksum?: string; error?: string }
	| { kind: "custom"; coverImage: string; checksum?: string };

/** What a post carries beyond its text: set from the optimiser, sent in the platform's own fields. */
export interface PostExtra {
	/** The platform's AI-content field set (YouTube containsSyntheticMedia, TikTok videoMadeWithAi, Instagram isAiGenerated). */
	ai?: boolean;
	/** The cover frame's time in the posted file (ms): TikTok videoCoverTimestampMs, Instagram thumbOffset. */
	coverMs?: number;
	/** A cover picture kept on this Mac (YouTube's thumbnail), its id in Share/covers. */
	coverImage?: string;
	/** Explicit artwork intent for YouTube so selected covers are never silently dropped. */
	artwork?: ArtworkIntent;
	/** Explicit YouTube audience metadata (never hardcoded without explicit choice). */
	madeForKids?: boolean;
	/** YouTube: categoryId, defaultLanguage, defaultAudioLanguage. */
	category?: string;
	language?: string;
	audioLanguage?: string;
}

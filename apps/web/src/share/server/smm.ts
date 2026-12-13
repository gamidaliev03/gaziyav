// «Оптимизировать (Claude)» on the server: the connected Claude (brain.ts, the chat's own one-shot call — no API key)
// looks at the video's frames and reads its timed speech, with the app's SMM and Packaging skills as its rules, and
// writes each chosen platform's post (rules.ts parseSmm keeps every field within that platform's limits). The best hour
// comes only from the account's own numbers through Late's analytics (GET /v1/analytics/best-time); with none, it says
// why — never a made-up hour.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { brainAsk } from "@/studio/server/brain";
import { StudioError } from "@/studio/server/errors";
import { PLATFORMS, type PlatformId } from "@/platforms/table";
import { parseSmm, platformBrief, SMM_TASK } from "../smm/rules";
import type { AiParts, SmmChapter, SmmEntry, SmmTiming } from "../smm/types";
import { bestTime, LateError } from "./late";
import { isTerminalHistory, readPostsSafe, shareDir } from "./store";

const TEST = process.env.STUDIO_TEST === "1";
const LANGS: Record<string, string> = { ru: "Russian", en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese", tr: "Turkish", uk: "Ukrainian", kk: "Kazakh", uz: "Uzbek", ar: "Arabic", zh: "Chinese", ja: "Japanese", ko: "Korean", hy: "Armenian", tg: "Tajik", az: "Azerbaijani" };
const IDS = new Set<string>(PLATFORMS.map((p) => p.id));

/** The app's own skills, as the chat has them (Resources/app/modules/agent/skills): SMM and Packaging for each network. */
function skills(): string {
	const roots = [process.env.STUDIO_BIN_DIR ? path.join(path.dirname(process.env.STUDIO_BIN_DIR), "app", "modules", "agent", "skills") : "", process.env.STUDIO_SKILLS_DIR ?? ""].filter(Boolean);
	const out: string[] = [];
	for (const name of ["smm", "post-packaging"]) {
		for (const root of roots) {
			try {
				const text = fs.readFileSync(path.join(root, name, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, "").trim();
				if (text) {
					out.push(`<skill name="${name}">\n${text}\n</skill>`);
					break;
				}
			} catch {}
		}
	}
	return out.join("\n\n");
}

export interface SmmRequest {
	platforms: PlatformId[];
	/** «Video: …», the timed speech, the text on screen, the clips, the scenes: what the page gathered. */
	material: string;
	seconds: number;
	/** JPEG frames (base64, no data: prefix) and their times, at most 6. */
	frames: Array<{ at: number; data: string }>;
	ai: AiParts;
	heard: "captions" | "speech" | "none";
	heardLanguage: string | null;
	lang: string;
	scenes?: SmmChapter[];
}

let asked: Record<string, unknown> | null = null;
/** Self-tests: what the last optimisation asked (no picture data). */
export const lastAsked = () => (TEST ? asked : null);

export function readRequest(body: Record<string, unknown>): SmmRequest {
	const platforms = (Array.isArray(body.platforms) ? body.platforms.map(String) : []).filter((p, i, all) => IDS.has(p) && all.indexOf(p) === i) as PlatformId[];
	if (!platforms.length) throw new StudioError("Tick at least one platform.");
	const frames = (Array.isArray(body.frames) ? body.frames : [])
		.map((f) => f as { at?: unknown; data?: unknown })
		.filter((f) => typeof f.data === "string" && f.data.length > 100 && f.data.length < 4_000_000 && Number.isFinite(Number(f.at)))
		.slice(0, 6)
		.map((f) => ({ at: Number(f.at), data: String(f.data).replace(/^data:[^,]+,/, "") }));
	const ai = (body.ai ?? {}) as Partial<AiParts>;
	const scenes = Array.isArray(body.scenes) ? (body.scenes as Array<Record<string, unknown>>).map((s) => ({ at: Number(s.at), title: String(s.title ?? "") })).filter((s) => Number.isFinite(s.at)) : undefined;
	return {
		platforms,
		material: String(body.material ?? "").slice(0, 40_000),
		seconds: Math.max(0, Number(body.seconds) || 0),
		frames,
		ai: { pictures: Number(ai.pictures) || 0, videos: Number(ai.videos) || 0, sounds: Number(ai.sounds) || 0, names: Array.isArray(ai.names) ? ai.names.map(String).slice(0, 6) : [] },
		heard: body.heard === "captions" || body.heard === "speech" ? body.heard : "none",
		heardLanguage: typeof body.heardLanguage === "string" && /^[a-z]{2,3}$/.test(body.heardLanguage) ? body.heardLanguage : null,
		lang: typeof body.lang === "string" && /^[a-z]{2,3}$/.test(body.lang) ? body.lang : "ru",
		...(scenes?.length ? { scenes } : {}),
	};
}

/** Each platform's post from what the video shows and says. */
export async function optimize(req: SmmRequest, signal?: AbortSignal): Promise<{ summary: string; entries: SmmEntry[] }> {
	if (req.material.replace(/\s+/g, "").length < 10 && !req.frames.length) throw new StudioError("There's nothing in the project to write from yet: add speech, captions or text, or write it yourself.");
	const ai = req.ai.pictures + req.ai.videos + req.ai.sounds;
	// The texts speak the video's own language (its audience searches in it); a video nobody speaks in, the interface's.
	const target = req.heard !== "none" && req.heardLanguage ? req.heardLanguage : req.lang;
	const prompt = [
		req.material,
		`Platforms, posted together:\n${req.platforms.map((p) => platformBrief(p, req.seconds)).join("\n")}`,
		ai
			? "The video has AI-made parts: the app sets each platform's own AI label itself, so the texts need no line about AI (unless AI is the video's subject)."
			: "",
		req.frames.length ? `Frames (the pictures, in this order), at seconds: ${req.frames.map((f) => Math.round(f.at * 10) / 10).join(", ")}. The cover is one of these times.` : "No frames: choose no cover (null).",
		`Write every text in ${LANGS[target] ?? target}.`,
	]
		.filter(Boolean)
		.join("\n\n");
	asked = { platforms: req.platforms, frames: req.frames.length, frameTimes: req.frames.map((f) => f.at), heard: req.heard, prompt, skills: skills().length };
	const system = [skills(), SMM_TASK].filter(Boolean).join("\n\n");
	// Self-tests only: a canned answer, nothing is sent anywhere.
	const mock = TEST ? process.env.STUDIO_SMM_MOCK : undefined;
	const answer = mock
		? fs.existsSync(mock)
			? fs.readFileSync(mock, "utf8")
			: mock
		: await brainAsk({ task: "smm", system, prompt, json: true, model: "opus", lang: target, images: req.frames.map((f) => ({ data: f.data, mime: "image/jpeg" })) }, { signal, timeout: 300 });
	try {
		return parseSmm(answer, { platforms: req.platforms, seconds: req.seconds, frameTimes: req.frames.map((f) => f.at), ai: req.ai, heardLanguage: req.heardLanguage, fallbackLanguage: target, scenes: req.scenes });
	} catch (error) {
		throw new StudioError((error as Error).message);
	}
}

/** The best hour for each account from its own past posts (Late's analytics), or why there is none. */
export async function timing(accounts: Array<{ id: string; platform: "youtube" | "instagram" | "tiktok" }>): Promise<SmmTiming[]> {
	return Promise.all(
		accounts.slice(0, 6).map(async (a): Promise<SmmTiming> => {
			try {
				const best = await bestTime(a.id, a.platform);
				if (!best) return { platform: a.platform, accountId: a.id, at: null, why: "few" };
				return { platform: a.platform, accountId: a.id, at: best.at, posts: best.posts, hourUtc: best.hourUtc, day: best.day };
			} catch (error) {
				const addon = error instanceof LateError && (error.status === 402 || error.status === 403);
				return { platform: a.platform, accountId: a.id, at: null, why: addon ? "addon" : "error", detail: error instanceof LateError ? error.detail : (error as Error).message };
			}
		}),
	);
}

// ───────────────────────── covers (YouTube's thumbnail) ─────────────────────────

const coversDir = () => path.join(shareDir(), "covers");
const COVER_ID = /^[a-f0-9-]{36}$/;
const SERVICE_COVER = /^([a-f0-9-]{36})\.jpg$/;

export function isValidJpeg(buf: Buffer): boolean {
	return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/** Saves a JPEG cover picture and returns its id + sha256 checksum; only prunes old unreferenced service covers. */
export async function saveCoverWithChecksum(body: ArrayBuffer): Promise<{ id: string; checksum: string }> {
	if (!body.byteLength || body.byteLength > 20_000_000) throw new StudioError("The cover picture is empty or too large.");
	const buf = Buffer.from(body);
	if (!isValidJpeg(buf)) throw new StudioError("The cover picture must be a valid JPEG image.");
	const dir = coversDir();
	fs.mkdirSync(dir, { recursive: true });
	const { posts, health } = readPostsSafe();
	if (health.status === "ok" || health.status === "missing") {
		const needed = new Set(
			posts
				.filter((p) => !isTerminalHistory(p))
				.flatMap((p) => [p.extra?.coverImage, p.extra?.artwork && p.extra.artwork.kind !== "auto" ? p.extra.artwork.coverImage : undefined])
				.filter((x): x is string => typeof x === "string"),
		);
		for (const name of fs.readdirSync(dir)) {
			const match = SERVICE_COVER.exec(name);
			if (!match || needed.has(match[1])) continue;
			try {
				if (Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > 7 * 86400_000) fs.rmSync(path.join(dir, name), { force: true });
			} catch {}
		}
	}
	const id = crypto.randomUUID();
	const file = path.join(dir, `${id}.jpg`);
	const checksum = crypto.createHash("sha256").update(buf).digest("hex");
	fs.writeFileSync(`${file}.part`, buf, { mode: 0o600 });
	fs.renameSync(`${file}.part`, file);
	return { id, checksum };
}

/** A cover picture the page rendered (JPEG), kept for its posts; old ones go after 7 days. */
export async function saveCover(body: ArrayBuffer): Promise<string> {
	return (await saveCoverWithChecksum(body)).id;
}

export function coverPath(id: string): string | null {
	if (!COVER_ID.test(id)) return null;
	const file = path.join(coversDir(), `${id}.jpg`);
	return fs.existsSync(file) ? file : null;
}

/** Verifies that a stored cover exists, is readable, and contains valid JPEG bytes, returning its path and checksum. */
export function coverInfo(id: string): { path: string; checksum: string; bytes: number } | null {
	if (!COVER_ID.test(id)) return null;
	const file = path.join(coversDir(), `${id}.jpg`);
	try {
		fs.accessSync(file, fs.constants.R_OK);
		const buf = fs.readFileSync(file);
		if (!isValidJpeg(buf)) return null;
		return { path: file, checksum: crypto.createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
	} catch {
		return null;
	}
}

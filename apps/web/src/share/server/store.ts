// Share's own folder in the app's userdata (…/Gaziyav/Share): the posts and the videos waiting for them. Files are
// 0600 and written whole (tmp + rename). The site sign-ins live in the Mac app's own browser session, not here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StudioError } from "@/studio/server/errors";
import { studioHome } from "@/studio/server/settings";
import type { Post, StoreHealth } from "../types";

export const TERMINAL_HISTORY_LIMIT = 60;
export const STAGING_LEASE_TTL_MS = 30 * 60_000;
export const RESTART_GRACE_MS = 10 * 60_000;

export type StoredPost = Post & { video: string };

export interface VideoLease {
	videoId: string;
	leaseId: string;
	createdAt: number;
	renewedAt: number;
	expiresAt: number;
	state: "writing" | "staged" | "committed" | "released";
	intentId?: string;
	checksum?: string;
}

export class LeaseExpiredError extends StudioError {
	readonly code = "LEASE_EXPIRED";
	constructor(readonly videoId: string) {
		super("The staged video lease expired before posting. Re-export and try again.");
	}
}

let storeClock: () => number = () => Date.now();
let bootTime = Date.now();
let lastStoreHealth: StoreHealth = { status: "ok" };

export function setStoreClockForTest(fn: (() => number) | null) {
	storeClock = fn ?? (() => Date.now());
}

export function resetStoreBootTimeForTest(ms?: number) {
	bootTime = ms ?? storeClock();
}

export const shareDir = () => path.join(studioHome(), "Share");
const videosDir = () => path.join(shareDir(), "videos");
const handoffDir = () => path.join(shareDir(), "TikTok");
const postsFile = () => path.join(shareDir(), "posts.json");
const postsBackupFile = () => path.join(shareDir(), "posts.json.bak");
const leasesFile = () => path.join(shareDir(), "video-leases.json");

function writeJsonAtomic(file: string, data: unknown) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
	fs.renameSync(tmp, file);
	fs.chmodSync(file, 0o600);
}

/** True only for confirmed terminal history entries (never active, paused, cancelling, retryable, or unconfirmed posts). */
export function isTerminalHistory(p: Post): boolean {
	if (p.cancelState === "confirmation_unknown" || p.ambiguousCommit === true) return false;
	return p.state === "done" || p.state === "cancelled";
}

/** Preserves every unresolved / active / retryable post unconditionally; applies history retention only to terminal rows. */
export function compactPosts<T extends Post>(posts: T[]): T[] {
	const out: T[] = [];
	let terminalCount = 0;
	for (const p of posts) {
		if (!isTerminalHistory(p)) {
			out.push(p);
		} else if (terminalCount < TERMINAL_HISTORY_LIMIT) {
			terminalCount++;
			out.push(p);
		}
	}
	return out;
}

function parsePostsArray(raw: string): StoredPost[] {
	const parsed: unknown = JSON.parse(raw);
	if (!Array.isArray(parsed)) throw new Error("posts.json root is not an array");
	for (const item of parsed) {
		if (!item || typeof item !== "object" || typeof (item as { id?: unknown }).id !== "string") {
			throw new Error("posts.json contains a malformed entry");
		}
	}
	return parsed as StoredPost[];
}

export function readBackupPosts(): StoredPost[] | null {
	try {
		return parsePostsArray(fs.readFileSync(postsBackupFile(), "utf8"));
	} catch {
		return null;
	}
}

/**
 * Reads posts.json while distinguishing first-run absence (ENOENT) from corruption or unreadable storage.
 * On corrupt/unreadable storage, records unhealthy status so cleanup halts and never deletes records or media.
 */
export function readPostsSafe(): { posts: StoredPost[]; health: StoreHealth } {
	const file = postsFile();
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === "ENOENT") {
			lastStoreHealth = { status: "missing" };
			return { posts: [], health: lastStoreHealth };
		}
		lastStoreHealth = { status: "unreadable", error: (error as Error)?.message || "Unable to read posts storage." };
		return { posts: [], health: lastStoreHealth };
	}
	try {
		const posts = parsePostsArray(raw);
		lastStoreHealth = { status: "ok" };
		return { posts, health: lastStoreHealth };
	} catch (error) {
		const backup = readBackupPosts();
		lastStoreHealth = {
			status: "corrupt",
			error: (error as Error)?.message || "Malformed JSON in posts.json.",
			backupAvailable: backup !== null,
			...(backup !== null ? { backupCount: backup.length } : {}),
		};
		return { posts: [], health: lastStoreHealth };
	}
}

export function getStoreHealth(): StoreHealth {
	return readPostsSafe().health;
}

/** The posts, newest first (kept between launches: a scheduled post outlives a quit). */
export const readPosts = (): StoredPost[] => readPostsSafe().posts;

export function writePosts(posts: StoredPost[]) {
	const { health } = readPostsSafe();
	if (health.status === "corrupt" || health.status === "unreadable") {
		throw new StudioError("Post queue storage is corrupted or unreadable. Recover from backup before saving.");
	}
	const compacted = compactPosts(posts);
	writeJsonAtomic(postsFile(), compacted);
	// Maintain a last-good backup snapshot for recovery after crash/corruption.
	try {
		writeJsonAtomic(postsBackupFile(), compacted);
	} catch {}
	lastStoreHealth = { status: "ok" };
}

/** Recovers a corrupt posts.json by quarantining the damaged copy and restoring the last-good backup (or resetting). */
export function recoverPostsStore(action: "restore-backup" | "reset"): StoredPost[] {
	const file = postsFile();
	if (fs.existsSync(file)) {
		const quarantine = `${file}.corrupt.${storeClock()}`;
		try {
			fs.renameSync(file, quarantine);
		} catch {}
	}
	if (action === "restore-backup") {
		const backup = readBackupPosts();
		if (!backup) throw new StudioError("No valid backup journal is available to restore.");
		const compacted = compactPosts(backup);
		writeJsonAtomic(file, compacted);
		lastStoreHealth = { status: "ok", recoveredFromBackup: true };
		return compacted;
	}
	writeJsonAtomic(file, []);
	lastStoreHealth = { status: "ok" };
	return [];
}

// ───────────────────────── video staging leases ─────────────────────────

const VIDEO_ID = /^[a-f0-9-]{36}$/;
const SERVICE_MP4 = /^([a-f0-9-]{36})\.mp4$/;

function readLeases(): Record<string, VideoLease> {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(leasesFile(), "utf8"));
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, VideoLease>;
	} catch {}
	return {};
}

function writeLeases(leases: Record<string, VideoLease>) {
	writeJsonAtomic(leasesFile(), leases);
}

export function getVideoLease(videoId: string): VideoLease | undefined {
	return readLeases()[videoId];
}

export function listVideoLeases(): VideoLease[] {
	return Object.values(readLeases());
}

/** Renews an active staging lease while rendering or preparing multi-platform exports. */
export function renewVideoLease(videoId: string, ttlMs = STAGING_LEASE_TTL_MS): VideoLease {
	if (!VIDEO_ID.test(videoId)) throw new StudioError("Unknown video.");
	const now = storeClock();
	const leases = readLeases();
	const lease = leases[videoId];
	if (!lease) throw new StudioError("The staged video lease was not found. Re-export and try again.");
	if (lease.state === "released" || (lease.state !== "committed" && lease.expiresAt <= now)) {
		throw new LeaseExpiredError(videoId);
	}
	const updated: VideoLease = { ...lease, renewedAt: now, expiresAt: now + ttlMs };
	leases[videoId] = updated;
	writeLeases(leases);
	return updated;
}

/** Releases a staging lease when an export is cancelled before handoff commits. */
export function releaseVideoLease(videoId: string) {
	if (!VIDEO_ID.test(videoId)) return;
	const leases = readLeases();
	const lease = leases[videoId];
	if (!lease || lease.state === "committed") return;
	leases[videoId] = { ...lease, state: "released", renewedAt: storeClock() };
	writeLeases(leases);
}

/** Verifies every video file exists and any associated staging lease has not expired. */
export function assertVideoLeasesValid(videoIds: string[]) {
	const now = storeClock();
	const leases = readLeases();
	for (const id of [...new Set(videoIds)]) {
		if (!VIDEO_ID.test(id)) throw new StudioError("Unknown video.");
		const lease = leases[id];
		if (lease && lease.state !== "committed") {
			if (lease.state === "released" || lease.expiresAt <= now) {
				throw new LeaseExpiredError(id);
			}
		}
		videoPath(id);
	}
}

/** Atomically transitions staging leases to committed row references after handoff rows are written. */
export function commitVideoLeases(videoIds: string[]) {
	const leases = readLeases();
	let changed = false;
	const now = storeClock();
	for (const id of [...new Set(videoIds)]) {
		const lease = leases[id];
		if (lease && lease.state !== "committed") {
			leases[id] = { ...lease, state: "committed", renewedAt: now };
			changed = true;
		}
	}
	if (changed) writeLeases(leases);
}

/** A video the sheet exported, protected by a durable staging lease before writing and until handoff commits. */
export async function saveVideo(
	body: ReadableStream<Uint8Array> | null,
	handoff = false,
	opts: { intentId?: string; ttlMs?: number } = {},
): Promise<{ id: string; leaseId: string; path: string; bytes: number; checksum: string }> {
	if (!body) throw new StudioError("No video came with the request. Post again.");
	const dir = handoff ? handoffDir() : videosDir();
	fs.mkdirSync(dir, { recursive: true });
	const id = crypto.randomUUID();
	const leaseId = crypto.randomUUID();
	const ttlMs = opts.ttlMs ?? STAGING_LEASE_TTL_MS;
	const now = storeClock();
	const file = path.join(dir, `${id}.mp4`);
	const part = `${file}.part`;
	// Create durable staging lease BEFORE opening the file.
	if (!handoff) {
		const leases = readLeases();
		leases[id] = {
			videoId: id,
			leaseId,
			createdAt: now,
			renewedAt: now,
			expiresAt: now + ttlMs,
			state: "writing",
			...(opts.intentId ? { intentId: opts.intentId } : {}),
		};
		writeLeases(leases);
	}
	const hash = crypto.createHash("sha256");
	let lastRenew = now;
	const hasher = new Transform({
		transform(chunk, _enc, cb) {
			hash.update(chunk);
			if (!handoff) {
				const t = storeClock();
				if (t - lastRenew > Math.max(5_000, ttlMs / 4)) {
					lastRenew = t;
					try {
						const leases = readLeases();
						if (leases[id]) {
							leases[id] = { ...leases[id], renewedAt: t, expiresAt: t + ttlMs };
							writeLeases(leases);
						}
					} catch {}
				}
			}
			cb(null, chunk);
		},
	});
	try {
		await pipeline(Readable.fromWeb(body as never), hasher, fs.createWriteStream(part, { mode: 0o600 }));
		const bytes = fs.statSync(part).size;
		if (!bytes) throw new StudioError("The exported video is empty. Post again.");
		const checksum = hash.digest("hex");
		fs.renameSync(part, file);
		if (!handoff) {
			const doneAt = storeClock();
			const leases = readLeases();
			leases[id] = {
				videoId: id,
				leaseId,
				createdAt: now,
				renewedAt: doneAt,
				expiresAt: doneAt + ttlMs,
				state: "staged",
				checksum,
				...(opts.intentId ? { intentId: opts.intentId } : {}),
			};
			writeLeases(leases);
		}
		return { id, leaseId, path: file, bytes, checksum };
	} catch (error) {
		fs.rmSync(part, { force: true });
		if (!handoff) {
			try {
				const leases = readLeases();
				delete leases[id];
				writeLeases(leases);
			} catch {}
		}
		throw error;
	}
}

export function videoPath(id: string): string {
	if (!VIDEO_ID.test(id)) throw new StudioError("Unknown video.");
	const file = path.join(videosDir(), `${id}.mp4`);
	if (!fs.existsSync(file)) throw new StudioError("The exported video for this post is gone. Post it again from the project.");
	return file;
}

/**
 * Prunes only recognized service-owned video files (<uuid>.mp4) that have no active/unresolved post references
 * and no active staging lease (respecting restart grace). Never deletes .part files, unrelated files, or anything
 * while queue storage is corrupt/unreadable.
 */
export function pruneVideos(posts: StoredPost[]) {
	const { health } = readPostsSafe();
	if (health.status === "corrupt" || health.status === "unreadable") return;
	const now = storeClock();
	const needed = new Set(posts.filter((p) => !isTerminalHistory(p)).map((p) => p.video));
	const leases = readLeases();
	let leasesChanged = false;
	const inRestartGrace = now < bootTime + RESTART_GRACE_MS;

	// 1. Prune service-owned videos in Share/videos
	let videoNames: string[] = [];
	try {
		videoNames = fs.readdirSync(videosDir());
	} catch {}
	for (const name of videoNames) {
		// Never touch .part files or any unrelated files not matching our service-owned <uuid>.mp4 pattern.
		const match = SERVICE_MP4.exec(name);
		if (!match) continue;
		const id = match[1];
		if (needed.has(id)) continue;
		const lease = leases[id];
		if (lease) {
			if ((lease.state === "writing" || lease.state === "staged") && lease.expiresAt > now) continue;
			if (inRestartGrace && lease.state !== "released" && lease.state !== "committed") continue;
		}
		try {
			fs.rmSync(path.join(videosDir(), name), { force: true });
			if (lease) {
				delete leases[id];
				leasesChanged = true;
			}
		} catch {}
	}
	// Clean up lease metadata for already-deleted terminal/expired files.
	for (const [id, lease] of Object.entries(leases)) {
		if (needed.has(id)) continue;
		const exists = fs.existsSync(path.join(videosDir(), `${id}.mp4`));
		if (!exists && (lease.state === "released" || lease.state === "committed" || (!inRestartGrace && lease.expiresAt <= now))) {
			delete leases[id];
			leasesChanged = true;
		}
	}
	if (leasesChanged) {
		try {
			writeLeases(leases);
		} catch {}
	}

	// 2. Prune TikTok hand-offs older than 3 days (service-owned <uuid>.mp4 only).
	let handoffNames: string[] = [];
	try {
		handoffNames = fs.readdirSync(handoffDir());
	} catch {}
	for (const name of handoffNames) {
		if (!SERVICE_MP4.test(name)) continue;
		const file = path.join(handoffDir(), name);
		try {
			if (now - fs.statSync(file).mtimeMs >= 3 * 86400_000) fs.rmSync(file, { force: true });
		} catch {}
	}
}

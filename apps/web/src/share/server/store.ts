// Share's own folder in the app's userdata (…/Gaziyav/Share): the posts and the videos waiting for them. Files are
// 0600 and written whole (tmp + rename). The site sign-ins live in the Mac app's own browser session, not here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StudioError } from "@/studio/server/errors";
import { probe } from "@/studio/server/media";
import { studioHome } from "@/studio/server/settings";
import { artifactMediaRevision } from "../late";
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
	try {
		fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
		fs.renameSync(tmp, file);
		fs.chmodSync(file, 0o600);
	} catch (error) {
		try { fs.rmSync(tmp, { force: true }); } catch {}
		throw error;
	}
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

const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SERVICE_MP4 = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.mp4$/;

export type VideoLeaseStoreHealth =
	| { status: "ok" | "missing" }
	| { status: "corrupt" | "unreadable"; error: string };

interface LeaseFileRead {
	leases: Record<string, VideoLease>;
	health: VideoLeaseStoreHealth;
	raw?: Buffer;
}

function validVideoLease(id: string, value: unknown): value is VideoLease {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const lease = value as Record<string, unknown>;
	return VIDEO_ID.test(id) && lease.videoId === id
		&& typeof lease.leaseId === "string" && lease.leaseId.length > 0
		&& ["createdAt", "renewedAt", "expiresAt"].every((key) =>
			typeof lease[key] === "number" && Number.isFinite(lease[key]) && (lease[key] as number) >= 0)
		&& ["writing", "staged", "committed", "released"].includes(String(lease.state))
		&& (lease.intentId === undefined || typeof lease.intentId === "string")
		&& (lease.checksum === undefined || typeof lease.checksum === "string");
}

function readLeaseFile(file: string): LeaseFileRead {
	let raw: Buffer;
	try {
		raw = fs.readFileSync(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { leases: {}, health: { status: "missing" } };
		return { leases: {}, health: { status: "unreadable", error: String(error) } };
	}
	let value: unknown;
	try {
		value = JSON.parse(raw.toString("utf8"));
	} catch {
		return { leases: {}, health: { status: "corrupt", error: "Invalid lease JSON" }, raw };
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { leases: {}, health: { status: "corrupt", error: "Invalid lease registry" }, raw };
	}
	const leases: Record<string, VideoLease> = {};
	let invalid = false;
	for (const [id, item] of Object.entries(value)) {
		if (validVideoLease(id, item)) leases[id] = item;
		else invalid = true;
	}
	return { leases, health: invalid ? { status: "corrupt", error: "Invalid lease record" } : { status: "ok" }, raw };
}

/** A copy keyed by its original bytes is safe to retry after ENOSPC without growing a new file each time. */
function preserveBrokenLeaseFile(file: string, raw: Buffer): void {
	const hash = crypto.createHash("sha256").update(raw).digest("hex");
	const preserved = `${file}.corrupt-${hash}.json`;
	const tmp = `${preserved}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	try {
		// Publish a complete diagnostic copy exclusively. A partial ENOSPC write is only
		// a disposable temp file, never the content-addressed quarantine needed on retry.
		fs.writeFileSync(tmp, raw, { flag: "wx", mode: 0o600 });
		try {
			fs.linkSync(tmp, preserved);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (!fs.readFileSync(preserved).equals(raw)) throw new Error("Lease quarantine does not match the damaged bytes");
		}
	} finally {
		try { fs.rmSync(tmp, { force: true }); } catch {}
	}
}

const leasesBackupFile = () => `${leasesFile()}.bak`;

/** Read health without replacing or hiding damaged data. */
export function getVideoLeaseStoreHealth(): VideoLeaseStoreHealth {
	return readLeaseFile(leasesFile()).health;
}

function writeLeases(leases: Record<string, VideoLease>) {
	writeJsonAtomic(leasesFile(), leases);
	// A failed backup must not invalidate the successful primary commit. Recovery can still
	// protect every service-owned artifact even when a backup is missing or older.
	try {
		const backup = readLeaseFile(leasesBackupFile());
		if (backup.health.status === "corrupt" && backup.raw) preserveBrokenLeaseFile(leasesBackupFile(), backup.raw);
		if (backup.health.status !== "unreadable") writeJsonAtomic(leasesBackupFile(), leases);
	} catch {}
}

/**
 * All callers complete read/repair/mutate/write synchronously in the one local backend.
 * Never insert an await into this boundary: asynchronous export streams use fresh reads on renewal/finalization.
 */
function readLeases(): Record<string, VideoLease> {
	const current = readLeaseFile(leasesFile());
	if (current.health.status === "ok") return current.leases;
	if (current.health.status === "unreadable") {
		throw new StudioError("Staged video records cannot be read. The video files were kept. Retry when storage is available.");
	}

	let names: string[];
	try {
		names = fs.readdirSync(videosDir());
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		names = [];
	}
	const artifacts = names.flatMap((name) => {
		const match = name.match(/^([a-f0-9-]{36})\.mp4(\.part)?$/);
		return match ? [{ id: match[1], writing: Boolean(match[2]) }] : [];
	});
	const backup = readLeaseFile(leasesBackupFile());
	if (current.health.status === "missing" && !artifacts.length && backup.health.status === "missing") return {};

	// Preserve unknown bytes BEFORE replacing the registry. If either this copy or the
	// replacement fails, the caller cannot proceed with destructive cleanup.
	if (current.raw) preserveBrokenLeaseFile(leasesFile(), current.raw);
	if (backup.health.status === "corrupt" && backup.raw) preserveBrokenLeaseFile(leasesBackupFile(), backup.raw);

	const now = storeClock();
	const leases: Record<string, VideoLease> = { ...backup.leases, ...current.leases };
	for (const [id, lease] of Object.entries(leases)) {
		if (lease.state === "writing" || lease.state === "staged") {
			leases[id] = { ...lease, renewedAt: now, expiresAt: Math.max(lease.expiresAt, now + STAGING_LEASE_TTL_MS) };
		}
	}
	for (const artifact of artifacts) {
		if (!leases[artifact.id]) {
			leases[artifact.id] = {
				videoId: artifact.id,
				leaseId: crypto.randomUUID(),
				createdAt: now,
				renewedAt: now,
				expiresAt: now + STAGING_LEASE_TTL_MS,
				state: artifact.writing ? "writing" : "staged",
			};
		}
	}
	// This one-time grace is persisted, not recalculated on each prune/read. Released/committed
	// records keep their terminal meaning; live post references still guard all required files.
	writeLeases(leases);
	return leases;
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

export interface VideoArtifactInfo {
	videoId: string;
	path: string;
	checksum: string;
	bytes: number;
	mediaRevision: string;
	durationSec: number | null;
}

/**
 * Reads the MP4 container duration from `moov` → `mvhd` using bounded box-header seeks (never buffers whole video).
 * Returns null if the file is not a standard MP4 or has no finite positive duration in `mvhd`.
 */
export function parseMp4DurationSec(file: string): number | null {
	let fd: number;
	try {
		fd = fs.openSync(file, "r");
	} catch {
		return null;
	}
	try {
		const fileSize = fs.fstatSync(fd).size;
		if (fileSize < 16) return null;
		const header = Buffer.alloc(16);

		const readBoxHeader = (pos: number, limit: number): { type: string; headerSize: number; boxSize: number } | null => {
			if (pos + 8 > limit) return null;
			const got = fs.readSync(fd, header, 0, Math.min(16, limit - pos), pos);
			if (got < 8) return null;
			const size32 = header.readUInt32BE(0);
			const type = header.subarray(4, 8).toString("ascii");
			let headerSize = 8;
			let boxSize: number;
			if (size32 === 1) {
				if (got < 16) return null;
				const big = header.readBigUInt64BE(8);
				if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
				boxSize = Number(big);
				headerSize = 16;
			} else if (size32 === 0) {
				boxSize = limit - pos;
			} else {
				boxSize = size32;
			}
			if (boxSize < headerSize || pos + boxSize > limit) return null;
			return { type, headerSize, boxSize };
		};

		let pos = 0;
		while (pos + 8 <= fileSize) {
			const box = readBoxHeader(pos, fileSize);
			if (!box) return null;
			if (box.type === "moov") {
				const moovEnd = pos + box.boxSize;
				let childPos = pos + box.headerSize;
				while (childPos + 8 <= moovEnd) {
					const child = readBoxHeader(childPos, moovEnd);
					if (!child) break;
					if (child.type === "mvhd") {
						const payloadStart = childPos + child.headerSize;
						const payloadLen = child.boxSize - child.headerSize;
						if (payloadLen < 20) return null;
						const mvhd = Buffer.alloc(Math.min(36, payloadLen));
						const read = fs.readSync(fd, mvhd, 0, mvhd.length, payloadStart);
						if (read < 20) return null;
						const version = mvhd[0];
						if (version === 0) {
							const timescale = mvhd.readUInt32BE(12);
							const duration = mvhd.readUInt32BE(16);
							if (timescale > 0 && duration > 0 && duration !== 0xffffffff) {
								return duration / timescale;
							}
							return null;
						}
						if (version === 1 && read >= 32) {
							const timescale = mvhd.readUInt32BE(20);
							const durationBig = mvhd.readBigUInt64BE(24);
							if (timescale > 0 && durationBig > BigInt(0) && durationBig !== BigInt("0xffffffffffffffff")) {
								const sec = Number(durationBig) / timescale;
								return Number.isFinite(sec) && sec > 0 ? sec : null;
							}
							return null;
						}
						return null;
					}
					childPos += child.boxSize;
				}
				return null;
			}
			pos += box.boxSize;
		}
		return null;
	} catch {
		return null;
	} finally {
		try { fs.closeSync(fd); } catch {}
	}
}

/** Computes the authoritative cryptographic identity (sha256 + bytes) and container duration of a saved video file on disk. */
export function videoArtifactInfo(id: string): VideoArtifactInfo {
	const file = videoPath(id);
	const hash = crypto.createHash("sha256");
	const chunk = Buffer.alloc(256 * 1024);
	let bytes = 0;
	const fd = fs.openSync(file, "r");
	try {
		for (;;) {
			const n = fs.readSync(fd, chunk, 0, chunk.length, null);
			if (n <= 0) break;
			bytes += n;
			hash.update(n === chunk.length ? chunk : chunk.subarray(0, n));
		}
	} finally {
		fs.closeSync(fd);
	}
	if (!bytes) throw new StudioError("The exported video is empty. Post again.");
	const checksum = hash.digest("hex");
	return {
		videoId: id,
		path: file,
		checksum,
		bytes,
		mediaRevision: artifactMediaRevision(checksum, bytes),
		durationSec: parseMp4DurationSec(file),
	};
}

/** Probes the actual duration of a saved video artifact (fast MP4 mvhd parse first, ffprobe fallback). */
export async function probeVideoArtifactDurationSec(file: string): Promise<number | null> {
	const fast = parseMp4DurationSec(file);
	if (fast !== null) return fast;
	try {
		const probed = await probe(file);
		return Number.isFinite(probed.duration) && probed.duration > 0 ? probed.duration : null;
	} catch {
		return null;
	}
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
	let leases: Record<string, VideoLease>;
	try {
		leases = readLeases();
	} catch {
		// Unreadable registry or failed quarantine/rebuild: do not guess which files are abandoned.
		// A later prune retries once storage is accessible/writable again.
		return;
	}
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

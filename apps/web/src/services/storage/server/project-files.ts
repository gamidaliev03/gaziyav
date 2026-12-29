// Every project also lives as a file on the Mac's disk, outside the browser storage. Projects are kept in Chromium's
// IndexedDB, and Chromium throws a whole IndexedDB away when it takes it for damaged: after the disk ran full in the
// middle of editing, the next start had no projects at all — every project, its versions and its media list
// (pro-reliable, 09.11). Each save is copied here (fsync'ed, renamed into place: a cut write never replaces a good
// copy), and a project the browser storage no longer has comes back from it (services/storage/disk-copies.ts).
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { dataDir } from "@/studio/server/files";
import { isProjectDiskCopy, projectEditTime } from "../project-copy";
import { mediaDependencies, mediaIdsIn } from "@/media/references";

export const MAX_PROJECT_CODE_UNITS = 300 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

function folder(): string {
	const dir = path.join(dataDir(), "projects");
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

function fileOf(id: string): string {
	if (!ID.test(id)) throw new Error("Invalid project id");
	return path.join(folder(), `${id}.json`);
}

function tombstoneOf(id: string): string {
	if (!ID.test(id)) throw new Error("Invalid project id");
	return path.join(folder(), `${id}.deleted`);
}

interface ServerTombstone {
	v?: number;
	deletedAt: number;
	permanent: true;
	/** Legacy v1 field retained read-only for compatibility with older `.deleted` tombstones. */
	minGeneration?: number;
}

export type WriteProjectFileResult =
	| {
			written: true;
			status: "written";
			generation?: number;
			editedAt: number;
			writeId?: string;
	  }
	| {
			written: false;
			status: "deleted";
			deletedAt: number;
	  }
	| {
			written: false;
			status: "stale";
			reason: "older-generation" | "older-edit" | "same-generation-not-newer";
			currentGeneration?: number;
			currentEditedAt: number;
			currentSessionId?: string;
	  };

function readTombstone(id: string): ServerTombstone | null {
	try {
		const raw = fs.readFileSync(tombstoneOf(id), "utf8");
		const parsed = JSON.parse(raw) as Partial<ServerTombstone> | null;
		if (parsed && typeof parsed.deletedAt === "number" && Number.isFinite(parsed.deletedAt)) {
			if (parsed.permanent === true) {
				return { v: parsed.v ?? 2, deletedAt: parsed.deletedAt, permanent: true };
			}
			// Legacy v1 tombstone format ({ deletedAt, minGeneration }) is also treated as permanent (DATA-REVIEW-02).
			if (
				typeof parsed.minGeneration === "number" &&
				Number.isSafeInteger(parsed.minGeneration) &&
				parsed.minGeneration >= 1
			) {
				return {
					v: 1,
					deletedAt: parsed.deletedAt,
					permanent: true,
					minGeneration: parsed.minGeneration,
				};
			}
		}
		// Any present unreadable/corrupted `.deleted` marker fails closed as permanent deletion.
		return { deletedAt: fs.statSync(tombstoneOf(id)).mtimeMs, permanent: true };
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		// Fail closed if tombstone exists but cannot be read.
		try {
			if (fs.existsSync(tombstoneOf(id))) {
				return { deletedAt: Date.now(), permanent: true };
			}
		} catch {}
		return null;
	}
}

function writeTombstone(id: string, tombstone: ServerTombstone): void {
	const file = tombstoneOf(id);
	const tmp = `${file}.${randomUUID()}.tmp`;
	let fd: number | null = null;
	try {
		fd = fs.openSync(tmp, "wx", 0o600);
		fs.writeSync(fd, JSON.stringify(tombstone));
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmp, file);
		syncDir(path.dirname(file));
	} catch (error) {
		if (fd !== null) {
			try { fs.closeSync(fd); } catch {}
		}
		try { fs.rmSync(tmp, { force: true }); } catch {}
		throw error;
	}
}

export function writeProjectFile(id: string, raw: string): WriteProjectFileResult {
	if (raw.length > MAX_PROJECT_CODE_UNITS) throw new Error("The project copy is too large");
	const file = fileOf(id);
	const copy: unknown = JSON.parse(raw);
	if (!isProjectDiskCopy(copy, id)) throw new Error("Invalid project copy");
	const incomingGeneration = copy.generation;
	const incomingEditedAt = projectEditTime(copy.project);

	// DATA-REVIEW-02: An ordinary save must NEVER clear a permanent-deletion tombstone,
	// regardless of generation (N+1, N+100, legacy/undefined) or edit timestamp.
	const tombstone = readTombstone(id);
	if (tombstone) {
		return { written: false, status: "deleted", deletedAt: tombstone.deletedAt };
	}

	const last = newestProjectCopy(file, id);
	// A thumbnail or another background write can carry a later save time for an older document.
	if (last && last.editedAt > incomingEditedAt) {
		return {
			written: false,
			status: "stale",
			reason: "older-edit",
			...(last.generation !== undefined ? { currentGeneration: last.generation } : {}),
			currentEditedAt: last.editedAt,
			...(last.sessionId !== undefined ? { currentSessionId: last.sessionId } : {}),
		};
	}
	// Generation fence: reject writes at or below the persisted generation explicitly (DATA-REVIEW-01).
	// A restarted renderer with a genuinely newer edit rebases cleanly on the explicit stale response.
	if (last && incomingGeneration !== undefined && last.generation !== undefined) {
		if (incomingGeneration < last.generation) {
			return {
				written: false,
				status: "stale",
				reason: "older-generation",
				currentGeneration: last.generation,
				currentEditedAt: last.editedAt,
				...(last.sessionId !== undefined ? { currentSessionId: last.sessionId } : {}),
			};
		}
		if (incomingGeneration === last.generation) {
			return {
				written: false,
				status: "stale",
				reason: "same-generation-not-newer",
				currentGeneration: last.generation,
				currentEditedAt: last.editedAt,
				...(last.sessionId !== undefined ? { currentSessionId: last.sessionId } : {}),
			};
		}
	}

	const tmp = `${file}.${randomUUID()}.tmp`;
	const previous = `${tmp}.prev.tmp`;
	let fd: number | null = null;
	try {
		fd = fs.openSync(tmp, "wx", 0o600);
		fs.writeSync(fd, raw);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		// Keep the current name readable during rotation. The hard link also avoids
		// copying a large project a second time while space is low.
		let preparedPrevious = false;
		if (last?.file === file) {
			try {
				try {
					fs.linkSync(file, previous);
				} catch {
					fs.copyFileSync(file, previous, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
					const copyFd = fs.openSync(previous, "r");
					try { fs.fsyncSync(copyFd); } finally { fs.closeSync(copyFd); }
				}
				preparedPrevious = true;
			} catch {
				try { fs.rmSync(previous, { force: true }); } catch {}
				// A complete, flushed new snapshot can still replace the current one.
			}
		}
		fs.renameSync(tmp, file);
		if (preparedPrevious) {
			try {
				fs.renameSync(previous, `${file}.prev`);
			} catch {
				try { fs.rmSync(previous, { force: true }); } catch {}
			}
		}
		syncDir(path.dirname(file));
		keepVersion(id, file, raw.length);
		// Verify the persisted file on disk before acknowledging the receipt.
		const verified = readWholeCopy(file, id);
		if (!verified || verified.editedAt !== incomingEditedAt || verified.generation !== incomingGeneration || verified.writeId !== copy.writeId) {
			throw new Error("Project backup readback verification failed");
		}
		return {
			written: true,
			status: "written",
			...(verified.generation !== undefined ? { generation: verified.generation } : {}),
			editedAt: verified.editedAt,
			...(verified.writeId !== undefined ? { writeId: verified.writeId } : {}),
		};
	} catch (error) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {}
		}
		// a full disk leaves no half file behind; the copy before stays
		for (const leftover of [tmp, previous]) {
			try { fs.rmSync(leftover, { force: true }); } catch {}
		}
		throw error;
	}
}

/** The projects with a copy here, and when it was written. Leftovers of cut writes (older than an hour) go. */
export function listProjectFiles(): Array<{ id: string; savedAt: number }> {
	const dir = folder();
	const copies = new Map<string, number>();
	const deleted = new Set<string>();
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		try {
			if (name.endsWith(".tmp")) {
				if (Date.now() - fs.statSync(full).mtimeMs > 3600_000) fs.rmSync(full, { force: true });
				continue;
			}
			const tombstoneMatch = /^(.+)\.deleted$/.exec(name);
			if (tombstoneMatch?.[1] && ID.test(tombstoneMatch[1])) {
				deleted.add(tombstoneMatch[1]);
				continue;
			}
			const match = /^(.+)\.json(?:\.prev)?$/.exec(name);
			const id = match?.[1];
			if (id && ID.test(id)) copies.set(id, Math.max(copies.get(id) ?? 0, fs.statSync(full).mtimeMs));
		} catch {}
	}
	for (const id of deleted) copies.delete(id);
	return Array.from(copies, ([id, savedAt]) => ({ id, savedAt }));
}

type SavedCopy = { file: string; raw: string; editedAt: number; generation?: number; sessionId?: string; writeId?: string };

function readWholeCopy(file: string, id: string): SavedCopy | null {
	try {
		const info = fs.statSync(file);
		if (!info.isFile() || info.size > 3 * MAX_PROJECT_CODE_UNITS) return null;
		const raw = fs.readFileSync(file, "utf8");
		if (raw.length > MAX_PROJECT_CODE_UNITS) return null;
		const copy: unknown = JSON.parse(raw);
		return isProjectDiskCopy(copy, id)
			? {
					file,
					raw,
					editedAt: projectEditTime(copy.project),
					...(copy.generation !== undefined ? { generation: copy.generation } : {}),
					...(copy.sessionId !== undefined ? { sessionId: copy.sessionId } : {}),
					...(copy.writeId !== undefined ? { writeId: copy.writeId } : {}),
				}
			: null;
	} catch {
		return null;
	}
}

function newestProjectCopy(file: string, id: string): SavedCopy | null {
	const current = readWholeCopy(file, id);
	const previous = readWholeCopy(`${file}.prev`, id);
	if (previous && (!current || previous.editedAt > current.editedAt)) return previous;
	if (current) return current;
	for (const candidate of versionsOf(id)) {
		const copy = readWholeCopy(candidate, id);
		if (copy) return copy;
	}
	return null;
}

/** Read the freshest valid edit, even when a stale write once replaced it as the current file. */
export function readProjectFile(id: string): string | null {
	if (readTombstone(id)) return null;
	return newestProjectCopy(fileOf(id), id)?.raw ?? null;
}

export function isProjectFileDeleted(id: string): boolean {
	return readTombstone(id) !== null;
}

export function removeProjectFile(id: string): void {
	const file = fileOf(id);
	// DATA-REVIEW-02: Persist durable permanent deletion intent BEFORE removing files.
	// If writing the tombstone fails, existing copies stay intact and the failure propagates.
	writeTombstone(id, { v: 2, deletedAt: Date.now(), permanent: true });
	fs.rmSync(file, { force: true });
	fs.rmSync(`${file}.prev`, { force: true });
	fs.rmSync(path.join(folder(), "versions", id), { recursive: true, force: true });
	fs.rmSync(path.join(dataDir(), "recovery", `${id}.json`), { force: true });
	syncDir(folder());
}

// ── versions outside the copy they protect (IDEAL reliable §4; FCP's backups, Resolve's project backups) ──
// While a project changes, its copy is kept every VERSION_GAP_MS in projects/versions/<id>/, the newest MAX_VERSIONS
// (fewer for a big project), apart from IndexedDB, whose own versions go with it when Chromium throws it away.
const VERSION_GAP_MS = 10 * 60_000;
const MAX_VERSIONS = 24;
const BIG_VERSION_BYTES = 5 * 1024 * 1024;

function versionDir(id: string): string {
	if (!ID.test(id)) throw new Error("Invalid project id");
	return path.join(folder(), "versions", id);
}
/** Newest first. */
function versionsOf(id: string): string[] {
	const dir = versionDir(id);
	try {
		return fs
			.readdirSync(dir)
			.filter((n) => n.endsWith(".json"))
			.sort()
			.reverse()
			.map((n) => path.join(dir, n));
	} catch {
		return [];
	}
}
/** One kept version's text (its name from listProjectVersions), or null. */
export function readProjectVersion(id: string, file: string): string | null {
	if (!ID.test(id) || !/^[0-9TZ-]+\.json$/.test(file)) return null;
	if (readTombstone(id)) return null;
	const full = path.join(versionDir(id), file);
	return readWholeCopy(full, id)?.raw ?? null;
}
export function listProjectVersions(id: string): Array<{ file: string; savedAt: number; bytes: number }> {
	if (readTombstone(id)) return [];
	return versionsOf(id).map((f) => {
		const st = fs.statSync(f);
		return { file: path.basename(f), savedAt: st.mtimeMs, bytes: st.size };
	});
}
/** Strict compact retention roots for media reclamation, not the forgiving
 * versions UI: current, .prev and every kept disk version can reopen an
 * edit. An unreadable/oversized/incomplete history is NOT an empty list. */
export function projectMediaRetentionIds(id: string): string[] {
	const current = fileOf(id);
	if (readTombstone(id)) return [];
	let versions: string[];
	try {
		const dir = versionDir(id);
		versions = fs.readdirSync(dir).filter(name => name.endsWith(".json")).map(name => path.join(dir, name));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		versions = [];
	}
	const roots = new Set<string>();
	let remaining = 128 * 1024 * 1024; // bounded read; defer reclaim on very large histories
	for (const [file, optional] of [[current, true], [`${current}.prev`, true], ...versions.map(file => [file, false] as const)] as const) {
		let size: number;
		try { size = fs.statSync(file).size; }
		catch (error) {
			if (optional && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		if (size > remaining) throw new Error("Disk version history exceeds media-retention read budget");
		remaining -= size;
		// Once a file is known to exist, any read error is uncertainty.
		const copy: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		if (!isProjectDiskCopy(copy, id)) throw new Error("Could not verify a disk project version");
		const byId = new Map(copy.media.map(asset => [asset.id, asset]));
		const legacyOriginals = new Map<string, string[]>();
		for (const asset of copy.media) if (asset.editingOriginalOf) {
			const old = legacyOriginals.get(asset.editingOriginalOf) ?? [];
			old.push(asset.id);
			legacyOriginals.set(asset.editingOriginalOf, old);
		}
		const retained = mediaIdsIn([copy.project.scenes, copy.project.boards]);
		for (const mediaId of retained) {
			const metadata = byId.get(mediaId);
			if (!metadata) throw new Error("A disk version has incomplete media metadata");
			for (const dependency of mediaDependencies(metadata)) retained.add(dependency);
			if (metadata.editingOriginalId) retained.add(metadata.editingOriginalId);
			else if (metadata.editingOriginalId === undefined) {
				for (const original of legacyOriginals.get(mediaId) ?? []) retained.add(original);
			}
		}
		for (const mediaId of retained) roots.add(mediaId);
	}
	return [...roots];
}

function keepVersion(id: string, file: string, bytes: number) {
	try {
		const list = versionsOf(id);
		const newest = list[0];
		if (newest && Date.now() - fs.statSync(newest).mtimeMs < VERSION_GAP_MS) return;
		const dir = versionDir(id);
		fs.mkdirSync(dir, { recursive: true });
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		// a clone where the disk can (APFS: no space used until the copy and the project differ), else a copy
		fs.copyFileSync(file, path.join(dir, `${stamp}.json`), fs.constants.COPYFILE_FICLONE);
		const keep = bytes > BIG_VERSION_BYTES ? 6 : MAX_VERSIONS;
		for (const old of versionsOf(id).slice(keep)) fs.rmSync(old, { force: true });
	} catch {}
}
function syncDir(dir: string) {
	let fd: number | null = null;
	try {
		fd = fs.openSync(dir, "r");
		fs.fsyncSync(fd);
	} catch {
	} finally {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {}
		}
	}
}

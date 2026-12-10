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
	deletedAt: number;
	minGeneration: number;
}

function readTombstone(id: string): ServerTombstone | null {
	try {
		const raw = fs.readFileSync(tombstoneOf(id), "utf8");
		const parsed = JSON.parse(raw) as Partial<ServerTombstone> | null;
		if (
			parsed &&
			typeof parsed.deletedAt === "number" &&
			Number.isFinite(parsed.deletedAt) &&
			typeof parsed.minGeneration === "number" &&
			Number.isSafeInteger(parsed.minGeneration) &&
			parsed.minGeneration >= 1
		) {
			return { deletedAt: parsed.deletedAt, minGeneration: parsed.minGeneration };
		}
		return null;
	} catch {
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

export function writeProjectFile(id: string, raw: string): void {
	if (raw.length > MAX_PROJECT_CODE_UNITS) throw new Error("The project copy is too large");
	const file = fileOf(id);
	const copy: unknown = JSON.parse(raw);
	if (!isProjectDiskCopy(copy, id)) throw new Error("Invalid project copy");
	const incomingGeneration = copy.generation;
	// A delayed POST from before a permanent deletion cannot resurrect the deleted project.
	const tombstone = readTombstone(id);
	if (tombstone) {
		const gen = incomingGeneration ?? 0;
		if (gen < tombstone.minGeneration) return;
	}
	const last = newestProjectCopy(file, id);
	// Generation fence: a late write from an earlier generation cannot overwrite a newer generation.
	if (last && incomingGeneration !== undefined && last.generation !== undefined) {
		if (incomingGeneration < last.generation) return;
		if (incomingGeneration === last.generation && last.editedAt >= projectEditTime(copy.project)) return;
	}
	// A thumbnail or another background write can carry a later save time for an older document.
	if (last && last.editedAt > projectEditTime(copy.project)) return;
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
					const copy = fs.openSync(previous, "r");
					try { fs.fsyncSync(copy); } finally { fs.closeSync(copy); }
				}
				preparedPrevious = true;
			} catch {
				try { fs.rmSync(previous, { force: true }); } catch {}
				// A complete, flushed new snapshot can still replace the current one.
			}
		}
		fs.renameSync(tmp, file);
		if (tombstone) {
			try { fs.rmSync(tombstoneOf(id), { force: true }); } catch {}
		}
		if (preparedPrevious) {
			try {
				fs.renameSync(previous, `${file}.prev`);
			} catch {
				try { fs.rmSync(previous, { force: true }); } catch {}
			}
		}
		syncDir(path.dirname(file));
		keepVersion(id, file, raw.length);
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

type SavedCopy = { file: string; raw: string; editedAt: number; generation?: number };

function readWholeCopy(file: string, id: string): SavedCopy | null {
	try {
		const info = fs.statSync(file);
		if (!info.isFile() || info.size > 3 * MAX_PROJECT_CODE_UNITS) return null;
		const raw = fs.readFileSync(file, "utf8");
		if (raw.length > MAX_PROJECT_CODE_UNITS) return null;
		const copy: unknown = JSON.parse(raw);
		return isProjectDiskCopy(copy, id)
			? { file, raw, editedAt: projectEditTime(copy.project), ...(copy.generation !== undefined ? { generation: copy.generation } : {}) }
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

export function removeProjectFile(id: string): void {
	const file = fileOf(id);
	const last = newestProjectCopy(file, id);
	const existing = readTombstone(id);
	const minGeneration = Math.max((last?.generation ?? 0) + 1, (existing?.minGeneration ?? 0) + 1);
	fs.rmSync(file, { force: true });
	fs.rmSync(`${file}.prev`, { force: true });
	fs.rmSync(path.join(folder(), "versions", id), { recursive: true, force: true });
	writeTombstone(id, { deletedAt: Date.now(), minGeneration });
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
	const full = path.join(versionDir(id), file);
	return readWholeCopy(full, id)?.raw ?? null;
}
export function listProjectVersions(id: string): Array<{ file: string; savedAt: number; bytes: number }> {
	return versionsOf(id).map((f) => {
		const st = fs.statSync(f);
		return { file: path.basename(f), savedAt: st.mtimeMs, bytes: st.size };
	});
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

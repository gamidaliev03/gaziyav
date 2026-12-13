// Durable copy of the editor's recovery journal (unsaved edits after a failed
// save). The page also keeps one in localStorage, but Chromium writes
// localStorage to disk lazily, so a force-quit/crash of the whole app could
// lose it. Here every write is fsync'ed and renamed into place.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isProjectFileDeleted } from "@/services/storage/server/project-files";
import { StudioError } from "./errors";
import { dataDir } from "./files";

const MAX_BYTES = 200 * 1024 * 1024;

function journalPath(projectId: string): string {
	if (!/^[A-Za-z0-9_-]{1,100}$/.test(projectId)) throw new StudioError("Invalid project id");
	const dir = path.join(dataDir(), "recovery");
	fs.mkdirSync(dir, { recursive: true });
	return path.join(dir, `${projectId}.json`);
}

function snapshotTime(raw: string | null): number {
	if (!raw) return 0;
	try {
		const time = (JSON.parse(raw) as { savedAt?: unknown } | null)?.savedAt;
		return typeof time === "number" && Number.isSafeInteger(time) && time > 0 ? time : 0;
	} catch {
		return 0;
	}
}

export function writeJournal(projectId: string, raw: string): boolean {
	if (raw.length > MAX_BYTES) throw new StudioError("The recovery copy is too large");
	const file = journalPath(projectId);
	const at = snapshotTime(raw);
	if (!at) throw new StudioError("Invalid project recovery snapshot");
	// DATA-REVIEW-02: A permanently deleted project never creates a recovery candidate.
	if (isProjectFileDeleted(projectId)) return false;
	if (snapshotTime(readIfPresent(file)) > at) return true;
	const tmp = `${file}.${process.pid}-${crypto.randomUUID()}.tmp`;
	try {
		const fd = fs.openSync(tmp, "w");
		try {
			fs.writeSync(fd, raw);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(tmp, file);
	} finally {
		fs.rmSync(tmp, { force: true });
	}
	return true;
}

export function readJournal(projectId: string): string | null {
	const file = journalPath(projectId);
	if (isProjectFileDeleted(projectId)) return null;
	return readIfPresent(file);
}

function readIfPresent(file: string): string | null {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

export function removeJournal(projectId: string, through: number) {
	const file = journalPath(projectId);
	if (snapshotTime(readIfPresent(file)) <= through) fs.rmSync(file, { force: true });
}

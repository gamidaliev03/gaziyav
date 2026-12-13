// Exports that passed verification (verify.ts) in this run of the server: the only files the window may
// play back through /api/export/proven. Each proof entry is bound to an artifact ID and the verified file's
// opened identity (canonical realPath, device/inode, size, timestamps, and content SHA-256 digest) so replacing
// the bytes or retargeting a symlink immediately invalidates prior proof before any byte is served.
import crypto from "node:crypto";
import fs from "node:fs";
import type { FileHandle } from "node:fs/promises";

export interface ProvenFileIdentity {
	realPath: string;
	dev: number;
	ino: number;
	size: number;
	mtimeMs: number;
	ctimeMs: number;
	sha256: string;
}

export interface ProvenEntry {
	id: string;
	file: string;
	verifiedAt: number;
	identity: ProvenFileIdentity;
}

const proven = new Map<string, ProvenEntry>();
const KEEP = 64;
const HASH_CHUNK_BYTES = 256 * 1024;

async function hashHandle(handle: FileHandle): Promise<string> {
	const hash = crypto.createHash("sha256");
	const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
	let position = 0;
	for (;;) {
		const { bytesRead } = await handle.read(buf, 0, buf.length, position);
		if (bytesRead <= 0) break;
		hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
		position += bytesRead;
	}
	return hash.digest("hex");
}

function hashFileSync(file: string): ProvenFileIdentity {
	const realPath = fs.realpathSync(file);
	const fd = fs.openSync(file, "r");
	try {
		const stat = fs.fstatSync(fd);
		if (!stat.isFile()) throw new Error("not a regular file");
		const hash = crypto.createHash("sha256");
		const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
		let position = 0;
		for (;;) {
			const bytesRead = fs.readSync(fd, buf, 0, buf.length, position);
			if (bytesRead <= 0) break;
			hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
			position += bytesRead;
		}
		return {
			realPath,
			dev: stat.dev,
			ino: stat.ino,
			size: stat.size,
			mtimeMs: stat.mtimeMs,
			ctimeMs: stat.ctimeMs,
			sha256: hash.digest("hex"),
		};
	} finally {
		fs.closeSync(fd);
	}
}

export async function captureProvenIdentity(file: string): Promise<ProvenFileIdentity> {
	const handle = await fs.promises.open(file, "r");
	try {
		const [realPath, stat] = await Promise.all([fs.promises.realpath(file), handle.stat()]);
		if (!stat.isFile()) throw new Error("not a regular file");
		const sha256 = await hashHandle(handle);
		return {
			realPath,
			dev: stat.dev,
			ino: stat.ino,
			size: stat.size,
			mtimeMs: stat.mtimeMs,
			ctimeMs: stat.ctimeMs,
			sha256,
		};
	} finally {
		await handle.close().catch(() => {});
	}
}

function sameStatIdentity(entry: ProvenFileIdentity, realPath: string, stat: fs.Stats): boolean {
	return (
		stat.isFile() &&
		realPath === entry.realPath &&
		stat.dev === entry.dev &&
		stat.ino === entry.ino &&
		stat.size === entry.size &&
		stat.mtimeMs === entry.mtimeMs &&
		stat.ctimeMs === entry.ctimeMs
	);
}

export function noteProven(file: string, identity?: ProvenFileIdentity, artifactId?: string): ProvenEntry {
	const resolved = identity ?? hashFileSync(file);
	const entry: ProvenEntry = {
		id: artifactId || crypto.randomUUID(),
		file,
		verifiedAt: Date.now(),
		identity: resolved,
	};
	proven.delete(file);
	proven.set(file, entry);
	while (proven.size > KEEP) proven.delete(proven.keys().next().value as string);
	return entry;
}

export function invalidateProven(file: string): void {
	proven.delete(file);
}

export function getProvenEntry(file: string): ProvenEntry | undefined {
	return proven.get(file);
}

/**
 * Reopens a previously verified file, verifies that its canonical target, file metadata, and content digest
 * still match the recorded proof, and returns that same open FileHandle for streaming (preventing TOCTOU).
 * Any mismatch immediately invalidates the stale proof and closes the handle.
 */
export async function openProvenFile(
	file: string,
	expectedArtifactId?: string | null,
): Promise<{ handle: FileHandle; stat: fs.Stats; entry: ProvenEntry } | null> {
	const entry = proven.get(file);
	if (!entry) return null;
	if (expectedArtifactId && entry.id !== expectedArtifactId) return null;

	let handle: FileHandle | null = null;
	try {
		handle = await fs.promises.open(file, "r");
		const [realPath, stat] = await Promise.all([fs.promises.realpath(file), handle.stat()]);
		if (!sameStatIdentity(entry.identity, realPath, stat)) {
			proven.delete(file);
			await handle.close().catch(() => {});
			return null;
		}
		const digest = await hashHandle(handle);
		// Re-check canonical path after reading to catch concurrent symlink swap.
		const realPathAfter = await fs.promises.realpath(file);
		if (digest !== entry.identity.sha256 || realPathAfter !== entry.identity.realPath) {
			proven.delete(file);
			await handle.close().catch(() => {});
			return null;
		}
		return { handle, stat, entry };
	} catch {
		proven.delete(file);
		if (handle) await handle.close().catch(() => {});
		return null;
	}
}

export function isProven(file: string): boolean {
	const entry = proven.get(file);
	if (!entry) return false;
	try {
		const realPath = fs.realpathSync(file);
		const stat = fs.statSync(file);
		if (!sameStatIdentity(entry.identity, realPath, stat)) {
			proven.delete(file);
			return false;
		}
		return true;
	} catch {
		proven.delete(file);
		return false;
	}
}

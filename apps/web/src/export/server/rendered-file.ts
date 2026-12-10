// A long render is a file of the app's on disk (GaziyavShell: studio:export-file-*), read from there and never through
// the page's memory. Only those files can be named: `<tmpdir>/Gaziyav-export-<pid>-<rand>/…`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

const EXPORT_DIR_RE = /^Gaziyav-export-\d+-[A-Za-z0-9_-]+$/;

export function isRenderedFile(file: string): boolean {
	if (typeof file !== "string" || !file || !path.isAbsolute(file)) return false;
	try {
		const realpath = fs.realpathSync.native ?? fs.realpathSync;
		const lstat = fs.lstatSync(file);
		if (lstat.isSymbolicLink() || !lstat.isFile()) return false;
		const tmpReal = realpath(os.tmpdir());
		const fileReal = realpath(file);
		const tmpPrefix = tmpReal.endsWith(path.sep) ? tmpReal : `${tmpReal}${path.sep}`;
		if (!fileReal.startsWith(tmpPrefix)) return false;
		const parentDir = path.dirname(fileReal);
		if (path.dirname(parentDir) !== tmpReal) return false;
		if (!EXPORT_DIR_RE.test(path.basename(parentDir))) return false;
		return true;
	} catch {
		return false;
	}
}

export function renderedStream(file: string): ReadableStream<Uint8Array> {
	if (!isRenderedFile(file)) throw new Error("Invalid rendered file.");
	return Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream<Uint8Array>;
}

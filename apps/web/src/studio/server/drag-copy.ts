// A Media item dragged out of Gaziyav to Finder / the Desktop / a chat: the editor keeps its media inside the page's
// own storage (no path a Mac app could take), so the page sends the file here once and the copy, named as the user
// sees it in Media, is what the Mac app drags (main.js `studio:start-drag` takes files under …/ai-results/). The copies
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StudioError } from "./errors";
import { studioHome } from "./settings";

/** The extensions the importer takes (media/convert.ts): the copy is the user's bytes, its name says what they are. */
const MEDIA_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mts|m2ts|3gp|mpg|mpeg|vob|hevc|heic|heif|tif|tiff|dng|jpe?g|png|gif|webp|avif|bmp|svg|mp3|m4a|wav|aac|ogg|oga|opus|flac|wma|amr|aiff|aif)$/i;

/** The extension a MIME type really is (the copy is not converted: the name must not lie about it). */
const EXT_BY_MIME: ReadonlyArray<[RegExp, string]> = [
	[/^image\/png/, ".png"],
	[/^image\/jpeg/, ".jpg"],
	[/^image\/gif/, ".gif"],
	[/^image\/webp/, ".webp"],
	[/^image\/avif/, ".avif"],
	[/^image\/svg/, ".svg"],
	[/^image\/heic/, ".heic"],
	[/^image\/heif/, ".heif"],
	[/^image\/tiff/, ".tif"],
	[/^audio\/mpeg/, ".mp3"],
	[/^audio\/mp4/, ".m4a"],
	[/^audio\/(x-)?wav/, ".wav"],
	[/^audio\/ogg/, ".ogg"],
	[/^audio\/opus/, ".opus"],
	[/^audio\/flac/, ".flac"],
	[/^audio\/aac/, ".aac"],
	[/^audio\/amr/, ".amr"],
	[/^video\/mp4/, ".mp4"],
	[/^video\/quicktime/, ".mov"],
	[/^video\/webm/, ".webm"],
	[/^video\/x-matroska/, ".mkv"],
	[/^video\/x-msvideo/, ".avi"],
];
const DAY = 24 * 60 * 60 * 1000;

const dragDir = () => path.join(studioHome(), "ai-results", "drag");

/** A file name Finder will show as the user's (no folders, no control characters, never "." / ".." / dot-only), with a media extension. */
export function safeDragName(name: string, mime: string): string {
	let base = path.basename(String(name || "media")).replace(/[\u0000-\u001f/:\\]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120);
	if (!base || /^\.+$/.test(base)) base = "media";
	if (MEDIA_EXT.test(base)) return base;
	// The extension is not one of ours: the MIME type says what the bytes are (a FLAC stays a FLAC — the copy is not
	// converted, so a name of another kind would lie). Without a type to go by the name stays as it is.
	const ext = EXT_BY_MIME.find(([pattern]) => pattern.test(mime))?.[1];
	if (!ext) return base;
	const stem = base.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/^\.+/, "");
	return `${stem || "media"}${ext}`;
}

function sweep(now = Date.now()) {
	let entries: fs.Dirent[] = [];
	try {
		entries = fs.readdirSync(dragDir(), { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const dir = path.join(dragDir(), entry.name);
		try {
			if (now - fs.statSync(dir).mtimeMs > DAY) fs.rmSync(dir, { recursive: true, force: true });
		} catch {}
	}
}

/** Writes the streamed file as `<key>/<name>` (kept when the same size is there already) and answers its path. */
export async function writeDragCopy({
	body,
	key,
	name,
	size,
	mime,
	signal,
}: {
	body: ReadableStream | null;
	key: string;
	name: string;
	size: number;
	mime: string;
	signal?: AbortSignal;
}): Promise<{ path: string }> {
	if (!/^[A-Za-z0-9_-]{1,80}$/.test(key)) throw new StudioError("Bad item");
	sweep();
	const dir = path.resolve(dragDir(), key);
	const file = path.resolve(dir, safeDragName(name, mime));
	const dirPrefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
	if (!file.startsWith(dirPrefix)) throw new StudioError("Bad file name");
	try {
		if (fs.statSync(file).size === size) {
			// the same copy: drain the upload and keep it
			await body?.cancel().catch(() => {});
			return { path: file };
		}
	} catch {}
	if (!body) throw new StudioError("Empty file");
	fs.mkdirSync(dir, { recursive: true });
	const part = `${file}.${process.pid}-${crypto.randomUUID()}.part`;
	let renamed = false;
	try {
		await pipeline(Readable.fromWeb(body as never), fs.createWriteStream(part), { signal });
		fs.renameSync(part, file);
		renamed = true;
	} finally {
		if (!renamed) fs.rmSync(part, { force: true });
	}
	return { path: file };
}

// The user's own file used where it is (src/media/originals.ts): the analysis reads it there — no upload, no copy.
// Only the very file the window imported is taken (the same size and date), and only a media file. It is never noted
// among the uploads (store.ts pruneSources removes those folders) and never written to.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IS_WINDOWS } from "@/platform/os";
import { APP_FOLDER } from "@/platform/paths";

const MEDIA =
	/\.(mp4|m4v|mov|qt|webm|mkv|avi|mxf|mts|m2ts|m2t|ts|dv|vob|3gp|3g2|mpg|mpeg|wmv|flv|ogv|mp3|wav|m4a|aac|flac|ogg|oga|opus|aif|aiff|caf|wma|amr|png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?|dng)$/i;
const VOLFS_PATH = /^\/\.vol\/\d+\/\d+$/;

const realpathNative = fs.realpathSync.native ?? fs.realpathSync;
const normPath = (p: string) => (process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p);

function resolveAncestor(p: string): string {
	const abs = path.resolve(p);
	try {
		return realpathNative(abs);
	} catch {
		const parent = path.dirname(abs);
		if (parent === abs) return abs;
		return path.join(resolveAncestor(parent), path.basename(abs));
	}
}

function insideRoot(target: string, root: string): boolean {
	const r = normPath(resolveAncestor(root));
	const t = normPath(target);
	const prefix = r.endsWith(path.sep) ? r : `${r}${path.sep}`;
	return t === r || t.startsWith(prefix);
}

function defaultAppSupportDir(): string {
	if (IS_WINDOWS) return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), APP_FOLDER);
	return path.join(os.homedir(), "Library", "Application Support", APP_FOLDER);
}

function forbiddenRoots(): string[] {
	const home = os.homedir();
	const defaultSup = defaultAppSupportDir();
	return [
		defaultSup,
		path.join(defaultSup, "Studio"),
		process.env.STUDIO_DATA_DIR,
		process.env.STUDIO_SUPPORT_DIR,
		process.env.LIPSYNC_HOME,
		path.join(home, ".ssh"),
		path.join(home, ".aws"),
		path.join(home, ".gnupg"),
	].filter((r): r is string => typeof r === "string" && r.length > 0);
}

/** The path of the user's original named by `source` ({ path, size, lastModified }), or null when it isn't that file. */
export function originalFor(source: unknown): string | null {
	if (!source || typeof source !== "object") return null;
	const {
		path: at,
		size,
		lastModified,
	} = source as { path?: unknown; size?: unknown; lastModified?: unknown };
	if (typeof at !== "string" || !path.isAbsolute(at)) return null;
	if (at.startsWith("/.vol/") && !VOLFS_PATH.test(at)) return null;
	if (
		typeof size !== "number" ||
		!Number.isFinite(size) ||
		size < 0 ||
		typeof lastModified !== "number" ||
		!Number.isFinite(lastModified)
	) {
		return null;
	}
	let real: string;
	try {
		real = realpathNative(at);
	} catch {
		return null;
	}
	if (!MEDIA.test(real)) return null;
	if (forbiddenRoots().some((root) => insideRoot(real, root))) return null;
	try {
		const st = fs.statSync(real);
		if (
			!st.isFile() ||
			st.size !== size ||
			Math.abs(st.mtimeMs - lastModified) > 2000
		) {
			return null;
		}
		if (!at.startsWith("/.vol/") && !fs.lstatSync(at).isSymbolicLink()) return at;
	} catch {
		return null;
	}
	return real;
}

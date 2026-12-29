// An import from an ordinary place on this Mac (the internal disk, a fixed external drive) is not copied into the
// project any more: the project keeps where the file is, its size and date, and its file number (a rename or a move on
// the same disk keeps it). Copied are only files that will go away: on removable media (an SD card, a camera, a USB
// stick), on a disk image, on a network share, or in a temporary folder (the Mac's temp folders, the Trash, caches).
//
// The window can't open a file by its path. At each open of a project the editor asks for its originals and gets them
// as real, disk-backed File objects — the same kind a file picker gives (nothing is read or copied until a clip plays):
// they are put into a hidden file input of the page through the DevTools protocol (`DOM.setFileInputFiles`).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const MEDIA_EXT =
	/\.(mp4|m4v|mov|qt|webm|mkv|avi|mxf|mts|m2ts|m2t|ts|dv|vob|3gp|3g2|mpg|mpeg|wmv|flv|ogv|mp3|wav|m4a|aac|flac|ogg|oga|opus|aif|aiff|caf|wma|amr|png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?|dng)$/i;

const real = (p) => {
	const abs = path.resolve(p);
	try {
		return fs.realpathSync.native(abs);
	} catch {
		const parent = path.dirname(abs);
		if (parent === abs) return abs;
		return path.join(real(parent), path.basename(abs));
	}
};
const normPath = (p) => (process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p);
const inside = (p, root) => {
	const r = normPath(real(root));
	const t = normPath(p);
	return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
// the app's own folders (its profile: results, uploads, caches) count as temporary: what it keeps there may be cleared
let ownRoots = [];
const allOwnRoots = () => [...ownRoots, process.env.STUDIO_DATA_DIR, process.env.STUDIO_SUPPORT_DIR].filter((r) => typeof r === "string" && r.length > 0);
const sensitiveRoots = () => {
	const home = os.homedir();
	return [path.join(home, ".ssh"), path.join(home, ".aws"), path.join(home, ".gnupg")];
};
const tempRoots = () => [os.tmpdir(), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders", path.join(os.homedir(), ".Trash"), path.join(os.homedir(), "Library", "Caches"), ...allOwnRoots()];

/** Resolves `filePath` via realpath and ensures it is a legitimate media file outside app data, temp, and sensitive dirs. */
function allowedOriginalPath(filePath) {
	if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return null;
	let resolved;
	try {
		resolved = fs.realpathSync.native(filePath);
		if (!fs.statSync(resolved).isFile()) return null;
	} catch {
		return null;
	}
	if (!MEDIA_EXT.test(resolved)) return null;
	if (allOwnRoots().some((r) => inside(resolved, r))) return null;
	if (sensitiveRoots().some((r) => inside(resolved, r))) return null;
	const testPlace = process.env.STUDIO_TEST === "1" ? process.env.STUDIO_TEST_PLACE_ROOT : "";
	if (!(testPlace && inside(resolved, testPlace))) {
		if (tempRoots().some((r) => inside(resolved, r))) return null;
	}
	return resolved;
}

/** «fixed» or «removable», by the volume's mount point (asked once per volume — until the disk there changes). */
const volumes = new Map();
/** The device a mount point is on: a disk swapped for another one under the same name is another device. */
function deviceOf(mount) {
	try {
		return fs.statSync(mount).dev;
	} catch {
		return 0;
	}
}
function volumeKind(mount) {
	if (process.platform !== "darwin" || mount === "/") return Promise.resolve("fixed");
	const dev = deviceOf(mount);
	const known = volumes.get(mount);
	// the same name, another disk (a fixed disk replaced by an SD card): the answer of the old one is of no use
	if (known && known.dev === dev) return known.asked;
	const asked = new Promise((resolve) => {
		execFile("/usr/sbin/diskutil", ["info", "-plist", mount], { timeout: 5000 }, (error, out) => {
			// a network share, or a volume diskutil can't describe: it may go away — copied
			if (error || !out) return resolve("removable");
			const yes = (key) => new RegExp(`<key>${key}</key>\\s*<true/>`).test(out);
			const text = (key) => (new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(out) || [])[1] || "";
			const removable = yes("RemovableMedia") || yes("Removable") || /disk image|secure digital/i.test(`${text("BusProtocol")} ${text("DeviceTreePath")}`) || text("VirtualOrPhysical") === "Virtual";
			resolve(removable ? "removable" : "fixed");
		});
	});
	volumes.set(mount, { dev, asked });
	return asked;
}

/** Where a file the user imported lives: «place» (used where it is), «temporary» or «removable» (copied). */
async function placeOf(file) {
	if (typeof file !== "string" || !path.isAbsolute(file)) return "temporary";
	const p = real(file);
	// tests keep all their media under /private/tmp: this folder of theirs counts as an ordinary place
	const testPlace = process.env.STUDIO_TEST === "1" ? process.env.STUDIO_TEST_PLACE_ROOT : "";
	if (testPlace && inside(p, testPlace)) return "place";
	if (tempRoots().some((r) => inside(p, r))) return "temporary";
	const m = /^\/Volumes\/[^/]+/.exec(p);
	return (await volumeKind(m ? m[0] : "/")) === "fixed" ? "place" : "removable";
}

/** The file's number on its disk (kept through renames and moves on that disk), for finding it again. */
function identity(file) {
	try {
		const st = fs.statSync(file);
		return st.isFile() ? { dev: st.dev, ino: st.ino, size: st.size, lastModified: Math.floor(st.mtimeMs) } : null;
	} catch {
		return null;
	}
}

const sameFile = (st, want) => st.isFile() && st.size === want.size && Math.abs(st.mtimeMs - want.lastModified) <= 2000;

/**
 * Finds an original again: at its path (the same size and date), else by its file number on the same disk (renamed or
 * moved), else nothing. With a recorded file number, a different file at the same path is not implicitly relinked.
 * `changed` without a path asks for explicit Relink; edits to the same file and legacy links retain their behavior.
 */
function locate(want) {
	if (!want || typeof want.path !== "string" || !path.isAbsolute(want.path)) return { status: "missing" };
	const knownIdentity = Number.isSafeInteger(want.dev) && want.dev > 0 &&
		Number.isSafeInteger(want.ino) && want.ino > 0;
	const sameIdentity = st => !knownIdentity || (st.dev === want.dev && st.ino === want.ino);
	let atPath = null;
	let safeAtPath = null;
	try {
		atPath = fs.statSync(want.path);
		safeAtPath = allowedOriginalPath(want.path);
		if (safeAtPath && sameFile(atPath, want) && sameIdentity(atPath)) return { status: "ok", path: safeAtPath };
	} catch {}
	if (process.platform === "darwin" && knownIdentity) {
		const byNumber = `/.vol/${want.dev}/${want.ino}`;
		try {
			const st = fs.statSync(byNumber);
			if (sameFile(st, want) && sameIdentity(st)) {
				const now = allowedOriginalPath(byNumber);
				if (now && !now.startsWith("/.vol/")) return { status: "moved", path: now };
			}
		} catch {}
	}
	if (atPath?.isFile() && safeAtPath) {
		// A replacement under the old name may have identical size/date.
		// Never offer its bytes as the known original if the file number
		// differs and the actual moved original could not be found.
		if (!sameIdentity(atPath)) return { status: "changed" };
		return { status: "changed", path: safeAtPath, size: atPath.size, lastModified: Math.floor(atPath.mtimeMs) };
	}
	return { status: "missing" };
}

const inputQueues = new Map(); // webContents.id → Promise tail

/** Puts `paths` into the page's file input `selector` as disk-backed files (DevTools protocol, serialized per webContents). */
async function setInputFiles(wc, selector, paths) {
	const safePaths = [];
	for (const p of paths) {
		const ok = allowedOriginalPath(p);
		if (!ok) throw new Error("Disallowed original path");
		safePaths.push(ok);
	}
	const id = wc.id;
	const prev = inputQueues.get(id) ?? Promise.resolve();
	let tail;
	const run = prev
		.catch(() => {})
		.then(async () => {
			const dbg = wc.debugger;
			const mine = !dbg.isAttached();
			if (mine) dbg.attach("1.3");
			try {
				const found = await dbg.sendCommand("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})`, returnByValue: false });
				const objectId = found?.result?.objectId;
				if (!objectId) throw new Error("the page has no such file input");
				await dbg.sendCommand("DOM.setFileInputFiles", { files: safePaths, objectId });
				await dbg.sendCommand("Runtime.releaseObject", { objectId }).catch(() => {});
			} finally {
				if (mine) {
					try {
						dbg.detach();
					} catch {}
				}
			}
		});
	tail = run
		.catch(() => {})
		.finally(() => {
			if (inputQueues.get(id) === tail) inputQueues.delete(id);
		});
	inputQueues.set(id, tail);
	return run;
}

function register({ log, own = [], fromApp } = {}) {
	const { ipcMain } = require("electron");
	ownRoots = own.filter(Boolean);
	// Only the editor's own page asks for the user's media: a window of another origin (Share, a sign-in page) must not
	// learn where a file is and must not put files into its own inputs.
	const allowed = (event) => (typeof fromApp === "function" ? !!fromApp(event) : false);
	// what an import should do with each file: use it where it is, or copy it (and the file's number for later)
	ipcMain.handle("studio:originals-place", async (event, files) => {
		if (!allowed(event)) return [];
		const list = Array.isArray(files) ? files.slice(0, 2000) : [];
		return Promise.all(list.map(async (file) => ({ place: await placeOf(file), ...(identity(file) ?? {}) })));
	});
	// a project opens: its originals as disk-backed files, in the order asked (only the ones found are put in)
	ipcMain.handle("studio:originals-attach", async (event, { selector, files } = {}) => {
		if (!allowed(event)) return [];
		const list = Array.isArray(files) ? files.slice(0, 5000) : [];
		const found = list.map(locate);
		const paths = found.filter((f) => f.path).map((f) => f.path);
		if (paths.length) {
			try {
				await setInputFiles(event.sender, String(selector ?? ""), paths);
			} catch (error) {
				log?.(`[originals] could not hand ${paths.length} file(s) to the window: ${error?.message ?? error}`);
				return list.map(() => ({ status: "unavailable" }));
			}
		}
		return found;
	});
}

function setOwnRoots(roots) {
	ownRoots = Array.isArray(roots) ? roots.filter(Boolean) : [];
}

module.exports = { register, placeOf, locate, identity, setInputFiles, allowedOriginalPath, setOwnRoots };

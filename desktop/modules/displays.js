// A second (external) display: what it is, which mode it gets, and the windows that put the editor's surfaces on it.
//
// Detection: Electron's `screen` (bounds, scale, refresh, rotation, built-in) plus Resources/bin/displayinfo
// (native/displayinfo.swift: EDR headroom, P3, the colour space's name, maker / model / serial, physical size), read
// again on every connect / disconnect / change. A display is known by its maker + model + serial (a port change or a
// reboot keeps it); per display the mode the person chose last and its viewing settings are kept in
// <userData>/Displays/prefs.json.
//
// Modes (the page draws them, src/displays/**): «Монтаж» (editing: the player and the inspector there, the timeline
// and Media here), «Таймлайн» (timeline: the whole timeline there, the player here with Media and the inspector folded
// to the left edge), «Монитор» (monitor: the project's clean picture, full screen), «Цвет» (color: the picture in its
// viewing standard + the scopes, the grading controls here), «Звук» (sound: the mixer there), «ИИ» (ai: the AI tool
// windows open there), «Канвас» (canvas: the node canvas lives there), «Обычный» (normal: nothing). The first time a
// display is seen the mode is picked from what it is (smartMode); the person changes it in one place (the editor's
// header menu, View → Second Display, ⌘K) and that choice is remembered for that display.
//
// Windows: the page opens each second-display window itself (window.open, name `gz-display:<key>`), so the window
// shares the editor's page — its state, its compositor, its React tree — and this module only places it (on the right
// display, full screen for «Монитор») and closes it when its display goes. Nothing is ever left off-screen: when a
// display goes, every window of the app that lay on it comes back to the main display, and the main window's place on
// it is kept to put it back there when the display comes again.
//
// Tests (STUDIO_TEST=1 only): `gz:displays-test` injects a synthetic list of displays (connect, rotate, disconnect)
// and reads the windows back (test/displays.mjs). The decisions are written to <userData>/Displays/state.json for the
// Claude connector's status (src/displays/connector-lines.ts).
"use strict";
const { app, BrowserWindow, ipcMain, dialog, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const MODES = ["editing", "timeline", "monitor", "color", "sound", "ai", "canvas", "normal"];
/** Modes whose surfaces can be in one place only (the program picture can be on several displays at once). */
const EXCLUSIVE = new Set(["editing", "timeline", "color", "sound", "ai", "canvas"]);
const STANDARDS = ["auto", "srgb", "rec709", "p3d65", "pq1000", "hlg"];
const GUIDES = ["off", "broadcast", "social"];
const DEFAULT_SETTINGS = { standard: "auto", lut: null, guides: "off", falseColor: false, zebra: 0, timecode: false, scopes: false };
const PREFIX = "gz-display:";
const MAX_LUT_BYTES = 40_000_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const isSafeKey = (key) => typeof key === "string" && key.length > 0 && key.length <= 256 && !FORBIDDEN_KEYS.has(key);

let opts = null; // { getMain, test, log, language, rebuildMenu, origin }
let prefs = { displays: Object.create(null) };
let injected = null; // test: a synthetic list of displays
let nativeById = new Map();
let state = null;
let timer = null;
let seenKeys = null; // keys present at the last refresh (connect / disconnect)
const children = new Map(); // key → BrowserWindow
const wanted = new Map(); // key → the rectangle asked for
const reports = Object.create(null); // key → what the page placed there (src/displays/bridge.tsx)
const paused = new Set(); // keys whose window the person closed: «not now», until the display comes again or a mode is chosen
let mainAt = null; // { key, bounds } — where the main window lies now
/** Where the main window lay when a display went (macOS moves it away before the refresh runs). */
let mainBeforeRemoval = null;

const log = (...a) => {
	try {
		opts?.log?.("[displays]", ...a);
	} catch {}
};
const dir = () => path.join(app.getPath("userData"), "Displays");
const prefsFile = () => path.join(dir(), "prefs.json");
const stateFile = () => path.join(dir(), "state.json");

function loadPrefs() {
	try {
		const raw = JSON.parse(fs.readFileSync(prefsFile(), "utf8"));
		if (raw && typeof raw.displays === "object" && raw.displays !== null) {
			const clean = Object.create(null);
			for (const [key, val] of Object.entries(raw.displays)) {
				if (isSafeKey(key) && val && typeof val === "object") clean[key] = val;
			}
			prefs = { displays: clean };
		}
	} catch {}
}
function savePrefs() {
	try {
		fs.mkdirSync(dir(), { recursive: true });
		fs.writeFileSync(prefsFile(), JSON.stringify(prefs, null, 1));
	} catch {}
}

// ───────────────────────── what each display is ─────────────────────────

function readNative() {
	return new Promise((resolve) => {
		if (process.platform !== "darwin") return resolve([]);
		const bin = path.join(process.resourcesPath, "bin", "displayinfo");
		if (!fs.existsSync(bin)) return resolve([]);
		execFile(bin, [], { timeout: 4000 }, (error, out) => {
			if (error) log(`displayinfo: ${error.message}`);
			try {
				resolve(JSON.parse(String(out || "[]")));
			} catch {
				resolve([]);
			}
		});
	});
}

const TV = /\b(tv|hdmi|bravia|oled\s?tv|qled|vizio|hisense|tcl|philips tv|panasonic|sharp|projector|epson|optoma)\b/i;
const REFERENCE = /(pro display xdr|flanders|eizo cg|\bcg\d{3}|bvm|pvm-|atomos|smallhd|proart pa32ucg|ultrastudio|decklink)/i;
const TABLET = /(sidecar|ipad)/i;
const round1 = (x) => Math.round(x * 10) / 10;

/** One display's facts from Electron's display and the native helper's line for it (or a test's synthetic one). */
function factsOf(d, n = {}) {
	const bounds = { ...d.bounds };
	const scale = Number(d.scaleFactor) || Number(n.scale) || 1;
	const pixels = n.modePixels?.[0] ? n.modePixels : [Math.round(bounds.width * scale), Math.round(bounds.height * scale)];
	const name = String(n.name || d.label || "Display");
	const mm = Array.isArray(n.mm) ? n.mm : null;
	const inches = mm && mm[0] > 0 ? round1(Math.hypot(mm[0], mm[1]) / 25.4) : null;
	const builtin = n.builtin ?? !!d.internal;
	const serial = Number(n.serial) || 0;
	const key = n.vendor ? `${n.vendor}-${n.model}-${serial || name.toLowerCase().replace(/\s+/g, "-")}` : `${name}|${pixels[0]}x${pixels[1]}`.toLowerCase();
	const potential = Number(n.edrPotential) || 1;
	const space = String(d.colorSpace || "");
	const gamut = n.p3 === true || /P3/.test(space) ? "p3" : /2020/.test(space) ? "rec2020" : "srgb";
	const kind = builtin ? "builtin" : TABLET.test(name) ? "tablet" : TV.test(name) || (inches && inches >= 40) ? "tv" : REFERENCE.test(name) || potential >= 8 ? "reference" : "monitor";
	const rotation = Number(d.rotation ?? n.rotation ?? 0) || 0;
	return {
		id: Number(d.id),
		key,
		name,
		builtin,
		kind,
		bounds,
		workArea: { ...(d.workArea ?? bounds) },
		scale,
		hz: round1(Number(d.displayFrequency) || Number(n.hz) || 60),
		rotation,
		portrait: bounds.height > bounds.width,
		pixels,
		inches,
		depth: Number(d.depthPerComponent) || (Number(d.colorDepth) >= 30 ? 10 : 8),
		gamut,
		colorSpace: String(n.colorSpace || ""),
		hdr: { potential: round1(potential), now: round1(Number(n.edr) || 1), reference: round1(Number(n.edrReference) || 0) },
		mirrored: Number(n.mirrorOf) > 0,
	};
}

/** A test's synthetic display → Electron's shape + the native helper's (one object carries both). */
function fromTest(t) {
	const bounds = t.bounds ?? { x: 0, y: 0, width: 1920, height: 1080 };
	const workArea = t.workArea ?? (t.builtin ? { x: bounds.x, y: bounds.y + 33, width: bounds.width, height: bounds.height - 33 - 86 } : { x: bounds.x, y: bounds.y + 25, width: bounds.width, height: bounds.height - 25 });
	return factsOf(
		{ id: t.id, bounds, workArea, scaleFactor: t.scale ?? 1, displayFrequency: t.hz ?? 60, rotation: t.rotation ?? 0, internal: !!t.builtin, label: t.name, colorSpace: t.colorSpace ?? "", depthPerComponent: t.depth ?? 8 },
		{ name: t.name, builtin: !!t.builtin, vendor: t.vendor ?? 0, model: t.model ?? 0, serial: t.serial ?? 0, mm: t.mm ?? null, edrPotential: t.edrPotential ?? 1, edr: t.edr ?? 1, edrReference: t.edrReference ?? 0, p3: !!t.p3, colorSpace: t.colorSpaceName ?? "", mirrorOf: t.mirrorOf ?? 0, modePixels: t.pixels ?? null },
	);
}

/**
 * Two displays of the same make that answer without a serial number (many TV sets) would get one key: their windows and
 * their settings would fight for the same place. The duplicates get the display's own id in their key — a display that
 * answers with a serial keeps its key, so its settings and its window survive a restart.
 */
function uniqueKeys(list) {
	const count = new Map();
	for (const d of list) count.set(d.key, (count.get(d.key) ?? 0) + 1);
	for (const d of list) if ((count.get(d.key) ?? 0) > 1) d.key = `${d.key}#${d.id}`;
	return list;
}

function currentList() {
	if (injected) return uniqueKeys(injected.map(fromTest));
	return uniqueKeys(screen.getAllDisplays().map((d) => factsOf(d, nativeById.get(Number(d.id)))));
}

const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
function overlap(a, b) {
	const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
	const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
	return w > 0 && h > 0 ? w * h : 0;
}
/** The display a rectangle lies on most (its centre's when it lies on none). */
function displayFor(rect, list) {
	let best = null;
	let most = 0;
	for (const d of list) {
		const o = overlap(rect, d.bounds);
		if (o > most) {
			most = o;
			best = d;
		}
	}
	if (best) return best;
	const cx = rect.x + rect.width / 2;
	const cy = rect.y + rect.height / 2;
	return list.slice().sort((a, b) => dist(a.bounds, cx, cy) - dist(b.bounds, cx, cy))[0] ?? null;
}
const dist = (r, x, y) => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.width)), Math.max(r.y - y, 0, y - (r.y + r.height)));

/** Larger: the diagonal in inches when both are known (a 27″ beside a 14″ laptop), else the picture's pixels. */
function larger(a, b) {
	if (a.inches && b.inches && Math.abs(a.inches - b.inches) >= 1.5) return a.inches > b.inches;
	return a.pixels[0] * a.pixels[1] > b.pixels[0] * b.pixels[1] * 1.15;
}
const sizeOf = (d) => d.inches ?? Math.sqrt(d.pixels[0] * d.pixels[1]) / 100;

/**
 * The mode a display gets the first time it is seen (the person's own choice for it wins from then on). Most people
 * plug a laptop into one bigger monitor and want a bigger timeline with the player large: «Монтаж». A screen turned
 * upright is a viewer for vertical video; a TV, a reference HDR screen or a screen smaller than the main one is a
 * clean program monitor; a mirrored one shows the same picture already.
 */
function smartMode(d, main) {
	if (d.mirrored) return { mode: "normal", reason: "mirrored" };
	if (d.portrait) return { mode: "monitor", reason: "portrait" };
	if (d.kind === "tv") return { mode: "monitor", reason: "tv" };
	if (d.kind === "reference") return { mode: "monitor", reason: "reference" };
	if (d.kind === "tablet") return { mode: "monitor", reason: "smaller" };
	if (main && larger(d, main)) return { mode: "editing", reason: "larger" };
	return { mode: "monitor", reason: "smaller" };
}

/**
 * The viewing standard «Авто» means for an SDR project: the Mac's own colour management (sRGB, as the main screen
 * shows it and as phones show the finished video) on a Mac display; BT.1886 (Rec.709, gamma 2.4) on a TV or a
 * reference monitor, which expect a video signal. The page raises it to HDR (PQ / HLG) for an HDR project on a display
 * with headroom (src/displays/colour.ts resolveStandard).
 */
function autoStandard(d) {
	return d.kind === "tv" || (d.kind === "reference" && d.hdr.potential < 8) ? "rec709" : "srgb";
}

function resolveSafeLutPath(rawPath) {
	if (typeof rawPath !== "string" || !rawPath || !path.isAbsolute(rawPath)) return null;
	const realpath = fs.realpathSync.native || fs.realpathSync;
	let real;
	try {
		real = realpath(rawPath);
	} catch {
		return null;
	}
	if (!real.toLowerCase().endsWith(".cube")) return null;
	let userDataReal = null;
	try {
		userDataReal = realpath(app.getPath("userData"));
	} catch {
		try {
			userDataReal = path.resolve(app.getPath("userData"));
		} catch {}
	}
	if (userDataReal) {
		const norm = (p) => (process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p);
		const udCmp = norm(userDataReal);
		const realCmp = norm(real);
		const prefix = udCmp.endsWith(path.sep) ? udCmp : udCmp + path.sep;
		if (realCmp === udCmp || realCmp.startsWith(prefix)) return null;
	}
	try {
		const st = fs.statSync(real);
		if (!st.isFile() || st.size > MAX_LUT_BYTES) return null;
	} catch {
		return null;
	}
	return real;
}

function cleanSettings(s, { allowLutPath = false } = {}) {
	const out = { ...DEFAULT_SETTINGS };
	if (!s || typeof s !== "object") return out;
	if (STANDARDS.includes(s.standard)) out.standard = s.standard;
	if (allowLutPath && s.lut && typeof s.lut === "object" && typeof s.lut.path === "string" && s.lut.path) {
		out.lut = { path: s.lut.path, name: String(s.lut.name ?? path.basename(s.lut.path)) };
	}
	if (GUIDES.includes(s.guides)) out.guides = s.guides;
	out.falseColor = s.falseColor === true;
	out.zebra = [0, 90, 95, 100].includes(Number(s.zebra)) ? Number(s.zebra) : 0;
	out.timecode = s.timecode === true;
	out.scopes = s.scopes === true;
	return out;
}

// ───────────────────────── the decisions ─────────────────────────

/**
 * Tests with injected displays: macOS keeps a real window on the real screens, so the main window's place on a
 * synthetic display is kept here instead (and the test's window, which the owner may be watching, never jumps).
 */
let virtualMain = null;
function mainWindowRect() {
	if (injected && virtualMain) return { ...virtualMain };
	const w = opts?.getMain?.();
	if (!w || w.isDestroyed()) return null;
	return w.getBounds();
}
function boundsOf(w) {
	return injected && virtualMain && w === opts?.getMain?.() ? { ...virtualMain } : w.getBounds();
}
function setBoundsOf(w, b) {
	if (injected && w === opts?.getMain?.()) {
		virtualMain = { ...b };
		return;
	}
	w.setBounds(b);
}

function compute(reason) {
	const list = currentList();
	const rect = mainWindowRect();
	const primary = list.find((d) => d.builtin) ?? list.find((d) => d.bounds.x === 0 && d.bounds.y === 0) ?? list[0] ?? null;
	const main = (rect && displayFor(rect, list)) ?? primary;
	const displays = list.map((d) => ({ ...d, main: !!main && d.id === main.id, larger: !!main && d.id !== main.id && larger(d, main) }));
	const others = displays.filter((d) => !d.main).sort((a, b) => sizeOf(b) - sizeOf(a));
	const taken = new Set();
	const placements = others.map((d) => {
		const saved = isSafeKey(d.key) && Object.hasOwn(prefs.displays, d.key) ? prefs.displays[d.key] : {};
		const smart = smartMode(d, main);
		const chosen = MODES.includes(saved.mode);
		let mode = chosen ? saved.mode : smart.mode;
		let why = chosen ? "chosen" : smart.reason;
		if (d.mirrored) {
			mode = "normal";
			why = "mirrored";
		} else if (EXCLUSIVE.has(mode) && taken.has(mode)) {
			mode = "normal";
			why = "taken";
		}
		if (EXCLUSIVE.has(mode)) taken.add(mode);
		const open = mode !== "normal" && !paused.has(d.key);
		return {
			id: d.id,
			key: d.key,
			name: d.name,
			mode,
			chosen,
			suggested: smart.mode,
			reason: why,
			settings: cleanSettings(saved.settings, { allowLutPath: true }),
			autoStandard: autoStandard(d),
			window: open ? "open" : "none",
			paused: paused.has(d.key),
			fullscreen: mode === "monitor",
			bounds: mode === "monitor" ? d.bounds : d.workArea,
		};
	});
	const keys = new Set(displays.map((d) => d.key));
	const added = seenKeys ? [...keys].filter((k) => !seenKeys.has(k)) : [];
	const removed = seenKeys ? [...seenKeys].filter((k) => !keys.has(k)) : [];
	seenKeys = keys;
	return { at: Date.now(), reason, displays, main: main?.id ?? null, placements, added, removed, test: !!opts?.test };
}

const second = () => state?.placements[0] ?? null;

/** Plain lines for the Claude connector's status (and the log): what each display is and what it shows. */
function lines(s) {
	if (!s) return [];
	const out = [];
	for (const d of s.displays) {
		const hdr = d.hdr.potential > 1.01 ? `HDR ×${d.hdr.potential} (now ×${d.hdr.now}${d.hdr.reference ? `, reference ×${d.hdr.reference}` : ""})` : "SDR";
		const facts = `${d.name}${d.inches ? ` ${d.inches}″` : ""} ${d.pixels[0]}×${d.pixels[1]} @${d.scale}x ${d.hz} Hz, ${d.gamut.toUpperCase()} ${d.depth}-bit, ${hdr}${d.portrait ? ", portrait" : ""}${d.rotation ? ` (rotated ${d.rotation}°)` : ""}, ${d.kind}`;
		if (d.main) {
			out.push(`Display (main, the editor): ${facts}.`);
			continue;
		}
		const p = s.placements.find((x) => x.key === d.key);
		if (!p) continue;
		const r = reports[p.key];
		const placed = r?.surfaces?.length ? ` Placed there: ${r.surfaces.join(", ")}.` : p.window === "open" ? " Window opening." : "";
		const colour = r?.standard ? ` Colour: ${r.standard}${r.auto ? " (auto)" : ""} on a ${r.canvas?.format ?? "?"} ${r.canvas?.colorSpace ?? ""} canvas${r.canvas?.toneMapping === "extended" ? " with extended range (EDR)" : ""}${r.lut ? `, calibration LUT ${r.lut}` : ""}${r.overlays?.length ? `, overlays ${r.overlays.join(" / ")}` : ""}.` : "";
		const why = p.chosen ? "chosen by the user" : `picked by itself: ${p.reason}`;
		out.push(`Display (second): ${facts} → mode «${p.mode}» (${why}${p.chosen && p.suggested !== p.mode ? `; would suggest ${p.suggested}` : ""})${p.paused ? ", its window closed by the user for now" : ""}.${placed}${colour}`);
	}
	if (s.displays.length < 2) out.push("No second display connected.");
	return out;
}

let writeTimer = null;
function writeState() {
	clearTimeout(writeTimer);
	writeTimer = setTimeout(() => {
		try {
			fs.mkdirSync(dir(), { recursive: true });
			fs.writeFileSync(stateFile(), JSON.stringify({ at: Date.now(), lines: lines(state), state, reports }, null, 1));
		} catch {}
	}, 120);
}

function push() {
	const w = opts?.getMain?.();
	if (w && !w.isDestroyed()) w.webContents.send("gz:displays", state);
	writeState();
	try {
		opts?.rebuildMenu?.();
	} catch {}
}

// ───────────────────────── windows ─────────────────────────

function rescueWindows() {
	const list = state?.displays ?? [];
	const main = list.find((d) => d.main) ?? list[0];
	if (!main) return;
	for (const w of BrowserWindow.getAllWindows()) {
		if (w.isDestroyed() || [...children.values()].includes(w)) continue;
		const b = boundsOf(w);
		const on = list.some((d) => overlap(b, d.workArea) >= Math.min(area(b), 100 * 100) * 0.25);
		if (on) continue;
		const wa = main.workArea;
		const width = Math.min(b.width, wa.width);
		const height = Math.min(b.height, wa.height);
		const next = { x: Math.round(wa.x + (wa.width - width) / 2), y: Math.round(wa.y + (wa.height - height) / 2), width, height };
		try {
			setBoundsOf(w, next);
			log(`window ${w.id} brought back onto ${main.name}`);
		} catch {}
	}
}

function place(key) {
	const child = children.get(key);
	const p = state?.placements.find((x) => x.key === key);
	if (!child || child.isDestroyed() || !p) return;
	const rect = { ...p.bounds };
	wanted.set(key, { ...rect, fullscreen: p.fullscreen });
	try {
		if (!opts.test && child.isSimpleFullScreen() && !p.fullscreen) child.setSimpleFullScreen(false);
		child.setBounds(rect);
		child.setTitle(`Gaziyav — ${modeLabel(p.mode)}`);
		// a test never shows them: their displays are synthetic, and a full-screen picture would cover the owner's screen
		if (opts.test) return;
		if (!child.isVisible()) child.showInactive();
		if (p.fullscreen && !child.isSimpleFullScreen()) child.setSimpleFullScreen(true);
	} catch (error) {
		log(`place ${key}: ${error?.message ?? error}`);
	}
}

/** The page closes a window it no longer needs; one it did not close by then (its display went) is closed here. */
function closeLeftovers() {
	const open = new Set((state?.placements ?? []).filter((p) => p.window === "open").map((p) => p.key));
	for (const [key, child] of children) {
		if (open.has(key)) continue;
		setTimeout(() => {
			if (!child.isDestroyed() && !(state?.placements ?? []).some((p) => p.key === key && p.window === "open")) {
				log(`closing the window of ${key} (its display or mode went)`);
				child.close();
			}
		}, 700);
	}
}

async function refresh(reason) {
	if (!injected) {
		const native = await readNative();
		nativeById = new Map(native.map((n) => [Number(n.id), n]));
	}
	const before = state;
	state = compute(reason);
	// the displays that went are known before the window is put back somewhere: the state is computed again below
	const goneKeys = [...state.removed];
	// a display that comes again: its «not now» is over
	for (const key of state.added) paused.delete(key);
	// the main window goes back where it was on a display that is here (it came again — or it was already there when
	// the app started): the first refresh knows of no «added» display, and the window must still find its place
	for (const d of state.displays) {
		const back = isSafeKey(d.key) && Object.hasOwn(prefs.displays, d.key) ? prefs.displays[d.key]?.mainBounds : undefined;
		const w = opts.getMain?.();
		if (!back || !w || w.isDestroyed()) continue;
		try {
			setBoundsOf(w, back);
			log(`main window back on ${d.key}`);
		} catch {}
		delete prefs.displays[d.key].mainBounds;
		savePrefs();
		state = compute(reason);
	}
	const at = mainBeforeRemoval ?? mainAt;
	mainBeforeRemoval = null;
	for (const key of goneKeys) {
		if (at?.key !== key || !isSafeKey(key)) continue;
		prefs.displays[key] = { ...(Object.hasOwn(prefs.displays, key) ? prefs.displays[key] : {}), mainBounds: at.bounds };
		savePrefs();
		// The editor lay on the display that went (the MacBook's lid closed: the external one is the only screen now):
		// it takes the same share of the remaining main display — the whole editor laid out for that screen's size —
		// and goes back to its place when the display comes again.
		const gone = before?.displays.find((d) => d.key === key);
		const main = state.displays.find((d) => d.main) ?? state.displays[0];
		const w = opts.getMain?.();
		if (gone && main && w && !w.isDestroyed()) {
			const from = gone.workArea;
			const to = main.workArea;
			const b = at.bounds;
			const fx = (b.x - from.x) / from.width;
			const fy = (b.y - from.y) / from.height;
			const fw = Math.min(1, b.width / from.width);
			const fh = Math.min(1, b.height / from.height);
			const next = {
				x: Math.round(to.x + Math.max(0, Math.min(1 - fw, fx)) * to.width),
				y: Math.round(to.y + Math.max(0, Math.min(1 - fh, fy)) * to.height),
				width: Math.round(fw * to.width),
				height: Math.round(fh * to.height),
			};
			try {
				const maximised = !injected && w.isMaximized();
				setBoundsOf(w, next);
				if (maximised) w.maximize();
				log(`main window laid out for ${main.name}: ${JSON.stringify(next)}`);
			} catch {}
			state = compute(reason);
		}
	}
	if (state.removed.length) rescueWindows();
	trackMain();
	for (const key of children.keys()) place(key);
	closeLeftovers();
	if (!before || JSON.stringify(lines(before)) !== JSON.stringify(lines(state))) log(lines(state).join(" | "));
	push();
	return state;
}

function schedule(reason) {
	clearTimeout(timer);
	timer = setTimeout(() => void refresh(reason).catch((e) => log(`refresh: ${e?.message ?? e}`)), 250);
}

function trackMain() {
	const rect = mainWindowRect();
	if (!rect || !state) return;
	const d = displayFor(rect, state.displays);
	if (d) mainAt = { key: d.key, bounds: rect };
}

const MODE_LABELS = {
	en: { editing: "Editing", timeline: "Timeline", monitor: "Monitor", color: "Color", sound: "Sound", ai: "AI", canvas: "Node canvas", normal: "Normal" },
	ru: { editing: "Монтаж", timeline: "Таймлайн", monitor: "Монитор", color: "Цвет", sound: "Звук", ai: "ИИ", canvas: "Канвас", normal: "Обычный" },
};
const WORDS_RU = { "Second Display": "Второй экран", "Display Settings…": "Настройки экрана…", "No Second Display": "Второй экран не подключён" };
const lang = () => (opts?.language?.() === "en" ? "en" : "ru");
const modeLabel = (mode) => MODE_LABELS[lang()][mode] ?? mode;
const word = (w) => (lang() === "en" ? w : (WORDS_RU[w] ?? w));

/** View → Second Display: the modes of the (largest) second display, and its settings in the editor's header menu. */
function menuItem() {
	const p = second();
	return {
		id: "displays",
		label: word("Second Display"),
		submenu: [
			...(p
				? MODES.map((mode) => ({ id: `display-mode-${mode}`, label: modeLabel(mode), type: "radio", checked: p.mode === mode && !p.paused, click: () => void setMode(p.key, mode) }))
				: [{ label: word("No Second Display"), enabled: false }]),
			{ type: "separator" },
			{ id: "display-settings", label: word("Display Settings…"), enabled: !!p, click: () => opts?.getMain?.()?.webContents.send("gz:displays-menu", { key: p?.key ?? null }) },
		],
	};
}

async function setMode(key, mode) {
	if (!isSafeKey(key) || !MODES.includes(mode)) return state;
	prefs.displays[key] = { ...(Object.hasOwn(prefs.displays, key) ? prefs.displays[key] : {}), mode };
	paused.delete(key);
	savePrefs();
	return refresh("mode");
}

// ───────────────────────── wiring ─────────────────────────

/** main.js's window-open handler asks here first: a second-display window of the editor's page is allowed and placed. */
function openHandler(details) {
	const name = String(details?.frameName ?? "");
	if (!name.startsWith(PREFIX) || (details.url && details.url !== "about:blank")) return null;
	const key = name.slice(PREFIX.length);
	const p = state?.placements.find((x) => x.key === key && x.window === "open");
	if (!p) return { action: "deny" };
	return {
		action: "allow",
		overrideBrowserWindowOptions: {
			...p.bounds,
			show: false,
			title: `Gaziyav — ${modeLabel(p.mode)}`,
			backgroundColor: "#000000",
			titleBarStyle: "hiddenInset",
			trafficLightPosition: { x: 14, y: 11 },
			minWidth: 320,
			minHeight: 240,
			fullscreenable: true,
			enableLargerThanScreen: true,
			// (the child keeps the opener's webPreferences: same page, same session)
		},
	};
}

/** main.js: a window the editor's page opened. Ours (a second-display window) is kept, placed and followed. */
function adopt(child, details) {
	const name = String(details?.frameName ?? "");
	if (!name.startsWith(PREFIX)) return false;
	const key = name.slice(PREFIX.length);
	const old = children.get(key);
	if (old && old !== child && !old.isDestroyed()) old.close();
	children.set(key, child);
	child.setMenuBarVisibility(false);
	child.on("close", () => {
		if (children.get(key) !== child) return;
		// closed by the person (red button, ⌘W) while its mode still wants it: «not now» until the display comes again
		const p = state?.placements.find((x) => x.key === key);
		if (p?.window === "open" && !quitting) {
			paused.add(key);
			schedule("closed");
		}
	});
	child.on("closed", () => {
		if (children.get(key) === child) children.delete(key);
		wanted.delete(key);
	});
	child.webContents.on("will-navigate", (event) => event.preventDefault());
	child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	// as the main window: a pinch never zooms the whole interface (the timeline has its own zoom)
	child.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
	child.webContents.on("zoom-changed", () => child.webContents.setZoomLevel(0));
	place(key);
	return true;
}

let quitting = false;

/**
 * An edit command from the menu while a second-display window has the keyboard in a text field: the field's own
 * (copy, paste…) — the editor's page would take it as a clip command. Returns that window's webContents or null.
 */
async function editTarget() {
	const focused = BrowserWindow.getFocusedWindow();
	if (!focused || ![...children.values()].includes(focused)) return null;
	const editing = await focused.webContents
		.executeJavaScript(`(() => { const e = document.activeElement; return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.isContentEditable); })()`, true)
		.catch(() => false);
	return editing ? focused.webContents : null;
}

function trusted(event) {
	const url = event?.senderFrame?.url ?? "";
	if (!opts?.origin || typeof url !== "string" || !url) return false;
	try {
		return new URL(url).origin === opts.origin;
	} catch {
		return false;
	}
}

function register(o) {
	opts = o;
	loadPrefs();
	app.on("before-quit", () => {
		quitting = true;
	});
	for (const ev of ["display-added", "display-removed", "display-metrics-changed"]) {
		screen.on(ev, (_e, _d, changed) => {
			if (injected) return;
			if (ev === "display-removed" && mainAt) mainBeforeRemoval ??= { ...mainAt };
			schedule(ev === "display-metrics-changed" ? `change:${(changed ?? []).join(",")}` : ev === "display-added" ? "connect" : "disconnect");
		});
	}
	ipcMain.handle("gz:displays-get", async (event) => {
		if (!trusted(event)) return null;
		return state ?? (await refresh("start"));
	});
	ipcMain.handle("gz:displays-set", async (event, a) => {
		if (!trusted(event) || !a || !isSafeKey(a.key)) return state;
		const key = a.key;
		if (a.settings && typeof a.settings === "object") {
			const cur = Object.hasOwn(prefs.displays, key) ? prefs.displays[key] : {};
			const curSettings = cleanSettings(cur.settings, { allowLutPath: true });
			const incoming = { ...a.settings };
			delete incoming.lut;
			const nextSettings = cleanSettings({ ...curSettings, ...incoming }, { allowLutPath: false });
			nextSettings.lut = a.settings.lut === null ? null : curSettings.lut;
			prefs.displays[key] = { ...cur, settings: nextSettings };
			savePrefs();
		}
		if (typeof a.mode === "string") return setMode(key, a.mode);
		if (a.resume === true) paused.delete(key);
		return refresh("settings");
	});
	ipcMain.handle("gz:displays-report", (event, a) => {
		if (!trusted(event) || !a || !isSafeKey(a.key)) return false;
		reports[a.key] = { ...a, at: Date.now() };
		writeState();
		return true;
	});
	// the calibration LUT of a display: a .cube file chosen in the Mac's own dialog; its text read for the page
	ipcMain.handle("gz:displays-lut", async (event, a) => {
		if (!trusted(event) || !a || !isSafeKey(a.key)) return null;
		const key = a.key;
		if (a.op === "read") {
			const file = cleanSettings(Object.hasOwn(prefs.displays, key) ? prefs.displays[key]?.settings : undefined, { allowLutPath: true }).lut?.path;
			const real = resolveSafeLutPath(file);
			if (!real) return null;
			try {
				const text = await fs.promises.readFile(real, "utf8");
				return { name: path.basename(real), text: text.slice(0, MAX_LUT_BYTES) };
			} catch {
				return null;
			}
		}
		if (a.op === "clear") {
			const cur = Object.hasOwn(prefs.displays, key) ? prefs.displays[key] : {};
			prefs.displays[key] = { ...cur, settings: { ...cleanSettings(cur.settings, { allowLutPath: true }), lut: null } };
			savePrefs();
			await refresh("settings");
			return null;
		}
		const file = typeof a.path === "string" && opts.test ? a.path : null;
		let chosen = file;
		if (!chosen) {
			const w = opts.getMain?.();
			const r = await dialog.showOpenDialog(w, { title: lang() === "en" ? "Calibration LUT for this display" : "Калибровочный LUT для этого экрана", properties: ["openFile"], filters: [{ name: "LUT", extensions: ["cube"] }] });
			if (r.canceled || !r.filePaths[0]) return null;
			chosen = r.filePaths[0];
		}
		const real = resolveSafeLutPath(chosen);
		if (!real) return null;
		const cur = Object.hasOwn(prefs.displays, key) ? prefs.displays[key] : {};
		prefs.displays[key] = { ...cur, settings: { ...cleanSettings(cur.settings, { allowLutPath: true }), lut: { path: real, name: path.basename(real) } } };
		savePrefs();
		await refresh("settings");
		return { name: path.basename(real) };
	});
	if (opts.test) {
		ipcMain.handle("gz:displays-test", async (event, a) => {
			if (!trusted(event)) return null;
			const op = a?.op;
			if (op === "inject") {
				if (mainAt) mainBeforeRemoval ??= { ...mainAt };
				injected = Array.isArray(a.list) ? a.list : null;
				return refresh(a.reason ?? "test");
			}
			if (op === "clear") {
				injected = null;
				virtualMain = null;
				return refresh("test");
			}
			if (op === "forget") {
				prefs = { displays: Object.create(null) };
				paused.clear();
				savePrefs();
				return refresh("test");
			}
			if (op === "moveMain") {
				const w = opts.getMain?.();
				if (w && a.bounds) {
					if (injected) virtualMain = { ...a.bounds };
					else w.setBounds(a.bounds);
				}
				trackMain();
				// the display it is on now may be another one: decided again (as a real move would)
				await refresh("main moved");
				return { bounds: mainWindowRect(), mainAt };
			}
			if (op === "close") {
				const child = children.get(a.key);
				if (child && !child.isDestroyed()) child.close();
				return true;
			}
			if (op === "windows") {
				const list = state?.displays ?? [];
				const info = (w) => {
					const b = boundsOf(w);
					return { id: w.id, bounds: b, display: displayFor(b, list)?.key ?? null, visible: w.isVisible(), simpleFullScreen: w.isSimpleFullScreen?.() ?? false };
				};
				const main = opts.getMain?.();
				return {
					main: main && !main.isDestroyed() ? info(main) : null,
					children: [...children.entries()].filter(([, w]) => !w.isDestroyed()).map(([key, w]) => ({ key, ...info(w), wanted: wanted.get(key) ?? null })),
					all: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map(info),
					reports,
					lines: lines(state),
					prefs,
					mainAt,
				};
			}
			if (op === "native") return readNative();
			return state;
		});
	}
	void refresh("start").catch((e) => log(`start: ${e?.message ?? e}`));
}

/** The main window: its place is followed (which display is «main», and where to put it back after a disconnect). */
function attach(win) {
	let t = null;
	const follow = () => {
		clearTimeout(t);
		t = setTimeout(() => {
			const before = state?.main;
			trackMain();
			const now = mainWindowRect() && state ? displayFor(mainWindowRect(), state.displays)?.id : null;
			// the editor moved to another display: the roles swap (the other one is the second display now)
			if (now != null && now !== before) schedule("main moved");
		}, 400);
	};
	win.on("moved", follow);
	win.on("resized", follow);
	win.webContents.on("did-finish-load", () => {
		if (state) win.webContents.send("gz:displays", state);
	});
}

module.exports = { register, attach, openHandler, adopt, menuItem, editTarget, smartMode, autoStandard, factsOf, lines, MODES, cleanSettings, resolveSafeLutPath, trusted, isSafeKey };

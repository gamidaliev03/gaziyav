// The chat column beside the editor: the person's own Claude Code (their subscription, over the Agent Client Protocol)
// editing the open project through Gaziyav's own connector (Resources/mcp, the `mcp__Gaziyav__*` tools).
//
// Taken from OpenFilm's desktop app (MIT, © OpenFilm contributors; modules/agent/LICENSE-OpenFilm): its agent host
// (modules/agent/*.mjs: agents, local-agents-ipc, chat-ipc, chat-store, skills-ipc, agent-skills…) and its chat page
// (modules/agent/page, built from GaziyavShell/chat). Here only the wiring: where the chat keeps its data, the view it
// is shown in, the tools its agent gets.
//
// Isolation: the chat is a page of its own in a view of its own; the agent host is loaded the first time the chat is
// opened. Claude missing, slow or failing never reaches the editor: every call here is caught, and the editor page is
// never touched (it reserves room for the native column when it is shown).
"use strict";
const { app, ipcMain, WebContentsView, shell, dialog, protocol, net, nativeTheme, BrowserWindow, nativeImage } = require("electron");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const zlib = require("node:zlib");
const { isBillingRejection, billingMessage } = require("./assistant-billing");

const SCHEME = "gaziyav-chat";
const PAGE_DIR = path.join(__dirname, "agent", "page");
const AGENT_DIR = path.join(__dirname, "agent");
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
/** The editor's own minimum (the app window's minimum width): with less room beside the column, the column closes. */
const EDITOR_MIN = 720;
/** The editor's header row, which runs whole across the top; the column starts under it (the page says where, 28.11). */
let headerBottom = 36;

// before the app is ready: the chat's page is served from its own scheme (modules load from it as from a site)
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let opts = null; // { getWindow, origin, test, log, language }
let view = null;
let shown = false;
let fullChat = false;
let compactRequested = false;
let docked = false;
let project = null; // { id, name, path }
let layout = { open: false, width: 400, agent: "claude" };
let host = null; // the ESM modules, once loaded
let lipc = null; // registerLocalAgentIpc's handle
let skillSeed = Promise.resolve();
const listeners = new Set();

const dataDir = () => path.join(app.getPath("userData"), "Chat");
const layoutFile = () => path.join(dataDir(), "layout.json");
const projectsDir = () => path.join(dataDir(), "projects");
const log = (...a) => {
	try {
		opts?.log?.("[chat]", ...a);
	} catch {}
};

function readLayout() {
	try {
		const raw = JSON.parse(fs.readFileSync(layoutFile(), "utf8"));
		layout = { open: raw.open !== false, width: clampWidth(Number(raw.width) || 400), agent: raw.agent === "codex" ? "codex" : "claude" };
	} catch {}
}
function saveLayout() {
	try {
		fs.mkdirSync(dataDir(), { recursive: true });
		fs.writeFileSync(layoutFile(), JSON.stringify(layout));
	} catch {}
}
function clampWidth(w) {
	return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(w)));
}

// ---------- the editor's look in the column ----------
// One design (27.11): the editor makes the column's colours from its own theme (web: src/themes/chat-look.ts) and sends
// them here (studio:chat-look); the column's page lays them over its defaults. The chat page is a privileged page and
// the values become CSS there, so only the column's own token names with a plain colour pass.
const LOOK_TOKENS = ["--bg-app", "--bg-titlebar", "--bg-panel", "--bg-viewer", "--bg-raised", "--dock-line", "--bg-field", "--bg-hover", "--bg-pressed", "--bg-selected", "--bg-picked", "--text", "--text-muted", "--text-faint", "--text-selection", "--border", "--border-strong", "--primary", "--primary-hover", "--on-primary", "--accent", "--accent-soft", "--on-accent", "--switch-on", "--ok", "--warn", "--err"];
const LOOK_VALUE = /^(#[0-9a-f]{6}|rgb\(\d{1,3} \d{1,3} \d{1,3} \/ (0|1|0?\.\d{1,3})\))$/;
/** the column's pane before a look is known: the default Minimal (chat/brand/theme.css --bg-panel) */
const LOOK_PANE = { dark: "#0d0f14", light: "#e6eaf2" };
let look = null; // { dark: {token: colour}, light: {…}, mode?: "dark" | "light" }
// (look-2: 28.11 the look moved to Minimal once — the glass kept by 1.0.74 in look.json is never shown again)
const lookFile = () => path.join(dataDir(), "look-2.json");

/** What of a look may reach the page: every token of both variants, each a plain colour; anything else → null. */
function cleanLook(raw) {
	if (!raw || typeof raw !== "object") return null;
	const out = {};
	for (const mode of ["dark", "light"]) {
		const from = raw[mode];
		if (!from || typeof from !== "object") return null;
		out[mode] = {};
		for (const name of LOOK_TOKENS) {
			const value = from[name];
			if (typeof value !== "string" || !LOOK_VALUE.test(value)) return null;
			out[mode][name] = value;
		}
	}
	if (raw.mode === "dark" || raw.mode === "light") out.mode = raw.mode;
	return out;
}
function readLook() {
	if (look) return; // the running editor already said it
	try {
		const kept = cleanLook(JSON.parse(fs.readFileSync(lookFile(), "utf8")));
		// the variant is the running editor's to say, never a remembered one
		if (kept) look = { dark: kept.dark, light: kept.light };
	} catch {}
}
/** The view's own colour (seen while its page loads): the column's pane in the variant shown. */
function paintView() {
	if (!view || view.webContents.isDestroyed()) return;
	const mode = look?.mode ?? (nativeTheme.shouldUseDarkColors ? "dark" : "light");
	const pane = look?.[mode]?.["--bg-panel"];
	view.setBackgroundColor(pane?.startsWith("#") ? pane : LOOK_PANE[mode]);
}
/** The editor's look changed (its accent, its tint, dark or light): the column follows at once and remembers it. */
function lookChanged(raw) {
	const next = cleanLook(raw);
	if (!next) return;
	const same = look && JSON.stringify(look) === JSON.stringify(next);
	look = next;
	if (same) return;
	try {
		fs.mkdirSync(dataDir(), { recursive: true });
		fs.writeFileSync(lookFile(), JSON.stringify({ dark: look.dark, light: look.light }));
	} catch {}
	paintView();
	tell("gz-chat:look", look);
}

/**
 * The folder the chat keeps its conversations in (and its agent works in): ONE for the whole app, Chat/projects/_all.
 * A chat is the person's with Claude, not a project's: when the editor goes to another project (the person's or one
 * Claude made for a job) the conversation stays. The per-project folders of earlier builds are merged in once (copied,
 * never moved or deleted), so no earlier chat is lost.
 */
function projectFolder() {
	const dir = path.join(projectsDir(), "_all");
	fs.mkdirSync(dir, { recursive: true });
	mergeOldChats(dir);
	return dir;
}

function atomicWriteFile(filePath, content) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	try {
		fs.writeFileSync(tmp, content);
		fs.renameSync(tmp, filePath);
	} catch (err) {
		try { fs.unlinkSync(tmp); } catch {}
		throw err;
	}
}

const sha256Of = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const encodeTurnFileId = (id) => String(id).replace(/:/g, "~");
const decodeTurnFileId = (base) => String(base).replace(/~/g, ":");

function walkFiles(dir, out = []) {
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walkFiles(full, out);
		else if (entry.isFile()) out.push(full);
	}
	return out;
}

function namespacedAssetFilename(baseName, projNs, hash8) {
	const extMatch = /(\.[A-Za-z0-9_-]{1,10})$/.exec(baseName);
	const ext = extMatch ? extMatch[1] : "";
	const stemRaw = ext ? baseName.slice(0, -ext.length) : baseName;
	const suffix = `-${projNs}-${hash8}`;
	const maxStemBytes = Math.max(12, 200 - Buffer.byteLength(ext, "utf8") - Buffer.byteLength(suffix, "utf8"));
	let stem = "";
	for (const ch of stemRaw) {
		if (Buffer.byteLength(stem + ch, "utf8") > maxStemBytes) break;
		stem += ch;
	}
	return `${stem || "file"}${suffix}${ext}`;
}

function escapeRegExp(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rewriteStringRefs(text, sortedRemapEntries) {
	if (!sortedRemapEntries.length || typeof text !== "string") return text;
	let out = text;
	for (const [from, to] of sortedRemapEntries) {
		if (!out.includes(from)) continue;
		const re = new RegExp(`${escapeRegExp(from)}(?![A-Za-z0-9._-])`, "g");
		out = out.replace(re, () => to);
	}
	return out;
}

function rewriteValueRefs(value, sortedRemapEntries) {
	if (!sortedRemapEntries.length) return value;
	if (typeof value === "string") return rewriteStringRefs(value, sortedRemapEntries);
	if (!value || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map((v) => rewriteValueRefs(v, sortedRemapEntries));
	const out = {};
	for (const [k, v] of Object.entries(value)) out[k] = rewriteValueRefs(v, sortedRemapEntries);
	return out;
}

/**
 * Transactionally migrates legacy per-project chat folders into one shared folder without overwriting colliding
 * attachments, refs, logs or turn IDs. Original project folders are strictly read-only.
 */
function migrateOldChats({ srcRoot, targetDir, logFn = log, beforeMarker = null }) {
	const mark = path.join(targetDir, ".merged-1");
	if (fs.existsSync(mark)) return { skipped: true, entries: [] };
	const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
	const outFile = path.join(targetDir, ".film", "chat", "sessions.json");
	const mapFile = path.join(targetDir, ".film", "chat", "migration-map.json");
	const out = readJson(outFile, {});
	const sessions = new Map((Array.isArray(out.sessions) ? out.sessions : []).filter((x) => x && typeof x.id === "string").map((x) => [x.id, x]));
	let last = typeof out.last === "string" ? out.last : null;
	const existingMap = readJson(mapFile, { version: 1, entries: [] });
	const entryByKey = new Map();
	for (const e of Array.isArray(existingMap.entries) ? existingMap.entries : []) {
		if (e && e.sourceProject && e.originalPath) entryByKey.set(`${e.sourceProject}\0${e.originalPath}`, e);
	}

	const names = fs.existsSync(srcRoot) ? fs.readdirSync(srcRoot).sort((a, b) => a.localeCompare(b)) : [];
	for (const name of names) {
		if (name === "_all" || name.startsWith(".")) continue;
		const src = path.join(srcRoot, name);
		let st;
		try { st = fs.statSync(src); } catch { continue; }
		if (!st.isDirectory()) continue;

		const projNs = `p${sha256Of(Buffer.from(name, "utf8")).slice(0, 8)}`;
		const remap = new Map();

		// 1. Copy media/asset subtrees with content-hash deduplication & collision-safe namespacing
		const assetSubs = [
			[".film", "attachments"],
			[".film", "refs"],
			[".film", "logs", "images"],
			[".film", "chat", "agent"],
		];
		for (const sub of assetSubs) {
			const fromDir = path.join(src, ...sub);
			for (const absFile of walkFiles(fromDir)) {
				const relPosix = path.relative(src, absFile).split(path.sep).join("/");
				const bytes = fs.readFileSync(absFile);
				const sha256 = sha256Of(bytes);
				const defaultDest = path.join(targetDir, ...relPosix.split("/"));
				let targetRel = relPosix;
				if (!fs.existsSync(defaultDest)) {
					atomicWriteFile(defaultDest, bytes);
				} else {
					const existingSha = sha256Of(fs.readFileSync(defaultDest));
					if (existingSha !== sha256) {
						const dirPosix = path.posix.dirname(relPosix);
						const base = path.posix.basename(relPosix);
						const nsBase = namespacedAssetFilename(base, projNs, sha256.slice(0, 8));
						targetRel = `${dirPosix}/${nsBase}`;
						const nsDest = path.join(targetDir, ...targetRel.split("/"));
						if (!fs.existsSync(nsDest) || sha256Of(fs.readFileSync(nsDest)) !== sha256) {
							atomicWriteFile(nsDest, bytes);
						}
					}
				}
				entryByKey.set(`${name}\0${relPosix}`, {
					sourceProject: name,
					originalId: relPosix,
					originalPath: relPosix,
					sha256,
					targetPath: targetRel,
					kind: sub[sub.length - 1],
				});
				if (targetRel !== relPosix) {
					remap.set(relPosix, targetRel);
					remap.set(`./${relPosix}`, `./${targetRel}`);
					remap.set(absFile, path.join(targetDir, ...targetRel.split("/")));
				}
			}
		}

		const sortedRemapEntries = [...remap.entries()].sort((a, b) => b[0].length - a[0].length);

		// 2. Migrate turns with bijective filename encoding & turn ID collision prevention
		const turnIdRemap = new Map();
		const migratedTurnPaths = [];
		const srcTurnsDir = path.join(src, ".film", "chat", "turns");
		const dstTurnsDir = path.join(targetDir, ".film", "chat", "turns");
		for (const absTurn of walkFiles(srcTurnsDir).filter((f) => f.endsWith(".json"))) {
			const parsed = readJson(absTurn, null);
			if (!parsed?.turn?.id || !Array.isArray(parsed.items)) continue;
			const origTurnId = String(parsed.turn.id);
			const rewritten = rewriteValueRefs(parsed, sortedRemapEntries);
			const canonicalFile = `${encodeTurnFileId(origTurnId)}.json`;
			let effectiveTurnId = origTurnId;
			let targetTurnPath = path.join(dstTurnsDir, canonicalFile);

			if (fs.existsSync(targetTurnPath)) {
				const existing = readJson(targetTurnPath, null);
				const sameTurn = existing?.turn?.id === rewritten.turn.id
					&& existing?.turn?.createdAt === rewritten.turn.createdAt
					&& JSON.stringify(existing?.items) === JSON.stringify(rewritten.items);
				if (!sameTurn) {
					const maxBase = Math.max(1, 120 - projNs.length - 1);
					effectiveTurnId = `${origTurnId.slice(0, maxBase)}-${projNs}`;
					rewritten.turn = { ...rewritten.turn, id: effectiveTurnId };
					turnIdRemap.set(origTurnId, effectiveTurnId);
					targetTurnPath = path.join(dstTurnsDir, `${encodeTurnFileId(effectiveTurnId)}.json`);
				}
			}
			const serialized = JSON.stringify({ turn: rewritten.turn, items: rewritten.items });
			atomicWriteFile(targetTurnPath, serialized);
			const relSrcTurn = path.relative(src, absTurn).split(path.sep).join("/");
			const relDstTurn = path.relative(targetDir, targetTurnPath).split(path.sep).join("/");
			migratedTurnPaths.push({ targetTurnPath, origSessionId: rewritten.turn.sessionId ?? null });
			entryByKey.set(`${name}\0${relSrcTurn}`, {
				sourceProject: name,
				originalId: origTurnId,
				originalPath: relSrcTurn,
				targetId: effectiveTurnId,
				targetPath: relDstTurn,
				kind: "turn",
			});
		}

		// 3. Migrate logs (.film/logs/*.jsonl & *.model.jsonl) with reference rewriting & collision-safe naming
		const srcLogsDir = path.join(src, ".film", "logs");
		const dstLogsDir = path.join(targetDir, ".film", "logs");
		if (fs.existsSync(srcLogsDir)) {
			for (const entry of fs.readdirSync(srcLogsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
				if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
				const absLog = path.join(srcLogsDir, entry.name);
				const isModel = entry.name.endsWith(".model.jsonl");
				const rawBase = entry.name.slice(0, isModel ? -".model.jsonl".length : -".jsonl".length);
				const rawLines = fs.readFileSync(absLog, "utf8").split("\n").filter((l) => l.length > 0);
				let sourceTurnId = decodeTurnFileId(rawBase);
				if (!isModel && rawLines.length) {
					try {
						const firstObj = JSON.parse(rawLines[0]);
						if (typeof firstObj?.meta?.turnId === "string" && firstObj.meta.turnId) sourceTurnId = firstObj.meta.turnId;
					} catch {}
				}
				const effectiveTurnId = turnIdRemap.get(sourceTurnId) ?? sourceTurnId;
				const rewrittenLines = rawLines.map((line) => {
					try {
						const obj = rewriteValueRefs(JSON.parse(line), sortedRemapEntries);
						if (effectiveTurnId !== sourceTurnId && obj?.meta?.turnId === sourceTurnId) {
							obj.meta = { ...obj.meta, turnId: effectiveTurnId };
						}
						return JSON.stringify(obj);
					} catch {
						return rewriteStringRefs(line, sortedRemapEntries);
					}
				});
				const content = rewrittenLines.length ? `${rewrittenLines.join("\n")}\n` : "";
				const logSha = sha256Of(Buffer.from(content, "utf8"));
				let targetName = `${encodeTurnFileId(effectiveTurnId)}${isModel ? ".model" : ""}.jsonl`;
				let dstLog = path.join(dstLogsDir, targetName);
				if (fs.existsSync(dstLog) && sha256Of(fs.readFileSync(dstLog)) !== logSha) {
					targetName = `${encodeTurnFileId(effectiveTurnId)}-${projNs}${isModel ? ".model" : ""}.jsonl`;
					dstLog = path.join(dstLogsDir, targetName);
				}
				atomicWriteFile(dstLog, content);
				const relSrcLog = `.film/logs/${entry.name}`;
				const relDstLog = `.film/logs/${targetName}`;
				entryByKey.set(`${name}\0${relSrcLog}`, {
					sourceProject: name,
					originalId: sourceTurnId,
					originalPath: relSrcLog,
					sha256: logSha,
					targetPath: relDstLog,
					kind: "log",
				});
			}
		}

		// 4. Merge sessions cleanly without duplicating conversations on retry
		const kept = readJson(path.join(src, ".film", "chat", "sessions.json"), {});
		const sessionIdRemap = new Map();
		for (const x of Array.isArray(kept.sessions) ? kept.sessions : []) {
			if (!x || typeof x.id !== "string") continue;
			const rewrittenSession = rewriteValueRefs(x, sortedRemapEntries);
			if (!sessions.has(rewrittenSession.id)) {
				sessions.set(rewrittenSession.id, rewrittenSession);
			} else {
				const existing = sessions.get(rewrittenSession.id);
				const same = JSON.stringify(existing) === JSON.stringify(rewrittenSession);
				if (!same) {
					const nsId = `${rewrittenSession.id}-${projNs}`;
					const nsSession = { ...rewrittenSession, id: nsId };
					if (!sessions.has(nsId)) sessions.set(nsId, nsSession);
					sessionIdRemap.set(rewrittenSession.id, nsId);
				}
			}
		}
		if (sessionIdRemap.size) {
			for (const { targetTurnPath, origSessionId } of migratedTurnPaths) {
				if (!origSessionId || !sessionIdRemap.has(origSessionId)) continue;
				const parsed = readJson(targetTurnPath, null);
				if (!parsed?.turn) continue;
				parsed.turn = { ...parsed.turn, sessionId: sessionIdRemap.get(origSessionId) };
				atomicWriteFile(targetTurnPath, JSON.stringify(parsed));
			}
		}
	}

	const all = [...sessions.values()].sort((a, b) => String(b.updatedAt ?? b.createdAt ?? "").localeCompare(String(a.updatedAt ?? a.createdAt ?? "")));
	if (!last && all[0]) last = all[0].id;
	atomicWriteFile(outFile, JSON.stringify({ version: 1, last, sessions: all }));

	const entries = [...entryByKey.values()];
	atomicWriteFile(mapFile, JSON.stringify({ version: 1, entries }, null, 2));

	// 5. Validate migrated state BEFORE setting the completion marker
	const verifiedSessions = readJson(outFile, null);
	if (!verifiedSessions || !Array.isArray(verifiedSessions.sessions)) {
		throw new Error("chat migration validation failed: invalid sessions.json");
	}
	const seenSessionIds = new Set();
	for (const s of verifiedSessions.sessions) {
		if (!s?.id || seenSessionIds.has(s.id)) throw new Error(`chat migration validation failed: duplicate session ${s?.id}`);
		seenSessionIds.add(s.id);
	}
	for (const entry of entries) {
		const targetAbs = path.join(targetDir, ...String(entry.targetPath).split("/"));
		if (!fs.existsSync(targetAbs)) {
			throw new Error(`chat migration validation failed: missing target ${entry.targetPath}`);
		}
		if (entry.sha256) {
			const actual = sha256Of(fs.readFileSync(targetAbs));
			if (actual !== entry.sha256) {
				throw new Error(`chat migration validation failed: checksum mismatch for ${entry.targetPath}`);
			}
		} else if (entry.kind === "turn") {
			const parsed = readJson(targetAbs, null);
			if (!parsed?.turn?.id || !Array.isArray(parsed.items)) {
				throw new Error(`chat migration validation failed: corrupt turn ${entry.targetPath}`);
			}
		}
	}

	if (typeof beforeMarker === "function") beforeMarker({ targetDir, entries });
	atomicWriteFile(mark, new Date().toISOString());
	logFn(`chat merge: migrated ${entries.length} records, ${all.length} session(s)`);
	return { skipped: false, entries, sessions: all };
}

let merged = false;
function mergeOldChats(dir) {
	if (merged) return;
	merged = true;
	try {
		migrateOldChats({ srcRoot: projectsDir(), targetDir: dir, logFn: log });
	} catch (e) {
		log(`chat merge: ${String(e?.message ?? e).slice(0, 200)}`);
		merged = false;
	}
}

/** The project the editor shows, from its address (/editor/<id>); null on the projects list. */
function projectOf(win) {
	try {
		const u = new URL(win.webContents.getURL());
		const m = /^\/editor\/([^/?#]+)/.exec(u.pathname);
		if (!m) return null;
		const id = decodeURIComponent(m[1]);
		const title = String(win.getTitle() || "").replace(/\s*[—–-]\s*Gaziyav\s*$/i, "").trim();
		return { id, name: title && !/^gaziyav$/i.test(title) ? title : id, path: projectFolder(id) };
	} catch {
		return null;
	}
}

function tell(channel, value) {
	if (view && !view.webContents.isDestroyed()) view.webContents.send(channel, value);
}

function language() {
	try {
		const code = opts.language();
		return code === "ru" ? "ru" : code === "en" ? "en-US" : code;
	} catch {
		return "ru";
	}
}

// ---------- the column ----------

function ensureView(win) {
	if (view && !view.webContents.isDestroyed()) return view;
	view = new WebContentsView({
		webPreferences: {
			preload: path.join(__dirname, "agent-chat-preload.js"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			spellcheck: false,
			// a long job keeps going with the window in the background (its turn's updates, its timers)
			backgroundThrottling: false,
		},
	});
	paintView();
	const child = view;
	const release = (reason) => {
		if (view !== child) return;
		log("chat page unavailable", reason);
		setOpen(false);
		view = null;
		setImmediate(() => { if (!child.webContents.isDestroyed()) child.webContents.close(); });
	};
	child.webContents.loadURL(`${SCHEME}://chat/index.html`).catch((e) => release(e.message));
	// links in replies open in the browser, never in the column
	view.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:\/\//.test(url)) shell.openExternal(url).catch(() => {});
		return { action: "deny" };
	});
	view.webContents.on("will-navigate", (e, url) => {
		if (!url.startsWith(`${SCHEME}://`)) e.preventDefault();
	});
	child.webContents.on("render-process-gone", (_e, d) => release(d?.reason));

	if (opts.test && process.env.GZ_CHAT_DEVTOOLS === "1") view.webContents.openDevTools({ mode: "detach" });
	return view;
}

/**
 * Temporarily hide the dock when there isn't room for the editor beside it. An explicit open at a narrow width uses
 * the full panel until the user closes it. The window resize never overwrites the user's saved choice.
 */
function place() {
	const win = opts?.getWindow?.();
	if (!win || win.isDestroyed()) return;
	const p = projectOf(win);
	if (p && (!project || project.id !== p.id || project.name !== p.name)) {
		project = p;
		tell("gz-chat:project", project);
	}
	const wc = win.webContents;
	const [w, h] = win.getContentSize();
	const canDock = w >= EDITOR_MIN + MIN_WIDTH;
	if (!p) compactRequested = false;
	const want = layout.open && Boolean(p) && (canDock || compactRequested);
	const full = want && !canDock;
	const column = (open, width) => {
		const changed = shown !== open;
		shown = open;
		fullChat = full;
		try {
			if (!wc.isDestroyed()) wc.send("studio:chat-column", { open, width, full });
		} catch {}
		if (changed) {
			tell("gz-chat:open", open);
			for (const listener of listeners) listener(open);
			if (open) void loadHost().catch((e) => log("host", e.message));
		}
	};
	if (!want) {
		if (docked) {
			const hadFocus = view && !view.webContents.isDestroyed() && view.webContents.isFocused();
			try {
				win.contentView.removeChildView(view);
			} catch {}
			docked = false;
			if (hadFocus && !wc.isDestroyed()) wc.focus();
		}
		column(false, 0);
		return;
	}
	const v = ensureView(win);
	const width = full ? w : Math.min(clampWidth(layout.width), w - EDITOR_MIN);
	if (!docked) {
		win.contentView.addChildView(v);
		docked = true;
	}
	const top = Math.max(0, Math.min(120, Math.round(headerBottom)));
	v.setBounds({ x: w - width, y: top, width, height: Math.max(0, h - top) });
	column(true, width);
}

function setOpen(open) {
	const win = opts?.getWindow?.();
	compactRequested = Boolean(open && win && !win.isDestroyed() && win.getContentSize()[0] < EDITOR_MIN + MIN_WIDTH);
	layout.open = open === true;
	saveLayout();
	place();
}

// ---------- the agent host (OpenFilm's modules, ESM) ----------

const resources = () => (app.isPackaged ? process.resourcesPath : process.env.GZ_RESOURCES || process.resourcesPath);
const mcpScript = () => path.join(resources(), "mcp", "server.mjs");
const bundleDir = () => path.resolve(process.execPath, "..", "..", "..");
/** the skills the app brings: Gaziyav's editing skill and the ported ones (modules/agent/skills) */
const bundledSkills = () => path.join(AGENT_DIR, "skills");

/** Gaziyav's connector as the agent's MCP server (stdio), on the app's own Node, pointed at this running editor. */
function gaziyavMcp() {
	const script = mcpScript();
	if (!fs.existsSync(script)) return [];
	const env = {
		ELECTRON_RUN_AS_NODE: "1",
		GAZIYAV_SUPPORT_DIR: app.getPath("userData"),
		GAZIYAV_URL: opts.origin,
		GAZIYAV_NO_LAUNCH: "1",
		GAZIYAV_APP: bundleDir(),
	};
	return [{ name: "Gaziyav", command: process.execPath, args: [script], env: Object.entries(env).map(([name, value]) => ({ name, value })) }];
}

let hostLoading = null;
function loadHost() {
	if (hostLoading) return hostLoading;
	if (host) return Promise.resolve(host);
	hostLoading = (async () => {
		// where OpenFilm's modules keep things: all inside Gaziyav's own data (a test copy: its throwaway profile)
		const ud = app.getPath("userData");
		process.env.OPENFILM_HOME = path.join(ud, "Chat", "home");
		process.env.OPENFILM_SKILLS = path.join(ud, "Skills");
		process.env.OPENFILM_OFFICIAL_SKILLS = bundledSkills();
		process.env.OPENFILM_LIBRARY = path.join(ud, "Chat", "library");
		const imp = (f) => import(pathToFileURL(path.join(AGENT_DIR, f)).href);
		const [agents, lipcMod, chatIpc, skillsIpc] = await Promise.all([imp("agents.mjs"), imp("local-agents-ipc.mjs"), imp("chat-ipc.mjs"), imp("skills-ipc.mjs")]);
		host = { agents, lipcMod, chatIpc, skillsIpc };
		registerHostIpc();
		await skillSeed;
		return host;
	})().catch((e) => {
		hostLoading = null;
		throw e;
	});
	return hostLoading;
}

const trusted = (event) => Boolean(view && !view.webContents.isDestroyed() && event.sender === view.webContents);
function fromApp(event) {
	if (typeof opts?.fromApp === "function") return !!opts.fromApp(event);
	const raw = event?.senderFrame?.url ?? "";
	if (!raw || !opts?.origin) return false;
	try {
		return new URL(raw).origin === opts.origin;
	} catch {
		return false;
	}
}
function safeReveal(p) {
	if (typeof p !== "string" || !path.isAbsolute(p)) return false;
	const realpath = fs.realpathSync.native || fs.realpathSync;
	let real;
	try {
		if (!fs.existsSync(p)) return false;
		real = realpath(p);
	} catch {
		return false;
	}
	if (opts?.insideSpace?.(real)) return false;
	shell.showItemInFolder(real);
	return true;
}
const knownProjects = async () => {
	try {
		return fs.readdirSync(projectsDir()).map((n) => path.join(projectsDir(), n));
	} catch {
		return [];
	}
};

/** The conversation's opening words: where it is and how to act (agents.mjs GZ_ONE_INSTRUCTIONS), the connector's tools
    as the editor last listed them, and the skills switched on now. */
function openingWords(skillNames, agent = "claude") {
	let tools = [];
	try {
		tools = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "mcp", "tools.json"), "utf8")).map((t) => t?.name).filter(Boolean);
	} catch {}
	const lines = [host.agents.GZ_ONE_INSTRUCTIONS, ""];
	if (tools.length) lines.push(`Your Gaziyav tools now: ${tools.join(", ")} (all allowed, none needs approval).`);
	if (skillNames?.length) lines.push(`Your skills now (read the one a task needs ${agent === "codex" ? "from its SKILL.md" : "with the Skill tool"}): ${skillNames.map((n) => n.replace(/^gaziyav-/, "")).join(", ")}.`);
	return lines.join("\n");
}

const sidebarAgents = {
	claude: { name: "Claude", install: "https://claude.com/download" },
	codex: { name: "Codex · ChatGPT", install: "https://chatgpt.com/download/" },
};

async function sidebarAgent(id, fresh = false) {
	const meta = sidebarAgents[id];
	const state = host ? await host.agents.localAgent(id, { fresh }).catch((error) => {
		log("roster", id, error.message);
		return null;
	}) : null;
	const status = !host ? "checking" : !state?.cli ? "missing"
		: id === "codex" ? (state.signedIn && state.account?.method === "chatgpt" ? "ready" : "sign-in")
			: state.signedIn === false ? "sign-in" : "ready";
	return {
		id,
		name: meta.name,
		shown: true,
		status,
		install: status === "missing" ? meta.install : null,
		...(state?.account ? { account: { method: state.account.method, ...(state.account.plan ? { plan: state.account.plan } : {}) } } : {}),
	};
}
async function roster(fresh = false) {
	return Promise.all(Object.keys(sidebarAgents).map((id) => sidebarAgent(id, fresh)));
}
function selectSidebarAgent(id) {
	if (!Object.hasOwn(sidebarAgents, id)) return;
	layout.agent = id;
	saveLayout();
	tell("desktop:agents:selected", id);
	require("./providers-ai-text").statusChanged();
}
async function connectSidebarAgent(id) {
	if (!Object.hasOwn(sidebarAgents, id)) return { ok: false };
	await loadHost();
	const agent = await sidebarAgent(id, true);
	if (agent.status === "missing" && agent.install) {
		await shell.openExternal(agent.install);
		return { ok: true, status: agent.status };
	}
	if (id === "codex" && agent.status === "ready") {
		selectSidebarAgent(id);
		setOpen(true);
		return { ok: true, status: agent.status };
	}
	const result = await host.agents.openAgentSignIn(id, { track: true }).catch((error) => ({ ok: false, error: error.message }));
	if (result.ok && id === "codex") {
		selectSidebarAgent(id);
		setOpen(true);
	}
	for (const ms of [5000, 15000, 30000, 60000]) setTimeout(() => void tellRoster(true), ms).unref?.();
	return { ok: result.ok, error: result.error, status: agent.status };
}
async function tellRoster(fresh) {
	tell("desktop:agents", await roster(fresh));
	require("./providers-ai-text").statusChanged();
}

function registerHostIpc() {
	const { agents, lipcMod, chatIpc, skillsIpc } = host;
	lipc = lipcMod.registerLocalAgentIpc(ipcMain, {
		trusted,
		env: { OPENFILM_HOME: process.env.OPENFILM_HOME },
		log: (line) => log(String(line).trim()),
		skills: { dataDir: dataDir(), prefsHome: process.env.OPENFILM_HOME, mine: process.env.OPENFILM_SKILLS },
		sessionExtra: {
			// Gaziyav's tools without asking; Skill (to read a skill), Read (its files), nothing that changes files or runs
			gaziyav: { mcp: async () => gaziyavMcp(), tools: ["Skill", "Read", "TodoWrite"], allowed: ["mcp__Gaziyav", "Skill", "Read", "TodoWrite"], instructions: openingWords },
		},
		onConnectionResult: () => void tellRoster(false),
		explain: plainError,
	});
	chatIpc.registerChatIpc(ipcMain, {
		trusted,
		projects: knownProjects,
		dataDir: dataDir(),
		reveal: (p) => safeReveal(p),
		trash: (p) => shell.trashItem(p),
		tell,
		log: (line) => log(String(line).trim()),
		filmPutBack: async () => {},
	});
	skillsIpc.registerSkillsIpc(ipcMain, {
		trusted,
		projects: knownProjects,
		dataDir: dataDir(),
		mine: process.env.OPENFILM_SKILLS,
		prefsHome: process.env.OPENFILM_HOME,
		reveal: (p) => shell.openPath(p),
		pickFolder: async (words) => {
			const win = opts.getWindow?.();
			const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
				properties: ["openDirectory"],
				title: words?.title ?? undefined,
				buttonLabel: words?.button ?? undefined,
			});
			return r.canceled ? null : r.filePaths[0] ?? null;
		},
		refreshSkills: (agent) => lipc?.refreshSkills(agent),
		log: (line) => log(String(line).trim()),
	});
	registerSkillScreen();
	ipcMain.handle("desktop:agents:list", async (event) => (trusted(event) ? roster(false) : []));
	ipcMain.handle("desktop:agents:connect", (event, a) => trusted(event) ? connectSidebarAgent(String(a?.id ?? "")) : { ok: false });
	ipcMain.handle("desktop:agents:selected", (event) => trusted(event) ? layout.agent : null);
	ipcMain.handle("desktop:agents:select", (event, id) => { if (trusted(event) && id !== layout.agent) selectSidebarAgent(id); });
	ipcMain.handle("desktop:agents:refresh", async (event) => (trusted(event) ? roster(true) : []));
	ipcMain.handle("desktop:diagnostics:copy", async () => ({ ok: false }));
}

// ---------- the skills screen: Gaziyav's catalog (skills-gaziyav/catalog.json), grouped, each on or off ----------

const catalogFile = () => path.join(bundledSkills(), "catalog.json");
function readCatalog() {
	try {
		return JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
	} catch {
		return { groups: [], skills: [] };
	}
}
const pick = (words, lang) => (words && typeof words === "object" ? words[lang] ?? words.en ?? words.ru ?? "" : String(words ?? ""));
const firstLine = (text) => String(text ?? "").split(/(?<=[.!?])\s|\n/)[0].trim();

/** Every skill of the catalog (its groups, its order) and the person's own (group «Мои»), each with its switch. */
async function skillScreen() {
	await skillSeed;
	const lib = await import(pathToFileURL(require.resolve("openfilm/skills", { paths: [AGENT_DIR] })).href);
	const home = process.env.OPENFILM_HOME;
	const off = new Set(lib.skillsOff(home));
	const listed = lib.listSkills({});
	const lang = language() === "ru" ? "ru" : "en";
	const cat = readCatalog();
	const groups = (cat.groups ?? []).map((g) => ({ id: g.id, title: pick(g.title, lang) }));
	const skills = [];
	for (const e of cat.skills ?? []) {
		if (e.available === false) continue;
		const found = listed.find((s) => s.source === "official" && s.name === e.name);
		if (!found) continue;
		skills.push({ name: e.name, uid: found.uid, group: e.group, icon: e.icon ?? null, title: pick(e.title, lang) || e.name, line: firstLine(pick(e.description, lang)) || firstLine(found.description), on: !lib.keeps(off, found), locked: e.locked === true });
	}
	const mine = listed.filter((s) => s.source === "mine");
	if (mine.length) groups.push({ id: "mine", title: lang === "ru" ? "Мои" : "Mine" });
	for (const s of mine) skills.push({ name: s.name, uid: s.uid, group: "mine", icon: null, title: s.shown?.title?.[lang] ?? s.name, line: firstLine(s.description), on: !lib.keeps(off, s), locked: false });
	return { groups, skills };
}

/** The catalog's skills that start off (`default: "off"`), turned off once, the first time (the person's choice wins after). */
async function seedDefaults() {
	const home = process.env.OPENFILM_HOME;
	const mark = path.join(home, "skills-seeded.json");
	if (fs.existsSync(mark)) return;
	try {
		let prefs = {};
		try {
			prefs = JSON.parse(fs.readFileSync(path.join(home, "prefs.json"), "utf8")) ?? {};
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
		if (!Object.hasOwn(prefs, "skillsOff")) {
			const lib = await import(pathToFileURL(require.resolve("openfilm/skills", { paths: [AGENT_DIR] })).href);
			const listed = lib.listSkills({});
			for (const entry of readCatalog().skills ?? []) {
				const found = listed.find((skill) => skill.source === "official" && skill.name === entry.name);
				if (found && entry.default === "off" && entry.locked !== true) lib.setSkillOn(found.uid, false, home);
			}
		}
		fs.mkdirSync(home, { recursive: true });
		fs.writeFileSync(mark, JSON.stringify({ at: new Date().toISOString() }));
	} catch (error) {
		log("skills seed", error.message);
	}
}

function registerSkillScreen() {
	skillSeed = seedDefaults();
	ipcMain.handle("gz-skills:list", async (event) => (trusted(event) ? skillScreen() : null));
	ipcMain.handle("gz-skills:set", async (event, a) => {
		if (!trusted(event)) return null;
		const screen = await skillScreen();
		const skill = screen.skills.find((s) => s.uid === a?.uid);
		if (!skill || skill.locked) return screen;
		const lib = await import(pathToFileURL(require.resolve("openfilm/skills", { paths: [AGENT_DIR] })).href);
		lib.setSkillOn(skill.uid, a.on === true, process.env.OPENFILM_HOME);
		// the conversations take it up: each agent session closes (one at work once its turn ends) and opens again with it
		lipc?.refreshSkills();
		return skillScreen();
	});
	// the cards of an empty conversation: the catalog's skills that are on, in its order (not the editing basics)
	ipcMain.handle("gz-skills:starters", async (event) => {
		if (!trusted(event)) return [];
		const { skills } = await skillScreen();
		return skills.filter((s) => s.on && !s.locked && s.group !== "mine").slice(0, 6).map((s) => ({ name: s.uid.replace("/", "-"), description: s.line, icon: s.icon, title: s.title }));
	});
}

// ---------- the page's own channels (no agent needed) ----------

function registerPageIpc() {
	ipcMain.handle("desktop:hello", async (event) => {
		if (!trusted(event)) return null;
		return {
			flavor: "gaziyav",
			version: app.getVersion(),
			ffmpeg: true,
			update: null,
			chatOpen: shown,
			chatWidth: layout.width,
			chatMin: MIN_WIDTH,
			studioMin: EDITOR_MIN,
			fullScreen: false,
			language: language(),
			theme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
			// the editor's look as the column's tokens (lookChanged), or null: the page's own defaults
			look,
			project,
		};
	});
	ipcMain.handle("desktop:reveal", (event, p) => {
		if (trusted(event)) safeReveal(p);
	});
	ipcMain.handle("desktop:pick-folder", async (event, o) => {
		if (!trusted(event)) return null;
		const win = opts.getWindow?.();
		const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, { properties: ["openDirectory"], title: o?.title, buttonLabel: o?.button });
		return r.canceled ? null : r.filePaths[0] ?? null;
	});
	ipcMain.on("gz-chat:width", (event, width, done) => {
		if (!trusted(event) || !Number.isFinite(width)) return;
		layout.width = clampWidth(width);
		place();
		if (done) saveLayout();
	});
	// the editor page: where its header row ends (the column starts under it)
	ipcMain.on("gz-chat:frame", (event, top) => {
		const win = opts.getWindow?.();
		if (!win || event.sender !== win.webContents || !Number.isFinite(top)) return;
		if (Math.round(top) === headerBottom) return;
		headerBottom = Math.round(top);
		place();
	});
	ipcMain.on("gz-chat:set-open", (event, open) => {
		if (trusted(event)) setOpen(open === true);
	});
	ipcMain.handle("gz-chat:ready", async (event) => {
		if (!trusted(event)) return null;
		await loadHost().catch((e) => log("host", e.message));
		void tellRoster(false);
		return { ok: Boolean(host) };
	});
	// the editor's own button for the column (preload.js studioApp.chat)
	ipcMain.handle("gz-chat:toggle", (event, open) => {
		const win = opts.getWindow?.();
		if (!win || event.sender !== win.webContents) return shown;
		setOpen(typeof open === "boolean" ? open : !shown);
		return shown;
	});
	ipcMain.handle("gz-chat:codex-status", async (event) => {
		const win = opts.getWindow?.();
		if (!win || event.sender !== win.webContents) return null;
		await loadHost();
		return sidebarAgent("codex", true);
	});
	ipcMain.handle("gz-chat:connect-codex", async (event) => {
		const win = opts.getWindow?.();
		if (!win || event.sender !== win.webContents) return { ok: false };
		return connectSidebarAgent("codex");
	});
	ipcMain.handle("gz-chat:state", (event) => {
		const win = opts.getWindow?.();
		if (!win || event.sender !== win.webContents) return null;
		return { open: shown, width: docked && view ? view.getBounds().width : 0, full: fullChat };
	});
}

// ---------- one question to Claude, no tools (Gaziyav AI's text jobs) ----------

/**
 * One text answer from the person's Claude: no tools, no MCP, no settings files, the app's words as the whole system
 * prompt. `task`: what kind of job (logs only); `json`: the answer is parsed as JSON (the first {…} or […] in it).
 * @returns {Promise<{ ok: true, text: string, json?: unknown } | { ok: false, error: string, code?: string }>}
 */
const MAX_IMAGE_COUNT = 6;
const MAX_IMAGE_BASE64_LEN = 11_000_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 16_384;
const MAX_IMAGE_PIXELS = 64_000_000;
const ALLOWED_IMAGE_MIME = /^image\/(png|jpe?g|webp|gif)$/i;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_ADAM7 = [
	[0, 8, 0, 8],
	[4, 8, 0, 8],
	[0, 4, 4, 8],
	[2, 4, 0, 4],
	[0, 2, 2, 4],
	[1, 2, 0, 2],
	[0, 1, 1, 2],
];

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(buf) {
	if (typeof zlib.crc32 === "function") return zlib.crc32(buf) >>> 0;
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function validDimensions(width, height) {
	return Number.isInteger(width) && Number.isInteger(height)
		&& width >= 1 && height >= 1
		&& width <= MAX_IMAGE_DIMENSION && height <= MAX_IMAGE_DIMENSION
		&& width * height <= MAX_IMAGE_PIXELS;
}

function normalizeImageMime(mime) {
	const m = String(mime ?? "").trim().toLowerCase();
	if (!ALLOWED_IMAGE_MIME.test(m)) return null;
	return m === "image/jpg" ? "image/jpeg" : m;
}

function verifyPngPayload(bytes) {
	if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIG)) return null;
	let offset = 8;
	let ihdr = null;
	let hasPlte = false;
	let idatEnded = false;
	let sawIend = false;
	const idatChunks = [];

	while (offset + 12 <= bytes.length) {
		const len = bytes.readUInt32BE(offset);
		if (len > 0x7fffffff || offset + 12 + len > bytes.length) return null;
		const typeBuf = bytes.subarray(offset + 4, offset + 8);
		const type = typeBuf.toString("ascii");
		if (!/^[A-Za-z]{4}$/.test(type)) return null;
		const expectedCrc = bytes.readUInt32BE(offset + 8 + len);
		if (crc32(bytes.subarray(offset + 4, offset + 8 + len)) !== expectedCrc) return null;
		const data = bytes.subarray(offset + 8, offset + 8 + len);
		offset += 12 + len;

		if (!ihdr) {
			if (type !== "IHDR" || len !== 13) return null;
			const width = data.readUInt32BE(0);
			const height = data.readUInt32BE(4);
			const bitDepth = data[8];
			const colorType = data[9];
			const compression = data[10];
			const filter = data[11];
			const interlace = data[12];
			if (!validDimensions(width, height)) return null;
			if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) return null;
			let channels = 0;
			let allowedDepths = null;
			if (colorType === 0) { channels = 1; allowedDepths = [1, 2, 4, 8, 16]; }
			else if (colorType === 2) { channels = 3; allowedDepths = [8, 16]; }
			else if (colorType === 3) { channels = 1; allowedDepths = [1, 2, 4, 8]; }
			else if (colorType === 4) { channels = 2; allowedDepths = [8, 16]; }
			else if (colorType === 6) { channels = 4; allowedDepths = [8, 16]; }
			else return null;
			if (!allowedDepths.includes(bitDepth)) return null;
			ihdr = { width, height, bitDepth, colorType, channels, interlace };
			continue;
		}

		if (type === "IHDR") return null;
		if (type === "PLTE") {
			if (len < 3 || len > 768 || len % 3 !== 0) return null;
			hasPlte = true;
		}
		if (type === "IDAT") {
			if (idatEnded) return null;
			idatChunks.push(data);
		} else if (idatChunks.length > 0) {
			idatEnded = true;
		}
		if (type === "IEND") {
			if (len !== 0) return null;
			sawIend = true;
			break;
		}
	}

	if (!ihdr || !sawIend || idatChunks.length === 0) return null;
	if (ihdr.colorType === 3 && !hasPlte) return null;

	const passes = ihdr.interlace === 0
		? [{ width: ihdr.width, height: ihdr.height }]
		: PNG_ADAM7.map(([sx, dx, sy, dy]) => ({
			width: ihdr.width > sx ? Math.floor((ihdr.width - sx - 1) / dx) + 1 : 0,
			height: ihdr.height > sy ? Math.floor((ihdr.height - sy - 1) / dy) + 1 : 0,
		})).filter((p) => p.width > 0 && p.height > 0);

	let expectedRawLen = 0;
	for (const pass of passes) {
		const rowBytes = Math.ceil((pass.width * ihdr.channels * ihdr.bitDepth) / 8);
		expectedRawLen += pass.height * (1 + rowBytes);
	}
	if (expectedRawLen <= 0 || expectedRawLen > MAX_IMAGE_PIXELS * 8) return null;

	let inflated;
	try {
		inflated = zlib.inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedRawLen + 1 });
	} catch {
		return null;
	}
	if (!inflated || inflated.length !== expectedRawLen) return null;

	let cursor = 0;
	for (const pass of passes) {
		const stride = 1 + Math.ceil((pass.width * ihdr.channels * ihdr.bitDepth) / 8);
		for (let y = 0; y < pass.height; y++) {
			if (inflated[cursor] > 4) return null;
			cursor += stride;
		}
	}
	return { width: ihdr.width, height: ihdr.height };
}

function verifyJpegPayload(bytes) {
	if (bytes.length < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	let pos = 2;
	let sof = null;
	const definedDqt = new Set();
	const definedDhtDc = new Set();
	const definedDhtAc = new Set();
	let sawSos = false;
	let sawEoi = false;
	const sofComponents = new Map();

	while (pos < bytes.length) {
		if (bytes[pos] !== 0xff) return null;
		while (pos < bytes.length && bytes[pos] === 0xff) pos++;
		if (pos >= bytes.length) return null;
		const marker = bytes[pos++];
		if (marker === 0x00 || marker === 0xd8) return null;
		if (marker === 0xd9) {
			sawEoi = true;
			break;
		}
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
		if (pos + 2 > bytes.length) return null;
		const len = bytes.readUInt16BE(pos);
		if (len < 2 || pos + len > bytes.length) return null;
		const segStart = pos + 2;
		const segEnd = pos + len;

		const isSof = (marker >= 0xc0 && marker <= 0xc3)
			|| (marker >= 0xc5 && marker <= 0xc7)
			|| (marker >= 0xc9 && marker <= 0xcb)
			|| (marker >= 0xcd && marker <= 0xcf);
		if (isSof) {
			if (len < 8) return null;
			const precision = bytes[segStart];
			const height = bytes.readUInt16BE(segStart + 1);
			const width = bytes.readUInt16BE(segStart + 3);
			const numComp = bytes[segStart + 5];
			const isLossless = marker === 0xc3 || marker === 0xc7 || marker === 0xcb || marker === 0xcf;
			const isProgressive = marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce;
			if (marker === 0xc0 && precision !== 8) return null;
			if (precision !== 8 && precision !== 12 && precision !== 16) return null;
			if (!validDimensions(width, height)) return null;
			if (numComp < 1 || numComp > 4 || len !== 8 + numComp * 3) return null;
			sofComponents.clear();
			for (let i = 0; i < numComp; i++) {
				const base = segStart + 6 + i * 3;
				const compId = bytes[base];
				const sampling = bytes[base + 1];
				const tq = bytes[base + 2];
				const h = sampling >> 4;
				const v = sampling & 0x0f;
				if (h < 1 || h > 4 || v < 1 || v > 4) return null;
				if (!isLossless && tq > 3) return null;
				if (sofComponents.has(compId)) return null;
				sofComponents.set(compId, { tq });
			}
			sof = {
				width,
				height,
				numComp,
				marker,
				isLossless,
				isProgressive,
				isArithmetic: marker >= 0xc9,
			};
			pos = segEnd;
			continue;
		}

		if (marker === 0xdb) {
			let p = segStart;
			if (p >= segEnd) return null;
			while (p < segEnd) {
				const info = bytes[p++];
				const pq = info >> 4;
				const tq = info & 0x0f;
				if ((pq !== 0 && pq !== 1) || tq > 3) return null;
				const tableSize = pq === 0 ? 64 : 128;
				if (p + tableSize > segEnd) return null;
				definedDqt.add(tq);
				p += tableSize;
			}
			if (p !== segEnd) return null;
			pos = segEnd;
			continue;
		}

		if (marker === 0xc4) {
			let p = segStart;
			if (p >= segEnd) return null;
			while (p < segEnd) {
				if (p + 17 > segEnd) return null;
				const info = bytes[p++];
				const tc = info >> 4;
				const th = info & 0x0f;
				if ((tc !== 0 && tc !== 1) || th > 3) return null;
				let symCount = 0;
				let codeSpace = 0;
				for (let bits = 1; bits <= 16; bits++) {
					const count = bytes[p + bits - 1];
					symCount += count;
					codeSpace = (codeSpace << 1) + count;
					if (codeSpace > (1 << bits)) return null;
				}
				if (symCount === 0 || symCount > 256 || p + 16 + symCount > segEnd) return null;
				if (tc === 0) definedDhtDc.add(th);
				else definedDhtAc.add(th);
				p += 16 + symCount;
			}
			if (p !== segEnd) return null;
			pos = segEnd;
			continue;
		}

		if (marker === 0xda) {
			if (!sof || len < 6) return null;
			const ns = bytes[segStart];
			if (ns < 1 || ns > sof.numComp || len !== 6 + ns * 2) return null;
			const ss = bytes[segStart + 1 + ns * 2];
			const se = bytes[segStart + 2 + ns * 2];
			const ah = bytes[segStart + 3 + ns * 2] >> 4;
			if (!sof.isLossless && (ss > se || se > 63)) return null;
			const needsDc = !sof.isArithmetic && (sof.isLossless || !sof.isProgressive || (ss === 0 && ah === 0));
			const needsAc = !sof.isArithmetic && !sof.isLossless && (!sof.isProgressive || se > 0);
			for (let i = 0; i < ns; i++) {
				const compId = bytes[segStart + 1 + i * 2];
				const tbl = bytes[segStart + 2 + i * 2];
				const comp = sofComponents.get(compId);
				if (!comp) return null;
				if (!sof.isLossless && !definedDqt.has(comp.tq)) return null;
				const td = tbl >> 4;
				const ta = tbl & 0x0f;
				if (td > 3 || ta > 3) return null;
				if (needsDc && !definedDhtDc.has(td)) return null;
				if (needsAc && !definedDhtAc.has(ta)) return null;
			}
			pos = segEnd;
			let scanBytes = 0;
			let endedByMarker = false;
			while (pos < bytes.length) {
				if (bytes[pos] !== 0xff) {
					scanBytes++;
					pos++;
					continue;
				}
				while (pos < bytes.length && bytes[pos] === 0xff) pos++;
				if (pos >= bytes.length) return null;
				const next = bytes[pos];
				if (next === 0x00) {
					scanBytes++;
					pos++;
					continue;
				}
				if (next >= 0xd0 && next <= 0xd7) {
					pos++;
					continue;
				}
				pos -= 1;
				endedByMarker = true;
				break;
			}
			if (!endedByMarker || scanBytes === 0) return null;
			sawSos = true;
			continue;
		}

		pos = segEnd;
	}

	if (!sof || !sawSos || !sawEoi) return null;
	if (!sof.isLossless && definedDqt.size === 0) return null;
	if (!sof.isArithmetic && definedDhtDc.size === 0 && definedDhtAc.size === 0) return null;
	return { width: sof.width, height: sof.height };
}

function wrapStandaloneWebpChunk(chunk) {
	const riff = Buffer.alloc(12);
	riff.write("RIFF", 0, "ascii");
	riff.writeUInt32LE(4 + chunk.length, 4);
	riff.write("WEBP", 8, "ascii");
	return Buffer.concat([riff, chunk]);
}

function verifyWebpSubchunks(buf) {
	let offset = 0;
	let frame = null;
	while (offset + 8 <= buf.length) {
		const fourcc = buf.subarray(offset, offset + 4).toString("ascii");
		const size = buf.readUInt32LE(offset + 4);
		if (offset + 8 + size > buf.length) return null;
		const padded = size + (size & 1);
		const data = buf.subarray(offset + 8, offset + 8 + size);
		if (fourcc === "VP8 ") {
			if (size <= 10) return null;
			const frameTag = data[0] | (data[1] << 8) | (data[2] << 16);
			const keyframe = (frameTag & 1) === 0;
			const version = (frameTag >> 1) & 7;
			const firstPartitionLen = frameTag >>> 5;
			if (!keyframe || version > 3 || 10 + firstPartitionLen > size) return null;
			if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) return null;
			const width = data.readUInt16LE(6) & 0x3fff;
			const height = data.readUInt16LE(8) & 0x3fff;
			if (!validDimensions(width, height)) return null;
			const chunkEnd = Math.min(buf.length, offset + 8 + padded);
			frame = { width, height, chunk: buf.subarray(offset, chunkEnd) };
		} else if (fourcc === "VP8L") {
			if (size <= 5 || data[0] !== 0x2f) return null;
			const bits = data.readUInt32LE(1);
			const width = (bits & 0x3fff) + 1;
			const height = ((bits >>> 14) & 0x3fff) + 1;
			const version = (bits >>> 29) & 0x7;
			if (version !== 0 || !validDimensions(width, height)) return null;
			const chunkEnd = Math.min(buf.length, offset + 8 + padded);
			frame = { width, height, chunk: buf.subarray(offset, chunkEnd) };
		}
		offset += 8 + padded;
	}
	return frame;
}

function verifyWebpPayload(bytes) {
	if (bytes.length < 20) return null;
	if (bytes.subarray(0, 4).toString("ascii") !== "RIFF" || bytes.subarray(8, 12).toString("ascii") !== "WEBP") return null;
	const riffSize = bytes.readUInt32LE(4);
	if (riffSize < 12 || 8 + riffSize > bytes.length) return null;
	const end = 8 + riffSize;
	let offset = 12;
	let vp8x = null;
	let decoded = null;
	let firstAnimDecodeBuf = null;

	while (offset + 8 <= end) {
		const fourcc = bytes.subarray(offset, offset + 4).toString("ascii");
		const size = bytes.readUInt32LE(offset + 4);
		if (offset + 8 + size > end) return null;
		const data = bytes.subarray(offset + 8, offset + 8 + size);
		if (fourcc === "VP8 " || fourcc === "VP8L") {
			const chunkResult = verifyWebpSubchunks(bytes.subarray(offset, offset + 8 + size));
			if (!chunkResult) return null;
			decoded = chunkResult;
		} else if (fourcc === "VP8X") {
			if (size !== 10) return null;
			const width = (data[4] | (data[5] << 8) | (data[6] << 16)) + 1;
			const height = (data[7] | (data[8] << 8) | (data[9] << 16)) + 1;
			if (!validDimensions(width, height)) return null;
			vp8x = { width, height };
		} else if (fourcc === "ANMF" && vp8x) {
			if (size <= 16) return null;
			const animFrame = verifyWebpSubchunks(data.subarray(16));
			if (!animFrame) return null;
			if (!firstAnimDecodeBuf && animFrame.chunk) {
				firstAnimDecodeBuf = wrapStandaloneWebpChunk(animFrame.chunk);
			}
			decoded = animFrame;
		}
		offset += 8 + size + (size & 1);
	}
	if (!decoded) return null;
	const dims = vp8x ?? decoded;
	return { width: dims.width, height: dims.height, decodeBuf: firstAnimDecodeBuf ?? bytes };
}

/**
 * Bounded pure-Node GIF LZW bitstream verifier: validates code table transitions and ensures
 * the frame decodes cleanly to the exact expected pixel count (`imgW * imgH`).
 */
function verifyGifLzwStream(chunks, lzwMin, expectedPixels) {
	if (!Array.isArray(chunks) || chunks.length === 0 || !Number.isFinite(expectedPixels) || expectedPixels <= 0 || expectedPixels > MAX_IMAGE_PIXELS) {
		return false;
	}
	const stream = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
	if (stream.length === 0) return false;
	const clearCode = 1 << lzwMin;
	const eoiCode = clearCode + 1;
	let codeSize = lzwMin + 1;
	let nextCode = eoiCode + 1;
	let prevCode = -1;
	const codeLen = new Uint32Array(4096);
	for (let i = 0; i < clearCode; i++) codeLen[i] = 1;

	let byteIdx = 0;
	let bitBuf = 0;
	let bitCount = 0;
	let decodedPixels = 0;

	while (true) {
		while (bitCount < codeSize) {
			if (byteIdx >= stream.length) {
				return decodedPixels === expectedPixels;
			}
			bitBuf |= stream[byteIdx++] << bitCount;
			bitCount += 8;
		}
		const code = bitBuf & ((1 << codeSize) - 1);
		bitBuf >>>= codeSize;
		bitCount -= codeSize;

		if (code === clearCode) {
			codeSize = lzwMin + 1;
			nextCode = eoiCode + 1;
			prevCode = -1;
			continue;
		}
		if (code === eoiCode) {
			return decodedPixels === expectedPixels;
		}
		if (prevCode === -1) {
			if (code >= clearCode) return false;
			decodedPixels += 1;
			if (decodedPixels > expectedPixels) return false;
			prevCode = code;
			continue;
		}
		let runLen;
		if (code < nextCode) {
			runLen = codeLen[code];
		} else if (code === nextCode && nextCode < 4096) {
			runLen = codeLen[prevCode] + 1;
		} else {
			return false;
		}
		decodedPixels += runLen;
		if (decodedPixels > expectedPixels) return false;
		if (nextCode < 4096) {
			codeLen[nextCode] = codeLen[prevCode] + 1;
			nextCode++;
			if (nextCode === (1 << codeSize) && codeSize < 12) codeSize++;
		}
		prevCode = code;
	}
}

function verifyGifPayload(bytes) {
	if (bytes.length < 14) return null;
	const head = bytes.subarray(0, 6).toString("ascii");
	if (head !== "GIF87a" && head !== "GIF89a") return null;
	const width = bytes.readUInt16LE(6);
	const height = bytes.readUInt16LE(8);
	if (!validDimensions(width, height)) return null;
	const packed = bytes[10];
	let pos = 13;
	if (packed & 0x80) {
		const gctSize = 3 * (1 << ((packed & 0x07) + 1));
		if (pos + gctSize > bytes.length) return null;
		pos += gctSize;
	}
	let sawFrame = false;
	let sawTrailer = false;
	let totalDecodedPixels = 0;
	while (pos < bytes.length) {
		const intro = bytes[pos++];
		if (intro === 0x3b) {
			sawTrailer = true;
			break;
		}
		if (intro === 0x21) {
			if (pos >= bytes.length) return null;
			pos++; // extension label
			while (pos < bytes.length) {
				const subLen = bytes[pos++];
				if (subLen === 0) break;
				if (pos + subLen > bytes.length) return null;
				pos += subLen;
			}
			continue;
		}
		if (intro === 0x2c) {
			if (pos + 9 > bytes.length) return null;
			const imgW = bytes.readUInt16LE(pos + 4);
			const imgH = bytes.readUInt16LE(pos + 6);
			const imgPacked = bytes[pos + 8];
			if (!validDimensions(imgW, imgH)) return null;
			pos += 9;
			if (imgPacked & 0x80) {
				const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
				if (pos + lctSize > bytes.length) return null;
				pos += lctSize;
			}
			if (pos >= bytes.length) return null;
			const lzwMin = bytes[pos++];
			if (lzwMin < 2 || lzwMin > 8) return null;
			const lzwChunks = [];
			let lzwBytes = 0;
			let terminated = false;
			while (pos < bytes.length) {
				const subLen = bytes[pos++];
				if (subLen === 0) {
					terminated = true;
					break;
				}
				if (pos + subLen > bytes.length) return null;
				lzwChunks.push(bytes.subarray(pos, pos + subLen));
				lzwBytes += subLen;
				pos += subLen;
			}
			if (!terminated || lzwBytes === 0) return null;
			const framePixels = imgW * imgH;
			if (!sawFrame || totalDecodedPixels + framePixels <= MAX_IMAGE_PIXELS) {
				if (!verifyGifLzwStream(lzwChunks, lzwMin, framePixels)) return null;
				totalDecodedPixels += framePixels;
			}
			sawFrame = true;
			continue;
		}
		return null;
	}
	return sawFrame && sawTrailer ? { width, height } : null;
}

let cachedFfmpegPath;
function resolveFfmpegBinary() {
	if (cachedFfmpegPath !== undefined) return cachedFfmpegPath;
	const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
	const candidates = [];
	if (process.env.STUDIO_BIN_DIR) candidates.push(path.join(process.env.STUDIO_BIN_DIR, exe));
	try {
		const resDir = resources();
		if (resDir) candidates.push(path.join(resDir, "bin", exe));
	} catch {}
	candidates.push(path.resolve(__dirname, "..", "vendor", process.arch, "bin", exe));
	candidates.push(path.resolve(__dirname, "..", "vendor", "bin", exe));
	for (const candidate of candidates) {
		try {
			if (candidate && fs.existsSync(candidate)) {
				cachedFfmpegPath = candidate;
				return cachedFfmpegPath;
			}
		} catch {}
	}
	const probe = spawnSync(exe, ["-version"], { timeout: 2000, stdio: ["ignore", "ignore", "ignore"] });
	cachedFfmpegPath = probe && !probe.error && probe.status === 0 ? exe : null;
	return cachedFfmpegPath;
}

/**
 * Decodes at least one frame through bundled/system ffmpeg in strict error-exploding mode
 * (`-xerror -err_detect explode`) to guarantee compressed pixel payloads are genuinely decodable.
 * Returns `true` on clean decode, `false` on decode error/timeout, or `null` if ffmpeg is unavailable.
 */
function verifyPixelsWithFfmpeg(buf, format) {
	const bin = resolveFfmpegBinary();
	if (!bin) return null;
	const res = spawnSync(
		bin,
		["-v", "error", "-xerror", "-err_detect", "explode", "-f", format, "-i", "pipe:0", "-frames:v", "1", "-f", "null", "-"],
		{ input: buf, maxBuffer: 1024 * 1024, timeout: 4000, encoding: "utf8" },
	);
	if (!res || res.error || res.signal) return false;
	if (res.status !== 0) return false;
	if (res.stderr && res.stderr.trim().length > 0) return false;
	return true;
}

/**
 * Performs structural and payload decode verification (dimensions + pixel stream integrity),
 * plus Electron nativeImage / bundled ffmpeg real pixel decode verification.
 */
function verifyDecodableImage(bytes, mime) {
	if (!Buffer.isBuffer(bytes) || bytes.length === 0) return null;
	let parsed = null;
	if (mime === "image/png") parsed = verifyPngPayload(bytes);
	else if (mime === "image/jpeg") parsed = verifyJpegPayload(bytes);
	else if (mime === "image/webp") parsed = verifyWebpPayload(bytes);
	else if (mime === "image/gif") parsed = verifyGifPayload(bytes);
	if (!parsed) return null;

	const hasNativeImage = !!(nativeImage && typeof nativeImage.createFromBuffer === "function");
	if (hasNativeImage && (mime === "image/png" || mime === "image/jpeg")) {
		try {
			const img = nativeImage.createFromBuffer(bytes);
			if (!img || img.isEmpty()) return null;
			const size = img.getSize();
			if (!size || !validDimensions(size.width, size.height)) return null;
			const bitmap = img.toBitmap();
			if (!bitmap || bitmap.length < size.width * size.height * 4) return null;
		} catch {
			return null;
		}
	}

	if (mime === "image/webp") {
		// Fail closed unless real VP8/VP8L pixel decoding succeeds.
		if (verifyPixelsWithFfmpeg(parsed.decodeBuf, "webp_pipe") !== true) return null;
	} else if (mime === "image/jpeg" && !hasNativeImage) {
		// Outside Electron (no nativeImage), cross-check JPEG entropy stream with ffmpeg when available.
		const ffOk = verifyPixelsWithFfmpeg(bytes, "jpeg_pipe");
		if (ffOk === false) return null;
	}

	return { width: parsed.width, height: parsed.height };
}

/**
 * Validates pictures for a one-shot call: preserves order (up to 6), validates MIME, strict base64 syntax, size
 * bounds, and decodable image structure/dimensions/pixels, reporting rejected attachments rather than silently stripping them.
 */
function validateImageBlocks(images) {
	if (!Array.isArray(images)) return { blocks: [], rejected: [] };
	const blocks = [];
	const rejected = [];
	const list = images.slice(0, MAX_IMAGE_COUNT);
	for (let idx = 0; idx < list.length; idx++) {
		const item = list[idx];
		if (!item || typeof item.data !== "string") {
			rejected.push({ index: idx, reason: "missing-data" });
			continue;
		}
		let rawData = item.data.trim();
		let declaredMime = normalizeImageMime(item.mime ?? item.mimeType ?? "");
		const dataUri = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawData);
		if (dataUri) {
			const uriMime = normalizeImageMime(dataUri[1]);
			if (!uriMime) {
				rejected.push({ index: idx, reason: "unsupported-mime" });
				continue;
			}
			if (declaredMime && declaredMime !== uriMime) {
				rejected.push({ index: idx, reason: "mime-mismatch" });
				continue;
			}
			declaredMime = uriMime;
			rawData = dataUri[2];
		} else if (/^data:/i.test(rawData)) {
			rejected.push({ index: idx, reason: "invalid-data-uri" });
			continue;
		}
		if (!declaredMime) {
			rejected.push({ index: idx, reason: "unsupported-mime" });
			continue;
		}
		const cleanB64 = rawData.replace(/\s+/g, "");
		if (!cleanB64 || cleanB64.length > MAX_IMAGE_BASE64_LEN || cleanB64.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64)) {
			rejected.push({ index: idx, reason: "invalid-base64" });
			continue;
		}
		const decoded = Buffer.from(cleanB64, "base64");
		if (!decoded.length || decoded.length > MAX_IMAGE_BYTES) {
			rejected.push({ index: idx, reason: "invalid-size" });
			continue;
		}
		const verified = verifyDecodableImage(decoded, declaredMime);
		if (!verified) {
			rejected.push({ index: idx, reason: "corrupt-image" });
			continue;
		}
		blocks.push({ type: "image", data: cleanB64, mimeType: declaredMime });
	}
	return { blocks, rejected };
}

/**
 * `images`: pictures the answer is about (a rendered frame to judge, say), as ACP image blocks after the words.
 * `model`: a word of the model's value or name in the session's own list («haiku» by default; «sonnet», «opus»…).
 */
const cancelledAnswer = () => ({ ok: false, code: "cancelled" });
let clockNow = () => Date.now();

function classifyOneShotError(e, agent) {
	if (isBillingRejection(e)) return { code: "billing", error: billingMessage(agent, language() === "ru") };
	const rawCode = String(e?.code ?? "");
	const m = String(e?.message ?? e ?? "");
	const w = words(agent);
	if (rawCode === "not-installed") return { code: "not-installed", error: w.install };
	if (rawCode === "sign-in") return { code: "sign-in", error: w.connect };
	if (rawCode === "timeout") return { code: "timeout", error: w.offline };
	if (rawCode === "offline") return { code: "offline", error: w.offline };
	if (rawCode === "limit") return { code: "limit", error: w.limit };
	if (/sign.?in|log.?in|authenticat|unauthori/i.test(m)) return { code: "sign-in", error: w.connect };
	if (/ETIMEDOUT|timeout|timed out/i.test(m)) return { code: "timeout", error: w.offline };
	if (/ENOTFOUND|ECONN|EAI_AGAIN|fetch failed|network|offline|socket/i.test(m)) return { code: "offline", error: w.offline };
	if (/usage limit|rate.?limit|limit (reached|exceeded)|quota|out of usage|usage credits|429/i.test(m)) return { code: "limit", error: w.limit };
	return { code: "failed", error: w.failed };
}

async function oneShotOn({ agent = "claude", task = "text", prompt = "", system = "", json = false, model = "", images = [], requireImages, expectedImages, allowTextOnlyFallback = false, signal } = {}) {
	if (signal?.aborted) return cancelledAnswer();
	const suppliedCount = Array.isArray(images) ? images.length : 0;
	const expectedCount = Number.isInteger(expectedImages) && expectedImages > 0
		? expectedImages
		: (requireImages === true ? Math.max(1, suppliedCount) : (requireImages !== false && suppliedCount > 0 ? suppliedCount : 0));
	const imagesRequired = allowTextOnlyFallback !== true && (requireImages === true || expectedCount > 0);
	const { blocks: validatedImages, rejected: rejectedImages } = validateImageBlocks(images);
	if (imagesRequired && (suppliedCount < expectedCount || rejectedImages.length > 0 || validatedImages.length < expectedCount)) {
		log(`oneshot ${task}: blocked before inference (required=${expectedCount}, supplied=${suppliedCount}, valid=${validatedImages.length}, rejected=${rejectedImages.length})`);
		return {
			ok: false,
			code: "images-invalid",
			error: words(agent).invalidImages,
			expectedImages: expectedCount,
			validImages: validatedImages.length,
			rejectedImages,
		};
	}
	try {
		await loadHost();
	} catch {
		return { ok: false, error: words().notReady, code: "not-ready" };
	}
	if (signal?.aborted) return cancelledAnswer();
	const text = String(prompt ?? "").slice(0, 200_000);
	if (!text.trim()) return { ok: false, error: words().empty, code: "empty" };
	let said = "";
	const dir = path.join(dataDir(), "oneshot", agent);
	fs.mkdirSync(dir, { recursive: true });
	const session = new host.agents.AgentSession({
		agent,
		cwd: dir,
		answerOnly: true,
		env: {},
		minimal: { tools: [], systemPrompt: system || "You are Gaziyav AI, the writing helper of a video editor. Answer with exactly the text asked for, in the language asked for, nothing around it." },
		onUpdate: (u) => {
			if (u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") said += u.content.text ?? "";
		},
		onQuestion: async () => null,
	});
	const started = clockNow();
	const stop = () => session.close();
	signal?.addEventListener("abort", stop, { once: true });
	try {
		const info = await session.start();
		if (signal?.aborted) return cancelledAnswer();
		const want = String(model || (agent === "claude" ? "haiku" : "")).toLowerCase();
		const opt = info.configOptions?.find((o) => o?.category === "model");
		const choice = want ? opt?.options?.find((c) => `${c.value} ${c.name ?? ""}`.toLowerCase().includes(want)) : null;
		let activeModel = opt?.currentValue ?? null;
		let modelSwitchRejected = false;
		if (choice && opt.currentValue !== choice.value) {
			try {
				const updated = await session.setConfigOption(opt.id, choice.value);
				const refreshedOpt = Array.isArray(updated?.configOptions)
					? updated.configOptions.find((o) => o?.id === opt.id || o?.category === "model")
					: (Array.isArray(updated) ? updated.find((o) => o?.id === opt.id || o?.category === "model") : null);
				if (refreshedOpt && typeof refreshedOpt.currentValue === "string") {
					activeModel = refreshedOpt.currentValue;
					if (activeModel !== choice.value) modelSwitchRejected = true;
				} else if (updated && typeof updated.currentValue === "string") {
					activeModel = updated.currentValue;
					if (activeModel !== choice.value) modelSwitchRejected = true;
				} else {
					activeModel = choice.value;
				}
			} catch (switchErr) {
				modelSwitchRejected = true;
				activeModel = opt?.currentValue ?? null;
				log(`oneshot ${task}: model switch to ${choice.value} rejected (${String(switchErr?.message ?? switchErr).slice(0, 120)}); active model remains ${activeModel ?? "?"}`);
			}
		}
		if (signal?.aborted) return cancelledAnswer();
		const activeOptEntry = opt?.options?.find((c) => c.value === activeModel);
		const supportsImages = info.promptCapabilities?.image !== false
			&& activeOptEntry?.capabilities?.image !== false
			&& activeOptEntry?.image !== false;
		const pictures = supportsImages ? validatedImages : [];
		if (imagesRequired && (!supportsImages || pictures.length < expectedCount)) {
			log(`oneshot ${task}: blocked before prompt (required=${expectedCount}, supportsImages=${supportsImages}, valid=${pictures.length}, activeModel=${activeModel ?? "?"})`);
			return {
				ok: false,
				code: !supportsImages ? "images-unsupported" : "images-invalid",
				error: !supportsImages ? words(agent).noImages : words(agent).invalidImages,
				model: activeModel,
				...(modelSwitchRejected ? { requestedModel: choice?.value ?? model, modelSwitchRejected: true } : {}),
			};
		}
		if (suppliedCount > 0 && !pictures.length && allowTextOnlyFallback) {
			log(`oneshot ${task}: explicit text-only fallback enabled (pictures omitted on ${activeModel ?? "?"})`);
		}
		await session.prompt([{ type: "text", text: json ? `${text}\n\nAnswer with JSON only.` : text }, ...pictures]);
		log(`oneshot ${task}: ${clockNow() - started} ms${pictures.length ? ` (${pictures.length} picture(s))` : ""} on ${activeModel ?? "?"}`);
		const meta = {
			...(activeModel ? { model: activeModel } : {}),
			...(modelSwitchRejected ? { requestedModel: choice?.value ?? model, modelSwitchRejected: true } : {}),
		};
		if (!json) return { ok: true, text: said.trim(), ...meta };
		const m = /[[{][\s\S]*[\]}]/.exec(said);
		try {
			return { ok: true, text: said.trim(), json: JSON.parse(m ? m[0] : said), ...meta };
		} catch {
			return { ok: false, error: words(agent).failed, code: "bad-json", ...meta };
		}
	} catch (e) {
		if (signal?.aborted) return cancelledAnswer();
		log(`oneshot ${task} failed: ${String(e?.message ?? e).slice(0, 300)}`);
		const classified = classifyOneShotError(e, agent);
		return { ok: false, error: classified.error, code: classified.code };
	} finally {
		signal?.removeEventListener("abort", stop);
		session.close();
	}
}
// A model that has run out of credits (his Fable did, 21.11: «You're out of usage credits. Switch to another model») must not
// stop a text job: the same job goes on with the next model, strongest first. A model that failed while a later one
// answered is remembered as out for ten minutes, so the next job does not wait for it again.
const MODEL_CHAIN = ["fable", "opus", "sonnet", "haiku"];
const modelOut = new Map();
/**
 * How many times one logical text job may ask a model. The shared ceiling (3 attempts) is bound to the logical job ID,
 * selected provider, account reference and deadline — never reset after 120 s or split across retries and JSON repair.
 */
const ONESHOT_ATTEMPTS = 3;
const ONESHOT_EVICT_MS = 60 * 60_000;
const oneShotAsks = new Map();

function oneShotJobKey(a) {
	if (a?.jobId) return `job:${String(a.jobId)}`;
	if (a?.id) return `job:${String(a.id)}`;
	return `ask:${String(a?.task ?? "text")}|${String(a?.prompt ?? "").slice(0, 400)}|${String(a?.system ?? "").slice(0, 200)}|${String(a?.model ?? "")}`;
}

function debitOneShotBudget(a, agent) {
	const key = oneShotJobKey(a);
	const now = clockNow();
	const accountRef = a?.accountRef ? String(a.accountRef) : String(agent ?? "");
	let entry = oneShotAsks.get(key);
	if (!entry) {
		const maxAttempts = Number.isInteger(a?.maxAttempts) && a.maxAttempts > 0 ? Math.min(ONESHOT_ATTEMPTS, a.maxAttempts) : ONESHOT_ATTEMPTS;
		entry = {
			left: maxAttempts,
			createdAt: now,
			updatedAt: now,
			deadlineAt: Number.isFinite(a?.deadlineAt) ? a.deadlineAt : null,
			agent: String(agent ?? ""),
			accountRef,
			cancelled: false,
		};
		oneShotAsks.set(key, entry);
	}
	if (a?.signal?.aborted || entry.cancelled) {
		entry.cancelled = true;
		entry.updatedAt = now;
		return { ok: false, code: "cancelled" };
	}
	if (entry.agent && agent && entry.agent !== String(agent)) {
		return { ok: false, code: "account-changed", error: words(agent).accountChanged };
	}
	if (entry.accountRef && accountRef && entry.accountRef !== accountRef) {
		return { ok: false, code: "account-changed", error: words(agent).accountChanged };
	}
	const effectiveDeadline = Number.isFinite(a?.deadlineAt)
		? (entry.deadlineAt === null ? a.deadlineAt : Math.min(entry.deadlineAt, a.deadlineAt))
		: entry.deadlineAt;
	if (effectiveDeadline !== null && now >= effectiveDeadline) {
		return { ok: false, code: "timeout", error: words(agent).offline };
	}
	if (entry.left <= 0) {
		return { ok: false, code: "budget-exhausted", error: words(agent).failed };
	}
	entry.left -= 1;
	entry.updatedAt = now;
	if (oneShotAsks.size > 1000) {
		for (const [k, v] of oneShotAsks) {
			const expiry = Math.max(v.updatedAt, v.deadlineAt ?? 0);
			if (now - expiry > ONESHOT_EVICT_MS) oneShotAsks.delete(k);
		}
	}
	return { ok: true, remaining: entry.left };
}

function cancelOneShotJob(jobId) {
	if (!jobId) return;
	const key = `job:${String(jobId)}`;
	const entry = oneShotAsks.get(key);
	if (entry) {
		entry.cancelled = true;
		entry.updatedAt = clockNow();
	}
}

async function oneShot(a = {}, agent = layout.agent) {
	if (a.signal?.aborted) {
		cancelOneShotJob(a.jobId ?? a.id);
		return cancelledAnswer();
	}
	let attempts = 0;
	if (agent === "codex") {
		const budget = debitOneShotBudget(a, agent);
		if (!budget.ok) return { ok: false, code: budget.code, ...(budget.error ? { error: budget.error } : {}), attempts };
		attempts += 1;
		const r = await oneShotOn({ ...a, agent, model: typeof a?.model === "string" ? a.model : "" });
		if (r.code === "cancelled") cancelOneShotJob(a.jobId ?? a.id);
		return { ...r, attempts };
	}
	const want = String(a?.model || "haiku").toLowerCase();
	const at = MODEL_CHAIN.indexOf(want);
	const order = at >= 0 ? MODEL_CHAIN.slice(at) : [want, "sonnet", "haiku"];
	const failed = [];
	let last = null;
	for (let i = 0; i < order.length; i++) {
		if (a.signal?.aborted) {
			cancelOneShotJob(a.jobId ?? a.id);
			return { ...cancelledAnswer(), attempts };
		}
		const m = order[i];
		if ((modelOut.get(m) ?? 0) > clockNow() && i < order.length - 1) continue;
		const budget = debitOneShotBudget(a, agent);
		if (!budget.ok) {
			if (budget.code === "cancelled") return { ...cancelledAnswer(), attempts };
			if (budget.code === "account-changed" || budget.code === "timeout") {
				return { ok: false, code: budget.code, error: budget.error, attempts };
			}
			return { ...(last ?? { ok: false, error: words(agent).failed, code: "budget-exhausted" }), attempts };
		}
		attempts += 1;
		const r = await oneShotOn({ ...a, agent, model: m });
		if (r.ok) {
			for (const f of failed) modelOut.set(f, clockNow() + 10 * 60_000);
			if (failed.length) log(`oneshot: ${failed.join(", ")} did not answer, ${m} did`);
			return { ...r, attempts };
		}
		if (r.code === "cancelled") cancelOneShotJob(a.jobId ?? a.id);
		last = r;
		if (!["failed", "limit"].includes(r.code)) return { ...r, attempts };
		failed.push(m);
	}
	return { ...(last ?? { ok: false, error: words(agent).failed, code: "failed" }), attempts };
}
async function oneShotStatus(agent = layout.agent) {
	try {
		await loadHost();
	} catch {
		return { ready: false, state: "checking", line: words().notReady };
	}
	const a = await sidebarAgent(agent);
	return { ready: a.status === "ready", state: a.status, line: a.status === "ready" ? "" : a.status === "missing" ? words(a.id).install : words(a.id).connect };
}
/** An agent's failure as the person reads it: one plain line in the UI's language (the raw one goes to the log). */
function plainError(e, agent = "claude") {
	const raw = String(e?.message ?? e ?? "");
	const code = String(e?.code ?? "");
	log("agent failed:", code, raw.replace(/\s+/g, " ").slice(0, 400));
	const ru = language() === "ru";
	const name = agent === "codex" ? "ChatGPT" : "Claude";
	if (isBillingRejection(e)) return billingMessage(agent, ru);
	if (code === "not-installed") return words(agent).install;
	if (code === "sign-in") return words(agent).connect;
	if (code === "limit") return ru ? `Лимит ${name} исчерпан. Попробуйте чуть позже.` : `${name} has reached its usage limit. Try again later.`;
	if (code === "offline" || code === "timeout") return ru ? `Нет связи с ${name}. Проверьте интернет и отправьте сообщение ещё раз.` : `Can't reach ${name}. Check the internet and send the message again.`;
	if (code === "images-unsupported") return words(agent).noImages;
	if (code === "images-invalid") return words(agent).invalidImages;
	if (code === "account-changed") return words(agent).accountChanged;
	if (/not installed/i.test(raw)) return words(agent).install;
	if (/usage limit|rate limit|limit reached|quota|429|overloaded|529/i.test(raw)) return ru ? `Лимит ${name} исчерпан. Попробуйте чуть позже.` : `${name} has reached its usage limit. Try again later.`;
	if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|offline|socket/i.test(raw)) return ru ? `Нет связи с ${name}. Проверьте интернет и отправьте сообщение ещё раз.` : `Can't reach ${name}. Check the internet and send the message again.`;
	if (/sign ?in|log ?in|auth|401|unauthori[sz]ed/i.test(raw)) return words(agent).connect;
	return ru ? `${name} сейчас не ответил. Отправьте сообщение ещё раз.` : `${name} didn't answer this time. Send the message again.`;
}

function words(agent = "claude") {
	const ru = language() === "ru";
	if (agent === "codex") return ru
		? {
			install: "Установите ChatGPT для Mac и войдите в аккаунт, чтобы запустить Codex.",
			connect: "Войдите в ChatGPT для Codex в настройках Газиява.",
			offline: "Не удалось связаться с ChatGPT. Проверьте подключение к интернету.",
			limit: "Лимит ChatGPT исчерпан. Попробуйте чуть позже.",
			noImages: "Выбранный агент Codex не поддерживает изображения для этой задачи. Выберите другого агента или замените вложения.",
			invalidImages: "Не удалось прочитать одно или несколько обязательных изображений. Замените файл и попробуйте снова.",
			accountChanged: "Выбранный AI-аккаунт изменился во время задачи. Запустите задачу заново.",
			failed: "Codex сейчас не ответил.",
		}
		: {
			install: "Install ChatGPT for Mac and sign in to use Codex.",
			connect: "Connect the ChatGPT account for Codex in Gaziyav settings.",
			offline: "The selected AI service couldn't be reached. Check your internet connection.",
			limit: "The selected AI account has reached its usage limit.",
			noImages: "The selected Codex agent doesn't support images for this visual task. Choose a vision-capable agent or replace the input.",
			invalidImages: "One or more required images couldn't be decoded. Replace the file and try again.",
			accountChanged: "The selected AI account changed mid-task. Start the task again.",
			failed: "Codex didn't answer.",
		};
	return ru
		? {
			install: "Установите приложение Claude (claude.com/download) и войдите в нём — тогда Gaziyav AI заработает.",
			connect: "Подключите Claude: откройте чат справа и нажмите «Подключить».",
			offline: "Не удалось связаться с Claude. Проверьте подключение к интернету.",
			limit: "Лимит Claude исчерпан. Попробуйте чуть позже.",
			noImages: "Выбранная модель или агент не поддерживает изображения для этой задачи. Выберите совместимого агента.",
			invalidImages: "Не удалось прочитать одно или несколько обязательных изображений. Замените файл и попробуйте снова.",
			accountChanged: "Выбранный AI-аккаунт изменился во время задачи. Запустите задачу заново.",
			failed: "Gaziyav AI сейчас не ответил.",
			empty: "Нечего отправить.",
			notReady: "Gaziyav AI ещё запускается.",
		}
		: {
			install: "Install the Claude app (claude.com/download) and sign in there — then Gaziyav AI works.",
			connect: "Connect Claude: open the chat on the right and press Connect.",
			offline: "The selected AI service couldn't be reached. Check your internet connection.",
			limit: "The selected AI account has reached its usage limit.",
			noImages: "The selected agent or model doesn't support images for this visual task. Choose a vision-capable agent.",
			invalidImages: "One or more required images couldn't be decoded. Replace the file and try again.",
			accountChanged: "The selected AI account changed mid-task. Start the task again.",
			failed: "Gaziyav AI didn't answer.",
			empty: "Nothing to send.",
			notReady: "Gaziyav AI is still starting.",
		};
}

/**
 * @param {{ getWindow: () => BrowserWindow | null, origin: string, test: boolean, log: (...a: any[]) => void, language: () => string }} o
 */
function register(o) {
	opts = o;
	readLayout();
	readLook();
	nativeTheme.on("updated", paintView);
	protocol.handle(SCHEME, (req) => {
		let u;
		let rel;
		try {
			u = new URL(req.url);
			rel = decodeURIComponent(u.pathname).replace(/^\/+/, "") || "index.html";
		} catch {
			return new Response("Bad Request", { status: 400 });
		}
		const file = path.resolve(PAGE_DIR, rel);
		if (!file.startsWith(PAGE_DIR + path.sep)) return new Response("", { status: 404 });
		return net.fetch(pathToFileURL(file).href);
	});
	registerPageIpc();
	ipcMain.handle("gaziyav-ai:text", async (event, a) => {
		if (!fromApp(event)) return { ok: false, error: "Refused" };
		return oneShot(a ?? {});
	});
	ipcMain.handle("gaziyav-ai:status", async (event) => {
		if (!fromApp(event)) return null;
		return oneShotStatus();
	});
	setImmediate(place);
}

/** Follows the editor window: its address (a project or the list), its size. */
function attach(win) {
	const again = () => setImmediate(() => {
		if (opts) place();
	});
	win.on("resize", again);
	win.on("enter-full-screen", again);
	win.on("leave-full-screen", again);
	win.on("page-title-updated", again);
	win.webContents.on("did-navigate", again);
	win.webContents.on("did-navigate-in-page", again);
	win.webContents.on("did-finish-load", again);
	win.on("closed", () => {
		docked = false;
		shown = false;
		fullChat = false;
		compactRequested = false;
		if (view && !view.webContents.isDestroyed()) view.webContents.close();
		view = null;
	});
}

module.exports = {
	register,
	attach,
	toggle: () => setOpen(!shown),
	/** the editor's language changed (Settings → General → Language): the chat's words follow it */
	languageChanged: () => tell("gz-chat:language", language()),
	/** the editor's look as the column's tokens (Settings → Themes: the variant, the accent, the glass's tint) */
	lookChanged,
	isOpen: () => shown,
	onOpen: (l) => listeners.add(l),
	busy: () => Boolean(lipc?.isBusy?.()),
	/** the chat page, when it has the keyboard (the Edit menu's commands are then its own) */
	focusedChat: () => (docked && view && !view.webContents.isDestroyed() && view.webContents.isFocused() ? view.webContents : null),
	closeAll: () => lipc?.closeAll?.(),
	selectedAgent: () => layout.agent,
	oneShot,
	oneShotStatus,
	cancelOneShotJob,
	_testing: {
		migrateOldChats,
		validateImageBlocks,
		verifyDecodableImage,
		classifyOneShotError,
		oneShotOn,
		plainError,
		words,
		safeReveal,
		setHost: (h) => { host = h; hostLoading = null; },
		setOpts: (o) => { opts = o; },
		setClock: (fn) => { clockNow = typeof fn === "function" ? fn : () => Date.now(); },
		resetOneShotState: () => { oneShotAsks.clear(); modelOut.clear(); },
	},
};

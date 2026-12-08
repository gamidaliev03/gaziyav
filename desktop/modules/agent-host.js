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
const { app, ipcMain, WebContentsView, shell, dialog, protocol, net, nativeTheme, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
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
let layout = { open: true, width: 400, agent: "claude" };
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
const LOOK_PANE = { dark: "#161618", light: "#e8e8ea" };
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

let merged = false;
function mergeOldChats(dir) {
	if (merged) return;
	merged = true;
	try {
		const mark = path.join(dir, ".merged-1");
		if (fs.existsSync(mark)) return;
		const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
		const outFile = path.join(dir, ".film", "chat", "sessions.json");
		const out = readJson(outFile, {});
		const sessions = new Map((Array.isArray(out.sessions) ? out.sessions : []).filter((x) => x && typeof x.id === "string").map((x) => [x.id, x]));
		let last = typeof out.last === "string" ? out.last : null;
		for (const name of fs.readdirSync(projectsDir())) {
			if (name === "_all") continue;
			const src = path.join(projectsDir(), name);
			if (!fs.statSync(src).isDirectory()) continue;
			const kept = readJson(path.join(src, ".film", "chat", "sessions.json"), {});
			for (const x of Array.isArray(kept.sessions) ? kept.sessions : []) if (x && typeof x.id === "string" && !sessions.has(x.id)) sessions.set(x.id, x);
			// the files of the conversations: turns, logs, pictures, attachments, the agent's own sessions (never overwritten)
			for (const sub of [[".film", "chat", "turns"], [".film", "chat", "agent"], [".film", "logs"], [".film", "refs"], [".film", "attachments"]]) {
				const from = path.join(src, ...sub);
				if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, ...sub), { recursive: true, force: false, errorOnExist: false });
			}
		}
		fs.mkdirSync(path.dirname(outFile), { recursive: true });
		const all = [...sessions.values()].sort((a, b) => String(b.updatedAt ?? b.createdAt ?? "").localeCompare(String(a.updatedAt ?? a.createdAt ?? "")));
		if (!last && all[0]) last = all[0].id;
		fs.writeFileSync(outFile, JSON.stringify({ version: 1, last, sessions: all }));
		fs.writeFileSync(mark, new Date().toISOString());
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
		reveal: (p) => shell.showItemInFolder(p),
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
		if (trusted(event) && typeof p === "string") shell.showItemInFolder(p);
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
/** Pictures sent with a one-shot: [{ data: base64 (PNG / JPEG / WebP / GIF), mime }], at most 6, each at most 8 MB. */
function imageBlocksOf(images) {
	if (!Array.isArray(images)) return [];
	return images
		.filter((i) => i && typeof i.data === "string" && /^image\/(png|jpe?g|webp|gif)$/.test(String(i.mime ?? i.mimeType ?? "")))
		.slice(0, 6)
		.filter((i) => i.data.length <= 11_000_000)
		.map((i) => ({ type: "image", data: i.data.replace(/^data:[^,]+,/, ""), mimeType: String(i.mime ?? i.mimeType).replace("jpg", "jpeg") }));
}

/**
 * `images`: pictures the answer is about (a rendered frame to judge, say), as ACP image blocks after the words.
 * `model`: a word of the model's value or name in the session's own list («haiku» by default; «sonnet», «opus»…).
 */
const cancelledAnswer = () => ({ ok: false, code: "cancelled" });

async function oneShotOn({ agent = "claude", task = "text", prompt = "", system = "", json = false, model = "", images = [], signal } = {}) {
	if (signal?.aborted) return cancelledAnswer();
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
	const started = Date.now();
	const stop = () => session.close();
	signal?.addEventListener("abort", stop, { once: true });
	try {
		const info = await session.start();
		if (signal?.aborted) return cancelledAnswer();
		const want = String(model || (agent === "claude" ? "haiku" : "")).toLowerCase();
		const opt = info.configOptions?.find((o) => o?.category === "model");
		const choice = want ? opt?.options?.find((c) => `${c.value} ${c.name ?? ""}`.toLowerCase().includes(want)) : null;
		if (choice && opt.currentValue !== choice.value) await session.setConfigOption(opt.id, choice.value).catch(() => {});
		if (signal?.aborted) return cancelledAnswer();
		const pictures = info.promptCapabilities?.image === false ? [] : imageBlocksOf(images);
		if (Array.isArray(images) && images.length && !pictures.length) log(`oneshot ${task}: pictures not sent (none readable, or the agent takes none)`);
		await session.prompt([{ type: "text", text: json ? `${text}\n\nAnswer with JSON only.` : text }, ...pictures]);
		log(`oneshot ${task}: ${Date.now() - started} ms${pictures.length ? ` (${pictures.length} picture(s))` : ""} on ${choice?.value ?? opt?.currentValue ?? "?"}`);
		if (!json) return { ok: true, text: said.trim() };
		const m = /[[{][\s\S]*[\]}]/.exec(said);
		try {
			return { ok: true, text: said.trim(), json: JSON.parse(m ? m[0] : said) };
		} catch {
			return { ok: false, error: words().failed, code: "bad-json" };
		}
	} catch (e) {
		if (signal?.aborted) return cancelledAnswer();
		log(`oneshot ${task} failed: ${String(e?.message ?? e).slice(0, 300)}`);
		if (isBillingRejection(e)) return { ok: false, error: billingMessage(agent, language() === "ru"), code: "billing" };
		const m = String(e?.message ?? e);
		const code = e?.code === "not-installed" ? "not-installed" : e?.code === "sign-in" || /sign.?in|log.?in|authenticat|unauthori/i.test(m) ? "sign-in" : /ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|fetch failed|network|offline/i.test(m) ? "offline" : /usage limit|rate.?limit|limit (reached|exceeded)|quota|out of usage|usage credits/i.test(m) ? "limit" : "failed";
		return { ok: false, error: code === "failed" ? words().failed : code === "not-installed" ? words(agent).install : words(agent).connect, code };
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
 * How many times one text job may ask a model. The app asks a failed answer once more and the chain walks to the
 * next model, and every one of those is another ask of a model that costs money: one job gets three asks and no more.
 * The job is named by its own id (the server gives one) or, without it, by what it asks for.
 */
const ONESHOT_ATTEMPTS = 3;
const oneShotAsks = new Map();
function oneShotMayAsk(a) {
	const key = a?.id ? `job:${String(a.id)}` : `ask:${String(a?.task ?? "text")}|${String(a?.prompt ?? "").slice(0, 400)}|${String(a?.system ?? "").slice(0, 200)}|${String(a?.model ?? "")}`;
	const now = Date.now();
	const old = oneShotAsks.get(key);
	const left = old && now - old.at < 120_000 ? old.left : ONESHOT_ATTEMPTS;
	if (left <= 0) return false;
	oneShotAsks.set(key, { left: left - 1, at: now });
	// the map is a help, not a ledger: the old entries are dropped
	if (oneShotAsks.size > 200) for (const [k, v] of oneShotAsks) if (now - v.at > 120_000) oneShotAsks.delete(k);
	return true;
}
async function oneShot(a = {}, agent = layout.agent) {
	if (a.signal?.aborted) return cancelledAnswer();
	if (agent === "codex") {
		if (!oneShotMayAsk(a)) return { ok: false, error: words(agent).failed, code: "failed" };
		return oneShotOn({ ...a, agent, model: "" });
	}
	const want = String(a?.model || "haiku").toLowerCase();
	const at = MODEL_CHAIN.indexOf(want);
	const order = at >= 0 ? MODEL_CHAIN.slice(at) : [want, "sonnet", "haiku"];
	const failed = [];
	let last = null;
	for (let i = 0; i < order.length; i++) {
		if (a.signal?.aborted) return cancelledAnswer();
		const m = order[i];
		if ((modelOut.get(m) ?? 0) > Date.now() && i < order.length - 1) continue;
		// the ceiling of the job: no model is asked when the job may not ask any more
		if (!oneShotMayAsk(a)) return last ?? { ok: false, error: words().failed, code: "failed" };
		const r = await oneShotOn({ ...a, model: m });
		if (r.ok) {
			for (const f of failed) modelOut.set(f, Date.now() + 10 * 60_000);
			if (failed.length) log(`oneshot: ${failed.join(", ")} did not answer, ${m} did`);
			return r;
		}
		last = r;
		if (!["failed", "limit"].includes(r.code)) return r; // not installed, signed out, offline, empty, bad JSON: another model does not help
		failed.push(m);
	}
	return last;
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
	if (code === "not-installed" || /not installed/i.test(raw)) return words(agent).install;
	if (code === "sign-in" || /sign ?in|log ?in|auth|401|unauthori[sz]ed/i.test(raw)) return words(agent).connect;
	if (/usage limit|rate limit|limit reached|quota|429|overloaded|529/i.test(raw)) return ru ? `Лимит ${name} исчерпан. Попробуйте чуть позже.` : `${name} has reached its usage limit. Try again later.`;
	if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|offline|socket/i.test(raw)) return ru ? `Нет связи с ${name}. Проверьте интернет и отправьте сообщение ещё раз.` : `Can't reach ${name}. Check the internet and send the message again.`;
	return ru ? `${name} сейчас не ответил. Отправьте сообщение ещё раз.` : `${name} didn't answer this time. Send the message again.`;
}

function words(agent = "claude") {
	const ru = language() === "ru";
	if (agent === "codex") return ru
		? { install: "Установите ChatGPT для Mac и войдите в аккаунт, чтобы запустить Codex.", connect: "Войдите в ChatGPT для Codex в настройках Газиява.", failed: "Codex сейчас не ответил." }
		: { install: "Install ChatGPT for Mac and sign in to use Codex.", connect: "Connect the ChatGPT account for Codex in Gaziyav settings.", failed: "Codex didn't answer." };
	return ru
		? { install: "Установите приложение Claude (claude.com/download) и войдите в нём — тогда Gaziyav AI заработает.", connect: "Подключите Claude: откройте чат справа и нажмите «Подключить».", failed: "Gaziyav AI сейчас не ответил.", empty: "Нечего отправить.", notReady: "Gaziyav AI ещё запускается." }
		: { install: "Install the Claude app (claude.com/download) and sign in there — then Gaziyav AI works.", connect: "Connect Claude: open the chat on the right and press Connect.", failed: "Gaziyav AI didn't answer.", empty: "Nothing to send.", notReady: "Gaziyav AI is still starting." };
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
		const u = new URL(req.url);
		const rel = decodeURIComponent(u.pathname).replace(/^\/+/, "") || "index.html";
		const file = path.resolve(PAGE_DIR, rel);
		if (!file.startsWith(PAGE_DIR + path.sep)) return new Response("", { status: 404 });
		return net.fetch(pathToFileURL(file).href);
	});
	registerPageIpc();
	ipcMain.handle("gaziyav-ai:text", async (event, a) => oneShot(a ?? {}));
	ipcMain.handle("gaziyav-ai:status", async () => oneShotStatus());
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
};

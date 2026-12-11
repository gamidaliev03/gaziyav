// Gaziyav: the video editor as a Mac app.
// The Next.js server runs in a utility process on a fixed local port (projects live in the
// browser storage of that origin, so the port must never change), and the window shows the editor.
const {
	app,
	BrowserWindow,
	Menu,
	Notification,
	dialog,
	ipcMain,
	nativeImage,
	nativeTheme,
	powerSaveBlocker,
	safeStorage,
	screen,
	session,
	ShareMenu,
	shell,
	utilityProcess,
} = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const url = require("node:url");
const { spawnSync } = require("node:child_process");

// Self-tests run a hidden copy with its own port and data folder, so they never touch real projects.
const TEST = process.env.STUDIO_TEST === "1";
// Share recipes wait up to 15 min for a site's upload; the tests use stand-in sites, so there a step waits 30 s at most.
const stepLimit = (ms) => (TEST ? Math.min(ms, 30000) : ms);
// Developer extras (reload, devtools) only when explicitly asked for.
const DEV = process.env.STUDIO_DEV === "1" || TEST;
const IS_MAC = process.platform === "darwin";
const { EDITION, FAMILY, WORKSPACE, EDITOR_PORT, DATA_NAME } = require("./modules/edition");
const sealed = require("./modules/seal").make({ userData: () => app.getPath("userData"), test: TEST, safeStorage });
const PORT = TEST ? Number(process.env.STUDIO_PORT || 3590) : EDITOR_PORT;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const START_TIMEOUT_MS = 30_000;

// ---------- Name, data folder, one-time migration (distribution) ----------
const workspace = require("./modules/no-space");
const vpn = workspace.network;
const reaper = require("./modules/reaper");
const exportIpc = require("./modules/export-ipc");
const jobsJournal = require("./modules/jobs-journal");
const { interruptedJobs, reportInterrupted } = require("./modules/recovery-jobs");
const { createCloseGuard } = require("./modules/close-guard");
// The Claude chat column beside the editor (OpenFilm's chat and agent host, MIT): its own page and view, loaded lazily.
const agentHost = require("./modules/agent-host");
// A second display: what it is, its mode («Монтаж», «Монитор», «Цвет»…), the windows on it (modules/displays.js).
const displays = require("./modules/displays");

// Everything the app keeps lives in ~/Library/Application Support/Gaziyav: the browser profile (projects in
// IndexedDB/OPFS of http://127.0.0.1:47831 — the port never changes), settings, working files and models.
const APP_NAME = "Gaziyav";
app.setName(APP_NAME);
// The UI is English: Chromium's own strings (dialogs, context menus, form validation) follow it
// instead of the Mac's system language.
app.commandLine.appendSwitch("lang", "en-US");
// The GPU process lost a third time: Chromium would end the whole app on purpose (its crash limit). The app stays;
// the page reloads and says what happened (the handler below). IDEAL reliable, audit #20.
app.commandLine.appendSwitch("disable-gpu-process-crash-limit");
// Self-tests of the first-run import point appData at a stand-in (Electron's appData ignores HOME); a test copy never
// imports into (or out of) the user's real folders.
if (TEST && process.env.STUDIO_APPDATA) app.setPath("appData", process.env.STUDIO_APPDATA);
// folder itself, as before.
const SUPPORT_DIR = TEST && process.env.STUDIO_USER_DATA ? process.env.STUDIO_USER_DATA : path.join(app.getPath("appData"), DATA_NAME);
const space = workspace.boot({ support: SUPPORT_DIR, test: TEST });
app.setPath("userData", space.userData);
// A configured VPN holds from the first moment: Chromium's default proxy is a black hole until each session is pointed
if (space.mode !== "locked") vpn.boot();
// No DNS prefetching in any page: Electron resolves a site's <link rel="dns-prefetch"> (and http pages' links) with
app.commandLine.appendSwitch("blink-settings", "dnsPrefetchingEnabled=false");
// A test copy only ever sees Chromium's fake camera and microphone (voice-over, the family's calls): never the real ones.
if (TEST) for (const s of ["use-fake-device-for-media-stream", "use-fake-ui-for-media-stream"]) app.commandLine.appendSwitch(s);
// A test copy never touches the Mac's keychain (its own seal is off in tests too): no password window, ever.
if (TEST) app.commandLine.appendSwitch("use-mock-keychain");
// Local crash dumps only (nothing is uploaded): lets us diagnose renderer/GPU crashes. A dump is a copy of the crashed
// process's memory (open projects, pages, keys): it is written inside the space only — the locked shell (whose memory
// holds the password being typed, the volume key while it opens) writes none.
if (space.mode !== "locked") {
	app.setPath("crashDumps", path.join(app.getPath("userData"), "Crashpad"));
	require("electron").crashReporter.start({ productName: APP_NAME, uploadToServer: false });
	require("./modules/diagnostics").register({ fromApp }); // the flight recorder: <userData>/Diagnostics, local only
}

if (!app.requestSingleInstanceLock()) {
	app.quit();
	process.exit(0);
}

let server = null;
let mainWindow = null;
let quitting = false;
let serverReady = false;

// What the self-tests can look at (only in test mode).
const testState = { notifications: [], progress: [], contextMenus: [], menuResults: [], shared: [] };
if (TEST) {
	globalThis.__studioTest = {
		state: testState,
		get window() {
			return mainWindow;
		},
		Menu,
		clickMenu: (id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.click(),
	};
}

// The menu bar for the self-tests (des2 D3: every item acts or is disabled): the bundle refuses --inspect, so the
// page asks here — in test mode only.
if (TEST) {
	let kept = null;
	ipcMain.handle("gaziyav:test-menu", (_event, op, id) => {
		const menu = Menu.getApplicationMenu();
		if (op === "list") {
			const out = [];
			const walk = (m, pre) => {
				for (const i of m.items) {
					if (i.type === "separator") continue;
					if (i.submenu) walk(i.submenu, `${pre}${i.label} › `);
					else out.push({ path: pre + i.label, id: i.id || "", role: i.role || "", enabled: i.enabled, visible: i.visible, accel: i.accelerator || (i.role === "close" ? "CmdOrCtrl+W" : i.role === "quit" ? "CmdOrCtrl+Q" : i.role === "hide" ? "CmdOrCtrl+H" : i.role === "minimize" ? "CmdOrCtrl+M" : "") });
				}
			};
			if (menu) walk(menu, "");
			return out;
		}
		if (op === "click") return (menu?.getMenuItemById(id)?.click(), true);
		if (op === "close-window-now") return (mainWindow?.close(), true);
		// perfb: the memory signal through its real channel (main → studio:memory-pressure → the page), never the system's
		if (op === "memory-pressure") return (memoryPressure(id), true);
		// (Electron's main-process clipboard here has fewer readers than documented: each one is asked for only if it is
		// there; what cannot be put back makes the test leave the clipboard alone — «safe» says which)
		const { clipboard } = require("electron");
		const has = (name) => typeof clipboard?.[name] === "function";
		if (op === "clipboard-save") {
			const formats = has("availableFormats") ? clipboard.availableFormats() : null;
			const text = has("readText") ? clipboard.readText() : null;
			const onlyText = Array.isArray(formats) && formats.every((f) => /^text\/plain/.test(f));
			kept = { text, safe: text !== null && has("writeText") && (onlyText || (Array.isArray(formats) && formats.length === 0)) };
			return kept.safe;
		}
		if (op === "clipboard-text") return has("readText") ? clipboard.readText() : null;
		// (only between a clipboard-save that said «safe» and its restore: the Mac's clipboard is put back after the step)
		if (op === "clipboard-set" && kept?.safe) return (clipboard.writeText(id), true);
		if (op === "clipboard-restore" && kept) {
			if (kept.safe) clipboard.writeText(kept.text ?? "");
			kept = null;
			return true;
		}
		return false;
	});
}

// ---------- Crash log ----------
// (server errors and exits, renderer/GPU process deaths, hangs, page errors and panel crashes), so a
// crash the user saw can be diagnosed afterwards. Two files of at most 2 MB each, nothing leaves the Mac.
let logFile = null;
// The pipes the app was started with (a test's node, a terminal) can close under it. A write into a closed pipe raised
// EPIPE as an uncaught exception, whose own log line wrote into the same pipe again: an orphaned test app spun a core
// for hours and filled its log (polish, 11.11). A broken pipe is written to no more; a test app whose parent is gone quits.
let stdioGone = false;
function onStdioError(error) {
	if (error?.code !== "EPIPE" && error?.code !== "ERR_STREAM_DESTROYED") return;
	if (stdioGone) return;
	stdioGone = true;
	if (TEST) setImmediate(() => app.quit());
}
process.stdout?.on?.("error", onStdioError);
process.stderr?.on?.("error", onStdioError);
function studioLog(...parts) {
	const line = `${new Date().toISOString()} ${parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ")}\n`;
	if (TEST && !stdioGone) {
		try {
			process.stderr.write(`[log] ${line}`);
		} catch (error) {
			onStdioError(error);
		}
	}
	try {
		if (!logFile) {
			const dir = path.join(app.getPath("userData"), "logs");
			fs.mkdirSync(dir, { recursive: true });
			logFile = path.join(dir, "studio.log");
		}
		try {
			if (fs.statSync(logFile).size > 2_000_000) fs.renameSync(logFile, logFile.replace(/\.log$/, ".1.log"));
		} catch {}
		fs.appendFileSync(logFile, line);
	} catch {}
}
process.on("uncaughtException", (error) => {
	// a closed stdout / stderr is not a crash to log (logging it wrote into the closed pipe again, for ever)
	if (error?.code === "EPIPE") return onStdioError(error);
	studioLog("[main] uncaught", String(error?.stack ?? error));
});
process.on("unhandledRejection", (reason) => studioLog("[main] unhandled rejection", String(reason?.stack ?? reason)));

// ---------- Preferences (theme, window size) ----------

function prefsFile() {
	return path.join(app.getPath("userData"), "shell-prefs.json");
}
let prefs = {};
let savedPrefs = "";
function loadPrefs() {
	try {
		const raw = JSON.parse(fs.readFileSync(prefsFile(), "utf8"));
		prefs = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
		savedPrefs = JSON.stringify(prefs);
	} catch {
		prefs = {};
		savedPrefs = "";
	}
}
function savePrefs() {
	const value = JSON.stringify(prefs);
	if (value === savedPrefs) return;
	const file = prefsFile();
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(`${file}.tmp`, value, { mode: 0o600 });
		fs.renameSync(`${file}.tmp`, file);
		savedPrefs = value;
	} catch {}
}

// Video editors are dark by default; the user can switch in «Вид → Оформление».
function applyTheme() {
	const theme = ["dark", "light", "system"].includes(prefs.theme) ? prefs.theme : "dark";
	nativeTheme.themeSource = theme;
	return theme;
}
function themeBackground() {
	// the glass room of each variant (themes/families.ts): no white flash before a light page paints
	return nativeTheme.shouldUseDarkColors ? "#07090d" : "#e9edf6";
}

function savedBounds() {
	const b = prefs.bounds;
	if (!b || ![b.x, b.y, b.width, b.height].every(Number.isSafeInteger) || b.width <= 0 || b.height <= 0) return null;
	const clamped = { ...b, width: Math.max(720, b.width), height: Math.max(600, b.height) };
	const area = screen.getDisplayMatching(clamped).workArea;
	const visible =
		clamped.x + 100 < area.x + area.width && clamped.y + 50 < area.y + area.height && clamped.x + clamped.width > area.x + 100 && clamped.y >= area.y - 10;
	return visible ? clamped : { width: clamped.width, height: clamped.height };
}

// ---------- Editor server ----------

// In the packaged app the server sits in Resources/web; while developing, point WEB_DIR at the standalone build.
function webDir() {
	if (process.env.WEB_DIR) return process.env.WEB_DIR;
	return path.join(process.resourcesPath, "web");
}

function serverEnv() {
	// Website-only services (accounts, blog, feedback) are not part of the app: their settings stay unset.
	return {
		...process.env,
		NODE_ENV: "production",
		PORT: String(PORT),
		HOSTNAME: "127.0.0.1",
		NEXT_TELEMETRY_DISABLED: "1",
		NEXT_PUBLIC_SITE_URL: ORIGIN,
		STUDIO_DATA_DIR: path.join(app.getPath("userData"), "Studio"),
		STUDIO_SUPPORT_DIR: app.getPath("userData"),
		STUDIO_BIN_DIR: path.join(process.resourcesPath, "bin"),
		STUDIO_VERSION: app.getVersion(),
		MODAL_BACKEND_DIR: process.env.MODAL_BACKEND_DIR || path.join(process.resourcesPath, "modal-backend"),
		MODAL_PYTHON: process.env.MODAL_PYTHON || path.join(process.resourcesPath, "modal-runtime", "bin", "python3"),
		MODAL_PYTHON_PACKAGES: process.env.MODAL_PYTHON_PACKAGES || path.join(process.resourcesPath, "modal-python-packages"),
		PYTHONDONTWRITEBYTECODE: "1",
		PYTHONPYCACHEPREFIX: path.join(app.getPath("userData"), "Cache", "modal-python"),
		// The app's own tools first: opened from the Dock the PATH is only /usr/bin:/bin…, and the AI helpers' audio
		// loaders look for ffmpeg there («ffmpeg not found» stopped every voice-over). Tests launched from a terminal
		// had Homebrew's ffmpeg and never saw it.
		PATH: [path.join(process.resourcesPath, "bin"), process.env.PATH].filter(Boolean).join(path.delimiter),
		STUDIO_DOWNLOADS_DIR: workspace.downloadsDir({ make: false }),
		...vpn.serverEnv(),
	};
}

// What is on our port: the editor server itself (its /api/health answers «OK»), another program (it answers
// something else — the DevTools endpoint of a test copy, for one), or nothing at all.
function portState() {
	return new Promise((resolve) => {
		const req = http.get(`${ORIGIN}/api/health`, (res) => {
			let body = "";
			res.setEncoding("utf8");
			res.on("data", (chunk) => { body += chunk; });
			res.on("end", () => {
				res.resume();
				resolve(res.statusCode === 200 && body.trim() === "OK" ? "ours" : "other");
			});
		});
		// Nothing listens here (the usual case). A slow answer is not an answer: the server starts anyway and says
		// what is wrong if it cannot bind the port.
		req.on("error", () => resolve("none"));
		req.setTimeout(1000, () => {
			req.destroy();
			resolve("none");
		});
	});
}

// The editor server itself is up — not just any program that happens to answer on the port.
async function ping() {
	return (await portState()) === "ours";
}

// The built-in server crashed while the app was running: restart it (3 tries per minute) and reload the windows,
// which reopen the project from their own storage. Only if that keeps failing, ask (never a blocking error box).
const restarts = [];
let recovering = false;
async function recoverServer(code) {
	if (recovering) return;
	recovering = true;
	serverReady = false;
	try {
		const now = Date.now();
		while (restarts.length && now - restarts[0] > 60_000) restarts.shift();
		if (restarts.length < 3) {
			restarts.push(now);
			try {
				await startServer();
				if (quitting) return;
				serverReady = true;
				studioLog(`[server] restarted after exit code ${code}`);
				// the new engine knows nothing of the heat of the Mac: it is told the level that is now
				if (thermalLevel) publishThermal(thermalLevel);
				for (const win of editorWindows()) reloadTelling(win, "server");
				return;
			} catch (error) {
				studioLog("[server] restart failed", String(error?.message ?? error).slice(0, 3000));
			}
		}
		if (quitting) return;
		const { response } = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
			type: "error",
			message: "The editor stopped",
			detail: "Gaziyav couldn't restart its editor engine. Your projects are saved. Restart the app to continue.",
			buttons: ["Restart Gaziyav", "Quit"],
			defaultId: 0,
			cancelId: 1,
		});
		quitting = true;
		if (response === 0) app.relaunch();
		app.quit();
	} finally {
		recovering = false;
	}
}

async function startServer() {
	const state = await portState();
	if (state === "ours") {
		throw new Error(
			`Port ${PORT} is held by another Gaziyav editor server (a second copy of the app?). Quit it and open the app again.`,
		);
	}
	if (state === "other") {
		throw new Error(
			`Port ${PORT} is used by another program. Quit it and open the app again.`,
		);
	}
	const dir = webDir();
	const entry = path.join(dir, "apps", "web", "server.js");
	if (!fs.existsSync(entry)) {
		throw new Error(`Editor server not found: ${entry}. Reinstall the app.`);
	}

	const log = [];
	server = utilityProcess.fork(entry, [], {
		cwd: path.dirname(entry),
		env: serverEnv(),
		stdio: "pipe",
		serviceName: "Gaziyav server",
	});
	vpn.attachServer?.(server);
	require("./modules/provider-keys").attachServer(server, { fromApp, test: TEST });
	// the own card (rented GPU): quit / sleep / wake hand-off and the power-save blocker while its jobs run (modules/own-gpu.js)
	require("./modules/own-gpu").attachServer(server, { origin: ORIGIN, test: TEST, log: studioLog });
	// Text tools use the same selected assistant as the editing sidebar.
	try {
		require("./modules/providers-ai-text").attachServer(server, {
			selectedAgent: agentHost.selectedAgent,
			text: agentHost.oneShot,
			status: agentHost.oneShotStatus,
			language: () => menuCode(),
		});
	} catch {}
	// The fal.ai key goes to the server as a message (never in its environment, never in a file in clear).
	server.on("message", (m) => {
		if (m?.type === "fal-key-request") sendFalKey();
		if (m?.type === "late-key-request") sendLateKey();
		if (m?.type === "late-key-checked") lateChecks.get(m.id)?.(m);
	});
	sendFalKey();
	sendLateKey();
	const keep = (chunk) => {
		log.push(chunk.toString());
		if (log.length > 200) log.shift();
	};
	server.stdout?.on("data", keep);
	server.stderr?.on("data", keep);
	// Server errors (stderr, and stdout lines that look like errors) go to the crash log.
	server.stderr?.on("data", (chunk) => studioLog("[server]", chunk.toString().trimEnd().slice(0, 4000)));
	server.stdout?.on("data", (chunk) => {
		const text = chunk.toString();
		if (/error|⨯|unhandled|exception|fatal/i.test(text)) studioLog("[server]", text.trimEnd().slice(0, 4000));
	});
	let exited = null;
	let up = false;
	server.on("exit", (code) => {
		exited = code;
		server = null;
		// a normal quit is one short line; a real failure keeps the server's last words
		if (quitting) studioLog(`[server] stopped (quit, code ${code})`);
		else studioLog(`[server] exited with code ${code}`, log.slice(-15).join("").slice(-3000));
		// A crash while running is recovered quietly; a failed start is reported by the caller.
		if (!quitting && up) recoverServer(code);
		// what the dead server had started (a render's Chrome, ffmpeg, a helper) is orphaned now: it goes at once
		setTimeout(() => reaper.sweep("after the server exited"), 1500).unref?.();
	});

	const started = Date.now();
	while (Date.now() - started < START_TIMEOUT_MS) {
		if (exited !== null) {
			throw new Error(`The editor server did not start (code ${exited}).\n\n${log.slice(-15).join("")}`);
		}
		if (await ping()) {
			up = true;
			return;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`The editor server did not respond within ${START_TIMEOUT_MS / 1000} s.\n\n${log.slice(-15).join("")}`);
}

/** Shown the moment the app opens, while the editor's server starts (a cold start takes a few seconds). */
function splashURL() {
	const dark = nativeTheme.shouldUseDarkColors;
	// The mark: «Крыло» — three feathers (the same drawing as the app's icon, make_icon.swift, and the page's KryloMark).
	const feathers = [
		'<defs><linearGradient id="a" x2="1"><stop offset="0" stop-color="#585c66"/><stop offset="1" stop-color="#8b909b"/></linearGradient>',
		'<linearGradient id="b" x2="1"><stop offset="0" stop-color="#cfc9bd"/><stop offset="1" stop-color="#f6f3ec"/></linearGradient>',
		'<linearGradient id="c" x2="1"><stop offset="0" stop-color="#ff6f2c"/><stop offset="1" stop-color="#ffd98a"/></linearGradient>',
		'<radialGradient id="g"><stop offset="0" stop-color="#ff8a2b" stop-opacity=".32"/><stop offset="1" stop-color="#ff8a2b" stop-opacity="0"/></radialGradient></defs>',
		'<ellipse cx="262" cy="318" rx="170" ry="70" fill="url(#g)"/>',
		'<g stroke="#15171b" stroke-width="9" paint-order="stroke">',
		'<rect x="116" y="294" width="168" height="50" rx="25" fill="url(#a)" transform="rotate(-68 141 319)"/>',
		'<rect x="116" y="294" width="214" height="50" rx="25" fill="url(#b)" transform="rotate(-37 141 319)"/>',
		'<rect x="116" y="294" width="262" height="50" rx="25" fill="url(#c)" transform="rotate(-6 141 319)"/></g>',
	].join("");
	const html = `<!doctype html><meta charset="utf-8"><title>Gaziyav</title><style>
html,body{margin:0;height:100%;background:${themeBackground()};-webkit-app-region:drag;cursor:default}
body{display:grid;place-items:center}
svg{width:64px;height:64px;animation:p 1.6s ease-in-out infinite}
@keyframes p{0%,100%{opacity:.55;transform:scale(.96)}50%{opacity:1;transform:scale(1)}}
@media (prefers-reduced-motion:reduce){svg{animation:none}}
</style><svg viewBox="92 118 340 262">${feathers}</svg>`;
	return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function isInternal(url) {
	return url.startsWith(`${ORIGIN}/`) || url === ORIGIN;
}

// ---------- Window ----------

// ---------- Freeze watchdog ----------
// Every second the editor page is asked a cheap question (where it is, what runs). An answer later than 2 s is a
// freeze the user felt: one line with its length and what was running goes to the log (test/mcp-log-digest.py lists
// them), and one more while a freeze passes 10 s (a page that never comes back still leaves its line). The app itself
// standing still (a sleeping Mac, SIGSTOP) is not the page's freeze: it is told apart by the main process's own clock.
const FREEZE_MS = Number(process.env.STUDIO_TEST_FREEZE_MS) || 2000;
const PAGE_STATE = `(() => { try { const all = (window.__studioJobs?.store.getState().jobs || []).filter((j) => j.status === "running"); const jobs = all.map((j) => j.id + (j.progress ? " " + Math.round(j.progress * (j.progress <= 1 ? 100 : 1)) + "%" : "")); const ed = window.__studioBridge?.editor?.(); const playing = ed?.playback?.getIsPlaying?.() ? "playing" : ""; return { s: [location.pathname.replace(/\\/editor\\/[^/]+/, "/editor"), jobs.length ? "jobs: " + jobs.join(", ") : "", playing, document.hidden ? "hidden" : ""].filter(Boolean).join(" · "), j: all.map((j) => ({ id: j.id, kind: j.kind, title: j.title, durable: Boolean(j.resume?.type) })) }; } catch (e) { return { s: location.pathname, j: [] }; } })()`;
function watchFreezes(win) {
	const wc = win.webContents;
	let generation = 0;
	let pending = 0;
	let warned = false;
	let lastState = "";
	let lastTick = Date.now();
	let stood = 0;
	const bump = () => {
		generation++;
		pending = 0;
		warned = false;
	};
	wc.on("did-start-loading", bump);
	wc.on("render-process-gone", bump);
	const timer = setInterval(() => {
		const now = Date.now();
		// this timer runs every second: a gap of seconds is the whole app standing still
		if (now - lastTick > 2500) {
			const gap = now - lastTick - 1000;
			stood += gap;
			studioLog(`[sleep] the app stood still for ${(gap / 1000).toFixed(0)} s (the Mac slept or the app was stopped)`);
		}
		lastTick = now;
		if (win.isDestroyed()) return clearInterval(timer);
		if (pending) {
			if (!warned && now - pending - (stood - pendingStood) > 10000) {
				warned = true;
				studioLog(`[hang] the editor window has not answered for 10 s · ${lastState || "?"}`);
			}
			return;
		}
		if (wc.isLoading() || wc.isCrashed()) return;
		const gen = generation;
		const sent = Date.now();
		pending = sent;
		pendingStood = stood;
		wc.executeJavaScript(PAGE_STATE, false)
			.then((answer) => {
				if (gen !== generation) return;
				const state = String(answer?.s ?? "");
				win.__gzRunningJobs = Array.isArray(answer?.j) ? answer.j : [];
				const ms = Date.now() - sent - (stood - pendingStood);
				pending = 0;
				warned = false;
				if (ms > FREEZE_MS) studioLog(`[hang] the editor window froze for ${(ms / 1000).toFixed(1)} s · ${lastState || "?"}${state && state !== lastState ? ` → ${state}` : ""}`);
				lastState = String(state ?? "");
			})
			.catch(() => {
				if (gen === generation) pending = 0;
			});
	}, 1000);
	let pendingStood = 0;
	timer.unref?.();
	win.on("closed", () => clearInterval(timer));
}

// A reload (the server, the graphics process or the page itself restarted) ends what the page was doing: those jobs
// are not left to vanish — after the reload each one says it stopped and why (the page's job list, localised here).
const RELOAD_WHY = {
	server: ["Gaziyav's engine restarted while this ran. Start it again.", "Движок Gaziyav перезапустился, пока это шло. Запустите ещё раз."],
	gpu: ["The graphics process restarted while this ran. Start it again.", "Графический процесс перезапустился, пока это шло. Запустите ещё раз."],
	gpuRepeat: ["The graphics process stopped several times in a minute. Gaziyav stays open; if the preview stays blank, restart Gaziyav.", "Графический процесс упал несколько раз за минуту. Газияв работает дальше; если просмотр пустой — перезапустите Газияв."],
	page: ["The editor reloaded after a crash while this ran. Start it again.", "Редактор перезагрузился после сбоя, пока это шло. Запустите ещё раз."],
};
/**
 * The windows of the editor itself: its own pages (the app's origin). A Share window, a sign-in window and the windows
 * of the second display (their content the editor writes into them) are not the editor and must not be reloaded with it.
 */
function editorWindows() {
	return BrowserWindow.getAllWindows().filter((win) => {
		if (win.isDestroyed()) return false;
		if (win === mainWindow) return true;
		return isInternal(win.webContents.getURL() ?? "");
	});
}
const pendingReloads = new WeakMap();
async function reloadTelling(win, why) {
	if (quitting || win.isDestroyed()) return;
	const current = pendingReloads.get(win);
	if (current && (why === "server" || current.why !== "server")) return;
	const attempt = { why };
	pendingReloads.set(win, attempt);

	// The renderer can finish an export with the replacement server. The heartbeat provides the last confirmed
	// status so a slow renderer response is never mistaken for a finished export.
	if (why === "server" && (win.__gzRunningJobs || []).some((job) => job?.id === "export")) {
		studioLog("[studio] the server restarted during an export: the page reloads after it");
		do {
			await new Promise((resolve) => setTimeout(resolve, 2000));
			if (quitting || win.isDestroyed() || pendingReloads.get(win) !== attempt) return;
		} while ((win.__gzRunningJobs || []).some((job) => job?.id === "export"));
	}
	const lost = interruptedJobs(win.__gzRunningJobs || []);
	win.__gzRunningJobs = [];
	// the graphics process keeps dying: one line says so even when nothing ran
	if (why === "gpu" && gpuLosses.length >= 3) lost.push({ id: "gpu-lost", kind: "other", title: menuLang() === "ru" ? "Графика" : "Graphics", repeat: true });
	const wc = win.webContents;
	// Register before starting navigation. Release the gate on either load outcome so a later crash can recover.
	const clearAttempt = () => {
		wc.removeListener("did-stop-loading", clearAttempt);
		if (pendingReloads.get(win) === attempt) pendingReloads.delete(win);
	};
	wc.once("did-stop-loading", clearAttempt);
	if (lost.length) {
		studioLog(`[studio] reloaded (${why}) during: ${lost.map((j) => j.id).join(", ")}`);
		const locale = menuLang() === "ru" ? 1 : 0;
		const args = JSON.stringify([lost, RELOAD_WHY[why][locale], RELOAD_WHY.gpuRepeat[locale]]);
		const report = async () => {
			for (let i = 0; i < 40 && !win.isDestroyed(); i++) {
				const ok = await wc.executeJavaScript(`(${reportInterrupted.toString()})(window.__studioJobs, ...${args})`).catch(() => false);
				if (ok) return;
				await new Promise((resolve) => setTimeout(resolve, 500));
			}
		};
		wc.once("did-finish-load", report);
		wc.once("did-stop-loading", () => wc.removeListener("did-finish-load", report));
	}
	wc.reload();
}

function createWindow() {
	const bounds = savedBounds();
	mainWindow = new BrowserWindow({
		width: 1440,
		height: 900,
		...(bounds ?? {}),
		minWidth: 720,
		minHeight: 600,
		title: "Gaziyav",
		backgroundColor: themeBackground(),
		show: false,
		// Traffic lights sit inside the editor header; the page leaves room for them.
		titleBarStyle: IS_MAC ? "hiddenInset" : "default",
		trafficLightPosition: { x: 14, y: 11 }, // CapCut 9.5: the window buttons centred in a 36 px title bar
		webPreferences: {
			preload: path.join(__dirname, "preload.js"),
			contextIsolation: true,
			sandbox: true,
			spellcheck: false,
			backgroundThrottling: false,
			// Cache compiled editor JS from the first run on (faster editor start).
			v8CacheOptions: "bypassHeatCheck",
			// Previews (link dialog, sounds, clips) start with sound as soon as Play is pressed.
			autoplayPolicy: "no-user-gesture-required",
			additionalArguments: [],
		},
	});
	if (prefs.maximized) mainWindow.maximize();
	const win = mainWindow;
	const wc = win.webContents;
	// Only the initial splash is known to have no editor state. The server may
	// become unavailable again after editing, so serverReady is not a close gate.
	let editorNavigationStarted = false;
	wc.on("did-start-navigation", (details, url, _inPlace, isMainFrame) => {
		const target = details.url ?? url;
		if ((details.isMainFrame ?? isMainFrame) && typeof target === "string" && isInternal(target)) editorNavigationStarted = true;
	});
	watchFreezes(win);
	agentHost.attach(win); // the chat column follows this window (its project, its size)
	displays.attach(win); // which display is the main one follows this window (modules/displays.js)
	let shown = false;
	// Tests run hidden; STUDIO_TEST_SHOW=1 shows the window without focus (real frames for performance runs).
	const showInTest = TEST && process.env.STUDIO_TEST_SHOW === "1";
	const show = () => {
		if (shown || (TEST && !showInTest) || win.isDestroyed()) return;
		shown = true;
		if (showInTest) {
			win.showInactive();
			// A visible test window takes no real pointer (tlc C1c): the OS's own moves at the real cursor's place were mixed
			// into the test's CDP input (a move with no button ended a trim there) and the owner's clicks could land in it.
			// CDP input still reaches the page.
			win.setIgnoreMouseEvents(true);
			// lane's window steps aside from the others by its debug port instead of all lying on one spot.
			const lane = (Number(process.env.STUDIO_DEBUG_PORT) || 0) % 16;
			try { win.setPosition(16 + lane * 52, 30 + lane * 24); } catch {}
		} else win.show();
	};
	win.once("ready-to-show", show);
	wc.on("did-finish-load", () => {
		if (isInternal(wc.getURL())) show();
		// The menu bar's shortcuts follow this page's keymap from now on (WATCH_MENU_KEYS: sent again when it changes).
		if (isInternal(wc.getURL())) wc.executeJavaScript(WATCH_MENU_KEYS).catch(() => {});
		// Pinch never zooms the whole UI (the timeline gets its own ctrl+wheel zoom events).
		wc.setVisualZoomLevelLimits(1, 1).catch(() => {});
		wc.setZoomLevel(0);
		markFullscreen();
	});
	win.on("closed", () => {
		if (mainWindow === win) mainWindow = null;
		letMacSleep();
	});

	// A crashed or hung editor must never leave a blank or frozen window. The project is
	// autosaved, so reloading the page brings the user back to it.
	let restartingRenderer = false;
	let lastRendererCrash = 0;
	const reloadEditor = () => {
		if (win.isDestroyed()) return;
		restartingRenderer = false;
		reloadTelling(win, "page");
	};
	// Page errors, panel crashes ("[panel:…] crashed") and route crashes land in the crash log too.
	wc.on("console-message", (...args) => {
		const e = args[0];
		const level = typeof args[1] === "number" ? ["verbose", "info", "warning", "error"][args[1]] : e?.level;
		const message = typeof args[2] === "string" ? args[2] : e?.message;
		if (level !== "error" || !message) return;
		studioLog("[page]", String(message).slice(0, 3000), e?.sourceId ? `(${String(e.sourceId).split("/").pop()}:${e.lineNumber})` : "");
	});
	wc.on("render-process-gone", (_event, details) => {
		letMacSleep();
		console.error(`[studio] editor process gone: ${details.reason} (exit code ${details.exitCode})`);
		studioLog(`[studio] editor process gone: ${details.reason} (exit code ${details.exitCode}) at ${wc.getURL()}`);
		if (details.reason === "clean-exit" || win.isDestroyed() || quitting) return;
		pendingReloads.delete(win);
		if (restartingRenderer || TEST) return reloadEditor();
		const repeated = Date.now() - lastRendererCrash < 20000;
		lastRendererCrash = Date.now();
		dialog
			.showMessageBox(win, {
				type: "error",
				message: "The editor stopped unexpectedly",
				detail: repeated
					? "It happened again right after reloading. Your project is saved; try closing heavy effects or restarting the app."
					: details.reason === "oom"
						? "It ran out of memory. Your project is saved and the editor will reload."
						: "Your project is saved and the editor will reload.",
				buttons: ["Reload"],
			})
			.catch(() => {})
			.finally(reloadEditor);
	});
	let unresponsiveDialogOpen = false;
	wc.on("responsive", () => studioLog("[studio] editor responds again"));
	wc.on("unresponsive", () => {
		console.error("[studio] editor is not responding");
		studioLog(`[studio] editor is not responding at ${wc.getURL()}`);
		if (TEST || unresponsiveDialogOpen || win.isDestroyed()) return;
		unresponsiveDialogOpen = true;
		dialog
			.showMessageBox(win, {
				type: "warning",
				message: "The editor is not responding",
				detail: "You can wait, or reload the editor. Your project is saved automatically.",
				buttons: ["Wait", "Reload"],
				defaultId: 0,
				cancelId: 0,
			})
			.then(({ response }) => {
				if (response !== 1 || win.isDestroyed()) return;
				restartingRenderer = true;
				// A hung page cannot reload itself: end it, then the crash handler reloads it.
				if (typeof wc.forcefullyCrashRenderer === "function") wc.forcefullyCrashRenderer();
				else reloadEditor();
			})
			.catch(() => {})
			.finally(() => {
				unresponsiveDialogOpen = false;
			});
	});

	// Resizing a window can emit many intermediate events. Save once when the gesture settles.
	let boundsTimer;
	const rememberBounds = () => {
		if (win.isDestroyed() || win.isFullScreen()) return;
		prefs.maximized = win.isMaximized();
		if (!prefs.maximized) prefs.bounds = win.getNormalBounds();
		savePrefs();
	};
	const scheduleBoundsSave = () => {
		clearTimeout(boundsTimer);
		boundsTimer = setTimeout(rememberBounds, 250);
	};
	win.on("resized", scheduleBoundsSave);
	win.on("moved", scheduleBoundsSave);
	win.on("closed", () => clearTimeout(boundsTimer));

	const markFullscreen = () => {
		if (win.isDestroyed()) return;
		const on = win.isFullScreen();
		wc.executeJavaScript(`document.documentElement.toggleAttribute("data-fullscreen", ${on})`).catch(() => {});
	};
	win.on("enter-full-screen", markFullscreen);
	win.on("leave-full-screen", markFullscreen);

	// Closing requires an explicit durable-save acknowledgement. A failed or
	// unavailable journal is not a substitute for that acknowledgement.
	const closeGuard = createCloseGuard({
		save: () => wc.executeJavaScript("typeof window.__studioBeforeClose === 'function' ? window.__studioBeforeClose() : false"),
		choose: async (reason) => {
			studioLog(`[studio] close paused: ${reason}`);
			const { response } = await dialog.showMessageBox(win, {
				type: "warning",
				title: "Gaziyav",
				message: L(reason === "timeout" ? "Saving is taking longer than expected" : "Could not confirm that your latest changes were saved"),
				detail: L("Keep this window open to protect your work. Try saving again, or close without saving and lose any changes that have not been saved."),
				buttons: [L("Keep Open"), L("Try Saving Again"), L("Close Without Saving")],
				defaultId: 0,
				cancelId: 0,
				noLink: true,
			});
			return ["keep-open", "retry", "discard"][response] ?? "keep-open";
		},
		cancelJobs: () => fetch(`${ORIGIN}/api/cloud/cancel-on-close`, { method: "POST", headers: { "X-Studio": "1" }, signal: AbortSignal.timeout(2000) }),
		close: () => { if (quitting) app.quit(); else win.close(); },
		keepOpen: () => { quitting = false; },
		isDestroyed: () => win.isDestroyed(),
	});
	win.on("close", (event) => {
		clearTimeout(boundsTimer);
		rememberBounds();
		if (closeGuard.isAllowed() || !editorNavigationStarted) return;
		event.preventDefault();
		void closeGuard.request();
	});
	win.on("closed", () => closeGuard.dispose());
	// The DOM guard may be bypassed only after a save or an explicit discard.
	wc.on("will-prevent-unload", (event) => { if (closeGuard.isAllowed()) event.preventDefault(); });

	// in Safari/Chrome, which would carry a work link past the VPN into the Mac's own history. The owner's own edition
	wc.setWindowOpenHandler((details) => {
		// a second-display window of the editor's own page (about:blank, `gz-display:<key>`): placed by modules/displays.js
		const own = displays.openHandler(details);
		if (own) return own;
		const { url } = details;
		if (!isInternal(url) && /^https?:/.test(url)) openOutside(url);
		return { action: "deny" };
	});
	wc.on("did-create-window", (child, details) => displays.adopt(child, details));
	// Files dropped where the editor doesn't take them must never replace the editor with the file.
	wc.on("will-navigate", (event, url) => {
		if (isInternal(url)) return;
		event.preventDefault();
		if (/^https?:/.test(url)) openOutside(url);
	});
	// The website's landing page is not part of the app: always land on the projects list.
	wc.on("did-navigate", (_e, url) => {
		if (url === `${ORIGIN}/`) wc.loadURL(`${ORIGIN}/projects`);
	});
	// Page zoom is a browser thing: ignore ctrl+wheel zoom requests (the timeline handles its own zoom).
	wc.on("zoom-changed", () => wc.setZoomLevel(0));

	// Right click: only our own menus; text fields get the native edit menu.
	wc.on("context-menu", (_event, params) => {
		if (TEST) testState.contextMenus.push({ editable: params.isEditable, x: params.x, y: params.y });
		if (!params.isEditable) return;
		const f = params.editFlags;
		const menu = Menu.buildFromTemplate([
			{ label: L("Undo"), enabled: f.canUndo, click: () => wc.undo() },
			{ label: L("Redo"), enabled: f.canRedo, click: () => wc.redo() },
			{ type: "separator" },
			{ label: L("Cut"), enabled: f.canCut, click: () => wc.cut() },
			{ label: L("Copy"), enabled: f.canCopy, click: () => wc.copy() },
			{ label: L("Paste"), enabled: f.canPaste, click: () => wc.paste() },
			{ type: "separator" },
			{ label: L("Select All"), enabled: f.canSelectAll, click: () => wc.selectAll() },
		]);
		if (!TEST || win.isVisible()) menu.popup({ window: win });
	});

	// The window shows at once with the splash; the projects page replaces it when the server is up.
	if (serverReady) wc.loadURL(`${ORIGIN}/projects`);
	else wc.loadURL(splashURL()).catch(() => {});
	return win;
}

function openOutside(link) {
	if (TEST) return void (testState.externalLinks ??= []).push(link);
	shell.openExternal(String(link)).catch(() => {});
}

function ensureWindow() {
	if (!mainWindow) createWindow();
	return mainWindow;
}

// ---------- Menus ----------

// Menu commands go to the page first (it knows whether a text field or the timeline has focus);
// what the page doesn't take falls back to the native action.
const NATIVE_FALLBACK = {
	undo: (wc) => wc.undo(),
	redo: (wc) => wc.redo(),
	cut: (wc) => wc.cut(),
	copy: (wc) => wc.copy(),
	paste: (wc) => wc.paste(),
	selectAll: (wc) => wc.selectAll(),
	projects: (wc) => wc.loadURL(`${ORIGIN}/projects`),
	"new-project": (wc) => wc.loadURL(`${ORIGIN}/projects`),
};

async function command(name, event) {
	const win = ensureWindow();
	if (!win || !serverReady) return;
	const wc = win.webContents;
	const viaKey = !!event?.triggeredByAccelerator;
	let handled = false;
	try {
		// userGesture: lets the page open a file picker in response to the menu.
		handled = !!(await wc.executeJavaScript(
			`window.__studioMenu ? window.__studioMenu(${JSON.stringify(name)}, ${viaKey}) : false`,
			true,
		));
	} catch {}
	if (TEST) testState.menuResults.push({ name, viaKey, handled });
	if (!handled) NATIVE_FALLBACK[name]?.(wc);
}
// the chat column has the keyboard: the edit commands are its own (its composer), never the editor's
const CHAT_EDIT = new Set(["undo", "redo", "cut", "copy", "paste", "selectAll"]);
async function commandOrChat(name, event) {
	const chat = CHAT_EDIT.has(name) ? agentHost.focusedChat() : null;
	if (chat) return NATIVE_FALLBACK[name](chat);
	// a text field on the second display has the keyboard: the edit command is the field's (modules/displays.js)
	const field = CHAT_EDIT.has(name) ? await displays.editTarget() : null;
	if (field) return NATIVE_FALLBACK[name](field);
	return command(name, event);
}

const item = (id, label, accelerator, extra = {}) => ({
	id,
	label,
	// the key the page's keymap gives this command (see MENU_ACTION), else the build's default
	accelerator: acceleratorFor(id, accelerator),
	click: (_menuItem, _window, event) => commandOrChat(id, event),
	...extra,
});

// The page's keymap is the ONE source of the menu bar's shortcuts (register B3/C3). The Shortcuts window may switch the
// preset (CapCut · Final Cut) or bind any command to another key; a menu bar that kept showing — and owning! — the
// CapCut default keys then lied, worse, it took the key the person had bound to another command (⌘E exported instead
// of what the keymap said). So the page hands its persisted map (opencut-keybindings) over whenever it changes and the
// menu is built from it; a command unbound in the keymap shows no shortcut at all.
const MENU_ACTION = {
	"new-project": "new-project",
	import: "import-media",
	youtube: "import-link",
	export: "export-project",
	projects: "show-projects",
	"close-project": "close-project",
	undo: "undo",
	redo: "redo",
	cut: "cut-selected",
	copy: "copy-selected",
	paste: "paste-copied",
	selectAll: "select-all",
	shortcuts: "show-shortcuts",
};
const MENU_MOD = { cmd: "CmdOrCtrl", command: "CmdOrCtrl", ctrl: "Control", control: "Control", alt: "Alt", option: "Alt", shift: "Shift" };
const MENU_KEY_NAMES = { space: "Space", left: "Left", right: "Right", up: "Up", down: "Down", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", backspace: "Backspace", delete: "Delete", escape: "Escape", enter: "Return", tab: "Tab" };
/** The page's keymap as action → key combo (from studio:menu-keys), or null until the page has sent it. */
let pageKeys = null;
/** A combo the menu bar cannot register: the build's own defaults are used for the rest of the run (never repeated). */
let pageKeysUnsupported = false;
const MENU_ACTIONS = new Set(Object.values(MENU_ACTION));

/** «shift+cmd+y» (the keymap's spelling) → «CmdOrCtrl+Shift+Y» (Electron's); null when the menu bar cannot show it. */
function toAccelerator(combo) {
	if (typeof combo !== "string" || combo.length > 40) return null;
	const parts = combo.split("+");
	const key = parts.pop();
	if (!key || !parts.length) return null;
	const mods = parts.map((mod) => MENU_MOD[mod]);
	if (mods.some((mod) => !mod)) return null;
	// ⌘ / ⌃ / ⌥ only: a bare (or ⇧-only) key registered as a menu accelerator would swallow typing everywhere
	if (!parts.some((mod) => mod !== "shift")) return null;
	let name;
	if (/^[a-z]$/.test(key)) name = key.toUpperCase();
	else if (/^[0-9]$/.test(key)) name = key;
	else if (MENU_KEY_NAMES[key]) name = MENU_KEY_NAMES[key];
	else if (/^f([1-9]|1\d|2[0-4])$/.test(key)) name = key.toUpperCase();
	else if (key.length === 1 && "`-=[]\\;',./".includes(key)) name = key;
	else return null;
	return [...mods, name].join("+");
}

/** The accelerator a menu item shows: the page keymap's own key for its command, else the build's default. */
function acceleratorFor(id, fallback) {
	const action = MENU_ACTION[id];
	if (!action || !pageKeys || pageKeysUnsupported) return fallback;
	const combo = pageKeys[action];
	// a command the keymap leaves unbound gets no shortcut (showing the old default would be a lie and would take that key)
	if (combo === undefined) return undefined;
	return toAccelerator(combo) ?? fallback;
}

// Read in the page after it loads: the persisted keymap the Shortcuts window saves (zustand's opencut-keybindings),
// as action → the first key bound to it. Sent only when it changes; the menu is rebuilt from it (rarely: a save).
const WATCH_MENU_KEYS = `(() => {
	if (window.__gzMenuKeysWatch) return false;
	window.__gzMenuKeysWatch = true;
	let sent = "";
	const read = () => {
		try {
			const raw = localStorage.getItem("opencut-keybindings");
			if (!raw) return "";
			const keybindings = JSON.parse(raw)?.state?.keybindings;
			if (!keybindings || typeof keybindings !== "object") return "";
			const byAction = {};
			for (const [key, action] of Object.entries(keybindings)) if (typeof action === "string" && !byAction[action]) byAction[action] = key;
			return JSON.stringify(byAction);
		} catch { return ""; }
	};
	const tick = () => {
		const now = read();
		if (!now || now === sent) return;
		sent = now;
		try { window.studioApp?.menuKeys?.(JSON.parse(now)); } catch {}
	};
	tick();
	setInterval(tick, 2000);
	return true;
})()`;

// ---------- Menu language (Settings → General → Language; the page tells us, else the Mac's language) ----------

const MENU_RU = {
	"Saving is taking longer than expected": "Сохранение занимает больше времени, чем ожидалось",
	"Could not confirm that your latest changes were saved": "Не удалось подтвердить сохранение последних изменений",
	"Keep this window open to protect your work. Try saving again, or close without saving and lose any changes that have not been saved.": "Оставьте окно открытым, чтобы не потерять работу. Попробуйте сохранить ещё раз или закройте без сохранения — тогда несохранённые изменения будут потеряны.",
	"Keep Open": "Оставить открытым", "Try Saving Again": "Повторить сохранение", "Close Without Saving": "Закрыть без сохранения",
	"About Gaziyav": "О программе Gaziyav", "Settings…": "Настройки…", "Hide Gaziyav": "Скрыть Gaziyav", "Hide Others": "Скрыть остальные",
	"Show All": "Показать все", "Quit Gaziyav": "Завершить Gaziyav", File: "Файл", "New Project": "Новый проект", "Import Media…": "Импортировать медиа…",
	"Open project file…": "Открыть файл проекта…", "Save project file…": "Сохранить файл проекта…",
	"Add from YouTube…": "Добавить с YouTube…", "Import from Link (YouTube)…": "Импорт по ссылке (YouTube)…", "Close Project": "Закрыть проект", "Export…": "Экспортировать…", "All Projects": "Все проекты", "Close Window": "Закрыть окно", Edit: "Правка",
	Undo: "Отменить", Redo: "Повторить", Cut: "Вырезать", Copy: "Копировать", Paste: "Вставить", "Select All": "Выделить всё", View: "Вид",
	Appearance: "Оформление", Dark: "Тёмное", Light: "Светлое", System: "Как в системе", "Enter Full Screen": "Перейти в полноэкранный режим", Window: "Окно",
	Minimize: "Свернуть", Zoom: "Изменить масштаб", "Bring All to Front": "Все окна — на передний план", Help: "Справка",
	"Keyboard Shortcuts": "Сочетания клавиш", "Editing assistant": "Помощник по монтажу", "Lock Gaziyav": "Заблокировать Gaziyav", "Lock When the Mac Locks or Sleeps": "Блокировать вместе с Mac (экран, сон)", "Reload (development)": "Перезагрузить (разработка)", "Developer Tools": "Инструменты разработчика",
};
// The language the page shows (any of src/i18n/languages.ts with words in modules/i18n/<code>.json); the older
// code reads menuLang(): "ru" for every language but English (Russian is the fallback).
const shellI18n = require("./modules/i18n");
function menuCode() {
	if (shellI18n.has(prefs.language)) return prefs.language;
	return app.getLocale().toLowerCase().startsWith("ru") ? "ru" : "en";
}
function menuLang() {
	return menuCode() === "en" ? "en" : "ru";
}
const L = (label) => {
	const code = menuCode();
	return code === "en" ? label : (shellI18n.word(code, label) ?? MENU_RU[label] ?? label);
};

// Which page the menu is built for ("editor" / "projects"). A rebuild (language, theme, a second display, a new window)
// must keep it: buildMenu() used to end with setMenuContext("projects"), so switching the theme or the language in
// Settings while a project was open silently disabled File → Import/Export, «Import from Link» and Help → Shortcuts
// (they are editor-only) until the page reloaded. The page still sends studio:context whenever it changes.
let menuContext = "projects";

function buildMenu() {
	// About Gaziyav: name, version and the open-source / service credits (the only place besides Settings → API keys).
	app.setAboutPanelOptions({
		applicationName: "Gaziyav",
		applicationVersion: app.getVersion(),
		copyright: "© Gaziyav",
		credits:
			"Built on OpenCut (MIT, © OpenCut contributors). Fonts: Golos Text, Unbounded (OFL). FFmpeg (LGPL), yt-dlp (Unlicense), whisper.cpp (MIT), GL Transitions (MIT), Fluent Emoji (MIT). AI layers: Remotion. AI models run on your own Modal account: Qwen3-TTS, MiniMax H3, TBDub lipsync, Qwen-Image and the rest of the models the app ships with." +
			"",
	});
	const template = () => ([
		{
			label: app.name,
			submenu: [
				{ role: "about", label: L("About Gaziyav") },
				{ type: "separator" },
				item("keys", L("Settings…"), "CmdOrCtrl+,"),
				{ type: "separator" },
				...(WORKSPACE ? workspace.menuItems(L) : []),
				{ role: "hide", label: L("Hide Gaziyav") },
				{ role: "hideOthers", label: L("Hide Others") },
				{ role: "unhide", label: L("Show All") },
				{ type: "separator" },
				{ role: "quit", label: L("Quit Gaziyav") },
			],
		},
		{
			label: L("File"),
			submenu: [
				item("new-project", L("New Project"), "CmdOrCtrl+N"),
				item("open-project-file", L("Open project file…")),
				item("save-project-file", L("Save project file…")),
				item("import", L("Import Media…"), "CmdOrCtrl+I"),
				item("youtube", L("Import from Link (YouTube)…"), "CmdOrCtrl+Shift+Y"),
				item("export", L("Export…"), "CmdOrCtrl+E"),
				{ type: "separator" },
				// the keys the page's keymap gives them (presets.ts): one key per command, the menu shows the one that works
				item("projects", L("All Projects"), "Alt+CmdOrCtrl+Q"),
				{ type: "separator" },
				// ⌘W, the Mac's document-app rule: in the editor it closes the PROJECT (back to Home), at Home the window
				item("close-project", L("Close Project"), "CmdOrCtrl+W", { visible: false, enabled: false }),
				{ id: "close-window", role: "close", label: L("Close Window") },
			],
		},
		{
			label: L("Edit"),
			submenu: [
				item("undo", L("Undo"), "CmdOrCtrl+Z"),
				item("redo", L("Redo"), "Shift+CmdOrCtrl+Z"),
				{ type: "separator" },
				item("cut", L("Cut"), "CmdOrCtrl+X"),
				item("copy", L("Copy"), "CmdOrCtrl+C"),
				item("paste", L("Paste"), "CmdOrCtrl+V"),
				item("selectAll", L("Select All"), "CmdOrCtrl+A"),
			],
		},
		{
			label: L("View"),
			submenu: [
				// (light / dark lives in one place: Settings → Themes)
				{ role: "togglefullscreen", label: L("Enter Full Screen") },
				{ type: "separator" },
				// the Claude chat column at the right of the editor (modules/agent-host.js)
				{ id: "chat", label: L("Editing assistant"), type: "checkbox", checked: agentHost.isOpen(), accelerator: "Control+Command+K", click: () => agentHost.toggle() },
				{ type: "separator" },
				// the second display's mode and its settings (modules/displays.js)
				displays.menuItem(),
			],
		},
		{
			label: L("Window"),
			role: "windowMenu",
			submenu: [
				{ role: "minimize", label: L("Minimize") },
				{ role: "zoom", label: L("Zoom") },
				{ type: "separator" },
				{ role: "front", label: L("Bring All to Front") },
			],
		},
		{
			label: L("Help"),
			role: "help",
			submenu: [
				item("shortcuts", L("Keyboard Shortcuts"), "CmdOrCtrl+/"),
				...(DEV
					? [
							{ type: "separator" },
							{ role: "reload", label: L("Reload (development)") },
							{ role: "toggleDevTools", label: L("Developer Tools") },
						]
					: []),
			],
		},
	]);
	let menu;
	try {
		menu = Menu.buildFromTemplate(template());
	} catch (error) {
		// A key of the page's keymap the menu bar cannot register (a keymap is free-form): the build's own keys are shown
		// and the sync stays off for this run — a failing rebuild must never leave the app without a menu bar.
		pageKeysUnsupported = true;
		pageKeys = null;
		studioLog("[menu] the page keymap is not usable for the menu bar; showing the build's keys", String(error?.message ?? error));
		try {
			menu = Menu.buildFromTemplate(template());
		} catch (fatal) {
			studioLog("[menu] the menu bar could not be built", String(fatal?.message ?? fatal));
			return;
		}
	}
	Menu.setApplicationMenu(menu);
	setMenuContext(menuContext);
}

// Editor-only items are greyed out on the projects page.
function setMenuContext(context) {
	menuContext = context === "editor" ? "editor" : "projects";
	const menu = Menu.getApplicationMenu();
	if (!menu) return;
	// (YouTube adds to a project's Media; the shortcut table and the Claude chat column belong to the editor; All
	// Projects is Home itself. The chat toggle did nothing at Home — the column only exists beside an open project
	// (modules/agent-host.js place(): want = layout.open && project) — so it is honestly disabled there, not a dead item.)
	for (const id of ["import", "export", "youtube", "shortcuts", "projects", "chat", "save-project-file"]) {
		const entry = menu.getMenuItemById(id);
		if (entry) entry.enabled = menuContext === "editor";
	}
	// ⌘W: Close Project in the editor, Close Window at Home (only one of the two is live)
	const project = menu.getMenuItemById("close-project");
	const closeWindow = menu.getMenuItemById("close-window");
	if (project) project.visible = project.enabled = menuContext === "editor";
	if (closeWindow) closeWindow.visible = closeWindow.enabled = menuContext !== "editor";
}

// ---------- Messages from the page ----------

function fromApp(event) {
	const url = event.senderFrame?.url ?? "";
	return isInternal(url);
}

// Settings → General → Language: the menus follow the page's language.
// ---------- The fal.ai key: encrypted with the Mac's Keychain (Electron safeStorage), handed to the server ----------
// Self-tests keep a stand-in key in their own profile (the Keychain of the Mac is never touched by a test copy).
const falKeyFile = () => path.join(app.getPath("userData"), TEST ? "fal-key.test.txt" : "fal-key.bin");

// Sealed with modules/seal.js, not the Keychain: see that file for why (the Mac's password on every launch).
const readFalKey = () => sealed.read(falKeyFile());

function sendFalKey() {
	try {
		server?.postMessage({ type: "fal-key", key: readFalKey() ?? "" });
	} catch {}
}

ipcMain.handle("gaziyav:fal-key-set", (event, value) => {
	if (!fromApp(event)) return { ok: false, error: "Refused" };
	const key = String(value ?? "").trim().replace(/^(Key|Bearer)\s+/i, "");
	if (!key || /\s/.test(key) || key.length < 16 || key.length > 400) return { ok: false, error: "That doesn't look like a whole fal.ai key. Copy it again." };
	try {
		sealed.write(falKeyFile(), key);
	} catch (error) {
		return { ok: false, error: `The key couldn't be saved: ${String(error?.message ?? error)}` };
	}
	sendFalKey();
	return { ok: true };
});

ipcMain.handle("gaziyav:fal-key-clear", (event) => {
	if (!fromApp(event)) return { ok: false };
	fs.rmSync(falKeyFile(), { force: true });
	sendFalKey();
	return { ok: true };
});

// ---------- The Late key (Share → Post through Late's API): kept like the fal.ai key, handed to the server ----------
const lateKeyFile = () => path.join(app.getPath("userData"), TEST ? "late-key.test.txt" : "late-key.bin");

const readLateKey = () => sealed.read(lateKeyFile());

function sendLateKey() {
	try {
		server?.postMessage({ type: "late-key", key: readLateKey() ?? "" });
	} catch {}
}

// Save asks Late first (the server does the request, through the stand-in in self-tests): a key Late refuses is never
// kept — it was saved and shown as «Key saved …0000».
const lateChecks = new Map();
let lateCheckId = 0;
function checkLateKey(key) {
	return new Promise((resolve) => {
		const id = `check-${++lateCheckId}`;
		const done = (r) => {
			clearTimeout(timer);
			lateChecks.delete(id);
			resolve(r?.ok === true ? { ok: true } : { ok: false, error: String(r?.error || "Late didn't accept this key."), detail: r?.detail ? String(r.detail).slice(0, 500) : undefined });
		};
		const timer = setTimeout(() => done({ ok: false, error: "Late didn't answer in time. Check the internet connection and try again." }), 25_000);
		lateChecks.set(id, done);
		try {
			server.postMessage({ type: "late-key-check", id, key });
		} catch {
			done({ ok: false, error: "Gaziyav's local server is not responding. Restart Gaziyav." });
		}
	});
}

ipcMain.handle("gaziyav:late-key-set", async (event, value) => {
	if (!fromApp(event)) return { ok: false, error: "Refused" };
	const key = String(value ?? "").trim().replace(/^Bearer\s+/i, "");
	if (!key || /\s/.test(key) || key.length < 16 || key.length > 400) return { ok: false, error: "That doesn't look like a whole Late API key. Copy it again." };
	const check = await checkLateKey(key);
	if (!check.ok) return check;
	try {
		sealed.write(lateKeyFile(), key);
	} catch (error) {
		return { ok: false, error: `The key couldn't be saved: ${String(error?.message ?? error)}` };
	}
	sendLateKey();
	return { ok: true };
});

ipcMain.handle("gaziyav:late-key-clear", (event) => {
	if (!fromApp(event)) return { ok: false };
	fs.rmSync(lateKeyFile(), { force: true });
	sendLateKey();
	return { ok: true };
});

// Connect (Settings → Share): Late's connect URL — the platform's own sign-in and permission screen — in a Gaziyav
// window; Late sends it back to ${ORIGIN}/api/share/late/done?connected=…|error=…, and the window closes by itself.
// Self-tests: the platform's page comes from the stand-in (STUDIO_FAKE_NET serves /<host>/<path>).
function isLoopbackHost(hostname) {
	const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "").split("%")[0];
	if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "0") {
		return true;
	}
	const isBlockedIpv4 = (a, b, c, d) => {
		if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
		if (a === 0 || a === 10 || a === 127) return true;
		if (a === 100 && b >= 64 && b <= 127) return true;
		if (a === 169 && b === 254) return true;
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
		if (a >= 224) return true;
		return false;
	};
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
	if (v4) return isBlockedIpv4(Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4]));
	if (h.includes(":")) {
		const expandIpv6 = (raw) => {
			let s = raw;
			const v4Tail = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
			if (v4Tail) {
				const octs = v4Tail.slice(1).map(Number);
				if (octs.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
				const hi = ((octs[0] << 8) | octs[1]).toString(16);
				const lo = ((octs[2] << 8) | octs[3]).toString(16);
				s = s.slice(0, v4Tail.index) + `:${hi}:${lo}`;
			}
			const halves = s.split("::");
			if (halves.length > 2) return null;
			const left = halves[0] ? halves[0].split(":") : [];
			const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
			const missing = 8 - (left.length + right.length);
			if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
			const parts = [...left, ...Array(Math.max(0, missing)).fill("0"), ...right];
			if (parts.length !== 8) return null;
			const groups = [];
			for (const p of parts) {
				if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
				groups.push(Number.parseInt(p, 16));
			}
			return groups;
		};
		const g = expandIpv6(h);
		if (!g) return true;
		const allZero = g.every((x) => x === 0);
		if (allZero) return true;
		const firstSevenZero = g.slice(0, 7).every((x) => x === 0);
		if (firstSevenZero && g[7] === 1) return true;
		// IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
		const firstFiveZero = g.slice(0, 5).every((x) => x === 0);
		if (firstFiveZero && (g[5] === 0xffff || g[5] === 0)) {
			return isBlockedIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
		}
		// NAT64 (64:ff9b::/96)
		if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
			return isBlockedIpv4(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
		}
		// 6to4 (2002::/16)
		if (g[0] === 0x2002) {
			return isBlockedIpv4(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff);
		}
		// ULA (fc00::/7), link-local (fe80::/10), site-local (fec0::/10), multicast (ff00::/8)
		if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) {
			return true;
		}
	}
	return false;
}
function isSafeExternalWindowUrl(rawUrl, { allowLateDone = false, testOrigin = "", allowAboutBlank = false } = {}) {
	if (typeof rawUrl !== "string" || !rawUrl) return false;
	if (allowAboutBlank && rawUrl === "about:blank") return true;
	let parsed;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return false;
	}
	if (allowLateDone && parsed.origin === ORIGIN && parsed.pathname === "/api/share/late/done") return true;
	if (TEST && testOrigin) {
		try {
			if (parsed.origin === new URL(testOrigin).origin) return true;
		} catch {}
	}
	if (parsed.protocol !== "https:") return false;
	if (isLoopbackHost(parsed.hostname)) return false;
	return true;
}
function guardExternalWindow(wc, { partition, allowLateDone = false, testOrigin = "", onUrl } = {}) {
	const allowNav = (u) => isSafeExternalWindowUrl(u, { allowLateDone, testOrigin, allowAboutBlank: false });
	const allowPopup = (u) => isSafeExternalWindowUrl(u, { allowLateDone, testOrigin, allowAboutBlank: true });
	wc.setWindowOpenHandler(({ url: targetUrl }) => {
		if (!allowPopup(targetUrl)) return { action: "deny" };
		return {
			action: "allow",
			overrideBrowserWindowOptions: {
				show: !TEST,
				webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false },
			},
		};
	});
	wc.on("will-navigate", (e, targetUrl) => {
		const next = e?.url || targetUrl;
		onUrl?.(next);
		if (!allowNav(next)) e.preventDefault();
	});
	wc.on("will-redirect", (e, targetUrl) => {
		const next = e?.url || targetUrl;
		onUrl?.(next);
		if (!allowNav(next)) e.preventDefault();
	});
	wc.on("did-create-window", (child) => {
		if (child && !child.isDestroyed()) guardExternalWindow(child.webContents, { partition, allowLateDone, testOrigin, onUrl });
	});
}

const LATE_PARTITION = "persist:late-connect";
let lateConnectWindow = null;
ipcMain.handle("gaziyav:late-connect", async (event, value) => {
	if (!fromApp(event)) return { ok: false, error: "Refused" };
	let start = String(value ?? "");
	if (!/^https:\/\//.test(start)) return { ok: false, error: "Late didn't give a sign-in page. Try again." };
	const fakeNet = TEST ? (process.env.STUDIO_FAKE_NET || "").replace(/\/$/, "") : "";
	if (fakeNet) {
		let u;
		try {
			u = new URL(start);
		} catch {
			return { ok: false, error: "Late didn't give a sign-in page. Try again." };
		}
		start = `${fakeNet}/${u.host}${u.pathname}${u.search}`;
	} else if (!isSafeExternalWindowUrl(start, { allowLateDone: false })) {
		return { ok: false, error: "Late didn't give a sign-in page. Try again." };
	}
	if (lateConnectWindow && !lateConnectWindow.isDestroyed()) lateConnectWindow.close();
	const ses = session.fromPartition(LATE_PARTITION);
	await vpn.applyToSession(ses);
	// Google and Meta refuse sign-in in a page that calls itself an embedded app: the plain Chrome user agent.
	ses.setUserAgent(ses.getUserAgent().replace(/\s*(Electron|Gaziyav)\/\S+/g, ""));
	const win = new BrowserWindow({
		width: 560,
		height: 760,
		title: "Connect · Gaziyav",
		show: !TEST,
		parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
		webPreferences: { partition: LATE_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
	});
	lateConnectWindow = win;
	return new Promise((resolve) => {
		let settled = false;
		const finish = (result) => {
			if (settled) return;
			settled = true;
			if (TEST) (testState.lateConnect ??= []).push(result);
			resolve(result);
			setTimeout(() => {
				if (!win.isDestroyed()) win.close();
			}, 50);
		};
		const check = (targetUrl) => {
			if (typeof targetUrl !== "string") return;
			let parsed;
			try {
				parsed = new URL(targetUrl);
			} catch {
				return;
			}
			if (parsed.origin !== ORIGIN || parsed.pathname !== "/api/share/late/done") return;
			const q = parsed.searchParams;
			const error = q.get("error");
			finish(error ? { ok: false, error, message: (q.get("error_message") || "").slice(0, 300) } : { ok: true, platform: q.get("connected") || "", username: (q.get("username") || "").slice(0, 120) });
		};
		guardExternalWindow(win.webContents, { partition: LATE_PARTITION, allowLateDone: true, testOrigin: fakeNet, onUrl: check });
		win.webContents.on("did-navigate", (_e, targetUrl) => check(targetUrl));
		win.on("closed", () => {
			if (lateConnectWindow === win) lateConnectWindow = null;
			if (!settled) {
				settled = true;
				if (TEST) (testState.lateConnect ??= []).push({ ok: false, closed: true });
				resolve({ ok: false, closed: true });
			}
		});
		win.loadURL(start).catch(() => {});
	});
});

ipcMain.on("studio:language", (event, value) => {
	if (fromApp(event)) workspace.rememberLanguage(value === "en" ? "en" : shellI18n.has(value) ? "ru" : value);
	if (!fromApp(event) || !shellI18n.has(value) || prefs.language === value) return;
	prefs.language = value;
	savePrefs();
	buildMenu();
	agentHost.languageChanged(); // the chat column speaks the editor's language
});

// Settings → General → Appearance (same as View → Appearance).
ipcMain.on("studio:theme", (event, value) => {
	if (!fromApp(event) || !["dark", "light", "system"].includes(value)) return;
	prefs.theme = value;
	savePrefs();
	applyTheme();
	buildMenu();
});

// The window's look for the Claude chat column: its variant, accent and tint as the column's own colours
// (modules/agent-host.js checks every name and value before the column's page sees them).
ipcMain.on("studio:chat-look", (event, look) => {
	if (fromApp(event)) agentHost.lookChanged(look);
});

ipcMain.on("studio:context", (event, context) => {
	if (fromApp(event)) setMenuContext(String(context));
});

// The page's keymap, as action → key combo (WATCH_MENU_KEYS above): the menu bar's shortcuts follow the Shortcuts
// window's preset and any re-bound key. Only the editor's commands and plain key combos get through.
ipcMain.on("studio:menu-keys", (event, map) => {
	if (!fromApp(event) || !map || typeof map !== "object" || pageKeysUnsupported) return;
	const next = {};
	for (const [action, combo] of Object.entries(map)) {
		if (MENU_ACTIONS.has(action) && typeof combo === "string" && combo.length <= 40) next[action] = combo;
	}
	if (JSON.stringify(next) === JSON.stringify(pageKeys)) return;
	pageKeys = next;
	buildMenu();
});

// Dock progress bar while an export or a lipsync runs.
const progressRunners = new Map(); // the window (its id) → what it last reported: a job of that window runs
ipcMain.on("studio:progress", (event, value) => {
	if (!fromApp(event) || !mainWindow) return;
	const p = typeof value === "number" && Number.isFinite(value) ? (value > 1 ? 2 : Math.max(0, value)) : -1;
	if (TEST) testState.progress.push(p);
	// Each window reports the jobs of its own page: one window's «nothing runs any more» must not end the blocker of
	// a window whose job still goes on — the Mac stays awake while any of them runs.
	const who = event.sender.id;
	if (p >= 0) {
		if (!progressRunners.has(who)) {
			// the window is gone (closed, its page crashed): its job is not running any more
			event.sender.once("destroyed", () => {
				progressRunners.delete(who);
				if (!progressRunners.size) letMacSleep();
			});
		}
		progressRunners.set(who, p);
	} else progressRunners.delete(who);
	// The bar shows what all the windows do together: a window that has nothing running does not hide the bar of
	// the window whose job still goes on.
	const running = [...progressRunners.values()];
	mainWindow.setProgressBar(running.length ? (running.some((v) => v > 1) ? 2 : Math.max(...running)) : -1);
	// While the bar shows (an export, a lipsync), the Mac does not go to sleep; the screen still may.
	if (progressRunners.size > 0 && awakeBlock === null) awakeBlock = powerSaveBlocker.start("prevent-app-suspension");
	else if (!progressRunners.size) letMacSleep();
});
let awakeBlock = null;
/** Every window that ran a job is gone (closed, its page crashed): nothing keeps the Mac awake any more. */
function letMacSleep() {
	if (awakeBlock === null) return;
	powerSaveBlocker.stop(awakeBlock);
	awakeBlock = null;
}

// "Show in Finder" for a file the app saved.
ipcMain.on("studio:reveal", (event, file) => {
	if (!fromApp(event) || typeof file !== "string" || !path.isAbsolute(file) || !fs.existsSync(file)) return;
	// Finder would open the hidden decrypted volume and remember it in «Recent Folders», readable after the lock.
	if (insideSpace(file)) return;
	// a test reads where it would have gone (no Finder window over the owner's screen)
	if (TEST) return void (testState.revealed ??= []).push(file);
	shell.showItemInFolder(file);
});

// ───────────────────────── Share → Post through the sites ─────────────────────────
// Connect opens the site's own sign-in in a Share window (its own lasting browser session, «persist:share», shared by
// YouTube, Instagram and TikTok; Gaziyav never sees a password). A post opens the site's upload page in that window
// and runs the site's recipe (apps/web/src/share/sites/*.ts, read from the server) over the window's DevTools protocol:
// the file into the page's file input, the title and caption typed, the buttons clicked, the link read back. A step
// that finds nothing leaves the window open with what is already filled in, and the sheet says what to press.
// Self-tests: STUDIO_SHARE_SITES=http://127.0.0.1:<port> serves stand-in sites as /<host>/<path>.
const SHARE_SITES = TEST ? (process.env.STUDIO_SHARE_SITES || "").replace(/\/$/, "") : "";
const SHARE_PARTITION = "persist:share";
const shareUrl = (u) => {
	if (!SHARE_SITES) return u;
	try {
		const x = new URL(u);
		return `${SHARE_SITES}/${x.host}${x.pathname}${x.search}`;
	} catch {
		return u;
	}
};
let shareSessionValue = null;
function shareSession() {
	if (!shareSessionValue) {
		shareSessionValue = session.fromPartition(SHARE_PARTITION);
		// The sites see a plain Chrome (Google refuses sign-ins from browsers that call themselves Electron).
		shareSessionValue.setUserAgent(shareSessionValue.getUserAgent().replace(/\s*(Electron|Gaziyav)\/\S+/g, ""));
	}
	return shareSessionValue;
}
const shareAccountsFile = () => path.join(app.getPath("userData"), "share-accounts.json");
function readShareAccounts() {
	try {
		return JSON.parse(fs.readFileSync(shareAccountsFile(), "utf8"));
	} catch {
		return {};
	}
}
function writeShareAccounts(a) {
	fs.writeFileSync(shareAccountsFile(), JSON.stringify(a), { mode: 0o600 });
}
let shareRecipeCache = null;
async function shareRecipes() {
	if (shareRecipeCache && Date.now() - shareRecipeCache.at < 60_000) return shareRecipeCache.sites;
	const r = await fetch(`${ORIGIN}/api/share/sites`);
	const sites = await r.json();
	shareRecipeCache = { at: Date.now(), sites };
	return sites;
}
async function shareSignedIn(recipe) {
	const cookies = await shareSession().cookies.get({ url: shareUrl(recipe.signedIn.url) });
	return cookies.some((c) => recipe.signedIn.cookies.includes(c.name) && c.value);
}

/** A Share window (a child of the editor's window: above it, never blocking it). */
const shareWindows = new Map();
function openShareWindow(key, title) {
	const old = shareWindows.get(key);
	if (old && !old.isDestroyed()) {
		old.show();
		old.focus();
		return old;
	}
	const win = new BrowserWindow({
		width: 1180,
		height: 860,
		minWidth: 960,
		minHeight: 640,
		title,
		show: !TEST,
		parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
		webPreferences: { partition: SHARE_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
	});
	// Sign-in pop-ups (Google, «Continue with…») open as windows of the same session, restricted to safe https: / test origins.
	guardExternalWindow(win.webContents, { partition: SHARE_PARTITION, allowLateDone: false, testOrigin: SHARE_SITES });
	shareWindows.set(key, win);
	win.on("closed", () => {
		if (shareWindows.get(key) === win) shareWindows.delete(key);
	});
	return win;
}

// What runs in the site's page: the first visible match of a recipe's finds (shadow roots included).
const SHARE_FIND = `(finds) => {
	const all = [];
	const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
	walk(document);
	const roots = [document, ...all.filter((e) => e.shadowRoot).map((e) => e.shadowRoot)];
	const visible = (e) => {
		if (e.tagName === 'INPUT' && e.type === 'file') return true;
		const r = e.getBoundingClientRect();
		const st = getComputedStyle(e);
		return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
	};
	const own = (e) => (e.innerText ?? e.textContent ?? '').trim();
	const CLICKABLE = 'button,a,input,[role=button],[role=menuitem],[role=radio],[role=link],[role=tab],[contenteditable=true],tp-yt-paper-radio-button,ytcp-button,tp-yt-paper-item';
	for (const f of finds) {
		let hits = [];
		if (f.css) for (const r of roots) { try { hits.push(...r.querySelectorAll(f.css)); } catch {} }
		if (f.text) { const re = new RegExp(f.text, 'i'); hits.push(...all.filter((e) => { const t = own(e); return t.length < 120 && re.test(t); })); }
		if (f.aria) { const re = new RegExp(f.aria, 'i'); hits.push(...all.filter((e) => re.test(e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('placeholder') || e.getAttribute('aria-placeholder') || e.getAttribute('alt') || ''))); }
		hits = hits.filter(visible);
		if (!hits.length) continue;
		return hits.find((e) => e.matches(CLICKABLE)) || hits[hits.length - 1];
	}
	return null;
}`;
const SHARE_TEXT = `(() => { const parts = [document.body ? document.body.innerText : '']; const walk = (root) => { for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { parts.push(el.shadowRoot.textContent || ''); walk(el.shadowRoot); } }; walk(document); return parts.join('\\n'); })()`;

class ShareStepError extends Error {}

function sharePage(win) {
	const wc = win.webContents;
	if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
	const send = (method, params = {}) => wc.debugger.sendCommand(method, params);
	const alive = () => !win.isDestroyed();
	const find = async (finds) => {
		const r = await send("Runtime.evaluate", { expression: `(${SHARE_FIND})(${JSON.stringify(finds)})`, returnByValue: false });
		return r.result && r.result.subtype !== "null" && r.result.objectId ? r.result.objectId : null;
	};
	const on = (objectId, fn) => send("Runtime.callFunctionOn", { objectId, functionDeclaration: fn, returnByValue: true }).then((r) => r.result.value);
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	/** Waits (20 s unless told otherwise) for a match; `enabled`: also not disabled. */
	const waitFor = async (finds, timeout = 20000, enabled = false) => {
		const t0 = Date.now();
		while (alive() && Date.now() - t0 < timeout) {
			const id = await find(finds).catch(() => null);
			if (id && (!enabled || !(await on(id, "function () { return !!(this.disabled || this.getAttribute('aria-disabled') === 'true' || this.hasAttribute('disabled')); }").catch(() => true)))) return id;
			await sleep(500);
		}
		return null;
	};
	const click = async (objectId) => {
		const box = await on(objectId, "function () { this.scrollIntoView({ block: 'center', inline: 'center' }); const r = this.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }");
		await sleep(150);
		for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
	};
	const type = async (objectId, text) => {
		await click(objectId);
		await on(objectId, "function () { this.focus(); }");
		await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: process.platform === "darwin" ? 4 : 2, commands: ["selectAll"] });
		await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: process.platform === "darwin" ? 4 : 2 });
		// A text field takes the line breaks as they are; a caption editor (contenteditable) gets each line typed and a
		// line break between them, the way the site's own editor makes one.
		const plain = await on(objectId, "function () { return this.tagName === 'TEXTAREA' || this.tagName === 'INPUT'; }").catch(() => false);
		const lines = plain ? [String(text)] : String(text).split("\n");
		for (let i = 0; i < lines.length; i++) {
			if (i > 0) await send("Runtime.evaluate", { expression: "document.execCommand('insertLineBreak')" });
			if (lines[i]) await send("Input.insertText", { text: lines[i] });
		}
	};
	const text = async () => (await send("Runtime.evaluate", { expression: SHARE_TEXT, returnByValue: true })).result.value || "";
	return { send, find, on, waitFor, click, type, text, alive, sleep };
}

/** The account's name and picture from the signed-in site. */
async function shareProfile(recipe, win) {
	const page = sharePage(win);
	const pr = recipe.profile;
	let name = "";
	let avatar = "";
	try {
		if (pr.json) {
			const j = await page.send("Runtime.evaluate", { expression: `fetch(${JSON.stringify(shareUrl(pr.json.url))}, { credentials: 'include' }).then((r) => r.json())`, awaitPromise: true, returnByValue: true });
			const pick = (o, p) => p.split(".").reduce((v, k) => (v == null ? v : v[k]), o);
			name = String(pick(j.result.value, pr.json.name) || "");
			avatar = String((pr.json.avatar && pick(j.result.value, pr.json.avatar)) || "");
		} else {
			await win.loadURL(shareUrl(pr.url)).catch(() => {});
			const id = await page.waitFor(pr.name, 12000);
			if (id) name = String((await page.on(id, "function () { return (this.innerText || this.getAttribute('alt') || this.getAttribute('title') || this.getAttribute('aria-label') || '').trim(); }")) || "");
			if (pr.strip) name = name.replace(new RegExp(pr.strip, "i"), "").trim();
			const pic = pr.avatar ? await page.find(pr.avatar).catch(() => null) : null;
			if (pic) avatar = String((await page.on(pic, "function () { return this.currentSrc || this.src || ''; }")) || "");
		}
	} catch {}
	if (name && recipe.id !== "youtube" && !name.startsWith("@")) name = `@${name}`;
	return { name: name || `${recipe.name} account`, avatar: /^https?:/.test(avatar) ? avatar : undefined };
}

ipcMain.handle("studio:share-accounts", async (event) => {
	if (!fromApp(event)) return null;
	const sites = await shareRecipes().catch(() => null);
	if (!sites) return null;
	const saved = readShareAccounts();
	const out = {};
	for (const [id, recipe] of Object.entries(sites)) {
		const on = await shareSignedIn(recipe).catch(() => false);
		out[id] = on ? { connected: true, name: saved[id]?.name || `${recipe.name} account`, avatar: saved[id]?.avatar } : { connected: false };
	}
	return out;
});

ipcMain.handle("studio:share-connect", async (event, site) => {
	if (!fromApp(event)) return null;
	const recipe = (await shareRecipes())[String(site)];
	if (!recipe) return { connected: false, error: "Unknown service." };
	const win = openShareWindow(`login:${recipe.id}`, `${recipe.name} · Gaziyav`);
	if (!(await shareSignedIn(recipe))) await win.loadURL(shareUrl(recipe.login)).catch(() => {});
	const t0 = Date.now();
	while (!win.isDestroyed() && Date.now() - t0 < 15 * 60_000) {
		if (await shareSignedIn(recipe).catch(() => false)) {
			// On disk now: a quit right after signing in must not lose it.
			await shareSession().cookies.flushStore().catch(() => {});
			const profile = await shareProfile(recipe, win);
			const saved = readShareAccounts();
			saved[recipe.id] = { ...profile, at: Date.now() };
			writeShareAccounts(saved);
			if (!win.isDestroyed()) win.close();
			return { connected: true, ...profile };
		}
		await new Promise((r) => setTimeout(r, 1000));
	}
	if (!win.isDestroyed()) win.close();
	return { connected: false };
});

ipcMain.handle("studio:share-disconnect", async (event, site) => {
	if (!fromApp(event)) return null;
	const recipe = (await shareRecipes())[String(site)];
	if (!recipe) return false;
	const ses = shareSession();
	for (const origin of recipe.origins) {
		const at = shareUrl(`${origin}/`);
		for (const c of await ses.cookies.get({ url: at }).catch(() => [])) await ses.cookies.remove(at, c.name).catch(() => {});
		// The stand-in sites share one origin in the self-tests: their storage stays (cookies are what signs in).
		if (!SHARE_SITES) await ses.clearStorageData({ origin }).catch(() => {});
	}
	await ses.cookies.flushStore().catch(() => {});
	const saved = readShareAccounts();
	delete saved[recipe.id];
	writeShareAccounts(saved);
	return true;
});

ipcMain.handle("studio:share-show", (event, postId) => {
	if (!fromApp(event)) return false;
	const win = shareWindows.get(`post:${String(postId)}`);
	if (!win || win.isDestroyed()) return false;
	win.show();
	win.focus();
	return true;
});

const shareApi = (route, body) =>
	fetch(`${ORIGIN}/api/share/${route}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify(body) }).then((r) => r.json());

/** One post through its site; reports every step. */
async function sharePost(post) {
	const report = (r) => shareApi("report", { id: post.id, ...r }).catch(() => {});
	const recipe = (await shareRecipes())[post.platform];
	if (!recipe) return report({ state: "failed", error: "Unknown service." });
	if (!post.file || !fs.existsSync(post.file)) return report({ state: "failed", error: "The exported video for this post is gone. Post it again from the project." });
	if (!(await shareSignedIn(recipe).catch(() => false))) return report({ state: "failed", error: `Gaziyav isn't signed in to ${recipe.name}. Press Connect, then Retry.` });
	const win = openShareWindow(`post:${post.id}`, `${recipe.name} · ${post.title || "Post"} · Gaziyav`);
	const page = sharePage(win);
	const user = String(readShareAccounts()[recipe.id]?.name || "").replace(/^@/, "");
	const steps = recipe.upload;
	const publishAt = steps.findIndex((s) => s.do === "publish");
	const signedOut = new RegExp(recipe.signedOutUrl, "i");
	const value = (field) => (field === "title" ? post.title || post.caption.split("\n")[0] || "Video" : post.caption);
	let failedAt = null;
	for (let i = 0; i < steps.length; i++) {
		const s = steps[i];
		if (win.isDestroyed()) return report({ state: "failed", error: "The window was closed before the post was published. Press Retry." });
		void report({ state: "uploading", progress: (i / steps.length) * 0.9, stage: `${recipe.name}: ${s.label}` });
		const stepStart = Date.now();
		try {
			if (s.do === "goto") {
				await win.loadURL(shareUrl(s.url)).catch(() => {});
				if (signedOut.test(win.webContents.getURL())) {
					win.close();
					return report({ state: "failed", error: `${recipe.name} signed Gaziyav out. Press Connect, then Retry.` });
				}
				continue;
			}
			if (s.do === "wait") {
				const t0 = Date.now();
				let ok = false;
				while (page.alive() && Date.now() - t0 < stepLimit(s.timeout ?? 20000)) {
					if (s.text && new RegExp(s.text, "i").test(await page.text().catch(() => ""))) ok = true;
					if (!ok && s.find && (await page.find(s.find).catch(() => null))) ok = true;
					if (ok) break;
					await page.sleep(700);
				}
				if (!ok && !s.optional) throw new ShareStepError(s.label);
				continue;
			}
			const finds = s.do === "privacy" ? s.options[post.privacy] || s.options.public : s.find;
			const id = await page.waitFor(finds, stepLimit(s.timeout ?? (s.optional ? 5000 : 20000)), s.do === "publish");
			if (!id) {
				if (s.optional) continue;
				throw new ShareStepError(s.label);
			}
			if (s.do === "file") await page.send("DOM.setFileInputFiles", { objectId: id, files: [post.file] });
			else if (s.do === "type") await page.type(id, value(s.value));
			else await page.click(id);
			await page.sleep(s.do === "file" ? 1500 : 700);
		} catch (error) {
			failedAt = { step: s, index: i, error };
			// What the page showed when the step failed, for the next recipe fix (never the caption or the file).
			const seen = (await page.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 600);
			studioLog(`[share] ${recipe.name}: step «${s.label}» (${s.do}) failed after ${Math.round((Date.now() - stepStart) / 1000)} s — ${error?.message || error}; url ${win.isDestroyed() ? "-" : win.webContents.getURL()}; page: ${seen}`);
			break;
		}
	}
	const publishLabel = publishAt >= 0 ? steps[publishAt].label : "Post";
	if (failedAt) {
		void report({
			state: "manual",
			stage:
				failedAt.index <= publishAt
					? `Gaziyav couldn't find «${failedAt.step.label}» on ${recipe.name}. Finish in the ${recipe.name} window: check the fields, then press ${publishLabel}.`
					: `Check the ${recipe.name} window: it hasn't confirmed the post yet.`,
		});
	}
	// Published when the page says so (also when the person finished it in the window).
	const d = recipe.done;
	const t0 = Date.now();
	const limit = failedAt ? 60 * 60_000 : stepLimit(d.timeout);
	while (page.alive() && Date.now() - t0 < limit) {
		const seen = (d.text && new RegExp(d.text, "i").test(await page.text().catch(() => ""))) || (d.find && (await page.find(d.find).catch(() => null)));
		if (seen) {
			let link = "";
			if (d.link) {
				const a = await page.waitFor(d.link, 5000);
				if (a) link = String((await page.on(a, "function () { return this.href || this.innerText || ''; }")) || "");
			}
			const url = /^https?:\/\//.test(link) ? link : user ? d.fallbackUrl.replace("{user}", user) : d.fallbackUrl.replace(/\{user\}\/?.*$/, "");
			await report({ state: "done", url, stage: failedAt ? `Finished in the ${recipe.name} window` : undefined });
			setTimeout(() => {
				if (!win.isDestroyed()) win.close();
			}, TEST ? 200 : 4000);
			return;
		}
		await page.sleep(1000);
	}
	if (!page.alive()) return report({ state: "failed", error: "The window was closed before the post was published. Press Retry." });
	await report({ state: "manual", stage: `Check the ${recipe.name} window: it hasn't confirmed the post. If it's posted, close the window.` });
}

let sharing = false;
setInterval(async () => {
	if (sharing || !serverReady) return;
	sharing = true;
	try {
		const { posts } = await shareApi("due");
		for (const post of posts || []) {
			if (!(await shareApi("claim", { id: post.id })).ok) continue;
			await sharePost(post).catch((error) => shareApi("report", { id: post.id, state: "failed", error: `The post stopped: ${error?.message || error}` }));
		}
	} catch {
	} finally {
		sharing = false;
	}
}, 2000).unref();

// Share (the editor's Share button): the Mac's own Share menu — AirDrop, Messages, Mail… — for a saved export.
// "missing" when the file was moved or deleted since, so the page can say so.
ipcMain.handle("studio:share", (event, file) => {
	if (!fromApp(event) || typeof file !== "string" || !path.isAbsolute(file)) return "missing";
	if (!fs.existsSync(file)) return "missing";
	if (TEST) testState.shared.push(file);
	else if (IS_MAC && mainWindow) new ShareMenu({ filePaths: [file] }).popup({ window: mainWindow });
	else shell.showItemInFolder(file);
	return "shared";
});

// A folder picker for settings (On-device AI → My library folder).
ipcMain.handle("studio:pick-folder", async (event, title) => {
	if (!fromApp(event)) return null;
	const testFolder = TEST ? process.env.STUDIO_TEST_PICK_FOLDER : undefined;
	if (testFolder && path.isAbsolute(testFolder)) return testFolder;
	const win = BrowserWindow.fromWebContents(event.sender) ?? undefined;
	const result = await dialog.showOpenDialog(win, { title: String(title || "Choose a folder"), properties: ["openDirectory"] });
	return result.canceled ? null : (result.filePaths[0] ?? null);
});

// Exports written to disk as they are encoded, and every file the editor saves through a dialog: modules/export-ipc.js
// (a file is never written under its final name; a journal remembers exports in flight; room is counted per volume).
let exportFiles = null;
// Each folder carries the pid of the app that made it («Gaziyav-export-<pid>-…»): a crash, a force quit or a power loss
// in the middle of a long export left its file (gigabytes, one more per retry) in the Mac's temp folder for good. At the
// start the folders of apps that no longer run go — never one of a running copy (the user's app and test copies share
// the temp folder).
const EXPORT_TEMP = /^Gaziyav-export-(\d+)-/;
const OLD_EXPORT_TEMP = /^Gaziyav-export-[A-Za-z0-9]{6}$/;
function sweepExportTemps() {
	const dir = app.getPath("temp");
	let names = [];
	try {
		names = fs.readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		const pid = Number(EXPORT_TEMP.exec(name)?.[1] ?? 0);
		if (!pid && OLD_EXPORT_TEMP.test(name)) {
			// Made by a build before the pid was in the name (mkdtemp's six random characters): no owner to ask, so only a
			// folder nothing has touched for a day goes — a running export (the user's app may be an older build) keeps
			// writing into its folder, which moves its newest file's time forward.
			try {
				const full = path.join(dir, name);
				const newest = Math.max(fs.statSync(full).mtimeMs, ...fs.readdirSync(full).map((f) => fs.statSync(path.join(full, f)).mtimeMs));
				if (Date.now() - newest < 24 * 3600 * 1000) continue;
			} catch {
				continue;
			}
			studioLog(`[studio] removing the temp file of an old export cut short: ${name}`);
			fs.promises.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
			continue;
		}
		if (!pid || pid === process.pid) continue;
		let running = true;
		try {
			process.kill(pid, 0);
		} catch (error) {
			running = error?.code === "EPERM";
		}
		if (running) continue;
		studioLog(`[studio] removing the temp file of an export cut short: ${name}`);
		fs.promises.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
	}
}

// Gaziyav AI's eyes: a picture of part of the window (the preview frame, the timeline) exactly as the user sees it,
// as a JPEG data URL no taller than maxHeight. Only the app's own page may ask.
ipcMain.handle("studio:capture", async (event, rect) => {
	if (!fromApp(event)) return null;
	const win = BrowserWindow.fromWebContents(event.sender);
	if (!win || win.isDestroyed()) return null;
	const n = (v) => Math.max(0, Math.round(Number(v) || 0));
	const area = rect && Number(rect.width) > 0 && Number(rect.height) > 0 ? { x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) } : undefined;
	try {
		const image = await win.webContents.capturePage(area);
		if (image.isEmpty()) return null;
		const maxHeight = Math.min(1440, Math.max(120, n(rect?.maxHeight) || 720));
		const scaled = image.getSize().height > maxHeight ? image.resize({ height: maxHeight, quality: "good" }) : image;
		return `data:image/jpeg;base64,${scaled.toJPEG(82).toString("base64")}`;
	} catch {
		return null;
	}
});

// A finished AI generation dragged out of Media → Generate like a file from Finder: dropped on the timeline or into
// Media it is imported the usual way. Only files the app saved itself (…/ai-results/) can be dragged.
ipcMain.on("studio:start-drag", (event, file) => {
	if (!fromApp(event) || typeof file !== "string" || !path.isAbsolute(file)) return;
	const realpath = fs.realpathSync.native || fs.realpathSync;
	let root;
	let real;
	try {
		root = realpath(path.join(process.env.LIPSYNC_HOME || app.getPath("userData"), "ai-results"));
		real = realpath(file);
	} catch {
		return;
	}
	const norm = (p) => (process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p);
	const rootCmp = norm(root);
	const prefix = rootCmp.endsWith(path.sep) ? rootCmp : rootCmp + path.sep;
	if (!norm(real).startsWith(prefix) || !/\.(mp4|mov|webm|png|jpe?g|webp|gif|mp3|wav|m4a|ogg)$/i.test(real)) return;
	try {
		if (!fs.statSync(real).isFile()) return;
	} catch {
		return;
	}
	let icon = /\.(png|jpe?g|webp|gif)$/i.test(real) ? nativeImage.createFromPath(real) : nativeImage.createEmpty();
	if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(process.resourcesPath, "electron.icns"));
	if (icon.isEmpty()) icon = nativeImage.createFromNamedImage("NSImageNameMultipleDocuments");
	event.sender.startDrag({ file: real, icon: icon.resize({ width: 96 }) });
});

// A finished job while the user is in another app: bounce the Dock icon and show a notification.
ipcMain.on("studio:notify", (event, payload) => {
	if (!fromApp(event) || !mainWindow) return;
	const title = String(payload?.title ?? "").slice(0, 120);
	// macOS keeps every notification in its own database, outside the space: with the space in use only the kind of
	// event goes there («Export done»), never what it was about (a file or project name, an error with a path)
	const body = workspace.isActive() ? "" : String(payload?.body ?? "").slice(0, 300);
	if (TEST) {
		testState.notifications.push({ title, body, focused: mainWindow.isFocused() });
		return;
	}
	if (mainWindow.isFocused()) return;
	if (IS_MAC) app.dock?.bounce("informational");
	if (Notification.isSupported()) {
		const note = new Notification({ title, body });
		note.on("click", () => {
			mainWindow?.show();
			mainWindow?.focus();
		});
		note.show();
	}
});

// ---------- App lifecycle ----------

// A test app is never seen by the owner (the lead, 11.11): no Dock icon, and a click on the Dock or a second launch
// never brings its window forward (one surfaced on his screen mid-day). STUDIO_TEST_SHOW=1 keeps the old behaviour.
const HIDDEN_TEST = TEST && process.env.STUDIO_TEST_SHOW !== "1";
if (HIDDEN_TEST && process.platform === "darwin") app.whenReady().then(() => app.dock?.hide());

app.on("second-instance", () => {
	if (HIDDEN_TEST) return;
	if (workspace.isLocked()) return undefined;
	const win = ensureWindow();
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
});

app.on("activate", () => {
	if (HIDDEN_TEST || !serverReady || workspace.isLocked()) return;
	const win = ensureWindow();
	win.show();
});

app.on("before-quit", () => {
	quitting = true;
});

app.on("will-quit", () => {
	try {
		agentHost.closeAll(); // the chat's agents (their process groups) end with the app
	} catch {}
	vpn.stop();
	server?.kill();
	reaper.stop();
	exportFiles?.quit();
});

// Mac apps keep running without windows (click the Dock icon to reopen); tests just quit.
// GPU / utility process crashes are logged (Chromium restarts the GPU process by itself).
// The GPU process died (a driver fault, a kill): Chromium starts a new one, but the editor's WebGPU device went with
// the old one and the player stayed blank, exports failed. The page reloads into the same project (its edits are
// saved), as after an editor crash; a third loss within a minute stops that (Chromium then draws without the GPU).
const gpuLosses = [];
app.on("child-process-gone", (_event, details) => {
	console.error(`[studio] ${details.type} process gone: ${details.reason} (exit code ${details.exitCode})`);
	studioLog(`[studio] ${details.type}${details.name ? ` (${details.name})` : ""} process gone: ${details.reason} (exit code ${details.exitCode})`);
	if (details.type !== "GPU" || details.reason === "clean-exit" || quitting) return;
	const now = Date.now();
	while (gpuLosses.length && now - gpuLosses[0] > 60_000) gpuLosses.shift();
	gpuLosses.push(now);
	// every loss reloads the page (its WebGPU device went with the process); losses in a row wait a little longer
	const wait = gpuLosses.length >= 3 ? 3000 : 500;
	if (gpuLosses.length >= 3) studioLog(`[studio] the GPU process was lost ${gpuLosses.length} times in a minute; the app stays open`);
	setTimeout(() => {
		for (const win of editorWindows()) reloadTelling(win, "gpu");
	}, wait);
});

app.on("window-all-closed", () => {
	// tests quit with their last window (no stray app), unless one checks the Mac's own way (mac-native: ⌘W, then the Dock)
	if (!IS_MAC || quitting || (TEST && process.env.STUDIO_TEST_STAY !== "1")) app.quit();
});

// Exported videos and every other file saved from the editor: a save dialog that starts in Movies — or in the work
// space's Export folder while it is open: the Mac's Movies folder is outside the encryption — and one rename into the
// chosen place when the file is whole (tests save straight to a folder). modules/export-ipc.js.
function handleDownloads() {
	// The editor's long jobs, one small file each (modules/jobs-journal.js): a kill loses none.
	jobsJournal.register({ fromApp });
	exportFiles = exportIpc.register({
		test: TEST,
		fromApp,
		ensureWindow,
		window: () => mainWindow,
		insideSpace,
		exportDir: () => (workspace.isUnlocked() ? path.join(workspace.dataRoot(), "Workspace", "Export") : app.getPath("videos")),
		lang: menuLang,
		log: studioLog,
	});
}
function insideSpace(file) {
	if (!workspace.isUnlocked()) return false;
	const realpath = fs.realpathSync.native || fs.realpathSync;
	const resolveReal = (p) => {
		try {
			return realpath(p);
		} catch {
			return path.resolve(p);
		}
	};
	const norm = (p) => (process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p);
	const rootDir = norm(resolveReal(workspace.dataRoot()));
	const root = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
	const target = norm(resolveReal(String(file || "")));
	return target === rootDir || target.startsWith(root);
}

/**
 * Opened straight from the disk image (read-only, and gone once it is ejected): one question, then Gaziyav moves
 * itself to Applications and relaunches from there. Kept anywhere else on the Mac, it is left where it is.
 */
function offerMoveToApplications() {
	if (TEST || !app.isPackaged || app.isInApplicationsFolder()) return false;
	const where = app.getAppPath();
	if (!where.startsWith("/Volumes/") && !where.includes("/AppTranslocation/")) return false;
	const choice = dialog.showMessageBoxSync({
		type: "question",
		message: "Move Gaziyav to Applications?",
		detail: "It is running from the disk image.",
		buttons: ["Move to Applications", "Not Now"],
		defaultId: 0,
		cancelId: 1,
	});
	if (choice !== 0) return false;
	try {
		return app.moveToApplicationsFolder();
	} catch (error) {
		studioLog(`[studio] move to Applications failed: ${error?.message ?? error}`);
		return false;
	}
}

/**
 * Provenance-preserving helper validation (QA-06): never strip macOS trust or quarantine attributes on launch.
 * If macOS refuses to execute a bundled helper (for example SIGKILL or EACCES/ENOEXEC on an unsigned or
 * improperly sealed build), fail closed on that helper, keep existing projects/profile and safe work available,
 * and report clear localized reinstall guidance.
 */
const helperValidationFailures = new Map();
let helperValidationNoticeShown = false;

function classifyHelperFailure(result) {
	if (!result) return "unknown";
	const code = result.error?.code;
	if (code === "EACCES" || code === "EPERM" || code === "ENOEXEC") return `os-denied:${code}`;
	if (code === "ENOENT") return "missing";
	if (result.error) return `spawn-error:${code || result.error.message || "error"}`;
	if (result.signal === "SIGKILL") return "os-killed:SIGKILL";
	if (result.signal) return `signal:${result.signal}`;
	if (typeof result.status === "number" && result.status !== 0) return `exit:${result.status}`;
	return null;
}

function formatHelperValidationNotice(failures, lang) {
	const ru = lang === "ru";
	const names = failures.map((item) => item.name).join(", ");
	const message = ru
		? "Не удалось запустить встроенный компонент"
		: "A bundled helper could not run";
	const detail = ru
		? `macOS заблокировала или отклонила встроенный компонент (${names}). Ваши проекты, профиль и файлы не затронуты — безопасные функции редактирования остаются доступны. Скачайте и переустановите официальную подписанную сборку Газияв, чтобы восстановить все инструменты.`
		: `macOS blocked or rejected a bundled helper (${names}). Your projects, profile, and files are untouched, and other safe editing work remains available. Download and reinstall an official signed copy of Gaziyav to restore full functionality.`;
	return { message, detail };
}

function notifyHelperValidationFailures() {
	if (TEST || helperValidationNoticeShown || helperValidationFailures.size === 0) return;
	const win = mainWindow;
	if (!win || win.isDestroyed()) return;
	helperValidationNoticeShown = true;
	const failures = Array.from(helperValidationFailures, ([name, reason]) => ({ name, reason }));
	const { message, detail } = formatHelperValidationNotice(failures, menuLang());
	dialog.showMessageBox(win, { type: "warning", message, detail, buttons: ["OK"] }).catch(() => {});
}

function reportHelperValidationFailure(name, reason) {
	if (!name || !reason || helperValidationFailures.has(name)) return;
	helperValidationFailures.set(name, reason);
	studioLog(`[studio] helper validation failed (${name}): ${reason}`);
	if (TEST) (testState.helperFailures ??= []).push({ name, reason });
	notifyHelperValidationFailures();
}

function validateBundledHelpers() {
	if (!IS_MAC || !app.isPackaged) return;
	const ffmpeg = path.join(process.resourcesPath, "bin", "ffmpeg");
	if (!fs.existsSync(ffmpeg)) return;
	const probe = spawnSync(ffmpeg, ["-version"], { stdio: "ignore", timeout: 5000 });
	const reason = classifyHelperFailure(probe);
	if (reason) reportHelperValidationFailure("ffmpeg", reason);
}

/**
 * The first run of a freshly installed yt-dlp waits while macOS checks its libraries (~8 s, once per install);
 * done here in the background, at low priority, so the user's first YouTube search or link answers at once.
 */
/**
 * macOS memory pressure (Resources/bin/mempressure, event-driven): on «warning» and «critical» the editor drops every
 * cache it can rebuild and the page's HTTP cache goes, before the system has to kill anything on an 8 GB Mac.
 */
function memoryPressure(level) {
	studioLog(`[studio] memory pressure: ${level}`);
	if (TEST) (testState.memoryPressure ??= []).push(level);
	if (level === "warning" || level === "critical") session.defaultSession.clearCache().catch(() => {});
	for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("studio:memory-pressure", level);
}
/**
 * The app in the background (perf round B): every window hidden or minimised, or another app in front for a minute —
 * the editor's media caches shrink by half (platform/memory-budget.ts); in front again they refill as frames show.
 * The same channel, levels «background» / «foreground». Hidden test apps never send it (a test sends it itself).
 */
let backgroundTimer = null;
function watchBackground() {
	if (HIDDEN_TEST) return;
	const away = () => BrowserWindow.getAllWindows().every((w) => w.isDestroyed() || !w.isVisible() || w.isMinimized());
	const set = (on, delay = 0) => {
		clearTimeout(backgroundTimer);
		backgroundTimer = setTimeout(() => memoryPressure(on ? "background" : "foreground"), delay);
	};
	const hook = (win) => {
		for (const ev of ["minimize", "hide"]) win.on(ev, () => away() && set(true));
		for (const ev of ["restore", "show"]) win.on(ev, () => set(false));
	};
	BrowserWindow.getAllWindows().forEach(hook);
	app.on("browser-window-created", (_event, win) => hook(win));
	app.on("did-resign-active", () => set(true, 60_000));
	app.on("did-become-active", () => set(false));
}
function watchMemoryPressure() {
	watchBackground();
	const bin = path.join(process.resourcesPath, "bin", "mempressure");
	if (!app.isPackaged || !fs.existsSync(bin)) return;
	try {
		const child = require("node:child_process").spawn(bin, [], { stdio: ["pipe", "pipe", "ignore"] });
		child.on("error", (error) => {
			const reason = classifyHelperFailure({ error });
			if (reason) reportHelperValidationFailure("mempressure", reason);
		});
		child.on("exit", (_code, signal) => {
			if (signal === "SIGKILL") reportHelperValidationFailure("mempressure", "os-killed:SIGKILL");
		});
		let pending = "";
		child.stdout.on("data", (chunk) => {
			pending += chunk;
			const lines = pending.split("\n");
			pending = lines.pop();
			for (const line of lines) if (/^(normal|warning|critical)$/.test(line.trim())) memoryPressure(line.trim());
		});
	} catch {}
}
if (TEST) globalThis.__studioTest.memoryPressure = memoryPressure;

/**
 * macOS thermal state (Resources/bin/thermal, event-driven): the server pauses every model while the Mac is hot
 * (serious, critical: SIGSTOP) and continues them when it cools (POST /api/ondevice/thermal); the page shows the pause
 * in its job list (studio:thermal). STUDIO_FAKE_THERMAL=serious|… is the level at start (tests, a dev Mac that never
 * heats); in test mode __studioTest.thermal(level) is the same report.
 */
let thermalLevel = null;
/** The level the server (and the page) is told about: it is sent again when the server comes back — a new engine knows nothing of it. */
function publishThermal(level) {
	fetch(`${ORIGIN}/api/ondevice/thermal`, { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify({ level }) }).catch(() => {});
	for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("studio:thermal", level);
}
function thermal(level) {
	if (!/^(nominal|fair|serious|critical)$/.test(level) || level === thermalLevel) return;
	thermalLevel = level;
	studioLog(`[studio] thermal: ${level}`);
	if (TEST) (testState.thermal ??= []).push(level);
	publishThermal(level);
}
function watchThermal() {
	const fake = String(process.env.STUDIO_FAKE_THERMAL || "").trim().toLowerCase();
	if (fake) {
		thermal(fake);
		return;
	}
	const bin = path.join(process.resourcesPath, "bin", "thermal");
	if (!app.isPackaged || !fs.existsSync(bin)) return;
	try {
		const child = require("node:child_process").spawn(bin, [], { stdio: ["pipe", "pipe", "ignore"] });
		child.on("error", (error) => {
			const reason = classifyHelperFailure({ error });
			if (reason) reportHelperValidationFailure("thermal", reason);
		});
		child.on("exit", (_code, signal) => {
			if (signal === "SIGKILL") reportHelperValidationFailure("thermal", "os-killed:SIGKILL");
		});
		let pending = "";
		child.stdout.on("data", (chunk) => {
			pending += chunk;
			const lines = pending.split("\n");
			pending = lines.pop();
			for (const line of lines) thermal(line.trim());
		});
	} catch {}
}
if (TEST) globalThis.__studioTest.thermal = thermal;

/**
 * The Force Touch trackpad's tap (Resources/bin/haptic, NSHapticFeedbackManager): the page asks for one with
 * studioApp.haptic(kind) when a snap engages, a guide aligns, a trim reaches its end or a drop lands (src/haptics, which
 * rate-limits and honours Settings → General → Trackpad feedback). One line per tap to the helper's stdin; the helper
 * ends when the pipe closes, so it never outlives the app. In test mode the helper also writes each tap with its time
 * to STUDIO_HAPTIC_LOG (default <STUDIO_TEST_OUT>/haptic.log).
 */
const HAPTIC_PATTERN = { snap: "alignment", align: "alignment", limit: "level", drop: "generic" };
let hapticChild = null;
let hapticFailures = 0;
function startHaptic() {
	if (hapticChild || hapticFailures > 3 || process.platform !== "darwin") return hapticChild;
	const bin = path.join(process.resourcesPath, "bin", "haptic");
	if (!app.isPackaged || !fs.existsSync(bin)) return null;
	try {
		const env = { ...process.env };
		if (TEST) env.HAPTIC_LOG = process.env.STUDIO_HAPTIC_LOG || (process.env.STUDIO_TEST_OUT ? path.join(process.env.STUDIO_TEST_OUT, "haptic.log") : "");
		else delete env.HAPTIC_LOG;
		const child = require("node:child_process").spawn(bin, [], { stdio: ["pipe", "ignore", "ignore"], env });
		child.on("error", (error) => {
			const reason = classifyHelperFailure({ error });
			if (reason) reportHelperValidationFailure("haptic", reason);
		});
		child.stdin.on("error", () => {});
		child.on("exit", (_code, signal) => {
			if (hapticChild === child) hapticChild = null;
			hapticFailures += 1;
			if (signal === "SIGKILL") reportHelperValidationFailure("haptic", "os-killed:SIGKILL");
		});
		hapticChild = child;
	} catch {}
	return hapticChild;
}
ipcMain.on("studio:haptic", (event, kind) => {
	if (!fromApp(event) || typeof kind !== "string" || !Object.hasOwn(HAPTIC_PATTERN, kind)) return;
	const pattern = HAPTIC_PATTERN[kind];
	if (TEST) (testState.haptics ??= []).push({ kind, at: Date.now() });
	startHaptic()?.stdin.write(`${pattern} ${kind}\n`);
});
app.on("will-quit", () => {
	try {
		hapticChild?.stdin.end();
	} catch {}
});

/** The space locked with the Mac and that stopped a job (an export, an AI job): said once, after unlocking. */
function tellLockNotice() {
	const notice = workspace.lockNotice?.();
	if (!notice?.cut?.length) return;
	const ru = menuLang() === "ru";
	const why = { sleep: ru ? "Mac ушёл в сон" : "the Mac went to sleep", "screen locked": ru ? "экран Mac заблокировался" : "the Mac's screen locked", screensaver: ru ? "включилась заставка" : "the screensaver started", "another user": ru ? "Mac перешёл к другому пользователю" : "another user took over the Mac" }[notice.reason] ?? notice.reason;
	const message = ru ? "Работа была остановлена" : "A job was stopped";
	const detail = ru ? `Газияв заблокировался, когда ${why}, и остановил то, что выполнялось (${notice.cut.join(", ")}). Проект сохранён — запустите заново.` : `Gaziyav locked when ${why} and stopped what was running (${notice.cut.join(", ")}). Your project is saved — run it again.`;
	if (TEST) {
		(testState.lockNotices ??= []).push({ reason: notice.reason, cut: notice.cut });
		return;
	}
	const win = ensureWindow();
	win.webContents.once("did-finish-load", () => dialog.showMessageBox(win, { type: "info", message, detail, buttons: ["OK"] }).catch(() => {}));
}

function warmYtdlp() {
	if (!app.isPackaged) return;
	// Not carried any more (fetched on the first import by link, without the download flag): nothing to warm then.
	const bin = path.join(process.resourcesPath, "bin", "yt-dlp");
	if (!fs.existsSync(bin)) return;
	try {
		const child = require("node:child_process").spawn("/usr/bin/nice", ["-n", "15", bin, "--version"], { stdio: "ignore", detached: false });
		child.on("error", () => {});
	} catch {}
}

app.whenReady().then(async () => {
	studioLog(`[studio] start ${app.getVersion()} electron ${process.versions.electron}${TEST ? " (test)" : ""}`);
	if (offerMoveToApplications()) return;
	// Nothing of this bundle left behind: leftovers of the last run go now, a job's orphans every 15 s, and a guard
	// sweeps after a kill -9 of the app (modules/reaper.js).
	if (IS_MAC && app.isPackaged) reaper.start({ bundle: path.resolve(process.execPath, "..", "..", ".."), profile: app.getPath("userData"), log: studioLog });
	if (workspace.isLocked()) return undefined;
	workspace.register({ origin: ORIGIN, log: studioLog });
	loadPrefs();
	workspace.rememberLanguage(prefs.language);
	applyTheme();
	nativeTheme.on("updated", () => mainWindow?.setBackgroundColor(themeBackground()));
	buildMenu();
	handleDownloads();
	sweepExportTemps();
	exportFiles.sweep();
	await vpn.start().catch((error) => studioLog(`[vpn] ${error?.message ?? error}`));
	await vpn.applyToSession(session.defaultSession);
	// The window (and its renderer) warms up while the server starts.
	createWindow();
	// the Claude chat column (modules/agent-host.js): nothing of it starts before the column is first shown
	try {
		agentHost.register({ getWindow: () => mainWindow, origin: ORIGIN, test: TEST, log: studioLog, language: menuCode, fromApp, insideSpace });
		agentHost.onOpen((open) => {
			const it = Menu.getApplicationMenu()?.getMenuItemById("chat");
			if (it) it.checked = open;
		});
	} catch (error) {
		studioLog(`[chat] not started: ${error?.message ?? error}`);
	}
	// a second display: detected now and on every connect / disconnect / change (modules/displays.js)
	try {
		displays.register({ getMain: () => mainWindow, test: TEST, log: studioLog, language: menuCode, rebuildMenu: buildMenu, origin: ORIGIN });
	} catch (error) {
		studioLog(`[displays] not started: ${error?.message ?? error}`);
	}
	// the user's media used where they are, handed to the window as files when a project opens (modules/originals.js)
	require("./modules/originals").register({ log: studioLog, own: [app.getPath("userData"), SUPPORT_DIR, path.join(app.getPath("userData"), "Studio")], fromApp });
	// «ТВ и кино»: a channel's official page in Safari when it can't play inside Gaziyav (modules/tv.js)
	// edition never loads it (its files stay on disk untouched: modules/edition.js WORKSPACE)
	try {
		await startServer();
	} catch (error) {
		const message = String(error?.message ?? error);
		// The reason goes to the log, not only into the dialog: a test copy has nobody to click the box away (it
		// would hang on the splash for ever), and the owner's own crash log must say why the editor never came up.
		studioLog("[server] the editor server did not start:", message);
		if (!TEST) dialog.showErrorBox("Gaziyav could not start", message);
		quitting = true;
		server?.kill();
		app.quit();
		return;
	}
	serverReady = true;
	// (after a restart inside the space: back on the project that was open)
	ensureWindow().webContents.loadURL(`${ORIGIN}${workspace.resumePath() ?? "/projects"}`);
	validateBundledHelpers();
	tellLockNotice();
	warmYtdlp();
	watchMemoryPressure();
	watchThermal();
	startHaptic();
	ensureWindow().webContents.once("did-finish-load", notifyHelperValidationFailures);
	// The «with models» build: its AI sets itself up in the background (asking for the status starts it).
	if (fs.existsSync(path.join(process.resourcesPath, "seed", "seed.json"))) {
		fetch(`${ORIGIN}/api/ondevice/status`, { headers: { "X-Studio": "1" } }).catch(() => {});
	}
	// The quiet background download of the small AI models (ondevice/background.ts): once a project was ever opened, it
	// continues a couple of minutes after each launch. Asking for its status arms it; nothing shows.
	setTimeout(() => fetch(`${ORIGIN}/api/ondevice/background`, { headers: { "X-Studio": "1" } }).catch(() => {}), 5000).unref?.();
});


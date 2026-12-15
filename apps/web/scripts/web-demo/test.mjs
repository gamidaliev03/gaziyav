// The proof of Gaziyav in the browser: serves the built site from a sub-path and drives it in a plain sandboxed
// Chromium window (the project's own Electron: no preload, no node integration — only a browser), or in Brave headless
// with a throwaway profile (GZ_BROWSER=brave). Checks: the landing page in English and Russian by browser language;
// direct sample access, reload, an Auto edit preview, the project library and archive round trip; a cut (⌘B), a trim (W), a title, undo / redo change the timeline as the app's
// suites assert; a look switches; an export writes an MP4 with the right frame count (in memory and streamed to a
// file); requests after load (to the server and to any other host); the console; offline start through the worker.
//   node scripts/web-demo/test.mjs <site dir> [port=4011] [debug port=10011]
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const [SITE_DIR, PORT = "4011", DEBUG = "10011"] = process.argv.slice(2);
const SITE = path.resolve(SITE_DIR);
const BASE = "/gaziyav-test";
const SCRATCH = process.env.GZ_SCRATCH ?? fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-web-"));
const BROWSER = process.env.GZ_BROWSER ?? "electron";
const ELECTRON = process.env.GZ_ELECTRON;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
	results.push({ name, ok: !!ok, detail });
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

// ---- the static server (sub-path, ranges), every request logged
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp4": "video/mp4", ".m4a": "audio/mp4", ".txt": "text/plain" };
const served = [];
// Chromium may revalidate its worker after navigation even when every editor request hits the cache.
// An ordinary page request, including one to sw.js, must still fail the cache-only assertion.
const workerProbe = (r) => r.path === BASE + "/sw.js" && r.workerUpdate;
let online = true;
const server = http.createServer((req, res) => {
	const url = new URL(req.url ?? "/", "http://x");
	served.push({ t: Date.now(), path: url.pathname, workerUpdate: req.headers["service-worker"] === "script" });
	if (!online) {
		console.log("OFFLINE request", url.pathname);
		req.socket.destroy();
		return;
	}
	if (!url.pathname.startsWith(`${BASE}/`)) {
		res.writeHead(url.pathname === BASE ? 301 : 404, url.pathname === BASE ? { Location: `${BASE}/` } : {});
		return res.end();
	}
	let file = path.join(SITE, decodeURIComponent(url.pathname.slice(BASE.length)));
	if (file !== SITE && !file.startsWith(SITE + path.sep)) return res.writeHead(403).end();
	if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
		if (!url.pathname.endsWith("/")) {
			res.writeHead(301, { Location: `${url.pathname}/${url.search}` });
			return res.end();
		}
		file = path.join(file, "index.html");
	}
	if (!fs.existsSync(file)) {
		res.writeHead(404, { "Content-Type": "text/html" });
		return res.end(fs.readFileSync(path.join(SITE, "404.html")));
	}
	const size = fs.statSync(file).size;
	const headers = { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "max-age=600" };
	const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
	if (range) {
		const start = range[1] ? Number(range[1]) : size - Number(range[2]);
		const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
		res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
		return fs.createReadStream(file, { start, end }).pipe(res);
	}
	res.writeHead(200, { ...headers, "Content-Length": size });
	fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(Number(PORT), "127.0.0.1", r));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SITE_URL = `${ORIGIN}${BASE}/`;

// ---- the browser
const profile = path.join(SCRATCH, `profile-${BROWSER}`);
const downloads = path.join(SCRATCH, `downloads-${BROWSER}`);
fs.rmSync(profile, { recursive: true, force: true });
fs.rmSync(downloads, { recursive: true, force: true });
fs.mkdirSync(downloads, { recursive: true });
let child;
if (BROWSER === "brave") {
	child = spawn("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", `--remote-debugging-port=${DEBUG}`, "about:blank"], { stdio: "ignore" });
} else {
	const main = path.join(SCRATCH, "electron-browser", "main.js");
	fs.mkdirSync(path.dirname(main), { recursive: true });
	fs.writeFileSync(
		main,
		`// A plain browser window: sandboxed, no preload, no node integration. Downloads land in the test folder.
const { app, BrowserWindow, session } = require("electron");
app.commandLine.appendSwitch("remote-debugging-port", ${JSON.stringify(DEBUG)});
app.setPath("userData", ${JSON.stringify(profile)});
app.whenReady().then(() => {
	session.defaultSession.on("will-download", (_e, item) => item.setSavePath(require("path").join(${JSON.stringify(downloads)}, item.getFilename())));
	const w = new BrowserWindow({ width: 1440, height: 900, show: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
	w.loadURL("about:blank");
});
app.on("window-all-closed", () => app.quit());
`,
	);
	fs.writeFileSync(path.join(path.dirname(main), "package.json"), JSON.stringify({ name: "plain-browser", main: "main.js" }));
	child = spawn(ELECTRON, [path.dirname(main)], { stdio: "ignore" });
}
const stop = () => {
	try {
		child.kill("SIGTERM");
	} catch {}
	server.close();
};
process.on("exit", stop);

async function target() {
	for (let i = 0; i < 80; i++) {
		try {
			const list = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json();
			const page = list.find((t) => t.type === "page");
			if (page) return page.webSocketDebuggerUrl;
		} catch {}
		await sleep(250);
	}
	throw new Error("no browser page");
}

// ---- a tiny CDP client
const ws = new WebSocket(await target());
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener("message", (m) => {
	const msg = JSON.parse(m.data);
	if (msg.id && pending.has(msg.id)) {
		const { resolve, reject } = pending.get(msg.id);
		pending.delete(msg.id);
		msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
	} else for (const l of listeners) l(msg);
});
const send = (method, params = {}) =>
	new Promise((resolve, reject) => {
		const id = ++seq;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
const evaluate = async (expr) => {
	const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
	if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""}`.slice(0, 400));
	return r.result.value;
};
const waitFor = async (expr, ms = 60000, label = expr) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		try {
			if (await evaluate(expr)) return true;
		} catch {}
		await sleep(250);
	}
	throw new Error(`timeout: ${label}`);
};
const key = async (code, k, modifiers = 0) => {
	const base = { code, key: k, modifiers, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0 };
	await send("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(k.length === 1 && !modifiers ? { text: k } : {}) });
	await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
	await sleep(300);
};
const click = async (sel) => {
	const b = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
	if (!b) throw new Error(`no ${sel}`);
	for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: b.x, y: b.y, button: "left", clickCount: 1 });
	await sleep(350);
};
const waitForDownload = async (extension, expectedSize) => {
	const end = Date.now() + 30000;
	while (Date.now() < end) {
		const name = fs.readdirSync(downloads).find((file) => file.endsWith(extension));
		if (name) {
			const file = path.resolve(downloads, name);
			const size = fs.statSync(file).size;
			if (size && (expectedSize === undefined || size === expectedSize)) return file;
		}
		await sleep(150);
	}
	throw new Error(`missing or incomplete ${extension} download`);
};
const META = 4,
	SHIFT = 8;

const consoleErrors = [];
const requests = [];
listeners.push((msg) => {
	if (msg.method === "Runtime.consoleAPICalled" && (msg.params.type === "error" || msg.params.type === "warning"))
		consoleErrors.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200)}`);
	if (msg.method === "Runtime.exceptionThrown") consoleErrors.push(`exception: ${msg.params.exceptionDetails.exception?.description?.slice(0, 200) ?? msg.params.exceptionDetails.text}`);
	if (msg.method === "Log.entryAdded" && (msg.params.entry.level === "error" || msg.params.entry.level === "warning")) consoleErrors.push(`log ${msg.params.entry.level}: ${msg.params.entry.text.slice(0, 200)} ${msg.params.entry.url ?? ""}`);
	if (msg.method === "Network.requestWillBeSent") requests.push({ t: Date.now(), id: msg.params.requestId, method: msg.params.request.method, url: msg.params.request.url });
	// where each answer came from: the network, or the worker's copy / the browser's cache
	if (msg.method === "Network.responseReceived") {
		const r = msg.params.response;
		const q = requests.find((x) => x.id === msg.params.requestId);
		if (q) q.local = !!(r.fromServiceWorker || r.fromDiskCache || r.fromPrefetchCache || r.fromEarlyHints);
	}
});
await send("Runtime.enable");
await send("Log.enable");
await send("Network.enable");
await send("Page.enable");
// headless Brave starts at 800×600: the editor's window size (no extra command-line switch)
if (BROWSER === "brave") await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
if (BROWSER === "brave") await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads }).catch(() => {});
const ua = (await send("Browser.getVersion")).userAgent;
const lang = (l) => send("Network.setUserAgentOverride", { userAgent: ua, acceptLanguage: l, platform: "MacIntel" });
const go = async (url) => {
	await send("Page.navigate", { url });
	await sleep(600);
	await waitFor(`document.readyState === "complete"`, 30000, `load ${url}`);
};
const clearSite = () => send("Storage.clearDataForOrigin", { origin: ORIGIN, storageTypes: "all" });

try {
	// ---- 1. the landing page by browser language
	if (process.env.GZ_SKIP_LANDING !== "1") {
		const copy = JSON.parse(fs.readFileSync(new URL("./site/texts.json", import.meta.url), "utf8"));
		for (const code of ["en", "ru"]) {
			await clearSite();
			await lang(code === "ru" ? "ru-RU,ru,en" : "en-US,en");
			await go(SITE_URL);
			const pathname = code === "ru" ? BASE + "/ru/" : BASE + "/";
			await waitFor(`location.pathname === ${JSON.stringify(pathname)} && document.readyState === "complete" && localStorage.getItem("gaziyav.language") === "${code}"`, 10000, "localized landing");
			const landing = await evaluate(`(() => {
				const el = s => document.querySelector(s);
				const links = [...document.querySelectorAll("a")];
				return {
					lang: document.documentElement.lang, h1: el("h1")?.textContent,
					entries: links.filter(a => a.href === el(".hero .primary")?.href).length, start: el(".hero .primary")?.href,
					sample: el(".hero .secondary")?.href, startLabel: el(".hero .primary")?.textContent,
					sampleLabel: el(".hero .secondary")?.textContent,
					og: el('meta[property="og:image"]')?.content, csp: !!el('meta[http-equiv="Content-Security-Policy"]'),
					release: links.some(a => a.href.endsWith("/releases/latest")),
					win: links.some(a => /windows/i.test(a.textContent)),
					browser: /Windows, Linux/.test(document.body.innerText),
					tours: links.filter(a => a.href.includes("tour/")).map(a => a.href),
					bytes: performance.getEntriesByType("resource").concat(performance.getEntriesByType("navigation"))
						.reduce((n, e) => n + (e.transferSize || e.encodedBodySize || 0), 0)
				};
			})()`);
			const words = copy[code];
			check(`landing ${code}: localized headline, preview and CSP`, landing.lang === code && landing.h1 === words.t_h1 && landing.csp && landing.og?.endsWith("/og-170-" + code + ".jpg"), JSON.stringify(landing));
			check(`landing ${code}: start editing and open sample are distinct direct links`, landing.start === SITE_URL + "editor/?start&lang=" + code && landing.entries === 1 && landing.sample === SITE_URL + "editor/?start&create=circus&lang=" + code && landing.startLabel === words.t_start && landing.sampleLabel === words.t_sample);
			check(`landing ${code}: under 300 KB before interaction, no video requested`, landing.bytes > 0 && landing.bytes < 300 * 1024 && !served.some(r => r.path.endsWith(".mp4")), Math.round(landing.bytes / 1024) + " KB");
			const tourOk = [];
			for (const href of new Set(landing.tours)) tourOk.push(href.startsWith(SITE_URL) && (await fetch(href)).ok);
			check(`landing ${code}: Mac release, browser on other platforms, local tour links live`, landing.release && !landing.win && landing.browser && tourOk.every(Boolean));
			await click('[data-look="cool"]');
			check(`landing ${code}: preview grade changes without loading the film`, await evaluate(`document.querySelector(".hero").dataset.grade === "cool" && !document.querySelector(".hero video").hasAttribute("src")`));
		}
		await click("[data-lang]");
		await waitFor(`document.documentElement.lang === "en" && location.pathname === "${BASE}/"`, 8000, "switch language");
		check("the language switch goes to English and is remembered", await evaluate(`localStorage.getItem("gaziyav.language") === "en"`));
	}

	// Home must stay light until an editing action. Check the page, excluding background worker traffic.
	await clearSite();
	await go(`${SITE_URL}editor/?start`);
	await waitFor(`!!document.querySelector("[data-create-prompt]")`, 20000, "video brief");
	check("creation is available before opening an editor",await evaluate(`["video","story","image","audio","edit"].every(key=>document.querySelector('[data-launch-tab="'+key+'"]')) && !!document.querySelector("[data-start-tape]")`));
	await click('[data-launch-tab="edit"]');
	await waitFor(`!!document.querySelector("[data-start-brief]")`, 5000, "editing brief");
	await sleep(2200);
	const heavy = await evaluate(`performance.getEntriesByType("resource")
		.filter(r => /[.]wasm|font-atlas|font-chunk-/.test(r.name)).map(r => r.name)`);
	check("an empty library waits for intent before loading the renderer or font sheets", heavy.length === 0, heavy.join(" "));
	check("visiting home creates no project", await evaluate(`!sessionStorage.getItem("gzdemo.tab-project") && !document.querySelector("[data-start-project]")`));

	// ---- 2. the editor opens with the sample (Russian browser: the Russian sample and UI)
	await clearSite();
	await lang("ru-RU,ru");
	consoleErrors.length = 0;
	const t0 = Date.now();
	await go(`${SITE_URL}editor/?sample`);
	await waitFor(`document.documentElement.dataset.demoReady === "1"`, Number(process.env.GZ_READY_MS ?? 180000), "editor ready");
	await waitFor(`!!document.querySelector("[data-timeline-element-id]")`, 30000, "timeline drawn");
	const readyMs = Date.now() - t0;
	await sleep(1500);
	const resources = await evaluate(`performance.getEntriesByType("resource").map(r => r.name)`);
	check("the editor downloads the renderer once", resources.filter((name) => name.endsWith(".wasm")).length === 1);
	check("font preview sheets wait for the picker", resources.every((name) => !/font-atlas|font-chunk-/.test(name)));
	const loadBytes = await evaluate(`performance.getEntriesByType("resource").concat(performance.getEntriesByType("navigation")).reduce((n, e) => n + (e.transferSize || 0), 0)`);
	const ED = "window.__studioBridge.editor()";
	const TR = `${ED}.scenes.getActiveScene().tracks`;
	const S = await evaluate(`window.__studioBridge.ticksPerSecond()`);
	const state = () => evaluate(`(() => { const t = ${TR}; const m = (e) => ({ id: e.id, type: e.type, s: e.startTime / ${S}, d: e.duration / ${S}, text: e.params?.content ?? e.content ?? null }); return { main: t.main.elements.map(m), overlay: t.overlay.flatMap((x) => x.elements.map(m)), audio: t.audio.flatMap((x) => x.elements.map(m)) }; })()`);
	let st = await state();
	check("the editor opens with the sample project (3 clips, voice + music, a title)", st.main.length === 3 && st.audio.length === 2 && st.overlay.some((e) => e.type === "text"), `${readyMs} ms; main ${st.main.length}, audio ${st.audio.length}, overlay ${st.overlay.map((e) => e.type)}`);
	const tabId = () => evaluate(`sessionStorage.getItem("gzdemo.tab-project")`);
	const sampleId = await tabId();
	const cleanEditor = `location.pathname === "${BASE}/editor/" && !location.search && !location.hash`;
	check("sample action consumed, project selected in this tab", !!sampleId && await evaluate(cleanEditor));
	const reloadProject = async (label) => {
		const oldPage = await evaluate("performance.timeOrigin");
		await send("Page.reload", { ignoreCache: false });
		await waitFor(`performance.timeOrigin !== ${oldPage} && document.documentElement.dataset.demoReady === "1" && !!document.querySelector("[data-timeline-element-id]")`, 120000, label);
	};
	await reloadProject("reopen sample without repeating the action");
	const original = st;
	st = await state();
	check("a plain reload keeps the same sample and tracks", await tabId() === sampleId && await evaluate(cleanEditor) && JSON.stringify(original) === JSON.stringify(st));
	const beforePlay = await evaluate(`${ED}.playback.getCurrentTime()`);
	await key("Space", " ");
	await waitFor(`${ED}.playback.getCurrentTime() > ${beforePlay} + ${S} / 4`, 8000, "sample playback advances");
	await key("Space", " ");
	const afterPlay = await evaluate(`${ED}.playback.getCurrentTime()`);
	check("Play advances the sample timeline and Pause stops playback", afterPlay > beforePlay && !await evaluate(`${ED}.playback.getIsPlaying()`), `${((afterPlay - beforePlay) / S).toFixed(2)} seconds played`);
	const ui = await evaluate(`({ lang: document.documentElement.lang, file: document.querySelector("[data-demo-file]")?.textContent, export: document.querySelector("[data-demo-export]")?.textContent, demoWord: /\\bdemo\\b|демо/i.test(document.body.innerText), tabs: [...document.querySelectorAll("[data-tab-group]")].map((e) => e.getAttribute("data-tab-group")), title: JSON.stringify(${TR}.overlay.flatMap((x) => x.elements).find((e) => e.type === "text")) })`);
	check("the editor speaks Russian (UI and sample), never says «demo»", ui.lang === "ru" && ui.file === "Файл" && ui.export === "Экспорт" && !ui.demoWord && /Последний свет/.test(ui.title ?? ""), JSON.stringify(ui));
	check("the panel's groups: Media, Sounds, Text, Effects, AI tools", JSON.stringify(ui.tabs) === JSON.stringify(["media", "sounds", "text", "effects", "avatar"]), JSON.stringify(ui.tabs));
	await click('[data-tab-group="avatar"]');
	await waitFor(`!!document.querySelector("[data-assets-panel] [data-studio]")`, 15000, "AI tools");
	check("AI tools have one entry per task and no edit form", await evaluate(`(() => {
		const menu = document.querySelector("[data-assets-panel] [data-studio]");
		const tasks = [...menu.querySelectorAll("[data-studio-task]")].map(el => el.dataset.studioTask);
		return ["voice","cutout","video","image","dub","lipsync","generate-image","generate-video","animate"].every(key => tasks.includes(key))
			&& new Set(tasks).size === tasks.length && !document.querySelector("[data-cut-brief]");
	})()`));
	await click('[data-tab-group="media"]');
	await click("[data-cut-toggle]");
	await waitFor(`!!document.querySelector('[role="dialog"] [data-cut-director] [data-cut-brief]')`, 15000, "local Auto edit panel");
	await click("[data-cut-brief]");
	await send("Input.insertText", { text: "Быстрый ролик 16:9 на 3 секунды с титром «Закат»" });
	await waitFor(`!!document.querySelector('[data-cut-action="preview"]:enabled')`, 5000, "brief entered");
	await click('[data-cut-action="preview"]');
	await waitFor(`!!document.querySelector("[data-cut-plan]") && !!document.querySelector('[data-cut-action="apply"]:enabled')`, 30000, "local edit plan");
	const plan = await evaluate(`document.querySelector("[data-cut-plan]").innerText`);
	check("Auto edit previews the requested title without changing the timeline", plan.includes("Закат") && JSON.stringify(st) === JSON.stringify(await state()), plan.slice(0, 180));
	await key("Escape", "Escape");
	await waitFor(`!document.querySelector("[data-cut-plan]")`, 5000, "close edit preview");
	const serverAtReady = served.length;
	const requestsAtReady = requests.length;

	// ---- 3. cut, trim, title, undo / redo (the app's own keys, as its timeline suites press them)
	const first = st.main[0];
	await click(`[data-timeline-element-id="${first.id}"]`);
	await evaluate(`${ED}.playback.seek({ time: ${Math.round(2 * S)} })`);
	await sleep(300);
	await key("KeyB", "b", META);
	st = await state();
	check("⌘B cuts the first clip at 2 s (two pieces 0–2, 2–4)", st.main.length === 4 && Math.abs(st.main[0].d - 2) < 0.05 && Math.abs(st.main[1].s - 2) < 0.05, JSON.stringify(st.main.map((e) => [e.s, e.d])));
	await key("KeyZ", "z", META);
	st = await state();
	check("⌘Z undoes the cut", st.main.length === 3, `${st.main.length} clips`);
	await key("KeyZ", "z", META | SHIFT);
	st = await state();
	check("⇧⌘Z redoes it", st.main.length === 4, `${st.main.length} clips`);
	const second = st.main[1];
	await click(`[data-timeline-element-id="${second.id}"]`);
	await evaluate(`${ED}.playback.seek({ time: ${Math.round(3 * S)} })`);
	await sleep(300);
	const lenBefore = (await state()).main.reduce((n, e) => n + e.d, 0);
	await key("KeyW", "w");
	st = await state();
	const lenAfter = st.main.reduce((n, e) => n + e.d, 0);
	check("W trims the selected clip's end to the playhead (the timeline 1 s shorter, closed up)", Math.abs(lenBefore - lenAfter - 1) < 0.05, `${lenBefore.toFixed(2)} → ${lenAfter.toFixed(2)} s`);
	await key("KeyZ", "z", META);
	check("⌘Z gives the trim back", Math.abs((await state()).main.reduce((n, e) => n + e.d, 0) - lenBefore) < 0.05);
	const textsBefore = (await state()).overlay.filter((e) => e.type === "text").length;
	await click(`[data-tab-group="text"]`);
	await waitFor(`!!document.querySelector("[data-assets-panel] [data-tile-add]")`, 10000, "text tiles");
	await click(`[data-assets-panel] [data-tile-add]`);
	await sleep(600);
	const textsAfter = (await state()).overlay.filter((e) => e.type === "text").length;
	check("Text → Add text puts a title on the timeline", textsAfter === textsBefore + 1, `${textsBefore} → ${textsAfter}`);
	await key("KeyZ", "z", META);
	check("⌘Z takes the title away", (await state()).overlay.filter((e) => e.type === "text").length === textsBefore);
	await key("KeyZ", "z", META | SHIFT);

	// ---- 3b. Auto color from the clip's own menu (done in the page) and the toast's «Undo», a few rounds: once, on
	// the night of 15.11, the page fell to «Application error» right after it — never seen again, so it is watched here
	{
		const colourOf = `(() => { const el = ${TR}.main.elements[0]; const fx = (el?.effects ?? []).find((e) => /color/i.test(e.type)); return fx ? JSON.stringify(fx.params) : null; })()`;
		const point = (expr) => evaluate(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.x + Math.min(40, r.width / 2), y: r.y + r.height / 2 } : null; })()`);
		const mouse = async (b, button = "left") => {
			for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: b.x, y: b.y, button, clickCount: 1 });
			await sleep(250);
		};
		const undoButton = `[...document.querySelectorAll("[data-sonner-toast] button")].find((b) => /^(Undo|Отменить)$/.test((b.textContent || "").trim()))`;
		const colour0 = await evaluate(colourOf);
		let applied = 0;
		let back = 0;
		let broke = "";
		for (let round = 0; round < 4 && !broke; round++) {
			const clip = await point(`document.querySelector('[data-timeline-element-id="' + ${TR}.main.elements[0].id + '"]')`);
			if (!clip) break;
			await mouse(clip, "right");
			const aiMenu = await point(`document.querySelector('[data-clip-menu="ai"]')`);
			if (aiMenu) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: aiMenu.x, y: aiMenu.y });
			const offered = await waitFor(`!!document.querySelector('[data-assist="auto-color"]')`, 8000, "Auto color in the clip's menu").catch(() => false);
			if (!offered) break;
			await mouse(await point(`document.querySelector('[data-assist="auto-color"]')`));
			await waitFor(`${colourOf} !== ${JSON.stringify(colour0)} && !!${undoButton}`, 20000, "Auto color applied")
				.then(() => applied++)
				.catch(() => {});
			for (let k = 0; k < 3; k++) {
				const undo = await point(undoButton);
				if (!undo) break;
				await mouse(undo);
			}
			await sleep(400);
			if ((await evaluate(colourOf)) === colour0) back++;
			broke = await evaluate(`/Application error|client-side exception/i.test(document.body.innerText) ? document.body.innerText.slice(0, 120) : ""`);
		}
		check("Auto color from the clip's menu sets the colour, the toast's Undo puts it back — four rounds, the page stays the editor", applied === 4 && back === 4 && !broke, `applied ${applied}, back ${back}${broke ? `, ${broke}` : ""}`);
		await key("Escape", "Escape");
	}

	// ---- 4. a look switches
	const look0 = await evaluate(`document.documentElement.getAttribute("data-gz-theme")`);
	await click("[data-demo-looks]");
	await waitFor(`!!document.querySelector("[data-theme-look]")`, 10000, "theme tiles");
	const tiles = await evaluate(`[...document.querySelectorAll("[data-theme-look]")].map((e) => e.getAttribute("data-theme-look"))`);
	await click(`[data-theme-look="${tiles.find((id) => id !== look0)}"]`);
	await sleep(600);
	const look1 = await evaluate(`document.documentElement.getAttribute("data-gz-theme")`);
	check("Themes: another look changes the window", look1 !== look0, `${tiles.length} looks; ${look0} → ${look1}`);
	await key("Escape", "Escape");
	await sleep(400);

	// ---- 5. export: in memory → a downloaded file; streamed to a picked file → its bytes
	const fps = await evaluate(`(() => { const f = ${ED}.project.getActive().settings.fps; return typeof f === "number" ? f : f.numerator / f.denominator; })()`);
	const total = await evaluate(`${ED}.timeline.getTotalDuration() / ${S}`);
	const ffFrames = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames,width,height", "-of", "csv=p=0", file], { encoding: "utf8" }).trim().split(",").pop());
	const ffSize = (file) => execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" }).trim();
	await evaluate(`window.__demoCapture = true; window.showSaveFilePicker = undefined; true`);
	const exportStart = Date.now();
	await waitFor(`!!document.querySelector("[data-demo-export]")`, 5000, "export button");
	await click("[data-demo-export]");
	await waitFor(`!!document.querySelector("[data-demo-export-size]")`, 5000, "export menu");
	const sizes = await evaluate(`[...document.querySelectorAll("[data-demo-export-size]")].map((e) => e.getAttribute("data-demo-export-size"))`);
	check("MP4 is selected by default, WebM and 720p are offered", sizes.includes("1280x720") && await evaluate(`!!document.querySelector('[data-demo-format="mp4"][aria-pressed="true"]') && !!document.querySelector('[data-demo-format="webm"]')`));
	await click('[data-demo-export-size="1280x720"]');
	await waitFor(`!!window.__demoExport`, 300000, "export done");
	const exp = await evaluate(`({ ...window.__demoExport, buffer: undefined })`);
	const exportMs = Date.now() - exportStart;
	const expected = Math.round(total * fps);
	const movie = await waitForDownload(".mp4", exp.bytes);
	const frames = ffFrames(movie);
	const dimensions = ffSize(movie);
	check("Export → MP4 1280×720 downloads every frame", !exp.toDisk && Math.abs(frames - expected) <= 1 && dimensions === "1280,720", `${path.basename(movie)}: ${frames} frames (expected ${expected} at ${fps} fps), ${dimensions}, ${(exp.bytes / 1024).toFixed(0)} KB in ${(exportMs / 1000).toFixed(1)} s; sizes offered ${JSON.stringify(sizes)}`);
	// the streamed path (Chrome / Edge's file picker): a stand-in picker that keeps what the page writes
	await evaluate(`(() => { window.__disk = []; window.__demoExport = null; window.showSaveFilePicker = async () => ({ createWritable: async () => { const parts = []; return { write: async (d) => { if (d && d.type === "write") parts.push([d.position, new Uint8Array(d.data)]); else if (d && d.type === "truncate") parts.length = 0; }, close: async () => { let n = 0; for (const [p, b] of parts) n = Math.max(n, p + b.length); const out = new Uint8Array(n); for (const [p, b] of parts) out.set(b, p); window.__disk = out; }, abort: async () => {} }; } }); return true; })()`);
	await waitFor(`!!document.querySelector("[data-demo-export]")`, 5000, "export button");
	await click("[data-demo-export]");
	await waitFor(`!!document.querySelector("[data-demo-export-size]")`, 5000, "export menu 2");
	await click('[data-demo-export-size="1280x720"]');
	await waitFor(`!!window.__demoExport`, 300000, "streamed export done");
	const b64 = await evaluate(`(() => { const b = window.__disk; let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); })()`);
	const streamed = path.join(downloads, "streamed.mp4");
	fs.writeFileSync(streamed, Buffer.from(b64, "base64"));
	const sframes = ffFrames(streamed);
	check("Export streamed to a picked file has every frame", await evaluate("window.__demoExport.toDisk") && ffSize(streamed) === "1280,720" && Math.abs(sframes - expected) <= 1, `${sframes} frames at ${ffSize(streamed)}, ${(fs.statSync(streamed).size / 1024).toFixed(0)} KB`);
	await evaluate(`window.__demoCapture = false; window.__demoExport = null; window.__disk = null; window.showSaveFilePicker = undefined; true`);

	// ---- 6. Save an actual download. Open it through the same input as a visitor on the start page.
	const archived = await state();
	await waitFor(`!!document.querySelector("[data-demo-export]")`, 5000, "stream closed");
	await click("[data-demo-file]");
	await waitFor(`!!document.querySelector("[data-demo-save-file]")`, 5000, "project file menu");
	await click("[data-demo-save-file]");
	const archive = await waitForDownload(".gaziyav");
	const bytes = fs.statSync(archive).size;
	check("Save project file downloads an editable .gaziyav", bytes > 0, `${bytes} bytes`);
	await go(`${SITE_URL}editor/?start`);
	await waitFor(`!!document.querySelector("[data-gz-start] [data-create-prompt]") && !!document.querySelector("[data-start-project]")`, 60000, "project library");
	check("start offers import, sample, blank project and archive without opening the last edit",
		await tabId() === null && await evaluate(`${cleanEditor} && ["import", "sample", "blank", "archive"].every(action => document.querySelector("[data-start-" + action + "]")) && !document.querySelector("[data-timeline-element-id]")`));
	const { root } = await send("DOM.getDocument");
	const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"][accept=".gaziyav"]' });
	await send("DOM.setFileInputFiles", { nodeId, files: [archive] });
	await waitFor(`document.documentElement.dataset.demoReady === "1" && !!document.querySelector("[data-timeline-element-id]") && ${ED}.media.getAssets().length === 5`, 90000, "archive media and timeline");
	const restoredId = await tabId();
	const sameEdit = (a, b) => {
		const shape = (value) => JSON.stringify(value, (k, v) => k === "id" ? undefined : v);
		return shape(a) === shape(b);
	};
	check("archive opens as a separate project with the same timeline and five originals",
		!!restoredId && restoredId !== sampleId && sameEdit(archived, await state()) &&
		await evaluate(`${ED}.media.getAssets().every(a => a.file?.size > 0)`));

	// ---- 7. requests after load, other hosts, the console
	const after = served.slice(serverAtReady).map((r) => r.path);
	const external = requests.filter((r) => !r.url.startsWith(ORIGIN + "/") && !/^(blob|data|chrome|devtools|about):/.test(r.url));
	const outside = served.filter((r) => !r.path.startsWith(`${BASE}/`) && r.path !== BASE).map((r) => r.path);
	check("nothing asked outside the site's own folder (the paths work under a sub-path)", outside.length === 0, outside.slice(0, 5).join(" "));
	const writes = requests.filter(r => /^https?:/.test(r.url) && !["GET", "HEAD"].includes(r.method));
	check("editing local files sends no upload requests", writes.length === 0, writes.map(r => r.method + " " + new URL(r.url).pathname).join(" "));
	check("no request to any other host, ever", external.length === 0, external.slice(0, 5).map((r) => r.url).join(" "));
	const afterPage = requests.slice(requestsAtReady).filter((r) => r.url.startsWith(ORIGIN));
	const fromNet = afterPage.filter((r) => r.local === false);
	console.log(`INFO first visit: ${fromNet.length} own file(s) fetched from the site after ready (opened before the worker's copy had them)`);
	check(
		"first visit, after load: nothing but the site's own files, and only those the copy had not reached yet",
		fromNet.every((r) => r.url.startsWith(SITE_URL)),
		`page asked ${afterPage.length} own files after ready, ${fromNet.length} over the network ${fromNet.slice(0, 4).map((r) => r.url.replace(SITE_URL, "")).join(" ")}; the server saw ${after.length} after ready (the worker filling its offline copy in the background)`,
	);
	const noisy = consoleErrors.filter((e) => !/Download the React DevTools/.test(e));
	check("nothing in the console", noisy.length === 0, noisy.slice(0, 8).join(" || "));

	// ---- 8. offline: the worker has the site; the server goes away; the editor opens with the project
	if (BROWSER !== "brave" || process.env.GZ_OFFLINE === "1") {
		await waitFor(`navigator.serviceWorker && navigator.serviceWorker.controller !== null`, 120000, "worker in control");
		await waitFor(`(async () => { const k = (await caches.keys()).find((x) => x.startsWith("gz:")); if (!k) return false; const n = (await (await caches.open(k)).keys()).length; return n > 50; })()`, 300000, "worker cache filled");
		const wantList = JSON.parse(/const FILES = (\[.*?\]);/s.exec(fs.readFileSync(path.join(SITE, "sw.js"), "utf8"))[1]);
		await waitFor(`(async () => { const k = (await caches.keys()).find((x) => x.startsWith("gz:")); if (!k) return false; const c = await caches.open(k); const have = new Set((await c.keys()).map((r) => r.url)); const scope = (await navigator.serviceWorker.ready).scope; return ${JSON.stringify(wantList)}.every((f) => have.has(new URL(f, scope).href)); })()`, 300000, "worker copy complete (every listed file)");
		const cached = await evaluate(`(async () => { const k = (await caches.keys()).find((x) => x.startsWith("gz:")); return (await (await caches.open(k)).keys()).length; })()`);
		await sleep(1000);
		// with the copy complete: every panel again, the looks, the export menu — no page request reaches the server
		const s0 = served.length;
		const r0 = requests.length;
		for (const g of ["media", "sounds", "text", "effects", "avatar", "text"]) await click(`[data-tab-group="${g}"]`);
		await click("[data-demo-looks]");
		await sleep(800);
		await key("Escape", "Escape");
		await sleep(1500);
		const pageHits = served.slice(s0).filter((r) => !workerProbe(r));
		const workerChecks = served.slice(s0).filter(workerProbe).length;
		const net = requests.slice(r0).filter((r) => r.local === false && /^https?:/.test(r.url));
		check("with the worker's copy in place: 0 editor requests reach the network (every panel, looks)", pageHits.length === 0 && net.length === 0, `browser worker checks ${workerChecks}, server ${pageHits.length} ${pageHits.slice(0, 5).map((r) => r.path.replace(BASE, "")).join(" ")}, page ${requests.length - r0} asked (${net.length} not marked as the worker's: ${net.slice(0, 3).map((r) => r.url.replace(SITE_URL, "")).join(" ")})`);
		online = false;
		if (process.env.GZ_OFFLINE_LISTENER !== "1") { server.close(); server.closeAllConnections(); }
		await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		const before = served.length;
		await reloadProject("offline timeline");
		check("offline reload restores the imported project and edits in the current tab", await tabId() === restoredId && sameEdit(archived, await state()));
		await click('[data-tab-group="sounds"]');
		await click('[data-nav-item="music"]');
		const music = '[data-library-id="km-gaziyav-sample"]';
		await waitFor(`document.querySelector('[data-library-list="music"]')?.dataset.libraryCount==="1"`,5000,"only locally playable music");
		await waitFor(`!!document.querySelector('${music}')`,5000,"offline music row");
		await click(music+' [data-sound-row-play]');
		const played = await evaluate(`+document.querySelector('${music} [data-library-wave-playhead]')?.dataset.libraryWavePlayhead || 0`);
		const oldCount = (await state()).audio.length;
		await click(music+' [data-tile-add]');
		await waitFor(`${TR}.audio.flatMap(x=>x.elements).length > ${oldCount}`,5000,"offline music added");
		check("offline Music Preview and Add use the local 12-second generated sample",played>0 && (await state()).audio.length===oldCount+1,`playhead ${played}/1000`);
		await click('[data-nav-item="sfx"]');
		const sound='[data-library-id="b-whoosh"]';
		await waitFor(`document.querySelector('[data-library-list="sfx"]')?.dataset.libraryCount==="17"`,5000,"only locally playable sounds");
		await waitFor(`!!document.querySelector('${sound}')`,5000,"offline sound row");
		await click(sound+' [data-tile-add]');
		check("offline Sounds Add puts a bundled WAV on the timeline",(await state()).audio.length===oldCount+2);
		for (const g of ["text", "effects"]) await click(`[data-tab-group="${g}"]`);
		const decoded = await evaluate(`(async () => {
			const fetchLocal = async name => {const r = await fetch(new URL(name,document.baseURI)); if(!r.ok) throw Error(name); return r};
			const audio = new AudioContext();
			const ranged=await fetch(new URL("sample/music.m4a",document.baseURI),{headers:{Range:"bytes=2-4"}});
			if(ranged.status!==206 || (await ranged.arrayBuffer()).byteLength!==3) throw Error("offline audio range");
			const soundPlayer=new Audio(new URL("sample/music.m4a",document.baseURI)); soundPlayer.muted=true; await soundPlayer.play(); await new Promise(resolve=>setTimeout(resolve,250)); soundPlayer.pause(); if(!soundPlayer.currentTime)throw Error("offline audio playback");
			const sounds = await (await fetchLocal("sfx/index.json")).json();
			for(const row of sounds) { const b=await audio.decodeAudioData(await (await fetchLocal("sfx/"+row.file)).arrayBuffer()); if(!b.duration) throw Error(row.file); }
			await audio.close();
			const urls = (await (await caches.open((await caches.keys()).find(k=>k.startsWith("gz:")))).keys()).map(r=>new URL(r.url).pathname);
			const images=urls.filter(u=>u.includes("/mograph/themes/") && u.endsWith(".jpg") || u.includes("/fonts/font-chunk-") || u.endsWith("/effects/preview.jpg"));
			for(const url of images){const img=new Image(); img.src=url; await img.decode(); if(!img.naturalWidth)throw Error(url)}
			const fonts=urls.filter(u=>u.includes("/fonts/bundled/") && u.endsWith(".ttf"));
			for(const url of fonts){await new FontFace("check",await (await fetchLocal(url)).arrayBuffer()).load()}
			return [sounds.length,images.length,fonts.length,(await (await fetchLocal("sound-library.json")).json()).length];
		})()`);
		check("offline Sounds/Text/Effects panels, 17 WAVs, 31 decoded thumbnails, 8 fonts and credited sound catalog", String(decoded)==="17,31,8,693" && served.slice(before).every(workerProbe), JSON.stringify(decoded)+"; browser worker-update probes: "+served.slice(before).filter(r=>r.workerUpdate).length);
		const offState = await state();
		check("offline: the editor opens from the worker's copy with the project (no server, no network)", offState.main.length >= 3, `${cached} files kept; main ${offState.main.length}; server hits while offline ${served.length - before} (refused)`);
		await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		online = true;
	}
	console.log(`NUMBERS ready ${readyMs} ms, first load ${(loadBytes / 1048576).toFixed(1)} MB transferred, export ${exp.length?.toFixed?.(1)} s video in ${(exp.seconds ?? 0).toFixed(1)} s`);
} catch (error) {
	check("the run finished", false, String(error?.stack ?? error).slice(0, 600));
	console.log(`console:\n  ${consoleErrors.slice(0, 15).join("\n  ")}`);
	try {
		console.log("probe", JSON.stringify(await evaluate(`({ api: typeof window.__demoApi, calls: window.__demoApi ? window.__demoApi().slice(0, 20) : null, bridge: typeof window.__studioBridge, ready: document.documentElement.dataset.demoReady, booting: !!document.querySelector("[data-demo-booting]"), msg: document.querySelector("[data-demo-message]")?.innerText, scripts: document.querySelectorAll("script[src]").length, res: performance.getEntriesByType("resource").filter((e) => e.responseStatus >= 400 || e.transferSize === 0).map((e) => e.name.split("/").pop() + ":" + e.responseStatus).slice(0, 20) })`)));
	} catch (e) {
		console.log("probe failed", String(e));
	}
	try {
		const shot = await send("Page.captureScreenshot", { format: "png" });
		fs.writeFileSync(path.join(SCRATCH, `fail-${BROWSER}.png`), Buffer.from(shot.data, "base64"));
	} catch {}
} finally {
	const failed = results.filter((r) => !r.ok);
	console.log(`\n${results.length - failed.length}/${results.length} passed (${BROWSER})`);
	try {
		const shot = await send("Page.captureScreenshot", { format: "png" });
		fs.writeFileSync(path.join(SCRATCH, `last-${BROWSER}.png`), Buffer.from(shot.data, "base64"));
	} catch {}
	ws.close();
	stop();
	process.exit(failed.length ? 1 : 0);
}

/**
 * Explicit browser contract test; does not start Gaziyav or contact a provider.
 * CHROME_EXECUTABLE=<headless Chromium> FFMPEG_EXECUTABLE=<ffmpeg>
 * ADAPTIVE_TEST_OUT=<new scratch directory> bun run src/generate/components/__tests__/run-adaptive-browser.ts
 * Uses an existing web build's Tailwind stylesheet, plus the freshly bundled production CSS module.
 * This checks mounted layout/media lifetimes; native provider controls remain an integration gate.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

const web = path.resolve(import.meta.dir, "../../../..");
const chrome = process.env.CHROME_EXECUTABLE;
const ffmpeg = process.env.FFMPEG_EXECUTABLE;
const out = process.env.ADAPTIVE_TEST_OUT;
if (!chrome || !ffmpeg || !out || !path.isAbsolute(out)) throw new Error("Set CHROME_EXECUTABLE, FFMPEG_EXECUTABLE and an absolute new ADAPTIVE_TEST_OUT");
if (fs.existsSync(out)) throw new Error("ADAPTIVE_TEST_OUT must be new; never remove an existing profile");
fs.mkdirSync(out, { recursive: true });
const mocks: Record<string, string> = {
	"@/i18n": `const ru = {"Source":"Исходник","Settings":"Настройки","Voice-over text":"Текст озвучки","Create":"Создать","Takes":"Дубли","Preview":"Предпросмотр","No takes yet":"Пока нет дублей","Add to timeline":"Добавить на таймлайн","Use this sound in Lipsync":"Использовать этот звук для синхронизации губ","Show in Media":"Показать в медиатеке","Download":"Скачать"};export const useT=()=>text=>globalThis.fixtureLang==="ru"?(ru[text]??text):text;`,
	"@/components/ui/icon": `export const HugeiconsIcon=props=><svg width="16" height="16" className={props.className} aria-hidden="true"/>;`,
	"@/components/editor/panels/assets/ai-windows-store": `import {createContext} from "react";export const AiWindowKey=createContext("fixture-window");`,
	"@/generate/handover": `export const handOptions=()=>[];export const handAudioToLipsync=()=>{throw Error("No handover in fixture")};export const handOver=handAudioToLipsync;`,
	"@/sounds/components/wave-strip": `export const WaveStrip=props=><div className={props.className} data-fixture-wave style={{minWidth:0,height:80,background:"#394553"}}/>;`,
};
const result = await Bun.build({
	entrypoints: [path.join(import.meta.dir, "adaptive-layout.browser.tsx")], outdir: out, target: "browser", format: "esm", minify: false,
	define: { "process.env.NODE_ENV": JSON.stringify("development") },
	plugins: [{ name: "local-layout-fixtures", setup(build) {
		build.onResolve({ filter: /^@\// }, (args) => args.path in mocks ? { path: args.path, namespace: "fixtures" } : undefined);
		build.onLoad({ filter: /.*/, namespace: "fixtures" }, (args) => ({ contents: mocks[args.path], loader: "tsx", resolveDir: web }));
	} }],
});
if (!result.success) throw new AggregateError(result.logs, "Fixture bundling failed");
const artifacts = result.outputs.map((item) => item.path);
const js = artifacts.find((file) => file.endsWith(".js"))!;
const css = artifacts.filter((file) => file.endsWith(".css"));
const baselineCssRoot = process.env.BASELINE_CSS_DIR || path.join(web, ".next/static");
const baselineCss = [...new Bun.Glob("**/*.css").scanSync(baselineCssRoot)].map((file) => path.join(baselineCssRoot, file));
if (!css.length || !baselineCss.length) throw new Error("Need generated CSS module and an existing compiled Tailwind stylesheet");
for (const [name, size] of [["portrait", "36x64"], ["landscape", "128x72"]]) {
	execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=10:duration=2`, "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, `${name}.mp4`)]);
}
execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=10", "-c:a", "pcm_s16le", path.join(out, "tone.wav")]);
const html = `<!doctype html><html class="dark"><head><meta charset="utf-8">${baselineCss.map((_, i) => `<link rel="stylesheet" href="/base-${i}.css">`).join("")}${css.map((_, i) => `<link rel="stylesheet" href="/fixture-${i}.css">`).join("")}<style>@font-face{font-family:FixtureInter;src:url('/font.ttf')}*{box-sizing:border-box}html,body{margin:0;background:#222;color:#eee;font:14px FixtureInter,sans-serif}html{font-size:16px}body{padding:8px}#root{width:719px;height:600px}select{max-width:100%}audio{max-width:100%}</style></head><body><div id="root"></div><script>globalThis.fixtureLang='en';globalThis.fetch=()=>Promise.reject(Error('Network calls are disabled in layout fixture'));</script><script type="module" src="/fixture.js"></script></body></html>`;
fs.writeFileSync(path.join(out, "index.html"), html);
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
	const url = new URL(request.url);
	if (url.pathname === "/") return new Response(html, { headers: { "content-type": "text/html" } });
	if (url.pathname === "/fixture.js") return new Response(Bun.file(js));
	const base = /^\/base-(\d+)\.css$/.exec(url.pathname);
	if (base) return new Response(Bun.file(baselineCss[Number(base[1])]));
	const fixture = /^\/fixture-(\d+)\.css$/.exec(url.pathname);
	if (fixture) return new Response(Bun.file(css[Number(fixture[1])]));
	if (url.pathname === "/font.ttf") return new Response(Bun.file(path.join(web, "public/fonts/bundled/Inter.ttf")));
	if (["/tone.wav", "/portrait.mp4", "/landscape.mp4"].includes(url.pathname)) {
		const file = Bun.file(path.join(out, url.pathname.slice(1)));
		const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
		const headers: Record<string, string> = { "accept-ranges": "bytes", "content-type": file.type };
		if (range) {
			const start = Number(range[1]);
			const end = Math.min(range[2] ? Number(range[2]) : file.size - 1, file.size - 1);
			headers["content-range"] = `bytes ${start}-${end}/${file.size}`;
			headers["content-length"] = String(end - start + 1);
			return new Response(file.slice(start, end + 1), { status: 206, headers });
		}
		headers["content-length"] = String(file.size);
		return new Response(file, { headers });
	}
	if (url.pathname === "/portrait.svg") return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="36" height="64"><rect width="36" height="64" fill="#537ea1"/><circle cx="18" cy="23" r="10" fill="#d9b491"/></svg>`, { headers: { "content-type": "image/svg+xml" } });
	return new Response("Fixture route not found", { status: 404 });
} });
const profile = path.join(out, "chromium-profile");
const errors: string[] = [];
const child = spawn(chrome, ["--headless", "--disable-gpu", "--disable-background-networking", "--disable-component-update", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--autoplay-policy=no-user-gesture-required", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--window-size=2048,1200", "--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1", "about:blank"], { stdio: ["ignore", "pipe", "pipe"] });
child.stderr.on("data", (data) => errors.push(String(data)));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let socket: WebSocket | undefined;
const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
let seq = 0;
try {
	const portFile = path.join(profile, "DevToolsActivePort");
	for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
	if (!fs.existsSync(portFile)) throw new Error(`No DevTools port: ${errors.join("").slice(-3000)}`);
	const port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
	const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
	socket = new WebSocket(pages.find((page) => page.type === "page")!.webSocketDebuggerUrl);
	await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = () => reject(new Error("CDP connection failed")); });
	socket.onmessage = (event) => {
		const message = JSON.parse(String(event.data));
		if (!message.id) return;
		const job = pending.get(message.id); pending.delete(message.id);
		if (message.error) job?.reject(new Error(JSON.stringify(message.error))); else job?.resolve(message.result);
	};
	const send = (method: string, params: object = {}): Promise<any> => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket!.send(JSON.stringify({ id, method, params })); });
	await send("Runtime.enable"); await send("Page.enable");
	await send("Emulation.setDeviceMetricsOverride", { width: 2048, height: 1200, deviceScaleFactor: 1, mobile: false });
	await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });
	let ready = false;
	for (let attempt = 0; attempt < 100 && !ready; attempt++) {
		await wait(100); ready = (await send("Runtime.evaluate", { expression: "typeof window.runAdaptiveChecks === 'function'", returnByValue: true })).result?.value === true;
	}
	if (!ready) throw new Error("Fixture failed to mount");
	console.log("Mounted real layout; checking container matrix and stable media nodes");
	const run = await send("Runtime.evaluate", { expression: "window.runAdaptiveChecks()", awaitPromise: true, returnByValue: true });
	if (run.exceptionDetails) throw new Error(JSON.stringify(run.exceptionDetails));
	const data = run.result.value;
	fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(data, null, 2));
	for (const [name, config] of [
		["voice-wide", { kind: "voice", state: "draft", lang: "ru", width: 1902, height: 900 }],
		["lipsync-wide", { kind: "lipsync", state: "draft", lang: "ru", width: 1902, height: 600 }],
		["lipsync-scale150", { kind: "lipsync", state: "draft", lang: "ru", width: 1280, height: 800, fontSize: 24 }],
		["lipsync-medium-short", { kind: "lipsync", state: "running", lang: "ru", width: 720, height: 360 }],
		["voice-result-narrow", { kind: "voice", state: "result", lang: "ru", width: 719, height: 360 }],
	] as const) {
		await send("Runtime.evaluate", { expression: `window.renderAdaptiveFixture(${JSON.stringify(config)})`, awaitPromise: true });
		const shot = await send("Page.captureScreenshot", { format: "png" });
		fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(shot.data, "base64"));
	}
	console.log(JSON.stringify({ matrixRows: data.matrix.length, pass: data.pass, fail: data.fail, failures: data.checks.filter((check: { pass: boolean }) => !check.pass).slice(0, 12) }, null, 2));
	if (data.fail) process.exitCode = 1;
} finally {
	socket?.close(); child.kill("SIGTERM"); server.stop(true);
	fs.writeFileSync(path.join(out, "chromium.stderr.log"), errors.join(""));
}

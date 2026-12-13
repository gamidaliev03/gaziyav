/**
 * Real Chromium browser regression runner for UIST-111-01 (GenStage 2-take compare in dev + prod React 19)
 * and UIST-111-02 (Legacy ToolLayout unified tree + Adaptive ToolLayout survival across all breakpoints & zoom).
 *
 * Usage:
 *   CHROME_EXECUTABLE=<headless Chromium> FFMPEG_EXECUTABLE=<ffmpeg> \
 *   LEGACY_TEST_OUT=<new absolute scratch dir> [BASELINE_CSS_DIR=<dir with compiled Tailwind .css>] \
 *   bun run src/generate/components/__tests__/run-legacy-tool-layout-browser.ts
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

const web = path.resolve(import.meta.dir, "../../../..");
const chromeEnv = process.env.CHROME_EXECUTABLE;
const ffmpegEnv = process.env.FFMPEG_EXECUTABLE;
const outEnv = process.env.LEGACY_TEST_OUT;
if (!chromeEnv || !ffmpegEnv || !outEnv || !path.isAbsolute(outEnv)) {
	throw new Error("Set CHROME_EXECUTABLE, FFMPEG_EXECUTABLE, and an absolute new LEGACY_TEST_OUT");
}
const chrome: string = chromeEnv;
const ffmpeg: string = ffmpegEnv;
const out: string = outEnv;
if (fs.existsSync(out)) throw new Error("LEGACY_TEST_OUT must be a new directory");
fs.mkdirSync(out, { recursive: true });

const mocks: Record<string, string> = {
	"@/i18n": `export const useT=()=>text=>text;`,
	"@/components/ui/icon": `export const HugeiconsIcon=props=><svg width="16" height="16" className={props.className} aria-hidden="true"/>;`,
	"@/components/editor/panels/assets/ai-windows-store": `import {createContext} from "react";export const AiWindowKey=createContext("fixture-window");`,
	"@/generate/handover": `export const handOptions=()=>[];export const handAudioToLipsync=()=>{throw Error("No handover in fixture")};export const handOver=handAudioToLipsync;`,
	"@/sounds/components/wave-strip": `export const WaveStrip=props=><div className={props.className} data-fixture-wave style={{minWidth:0,height:80,background:"#394553"}}/>;`,
};

async function buildVariant(env: "development" | "production") {
	const dir = path.join(out, env);
	fs.mkdirSync(dir, { recursive: true });
	const res = await Bun.build({
		entrypoints: [path.join(import.meta.dir, "legacy-tool-layout.browser.tsx")],
		outdir: dir,
		target: "browser",
		format: "esm",
		minify: env === "production",
		define: { "process.env.NODE_ENV": JSON.stringify(env) },
		plugins: [
			{
				name: "legacy-layout-fixtures",
				setup(build) {
					build.onResolve({ filter: /^@\// }, (args) => (args.path in mocks ? { path: args.path, namespace: "fixtures" } : undefined));
					build.onLoad({ filter: /.*/, namespace: "fixtures" }, (args) => ({ contents: mocks[args.path], loader: "tsx", resolveDir: web }));
				},
			},
		],
	});
	if (!res.success) throw new AggregateError(res.logs, `Bundle failed for ${env}`);
	const artifacts = res.outputs.map((o) => o.path);
	return {
		js: artifacts.find((f) => f.endsWith(".js"))!,
		css: artifacts.filter((f) => f.endsWith(".css")),
	};
}

const bundles = {
	development: await buildVariant("development"),
	production: await buildVariant("production"),
};

const baselineCssRoot = process.env.BASELINE_CSS_DIR || path.join(web, ".next/static");
const baselineCss = fs.existsSync(baselineCssRoot)
	? [...new Bun.Glob("**/*.css").scanSync(baselineCssRoot)].map((file) => path.join(baselineCssRoot, file))
	: [];
if (!bundles.development.css.length || !baselineCss.length) {
	throw new Error("Need freshly bundled CSS module and compiled Tailwind stylesheet (set BASELINE_CSS_DIR if .next/static is absent)");
}

execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=128x72:rate=10:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(out, "landscape.mp4")]);
execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=10", "-c:a", "pcm_s16le", path.join(out, "tone.wav")]);

const renderHtml = (env: "development" | "production") => `<!doctype html>
<html class="dark">
<head>
<meta charset="utf-8">
${baselineCss.map((_, i) => `<link rel="stylesheet" href="/base-${i}.css">`).join("")}
${bundles[env].css.map((_, i) => `<link rel="stylesheet" href="/${env}/fixture-${i}.css">`).join("")}
<style>
@font-face{font-family:FixtureInter;src:url('/font.ttf')}
*{box-sizing:border-box}
html,body{margin:0;background:#1e1e22;color:#eee;font:14px FixtureInter,sans-serif}
html{font-size:16px}
body{padding:8px}
#root{width:719px;height:600px}
audio,video{max-width:100%}
</style>
</head>
<body>
<div id="root"></div>
<script>globalThis.fetch=()=>Promise.reject(Error('Network calls disabled in layout fixture'));</script>
<script type="module" src="/${env}/fixture.js"></script>
</body>
</html>`;

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const url = new URL(request.url);
		if (url.pathname === "/development" || url.pathname === "/production") {
			return new Response(renderHtml(url.pathname.slice(1) as "development" | "production"), { headers: { "content-type": "text/html" } });
		}
		const jsMatch = /^\/(development|production)\/fixture\.js$/.exec(url.pathname);
		if (jsMatch) return new Response(Bun.file(bundles[jsMatch[1] as "development" | "production"].js));
		const cssMatch = /^\/(development|production)\/fixture-(\d+)\.css$/.exec(url.pathname);
		if (cssMatch) return new Response(Bun.file(bundles[cssMatch[1] as "development" | "production"].css[Number(cssMatch[2])]));
		const baseMatch = /^\/base-(\d+)\.css$/.exec(url.pathname);
		if (baseMatch) return new Response(Bun.file(baselineCss[Number(baseMatch[1])]));
		if (url.pathname === "/font.ttf") return new Response(Bun.file(path.join(web, "public/fonts/bundled/Inter.ttf")));
		if (url.pathname === "/portrait.svg") {
			return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#3a5d7c"/><circle cx="32" cy="24" r="12" fill="#e6c39c"/></svg>`, { headers: { "content-type": "image/svg+xml" } });
		}
		if (url.pathname === "/tone.wav" || url.pathname === "/landscape.mp4") {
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
		return new Response("Not found", { status: 404 });
	},
});

const profile = path.join(out, "chromium-profile");
const stderr: string[] = [];
const child = spawn(
	chrome,
	[
		"--headless",
		"--disable-gpu",
		"--disable-background-networking",
		"--disable-component-update",
		"--no-first-run",
		"--no-default-browser-check",
		"--mute-audio",
		"--autoplay-policy=no-user-gesture-required",
		`--user-data-dir=${profile}`,
		"--remote-debugging-port=0",
		"--window-size=2048,1400",
		"--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1",
		"about:blank",
	],
	{ stdio: ["ignore", "pipe", "pipe"] },
);
child.stderr.on("data", (d) => stderr.push(String(d)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let socket: WebSocket | undefined;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let seq = 0;

try {
	const portFile = path.join(profile, "DevToolsActivePort");
	for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
	if (!fs.existsSync(portFile)) throw new Error(`No DevTools port: ${stderr.join("").slice(-2000)}`);
	const port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
	const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
	socket = new WebSocket(pages.find((p) => p.type === "page")!.webSocketDebuggerUrl);
	await new Promise<void>((resolve, reject) => {
		socket!.onopen = () => resolve();
		socket!.onerror = () => reject(new Error("CDP connection failed"));
	});
	socket.onmessage = (event) => {
		const msg = JSON.parse(String(event.data));
		if (!msg.id) return;
		const job = pending.get(msg.id);
		pending.delete(msg.id);
		if (msg.error) job?.reject(new Error(JSON.stringify(msg.error)));
		else job?.resolve(msg.result);
	};
	const send = (method: string, params: object = {}): Promise<any> =>
		new Promise((resolve, reject) => {
			const id = ++seq;
			pending.set(id, { resolve, reject });
			socket!.send(JSON.stringify({ id, method, params }));
		});

	await send("Runtime.enable");
	await send("Page.enable");
	await send("Emulation.setDeviceMetricsOverride", { width: 2048, height: 1400, deviceScaleFactor: 1, mobile: false });

	const summary: Record<string, { pass: number; fail: number; failures: unknown[] }> = {};
	for (const env of ["development", "production"] as const) {
		await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/${env}` });
		let ready = false;
		for (let i = 0; i < 100 && !ready; i++) {
			await wait(50);
			ready = (await send("Runtime.evaluate", { expression: "typeof window.runLegacyAndCompareChecks === 'function'", returnByValue: true })).result?.value === true;
		}
		if (!ready) throw new Error(`Fixture failed to mount (${env})`);
		const res = await send("Runtime.evaluate", { expression: "window.runLegacyAndCompareChecks()", awaitPromise: true, returnByValue: true });
		if (res.exceptionDetails) throw new Error(`${env}: ${JSON.stringify(res.exceptionDetails)}`);
		const val = res.result.value;
		summary[env] = { pass: val.pass, fail: val.fail, failures: val.failures.slice(0, 12) };
		fs.writeFileSync(path.join(out, `results-${env}.json`), JSON.stringify(val, null, 2));
		if (val.fail > 0) process.exitCode = 1;
	}

	console.log(JSON.stringify(summary, null, 2));
} finally {
	socket?.close();
	child.kill("SIGTERM");
	server.stop(true);
	fs.writeFileSync(path.join(out, "chromium.stderr.log"), stderr.join(""));
}

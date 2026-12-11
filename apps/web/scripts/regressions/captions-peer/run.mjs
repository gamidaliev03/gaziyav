import { createServer } from "node:http";
import { findChromeExecutable } from "../../../src/components/ui/__tests__/_browser-harness";
import { spawn, execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { createRequire } from "node:module";

const REPO =
	process.env.GAZIYAV_TEST_SOURCE_ROOT ||
	resolve(import.meta.dir, "../../../../..");
const baseline = process.env.GAZIYAV_TEST_BASELINE === "1";
const baselineRevision = process.env.GAZIYAV_TEST_BASE_REVISION || "";
if (baseline && !baselineRevision)
	throw new Error(
		"Set GAZIYAV_TEST_BASE_REVISION for the explicit before-fix control",
	);
const HARNESS_DIR = import.meta.dir;
const WEB = join(REPO, "apps/web");
const OUT =
	process.env.GAZIYAV_TEST_OUTPUT ||
	mkdtempSync(join(tmpdir(), "gaziyav-captions-peer-results-"));
const DIST = join(OUT, baseline ? "dist-baseline" : "dist-after");
const SHOTS = join(OUT, "screenshots");
const CHROME_BIN = process.env.GAZIYAV_TEST_BROWSER || findChromeExecutable();
if (!CHROME_BIN || !existsSync(CHROME_BIN))
	throw new Error(
		"Set GAZIYAV_TEST_BROWSER to a Chromium/chrome-headless-shell executable",
	);

mkdirSync(DIST, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

// 1. Copy opencut_wasm_bg.wasm into dist/
const wasmPkgDir = join(REPO, "rust/wasm/pkg");
const wasmFile = existsSync(join(wasmPkgDir, "opencut_wasm_bg.wasm"))
	? join(wasmPkgDir, "opencut_wasm_bg.wasm")
	: join(REPO, "node_modules/opencut-wasm/opencut_wasm_bg.wasm");
const wasmJsDir = wasmFile.slice(0, wasmFile.lastIndexOf("/"));
cpSync(wasmFile, join(DIST, "opencut_wasm_bg.wasm"));

// 2. Compile Tailwind CSS from real apps/web/src/app/globals.css + themes.css
console.log("[QA] Compiling real Tailwind v4 CSS...");
const req = createRequire(join(WEB, "package.json"));
const postcss = req("postcss");
const twPostcss = req("@tailwindcss/postcss");
const globalsCss = readFileSync(join(WEB, "src/app/globals.css"), "utf8");
const themesCss = readFileSync(join(WEB, "src/themes/themes.css"), "utf8");
const skinCss = readFileSync(join(WEB, "src/app/skin.css"), "utf8");
const combinedInput = `${globalsCss}\n@source "${join(HARNESS_DIR, "harness.tsx")}";\n${skinCss}\n${themesCss}\n`;
const cssResult = await postcss([twPostcss({ base: WEB })]).process(
	combinedInput,
	{
		from: join(WEB, "src/app/globals.css"),
		to: join(DIST, "app.css"),
	},
);
writeFileSync(join(DIST, "app.css"), cssResult.css);
console.log(
	`[QA] Compiled CSS: ${(cssResult.css.length / 1024).toFixed(1)} KB`,
);

// 3. Bundle harness.tsx with Bun.build + real opencut-wasm browser loader
console.log("[QA] Bundling harness.tsx...");
const wasmShimPath = join(OUT, ".wasm-browser-shim.mjs");
writeFileSync(
	wasmShimPath,
	`import * as bg from ${JSON.stringify(join(wasmJsDir, "opencut_wasm_bg.js"))};
const instance = new WebAssembly.Instance(window.__OPENCUT_WASM_MOD__, { "./opencut_wasm_bg.js": bg });
bg.__wbg_set_wasm(instance.exports);
if (typeof instance.exports.__wbindgen_start === "function") instance.exports.__wbindgen_start();
export * from ${JSON.stringify(join(wasmJsDir, "opencut_wasm_bg.js"))};
`,
);

const build = await Bun.build({
	entrypoints: [join(HARNESS_DIR, "harness.tsx")],
	outdir: DIST,
	target: "browser",
	format: "esm",
	minify: false,
	sourcemap: "inline",
	tsconfig: join(WEB, "tsconfig.json"),
	define: {
		"process.env.NODE_ENV": '"development"',
	},
	plugins: [
		{
			name: "opencut-wasm-browser",
			setup(b) {
				// Exact three-component negative control; backend double stays identical on both revisions.
				if (baseline)
					b.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
						const rel = path.startsWith(REPO + "/")
							? path.slice(REPO.length + 1)
							: "";
						if (
							!new Set([
								"apps/web/src/subtitles/components/assets-view.tsx",
								"apps/web/src/subtitles/components/captions-form.tsx",
								"apps/web/src/subtitles/components/captions-tab.tsx",
							]).has(rel)
						)
							return undefined;
						return {
							contents: execFileSync(
								"git",
								["-C", REPO, "show", baselineRevision + ":" + rel],
								{ encoding: "utf8" },
							),
							loader: "tsx",
						};
					});
				const backend = (kind) => `
                  import { selectedSpeechClip } from "@/transcribe/timeline";
                  import { TICKS_PER_SECOND } from "@/wasm";
                  ${kind === "lyrics" ? `export { hasMusic } from ${JSON.stringify(join(WEB, "src/subtitles/lyrics.ts"))};` : ""}
                  export function ${kind === "lyrics" ? "generateLyrics" : "generateLocalCaptions"}({editor, signal, onStep, language, maxWords}) {
                   const state=window.__PEER_BACKEND__;
                   const source=selectedSpeechClip(editor);
                   state.starts.push({kind:"${kind}", source:source?.id??null, language, maxWords});
                   state.stage=onStep;
                   return new Promise((resolve,reject)=>{
                    state.finish=()=>resolve([{text:"${kind === "lyrics" ? "Peer lyric" : "Peer generated caption"}",startTime:source?source.startTime/TICKS_PER_SECOND:0,duration:1}]);
                    signal.addEventListener("abort",()=>{state.aborts.push("${kind}");reject(new DOMException("Cancelled","AbortError"));},{once:true});
                   });
                  }
                `;
				b.onResolve({ filter: /^@\/transcribe\/captions$/ }, () => ({
					path: "peer-captions-backend",
					namespace: "peer",
				}));
				b.onResolve({ filter: /^\.\.\/lyrics$/ }, () => ({
					path: "peer-lyrics-backend",
					namespace: "peer",
				}));
				b.onLoad(
					{ filter: /^peer-captions-backend$/, namespace: "peer" },
					() => ({ contents: backend("captions"), loader: "js" }),
				);
				b.onLoad(
					{ filter: /^peer-lyrics-backend$/, namespace: "peer" },
					() => ({ contents: backend("lyrics"), loader: "js" }),
				);
				b.onResolve({ filter: /^opencut-wasm$/ }, () => ({
					path: wasmShimPath,
				}));
				b.onResolve({ filter: /^@xyflow\/react$/ }, () => ({
					path: join(REPO, "node_modules/@xyflow/react/dist/esm/index.mjs"),
				}));
				b.onResolve({ filter: /^next\/navigation$/ }, () => ({
					path: "next-nav-stub",
					namespace: "stub",
				}));
				b.onResolve({ filter: /^next\/link$/ }, () => ({
					path: "next-link-stub",
					namespace: "stub",
				}));
				b.onResolve({ filter: /^@\// }, (args) => {
					const target = join(WEB, "src", args.path.slice(2));
					return { path: Bun.resolveSync(target, WEB) };
				});
				b.onResolve({ filter: /^[^./]/ }, (args) => {
					if (args.importer.startsWith(HARNESS_DIR)) {
						try {
							return { path: Bun.resolveSync(args.path, WEB) };
						} catch {}
					}
					return undefined;
				});
				b.onLoad({ filter: /^next-nav-stub$/, namespace: "stub" }, () => ({
					contents: `export const useRouter = () => ({ push(){}, replace(){}, back(){}, prefetch(){} }); export const usePathname = () => "/editor/qa"; export const useSearchParams = () => new URLSearchParams(); export const useParams = () => ({ project_id: "p-qa-111" });`,
					loader: "js",
				}));
				b.onLoad({ filter: /^next-link-stub$/, namespace: "stub" }, () => ({
					contents: `import React from "react"; export default function Link({ href, children, ...p }) { return React.createElement("a", { href, ...p }, children); }`,
					loader: "js",
				}));
			},
		},
	],
});
if (!build.success) {
	console.error("[QA] Bun.build failed:", build.logs);
	process.exit(1);
}
console.log("[QA] Bundled harness.js cleanly.");

writeFileSync(
	join(DIST, "index.html"),
	`<!doctype html>
<html lang="ru" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="/app.css" />
<style>
  @font-face { font-family: "Golos Text"; src: url("/GolosText.ttf"); font-weight: 400 900; font-display: swap; }
  :root { --font-golos: "Golos Text"; }
  html, body { margin: 0; padding: 0; font-family: var(--font-golos), system-ui, sans-serif; }
</style>
</head>
<body>
<div id="root"></div>
<script>window.process = { env: { NODE_ENV: "development" }, platform: "darwin" };</script>
<script type="module">
  const bytes = await (await fetch("/opencut_wasm_bg.wasm")).arrayBuffer();
  window.__OPENCUT_WASM_MOD__ = await WebAssembly.compile(bytes);
  await import("/harness.js");
</script>
</body>
</html>`,
);

cpSync(
	join(WEB, "public/fonts/bundled/GolosText.ttf"),
	join(DIST, "GolosText.ttf"),
);

// 4. Serve dist/ over local ephemeral HTTP server
const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".wasm": "application/wasm",
	".png": "image/png",
	".ttf": "font/ttf",
};
const server = createServer((req, res) => {
	const urlPath = (req.url || "/").split("?")[0];
	// Stub API calls cleanly so panels like SoundsPanel / Lipsync don't fail network requests
	if (urlPath.startsWith("/api/")) {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ items: [], sfx: [], music: [], categories: [] }));
		return;
	}
	const file =
		urlPath.startsWith("/fonts/bundled/") && !urlPath.includes("..")
			? join(WEB, "public", urlPath)
			: join(
					DIST,
					urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, ""),
				);
	if (!existsSync(file)) {
		res.writeHead(404);
		res.end("Not found");
		return;
	}
	res.writeHead(200, {
		"content-type": MIME[extname(file)] || "application/octet-stream",
	});
	res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;
console.log(`[QA] Static server running at ${baseUrl}`);

// 5. Launch headless Chromium & connect over CDP
const userDataDir = mkdtempSync(join(tmpdir(), "qa-captions-peer-119-chrome-"));
const chrome = spawn(
	CHROME_BIN,
	[
		"--headless=new",
		"--disable-gpu",
		"--no-sandbox",
		"--remote-debugging-port=0",
		`--user-data-dir=${userDataDir}`,
		"--window-size=1440,900",
		"--force-device-scale-factor=2",
		"about:blank",
	],
	{ stdio: ["ignore", "pipe", "pipe"] },
);

let wsUrl = "";
const stderrChunks = [];
await new Promise((resolve, reject) => {
	const timeout = setTimeout(
		() =>
			reject(new Error("Chrome startup timeout:\n" + stderrChunks.join(""))),
		15000,
	);
	chrome.stderr.on("data", (d) => {
		const s = d.toString();
		stderrChunks.push(s);
		const m = s.match(/DevTools listening on (ws:\/\/[^\s]+)/);
		if (m) {
			wsUrl = m[1];
			clearTimeout(timeout);
			resolve();
		}
	});
	chrome.on("exit", (code) => {
		clearTimeout(timeout);
		reject(
			new Error(`Chrome exited early (${code}):\n${stderrChunks.join("")}`),
		);
	});
});
console.log(`[QA] Chrome DevTools ready at ${wsUrl}`);

// Get page target WebSocket
const browserPort = new URL(wsUrl).port;
const targets = await (
	await fetch(`http://127.0.0.1:${browserPort}/json/list`)
).json();
const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	ws.addEventListener("open", resolve, { once: true });
	ws.addEventListener("error", reject, { once: true });
});

let msgId = 0;
const pending = new Map();
const pageErrors = [];
const consoleErrors = [];

ws.addEventListener("message", (ev) => {
	const msg = JSON.parse(String(ev.data));
	if (msg.id && pending.has(msg.id)) {
		const { resolve, reject } = pending.get(msg.id);
		pending.delete(msg.id);
		if (msg.error) reject(new Error(msg.error.message));
		else resolve(msg.result);
	} else if (msg.method === "Runtime.exceptionThrown") {
		const err =
			msg.params?.exceptionDetails?.exception?.description ||
			msg.params?.exceptionDetails?.text ||
			"Unknown exception";
		pageErrors.push(err);
		console.error("[PAGE EXCEPTION]", err);
	} else if (
		msg.method === "Runtime.consoleAPICalled" &&
		msg.params?.type === "error"
	) {
		const err = msg.params.args?.map((a) => a.value ?? a.description).join(" ");
		consoleErrors.push(err);
		console.error("[CONSOLE ERROR]", err);
	}
});

function cdp(method, params = {}) {
	const id = ++msgId;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
}

async function evalJs(expression) {
	const res = await cdp("Runtime.evaluate", {
		expression,
		awaitPromise: true,
		returnByValue: true,
	});
	if (res.exceptionDetails) {
		throw new Error(
			`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
		);
	}
	return res.result?.value;
}

async function waitForSelector(selector, timeoutMs = 8000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		const found = await evalJs(
			`Boolean(document.querySelector(${JSON.stringify(selector)}))`,
		);
		if (found) return;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error(`Timeout waiting for ${selector}`);
}

async function openView(
	view,
	{
		lang = "ru",
		scale = 100,
		theme = "dark",
		motion = "full",
		width = 1440,
		height = 900,
	} = {},
) {
	await cdp("Emulation.setDeviceMetricsOverride", {
		width,
		height,
		deviceScaleFactor: 1,
		mobile: false,
	});
	await cdp("Page.navigate", {
		url: `${baseUrl}/?view=${view}&lang=${lang}&scale=${scale}&theme=${theme}&motion=${motion}`,
	});
	await waitForSelector(`[data-qa-ready="${view}"]`);
	await evalJs("document.fonts.ready.then(() => true)");
	await new Promise((r) => setTimeout(r, 200));
}

async function shot(filename) {
	const { data } = await cdp("Page.captureScreenshot", { format: "png" });
	const fullPath = join(SHOTS, filename);
	writeFileSync(fullPath, Buffer.from(data, "base64"));
	return fullPath;
}

const results = {
	baseline,
	sourceRoot: REPO,
	sourceRevision: execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], {
		encoding: "utf8",
	}).trim(),
	baseRevision: baseline ? baselineRevision : null,
	mode: "independent real CaptionsTab/materials UI + core/WASM + production CSS/theme; only recognition is controlled; not native audio inference",
	pageErrors,
	consoleErrors,
};
try {
	await cdp("Page.enable");
	await cdp("Runtime.enable");
	const { runCases } = await import(join(HARNESS_DIR, "cases.mjs"));
	results.cases = await runCases({ evalJs, cdp, openView, shot, baseline });
	results.passed = results.cases.filter((x) => x.status === "PASS").length;
	results.failed = results.cases.filter((x) => x.status === "FAIL").length;
	writeFileSync(
		join(OUT, baseline ? "baseline-results.json" : "after-results.json"),
		JSON.stringify(results, null, 2),
	);
	console.log(JSON.stringify(results, null, 2));
	const expectedBaseline =
		results.cases.length === 2 &&
		results.cases.every(
			(item) =>
				item.status === "FAIL" &&
				item.error.includes('"horizontalOverflow":true'),
		);
	if (
		(baseline ? !expectedBaseline : results.failed > 0) ||
		pageErrors.length ||
		consoleErrors.length
	)
		process.exitCode = 1;
} finally {
	ws.close();
	chrome.kill("SIGKILL");
	server.close();
	rmSync(userDataDir, { recursive: true, force: true });
}

// Owned diagnostic copy of the shared browser harness, frozen for the bounded Media menu probe.
// Stage timestamps separate test setup stalls from actual UI behavior; no shared source is changed.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const WEB_ROOT = path.resolve(import.meta.dir, "../../../../../../..");

const traceStart = performance.now();
const stage = (name: string, details: Record<string, unknown> = {}) => console.log("[media-menu120-stage]", JSON.stringify({ name, at: new Date().toISOString(), elapsedMs: Math.round(performance.now() - traceStart), ...details }));

const DEFAULT_STUBS: Record<string, string> = {
	"@/components/ui/icon": "export const HugeiconsIcon = () => null;",
	"@hugeicons/core-free-icons":
		"export const MoreHorizontalIcon=null,Cancel01Icon=null,Maximize01Icon=null,Minimize01Icon=null,Tick02Icon=null,ArrowDown01Icon=null,ArrowUp01Icon=null,ArrowRight01Icon=null,CircleIcon=null;",
	"@/displays/host":
		"export const useDisplayHost=()=>null; export const useHostRoom=()=>null; export const useDisplayPortalContainer=()=>undefined;",
	"@/components/ui/chat-inset":
		"export const editorRoomWidth=()=>window.innerWidth; export const useChatInset=()=>0; export const withChatPadding=(p)=>p;",
};

let cachedCss: string | null = null;

async function compileTailwindCss(): Promise<string> {
	if (cachedCss !== null) return cachedCss;
	const req = createRequire(path.join(WEB_ROOT, "package.json"));
	const postcss = req("postcss") as (plugins: unknown[]) => {
		process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
	};
	const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
	const globalsPath = path.join(WEB_ROOT, "src/app/globals.css");
	const result = await postcss([tw({ base: WEB_ROOT })]).process(fs.readFileSync(globalsPath, "utf8"), {
		from: globalsPath,
		to: path.join(WEB_ROOT, "dist-test.css"),
	});
	cachedCss = result.css;
	return cachedCss;
}

export function findChromeExecutable(): string | null {
	if (process.env.CHROME_EXECUTABLE && fs.existsSync(process.env.CHROME_EXECUTABLE)) {
		return process.env.CHROME_EXECUTABLE;
	}
	const puppeteerDir = path.join(os.homedir(), ".cache/puppeteer/chrome-headless-shell");
	if (fs.existsSync(puppeteerDir)) {
		for (const version of fs.readdirSync(puppeteerDir).sort().reverse()) {
			const verDir = path.join(puppeteerDir, version);
			if (!fs.statSync(verDir).isDirectory()) continue;
			for (const archDir of fs.readdirSync(verDir)) {
				const bin = path.join(verDir, archDir, "chrome-headless-shell");
				if (fs.existsSync(bin)) return bin;
			}
		}
	}
	const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
	if (fs.existsSync(macChrome)) return macChrome;
	return null;
}

export interface BrowserSession {
	clickMouse: (x: number, y: number) => Promise<void>;
	/** Current viewport as a base64-encoded PNG. */
	captureScreenshot: () => Promise<string>;
	/** Resize the browser viewport without remounting the fixture. */
	resize: (width: number, height: number) => Promise<void>;
	evaluate: <T = unknown>(expression: string) => Promise<T>;
	pressKey: (key: string, code: string, windowsVirtualKeyCode: number, waitMs?: number, options?: { autoRepeat?: boolean }) => Promise<void>;
	moveMouse: (x: number, y: number) => Promise<void>;
	wait: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Compiles a React 19 fixture against the real workspace sources and compiled Tailwind CSS,
 * mounts it in an isolated headless Chromium instance, and runs `run(session)` over CDP.
 */
export async function withBrowserFixture<T>(
	{
		entrySource,
		bodyHtml = '<div id="root"></div>',
		width = 1440,
		height = 900,
		stubs = {},
		sourceOverrides = {},
	}: {
		entrySource: string;
		bodyHtml?: string;
		width?: number;
		height?: number;
		stubs?: Record<string, string>;
		sourceOverrides?: Record<string, string>;
	},
	run: (session: BrowserSession) => Promise<T>,
): Promise<T> {
	stage("fixture-start");
	const chromePath = findChromeExecutable();
	if (!chromePath) throw new Error("No headless Chromium executable found");

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-ui-browser-"));
	const entryPath = path.join(tmpDir, "fixture.tsx");
	const distDir = path.join(tmpDir, "dist");
	const profileDir = path.join(tmpDir, "profile");
	fs.mkdirSync(distDir, { recursive: true });
	fs.writeFileSync(entryPath, entrySource);

	const mergedStubs = { ...DEFAULT_STUBS, ...stubs };
	let server: ReturnType<typeof Bun.serve> | undefined;
	let chrome: ReturnType<typeof spawn> | undefined;
	let ws: WebSocket | undefined;

	try {
		stage("bundle-start", { entryPath });
		const built = await Bun.build({
			entrypoints: [entryPath],
			outdir: distDir,
			target: "browser",
			format: "esm",
			tsconfig: path.join(WEB_ROOT, "tsconfig.json"),
			define: { "process.env.NODE_ENV": '"development"' },
			plugins: [
				{
					name: "browser-test-resolve",
					setup(b) {
						b.onLoad({ filter: /.*/, namespace: "file" }, (args) => {
							const contents = sourceOverrides[args.path];
							if (contents === undefined) return undefined;
							stage("source-override", { path: args.path });
							return { contents, loader: "tsx" };
						});
						b.onResolve({ filter: /.*/ }, (args) => {
							if (Object.hasOwn(mergedStubs, args.path)) {
								return { path: args.path, namespace: "test-stub" };
							}
							if (args.path.startsWith("@/")) {
								return { path: Bun.resolveSync(path.join(WEB_ROOT, "src", args.path.slice(2)), WEB_ROOT) };
							}
							if (!args.path.startsWith(".") && !args.path.startsWith("/")) {
								return { path: Bun.resolveSync(args.path, WEB_ROOT) };
							}
							return undefined;
						});
						b.onLoad({ filter: /.*/, namespace: "test-stub" }, (args) => ({
							contents: mergedStubs[args.path],
							loader: "js",
						}));
					},
				},
			],
		});
		stage("bundle-end", { success: built.success });
		if (!built.success) {
			throw new Error(`Fixture bundle failed: ${JSON.stringify(built.logs)}`);
		}

		stage("css-start");
		const css = await compileTailwindCss();
		stage("css-end", { bytes: css.length });
		const jsFile = path.join(distDir, "fixture.js");
		const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><style>html,body{margin:0;padding:0;width:${width}px;height:${height}px}</style></head><body>${bodyHtml}<script type="module" src="/fixture.js"></script></body></html>`;

		server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				const p = new URL(request.url).pathname;
				if (p === "/") return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
				if (p === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
				if (p === "/fixture.js") return new Response(Bun.file(jsFile), { headers: { "content-type": "text/javascript; charset=utf-8" } });
				return new Response("Not found", { status: 404 });
			},
		});

		stage("chrome-spawn");
		chrome = spawn(
			chromePath,
			[
				"--headless=new",
				"--disable-gpu",
				"--remote-debugging-port=0",
				`--user-data-dir=${profileDir}`,
				`--window-size=${width},${height}`,
				"about:blank",
			],
			{ stdio: ["ignore", "ignore", "pipe"] },
		);

		stage("chrome-started", { pid: chrome.pid });
		const browserWs = await new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("Chromium DevTools startup timeout")), 15000);
			chrome?.stderr?.on("data", (chunk) => {
				const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
				if (match) {
					clearTimeout(timer);
					resolve(match[1]);
				}
			});
			chrome?.once("exit", (code) => {
				clearTimeout(timer);
				reject(new Error(`Chromium exited early with code ${code}`));
			});
		});

		stage("chrome-devtools-ready");
		const targets = (await (await fetch(`http://127.0.0.1:${new URL(browserWs).port}/json/list`)).json()) as Array<{
			type: string;
			webSocketDebuggerUrl: string;
		}>;
		const pageTarget = targets.find((t) => t.type === "page");
		if (!pageTarget) throw new Error("No Chromium page target available");

		ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
		await new Promise<void>((resolve, reject) => {
			ws?.addEventListener("open", () => resolve(), { once: true });
			ws?.addEventListener("error", () => reject(new Error("CDP WebSocket open failed")), { once: true });
		});

		stage("cdp-connected");
		let seq = 0;
		const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
		ws.addEventListener("message", (event) => {
			const msg = JSON.parse(String(event.data)) as { id?: number; error?: unknown; result?: unknown };
			if (msg.id && pending.has(msg.id)) {
				const item = pending.get(msg.id)!;
				pending.delete(msg.id);
				if (msg.error) item.reject(msg.error);
				else item.resolve(msg.result);
			}
		});

		const cdp = <R = unknown>(method: string, params: Record<string, unknown> = {}) =>
			new Promise<R>((resolve, reject) => {
				const id = ++seq;
				pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
				ws?.send(JSON.stringify({ id, method, params }));
			});

		const evaluate = async <R = unknown>(expression: string): Promise<R> => {
			const res = await cdp<{ exceptionDetails?: unknown; result?: { value: R } }>("Runtime.evaluate", {
				expression,
				returnByValue: true,
				awaitPromise: true,
			});
			if (res.exceptionDetails) {
				throw new Error(`Browser evaluate failed: ${JSON.stringify(res.exceptionDetails)}`);
			}
			return res.result?.value as R;
		};

		const pressKey = async (key: string, code: string, windowsVirtualKeyCode: number, waitMs = 60, options: { autoRepeat?: boolean } = {}) => {
			const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
			await cdp("Input.dispatchKeyEvent", {
				type: "keyDown",
				key,
				code,
				windowsVirtualKeyCode,
				...(options.autoRepeat ? { autoRepeat: true } : {}),
				...(text ? { text, unmodifiedText: text } : {}),
			});
			await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
			if (waitMs > 0) await wait(waitMs);
		};

		const moveMouse = async (x: number, y: number) => {
			await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		};

		await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
		// Isolated test browser only: exercise the app's full/reduced setting independently of host OS preferences.
		await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
		stage("page-navigate");
		await cdp("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });
		for (let i = 0; i < 80; i++) {
			if (await evaluate<boolean>("Boolean(window.__ready)")) break;
			await wait(50);
		}
		if (!(await evaluate<boolean>("Boolean(window.__ready)"))) {
			throw new Error("Browser fixture did not set window.__ready");
		}
		stage("page-ready");
		await moveMouse(width - 20, height - 20);

		const clickMouse = async (x: number, y: number) => {
			await moveMouse(x, y);
			await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
			await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
		};
		const captureScreenshot = async () => {
			const result = await cdp<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
			return result.data;
		};
		const resize = async (nextWidth: number, nextHeight: number) => {
			await cdp("Emulation.setDeviceMetricsOverride", { width: nextWidth, height: nextHeight, deviceScaleFactor: 1, mobile: false });
		};
		stage("scenario-start");
		const result = await run({ evaluate, pressKey, moveMouse, wait, captureScreenshot, resize, clickMouse });
		stage("scenario-end");
		return result;
	} finally {
		stage("cleanup-start", { chromePid: chrome?.pid });
		ws?.close();
		chrome?.kill("SIGTERM");
		server?.stop(true);
		if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
			await Promise.race([new Promise<void>((resolve) => chrome?.once("exit", () => resolve())), wait(1000)]);
			if (chrome.exitCode === null && chrome.signalCode === null) { chrome.kill("SIGKILL"); await wait(100); }
		}
		fs.rmSync(tmpDir, { recursive: true, force: true });
		stage("cleanup-end", { chromePid: chrome?.pid, exitCode: chrome?.exitCode, signalCode: chrome?.signalCode });
	}
}

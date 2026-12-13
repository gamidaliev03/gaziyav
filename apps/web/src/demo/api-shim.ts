// The browser demo's «server», inside the page (the method of the earlier static export of the editor). The app's page
// asks its own local server (/api/…) for a few facts, caches and the AI; a static site has no server, so window.fetch is
// wrapped once, before the first request: the few facts are answered here, everything else under /api/ gets a quiet
// «not in the browser» at once (AI requests go to one adapter: ai-adapter.ts) — no request ever leaves the tab. Requests to any other host are refused too: the demo
// sends nothing anywhere (the page's Content-Security-Policy says the same to the browser).

import { soundUrls } from "@/demo/sound-urls";
import { browserAi, isAiPath } from "./ai-adapter";
import hosts from "./connect-hosts.json";

export const NOT_IN_DEMO = "This works in the Gaziyav app for Mac.";

export interface ShimCall {
	method: string;
	path: string;
	status: number;
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

/** The answer to one /api/ request of the app (path without the site's prefix, e.g. "/api/version"). */
export function answer(path: string, method = "GET", search = ""): Response {
	const [, , area = "", head = ""] = path.split("/");
	const params = new URLSearchParams(search);
	// no build number on the site: Settings → About then says just «Gaziyav» (it said «Gaziyav demo» — the site never says demo)
	if (area === "version") return json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? "", demo: true });
	if (area === "hardware") return json({ tier: "standard" });
	if (area === "transcribe" && head === "status") return json({ available: false, reason: NOT_IN_DEMO });
	if (area === "text" && head === "graphics") return json({ available: false, items: [] });
	if (area === "library") {
		if (head === "index") return json({ items: [], sources: [] });
		if (head === "state") return json({ favourites: [], recent: [] });
		// every file of the library is one address away (Hugging Face or its publisher): «here», nothing to download first
		if (head === "progress") return json({ downloading: {}, cached: (params.get("ids") ?? "").split(",").filter(Boolean), offline: false });
		if (head === "ensure") return json({ ok: true, failed: [] });
		// every row of the site's catalogs carries its wave; there is no server here to read one from a file
		if (head === "peaks") return method === "GET" ? json({ peaks: {}, pending: [], absent: [] }) : json({ ok: false });
		// favourites and «recent» of the sound panel: accepted, nothing kept
		if (method !== "GET") return json({ ok: true, favourites: [], recent: [] });
	}
	if (area === "settings" && head === "storage") return json({ ok: true, demo: true });
	// the voice-over action first makes sure the word-timing model is on this computer (the desktop's on-device AI); the
	// browser edition has none and needs none — its voice job skips word timings — so the step is answered as done
	if (area === "ondevice" && head === "status") return json({ models: [{ id: "whisper", title: "Whisper", purpose: "", downloadBytes: 0, diskBytes: 0, installBytes: 0, installed: true, verified: true }], library: { folder: "" } });
	// the export cache of the app (export/build/cache-client.ts): «none here», so every export renders from scratch
	if (area === "export" && head === "cache") return json({ error: NOT_IN_DEMO }, 404);
	// journals and quiet notes of the app's background work: accepted, nothing kept
	if (head === "journal" || head === "quiet") return json({ ok: true });
	return json({ error: NOT_IN_DEMO, demo: true }, method === "GET" ? 404 : 501);
}

/** The path of an /api/ request of this page («/api/…», wherever the site's prefix puts it), or null. */
export function apiPath(url: URL, origin: string): string | null {
	if (url.origin !== origin) return null;
	const at = url.pathname.indexOf("/api/");
	return at < 0 ? null : url.pathname.slice(at);
}

// A host the browser AI module was allowed to reach (connect-hosts.json); nothing else leaves the tab.
export const allowedHost = (origin: string, list: readonly string[] = hosts.connect): boolean => {
	let host: string;
	try {
		const u = new URL(origin);
		if (u.protocol !== "https:") return false;
		host = u.hostname;
	} catch {
		return false;
	}
	return list.some((h) => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
};

/**
 * The library as the app's sound panel lists it (library/server/index-store.ts): the site's own sound pack (public/sfx,
 * CC0, ids b-) and the desktop's whole music and sound catalog (public/sound-library.json, ids ks-/km-, each with the
 * address of its file: scripts/web-demo/sound-library.mjs).
 */
async function librarySounds(realFetch: typeof fetch): Promise<Response> {
	const read = async <T,>(file: string): Promise<T[]> => {
		try {
			return (await (await realFetch(new URL(file, document.baseURI))).json()) as T[];
		} catch {
			return [];
		}
	};
	const [rows, catalog] = await Promise.all([
		read<{ file: string; name: string; en?: string; cat: string; tags?: string[]; dur: number; peaks?: string }>("sfx/index.json"),
		read<{ id: string; kind: "sfx" | "music"; url: string }>("sound-library.json"),
	]);
	const bundled = rows.map((r) => ({ id: `b-${r.file.replace(/\.[^.]+$/, "")}`, kind: "sfx", name: r.en || r.name, cat: "Basic", tags: [r.name, r.cat, ...(r.tags ?? [])], dur: r.dur, src: "bundled", ...(r.peaks ? { peaks: r.peaks } : {}) }));
	const kadr = catalog.map(({ url, ...item }) => {
		soundUrls.set(item.id, url);
		return item;
	});
	const sources = [
		...(bundled.length ? [{ src: "bundled", kind: "sfx", count: bundled.length }] : []),
		...(["sfx", "music"] as const).map((kind) => ({ src: "kadr", kind, count: kadr.filter((i) => i.kind === kind).length })).filter((s) => s.count),
	];
	return json({ items: [...bundled, ...kadr], sources });
}

let installed = false;
const calls: ShimCall[] = [];
function record(call: ShimCall) {
	if (calls.length >= 128) calls.splice(0, 32);
	calls.push(call);
}

/** What the app asked its absent server in this tab (tests read it: window.__demoApi). */
export const shimCalls = (): readonly ShimCall[] => calls;

/** Wraps window.fetch once; call before the editor starts. */
export function installDemoApi(): void {
	if (installed || typeof window === "undefined") return;
	installed = true;
	const realFetch = window.fetch.bind(window);
	const wrapped = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		let url: URL;
		try {
			url = new URL(raw, location.href);
		} catch {
			return realFetch(input, init);
		}
		if (url.protocol === "blob:" || url.protocol === "data:") return realFetch(input, init);
		if (url.origin !== location.origin && !allowedHost(url.origin)) {
			record({ method: "GET", path: url.origin, status: 0 });
			return Promise.reject(new TypeError("The demo sends nothing outside this page"));
		}
		const path = apiPath(url, location.origin);
		if (!path) return realFetch(input, init);
		const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
		// AI: the one adapter (src/demo/ai-adapter.ts); without one, the generic «in the desktop app»
		const ai = isAiPath(path) ? browserAi() : null;
		if (ai?.handles(path, method)) {
			record({ method, path, status: -1 });
			return ai.answer(path, init, url);
		}
		if (path === "/api/library/index" && method === "GET") {
			record({ method, path, status: 200 });
			return librarySounds(realFetch);
		}
		const response = answer(path, method, url.search);
		record({ method, path, status: response.status });
		return Promise.resolve(response);
	};
	window.fetch = wrapped as typeof fetch;
	// nothing is ever reported anywhere
	if (navigator.sendBeacon) navigator.sendBeacon = () => true;
	(window as unknown as { __demoApi: () => readonly ShimCall[] }).__demoApi = shimCalls;
}

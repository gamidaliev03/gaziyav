// Gaziyav in the browser: keeps the site's own files so the editor opens with no internet after the first visit.
// Only this site's files, cache first; a new version of the site (another list) replaces them all. Requests to any
// other host are never touched (the pages make none).
const CACHE_PREFIX = `gz:${self.registration.scope}:`;
const VERSION = `${CACHE_PREFIX}__VERSION__`;
const FILES = __FILES__;
const INTEGRITY = __INTEGRITY__;
const scopeUrl = (file) => new URL(file, self.registration.scope).href;
const knownFiles = new Map(FILES.map((file, i) => [scopeUrl(file), INTEGRITY[i]]));

// Fills the copy: every listed file not in it yet, a few at a time, three rounds for the ones a busy link dropped.
async function fill() {
	const cache = await caches.open(VERSION);
	for (let round = 0; round < 3; round++) {
		const have = new Set((await cache.keys()).map((r) => r.url));
		const missing = [...knownFiles.keys()].filter((url) => !have.has(url));
		if (!missing.length) return;
		for (let i = 0; i < missing.length; i += 6) {
			await Promise.all(missing.slice(i, i + 6).map((url) =>
				cache.add(new Request(url, { cache: "reload", integrity: knownFiles.get(url) })).catch(() => {}),
			));
		}
	}
	const complete = new Set((await cache.keys()).map((r) => r.url));
	if (![...knownFiles.keys()].every((url) => complete.has(url))) throw new Error("Offline copy incomplete");
}

self.addEventListener("install", (event) => {
	// Open editors still need their own lazy chunks. Activate after their last tab closes.
	event.waitUntil(fill());
});

async function removeOldCaches() {
	for (const key of await caches.keys()) {
		if (key === VERSION) continue;
		if (key.startsWith(CACHE_PREFIX)) {
			await caches.delete(key);
		} else if (/^gz-[a-f0-9]{12}$/.test(key)) {
			// Older releases used a shared prefix. Remove an old copy only if its files belong to this scope.
			const oldCache = await caches.open(key);
			const requests = await oldCache.keys();
			if (requests.length && requests.every(({ url }) => url.startsWith(self.registration.scope))) await caches.delete(key);
		}
	}
}

self.addEventListener("activate", (event) => {
	event.waitUntil(removeOldCaches().catch(() => {}).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
	const url = new URL(request.url);
	url.search = "";
	if (url.pathname.endsWith("/index.html")) url.pathname = url.pathname.slice(0, -"index.html".length);
	const key = knownFiles.has(url.href) ? url.href : `${url.href}/`;
	if (request.mode !== "navigate" && !knownFiles.has(key)) return;
	event.respondWith(
		(async () => {
			const cache = await caches.open(VERSION).catch(() => undefined);
			const hit = cache && knownFiles.has(key) ? await cache.match(key).catch(() => undefined) : undefined;
			if (hit && request.headers.has("range")) {
				const bytes = await hit.blob();
				const size = bytes.size;
				const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range"));
				if (!range || !(range[1] || range[2])) return hit;
				const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
				const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
				if (start > end || start >= size) return new Response(null, {status: 416, headers: {"Content-Range": `bytes */${size}`}});
				return new Response(bytes.slice(start, end + 1), {status: 206, headers: {
					"Content-Type": hit.headers.get("Content-Type") || "application/octet-stream",
					"Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": String(end-start+1),
				}});
			}
			if (hit) return hit;
			try {
				const integrity = knownFiles.get(key);
				const response = integrity ? await fetch(request, { integrity }) : await fetch(request);
				if (cache && knownFiles.has(key) && response.status === 200 && response.type === "basic") {
					event.waitUntil(cache.put(key, response.clone()).catch(() => {}));
				}
				return response;
			} catch (error) {
				if (cache && request.mode === "navigate") {
					const home = await cache.match(scopeUrl("editor/")).catch(() => undefined);
					if (home) return home;
				}
				throw error;
			}
		})(),
	);
});

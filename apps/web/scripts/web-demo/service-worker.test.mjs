import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const scope = "https://example.test/gaziyav/";
const edition = "abcd1234ef56";
const template = readFileSync(new URL("./site/sw.template.js", import.meta.url), "utf8");
const defaultFiles = ["editor/", "editor/preview.mp4"];
const sri = (body) => `sha256-${createHash("sha256").update(body).digest("base64")}`;

// Inspect the worker's request options even on runtimes that discard cache or integrity.
class WorkerRequest {
	constructor(url, options) {
		this.url = url;
		Object.assign(this, options);
	}
}

function serve(body, { integrity } = {}) {
	if (integrity && integrity !== sri(body)) throw new TypeError("Integrity mismatch");
	const response = new Response(body);
	Object.defineProperty(response, "type", { value: "basic" });
	return response;
}

function worker(caches, network = () => Promise.reject(new Error("offline")), options = {}) {
	const { version = edition, files = defaultFiles, integrity = [] } = options;
	const source = template.replace("__VERSION__", version)
		.replace("__FILES__", JSON.stringify(files))
		.replace("__INTEGRITY__", JSON.stringify(integrity));
	const handlers = new Map();
	const self = {
		registration: { scope },
		addEventListener: (name, callback) => handlers.set(name, callback),
		skipWaiting: options.skipWaiting ?? (async () => {}),
		clients: { claim: async () => {} },
	};
	runInNewContext(source, { self, caches, fetch: network, URL, Request: WorkerRequest, Response });
	return handlers;
}

function lifecycle(handlers, name) {
	let done;
	handlers.get(name)({ waitUntil: (value) => { done = value; } });
	return done;
}

function request(handler, path, { mode, headers } = {}) {
	let answer;
	handler({
		request: { url: new URL(path, scope).href, mode, method: "GET", headers: new Headers(headers) },
		waitUntil: () => {},
		respondWith: (value) => { answer = value; },
	});
	return answer;
}

test("precache bypasses the browser HTTP cache after a deployment", async () => {
	const requests = [];
	const handlers = worker({
		open: async () => ({
			keys: async () => requests,
			add: async (request) => requests.push(request),
		}),
	});
	await lifecycle(handlers, "install");
	assert.equal(requests.length, 2);
	assert.ok(requests.every(({ cache }) => cache === "reload"));
});

test("activation preserves other applications and other scopes on the same host", async () => {
	const thisOld = "gz-abcdef123456";
	const otherOld = "gz-012345abcdef";
	const otherScope = "gz:https://example.test/another/:stale";
	const deleted = [];
	const handlers = worker({
		keys: async () => [thisOld, otherOld, otherScope, `gz:${scope}:old`, `gz:${scope}:${edition}`],
		open: async (key) => ({ keys: async () => [{ url: key === thisOld ? scope : "https://example.test/another/" }] }),
		delete: async (key) => deleted.push(key),
	});
	await lifecycle(handlers, "activate");
	assert.deepEqual(deleted, [thisOld, `gz:${scope}:old`]);
});

test("blocked cache storage does not stop navigation, and unknown assets bypass the worker", async () => {
	const paths = [];
	const handlers = worker({ open: async () => { throw new Error("blocked"); } }, async ({ url }) => {
		paths.push(url);
		return new Response("online");
	});
	const fetch = handlers.get("fetch");
	assert.equal(await (await request(fetch, "editor/?project=1", { mode: "navigate" })).text(), "online");
	assert.equal(request(fetch, "api/models?workspace=1"), undefined);
	assert.deepEqual(paths, [`${scope}editor/?project=1`]);
});

test("offline navigation and byte-range seek still work", async () => {
	const handlers = worker({
		open: async () => ({
			match: async (url) => url.endsWith(".mp4") ? new Response("012345") : new Response("editor shell"),
		}),
	});
	const fetch = handlers.get("fetch");
	assert.equal(await (await request(fetch, "editor/", { mode: "navigate" })).text(), "editor shell");
	assert.equal(await (await request(fetch, "editor/another-project", { mode: "navigate" })).text(), "editor shell");
	const partial = await request(fetch, "editor/preview.mp4", { headers: { Range: "bytes=2-4" } });
	assert.equal(partial.status, 206);
	assert.equal(partial.headers.get("Content-Range"), "bytes 2-4/6");
	assert.equal(await partial.text(), "234");
});

test("a pending update leaves the open editor and its lazy chunks on one release", async () => {
	const boot = "editor/demo-boot.js";
	const chunk = "editor/_next/static/chunks/old.js";
	const oldKey = `gz:${scope}:old`;
	const oldCopy = new Map([[`${scope}${boot}`, "old boot"], [`${scope}${chunk}`, "lazy"]]);
	const copies = new Map([[oldKey, oldCopy]]);
	const caches = {
		keys: async () => [...copies.keys()],
		delete: async (key) => copies.delete(key),
		open: async (key) => {
			if (!copies.has(key)) copies.set(key, new Map());
			const copy = copies.get(key);
			return {
				keys: async () => [...copy.keys()].map((url) => ({ url })),
				add: async ({ url }) => copy.set(url, "new boot"),
				match: async (url) => copy.has(url) ? new Response(copy.get(url)) : undefined,
			};
		},
	};
	const old = worker(caches, undefined, { version: "old", files: [boot, chunk] });
	let forced = false;
	const next = worker(caches, undefined, { files: [boot], skipWaiting: async () => { forced = true; } });
	await lifecycle(next, "install");
	// Simulate the browser's activation barrier while one old client remains.
	if (forced) await lifecycle(next, "activate");
	const active = (forced ? next : old).get("fetch");
	assert.equal(await (await request(active, boot)).text(), "old boot");
	assert.equal(await (await request(active, chunk)).text(), "lazy");
	assert.equal(copies.has(oldKey), true);

	await lifecycle(next, "activate"); // Last old client closed.
	assert.equal(copies.has(oldKey), false);
	assert.equal(await (await request(next.get("fetch"), boot)).text(), "new boot");
});

test("a stale HTTP 200 cannot complete the next offline copy", async () => {
	const stored = [];
	let attempts = 0;
	let body = "old";
	const handlers = worker({
		open: async () => ({
			keys: async () => stored,
			add: async (request) => {
				attempts++;
				serve(body, request);
				stored.push(request);
			},
		}),
	}, undefined, { files: ["editor/demo-boot.js"], integrity: [sri("new")] });
	await assert.rejects(lifecycle(handlers, "install"), /Offline copy incomplete/);
	assert.equal(attempts, 3);
	assert.equal(stored.length, 0);
	body = "new";
	await lifecycle(handlers, "install");
	assert.equal(stored.length, 1);
});

test("a missing script cannot be refilled from a newer deployment", async () => {
	const boot = "editor/demo-boot.js";
	const writes = [];
	let body = "new";
	const handlers = worker({
		open: async () => ({ match: async () => undefined, put: async (key) => writes.push(key) }),
	}, async (_, init) => serve(body, init), { files: [boot], integrity: [sri("old")] });
	await assert.rejects(request(handlers.get("fetch"), boot), /Integrity mismatch/);
	assert.deepEqual(writes, []);
	body = "old";
	assert.equal(await (await request(handlers.get("fetch"), boot)).text(), "old");
	assert.deepEqual(writes, [`${scope}${boot}`]);
});

test("explicit index.html uses the cached editor even when the server has moved on", async () => {
	const handlers = worker({
		open: async () => ({ match: async (key) => key === `${scope}editor/` ? new Response("old") : undefined }),
	}, async () => new Response("new"));
	const page = await request(handlers.get("fetch"), "editor/index.html?project=1", { mode: "navigate" });
	assert.equal(await page.text(), "old");
});

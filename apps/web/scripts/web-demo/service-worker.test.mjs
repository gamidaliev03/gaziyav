import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const scope = "https://example.test/gaziyav/";
const edition = "abcd1234ef56";
const source = readFileSync(new URL("./site/sw.template.js", import.meta.url), "utf8")
	.replace("__VERSION__", edition)
	.replace("__FILES__", JSON.stringify(["editor/", "editor/preview.mp4"]));

function worker(caches, network = () => Promise.reject(new Error("offline"))) {
	const handlers = new Map();
	const self = {
		registration: { scope },
		addEventListener: (name, callback) => handlers.set(name, callback),
		skipWaiting: async () => {},
		clients: { claim: async () => {} },
	};
	runInNewContext(source, { self, caches, fetch: network, URL, Request, Response });
	return handlers;
}

function request(handler, path, { mode, headers } = {}) {
	let answer;
	handler({ request: { url: new URL(path, scope).href, mode, method: "GET", headers: new Headers(headers) }, respondWith: (value) => { answer = value; } });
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
	let install;
	handlers.get("install")({ waitUntil: (value) => { install = value; } });
	await install;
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
	let activate;
	handlers.get("activate")({ waitUntil: (value) => { activate = value; } });
	await activate;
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

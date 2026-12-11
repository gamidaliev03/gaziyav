import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DELETE as deleteContentRoute, GET as getContentRoute } from "@/app/api/content/[...path]/route";
import * as cloud from "@/content/server/cloud";
import {
	clearContentCache,
	clearExportCache,
	readContentCacheInfo,
	readExportCacheInfo,
} from "@/export/build/cache-client";
import {
	getDownloadsSnapshot,
	getPendingRetryIds,
	invalidateLibraryAvailability,
	isAutoPrefetchSuppressed,
	prefetchInView,
	reconcileDownloadsNow,
	resetDownloadsForTests,
	retryFailedDownloadsNow,
	watchLibraryId,
} from "@/library/downloads";

const req = (url: string, init?: RequestInit) =>
	new Request(`http://localhost:47821${url}`, {
		...init,
		headers: { host: "localhost:47821", "x-studio": "1", ...(init?.headers ?? {}) },
	});
const ctx = (...p: string[]) => ({ params: Promise.resolve({ path: p }) });

describe("DATA-11: report actual results when clearing downloaded media and export caches", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	let tmpDir: string;
	let prevSupport: string | undefined;
	let prevLimitMb: string | undefined;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-data11-"));
		prevSupport = process.env.STUDIO_SUPPORT_DIR;
		prevLimitMb = process.env.STUDIO_CONTENT_CACHE_MB;
		process.env.STUDIO_SUPPORT_DIR = tmpDir;
		process.env.STUDIO_CONTENT_CACHE_MB = "64";
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: new EventTarget(),
		});
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (prevSupport === undefined) delete process.env.STUDIO_SUPPORT_DIR;
		else process.env.STUDIO_SUPPORT_DIR = prevSupport;
		if (prevLimitMb === undefined) delete process.env.STUDIO_CONTENT_CACHE_MB;
		else process.env.STUDIO_CONTENT_CACHE_MB = prevLimitMb;
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("server DELETE /api/content/cache clears 4 MiB idle object while preserving 2 MiB active download and reports exact counts/bytes", async () => {
		const idleFile = path.join(cloud.cacheRoot(), "Sound Effects", "idle.mp3");
		const activeFile = path.join(cloud.cacheRoot(), "Sound Effects", "active.mp3");
		fs.mkdirSync(path.dirname(idleFile), { recursive: true });
		const fourMiB = 4 * 1024 * 1024;
		const twoMiB = 2 * 1024 * 1024;
		fs.writeFileSync(idleFile, Buffer.alloc(fourMiB, 1));
		fs.writeFileSync(activeFile, Buffer.alloc(twoMiB, 2));

		// Register active.mp3 as in-flight download (protected from clear)
		const state = (globalThis as { __gaziyavCloud?: { inflight: Map<string, Promise<string>> } }).__gaziyavCloud!;
		const activeKey = "Sound Effects/active.mp3";
		state.inflight.set(activeKey, new Promise(() => {}));

		const genBefore = cloud.cacheGeneration();
		try {
			const res = await deleteContentRoute(req("/api/content/cache", { method: "DELETE" }), ctx("cache"));
			expect(res.status).toBe(200);
			const body = (await res.json()) as cloud.ClearCloudCacheReport;
			expect(body.ok).toBe(true);
			expect(body.cleared).toBe(1);
			expect(body.failed).toBe(0);
			expect(body.remaining).toBe(1);
			expect(body.freedBytes).toBe(fourMiB);
			expect(body.protectedFiles).toBe(1);
			expect(body.protectedBytes).toBe(twoMiB);
			expect(body.remainingBytes).toBe(twoMiB);
			expect(body.generation).toBeGreaterThan(genBefore);
			expect(fs.existsSync(idleFile)).toBe(false);
			expect(fs.existsSync(activeFile)).toBe(true);

			// GET /api/content/cache matches residual 2 MiB
			const infoRes = await getContentRoute(req("/api/content/cache"), ctx("cache"));
			expect(await infoRes.json()).toMatchObject({ bytes: twoMiB, files: 1, generation: body.generation });
		} finally {
			state.inflight.delete(activeKey);
		}
	});

	test("server DELETE /api/content/cache reports failure (HTTP 500, ok: false) when deletion throws", async () => {
		const stuckFile = path.join(cloud.cacheRoot(), "Music", "locked.mp3");
		fs.mkdirSync(path.dirname(stuckFile), { recursive: true });
		fs.writeFileSync(stuckFile, Buffer.alloc(1024, 3));
		const rmSpy = spyOn(fs, "rmSync").mockImplementation(() => {
			throw new Error("EACCES: permission denied");
		});
		try {
			const res = await deleteContentRoute(req("/api/content/cache", { method: "DELETE" }), ctx("cache"));
			expect(res.status).toBe(500);
			const body = (await res.json()) as cloud.ClearCloudCacheReport;
			expect(body.ok).toBe(false);
			expect(body.cleared).toBe(0);
			expect(body.failed).toBe(1);
			expect(body.remaining).toBe(1);
			expect(body.error).toContain("EACCES");
		} finally {
			rmSpy.mockRestore();
		}
	});

	test("cache-client reports 403, 500, network rejection, malformed JSON, refresh failure, and serializes double clear", async () => {
		// 403, 500, network rejection, malformed JSON on both export & content clear
		for (const scenario of [
			() => Promise.resolve(new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })),
			() => Promise.resolve(new Response(JSON.stringify({ error: "Server error" }), { status: 500 })),
			() => Promise.reject(new Error("Network down")),
			() => Promise.resolve(new Response("not-json{", { status: 200 })),
		]) {
			globalThis.fetch = scenario as unknown as typeof fetch;
			const exp = await clearExportCache();
			expect(exp.ok).toBe(false);
			expect(exp.failed).toBeGreaterThanOrEqual(1);
			expect(exp.info).toBeNull();
			expect(exp.error).toBeTruthy();

			const con = await clearContentCache();
			expect(con.ok).toBe(false);
			expect(con.failed).toBeGreaterThanOrEqual(1);
			expect(con.info).toBeNull();
			expect(con.error).toBeTruthy();
		}

		// Successful DELETE followed by failed size refresh -> ok: true, refreshFailed: true
		let call = 0;
		globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
			call++;
			if (init?.method === "DELETE") {
				return Response.json({ ok: true, cleared: 2, failed: 0, freedBytes: 4096 });
			}
			return new Response("unavailable", { status: 503 });
		}) as typeof fetch;
		const partialRefresh = await clearContentCache({ forceRefresh: true });
		expect(partialRefresh.ok).toBe(true);
		expect(partialRefresh.refreshFailed).toBe(true);
		expect(partialRefresh.cleared).toBe(2);
		expect(partialRefresh.freedBytes).toBe(4096);
		expect(partialRefresh.info).toBeNull();

		// Double activation while pending sends only ONE DELETE request
		let deleteCalls = 0;
		const gate = Promise.withResolvers<Response>();
		globalThis.fetch = (async () => {
			deleteCalls++;
			return gate.promise;
		}) as unknown as typeof fetch;
		const p1 = clearExportCache();
		const p2 = clearExportCache();
		expect(deleteCalls).toBe(1);
		gate.resolve(Response.json({ salt: "v1", bytes: 0, count: 0, limit: 1000 }));
		const [r1, r2] = await Promise.all([p1, p2]);
		expect(r1.ok).toBe(true);
		expect(r2.ok).toBe(true);
		expect(deleteCalls).toBe(1);

		// Same double-activation serialization for content cache
		let contentDeleteCalls = 0;
		const gate2 = Promise.withResolvers<Response>();
		globalThis.fetch = (async () => {
			contentDeleteCalls++;
			return gate2.promise;
		}) as unknown as typeof fetch;
		const c1 = clearContentCache();
		const c2 = clearContentCache();
		expect(contentDeleteCalls).toBe(1);
		gate2.resolve(Response.json({ ok: true, cleared: 1, failed: 0, remaining: 0, freedBytes: 1024, remainingBytes: 0, limit: 10000, generation: 2 }));
		const [cr1, cr2] = await Promise.all([c1, c2]);
		expect(cr1.ok).toBe(true);
		expect(cr2.ok).toBe(true);
		expect(contentDeleteCalls).toBe(1);

		// Read helpers validate response shape
		globalThis.fetch = (async () => Response.json({ bytes: 100, files: 1, limit: 200 })) as unknown as typeof fetch;
		expect((await readContentCacheInfo()).ok).toBe(true);
		globalThis.fetch = (async () => Response.json({ salt: "s", bytes: 10, count: 1, limit: 100 })) as unknown as typeof fetch;
		expect((await readExportCacheInfo()).ok).toBe(true);
	});
});

describe("DATA-12: invalidate library availability after manual clearing and automatic eviction", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		resetDownloadsForTests();
	});

	afterEach(() => {
		resetDownloadsForTests();
		globalThis.fetch = originalFetch;
	});

	test("manual clear invalidates cached status immediately and suppresses bulk auto-repopulate", async () => {
		let serverCached = ["ks-1", "ks-2"];
		let serverGen = 1;
		let prefetchRowCalls = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.startsWith("/api/library/progress")) {
				return Response.json({ downloading: {}, cached: serverCached, offline: false, generation: serverGen });
			}
			if (url === "/api/library/prefetch-rows") {
				prefetchRowCalls++;
				return Response.json({ ok: true });
			}
			return Response.json({ ok: true });
		}) as typeof fetch;

		const unwatch1 = watchLibraryId("ks-1");
		const unwatch2 = watchLibraryId("ks-2");
		await reconcileDownloadsNow();
		expect(getDownloadsSnapshot().cached.has("ks-1")).toBe(true);
		expect(getDownloadsSnapshot().cached.has("ks-2")).toBe(true);

		// Simulate manual clear in Settings (without restarting renderer!)
		serverCached = [];
		serverGen = 2;
		invalidateLibraryAvailability({ reason: "clear", generation: 2 });
		expect(getDownloadsSnapshot().cached.has("ks-1")).toBe(false);
		expect(getDownloadsSnapshot().cached.has("ks-2")).toBe(false);
		expect(isAutoPrefetchSuppressed()).toBe(true);

		// Reopening/scrolling Audio tab does NOT bulk-repopulate the entire cleared cache
		prefetchInView(["ks-1", "ks-2"]);
		await new Promise((r) => setTimeout(r, 300));
		expect(prefetchRowCalls).toBe(0);

		unwatch1();
		unwatch2();
	});

	test("automatic LRU eviction removes only evicted row while keeping retained row local; out-of-order poll cannot resurrect evicted ID", async () => {
		const unwatch1 = watchLibraryId("ks-1");
		const unwatch2 = watchLibraryId("ks-2");

		// Initial state: both cached at generation 1
		globalThis.fetch = (async () =>
			Response.json({ downloading: {}, cached: ["ks-1", "ks-2"], offline: false, generation: 1 })) as unknown as typeof fetch;
		await reconcileDownloadsNow();
		expect(getDownloadsSnapshot().cached.has("ks-1")).toBe(true);
		expect(getDownloadsSnapshot().cached.has("ks-2")).toBe(true);

		// Start a slow poll (gen 1, both cached) that will resolve out-of-order AFTER eviction!
		const stalePoll = Promise.withResolvers<Response>();
		let pollIndex = 0;
		globalThis.fetch = (async () => {
			pollIndex++;
			if (pollIndex === 1) return stalePoll.promise;
			// Server evicted ks-1 (older), retained ks-2 (newer) at generation 2
			return Response.json({ downloading: {}, cached: ["ks-2"], offline: false, generation: 2 });
		}) as unknown as typeof fetch;

		const slowRun = reconcileDownloadsNow();
		const fastRun = reconcileDownloadsNow();
		await fastRun;

		// Evicted row ks-1 is no longer local; retained row ks-2 stays local!
		expect(getDownloadsSnapshot().cached.has("ks-1")).toBe(false);
		expect(getDownloadsSnapshot().cached.has("ks-2")).toBe(true);
		expect(getDownloadsSnapshot().generation).toBe(2);

		// Now resolve stale poll from generation 1 -> MUST BE DISCARDED, ks-1 stays evicted!
		stalePoll.resolve(Response.json({ downloading: {}, cached: ["ks-1", "ks-2"], offline: false, generation: 1 }));
		await slowRun;
		expect(getDownloadsSnapshot().cached.has("ks-1")).toBe(false);
		expect(getDownloadsSnapshot().cached.has("ks-2")).toBe(true);

		// Scrolling away (unwatching all rows) stops unnecessary polls
		let pollsAfterUnwatch = 0;
		globalThis.fetch = (async () => {
			pollsAfterUnwatch++;
			return Response.json({ downloading: {}, cached: ["ks-2"], offline: false, generation: 2 });
		}) as unknown as typeof fetch;
		unwatch1();
		unwatch2();
		await new Promise((r) => setTimeout(r, 120));
		expect(pollsAfterUnwatch).toBe(0);
	});

	test("DATA-REVIEW-10: partial 503 / malformed JSON / network batch failure preserves unverified rows and retries only failed batch", async () => {
		const ids = Array.from({ length: 61 }, (_, i) => `review-cache-${i}`);
		const unsubs = ids.map((id) => watchLibraryId(id, { initiallyCached: true }));
		try {
			// 1. Batch 1 succeeds (ids[0] evicted, ids[1..59] retained), Batch 2 returns HTTP 503
			let calls = 0;
			globalThis.fetch = (async (input: string | URL | Request) => {
				calls++;
				const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
				if (requested.includes(ids[60])) return new Response("Injected temporary 503", { status: 503 });
				return Response.json({
					cached: requested.filter((id) => id !== ids[0]),
					downloading: {},
					offline: false,
					generation: 0,
				});
			}) as typeof fetch;

			await reconcileDownloadsNow();
			expect(calls).toBe(2);
			expect(getDownloadsSnapshot().cached.has(ids[0])).toBe(false);
			expect(getDownloadsSnapshot().cached.has(ids[1])).toBe(true);
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);
			expect([...getPendingRetryIds()]).toEqual([ids[60]]);

			// 2. Targeted retry requests ONLY the failed batch (ids[60]) and reconciles it authoritatively
			const retriedBatches: string[][] = [];
			globalThis.fetch = (async (input: string | URL | Request) => {
				const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
				retriedBatches.push(requested);
				// Server confirms ids[60] was actually evicted
				return Response.json({ cached: [], downloading: {}, offline: false, generation: 0 });
			}) as typeof fetch;

			await retryFailedDownloadsNow();
			expect(retriedBatches).toEqual([[ids[60]]]);
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(false);
			expect(getDownloadsSnapshot().cached.has(ids[1])).toBe(true);
			expect(getPendingRetryIds().size).toBe(0);

			// 3. Malformed JSON, invalid payload shape, missing `cached` array (D-QA-03), and thrown network error all preserve last-known state
			const unsubExtra = watchLibraryId("review-extra-malformed", { initiallyCached: true });
			for (const badReply of [
				() => Promise.resolve(new Response("not-json{", { status: 200 })),
				() => Promise.resolve(Response.json({ cached: "not-an-array", generation: 0 })),
				() => Promise.resolve(Response.json({}, { status: 200 })),
				() => Promise.resolve(Response.json({ error: "unexpected gateway body" }, { status: 200 })),
				() => Promise.resolve(Response.json({ generation: 0, offline: false }, { status: 200 })),
				() => Promise.reject(new Error("ECONNRESET")),
			]) {
				// Seed ids[1] as cached and review-extra-malformed as cached (in batch 2)
				globalThis.fetch = (async (input: string | URL | Request) => {
					const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
					if (requested.includes("review-extra-malformed")) return badReply();
					return Response.json({
						cached: requested.filter((id) => id !== ids[0]),
						downloading: {},
						offline: false,
						generation: 0,
					});
				}) as typeof fetch;

				await reconcileDownloadsNow();
				expect(getDownloadsSnapshot().cached.has("review-extra-malformed")).toBe(true);
				expect(getPendingRetryIds().has("review-extra-malformed")).toBe(true);
			}
			unsubExtra();
		} finally {
			for (const u of unsubs) u();
		}
	});

	test("DATA-REVIEW-10: generation skew across batches and stale generation responses never resurrect evicted rows", async () => {
		const ids = Array.from({ length: 61 }, (_, i) => `gen-skew-${i}`);
		const unsubs = ids.map((id) => watchLibraryId(id));
		try {
			// Initial baseline: all 61 cached at generation 1, ids[60] has active progress 0.4
			globalThis.fetch = (async (input: string | URL | Request) => {
				const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
				const downloading = requested.includes(ids[60]) ? { [ids[60]]: 0.4 } : {};
				return Response.json({ cached: requested, downloading, offline: false, generation: 1 });
			}) as typeof fetch;
			await reconcileDownloadsNow();
			expect(getDownloadsSnapshot().cached.has(ids[0])).toBe(true);
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);
			expect(getDownloadsSnapshot().downloading[ids[60]]).toBe(0.4);

			// Partial 503 during generation bump (batch 1 advances to gen 2 & evicts ids[0]; batch 2 hits 503):
			// ids[0] evicted immediately, ids[60] keeps last-known cached & downloading progress
			globalThis.fetch = (async (input: string | URL | Request) => {
				const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
				if (requested.includes(ids[60])) return new Response("Temporary 503", { status: 503 });
				return Response.json({
					cached: requested.filter((id) => id !== ids[0]),
					downloading: {},
					offline: false,
					generation: 2,
				});
			}) as typeof fetch;
			await reconcileDownloadsNow();
			expect(getDownloadsSnapshot().generation).toBe(2);
			expect(getDownloadsSnapshot().cached.has(ids[0])).toBe(false);
			expect(getDownloadsSnapshot().cached.has(ids[1])).toBe(true);
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);
			expect(getDownloadsSnapshot().downloading[ids[60]]).toBe(0.4);

			// Mid-poll generation skew: batch 1 returns stale gen 2 (claiming ids[0] cached again),
			// batch 2 returns newer gen 3 -> batch 1 MUST NOT resurrect ids[0] and must be queued for retry!
			globalThis.fetch = (async (input: string | URL | Request) => {
				const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
				if (requested.includes(ids[60])) {
					return Response.json({ cached: [ids[60]], downloading: {}, offline: false, generation: 3 });
				}
				return Response.json({ cached: requested, downloading: {}, offline: false, generation: 2 });
			}) as typeof fetch;
			await reconcileDownloadsNow();
			expect(getDownloadsSnapshot().generation).toBe(3);
			expect(getDownloadsSnapshot().cached.has(ids[0])).toBe(false);
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);
			expect(getPendingRetryIds().has(ids[0])).toBe(true);
			expect(getPendingRetryIds().has(ids[60])).toBe(false);
		} finally {
			for (const u of unsubs) u();
		}
	});

	test("DATA111-LIB-01: healthy downloading rows retain bounded heartbeat while a different batch keeps failing with 503", async () => {
		const oldSet = globalThis.setTimeout;
		const oldClear = globalThis.clearTimeout;
		const timers = new Map<number, { fn: () => void; delay: number }>();
		let serial = 0;
		globalThis.setTimeout = ((fn: () => void, delay: number) => {
			const id = ++serial;
			timers.set(id, { fn, delay });
			return id;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = ((id: number) => {
			timers.delete(Number(id));
		}) as unknown as typeof clearTimeout;

		const ids = Array.from({ length: 61 }, (_, i) => `review-starvation-${i}`);
		const unsubs = ids.map((id) => watchLibraryId(id));
		let ready = false;
		const requests: { ids: string[]; ready: boolean }[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
			requests.push({ ids: requested, ready });
			if (requested.includes(ids[60])) {
				return new Response("injected persistent batch failure", { status: 503 });
			}
			return Response.json({
				cached: ready ? requested : [],
				downloading: ready ? {} : { [ids[0]]: 0.1 },
				generation: 0,
				offline: false,
			});
		}) as typeof fetch;

		try {
			await reconcileDownloadsNow();
			expect(getDownloadsSnapshot().downloading[ids[0]]).toBe(0.1);
			expect([...getPendingRetryIds()]).toEqual([ids[60]]);

			// Healthy batch finishes downloading while ids[60] remains 503
			ready = true;
			const scheduledDelays: number[] = [];
			for (let i = 0; i < 12; i++) {
				expect(timers.size).toBe(1);
				const [id, job] = [...timers.entries()][0]!;
				scheduledDelays.push(job.delay);
				timers.delete(id);
				job.fn();
				for (let j = 0; j < 50; j++) await Promise.resolve();
			}

			// Unattended completion must reach snapshot WITHOUT manual reconcile
			expect(getDownloadsSnapshot().cached.has(ids[0])).toBe(true);
			expect(getDownloadsSnapshot().downloading[ids[0]]).toBeUndefined();
			expect(requests.filter((r) => r.ready && r.ids.includes(ids[0])).length).toBeGreaterThanOrEqual(1);
			expect([...getPendingRetryIds()]).toEqual([ids[60]]);
			// First tick after active download runs at 300ms full heartbeat (never starved behind 500ms retry)
			expect(scheduledDelays[0]).toBe(300);

			// Unwatching all IDs cancels all active timers (0 lingering timers)
			for (const u of unsubs) u();
			expect(timers.size).toBe(0);
		} finally {
			for (const u of unsubs) u();
			resetDownloadsForTests();
			globalThis.setTimeout = oldSet;
			globalThis.clearTimeout = oldClear;
		}
	});

	test("DATA111-LIB-01: bounded retry backoff (500->1000->2000->4000ms), DATA-REVIEW-10 preservation, recovery to normal cadence, and stale gen discard", async () => {
		const oldSet = globalThis.setTimeout;
		const oldClear = globalThis.clearTimeout;
		const timers = new Map<number, { fn: () => void; delay: number }>();
		let serial = 0;
		globalThis.setTimeout = ((fn: () => void, delay: number) => {
			const id = ++serial;
			timers.set(id, { fn, delay });
			return id;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = ((id: number) => {
			timers.delete(Number(id));
		}) as unknown as typeof clearTimeout;

		const ids = Array.from({ length: 61 }, (_, i) => `backoff-row-${i}`);
		// All 61 initially cached -> normal idle full heartbeat is 4000ms
		const unsubs = ids.map((id) => watchLibraryId(id, { initiallyCached: true }));
		let fail60 = true;
		let serverGen = 2;
		const tickLog: { delay: number; batches: number[] }[] = [];
		let currentBatches: number[] = [];

		globalThis.fetch = (async (input: string | URL | Request) => {
			const requested = new URL(String(input), "http://review.invalid").searchParams.get("ids")!.split(",");
			currentBatches.push(requested.length);
			if (fail60 && requested.includes(ids[60])) {
				return new Response("persistent 503", { status: 503 });
			}
			return Response.json({
				cached: requested,
				downloading: {},
				generation: serverGen,
				offline: false,
			});
		}) as typeof fetch;

		const runNextTick = async () => {
			expect(timers.size).toBe(1);
			const [id, job] = [...timers.entries()][0]!;
			timers.delete(id);
			currentBatches = [];
			job.fn();
			for (let j = 0; j < 50; j++) await Promise.resolve();
			tickLog.push({ delay: job.delay, batches: currentBatches });
			return { delay: job.delay, batches: currentBatches };
		};

		try {
			await reconcileDownloadsNow();
			// DATA-REVIEW-10 preserved: ids[60] keeps confirmed cached state despite 503
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);
			expect(getDownloadsSnapshot().generation).toBe(2);

			// Retries back off 500 -> 1000 -> 2000, then full heartbeat fires at cumulative 4000ms (delay 500ms)!
			const t1 = await runNextTick(); // t=500, retry only [60]
			const t2 = await runNextTick(); // t=1500, retry only [60]
			const t3 = await runNextTick(); // t=3500, retry only [60]
			const t4 = await runNextTick(); // t=4000, full poll [60, 1]
			const t5 = await runNextTick(); // t=8000, backoff capped at 4000 -> full poll [60, 1]

			expect(t1).toEqual({ delay: 500, batches: [1] });
			expect(t2).toEqual({ delay: 1000, batches: [1] });
			expect(t3).toEqual({ delay: 2000, batches: [1] });
			expect(t4).toEqual({ delay: 500, batches: [60, 1] });
			expect(t5).toEqual({ delay: 4000, batches: [60, 1] });
			// Throughout persistent 503, confirmed cached status on ids[60] is NEVER wiped
			expect(getDownloadsSnapshot().cached.has(ids[60])).toBe(true);

			// Stale server generation (< knownGeneration=2) is discarded without corrupting state or dropping timer
			serverGen = 1;
			fail60 = false;
			await reconcileDownloadsNow();
			expect(getDownloadsSnapshot().generation).toBe(2);
			expect(timers.size).toBe(1);

			// Now server recovers at generation 2 -> pending retries drain and normal 4000ms cadence resumes!
			serverGen = 2;
			await reconcileDownloadsNow();
			expect(getPendingRetryIds().size).toBe(0);
			const tRecovered = await runNextTick();
			expect(tRecovered).toEqual({ delay: 4000, batches: [60, 1] });

			// Unwatch everything -> 0 lingering timers
			for (const u of unsubs) u();
			expect(timers.size).toBe(0);
		} finally {
			for (const u of unsubs) u();
			resetDownloadsForTests();
			globalThis.setTimeout = oldSet;
			globalThis.clearTimeout = oldClear;
		}
	});
});

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { cancelHandoffPosts } from "../cancel-handoff";
import type { Post } from "../types";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc02-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { title: "Cancel Test", description: "Authoritative cancel", hashtags: "#test" };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

interface Deferred {
	resolve: () => void;
	promise: Promise<void>;
}
const defer = (): Deferred => {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { resolve, promise };
};

let server: http.Server;
let baseUrl: string;
let nowMs = Date.UTC(2026, 10, 1, 12, 0, 0);

let getHandler: ((id: string, req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void) | null = null;
let deleteHandler: ((id: string, req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void) | null = null;
let coverUploadGate: Deferred | null = null;
let coverUploadStarted: Deferred | null = null;
let createCount = 0;

let runner: typeof import("../server/late-posts");
let posts: typeof import("../server/posts");
let store: typeof import("../server/store");
let smmServer: typeof import("../server/smm");

function stageVideo(bytes = 2048) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.mp4`), crypto.randomBytes(bytes));
	return id;
}

async function waitForState(id: string, predicate: (state: string) => boolean, timeout = 5000) {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		const row = store.readPosts().find((p) => p.id === id);
		if (row && predicate(row.state)) return row;
		await sleep(15);
	}
	return store.readPosts().find((p) => p.id === id);
}

beforeAll(async () => {
	server = http.createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const c of req) chunks.push(Buffer.from(c));
		const raw = Buffer.concat(chunks);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const [, host, ...rest] = url.pathname.split("/");
		const route = `/${rest.join("/")}`;

		if (host === "bucket.local" && req.method === "PUT") {
			if (route.includes("cover.jpg") && coverUploadGate) {
				coverUploadStarted?.resolve();
				await coverUploadGate.promise;
			}
			res.writeHead(200);
			return res.end();
		}
		if (host === "zernio.com" && route === "/api/v1/media/presign" && req.method === "POST") {
			const ask = JSON.parse(raw.toString("utf8")) as { filename?: string };
			const key = `temp/${crypto.randomUUID()}_${ask.filename ?? "file"}`;
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ uploadUrl: `https://bucket.local/${key}`, publicUrl: `https://media.zernio.com/${key}` }));
		}
		if (host === "zernio.com" && route === "/api/v1/posts" && req.method === "POST") {
			createCount++;
			const body = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
			const remoteId = `remote-${createCount}`;
			res.writeHead(201, { "Content-Type": "application/json" });
			return res.end(
				JSON.stringify({
					post: {
						_id: remoteId,
						status: body.publishNow ? "published" : "scheduled",
						...(body.scheduledFor ? { scheduledFor: body.scheduledFor } : {}),
						platforms: (body.platforms as Array<{ platform: string }>).map((p) => ({
							platform: p.platform,
							status: body.publishNow ? "published" : "pending",
						})),
					},
				}),
			);
		}
		const m = /^\/api\/v1\/posts\/([^/]+)$/.exec(route);
		if (host === "zernio.com" && m) {
			if (req.method === "GET" && getHandler) {
				await getHandler(m[1], req, res);
				return;
			}
			if (req.method === "DELETE" && deleteHandler) {
				await deleteHandler(m[1], req, res);
				return;
			}
		}
		res.writeHead(404, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: "Not found" }));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const addr = server.address() as { port: number };
	baseUrl = `http://127.0.0.1:${addr.port}`;

	Object.assign(process.env, {
		STUDIO_TEST: "1",
		STUDIO_FAKE_NET: baseUrl,
		STUDIO_TEST_LATE_KEY: "sk_test_svc02_key_1234567890",
		LIPSYNC_HOME: home,
		STUDIO_FAKE_TIMEOUT: "10",
	});
	store = await import("../server/store");
	runner = await import("../server/late-posts");
	posts = await import("../server/posts");
	smmServer = await import("../server/smm");
	store.setStoreClockForTest(() => nowMs);
	runner.setLateClockForTest(() => nowMs);
});

afterEach(() => {
	getHandler = null;
	deleteHandler = null;
	coverUploadGate = null;
	coverUploadStarted = null;
	createCount = 0;
	runner.resetLateRuntimeForTest();
	posts.resetSchedulerForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(async () => {
	runner?.setLateClockForTest(null);
	store?.setStoreClockForTest(null);
	await new Promise<void>((r) => server?.close(() => r()));
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-02: Keep cancellation authoritative under delayed replies", () => {
	test("stale GET arriving AFTER successful DELETE cannot revert cancelled row back to scheduled", async () => {
		const scheduledFor = nowMs + 10_000; // within syncLate's 30s polling window once stored
		const rowId = crypto.randomUUID();
		const remoteId = "remote-stale-get";
		store.writePosts([
			{
				id: rowId,
				platform: "youtube",
				video: stageVideo(),
				project: "Stale GET",
				title: "Stale GET",
				caption: "hello",
				tags: [],
				privacy: "public",
				at: scheduledFor,
				intent: { kind: "schedule", scheduledFor },
				confirmedScheduledFor: scheduledFor,
				madeForKids: false,
				native: false,
				state: "scheduled",
				progress: 1,
				via: "late",
				accountId: "yt-1",
				remoteId,
				revision: 3,
				opId: "op-initial",
				createdAt: nowMs - 10_000,
			},
		]);

		const getStarted = defer();
		const releaseStaleGet = defer();
		getHandler = async (_id, _req, res) => {
			getStarted.resolve();
			await releaseStaleGet.promise;
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					post: {
						_id: remoteId,
						status: "scheduled",
						scheduledFor: new Date(scheduledFor).toISOString(),
						platforms: [{ platform: "youtube", status: "pending" }],
					},
				}),
			);
		};
		deleteHandler = (_id, _req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ message: "deleted" }));
		};

		// 1. Start poll (GET in flight)
		runner.syncLate();
		await getStarted.promise;

		// 2. Resolve DELETE first -> row becomes cancelled
		const cancelRes = await runner.cancelLate(rowId);
		expect(cancelRes.outcome).toBe("cancelled");
		expect(store.readPosts().find((p) => p.id === rowId)?.state).toBe("cancelled");

		// 3. Deliver delayed stale GET returning old "scheduled" state
		releaseStaleGet.resolve();
		await sleep(60);

		// Authoritative invariant: cancelled NEVER reverts to scheduled!
		const after = store.readPosts().find((p) => p.id === rowId);
		expect(after?.state).toBe("cancelled");
		expect(after?.cancelState).toBe("cancelled");
	});

	test("GET before DELETE that shows published, and DELETE rejected after publish keeps URL visible with too_late warning", async () => {
		const scheduledFor = nowMs + 10_000;
		const rowId = crypto.randomUUID();
		const remoteId = "remote-too-late";
		const publishedUrl = "https://youtube.com/shorts/published123";
		store.writePosts([
			{
				id: rowId,
				platform: "youtube",
				video: stageVideo(),
				project: "Too Late",
				title: "Too Late",
				caption: "hello",
				tags: [],
				privacy: "public",
				at: scheduledFor,
				intent: { kind: "schedule", scheduledFor },
				confirmedScheduledFor: scheduledFor,
				madeForKids: false,
				native: false,
				state: "scheduled",
				progress: 1,
				via: "late",
				accountId: "yt-1",
				remoteId,
				revision: 2,
				opId: "op-1",
				createdAt: nowMs - 10_000,
			},
		]);

		// DELETE rejected (already published), fresh reconciliation GET returns published + URL
		deleteHandler = (_id, _req, res) => {
			res.writeHead(400, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "Cannot delete published posts" }));
		};
		getHandler = (_id, _req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					post: {
						_id: remoteId,
						status: "published",
						platforms: [{ platform: "youtube", status: "published", platformPostUrl: publishedUrl }],
					},
				}),
			);
		};

		const result = await runner.cancelLate(rowId);
		expect(result.outcome).toBe("too_late");
		expect(result.url).toBe(publishedUrl);

		const row = store.readPosts().find((p) => p.id === rowId);
		expect(row?.state).toBe("done");
		expect(row?.url).toBe(publishedUrl);
		expect(row?.cancelState).toBe("too_late");
		expect(row?.cancelWarning).toMatch(/already published/i);
	});

	test("lost DELETE response reconciles via fresh GET (404 -> cancelled; unreachable -> confirmation_unknown, then syncLate reconciles)", async () => {
		const scheduledFor = nowMs + 10_000;
		const rowA = crypto.randomUUID();
		const rowB = crypto.randomUUID();
		store.writePosts([
			{
				id: rowA,
				platform: "instagram",
				video: stageVideo(),
				project: "Lost DELETE deleted",
				title: "",
				caption: "A",
				tags: [],
				privacy: "public",
				at: scheduledFor,
				intent: { kind: "schedule", scheduledFor },
				confirmedScheduledFor: scheduledFor,
				native: false,
				state: "scheduled",
				progress: 1,
				via: "late",
				accountId: "ig-a",
				remoteId: "remote-a",
				revision: 1,
				createdAt: nowMs - 10_000,
			},
			{
				id: rowB,
				platform: "instagram",
				video: stageVideo(),
				project: "Lost DELETE unknown",
				title: "",
				caption: "B",
				tags: [],
				privacy: "public",
				at: scheduledFor,
				intent: { kind: "schedule", scheduledFor },
				confirmedScheduledFor: scheduledFor,
				native: false,
				state: "scheduled",
				progress: 1,
				via: "late",
				accountId: "ig-b",
				remoteId: "remote-b",
				revision: 1,
				createdAt: nowMs - 10_000,
			},
		]);

		// Case A: DELETE socket drops (502 / lost), fresh GET returns 404 -> confirmed cancelled
		deleteHandler = (_id, _req, res) => {
			res.writeHead(502, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "Bad Gateway" }));
		};
		getHandler = (id, _req, res) => {
			if (id === "remote-a") {
				res.writeHead(404, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "Not found" }));
				return;
			}
			// Case B: GET also fails with 503 -> confirmation_unknown
			res.writeHead(503, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "Service Unavailable" }));
		};

		const resA = await runner.cancelLate(rowA);
		expect(resA.outcome).toBe("cancelled");
		expect(store.readPosts().find((p) => p.id === rowA)?.state).toBe("cancelled");

		const resB = await runner.cancelLate(rowB);
		expect(resB.outcome).toBe("confirmation_unknown");
		const rowBAfter = store.readPosts().find((p) => p.id === rowB);
		expect(rowBAfter?.state).toBe("cancelling");
		expect(rowBAfter?.cancelState).toBe("confirmation_unknown");
		expect(rowBAfter?.cancelWarning).toBeTruthy();

		// Later, provider recovers and reports remote-b is gone (404) -> syncLate reconciles to cancelled
		nowMs += 10_000;
		getHandler = (_id, _req, res) => {
			res.writeHead(404, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: "Not found" }));
		};
		runner.syncLate();
		await sleep(60);
		expect(store.readPosts().find((p) => p.id === rowB)?.state).toBe("cancelled");
	});

	test("cancel during YouTube cover upload delivers delayed cover response afterward with ZERO create requests", async () => {
		const coverId = await smmServer.saveCover(JPEG.buffer.slice(JPEG.byteOffset, JPEG.byteOffset + JPEG.byteLength));
		coverUploadStarted = defer();
		coverUploadGate = defer();

		const [row] = runner.createLate({
			video: stageVideo(),
			project: "Cancel during cover",
			targets: [
				{
					platform: "youtube",
					accountId: "yt-1",
					madeForKids: false,
					extra: { artwork: { kind: "custom", coverImage: coverId }, coverImage: coverId },
				},
			],
			text,
			intent: { kind: "now" },
		});

		await coverUploadStarted.promise;
		const res = await runner.cancelLate(row.id);
		expect(res.outcome).toBe("cancelled");

		// Release delayed cover response afterward
		coverUploadGate.resolve();
		await sleep(80);

		expect(createCount).toBe(0);
		expect(store.readPosts().find((p) => p.id === row.id)?.state).toBe("cancelled");
	});

	test("partial two-account cancellation reports exact per-account outcomes and never claims nothing was posted", async () => {
		const twoPosts: Post[] = [
			{
				id: "p-1",
				platform: "youtube",
				project: "P",
				title: "T",
				caption: "C",
				tags: [],
				privacy: "public",
				at: null,
				native: false,
				state: "scheduled",
				progress: 0,
				accountId: "yt-1",
				accountName: "Channel A",
				createdAt: nowMs,
			},
			{
				id: "p-2",
				platform: "instagram",
				project: "P",
				title: "",
				caption: "C",
				tags: [],
				privacy: "public",
				at: null,
				native: false,
				state: "scheduled",
				progress: 0,
				accountId: "ig-1",
				accountName: "Insta B",
				createdAt: nowMs,
			},
		];

		// Account 1 cancels cleanly; Account 2 was already published (too_late)
		const report = await cancelHandoffPosts(twoPosts, async (p) => {
			if (p.id === "p-1") {
				return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
			}
			return {
				postId: p.id,
				accountId: p.accountId,
				accountName: p.accountName,
				platform: p.platform,
				outcome: "too_late",
				url: "https://www.instagram.com/reel/abc/",
				error: "Already published",
			};
		});

		expect(report.allCancelled).toBe(false);
		expect(report.outcomes.filter((o) => o.outcome === "cancelled").length).toBe(1);
		expect(report.outcomes.filter((o) => o.outcome === "too_late").length).toBe(1);
		expect(report.summary).toMatch(/1 cancelled/);
		expect(report.summary).toMatch(/1 already publishing\/published/);
		expect(report.summary).not.toMatch(/nothing was posted/i);

		// Also verify thrown errors from cancelOne are NOT discarded
		const errReport = await cancelHandoffPosts(twoPosts, async (p) => {
			if (p.id === "p-1") {
				return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
			}
			throw new Error("Network timeout during cancel");
		});
		expect(errReport.allCancelled).toBe(false);
		expect(errReport.outcomes.filter((o) => o.outcome === "cancelled").length).toBe(1);
		expect(errReport.outcomes.filter((o) => o.outcome === "confirmation_unknown").length).toBe(1);
		expect(errReport.summary).toMatch(/1 unconfirmed/);
	});
});

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc05-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { title: "Retry Safety", description: "Idempotent retries", hashtags: "#test" };

type CreateBehavior =
	| "ok"
	| "201-broken-json"
	| "drop-after-commit"
	| "409-idempotency"
	| "502-after-commit"
	| "400-reject";

let server: http.Server;
let baseUrl: string;
const behaviorQueue: CreateBehavior[] = [];
const committedByKey = new Map<string, { _id: string; body: string }>();
const receivedKeys: string[] = [];
let backendPublications = 0;

let runner: typeof import("../server/late-posts");
let posts: typeof import("../server/posts");
let store: typeof import("../server/store");

function stageVideo(bytes = 2048) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.mp4`), crypto.randomBytes(bytes));
	return id;
}

async function waitForSettled(id: string, timeout = 5000) {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		const row = store.readPosts().find((p) => p.id === id);
		if (row && row.state !== "uploading") return row;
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
			res.writeHead(200);
			return res.end();
		}
		if (host === "zernio.com" && route === "/api/v1/media/presign" && req.method === "POST") {
			const key = `temp/${crypto.randomUUID()}.mp4`;
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ uploadUrl: `https://bucket.local/${key}`, publicUrl: `https://media.zernio.com/${key}` }));
		}
		if (host === "zernio.com" && route === "/api/v1/posts" && req.method === "POST") {
			const key = String(req.headers["idempotency-key"] ?? "");
			receivedKeys.push(key);
			const bodyStr = raw.toString("utf8");
			const body = JSON.parse(bodyStr) as Record<string, unknown>;
			const mode = behaviorQueue.shift() ?? "ok";

			if (mode === "409-idempotency") {
				res.writeHead(409, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ error: "Still processing", code: "idempotency_conflict" }));
			}
			if (mode === "400-reject") {
				res.writeHead(400, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ error: "Invalid caption", code: "INVALID_FIELD_VALUE" }));
			}

			// Commit idempotently on backend (same key => same publication, never duplicated).
			let committed = committedByKey.get(key);
			if (!committed) {
				backendPublications++;
				committed = { _id: `pub-${backendPublications}`, body: bodyStr };
				committedByKey.set(key, committed);
			} else if (committed.body !== bodyStr) {
				res.writeHead(422, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ error: "Idempotency-Key reused with different body", code: "idempotency_key_reused" }));
			}

			if (mode === "201-broken-json") {
				res.writeHead(201, { "Content-Type": "application/json" });
				return res.end('{"post":{"_id":"broken-truncated');
			}
			if (mode === "drop-after-commit") {
				req.socket.destroy();
				return;
			}
			if (mode === "502-after-commit") {
				res.writeHead(502, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ error: "Bad Gateway after upstream commit" }));
			}

			const platforms = (body.platforms as Array<{ platform: string }>).map((p) => ({
				platform: p.platform,
				status: "published",
				platformPostUrl: `https://www.instagram.com/reel/${committed._id}/`,
			}));
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ post: { _id: committed._id, status: "published", platforms } }));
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
		STUDIO_TEST_LATE_KEY: "sk_test_svc05_key_1234567890",
		LIPSYNC_HOME: home,
		STUDIO_FAKE_TIMEOUT: "10",
	});
	store = await import("../server/store");
	runner = await import("../server/late-posts");
	posts = await import("../server/posts");
	runner.setLateRetryBackoffForTest({ busy: 5, lost: 5 });
});

afterEach(() => {
	behaviorQueue.length = 0;
	committedByKey.clear();
	receivedKeys.length = 0;
	backendPublications = 0;
	runner.resetLateRuntimeForTest();
	posts.resetSchedulerForTest();
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(async () => {
	runner?.setLateRetryBackoffForTest(null);
	await new Promise<void>((r) => server?.close(() => r()));
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-05: Make retries safe when publication status is unknown", () => {
	test("HTTP 201 with broken JSON freezes key/body; Retry sends identical Idempotency-Key and yields exactly 1 publication", async () => {
		behaviorQueue.push("201-broken-json", "ok");
		const [row] = runner.createLate({
			video: stageVideo(),
			project: "Broken 201",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
		});
		const afterFail = await waitForSettled(row.id);
		expect(afterFail?.state).toBe("failed");
		expect(afterFail?.ambiguousCommit).toBe(true);
		expect(backendPublications).toBe(1);

		await runner.retryLate(row.id);
		const afterRetry = await waitForSettled(row.id);
		expect(afterRetry?.state).toBe("done");
		expect(afterRetry?.remoteId).toBe("pub-1");
		expect(receivedKeys.length).toBe(2);
		expect(receivedKeys[0]).toBe(receivedKeys[1]);
		expect(backendPublications).toBe(1);
	});

	test("HTTP 502 after commit, 4x 409 idempotency_conflict, and 3 dropped acknowledgements across restart all preserve the exact key and produce 1 publication", async () => {
		// 1) HTTP 502 after commit
		behaviorQueue.push("502-after-commit", "ok");
		const [row502] = runner.createLate({
			video: stageVideo(),
			project: "502 Commit",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
		});
		const failed502 = await waitForSettled(row502.id);
		expect(failed502?.state).toBe("failed");
		expect(failed502?.ambiguousCommit).toBe(true);
		await runner.retryLate(row502.id);
		const done502 = await waitForSettled(row502.id);
		expect(done502?.state).toBe("done");
		expect(receivedKeys[0]).toBe(receivedKeys[1]);
		expect(backendPublications).toBe(1);

		// 2) Four 409 idempotency_conflict responses -> still does NOT advance lateAttempt
		receivedKeys.length = 0;
		behaviorQueue.push("409-idempotency", "409-idempotency", "409-idempotency", "409-idempotency", "ok");
		const [row409] = runner.createLate({
			video: stageVideo(),
			project: "409 Busy",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
		});
		const failed409 = await waitForSettled(row409.id);
		expect(failed409?.state).toBe("failed");
		expect(failed409?.ambiguousCommit).toBe(true);
		await runner.retryLate(row409.id);
		const done409 = await waitForSettled(row409.id);
		expect(done409?.state).toBe("done");
		expect(new Set(receivedKeys).size).toBe(1); // every retry used the exact same key!

		// 3) Backend commits once and loses acknowledgements across all auto-attempts (including a restart before manual Retry) => exact 1 publication
		receivedKeys.length = 0;
		backendPublications = 0;
		committedByKey.clear();
		behaviorQueue.length = 0;
		for (let i = 0; i < 8; i++) behaviorQueue.push("drop-after-commit");
		const [rowDrop] = runner.createLate({
			video: stageVideo(),
			project: "Dropped Acks",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
		});
		const failedDrop = await waitForSettled(rowDrop.id);
		expect(failedDrop?.state).toBe("failed");
		expect(failedDrop?.ambiguousCommit).toBe(true);
		expect(backendPublications).toBe(1);

		// Simulate restart of queue runtime, then provider recovers and manual Retry reconciles with the exact same key
		behaviorQueue.length = 0;
		behaviorQueue.push("ok");
		runner.resetLateRuntimeForTest();
		posts.resetSchedulerForTest();
		posts.startScheduler();
		await runner.retryLate(rowDrop.id);
		const doneDrop = await waitForSettled(rowDrop.id);
		expect(doneDrop?.state).toBe("done");
		expect(new Set(receivedKeys).size).toBe(1);
		expect(backendPublications).toBe(1);
	});

	test("clientIntentId deduplicates identical handoffs, rejects changed payloads, and definitive 4xx rejection records audit link before advancing attempt", async () => {
		const vid = stageVideo();
		const clientIntentId = "client-intent-dedup-1";
		behaviorQueue.push("201-broken-json");
		const first = runner.createLate({
			video: vid,
			project: "Dedup",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
			clientIntentId,
		});
		await waitForSettled(first[0].id);

		// Identical handoff with same clientIntentId + account + payload => deduplicated (same row ID, no new row!)
		const dup = runner.createLate({
			video: vid,
			project: "Dedup",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "now" },
			clientIntentId,
		});
		expect(dup[0].id).toBe(first[0].id);
		expect(store.readPosts().length).toBe(1);

		// Changed payload under the same clientIntentId => rejected requiring new confirmation!
		expect(() =>
			runner.createLate({
				video: vid,
				project: "Dedup",
				targets: [{ platform: "instagram", accountId: "ig-1" }],
				text: { ...text, description: "Changed description!" },
				intent: { kind: "now" },
				clientIntentId,
			}),
		).toThrow(/changed since the previous attempt/i);

		// Definitive 400 rejection => records audit link to rejected attempt and advances lateAttempt
		receivedKeys.length = 0;
		behaviorQueue.push("400-reject", "ok");
		const [rejectedRow] = runner.createLate({
			video: stageVideo(),
			project: "Definitive Reject",
			targets: [{ platform: "instagram", accountId: "ig-2" }],
			text,
			intent: { kind: "now" },
		});
		const afterReject = await waitForSettled(rejectedRow.id);
		expect(afterReject?.state).toBe("failed");
		expect(afterReject?.ambiguousCommit).toBe(false);
		expect(afterReject?.rejectedAttempts?.length).toBe(1);
		expect(afterReject?.rejectedAttempts?.[0]).toMatchObject({
			attempt: 0,
			key: `gaziyav-${rejectedRow.id}-0`,
			status: 400,
		});

		await runner.retryLate(rejectedRow.id);
		const afterNewAttempt = await waitForSettled(rejectedRow.id);
		expect(afterNewAttempt?.state).toBe("done");
		expect(receivedKeys).toEqual([`gaziyav-${rejectedRow.id}-0`, `gaziyav-${rejectedRow.id}-1`]);
	});
});

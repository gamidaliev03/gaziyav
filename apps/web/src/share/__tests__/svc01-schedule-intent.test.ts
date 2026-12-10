import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { evaluateScheduleLeadTime, lateBody, lateOutcome } from "../late";
import { postJob } from "../post-job";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc01-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { title: "Schedule Guard", description: "Never publish early", hashtags: "#test" };

interface RecordedCreate {
	body: Record<string, unknown>;
	idem: string;
}

let server: http.Server;
let baseUrl: string;
let nowMs = Date.UTC(2026, 10, 1, 9, 0, 0); // 2026-11-01T09:00:00.000Z (DST fall-back day)
let uploadAdvanceMs = 0;
let createResponseOverride: ((body: Record<string, unknown>) => [number, Record<string, unknown>]) | null = null;
const recordedCreates: RecordedCreate[] = [];
let uploadCount = 0;

let runner: typeof import("../server/late-posts");
let posts: typeof import("../server/posts");
let store: typeof import("../server/store");

function stageVideo(bytes = 4096) {
	const id = crypto.randomUUID();
	const dir = path.join(store.shareDir(), "videos");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, `${id}.mp4`), crypto.randomBytes(bytes));
	return id;
}

async function waitForNotUploading(id: string, timeout = 5000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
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
		const rawBody = Buffer.concat(chunks);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const [, host, ...rest] = url.pathname.split("/");
		const route = `/${rest.join("/")}`;

		if (host === "bucket.local" && req.method === "PUT") {
			uploadCount++;
			// Advance the virtual clock during upload to test post-upload lead-time cutoffs.
			nowMs += uploadAdvanceMs;
			res.writeHead(200);
			return res.end();
		}
		if (host === "zernio.com" && route === "/api/v1/media/presign" && req.method === "POST") {
			const key = `temp/${crypto.randomUUID()}.mp4`;
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ uploadUrl: `https://bucket.local/${key}`, publicUrl: `https://media.zernio.com/${key}` }));
		}
		if (host === "zernio.com" && route === "/api/v1/posts" && req.method === "POST") {
			const body = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
			const idem = String(req.headers["idempotency-key"] ?? "");
			recordedCreates.push({ body, idem });
			if (createResponseOverride) {
				const [status, payload] = createResponseOverride(body);
				res.writeHead(status, { "Content-Type": "application/json" });
				return res.end(JSON.stringify(payload));
			}
			const remoteId = `remote-${crypto.randomBytes(4).toString("hex")}`;
			const platforms = (body.platforms as Array<{ platform: string }>).map((p) => ({
				platform: p.platform,
				status: body.publishNow ? "published" : "pending",
				...(body.publishNow ? { platformPostUrl: `https://youtube.com/shorts/${remoteId}` } : {}),
			}));
			res.writeHead(201, { "Content-Type": "application/json" });
			return res.end(
				JSON.stringify({
					post: {
						_id: remoteId,
						status: body.publishNow ? "published" : "scheduled",
						...(body.scheduledFor ? { scheduledFor: body.scheduledFor } : {}),
						platforms,
					},
				}),
			);
		}
		res.writeHead(404, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: `unhandled ${req.method} ${host}${route}` }));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const addr = server.address() as { port: number };
	baseUrl = `http://127.0.0.1:${addr.port}`;

	Object.assign(process.env, {
		STUDIO_TEST: "1",
		STUDIO_FAKE_NET: baseUrl,
		STUDIO_TEST_LATE_KEY: "sk_test_svc01_key_1234567890",
		LIPSYNC_HOME: home,
		STUDIO_FAKE_TIMEOUT: "10",
	});
	store = await import("../server/store");
	runner = await import("../server/late-posts");
	posts = await import("../server/posts");
	store.setStoreClockForTest(() => nowMs);
	runner.setLateClockForTest(() => nowMs);
});

afterEach(() => {
	recordedCreates.length = 0;
	uploadCount = 0;
	uploadAdvanceMs = 0;
	createResponseOverride = null;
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

describe("SVC-01: Never turn a scheduled upload into an immediate publication", () => {
	test("lateBody requires explicit PublishIntent union; only explicit 'now' sets publishNow", () => {
		const target = {
			platform: "instagram" as const,
			accountId: "acc-ig",
			title: "",
			caption: "hello",
			tags: [],
			privacy: "public" as const,
		};
		const nowBody = lateBody(target, "https://media.zernio.com/v.mp4", { kind: "now" });
		expect(nowBody.publishNow).toBe(true);
		expect(nowBody.scheduledFor).toBeUndefined();

		const scheduledFor = Date.UTC(2026, 10, 1, 9, 2, 0);
		const schedBody = lateBody(target, "https://media.zernio.com/v.mp4", { kind: "schedule", scheduledFor });
		expect(schedBody.publishNow).toBeUndefined();
		expect(schedBody.scheduledFor).toBe("2026-11-01T09:02:00.000Z");
		expect(schedBody.timezone).toBe("UTC");

		// Passing null/undefined/invalid intent must throw rather than silently setting publishNow=true.
		expect(() => lateBody(target, "https://media.zernio.com/v.mp4", null as never)).toThrow(/intent/i);
		expect(() => lateBody(target, "https://media.zernio.com/v.mp4", { kind: "schedule", scheduledFor: Number.NaN })).toThrow(/UTC timestamp/i);
	});

	test("lead-time cutoff matrix: 61s succeeds with exact UTC time; 60s, 59s, 55s, and -1s pause with zero create requests", async () => {
		const scheduledFor = Date.UTC(2026, 10, 1, 9, 2, 0); // 09:02:00 UTC

		// Pure cutoff check
		expect(evaluateScheduleLeadTime({ kind: "schedule", scheduledFor }, scheduledFor - 61_000)).toMatchObject({ ok: true, kind: "schedule", scheduledFor });
		expect(evaluateScheduleLeadTime({ kind: "schedule", scheduledFor }, scheduledFor - 60_000)).toMatchObject({ ok: false, reason: "lead_time_too_short" });
		expect(evaluateScheduleLeadTime({ kind: "schedule", scheduledFor }, scheduledFor - 59_000)).toMatchObject({ ok: false, reason: "lead_time_too_short" });
		expect(evaluateScheduleLeadTime({ kind: "schedule", scheduledFor }, scheduledFor + 1_000)).toMatchObject({ ok: false, reason: "lead_time_too_short" });

		// 1) Remaining lead time = 61 s (upload advances 59 s from 09:00:00 -> 09:00:59) => exact UTC schedule created
		nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);
		uploadAdvanceMs = 59_000;
		const [okRow] = runner.createLate({
			video: stageVideo(),
			project: "Cutoff 61s",
			targets: [{ platform: "youtube", accountId: "yt-1", madeForKids: false }],
			text,
			intent: { kind: "schedule", scheduledFor },
		});
		const settledOk = await waitForNotUploading(okRow.id);
		expect(settledOk?.state).toBe("scheduled");
		expect(settledOk?.remoteId).toBeTruthy();
		expect(settledOk?.confirmedScheduledFor).toBe(scheduledFor);
		expect(recordedCreates.length).toBe(1);
		expect(recordedCreates[0].body.scheduledFor).toBe("2026-11-01T09:02:00.000Z");
		expect(recordedCreates[0].body.publishNow).toBeUndefined();

		// 2) Remaining lead times of 60 s, 59 s, 55 s (audit repro), and -1 s => paused, ZERO create requests
		for (const [label, advanceMs] of [
			["60s", 60_000],
			["59s", 61_000],
			["55s", 65_000],
			["-1s", 121_000],
		] as const) {
			recordedCreates.length = 0;
			nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);
			uploadAdvanceMs = advanceMs;
			const [row] = runner.createLate({
				video: stageVideo(),
				project: `Cutoff ${label}`,
				targets: [{ platform: "youtube", accountId: "yt-1", madeForKids: false }],
				text,
				intent: { kind: "schedule", scheduledFor },
			});
			const paused = await waitForNotUploading(row.id);
			expect(paused?.state).toBe("paused");
			expect(paused?.pauseReason).toBe("schedule_lead_time");
			expect(recordedCreates.length).toBe(0);
		}
	});

	test("paused schedule retains upload and supports Reschedule or explicit Publish now without re-uploading", async () => {
		const scheduledFor = Date.UTC(2026, 10, 1, 9, 2, 0);
		nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);
		uploadAdvanceMs = 65_000; // leaves 55 s -> pauses

		const [rowA] = runner.createLate({
			video: stageVideo(),
			project: "Reschedule test",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "schedule", scheduledFor },
		});
		const pausedA = await waitForNotUploading(rowA.id);
		expect(pausedA?.state).toBe("paused");
		expect(uploadCount).toBe(1);
		expect(recordedCreates.length).toBe(0);

		// Reschedule 10 minutes later -> reuses retained upload (uploadCount stays 1!)
		uploadAdvanceMs = 0;
		const newTime = nowMs + 10 * 60_000;
		await runner.rescheduleLate(rowA.id, newTime);
		const rescheduled = await waitForNotUploading(rowA.id);
		expect(rescheduled?.state).toBe("scheduled");
		expect(rescheduled?.confirmedScheduledFor).toBe(newTime);
		expect(uploadCount).toBe(1);
		expect(recordedCreates.length).toBe(1);
		expect(recordedCreates[0].body.scheduledFor).toBe(new Date(newTime).toISOString());
		expect(recordedCreates[0].body.publishNow).toBeUndefined();

		// Explicit Publish now on a second paused row requires confirm: true and reuses upload.
		recordedCreates.length = 0;
		uploadCount = 0;
		nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);
		uploadAdvanceMs = 65_000;
		const [rowB] = runner.createLate({
			video: stageVideo(),
			project: "Explicit publish now",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "schedule", scheduledFor },
		});
		await waitForNotUploading(rowB.id);
		expect(uploadCount).toBe(1);
		await expect(runner.publishNowLate(rowB.id, false)).rejects.toThrow(/Explicit confirmation/i);
		expect(recordedCreates.length).toBe(0);

		uploadAdvanceMs = 0;
		await runner.publishNowLate(rowB.id, true);
		const published = await waitForNotUploading(rowB.id);
		expect(published?.state).toBe("done");
		expect(uploadCount).toBe(1);
		expect(recordedCreates.length).toBe(1);
		expect(recordedCreates[0].body.publishNow).toBe(true);
	});

	test("Scheduled state requires remote schedule ID AND matching UTC instant (rejects mismatched/missing provider confirmation)", async () => {
		const scheduledFor = Date.UTC(2026, 10, 1, 10, 0, 0);
		nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);

		// Provider returns mismatched UTC instant (shifted by 1 hour — e.g. DST bug on provider)
		const badOutcome = lateOutcome(
			{ _id: "r1", status: "scheduled", scheduledFor: new Date(scheduledFor + 3600_000).toISOString(), platforms: [{ platform: "instagram", status: "pending" }] },
			"instagram",
			{ kind: "schedule", scheduledFor },
		);
		expect(badOutcome.state).toBe("failed");

		// Provider returns missing _id
		const noIdOutcome = lateOutcome(
			{ status: "scheduled", scheduledFor: new Date(scheduledFor).toISOString(), platforms: [{ platform: "instagram", status: "pending" }] },
			"instagram",
			{ kind: "schedule", scheduledFor },
		);
		expect(noIdOutcome.state).toBe("failed");

		// postJob never shows "scheduled" for a Late row without remoteId
		expect(
			postJob(
				{
					id: "p1",
					platform: "youtube",
					project: "P",
					title: "T",
					caption: "C",
					tags: [],
					privacy: "public",
					at: scheduledFor,
					intent: { kind: "schedule", scheduledFor },
					native: false,
					state: "scheduled",
					progress: 1,
					via: "late",
					createdAt: nowMs,
				},
				true,
			),
		).toBeNull();
	});

	test("DST fall-back overlap preserves exact distinct UTC instants and retry after restart never converts to publishNow", async () => {
		// Two distinct UTC instants during US Eastern DST fall-back overlap (2026-11-01 01:30 EDT = 05:30Z, 01:30 EST = 06:30Z)
		const firstOverlapUtc = Date.UTC(2026, 10, 1, 5, 30, 0);
		const secondOverlapUtc = Date.UTC(2026, 10, 1, 6, 30, 0);
		nowMs = Date.UTC(2026, 10, 1, 5, 0, 0);

		const [row1] = runner.createLate({
			video: stageVideo(),
			project: "DST 1",
			targets: [{ platform: "instagram", accountId: "ig-1" }],
			text,
			intent: { kind: "schedule", scheduledFor: firstOverlapUtc },
		});
		const [row2] = runner.createLate({
			video: stageVideo(),
			project: "DST 2",
			targets: [{ platform: "instagram", accountId: "ig-2" }],
			text,
			intent: { kind: "schedule", scheduledFor: secondOverlapUtc },
		});
		const [s1, s2] = [await waitForNotUploading(row1.id), await waitForNotUploading(row2.id)];
		expect(s1?.confirmedScheduledFor).toBe(firstOverlapUtc);
		expect(s2?.confirmedScheduledFor).toBe(secondOverlapUtc);
		expect(recordedCreates.map((c) => c.body.scheduledFor).sort()).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);

		// Simulate crash mid-upload before createPost, restart after deadline passed -> retry must pause, NEVER publishNow!
		recordedCreates.length = 0;
		const scheduledFor = Date.UTC(2026, 10, 1, 9, 2, 0);
		nowMs = Date.UTC(2026, 10, 1, 9, 0, 0);
		const vid = stageVideo();
		const crashedRow = {
			id: crypto.randomUUID(),
			platform: "instagram" as const,
			video: vid,
			project: "Crash Retry",
			title: "",
			caption: "hello",
			tags: [],
			privacy: "public" as const,
			at: scheduledFor,
			intent: { kind: "schedule" as const, scheduledFor },
			native: false,
			state: "uploading" as const,
			progress: 0.5,
			via: "late" as const,
			accountId: "ig-1",
			revision: 1,
			createdAt: nowMs,
		};
		store.writePosts([crashedRow]);
		// Simulate restart 125 s later (5 s past scheduledFor)
		nowMs = scheduledFor + 5_000;
		runner.resetLateRuntimeForTest();
		posts.resetSchedulerForTest();
		posts.startScheduler();
		expect(store.readPosts().find((p) => p.id === crashedRow.id)?.state).toBe("failed");

		await runner.retryLate(crashedRow.id);
		const afterRetry = await waitForNotUploading(crashedRow.id);
		expect(afterRetry?.state).toBe("paused");
		expect(afterRetry?.pauseReason).toBe("schedule_lead_time");
		expect(recordedCreates.length).toBe(0);
	});
});

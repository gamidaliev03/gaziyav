import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc04-"));
let store: typeof import("../server/store");
let nowMs = Date.UTC(2026, 10, 1, 12, 0, 0);

function streamOf(buf: Buffer) {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new Uint8Array(buf));
			controller.close();
		},
	});
}

function sha256(buf: Buffer) {
	return crypto.createHash("sha256").update(buf).digest("hex");
}

beforeAll(async () => {
	process.env.LIPSYNC_HOME = home;
	store = await import("../server/store");
	store.setStoreClockForTest(() => nowMs);
	store.resetStoreBootTimeForTest(nowMs);
});

afterEach(() => {
	nowMs = Date.UTC(2026, 10, 1, 12, 0, 0);
	store.setStoreClockForTest(() => nowMs);
	store.resetStoreBootTimeForTest(nowMs);
	fs.rmSync(store.shareDir(), { recursive: true, force: true });
});

afterAll(() => {
	store?.setStoreClockForTest(null);
	fs.rmSync(home, { recursive: true, force: true });
});

describe("SVC-04: Protect staged video files between export and handoff", () => {
	test("active .part files, staged unbound MP4s, and unrelated files all survive pruneVideos", async () => {
		const bytesA = crypto.randomBytes(16_384);
		const expectedChecksum = sha256(bytesA);
		const videosDir = path.join(store.shareDir(), "videos");
		fs.mkdirSync(videosDir, { recursive: true });

		// Unrelated user/service files inside videos dir must NEVER be touched.
		const unrelatedTxt = path.join(videosDir, "user-notes.txt");
		const unrelatedMp4 = path.join(videosDir, "my-custom-clip.mp4");
		fs.writeFileSync(unrelatedTxt, "keep me");
		fs.writeFileSync(unrelatedMp4, "not a uuid");

		// Simulate slow in-progress stream (.part file) alongside a finalized staged video A
		const savedA = await store.saveVideo(streamOf(bytesA), false, { intentId: "intent-A" });
		expect(savedA.checksum).toBe(expectedChecksum);
		const leaseA = store.getVideoLease(savedA.id);
		expect(leaseA?.state).toBe("staged");

		let finishSlowStream!: () => void;
		let partStarted!: () => void;
		const partReady = new Promise<void>((r) => {
			partStarted = r;
		});
		const slowStream = new ReadableStream<Uint8Array>({
			async start(controller) {
				controller.enqueue(new Uint8Array(Buffer.from("partial-bytes")));
				partStarted();
				await new Promise<void>((r) => {
					finishSlowStream = r;
				});
				controller.enqueue(new Uint8Array(Buffer.from("-finished")));
				controller.close();
			},
		});
		const slowSavePromise = store.saveVideo(slowStream, false, { intentId: "intent-B" });
		await partReady;
		// Wait briefly for .part file to be opened on disk
		await new Promise((r) => setTimeout(r, 30));

		const partFilesBefore = fs.readdirSync(videosDir).filter((f) => f.endsWith(".part"));
		expect(partFilesBefore.length).toBe(1);

		// Another completed job triggers pruneVideos!
		store.pruneVideos([]);

		// Both staged video A, in-progress .part file B, and unrelated files MUST survive!
		expect(fs.existsSync(savedA.path)).toBe(true);
		expect(sha256(fs.readFileSync(savedA.path))).toBe(expectedChecksum);
		expect(fs.existsSync(path.join(videosDir, partFilesBefore[0]))).toBe(true);
		expect(fs.existsSync(unrelatedTxt)).toBe(true);
		expect(fs.existsSync(unrelatedMp4)).toBe(true);

		finishSlowStream();
		const savedB = await slowSavePromise;
		expect(fs.existsSync(savedB.path)).toBe(true);
	});

	test("lease renewal during long render, atomic commit into multi-row references, and collection only after ALL rows are terminal", async () => {
		const bytesA = crypto.randomBytes(8192);
		const checksumA = sha256(bytesA);
		const savedA = await store.saveVideo(streamOf(bytesA), false, { intentId: "intent-multi", ttlMs: 60_000 });

		// Advance 45s while platform B renders, then renew lease A -> survives beyond initial 60s TTL
		nowMs += 45_000;
		const renewed = store.renewVideoLease(savedA.id, 60_000);
		expect(renewed.expiresAt).toBe(nowMs + 60_000);

		nowMs += 30_000; // past original 60s TTL, still within renewed TTL
		store.pruneVideos([]);
		expect(fs.existsSync(savedA.path)).toBe(true);

		// Commit into two dependent rows (YouTube + Instagram)
		store.assertVideoLeasesValid([savedA.id]);
		const row1 = {
			id: "r1",
			platform: "youtube" as const,
			video: savedA.id,
			project: "Multi",
			title: "T",
			caption: "C",
			tags: [],
			privacy: "public" as const,
			at: null,
			native: false,
			state: "uploading" as const,
			progress: 0.5,
			createdAt: nowMs,
		};
		const row2 = { ...row1, id: "r2", platform: "instagram" as const };
		store.writePosts([row1, row2]);
		store.commitVideoLeases([savedA.id]);
		expect(store.getVideoLease(savedA.id)?.state).toBe("committed");

		// Row 1 finishes -> checksum MUST survive because row 2 is still active!
		const partial = [{ ...row1, state: "done" as const }, row2];
		store.writePosts(partial);
		store.pruneVideos(partial);
		expect(fs.existsSync(savedA.path)).toBe(true);
		expect(sha256(fs.readFileSync(savedA.path))).toBe(checksumA);

		// Row 2 finishes -> now all dependent rows are terminal, so pruneVideos collects the service-owned file
		const allDone = [
			{ ...row1, state: "done" as const },
			{ ...row2, state: "done" as const },
		];
		store.writePosts(allDone);
		store.pruneVideos(allDone);
		expect(fs.existsSync(savedA.path)).toBe(false);
	});

	test("cancellation releases lease for collection; restart grace protects expired lease until grace elapses; expired lease is rejected", async () => {
		const savedCancel = await store.saveVideo(streamOf(crypto.randomBytes(2048)), false, { ttlMs: 60_000 });
		store.releaseVideoLease(savedCancel.id);
		store.pruneVideos([]);
		expect(fs.existsSync(savedCancel.path)).toBe(false);

		// Abandoned staged file across restart
		const savedRestart = await store.saveVideo(streamOf(crypto.randomBytes(2048)), false, { ttlMs: 60_000 });
		// Advance past TTL and simulate restart right now -> inside RESTART_GRACE_MS
		nowMs += 120_000;
		store.resetStoreBootTimeForTest(nowMs);
		store.pruneVideos([]);
		expect(fs.existsSync(savedRestart.path)).toBe(true);

		// Attempting to hand off an expired lease must reject with LeaseExpiredError
		expect(() => store.assertVideoLeasesValid([savedRestart.id])).toThrow(store.LeaseExpiredError);

		// Once restart grace period elapses, abandoned service-owned artifact is collected
		nowMs += store.RESTART_GRACE_MS + 1_000;
		store.pruneVideos([]);
		expect(fs.existsSync(savedRestart.path)).toBe(false);
	});
});

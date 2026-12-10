import { beforeEach, describe, expect, test } from "bun:test";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { WrittenExportResult } from "../check-written";
import { createExportRunRef, runExportRoomGuard, verifySavedExport } from "../lifecycle";

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	useJobsStore.setState({ jobs: [] });
});

describe("FX-15: keep late verification and manifest writes scoped to their original export", () => {
	test("delayed failure and manifest write from job A never overwrite active job B on shared slot", async () => {
		const lineA = createExportRunRef("export");
		jobCenter.start({
			id: "export",
			runId: lineA.runId,
			artifactId: lineA.artifactId,
			kind: "export",
			title: "Export",
			stage: "Rendering frames",
			progress: 0.9,
		});

		const verifyA = deferred<WrittenExportResult>();
		let journalACloses = 0;
		const revealed: string[] = [];
		const verifiedEvents: string[] = [];

		const activeVerifications = new Set([lineA]);
		const pendingA = verifySavedExport({
			projectId: "proj-1",
			filePath: "/tmp/video-a.mp4",
			bytes: 1000,
			line: lineA,
			closeJournal: () => {
				journalACloses++;
			},
			verify: () => verifyA.promise,
			reveal: (p) => revealed.push(p),
			revealLabel: "Show in Finder",
			formatDetail: () => "in /tmp · 1 KB",
			onVerified: ({ path }) => verifiedEvents.push(path),
			trackVerification: (ref, active) => {
				if (active) activeVerifications.add(ref);
				else activeVerifications.delete(ref);
			},
		});

		// Simulate keepFinishedExport relocating A before starting B under shared "export" slot
		const prevA = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		expect(prevA.stage).toBe("Checking the file");
		expect(prevA.verification).toBe("verifying");
		jobCenter.remove("export");
		jobCenter.start({ ...prevA, id: "export-done-1" });
		lineA.jobId = "export-done-1";

		// Start job B under "export" with its own runId and cancel handler
		const lineB = createExportRunRef("export");
		let cancelBCalled = false;
		const cancelB = () => {
			cancelBCalled = true;
		};
		jobCenter.start({
			id: "export",
			runId: lineB.runId,
			artifactId: lineB.artifactId,
			kind: "export",
			title: "Export",
			stage: "Rendering frames",
			progress: 0.42,
			cancel: cancelB,
		});

		// Now release A's delayed verification with an invalid failure!
		verifyA.resolve({ status: "invalid", problem: "it has no sound", verified: false });
		await pendingA;

		// Job B MUST be completely untouched
		const jobB = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		expect(jobB.runId).toBe(lineB.runId);
		expect(jobB.status).toBe("running");
		expect(jobB.stage).toBe("Rendering frames");
		expect(jobB.progress).toBe(0.42);
		expect(jobB.cancel).toBe(cancelB);
		expect(cancelBCalled).toBe(false);

		// Job A's relocated row gets A's error and reveal path
		const jobA = useJobsStore.getState().jobs.find((j) => j.id === "export-done-1")!;
		expect(jobA.runId).toBe(lineA.runId);
		expect(jobA.status).toBe("error");
		expect(jobA.verification).toBe("invalid");
		expect(jobA.messageTitle).toBe("/tmp/video-a.mp4");
		jobA.reveal?.();
		expect(revealed).toEqual(["/tmp/video-a.mp4"]);
		expect(journalACloses).toBe(1);
		expect(verifiedEvents).toEqual([]);
	});

	test("stale late callback on a removed job cannot mutate a newer job on the recycled slot", async () => {
		const lineA = createExportRunRef("export");
		jobCenter.start({ id: "export", runId: lineA.runId, artifactId: lineA.artifactId, kind: "export", title: "Export" });

		const verifyA = deferred<WrittenExportResult>();
		const manifestA = deferred<boolean>();
		const pendingA = verifySavedExport({
			projectId: "proj-1",
			filePath: "/tmp/old-a.mp4",
			bytes: 500,
			line: lineA,
			manifest: {
				project: "P",
				platform: "",
				format: "mp4",
				width: 1280,
				height: 720,
				fps: 30,
				seconds: 5,
				quality: "high",
				video_kbps: 5000,
				audio: true,
				loudness_lufs: null,
				captions: false,
				range: "whole",
				exported_at: new Date().toISOString(),
			},
			closeJournal: () => {},
			verify: () => verifyA.promise,
			writeManifest: () => manifestA.promise,
			revealLabel: "Show in Finder",
			formatDetail: () => "in /tmp",
			onVerified: () => {},
		});

		// Job A is dropped and job B takes over the "export" slot and finishes successfully
		jobCenter.remove("export");
		const lineB = createExportRunRef("export");
		jobCenter.start({
			id: "export",
			runId: lineB.runId,
			artifactId: lineB.artifactId,
			kind: "export",
			title: "Export",
			status: "done",
			verification: "verified",
			message: "Saved video-b.mp4",
			messageTitle: "/tmp/video-b.mp4",
		});

		// A finishes late AND A's manifest write finishes late
		verifyA.resolve({ status: "invalid", problem: "corrupt", verified: false });
		await pendingA;
		manifestA.resolve(true);
		await Promise.resolve();

		const jobB = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		expect(jobB.runId).toBe(lineB.runId);
		expect(jobB.status).toBe("done");
		expect(jobB.verification).toBe("verified");
		expect(jobB.message).toBe("Saved video-b.mp4");
		expect(jobB.messageTitle).toBe("/tmp/video-b.mp4");
	});

	test("reverse-order verification completion reveals the correct file for each row", async () => {
		const lineA = createExportRunRef("export-done-1");
		const lineB = createExportRunRef("export");
		jobCenter.start({ id: "export-done-1", runId: lineA.runId, artifactId: lineA.artifactId, kind: "export", title: "Export" });
		jobCenter.start({ id: "export", runId: lineB.runId, artifactId: lineB.artifactId, kind: "export", title: "Export" });

		const verifyA = deferred<WrittenExportResult>();
		const verifyB = deferred<WrittenExportResult>();
		const revealed: string[] = [];

		const pA = verifySavedExport({
			projectId: "p",
			filePath: "/tmp/first.mp4",
			bytes: 100,
			line: lineA,
			closeJournal: () => {},
			verify: () => verifyA.promise,
			reveal: (p) => revealed.push(p),
			revealLabel: "Show",
			formatDetail: () => "in /tmp",
			onVerified: () => {},
		});
		const pB = verifySavedExport({
			projectId: "p",
			filePath: "/tmp/second.wav",
			bytes: 200,
			line: lineB,
			closeJournal: () => {},
			verify: () => verifyB.promise,
			reveal: (p) => revealed.push(p),
			revealLabel: "Show",
			formatDetail: () => "in /tmp",
			onVerified: () => {},
		});

		// B completes before A
		verifyB.resolve({ status: "verified", problem: null, verified: true });
		await pB;
		verifyA.resolve({ status: "verified", problem: null, verified: true });
		await pA;

		const rowA = useJobsStore.getState().jobs.find((j) => j.id === "export-done-1")!;
		const rowB = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		rowA.reveal?.();
		rowB.reveal?.();
		expect(revealed).toEqual(["/tmp/first.mp4", "/tmp/second.wav"]);
	});
});

describe("FX-16: safe export re-entry without desktop room API", () => {
	test("two sequential exports succeed when desktop bridge/room API is absent", async () => {
		const inFlightRef = { current: false };
		let enqueued = 0;
		const errors: Array<string | null> = [];

		for (let i = 0; i < 2; i++) {
			const res = await runExportRoomGuard({
				inFlightRef,
				getContext: () => ({ projectId: "p1", sceneId: "s1" }),
				checkRoom: null,
				formatInsufficientSpace: () => "no space",
				onRoomError: (e) => errors.push(e),
				onProceed: () => {
					enqueued++;
				},
			});
			expect(res.proceeded).toBe(true);
			expect(res.spaceUnmeasurable).toBe(true);
			expect(inFlightRef.current).toBe(false);
		}
		expect(enqueued).toBe(2);
		expect(errors).toEqual([null, null]);
	});

	test("two rapid clicks during pending room check enqueue once", async () => {
		const inFlightRef = { current: false };
		const gate = deferred<{ ok: boolean }>();
		let enqueued = 0;

		const first = runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => gate.promise,
			formatInsufficientSpace: () => "no space",
			onRoomError: () => {},
			onProceed: () => {
				enqueued++;
			},
		});
		const second = runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => gate.promise,
			formatInsufficientSpace: () => "no space",
			onRoomError: () => {},
			onProceed: () => {
				enqueued++;
			},
		});

		expect((await second).reason).toBe("in-flight");
		gate.resolve({ ok: true });
		expect((await first).proceeded).toBe(true);
		expect(enqueued).toBe(1);
		expect(inFlightRef.current).toBe(false);
	});

	test("synchronous throw, rejected promise, insufficient space, and scene change leave control usable", async () => {
		const inFlightRef = { current: false };
		let enqueued = 0;
		let lastError: string | null = null;

		// 1. Synchronous throw
		const syncThrow = await runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => {
				throw new Error("bridge exploded synchronously");
			},
			formatInsufficientSpace: () => "no space",
			onRoomError: (e) => {
				lastError = e;
			},
			onProceed: () => {
				enqueued++;
			},
		});
		expect(syncThrow.proceeded).toBe(true);
		expect(syncThrow.spaceUnmeasurable).toBe(true);
		expect(inFlightRef.current).toBe(false);
		expect(enqueued).toBe(1);

		// 2. Rejected promise
		const rejected = await runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: async () => {
				throw new Error("IPC rejected");
			},
			formatInsufficientSpace: () => "no space",
			onRoomError: (e) => {
				lastError = e;
			},
			onProceed: () => {
				enqueued++;
			},
		});
		expect(rejected.proceeded).toBe(true);
		expect(inFlightRef.current).toBe(false);
		expect(enqueued).toBe(2);

		// 3. Insufficient space blocks without creating a job
		const full = await runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: async () => ({ ok: false, freeBytes: 100, needBytes: 5000 }),
			formatInsufficientSpace: () => "Disk full: need 5000",
			onRoomError: (e) => {
				lastError = e;
			},
			onProceed: () => {
				enqueued++;
			},
		});
		expect(full.proceeded).toBe(false);
		expect(full.reason).toBe("insufficient-space");
		expect(lastError as string | null).toBe("Disk full: need 5000");
		expect(inFlightRef.current).toBe(false);
		expect(enqueued).toBe(2);

		// 4. Scene changed while awaiting room check -> no job
		let activeScene = "s1";
		const switched = await runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: activeScene }),
			checkRoom: async () => {
				activeScene = "s2";
				return { ok: true };
			},
			formatInsufficientSpace: () => "no space",
			onRoomError: () => {},
			onProceed: () => {
				enqueued++;
			},
		});
		expect(switched.proceeded).toBe(false);
		expect(switched.reason).toBe("context-changed");
		expect(inFlightRef.current).toBe(false);
		expect(enqueued).toBe(2);

		// 5. Subsequent valid reply clears error and enqueues one job
		const ok = await runExportRoomGuard({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s2" }),
			checkRoom: async () => ({ ok: true }),
			formatInsufficientSpace: () => "no space",
			onRoomError: (e) => {
				lastError = e;
			},
			onProceed: () => {
				enqueued++;
			},
		});
		expect(ok.proceeded).toBe(true);
		expect(lastError).toBeNull();
		expect(enqueued).toBe(3);
	});
});

describe("FX-19: inconclusive delivery keeps file, offers Retry verification, emits proof once on recovery", () => {
	test("inconclusive verification avoids proof/share, then Retry verification succeeds and emits exactly one proof event", async () => {
		const line = createExportRunRef("export");
		jobCenter.start({ id: "export", runId: line.runId, artifactId: line.artifactId, kind: "export", title: "Export" });

		let calls = 0;
		let journalCloses = 0;
		const proofs: string[] = [];
		const savedManifests: Array<{ verification?: string }> = [];

		await verifySavedExport({
			projectId: "proj-1",
			filePath: "/tmp/clip.mp4",
			bytes: 4096,
			line,
			manifest: {
				project: "P",
				platform: "",
				format: "mp4",
				width: 1920,
				height: 1080,
				fps: 30,
				seconds: 10,
				quality: "high",
				video_kbps: 8000,
				audio: true,
				loudness_lufs: null,
				captions: false,
				range: "whole",
				exported_at: new Date().toISOString(),
			},
			closeJournal: () => {
				journalCloses++;
			},
			verify: async () => {
				calls++;
				if (calls === 1) return { status: "inconclusive", problem: null, verified: false, reason: "HTTP 503" };
				return { status: "verified", problem: null, verified: true, proofId: "proof-abc" };
			},
			writeManifest: async (_p, m) => {
				savedManifests.push({ verification: m.verification });
				return true;
			},
			reveal: () => {},
			revealLabel: "Show in Finder",
			formatDetail: () => "in /tmp · 4 KB",
			onVerified: ({ path }) => proofs.push(path),
		});

		const afterFirst = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		expect(afterFirst.status).toBe("done");
		expect(afterFirst.verification).toBe("inconclusive");
		expect(afterFirst.retry).toBeDefined();
		expect(afterFirst.retryLabel).toBe("Retry verification");
		expect(afterFirst.reveal).toBeDefined();
		expect(proofs).toEqual([]);
		expect(journalCloses).toBe(1);
		expect(savedManifests[0]?.verification).toBe("inconclusive");

		// Trigger Retry verification without re-encoding
		afterFirst.retry!();
		await new Promise((r) => setTimeout(r, 10));

		const afterRetry = useJobsStore.getState().jobs.find((j) => j.id === "export")!;
		expect(afterRetry.status).toBe("done");
		expect(afterRetry.verification).toBe("verified");
		expect(afterRetry.retry).toBeUndefined();
		expect(proofs).toEqual(["/tmp/clip.mp4"]);
		expect(journalCloses).toBe(1); // Still closed only once
		expect(savedManifests[1]?.verification).toBe("verified");
	});
});

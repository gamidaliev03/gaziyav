import { beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as postManifest } from "@/app/api/export/manifest/route";
import { RU_EXPORT } from "@/i18n/ru-export";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { WrittenExportResult } from "../check-written";
import {
	createExportRunRef,
	runExportRoomGuard,
	runExportStartWithRoomCheck,
	SPACE_UNMEASURABLE_NOTICE,
	verifySavedExport,
} from "../lifecycle";
import { saveManifest, type ExportManifest } from "../manifest";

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

	test("UX-FX-SVC-R04: surfaces non-blocking notice on absent/throwing/rejecting room check while keeping export unblocked and genuine disk-full blocking", async () => {
		const inFlightRef = { current: false };
		let roomError: string | null = null;
		let roomNotice: string | null = null;
		const toasts: string[] = [];
		let enqueued = 0;

		// 1. Browser mode (no room API): two sequential exports both succeed and surface the non-blocking notice
		for (let i = 0; i < 2; i++) {
			const res = await runExportStartWithRoomCheck({
				inFlightRef,
				getContext: () => ({ projectId: "p1", sceneId: "s1" }),
				checkRoom: null,
				formatInsufficientSpace: () => "Not enough disk space",
				onRoomError: (err) => {
					roomError = err;
				},
				onRoomNotice: (notice) => {
					roomNotice = notice;
				},
				onNotifyUnmeasurable: (notice) => {
					toasts.push(notice);
				},
				translate: (key) => key,
				onProceed: () => {
					enqueued++;
				},
			});
			expect(res.proceeded).toBe(true);
			expect(res.spaceUnmeasurable).toBe(true);
			expect(roomError).toBeNull();
			expect(roomNotice as string | null).toBe(SPACE_UNMEASURABLE_NOTICE);
			expect(inFlightRef.current).toBe(false);
		}
		expect(enqueued).toBe(2);
		expect(toasts).toEqual([SPACE_UNMEASURABLE_NOTICE, SPACE_UNMEASURABLE_NOTICE]);

		// 2. Two rapid clicks while awaiting pending room check enqueue once
		const pendingRoom = deferred<{ ok: boolean }>();
		const click1 = runExportStartWithRoomCheck({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => pendingRoom.promise,
			formatInsufficientSpace: () => "Not enough disk space",
			onRoomError: (err) => {
				roomError = err;
			},
			onRoomNotice: (notice) => {
				roomNotice = notice;
			},
			onNotifyUnmeasurable: (notice) => toasts.push(notice),
			translate: (key) => key,
			onProceed: () => {
				enqueued++;
			},
		});
		const click2 = runExportStartWithRoomCheck({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => pendingRoom.promise,
			formatInsufficientSpace: () => "Not enough disk space",
			onRoomError: (err) => {
				roomError = err;
			},
			onRoomNotice: (notice) => {
				roomNotice = notice;
			},
			onNotifyUnmeasurable: (notice) => toasts.push(notice),
			translate: (key) => key,
			onProceed: () => {
				enqueued++;
			},
		});
		expect((await click2).reason).toBe("in-flight");
		pendingRoom.resolve({ ok: true });
		const r1 = await click1;
		expect(r1.proceeded).toBe(true);
		expect(r1.spaceUnmeasurable).toBe(false);
		expect(enqueued).toBe(3);
		// Measured success clears the previous unmeasurable notice without emitting a toast
		expect(roomNotice).toBeNull();
		expect(toasts).toHaveLength(2);

		// 3. Synchronous throw and rejected promise both show Russian/English notice and proceed unblocked
		const ruText = RU_EXPORT[SPACE_UNMEASURABLE_NOTICE];
		expect(ruText).toBeTruthy();

		const syncThrow = await runExportStartWithRoomCheck({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: () => {
				throw new Error("desktop bridge threw");
			},
			formatInsufficientSpace: () => "Not enough disk space",
			onRoomError: (err) => {
				roomError = err;
			},
			onRoomNotice: (notice) => {
				roomNotice = notice;
			},
			onNotifyUnmeasurable: (notice) => toasts.push(notice),
			translate: (key) => RU_EXPORT[key] ?? key,
			onProceed: () => {
				enqueued++;
			},
		});
		expect(syncThrow.proceeded).toBe(true);
		expect(syncThrow.spaceUnmeasurable).toBe(true);
		expect(roomNotice as string | null).toBe(ruText);
		expect(toasts.at(-1)).toBe(ruText);
		expect(enqueued).toBe(4);

		const rejected = await runExportStartWithRoomCheck({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: async () => {
				throw new Error("IPC rejected");
			},
			formatInsufficientSpace: () => "Not enough disk space",
			onRoomError: (err) => {
				roomError = err;
			},
			onRoomNotice: (notice) => {
				roomNotice = notice;
			},
			onNotifyUnmeasurable: (notice) => toasts.push(notice),
			translate: (key) => key,
			onProceed: () => {
				enqueued++;
			},
		});
		expect(rejected.proceeded).toBe(true);
		expect(rejected.spaceUnmeasurable).toBe(true);
		expect(roomNotice as string | null).toBe(SPACE_UNMEASURABLE_NOTICE);
		expect(enqueued).toBe(5);

		// 4. Genuine insufficient space blocks export, sets blocking roomError, clears non-blocking notice, does not enqueue
		const toastsBeforeFull = toasts.length;
		const full = await runExportStartWithRoomCheck({
			inFlightRef,
			getContext: () => ({ projectId: "p1", sceneId: "s1" }),
			checkRoom: async () => ({ ok: false, freeBytes: 128, needBytes: 9999 }),
			formatInsufficientSpace: () => "Not enough space on the disk",
			onRoomError: (err) => {
				roomError = err;
			},
			onRoomNotice: (notice) => {
				roomNotice = notice;
			},
			onNotifyUnmeasurable: (notice) => toasts.push(notice),
			translate: (key) => key,
			onProceed: () => {
				enqueued++;
			},
		});
		expect(full.proceeded).toBe(false);
		expect(full.reason).toBe("insufficient-space");
		expect(roomError as string | null).toBe("Not enough space on the disk");
		expect(roomNotice).toBeNull();
		expect(toasts).toHaveLength(toastsBeforeFull);
		expect(enqueued).toBe(5);

		// 5. Verify production wiring in export-button.tsx and ExportRoomNotice accessible status markup
		const exportButtonSrc = fs.readFileSync(path.resolve(import.meta.dir, "../../export-button.tsx"), "utf8");
		expect(exportButtonSrc).toContain("runExportStartWithRoomCheck");
		expect(exportButtonSrc).toContain("onRoomNotice");
		expect(exportButtonSrc).toContain("onNotifyUnmeasurable");
		expect(exportButtonSrc).toContain("<ExportRoomNotice notice={roomNotice} />");
		expect(exportButtonSrc).toContain('data-testid="export-room"');
		expect(exportButtonSrc).toContain('data-testid="export-room-notice"');

		const { ExportRoomNotice } = await import("../../export-button");
		const html = renderToStaticMarkup(React.createElement(ExportRoomNotice, { notice: SPACE_UNMEASURABLE_NOTICE }));
		expect(html).toContain('role="status"');
		expect(html).toContain('data-testid="export-room-notice"');
		expect(html).toContain("Free disk space couldn&#x27;t be checked — continuing export.");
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

	test("FX-SVC-R01: reverse-order same-artifact retry manifest callbacks never overwrite newer verified JSON, CSV, badge, or detail", async () => {
		const dir = fs.mkdtempSync(path.join(tmpdir(), "gaziyav-fx-svc-r01-"));
		try {
			const filePath = path.join(dir, "retry-clip.mp4");
			fs.writeFileSync(filePath, new Uint8Array([0, 0, 0, 16]));
			const jsonPath = path.join(dir, "retry-clip.json");
			const csvPath = path.join(dir, "exports.csv");

			const line = createExportRunRef("export");
			jobCenter.start({ id: line.jobId, runId: line.runId, artifactId: line.artifactId, kind: "export", title: "Export" });

			let verifyCalls = 0;
			let journalCloses = 0;
			let proofs = 0;
			const gates = [deferred<void>(), deferred<void>()];
			const seenSignals: Array<AbortSignal | undefined> = [];
			const httpStatuses: number[] = [];

			// Route client manifest writes through the REAL /api/export/manifest endpoint,
			// deliberately delaying attempt 1 so attempt 2 reaches the server FIRST AND
			// still delivering attempt 1 to the server afterwards (simulating in-flight race past client abort).
			const racedWriteManifest = async (targetPath: string, manifest: ExportManifest, opts?: { signal?: AbortSignal; artifactId?: string; attempt?: number }) => {
				const idx = (opts?.attempt ?? 1) - 1;
				seenSignals.push(opts?.signal);
				await gates[idx]!.promise;
				const response = await postManifest(
					new Request("http://localhost/api/export/manifest", {
						method: "POST",
						headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
						body: JSON.stringify({ file: targetPath, manifest, artifactId: opts?.artifactId, attempt: opts?.attempt }),
					}),
				);
				httpStatuses.push(response.status);
				return response.ok;
			};

			await verifySavedExport({
				projectId: "proj-r01",
				filePath,
				bytes: 4096,
				line,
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
					audio: false,
					loudness_lufs: null,
					captions: false,
					range: "whole",
					exported_at: "2026-12-10T10:00:00.000Z",
				},
				closeJournal: () => {
					journalCloses++;
				},
				verify: async () =>
					++verifyCalls === 1
						? { status: "inconclusive", problem: null, verified: false, reason: "simulated 503" }
						: { status: "verified", problem: null, verified: true, proofId: "proof-r01" },
				writeManifest: racedWriteManifest,
				revealLabel: "Show in Finder",
				formatDetail: () => "in /tmp · 4 KB",
				onVerified: () => {
					proofs++;
				},
			});

			// User clicks Retry while attempt 1's manifest write is still in flight
			jobCenter.findByRunId(line.runId)!.retry!();
			await new Promise((r) => setTimeout(r, 10));

			// Attempt 1's client AbortSignal must have been aborted when attempt 2 started
			expect(seenSignals[0]?.aborted).toBe(true);
			expect(seenSignals[1]?.aborted).toBe(false);

			// Release attempt 2 FIRST (commits verified manifest)
			gates[1]!.resolve();
			await new Promise((r) => setTimeout(r, 20));

			const afterAttempt2 = jobCenter.findByRunId(line.runId)!;
			expect(afterAttempt2.verification).toBe("verified");
			expect(afterAttempt2.messageDetail).toBe("in /tmp · 4 KB · manifest saved");
			expect(JSON.parse(fs.readFileSync(jsonPath, "utf8")).verification).toBe("verified");

			// Now release stale attempt 1 AFTER attempt 2 already committed!
			gates[0]!.resolve();
			await new Promise((r) => setTimeout(r, 20));

			// Server MUST reject stale attempt 1 with 409 and preserve attempt 2's verified JSON & single CSV row
			expect(httpStatuses).toEqual([200, 409]);
			const finalJson = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as ExportManifest;
			expect(finalJson.verification).toBe("verified");
			expect(finalJson.artifact_id).toBe(line.artifactId);
			expect(finalJson.verification_attempt).toBe(2);

			const csvLines = fs.readFileSync(csvPath, "utf8").trim().split("\n");
			expect(csvLines).toHaveLength(2); // header + 1 data row (no stale append)

			const finalJob = jobCenter.findByRunId(line.runId)!;
			expect(finalJob.status).toBe("done");
			expect(finalJob.verification).toBe("verified");
			expect(finalJob.messageDetail).toBe("in /tmp · 4 KB · manifest saved");
			expect(proofs).toBe(1);
			expect(journalCloses).toBe(1);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("FX-SVC-R01 counterexamples: stale inconclusive/verified after newer invalid failure, stale failed write after verified, and independent artifactId commits", async () => {
		const dir = fs.mkdtempSync(path.join(tmpdir(), "gaziyav-fx-svc-r01-ce-"));
		try {
			const fileA = path.join(dir, "clip-a.mp4");
			const fileB = path.join(dir, "clip-b.mp4");
			fs.writeFileSync(fileA, new Uint8Array([1, 2, 3, 4]));
			fs.writeFileSync(fileB, new Uint8Array([5, 6, 7, 8]));

			// Counterexample 1: attempt 1 returns inconclusive (write delayed), retry attempt 2 returns INVALID.
			// Attempt 2 commits "invalid" (attempt=2); stale attempt 1 arrives late -> rejected 409; job stays error/invalid.
			const lineFail = createExportRunRef("export");
			jobCenter.start({ id: lineFail.jobId, runId: lineFail.runId, artifactId: lineFail.artifactId, kind: "export", title: "Export" });
			let calls = 0;
			const g1 = deferred<void>();
			const g2 = deferred<void>();
			const statuses: number[] = [];

			await verifySavedExport({
				projectId: "proj-ce",
				filePath: fileA,
				bytes: 100,
				line: lineFail,
				manifest: {
					project: "P",
					platform: "",
					format: "mp4",
					width: 32,
					height: 24,
					fps: 30,
					seconds: 1,
					quality: null,
					video_kbps: null,
					audio: false,
					loudness_lufs: null,
					captions: false,
					range: "whole",
					exported_at: "2026-12-10T10:01:00.000Z",
				},
				closeJournal: () => {},
				verify: async () =>
					++calls === 1
						? { status: "inconclusive", problem: null, verified: false, reason: "timeout" }
						: { status: "invalid", problem: "it has no picture", verified: false },
				writeManifest: async (p, m, opts) => {
					await (opts?.attempt === 1 ? g1.promise : g2.promise);
					const res = await postManifest(
						new Request("http://localhost/api/export/manifest", {
							method: "POST",
							headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
							body: JSON.stringify({ file: p, manifest: m, artifactId: opts?.artifactId, attempt: opts?.attempt }),
						}),
					);
					statuses.push(res.status);
					return res.ok;
				},
				revealLabel: "Show",
				formatDetail: () => "in /tmp",
				onVerified: () => {
					throw new Error("must not announce verified on invalid");
				},
			});

			jobCenter.findByRunId(lineFail.runId)!.retry!();
			await new Promise((r) => setTimeout(r, 10));
			g2.resolve();
			await new Promise((r) => setTimeout(r, 20));
			g1.resolve();
			await new Promise((r) => setTimeout(r, 20));

			expect(statuses).toEqual([200, 409]);
			const jsonA = JSON.parse(fs.readFileSync(path.join(dir, "clip-a.json"), "utf8")) as ExportManifest;
			expect(jsonA.verification).toBe("invalid");
			expect(jsonA.verification_attempt).toBe(2);
			const jobFail = jobCenter.findByRunId(lineFail.runId)!;
			expect(jobFail.status).toBe("error");
			expect(jobFail.verification).toBe("invalid");
			expect(jobFail.messageDetail).toBe(fileA);

			// Counterexample 2: stale attempt=1 "verified" arriving AFTER attempt=2 "invalid" on /api/export/manifest is rejected
			const staleVerified = await postManifest(
				new Request("http://localhost/api/export/manifest", {
					method: "POST",
					headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
					body: JSON.stringify({
						file: fileA,
						artifactId: lineFail.artifactId,
						attempt: 1,
						manifest: { ...jsonA, verification: "verified", verification_attempt: 1 },
					}),
				}),
			);
			expect(staleVerified.status).toBe(409);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "clip-a.json"), "utf8")).verification).toBe("invalid");

			// Counterexample 3: independent artifactId commit (new export B with attempt=1, and fresh re-export on fileA) succeeds cleanly
			const artB = createExportRunRef("export-b").artifactId;
			const artAReexport = createExportRunRef("export-a2").artifactId;
			const baseManifest = {
				project: "P",
				platform: "",
				format: "mp4",
				width: 32,
				height: 24,
				fps: 30,
				seconds: 1,
				quality: null,
				video_kbps: null,
				audio: false,
				loudness_lufs: null,
				captions: false,
				range: "whole",
				bytes: 100,
			};
			// Concurrent commits for two independent artifacts in the same folder serialize cleanly without duplicate CSV headers
			const withLocalHost = (init?: RequestInit): RequestInit => ({
				...init,
				headers: { host: "localhost", ...(init?.headers as Record<string, string> | undefined) },
			});
			const [okB, okAReexport] = await Promise.all([
				saveManifest(
					fileB,
					{ ...baseManifest, file: "clip-b.mp4", exported_at: "2026-12-10T10:02:00.000Z", verification: "verified", artifact_id: artB, verification_attempt: 1 },
					{ fetchImpl: ((_url, init) => postManifest(new Request("http://localhost/api/export/manifest", withLocalHost(init)))) as typeof fetch },
				),
				saveManifest(
					fileA,
					{ ...baseManifest, file: "clip-a.mp4", exported_at: "2026-12-10T10:03:00.000Z", verification: "verified", artifact_id: artAReexport, verification_attempt: 1 },
					{ fetchImpl: ((_url, init) => postManifest(new Request("http://localhost/api/export/manifest", withLocalHost(init)))) as typeof fetch },
				),
			]);
			expect(okB).toBe(true);
			expect(okAReexport).toBe(true);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "clip-b.json"), "utf8")).artifact_id).toBe(artB);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "clip-a.json"), "utf8")).artifact_id).toBe(artAReexport);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "clip-a.json"), "utf8")).verification).toBe("verified");

			// CSV must have exactly 1 header line + 3 unique artifact rows (lineFail, artB, artAReexport)
			const csvLines = fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n");
			expect(csvLines).toHaveLength(4);
			expect(csvLines.filter((l) => l.startsWith("file,project,"))).toHaveLength(1);

			// Counterexample 4: delayed older artifact (exported_at earlier than current artifact at same path) cannot overwrite newer artifact's JSON
			const artOld = createExportRunRef("export-old").artifactId;
			const staleOlderExport = await postManifest(
				new Request("http://localhost/api/export/manifest", {
					method: "POST",
					headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
					body: JSON.stringify({
						file: fileA,
						artifactId: artOld,
						attempt: 1,
						manifest: { ...baseManifest, file: "clip-a.mp4", exported_at: "2026-12-10T09:59:00.000Z", verification: "inconclusive", artifact_id: artOld, verification_attempt: 1 },
					}),
				}),
			);
			expect(staleOlderExport.status).toBe(409);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "clip-a.json"), "utf8")).artifact_id).toBe(artAReexport);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("FX-SVC-R01: normal-order retry upgrades JSON without duplicating CSV row, and stale write failure never clobbers newer verified detail", async () => {
		const dir = fs.mkdtempSync(path.join(tmpdir(), "gaziyav-fx-svc-r01-norm-"));
		try {
			const filePath = path.join(dir, "normal-retry.mp4");
			fs.writeFileSync(filePath, new Uint8Array([1, 2, 3, 4]));
			const art = createExportRunRef("export-norm").artifactId;
			const base: ExportManifest = {
				file: "normal-retry.mp4",
				project: "P",
				platform: "",
				format: "mp4",
				width: 32,
				height: 24,
				fps: 30,
				seconds: 1,
				quality: null,
				video_kbps: null,
				audio: false,
				loudness_lufs: null,
				captions: false,
				range: "whole",
				bytes: 100,
				exported_at: "2026-12-10T11:00:00.000Z",
				artifact_id: art,
			};
			const r1 = await postManifest(new Request("http://localhost/api/export/manifest", {
				method: "POST",
				headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
				body: JSON.stringify({ file: filePath, artifactId: art, attempt: 1, manifest: { ...base, verification: "inconclusive", verification_attempt: 1 } }),
			}));
			expect(r1.status).toBe(200);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "normal-retry.json"), "utf8")).verification).toBe("inconclusive");

			const r2 = await postManifest(new Request("http://localhost/api/export/manifest", {
				method: "POST",
				headers: { host: "localhost", "x-studio": "1", "content-type": "application/json" },
				body: JSON.stringify({ file: filePath, artifactId: art, attempt: 2, manifest: { ...base, verification: "verified", verification_attempt: 2 } }),
			}));
			expect(r2.status).toBe(200);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "normal-retry.json"), "utf8")).verification).toBe("verified");
			const csvLines = fs.readFileSync(path.join(dir, "exports.csv"), "utf8").trim().split("\n");
			expect(csvLines).toHaveLength(2); // header + 1 row (no duplicate row on retry)

			// Client-side: stale attempt 1 write rejection after attempt 2 saved never flips messageDetail to "manifest not saved"
			const line = createExportRunRef("export");
			jobCenter.start({ id: line.jobId, runId: line.runId, artifactId: line.artifactId, kind: "export", title: "Export" });
			let calls = 0;
			const attempt1Write = deferred<boolean>();
			const attempt2Write = deferred<boolean>();
			await verifySavedExport({
				projectId: "proj-norm",
				filePath,
				bytes: 100,
				line,
				manifest: {
					project: "P",
					platform: "",
					format: "mp4",
					width: 32,
					height: 24,
					fps: 30,
					seconds: 1,
					quality: null,
					video_kbps: null,
					audio: false,
					loudness_lufs: null,
					captions: false,
					range: "whole",
					exported_at: "2026-12-10T11:00:00.000Z",
				},
				closeJournal: () => {},
				verify: async () =>
					++calls === 1
						? { status: "inconclusive", problem: null, verified: false, reason: "503" }
						: { status: "verified", problem: null, verified: true, proofId: "p-ok" },
				writeManifest: (_p, _m, opts) => (opts?.attempt === 1 ? attempt1Write.promise : attempt2Write.promise),
				revealLabel: "Show",
				formatDetail: () => "in /tmp",
				onVerified: () => {},
			});
			jobCenter.findByRunId(line.runId)!.retry!();
			await new Promise((r) => setTimeout(r, 10));
			attempt2Write.resolve(true);
			await new Promise((r) => setTimeout(r, 10));
			attempt1Write.reject(new Error("stale network failure"));
			await new Promise((r) => setTimeout(r, 10));

			const finalJob = jobCenter.findByRunId(line.runId)!;
			expect(finalJob.verification).toBe("verified");
			expect(finalJob.messageDetail).toBe("in /tmp · manifest saved");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

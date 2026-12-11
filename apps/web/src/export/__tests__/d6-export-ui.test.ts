import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { setLanguage, useLang } from "@/i18n";
import type { Job } from "@/jobs/store";
import {
	exportProgressPercent,
	exportStepStates,
	isExportVerifiedDone,
	resolveExportStage,
} from "../stage";

const WEB_SRC = path.resolve(import.meta.dir, "../..");
const WEB_ROOT = path.resolve(WEB_SRC, "..");
const readWeb = (rel: string) => fs.readFileSync(path.join(WEB_SRC, rel), "utf8");

/** Zustand v5 uses getInitialState() during renderToStaticMarkup; patch + restore cleanly for SSR assertions. */
function withServerSnapshot<T extends object, R>(
	store: { getInitialState: () => T },
	patch: Partial<T>,
	run: () => R,
): R {
	const initial = store.getInitialState();
	const backup: Partial<T> = {};
	for (const key of Object.keys(patch) as Array<keyof T>) {
		backup[key] = initial[key];
		initial[key] = patch[key] as T[keyof T];
	}
	try {
		return run();
	} finally {
		for (const key of Object.keys(backup) as Array<keyof T>) {
			initial[key] = backup[key] as T[keyof T];
		}
	}
}

let ExportCancelledBanner: typeof import("@/components/editor/export-button").ExportCancelledBanner;
let ExportDoneBar: typeof import("@/components/editor/export-button").ExportDoneBar;
let ExportError: typeof import("@/components/editor/export-button").ExportError;
let ExportFill: typeof import("@/components/editor/export-button").ExportFill;
let ExportFinished: typeof import("@/components/editor/export-button").ExportFinished;
let ExportProgressCard: typeof import("@/components/editor/export-button").ExportProgressCard;
let ExportRoomNotice: typeof import("@/components/editor/export-button").ExportRoomNotice;
let exportScrollBehavior: typeof import("@/components/editor/export-button").exportScrollBehavior;
let ActivityRing: typeof import("@/jobs/components/activity").ActivityRing;
let JobObjectRow: typeof import("@/jobs/components/activity").JobObjectRow;
let isAiJob: typeof import("@/jobs/components/activity").isAiJob;
let isTruthfulDone: typeof import("@/jobs/components/activity").isTruthfulDone;
let retryJobRow: typeof import("@/jobs/components/activity").retryJobRow;
let JobsChip: typeof import("@/jobs/components/jobs-chip").JobsChip;
let PendingMediaTile: typeof import("@/jobs/components/pending-media").PendingMediaTile;
let ClipProgress: typeof import("@/jobs/components/clip-progress").ClipProgress;
let jobCenter: typeof import("@/jobs/store").jobCenter;
let useJobsStore: typeof import("@/jobs/store").useJobsStore;
let ShareSettings: typeof import("@/share/components/share-settings").ShareSettings;
let useShare: typeof import("@/share/client").useShare;

beforeAll(async () => {
	await installOpenCutWasm();
	({
		ExportCancelledBanner,
		ExportDoneBar,
		ExportError,
		ExportFill,
		ExportFinished,
		ExportProgressCard,
		ExportRoomNotice,
		exportScrollBehavior,
	} = await import("@/components/editor/export-button"));
	({ ActivityRing, JobObjectRow, isAiJob, isTruthfulDone, retryJobRow } = await import("@/jobs/components/activity"));
	({ JobsChip } = await import("@/jobs/components/jobs-chip"));
	({ PendingMediaTile } = await import("@/jobs/components/pending-media"));
	({ ClipProgress } = await import("@/jobs/components/clip-progress"));
	({ jobCenter, useJobsStore } = await import("@/jobs/store"));
	({ ShareSettings } = await import("@/share/components/share-settings"));
	({ useShare } = await import("@/share/client"));
});

const origDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
	if (origDocument) Object.defineProperty(globalThis, "document", origDocument);
	else Reflect.deleteProperty(globalThis, "document");
	if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
	else Reflect.deleteProperty(globalThis, "window");
	setLanguage("en");
	useLang.setState({ lang: "en", choice: "en", code: "en" });
});

function makeJob(overrides: Partial<Job>): Job {
	return {
		id: "export",
		kind: "export",
		title: "Export",
		status: "running",
		startedAt: 10_000,
		...overrides,
	};
}

const LONG_RU_FILE = "Итоговый_монтаж_презентации_для_клиента_декабрь_2026_финал_v3.mp4";

describe("D6-1: Export stage progression & truthful state craft (zero false success)", () => {
	test("stage classifier cleanly separates Preparing, Writing, Disk-Space Wait, Verifying, Saving, Verified Done, Inconclusive, Cancelled & Error", () => {
		const noopCancel = () => {};

		// 1. Preparing
		const preparingJob = makeJob({ stage: "Saving the project", progress: 0, cancel: noopCancel });
		const preparing = resolveExportStage({ job: preparingJob });
		expect(preparing).toMatchObject({ kind: "preparing", tone: "primary", verified: false, canCancel: true });
		expect(exportStepStates(preparing).map((s) => `${s.id}:${s.status}`)).toEqual([
			"preparing:active",
			"writing:pending",
			"verifying:pending",
			"done:pending",
		]);
		expect(exportProgressPercent(preparingJob, 0, preparing)).toBeNull();

		// 2. Writing / Rendering (clamped <= 99% while running — never prematurely claims 100%)
		const writingJob = makeJob({ stage: "Rendering frames", progress: 1, cancel: noopCancel });
		const writing = resolveExportStage({ job: writingJob });
		expect(writing).toMatchObject({ kind: "writing", tone: "primary", verified: false, waitingForSpace: false, canCancel: true });
		expect(exportStepStates(writing).map((s) => `${s.id}:${s.status}`)).toEqual([
			"preparing:done",
			"writing:active",
			"verifying:pending",
			"done:pending",
		]);
		expect(exportProgressPercent(writingJob, 1, writing)).toBe(99);

		// 3. Disk-space wait (caution tone, cancellable)
		const waitJob = makeJob({ stage: "Waiting for 120 MB of free space", progress: 0.44, cancel: noopCancel });
		const spaceWait = resolveExportStage({ job: waitJob });
		expect(spaceWait).toMatchObject({ kind: "writing", tone: "caution", waitingForSpace: true, verified: false, canCancel: true });
		expect(exportStepStates(spaceWait)[1]?.status).toBe("warning");

		// 4. Verifying (Checking the file at progress: 1 -> NEVER 100%, NEVER Done, non-cancellable when cancel is absent)
		const verifyingJob = makeJob({ stage: "Checking the file", verification: "verifying", progress: 1, cancel: undefined });
		const verifying = resolveExportStage({ job: verifyingJob });
		expect(verifying).toMatchObject({ kind: "verifying", tone: "caution", verified: false, canCancel: false });
		expect(exportStepStates(verifying).map((s) => `${s.id}:${s.status}`)).toEqual([
			"preparing:done",
			"writing:done",
			"verifying:active",
			"done:pending",
		]);
		expect(exportProgressPercent(verifyingJob, 1, verifying)).toBeNull();
		expect(isExportVerifiedDone(verifyingJob)).toBe(false);

		// 5. Saving (desktop Save dialog open, written-unchecked with no reveal/detail -> NOT Done!)
		const savingJob = makeJob({
			status: "done",
			verification: "written-unchecked",
			message: "Choose where to save demo.mp4",
			endedAt: 15_000,
			progress: 1,
		});
		const saving = resolveExportStage({ job: savingJob });
		expect(saving).toMatchObject({ kind: "saving", tone: "primary", labelKey: "Rendered", verified: false });
		expect(exportStepStates(saving)[3]?.status).toBe("pending");
		expect(isExportVerifiedDone(savingJob)).toBe(false);

		// 6. Verified Done (positive control!)
		const doneJob = makeJob({
			status: "done",
			verification: "verified",
			message: `Saved ${LONG_RU_FILE}`,
			messageDetail: "in ~/Movies · 24 MB",
			reveal: () => {},
			endedAt: 20_000,
			progress: 1,
		});
		const done = resolveExportStage({ job: doneJob });
		expect(done).toMatchObject({ kind: "done", tone: "constructive", labelKey: "Export done", verified: true });
		expect(exportStepStates(done).map((s) => `${s.id}:${s.status}`)).toEqual([
			"preparing:done",
			"writing:done",
			"verifying:done",
			"done:done",
		]);
		expect(exportProgressPercent(doneJob, 1, done)).toBe(100);
		expect(isExportVerifiedDone(doneJob)).toBe(true);

		// 7. Inconclusive (written, verification could not complete -> NEVER green Done!)
		const incJob = makeJob({
			status: "done",
			verification: "inconclusive",
			message: "Saved demo.mp4 (not verified)",
			messageDetail: "in ~/Movies · not verified",
			retry: () => {},
			endedAt: 20_000,
			progress: 1,
		});
		const inconclusive = resolveExportStage({ job: incJob });
		expect(inconclusive).toMatchObject({ kind: "inconclusive", tone: "caution", verified: false });
		expect(exportStepStates(inconclusive).map((s) => `${s.id}:${s.status}`)).toEqual([
			"preparing:done",
			"writing:done",
			"verifying:warning",
			"done:pending",
		]);
		expect(isExportVerifiedDone(incJob)).toBe(false);

		// 8. Cancelled
		const cancelled = resolveExportStage({ cancelled: true });
		expect(cancelled).toMatchObject({ kind: "cancelled", tone: "caution", labelKey: "Cancelled", verified: false });
		expect(exportStepStates(cancelled)[1]?.status).toBe("cancelled");
		expect(exportStepStates(cancelled)[3]?.status).toBe("pending");

		// 9. Error sub-kinds: invalid verification vs render failed vs unsaved save dialog
		const invalidJob = makeJob({
			status: "error",
			verification: "invalid",
			message: "The exported file is not right: it has no picture",
			endedAt: 20_000,
		});
		const invalidStage = resolveExportStage({ job: invalidJob });
		expect(invalidStage).toMatchObject({ kind: "error", tone: "destructive", errorKind: "invalid", verified: false });
		expect(exportStepStates(invalidStage)[2]?.status).toBe("error");
		expect(exportStepStates(invalidStage)[3]?.status).toBe("pending");

		const unsavedJob = makeJob({
			status: "error",
			message: "The video wasn't saved: the save dialog was closed.",
			retry: () => {},
			endedAt: 20_000,
		});
		const unsavedStage = resolveExportStage({ job: unsavedJob });
		expect(unsavedStage).toMatchObject({ kind: "error", tone: "caution", errorKind: "unsaved", labelKey: "Not saved yet", verified: false });
	});

	test("ExportProgressCard distinguishes Writing (with tabular-nums %/ETA/size + reachable Cancel) from Verifying (no fake 100%, truthful disabled Cancel)", () => {
		setLanguage("ru");
		const writingJob = makeJob({
			stage: "Rendering frames",
			progress: 0.62,
			eta: { seconds: 14, at: Date.now() },
			cancel: () => {},
		});
		const writingStage = resolveExportStage({ job: writingJob });
		const writingHtml = renderToStaticMarkup(
			React.createElement(ExportProgressCard, {
				job: writingJob,
				stage: writingStage,
				progress: 0.62,
				estimatedBytes: 24_000_000,
				onCancel: () => {},
				onExportAnother: () => {},
			}),
		);
		expect(writingHtml).toContain('data-export-stage-kind="writing"');
		expect(writingHtml).toContain('data-export-step="writing" data-export-step-status="active"');
		expect(writingHtml).toContain('data-export-step="done" data-export-step-status="pending"');
		expect(writingHtml).toContain("Рисуем кадры");
		expect(writingHtml).toContain("62%");
		expect(writingHtml).toContain("24 МБ");
		expect(writingHtml).toContain("tabular-nums");
		expect(writingHtml).toContain('data-testid="export-cancel"');
		expect(writingHtml).toContain('data-export-cancel-ready="1"');
		expect(writingHtml).not.toMatch(/disabled=""[^>]*data-testid="export-cancel"|data-testid="export-cancel"[^>]*disabled/);

		// Verifying state: NEVER shows 100% or "Экспорт завершён", disables non-cancellable Cancel truthfully
		const verifyingJob = makeJob({
			stage: "Checking the file",
			verification: "verifying",
			progress: 1,
			cancel: undefined,
		});
		const verifyingStage = resolveExportStage({ job: verifyingJob });
		const verifyingHtml = renderToStaticMarkup(
			React.createElement(ExportProgressCard, {
				job: verifyingJob,
				stage: verifyingStage,
				progress: 1,
				onCancel: () => {},
				onExportAnother: () => {},
			}),
		);
		expect(verifyingHtml).toContain('data-export-stage-kind="verifying"');
		expect(verifyingHtml).toContain('data-export-step="verifying" data-export-step-status="active"');
		expect(verifyingHtml).toContain('data-export-step="done" data-export-step-status="pending"');
		expect(verifyingHtml).toContain("Проверяем файл");
		expect(verifyingHtml).not.toContain("100%");
		expect(verifyingHtml).not.toContain("Экспорт завершён");
		expect(verifyingHtml).toContain('data-export-cancel-ready="0"');
		expect(verifyingHtml).toContain("border-[var(--gz-warn-border)]");
	});

	test("ExportFinished, ExportDoneBar, ExportCancelledBanner, ExportError & ExportFill enforce zero false success across EN & RU", () => {
		setLanguage("ru");

		// Verified done: green semantic token + Russian filename preserved cleanly with break-words
		const verifiedJob = makeJob({
			status: "done",
			verification: "verified",
			message: `Сохранено ${LONG_RU_FILE}`,
			messageDetail: "в ~/Movies · 48 МБ",
			messageTitle: `/Users/demo/Movies/${LONG_RU_FILE}`,
			reveal: () => {},
			revealLabel: "Показать в Finder",
			endedAt: Date.now(),
			progress: 1,
		});
		const doneHtml = renderToStaticMarkup(
			React.createElement(ExportFinished, { job: verifiedJob, onExportAgain: () => {} }),
		);
		expect(doneHtml).toContain('data-export-done="saved"');
		expect(doneHtml).toContain('data-export-verified="1"');
		expect(doneHtml).toContain("Экспорт завершён");
		expect(doneHtml).toContain(LONG_RU_FILE);
		expect(doneHtml).toContain("break-words");
		expect(doneHtml).toContain("text-constructive");
		expect(doneHtml).toContain("gz-confirm-flash");

		// Inconclusive: caution tone, Retry verification CTA, NEVER green constructive or gz-confirm-flash
		const incJob = makeJob({
			status: "done",
			verification: "inconclusive",
			message: `Сохранено ${LONG_RU_FILE} (не проверено)`,
			retry: () => {},
			endedAt: Date.now(),
			progress: 1,
		});
		const incHtml = renderToStaticMarkup(
			React.createElement(ExportFinished, { job: incJob, onExportAgain: () => {} }),
		);
		expect(incHtml).toContain('data-export-done="inconclusive"');
		expect(incHtml).toContain('data-export-verified="0"');
		expect(incHtml).toContain("Сохранено (не проверено)");
		expect(incHtml).toContain("Проверить снова");
		expect(incHtml).toContain("text-caution");
		expect(incHtml).not.toContain("gz-confirm-flash");
		expect(incHtml).not.toContain("Экспорт завершён");

		// Saving (awaiting Save dialog): primary tone, "Готово к сохранению", NEVER green constructive
		const savingJob = makeJob({
			status: "done",
			verification: "written-unchecked",
			message: "Выберите, куда сохранить файл",
			endedAt: Date.now(),
			progress: 1,
		});
		const savingHtml = renderToStaticMarkup(
			React.createElement(ExportFinished, { job: savingJob, onExportAgain: () => {} }),
		);
		expect(savingHtml).toContain('data-export-done="saving"');
		expect(savingHtml).toContain('data-export-verified="0"');
		expect(savingHtml).toContain("Готово к сохранению");
		expect(savingHtml).not.toContain("gz-confirm-flash");
		expect(savingHtml).not.toContain("Экспорт завершён");

		// ExportDoneBar counterexample (previously rendered green "Export done" even for failed/inconclusive jobs!)
		const invalidJob = makeJob({
			status: "error",
			verification: "invalid",
			message: "С файлом экспорта что-то не так: в нём нет изображения",
			endedAt: Date.now() - 5000,
		});
		const errBarHtml = renderToStaticMarkup(
			React.createElement(ExportDoneBar, { job: invalidJob, onDismiss: () => {} }),
		);
		expect(errBarHtml).toContain('data-export-done-bar="error"');
		expect(errBarHtml).toContain('role="alert"');
		expect(errBarHtml).toContain("text-destructive");
		expect(errBarHtml).toContain("Экспорт не удался");
		expect(errBarHtml).not.toContain("Экспорт завершён");
		expect(errBarHtml).not.toContain("text-constructive");

		const incBarHtml = renderToStaticMarkup(
			React.createElement(ExportDoneBar, { job: incJob, onDismiss: () => {} }),
		);
		expect(incBarHtml).toContain('data-export-done-bar="inconclusive"');
		expect(incBarHtml).toContain("text-caution");
		expect(incBarHtml).not.toContain("Экспорт завершён");

		// ExportCancelledBanner
		const cancelledHtml = renderToStaticMarkup(
			React.createElement(ExportCancelledBanner, { onDismiss: () => {} }),
		);
		expect(cancelledHtml).toContain("data-export-cancelled-banner");
		expect(cancelledHtml).toContain("Отменено");
		expect(cancelledHtml).toContain("border-[var(--gz-warn-border)]");

		// ExportError & ExportRoomNotice
		const errorHtml = renderToStaticMarkup(
			React.createElement(ExportError, { error: "Недостаточно места на диске", onRetry: () => {} }),
		);
		expect(errorHtml).toContain('data-export-stage-kind="error"');
		expect(errorHtml).toContain("Экспорт не удался");
		expect(errorHtml).toContain("Копировать");
		expect(errorHtml).toContain("Повторить");
		expect(errorHtml).toContain("border-[var(--gz-err-border)]");

		const noticeHtml = renderToStaticMarkup(
			React.createElement(ExportRoomNotice, { notice: "Не удалось проверить свободное место" }),
		);
		expect(noticeHtml).toContain("border-[var(--gz-warn-border)]");
		expect(noticeHtml).toContain("text-caution");

		// ExportFill: fires gz-sweep ONLY on verified done, NEVER on saving or inconclusive
		const verifiedFill = withServerSnapshot(useJobsStore, { jobs: [verifiedJob] }, () =>
			renderToStaticMarkup(React.createElement(ExportFill)),
		);
		expect(verifiedFill).toContain("data-export-done");
		expect(verifiedFill).toContain("gz-sweep");

		for (const unverified of [savingJob, incJob, invalidJob]) {
			const html = withServerSnapshot(useJobsStore, { jobs: [unverified] }, () =>
				renderToStaticMarkup(React.createElement(ExportFill)),
			);
			expect(html).not.toContain("data-export-done");
			expect(html).not.toContain("gz-sweep");
		}
	});
});

describe("D6-2: Activity popover, job rows, pending tiles & clip progress (D1 tokens, AI vs render, zero idle motion)", () => {
	test("ActivityRing uses --gz-ai for AI jobs, --primary for export/media, text-constructive for tick, and zero infinite motion when idle", () => {
		expect(isAiJob({ kind: "voice" })).toBe(true);
		expect(isAiJob({ kind: "lipsync" })).toBe(true);
		expect(isAiJob({ kind: "montage" })).toBe(true);
		expect(isAiJob({ kind: "transcribe" })).toBe(true);
		expect(isAiJob({ kind: "other", by: "claude" })).toBe(true);
		expect(isAiJob({ kind: "export" })).toBe(false);
		expect(isAiJob({ kind: "youtube" })).toBe(false);

		// Idle: zero animate-[gz-breathe] or infinite motion
		const idleHtml = withServerSnapshot(useJobsStore, { jobs: [] }, () =>
			renderToStaticMarkup(
				React.createElement(ActivityRing, { busy: false, failed: false, idle: React.createElement("span", null, "idle") }),
			),
		);
		expect(idleHtml).toContain('data-activity-ring="idle"');
		expect(idleHtml).not.toContain("gz-breathe");
		expect(idleHtml).not.toContain("infinite");

		// Active AI job (measured): --gz-ai stroke, no breathe
		const aiRunning = makeJob({ id: "ai-1", kind: "voice", title: "Voice-over", status: "running", progress: 0.45 });
		const aiRingHtml = withServerSnapshot(useJobsStore, { jobs: [aiRunning] }, () =>
			renderToStaticMarkup(React.createElement(ActivityRing, { busy: true, failed: false, idle: null })),
		);
		expect(aiRingHtml).toContain('data-activity-tone="ai"');
		expect(aiRingHtml).toContain("text-[var(--gz-ai)]");
		expect(aiRingHtml).not.toContain("gz-breathe");

		// Active Export job (measured): text-primary stroke, no breathe
		const expRunning = makeJob({ id: "exp-1", kind: "export", title: "Export", status: "running", progress: 0.5 });
		const expRingHtml = withServerSnapshot(useJobsStore, { jobs: [expRunning] }, () =>
			renderToStaticMarkup(React.createElement(ActivityRing, { busy: true, failed: false, idle: null })),
		);
		expect(expRingHtml).toContain('data-activity-tone="primary"');
		expect(expRingHtml).toContain("text-primary");
		expect(expRingHtml).not.toContain("gz-breathe");
	});

	test("JobObjectRow applies D1 semantic tokens for AI, verifying, inconclusive, verified done & error with zero hardcoded emerald/amber/sky", () => {
		setLanguage("ru");

		const aiRow = renderToStaticMarkup(
			React.createElement(JobObjectRow, {
				job: makeJob({ id: "v1", kind: "voice", title: "Озвучка диктора", stage: "Preparing", progress: 0.42, cancel: () => {} }),
				onReveal: () => {},
			}),
		);
		expect(aiRow).toContain('data-job-tone="ai"');
		expect(aiRow).toContain("var(--gz-ai)");
		expect(aiRow).toContain("42%");
		expect(aiRow).toContain("tabular-nums");
		expect(aiRow).toContain("Подготовка");
		expect(aiRow).not.toContain("gz-breathe");

		// Verifying export row: shows "Проверяем файл" & spinner, NEVER 99% or green done badge
		const verRow = renderToStaticMarkup(
			React.createElement(JobObjectRow, {
				job: makeJob({ id: "e-ver", kind: "export", title: "Export", stage: "Checking the file", verification: "verifying", progress: 1 }),
				onReveal: () => {},
			}),
		);
		expect(verRow).toContain('data-job-tone="caution"');
		expect(verRow).toContain("Проверяем файл");
		expect(verRow).toContain("data-job-verifying");
		expect(verRow).not.toContain("99%");
		expect(verRow).not.toContain("data-job-done-badge");

		// Inconclusive export row: caution badge, NEVER green done badge
		const incRow = renderToStaticMarkup(
			React.createElement(JobObjectRow, {
				job: makeJob({
					id: "e-inc",
					kind: "export",
					title: "Export",
					status: "done",
					verification: "inconclusive",
					message: "Сохранено (не проверено)",
					retry: () => {},
					progress: 1,
				}),
				onReveal: () => {},
			}),
		);
		expect(incRow).toContain('data-job-tone="caution"');
		expect(incRow).toContain("data-job-warn-badge");
		expect(incRow).not.toContain("data-job-done-badge");
		expect(incRow).not.toContain("text-emerald-500");

		// Verified done row: constructive badge, zero infinite motion
		const doneRow = renderToStaticMarkup(
			React.createElement(JobObjectRow, {
				job: makeJob({
					id: "e-ok",
					kind: "export",
					title: "Export",
					status: "done",
					verification: "verified",
					message: LONG_RU_FILE,
					progress: 1,
				}),
				onReveal: () => {},
			}),
		);
		expect(doneRow).toContain('data-job-tone="done"');
		expect(doneRow).toContain("data-job-done-badge");
		expect(doneRow).toContain("text-constructive");
		expect(doneRow).not.toContain("gz-breathe");

		// Failed row: destructive tone, error badge + message, zero infinite motion
		const errRow = renderToStaticMarkup(
			React.createElement(JobObjectRow, {
				job: makeJob({
					id: "e-err",
					kind: "export",
					title: "Export",
					status: "error",
					message: "С файлом экспорта что-то не так: файл пустой (0 байт)",
				}),
				onReveal: () => {},
			}),
		);
		expect(errRow).toContain('data-job-tone="error"');
		expect(errRow).toContain("data-job-error-badge");
		expect(errRow).toContain("text-destructive");
		expect(errRow).not.toContain("gz-breathe");
	});

	test("PendingMediaTile & ClipProgress distinguish AI vs media accents and stop motion on idle/error", () => {
		const aiPending = makeJob({
			id: "pm-ai",
			kind: "montage",
			title: "AI Scene",
			status: "running",
			progress: 0.55,
			place: { media: { assetId: "asset-1", name: "Сгенерированный_клип.mp4", type: "video" } },
		});
		const tileHtml = withServerSnapshot(useJobsStore, { jobs: [aiPending] }, () =>
			renderToStaticMarkup(React.createElement(PendingMediaTile, { job: aiPending })),
		);
		expect(tileHtml).toContain('data-pending-tone="ai"');
		expect(tileHtml).toContain("bg-[var(--gz-ai)]");
		expect(tileHtml).toContain("55%");
		expect(tileHtml).not.toContain("gz-breathe");

		const failedPending = makeJob({
			id: "pm-err",
			kind: "youtube",
			title: "Import",
			status: "error",
			message: "Download failed",
			place: { media: { assetId: "asset-2", name: "Интервью.mp4", type: "video" } },
		});
		const failTileHtml = withServerSnapshot(useJobsStore, { jobs: [failedPending] }, () =>
			renderToStaticMarkup(React.createElement(PendingMediaTile, { job: failedPending })),
		);
		expect(failTileHtml).toContain('data-pending-tone="error"');
		expect(failTileHtml).toContain("data-pending-error-badge");
		expect(failTileHtml).not.toContain("gz-breathe");

		// ClipProgress: idle renders nothing; running AI clip uses --gz-ai
		const idleClip = withServerSnapshot(useJobsStore, { jobs: [] }, () =>
			renderToStaticMarkup(React.createElement(ClipProgress, { elementId: "el-1" })),
		);
		expect(idleClip).toBe("");

		const aiClipJob = makeJob({
			id: "clip-1",
			kind: "transcribe",
			title: "Captions",
			status: "running",
			progress: 0.3,
			place: { elements: ["el-1"] },
		});
		const activeClip = withServerSnapshot(useJobsStore, { jobs: [aiClipJob] }, () =>
			renderToStaticMarkup(React.createElement(ClipProgress, { elementId: "el-1" })),
		);
		expect(activeClip).toContain('data-clip-progress-tone="ai"');
		expect(activeClip).toContain("bg-[var(--gz-ai)]");
		expect(activeClip).not.toContain("gz-breathe");
	});

	test("Jobs components eliminate legacy hardcoded emerald-500 / amber-600 / sky-500 classes", () => {
		for (const file of [
			"jobs/components/activity.tsx",
			"jobs/components/jobs-chip.tsx",
			"jobs/components/pending-media.tsx",
			"jobs/components/clip-progress.tsx",
		]) {
			const src = readWeb(file);
			expect(src, `${file} should use semantic tokens, not emerald-500`).not.toContain("emerald-500");
			expect(src, `${file} should use semantic tokens, not amber-600`).not.toContain("amber-600");
			expect(src, `${file} should use semantic tokens, not sky-500`).not.toContain("sky-500");
		}
	});
});

describe("D6-3: Share UI polish (D1 tokens, Russian copy, keyboard a11y, zero live publishing)", () => {
	test("ShareSettings renders D1 card surfaces, semantic status icons & long Russian account names cleanly without hardcoded amber/emerald", () => {
		const mockShareState = {
			late: {
				key: true,
				hint: "…8f2a",
				error: null,
				accounts: [
					{
						id: "acc-ru-1",
						platform: "youtube",
						name: "Основной канал про монтаж и цветокоррекцию в Gaziyav",
						username: "gaziyav_studio",
						reconnect: true,
					},
				],
			},
		} as unknown as ReturnType<typeof useShare.getState>["state"];

		setLanguage("ru");
		const html = withServerSnapshot(useShare, { state: mockShareState }, () =>
			renderToStaticMarkup(React.createElement(ShareSettings)),
		);
		expect(html).toContain("bg-[var(--gz-s4-card)]");
		expect(html).toContain("border-[var(--gz-line-in)]");
		expect(html).toContain("text-constructive");
		expect(html).toContain("text-caution");
		expect(html).toContain("border-[var(--gz-warn-border)]");
		expect(html).toContain("Основной канал про монтаж и цветокоррекцию в Gaziyav");
		expect(html).toContain("focus-visible:ring-2");
		expect(html).not.toContain("bg-amber-500");
		expect(html).not.toContain("bg-emerald-500");
		expect(html).not.toContain("text-amber-500");
	});

	test("PostDialog & SmmPanel use D1 tokens (--gz-s4-card, --gz-well, --gz-ai-*, --gz-warn-*, --gz-err-*) with zero hardcoded amber classes", () => {
		for (const file of [
			"share/components/share-settings.tsx",
			"share/components/post-dialog.tsx",
			"share/components/smm-panel.tsx",
		]) {
			const src = readWeb(file);
			expect(src, `${file} should use --gz-s4-card`).toContain("var(--gz-s4-card)");
			expect(src, `${file} should use --gz-line-in`).toContain("var(--gz-line-in)");
			expect(src, `${file} should use focus-visible rings`).toContain("focus-visible:ring-2");
			expect(src, `${file} should not hardcode amber-500`).not.toContain("amber-500");
			expect(src, `${file} should not hardcode amber-600`).not.toContain("amber-600");
			expect(src, `${file} should not hardcode emerald-500`).not.toContain("emerald-500");
		}
		expect(readWeb("share/components/post-dialog.tsx")).toContain("var(--gz-ai-soft)");
		expect(readWeb("share/components/smm-panel.tsx")).toContain("var(--gz-ai-soft)");
	});
});

describe("D6-4: Reduced-motion contract (OS + in-app html[data-gz-motion=reduced]) & D1 Export surface audit", () => {
	test("exportScrollBehavior honors BOTH in-app html[data-gz-motion=reduced] and OS prefers-reduced-motion: reduce", () => {
		// In-app reduced motion ON, OS reduced motion OFF -> MUST return "auto"
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { matchMedia: () => ({ matches: false }) },
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { documentElement: { getAttribute: (name: string) => (name === "data-gz-motion" ? "reduced" : null) } },
		});
		expect(exportScrollBehavior()).toBe("auto");

		// OS reduced motion ON, in-app OFF -> MUST return "auto"
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }) },
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { documentElement: { getAttribute: () => null } },
		});
		expect(exportScrollBehavior()).toBe("auto");

		// Positive control: both OFF -> "smooth"
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { matchMedia: () => ({ matches: false }) },
		});
		expect(exportScrollBehavior()).toBe("smooth");

		// SSR (no window) -> "auto"
		Reflect.deleteProperty(globalThis, "window");
		expect(exportScrollBehavior()).toBe("auto");
	});

	test("Tailwind v4 compiles D6 reduced-motion utility variants cleanly and export-button.tsx uses D1 tokens without hardcoded amber", async () => {
		const exportSrc = readWeb("components/editor/export-button.tsx");
		expect(exportSrc).toContain("var(--gz-s4-card)");
		expect(exportSrc).toContain("var(--gz-line-in)");
		expect(exportSrc).toContain("var(--gz-well)");
		expect(exportSrc).toContain("var(--gz-divider)");
		expect(exportSrc).toContain("var(--gz-ai-soft)");
		expect(exportSrc).toContain("var(--gz-ai-border)");
		expect(exportSrc).not.toContain("amber-500");
		expect(exportSrc).not.toContain("emerald-500");

		// Verify Tailwind v4 compiles our reduced-motion utilities cleanly
		const req = createRequire(path.join(WEB_ROOT, "package.json"));
		const postcss = req("postcss") as (plugins: unknown[]) => {
			process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
		};
		const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
		const compiled = (
			await postcss([tw({ base: WEB_ROOT })]).process(
				`@import "tailwindcss";\n@source inline("motion-reduce:animate-none! motion-reduce:transition-none! [[data-gz-motion=reduced]_&]:animate-none! [[data-gz-motion=reduced]_&]:transition-none!");`,
				{ from: path.join(WEB_SRC, "export/d6-check.css"), to: path.join(WEB_ROOT, "dist-d6-check.css") },
			)
		).css;
		expect(compiled).toContain("@media (prefers-reduced-motion: reduce)");
		expect(compiled).toContain("[data-gz-motion=reduced]");
		expect(compiled).toContain("animation: none !important;");
		expect(compiled).toContain("transition-property: none !important;");
	});
});

describe("D6-5: Adversarial QA regressions (D6-QA-01..04 & polish)", () => {
	test("D6-QA-01: resolveExportStage, isExportVerifiedDone, JobObjectRow, ExportFinished & ExportDoneBar never disagree on invalid/verifying/cancelled jobs", () => {
		const doneInvalid = makeJob({
			id: "qa01-inv",
			status: "done",
			verification: "invalid",
			message: "The exported file is not right: it has no picture",
			messageDetail: "in ~/Movies · 12 MB",
			reveal: () => {},
			endedAt: 20_000,
			progress: 1,
		});
		const invStage = resolveExportStage({ job: doneInvalid });
		expect(invStage).toMatchObject({ kind: "error", tone: "destructive", errorKind: "invalid", verified: false });
		expect(isExportVerifiedDone(doneInvalid)).toBe(false);
		expect(isTruthfulDone(doneInvalid)).toBe(false);

		const invRowHtml = renderToStaticMarkup(React.createElement(JobObjectRow, { job: doneInvalid, onReveal: () => {} }));
		expect(invRowHtml).toContain('data-job-tone="error"');
		expect(invRowHtml).toContain("data-job-error-badge");
		expect(invRowHtml).not.toContain("data-job-done-badge");
		expect(invRowHtml).not.toContain("text-constructive");

		const doneVerifying = makeJob({
			id: "qa01-ver",
			status: "done",
			verification: "verifying",
			stage: "Checking the file",
			messageDetail: "in ~/Movies · 12 MB",
			endedAt: 20_000,
			progress: 1,
		});
		const verStage = resolveExportStage({ job: doneVerifying });
		expect(verStage).toMatchObject({ kind: "verifying", tone: "caution", verified: false });
		expect(isExportVerifiedDone(doneVerifying)).toBe(false);
		expect(isTruthfulDone(doneVerifying)).toBe(false);

		const verRowHtml = renderToStaticMarkup(React.createElement(JobObjectRow, { job: doneVerifying, onReveal: () => {} }));
		expect(verRowHtml).toContain('data-job-tone="caution"');
		expect(verRowHtml).toContain("data-job-verifying");
		expect(verRowHtml).toContain("Checking the file");
		expect(verRowHtml).not.toContain("data-job-done-badge");
		expect(verRowHtml).not.toContain("text-constructive");

		// Cancelled job passed into ExportFinished & ExportDoneBar -> explicit "cancelled" (never "saved" or "error")
		const cancelledJob = makeJob({
			id: "qa01-can",
			status: "cancelled",
			endedAt: 20_000,
		});
		const finCancelledHtml = renderToStaticMarkup(
			React.createElement(ExportFinished, { job: cancelledJob, onExportAgain: () => {} }),
		);
		expect(finCancelledHtml).toContain('data-export-done="cancelled"');
		expect(finCancelledHtml).toContain('data-export-stage-kind="cancelled"');
		expect(finCancelledHtml).toContain('data-export-step="writing" data-export-step-status="cancelled"');
		expect(finCancelledHtml).toContain('data-export-step="done" data-export-step-status="pending"');
		expect(finCancelledHtml).toContain("Cancelled");
		expect(finCancelledHtml).not.toContain('data-export-done="saved"');
		expect(finCancelledHtml).not.toContain("gz-confirm-flash");
		const cancelledStatusCard = finCancelledHtml.slice(finCancelledHtml.indexOf('role="status"'));
		expect(cancelledStatusCard).toContain("text-caution");
		expect(cancelledStatusCard).not.toContain("text-constructive");

		const barCancelledHtml = renderToStaticMarkup(
			React.createElement(ExportDoneBar, { job: cancelledJob, onDismiss: () => {} }),
		);
		expect(barCancelledHtml).toContain('data-export-done-bar="cancelled"');
		expect(barCancelledHtml).toContain('data-export-stage-kind="cancelled"');
		expect(barCancelledHtml).toContain("Cancelled");
		expect(barCancelledHtml).not.toContain('data-export-done-bar="error"');
		expect(barCancelledHtml).not.toContain("text-constructive");
	});

	test("D6-QA-02: retrying an error+inconclusive alpha export keeps its row in useJobsStore so updateScoped succeeds in-place (while normal error retry removes it)", () => {
		const id = "qa02-alpha-export";
		const runId = "run-qa02-alpha";
		try {
			let scopedUpdated = false;
			jobCenter.start({
				id,
				runId,
				kind: "export",
				title: "Export",
				status: "error",
				verification: "inconclusive",
				message: "The exported file is not right: the alpha channel couldn't be verified",
				retryLabel: "Retry verification",
				retry: () => {
					scopedUpdated = jobCenter.updateScoped(id, runId, {
						status: "running",
						verification: "verifying",
						stage: "Checking the file",
					});
				},
			});
			const jobBefore = useJobsStore.getState().jobs.find((j) => j.id === id);
			expect(jobBefore).toBeDefined();

			// Trigger the exact JobObjectRow retry helper on the status:"error" + verification:"inconclusive" job
			retryJobRow(jobBefore as Job);
			expect(scopedUpdated).toBe(true);
			const jobAfter = useJobsStore.getState().jobs.find((j) => j.id === id);
			expect(jobAfter?.runId).toBe(runId);
			expect(jobAfter?.status).toBe("running");
			expect(jobAfter?.verification).toBe("verifying");

			// Positive control: a normal non-inconclusive error job IS removed before retry runs
			const errId = "qa02-normal-err";
			let removedBeforeRetry = false;
			jobCenter.start({
				id: errId,
				kind: "export",
				title: "Export",
				status: "error",
				message: "Couldn't render the video.",
				retry: () => {
					removedBeforeRetry = !useJobsStore.getState().jobs.some((j) => j.id === errId);
				},
			});
			const errJob = useJobsStore.getState().jobs.find((j) => j.id === errId);
			retryJobRow(errJob as Job);
			expect(removedBeforeRetry).toBe(true);
		} finally {
			jobCenter.remove(id);
			jobCenter.remove("qa02-normal-err");
		}
	});

	test("D6-QA-03: RU and EN transparent-video & render failures with retry classify as failed ('Export failed'), not unsaved ('Not saved yet')", () => {
		const retry = () => {};
		const renderFailureMessages = [
			"Couldn't export transparent video: encoder unavailable",
			"Не удалось экспортировать видео с прозрачным фоном: кодировщик недоступен",
			"Не удалось экспортировать видео с прозрачным фоном.",
			"Ошибка экспорта: сбой кодировщика",
			"Не удалось отрендерить видео.",
			"Экспорт с прозрачным фоном не создал файл.",
		];
		for (const message of renderFailureMessages) {
			const stage = resolveExportStage({
				job: makeJob({ status: "error", message, retry, endedAt: 20_000 }),
			});
			expect(stage, message).toMatchObject({
				kind: "error",
				tone: "destructive",
				errorKind: "failed",
				labelKey: "Export failed",
			});
		}

		// Positive control: closed Save dialog with retry remains "unsaved" ("Not saved yet")
		const unsaved = resolveExportStage({
			job: makeJob({
				status: "error",
				message: "The video wasn't saved: the save dialog was closed.",
				retry,
				endedAt: 20_000,
			}),
		});
		expect(unsaved).toMatchObject({
			kind: "error",
			tone: "caution",
			errorKind: "unsaved",
			labelKey: "Not saved yet",
		});
	});

	test("D6-QA-04: PostDialog strips leading sparkle emoji beside SparklesIcon while preserving the exact i18n key", async () => {
		const postSrc = readWeb("share/components/post-dialog.tsx");
		expect(postSrc).toContain('t("✨ Write with Gaziyav AI").replace(/^✨\\s*/, "")');
		const { t } = await import("@/i18n");
		setLanguage("en");
		expect(t("✨ Write with Gaziyav AI").replace(/^✨\s*/, "")).toBe("Write with Gaziyav AI");
		setLanguage("ru");
		expect(t("✨ Write with Gaziyav AI").replace(/^✨\s*/, "")).toBe("Написать с Gaziyav AI");
	});

	test("D6 QA polish: JobsChip verifying tooltip, ExportFill NaN/Infinity guard & unmeasured ExportProgressCard indeterminate bar", () => {
		// 1. JobsChip tooltip during verifying shows localized stage text instead of "99%"
		setLanguage("ru");
		const verifyingJob = makeJob({
			id: "export",
			kind: "export",
			title: "Export",
			status: "running",
			verification: "verifying",
			stage: "Checking the file",
			progress: 1,
		});
		const chipHtml = withServerSnapshot(useJobsStore, { jobs: [verifyingJob] }, () =>
			renderToStaticMarkup(React.createElement(JobsChip)),
		);
		expect(chipHtml).toContain("Проверяем файл");
		expect(chipHtml).not.toContain("99%");

		// 2. ExportFill guards NaN / Infinity progress without emitting scaleX(NaN)
		for (const badProgress of [Number.NaN, Number.POSITIVE_INFINITY]) {
			const badJob = makeJob({ status: "running", stage: "Rendering frames", progress: badProgress });
			const fillHtml = withServerSnapshot(useJobsStore, { jobs: [badJob] }, () =>
				renderToStaticMarkup(React.createElement(ExportFill)),
			);
			expect(fillHtml).toContain('data-export-fill=""');
			expect(fillHtml).toContain("scaleX(1)");
			expect(fillHtml).not.toContain("NaN");
			expect(fillHtml).not.toContain("Infinity");
		}

		// 3. Unmeasured ExportProgressCard (progress: undefined during disk-space wait / audio mix) shows NO misleading "0%"
		setLanguage("en");
		const unmeasuredJob = makeJob({
			stage: "Waiting for 80 MB of free space",
			progress: undefined,
			cancel: () => {},
		});
		const unmeasuredStage = resolveExportStage({ job: unmeasuredJob });
		const unmeasuredHtml = renderToStaticMarkup(
			React.createElement(ExportProgressCard, {
				job: unmeasuredJob,
				stage: unmeasuredStage,
				progress: undefined,
				onCancel: () => {},
				onExportAnother: () => {},
			}),
		);
		expect(unmeasuredHtml).toContain('data-state="indeterminate"');
		expect(unmeasuredHtml).not.toContain("data-export-percent");
		expect(unmeasuredHtml).not.toContain("0%");
	});
});

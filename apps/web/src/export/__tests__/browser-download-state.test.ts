import { afterEach, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { setLanguage, useLang } from "@/i18n";
import type { Job } from "@/jobs/store";
import { type ExportStageKind, exportProgressPercent, exportStepStates, isExportVerifiedDone, resolveExportStage } from "../stage";

let resultUI: typeof import("@/components/editor/export-button");
let activityUI: typeof import("@/jobs/components/activity");
let store: typeof import("@/jobs/store");
let lifecycle: typeof import("@/components/editor/export/lifecycle");

beforeAll(async () => {
	await installOpenCutWasm();
	resultUI = await import("@/components/editor/export-button");
	activityUI = await import("@/jobs/components/activity");
	store = await import("@/jobs/store");
	lifecycle = await import("@/components/editor/export/lifecycle");
});

afterEach(() => {
	store.useJobsStore.setState({ jobs: [] });
	setLanguage("en");
	useLang.setState({ lang: "en", choice: "en", code: "en" });
});

const makeJob = (patch: Partial<Job> = {}): Job => ({
	id: "export",
	kind: "export",
	title: "Export",
	status: "done",
	startedAt: Date.now() - 1000,
	endedAt: Date.now(),
	progress: 1,
	...patch,
});

// Execute the actual private producer body, not a duplicate of its completion logic. Only the browser
// download transport/journal are isolated; the real job store and run-scoping helpers are retained.
// This test must not create real files or invoke an OS save dialog.
async function browserDownloadJob(): Promise<Job> {
	const source = fs.readFileSync(path.resolve(import.meta.dir, "../../components/editor/export-button.tsx"), "utf8");
	const start = source.indexOf("function watchDownload(");
	const end = source.indexOf("/** How often a save", start);
	expect(start).toBeGreaterThan(0);
	expect(end).toBeGreaterThan(start);
	const body = new Bun.Transpiler({ loader: "tsx", target: "bun" }).transformSync(source.slice(start, end));
	const pendingSaves = new Set();
	let started = 0;
	let journalClosed = 0;
	const env = {
		EXPORT_JOB: "export",
		useJobsStore: store.useJobsStore,
		jobCenter: store.jobCenter,
		createExportRunRef: lifecycle.createExportRunRef,
		onceClose: lifecycle.onceClose,
		journalEnd: () => { journalClosed++; },
		studioApp: () => undefined,
		retainedSaveLines: new WeakMap(),
		pendingSaves,
		t: (key: string, params?: Record<string, string | number>) => {
			// Preserve production localization without touching any native UI.
			const { t } = require("@/i18n") as typeof import("@/i18n");
			return t(key, params);
		},
		formatExportBytes: resultUI.formatExportBytes,
		isDiskFull: () => false,
		failedPlacementText: () => { throw new Error("Unexpected failed placement"); },
		saveErrorText: () => { throw new Error("Unexpected save error"); },
	};
	const watchDownload = new Function(...Object.keys(env), body + "; return watchDownload;")(...Object.values(env)) as (
		projectId: string, filename: string, bytes: number, again: () => Promise<void>,
	) => void;
	watchDownload("synthetic-project", "browser-test.mp4", 2_000_000, async () => { started++; });
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(started).toBe(1);
	expect(journalClosed).toBe(1);
	expect(pendingSaves.size).toBe(0);
	const job = store.useJobsStore.getState().jobs.find((j) => j.id === "export");
	expect(job).toBeDefined();
	return job!;
}

function renderResults(job: Job) {
	const initial = store.useJobsStore.getInitialState();
	const oldJobs = initial.jobs;
	initial.jobs = [job];
	try {
		return {
			finished: renderToStaticMarkup(React.createElement(resultUI.ExportFinished, { job, onExportAgain: () => {} })),
			bar: renderToStaticMarkup(React.createElement(resultUI.ExportDoneBar, { job, onDismiss: () => {} })),
			row: renderToStaticMarkup(React.createElement(activityUI.JobObjectRow, { job, onReveal: () => {} })),
			fill: renderToStaticMarkup(React.createElement(resultUI.ExportFill)),
		};
	} finally {
		initial.jobs = oldJobs;
	}
}

test("browser download handoff never implies a saved or verified file in EN or RU", async () => {
	for (const lang of ["en", "ru"] as const) {
		setLanguage(lang);
		useLang.setState({ lang, choice: lang, code: lang });
		store.useJobsStore.setState({ jobs: [] });
		const job = await browserDownloadJob();
		expect(job.status).toBe("done");
		expect(job.verification).toBe("written-unchecked");
		expect(job.messageDetail).toBeTruthy();
		expect(job.reveal).toBeUndefined();
		const stage = resolveExportStage({ job });
		expect(stage).toMatchObject({ kind: "download-started", labelKey: "Download started", tone: "primary", verified: false });
		expect(exportProgressPercent(job, 1, stage)).toBeNull();
		expect(exportStepStates(stage).find((s) => s.id === "verifying")?.status).toBe("warning");
		expect(exportStepStates(stage).find((s) => s.id === "done")?.status).toBe("pending");
		expect(isExportVerifiedDone(job)).toBe(false);
		expect(activityUI.isTruthfulDone(job)).toBe(false);

		const rendered = renderResults(job);
		const label = lang === "ru" ? "Скачивание началось" : "Download started";
		expect(rendered.finished).toContain('data-export-done="download-started"');
		expect(rendered.finished).toContain('data-export-verified="0"');
		expect(rendered.finished).toContain(label);
		expect(rendered.finished).toContain("data-export-download-hint");
		expect(rendered.finished).not.toContain("gz-confirm-flash");
		expect(rendered.bar).toContain('data-export-done-bar="download-started"');
		expect(rendered.bar).toContain(label);
		expect(rendered.row).toContain('data-job-tone="primary"');
		expect(rendered.row).toContain("data-job-download-badge");
		expect(rendered.row).not.toContain("data-job-done-badge");
		expect(rendered.fill).toBe("");
	}
});

test("missing verification remains unknown across the model, result cards, activity and success animation", () => {
	const job = makeJob({ message: "An older completed export", messageDetail: "2 MB" });
	const stage = resolveExportStage({ job });
	expect(stage).toMatchObject({ kind: "unverified", tone: "caution", verified: false, labelKey: "Not verified" });
	expect(isExportVerifiedDone(job)).toBe(false);
	expect(exportProgressPercent(job, 1, stage)).toBeNull();
	expect(exportStepStates(stage).find((s) => s.id === "verifying")?.status).toBe("warning");
	const rendered = renderResults(job);
	expect(rendered.finished).toContain('data-export-done="unverified"');
	expect(rendered.finished).toContain('data-export-verified="0"');
	expect(rendered.finished).toContain("Not verified");
	expect(rendered.finished).not.toContain("gz-confirm-flash");
	expect(rendered.bar).toContain('data-export-done-bar="unverified"');
	expect(rendered.row).toContain('data-job-tone="caution"');
	expect(rendered.row).not.toContain("data-job-done-badge");
	expect(rendered.fill).toBe("");
});

test("explicit verified success still works without optional path/size presentation fields", () => {
	const job = makeJob({ verification: "verified", message: "Verified export" });
	const stage = resolveExportStage({ job });
	expect(stage).toMatchObject({ kind: "done", verified: true, tone: "constructive" });
	expect(isExportVerifiedDone(job)).toBe(true);
	expect(exportProgressPercent(job, 1, stage)).toBe(100);
	expect(exportStepStates(stage).every((s) => s.status === "done")).toBe(true);
	const rendered = renderResults(job);
	expect(rendered.finished).toContain('data-export-done="saved"');
	expect(rendered.finished).toContain('data-export-verified="1"');
	expect(rendered.finished).toContain("gz-confirm-flash");
	expect(rendered.bar).toContain('data-export-done-bar="verified"');
	expect(rendered.row).toContain("data-job-done-badge");
	expect(rendered.fill).toContain("data-export-done");
});

test("desktop save-dialog wait, verification, inconclusive, invalid and cancelled remain distinct", () => {
	const cases: Array<[Partial<Job>, ExportStageKind]> = [
		[{ verification: "written-unchecked", message: "Choose where to save" }, "saving"],
		[{ status: "running", verification: "verifying", stage: "Checking the file" }, "verifying"],
		[{ verification: "inconclusive", messageDetail: "in /tmp" }, "inconclusive"],
		[{ verification: "invalid", messageDetail: "in /tmp" }, "error"],
		[{ status: "cancelled", verification: "verified" }, "cancelled"],
	];
	for (const [patch, expected] of cases) {
		const job = makeJob(patch);
		expect(resolveExportStage({ job }).kind).toBe(expected);
		expect(isExportVerifiedDone(job)).toBe(false);
		expect(renderResults(job).fill).not.toContain("data-export-done");
	}
	const waiting = renderResults(makeJob({ verification: "written-unchecked" }));
	expect(waiting.finished).toContain('data-export-done="saving"');
	expect(waiting.row).toContain("data-job-saving-badge");
	expect(waiting.row).not.toContain("data-job-download-badge");
});

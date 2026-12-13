// Pure export stage & truthfulness model for Package D6:
// Distinguishes Preparing / Writing / Verifying / Saving / Done / Inconclusive / Cancelled / Error
// using explicit semantic tones and milestones so the UI never claims "Done" before file verification succeeds.
import type { Job } from "@/jobs/store";

export type ExportStageKind =
	| "preparing"
	| "writing"
	| "verifying"
	| "saving"
	| "download-started"
	| "unverified"
	| "done"
	| "inconclusive"
	| "cancelled"
	| "error";

export type ExportErrorKind = "failed" | "invalid" | "unsaved";

export type ExportSemanticTone = "primary" | "constructive" | "caution" | "destructive";

export type ExportMilestoneId = "preparing" | "writing" | "verifying" | "done";

export type ExportStepStatus = "done" | "active" | "pending" | "warning" | "error" | "cancelled";

export interface ExportStageInfo {
	kind: ExportStageKind;
	tone: ExportSemanticTone;
	/** Primary English i18n key for the stage headline (pass through t()). */
	labelKey: string;
	/** True only when post-write verification succeeded (never true for verifying, saving, inconclusive, cancelled, or error). */
	verified: boolean;
	/** True when writing paused waiting for free disk space. */
	waitingForSpace: boolean;
	/** Sub-classification when kind === "error". */
	errorKind?: ExportErrorKind;
	/** Whether this run can still be cancelled right now. */
	canCancel: boolean;
}

export interface ExportStepItem {
	id: ExportMilestoneId;
	/** English i18n key (all 4 keys already exist in ru-*.ts: Preparing / Writing / Checking / Done). */
	labelKey: "Preparing" | "Writing" | "Checking" | "Done";
	status: ExportStepStatus;
}

const PREPARING_STAGE = /^(Saving the project|Waiting to export|Writing captions|Captions:|Preparing)/i;
const SPACE_WAIT_STAGE = /(Waiting for|free space|disk is full|места на диске|освобод)/i;
const RENDER_FAILED_MSG =
	/^(Couldn't render|No captions|The disk is full|Couldn't make the sound|Nothing on the timeline|Couldn't export|The transparent export|Не удалось экспортировать|Ошибка экспорта|Не удалось отрендерить|Не удалось создать звуковой файл|Не удалось открыть файл для экспорта|Экспорт с прозрачным фоном|Диск переполнен|Недостаточно места на диске|На диске недостаточно места|Нет субтитров|На таймлайне нет звука)/i;

export interface ResolveExportStageInput {
	job?: Job | null;
	isExporting?: boolean;
	cancelled?: boolean;
	errorText?: string | null;
}

/** Classifies the current export job/state into an explicit, truthful stage with semantic tone & cancelability. */
export function resolveExportStage({
	job,
	isExporting = false,
	cancelled = false,
	errorText = null,
}: ResolveExportStageInput): ExportStageInfo {
	if (cancelled || job?.status === "cancelled") {
		return {
			kind: "cancelled",
			tone: "caution",
			labelKey: "Cancelled",
			verified: false,
			waitingForSpace: false,
			canCancel: false,
		};
	}

	if (errorText) {
		return {
			kind: "error",
			tone: "destructive",
			labelKey: "Export failed",
			verified: false,
			waitingForSpace: false,
			errorKind: "failed",
			canCancel: false,
		};
	}

	if (job?.status === "error") {
		const isInvalid = job.verification === "invalid" || job.verification === "inconclusive";
		const isRenderFailed = isInvalid || RENDER_FAILED_MSG.test(job.message ?? "") || !job.retry;
		const errorKind: ExportErrorKind = isInvalid ? "invalid" : isRenderFailed ? "failed" : "unsaved";
		return {
			kind: "error",
			tone: errorKind === "unsaved" ? "caution" : "destructive",
			labelKey: errorKind === "unsaved" ? "Not saved yet" : "Export failed",
			verified: false,
			waitingForSpace: false,
			errorKind,
			canCancel: false,
		};
	}

	if (job?.status === "running" || isExporting) {
		const stage = job?.stage ?? "";
		const isVerifying = job?.verification === "verifying" || stage === "Checking the file";
		if (isVerifying) {
			return {
				kind: "verifying",
				tone: "caution",
				labelKey: "Checking the file",
				verified: false,
				waitingForSpace: false,
				// Post-write verification is non-cancellable once the file is on disk unless a cancel hook is explicitly wired.
				canCancel: Boolean(job?.cancel),
			};
		}
		if (PREPARING_STAGE.test(stage)) {
			return {
				kind: "preparing",
				tone: "primary",
				labelKey: stage || "Preparing",
				verified: false,
				waitingForSpace: false,
				canCancel: Boolean(job?.cancel || isExporting),
			};
		}
		const waitingForSpace = SPACE_WAIT_STAGE.test(stage);
		return {
			kind: "writing",
			tone: waitingForSpace ? "caution" : "primary",
			labelKey: stage || "Rendering frames",
			verified: false,
			waitingForSpace,
			canCancel: Boolean(job?.cancel || isExporting),
		};
	}

	if (job?.status === "done") {
		if (job.verification === "invalid") {
			return {
				kind: "error",
				tone: "destructive",
				labelKey: "Export failed",
				verified: false,
				waitingForSpace: false,
				errorKind: "invalid",
				canCancel: false,
			};
		}
		if (job.verification === "verifying") {
			return {
				kind: "verifying",
				tone: "caution",
				labelKey: "Checking the file",
				verified: false,
				waitingForSpace: false,
				canCancel: Boolean(job.cancel),
			};
		}
		if (job.verification === "inconclusive") {
			return {
				kind: "inconclusive",
				tone: "caution",
				labelKey: "Saved (not verified)",
				verified: false,
				waitingForSpace: false,
				canCancel: false,
			};
		}
		if (job.verification === "written-unchecked") {
			// watchDownload keeps the desktop Save dialog pending without detail. The browser branch adds the
			// rendered byte count after handing off the download, but cannot observe a saved or verified file.
			const waitingForSaveDialog = !job.reveal && !job.messageDetail;
			return {
				kind: waitingForSaveDialog ? "saving" : "download-started",
				tone: "primary",
				labelKey: waitingForSaveDialog ? "Rendered" : "Download started",
				verified: false,
				waitingForSpace: false,
				canCancel: false,
			};
		}
		if (job.verification !== "verified") {
			// A missing/unknown verification value is not proof, including older completed job records.
			return {
				kind: "unverified",
				tone: "caution",
				labelKey: "Not verified",
				verified: false,
				waitingForSpace: false,
				canCancel: false,
			};
		}
		return {
			kind: "done",
			tone: "constructive",
			labelKey: "Export done",
			verified: true,
			waitingForSpace: false,
			canCancel: false,
		};
	}

	return {
		kind: "preparing",
		tone: "primary",
		labelKey: "Preparing",
		verified: false,
		waitingForSpace: false,
		canCancel: Boolean(isExporting),
	};
}

/** Projects the current stage onto the 4 sequential milestones: Preparing → Writing → Checking → Done. */
export function exportStepStates(stage: ExportStageInfo): ExportStepItem[] {
	switch (stage.kind) {
		case "preparing":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "active" },
				{ id: "writing", labelKey: "Writing", status: "pending" },
				{ id: "verifying", labelKey: "Checking", status: "pending" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "writing":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: stage.waitingForSpace ? "warning" : "active" },
				{ id: "verifying", labelKey: "Checking", status: "pending" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "verifying":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: "done" },
				{ id: "verifying", labelKey: "Checking", status: "active" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "saving":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: "done" },
				{ id: "verifying", labelKey: "Checking", status: "pending" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "done":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: "done" },
				{ id: "verifying", labelKey: "Checking", status: "done" },
				{ id: "done", labelKey: "Done", status: "done" },
			];
		case "download-started":
		case "unverified":
		case "inconclusive":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: "done" },
				{ id: "verifying", labelKey: "Checking", status: "warning" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "cancelled":
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: "cancelled" },
				{ id: "verifying", labelKey: "Checking", status: "pending" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
		case "error":
			if (stage.errorKind === "invalid") {
				return [
					{ id: "preparing", labelKey: "Preparing", status: "done" },
					{ id: "writing", labelKey: "Writing", status: "done" },
					{ id: "verifying", labelKey: "Checking", status: "error" },
					{ id: "done", labelKey: "Done", status: "pending" },
				];
			}
			return [
				{ id: "preparing", labelKey: "Preparing", status: "done" },
				{ id: "writing", labelKey: "Writing", status: stage.errorKind === "unsaved" ? "warning" : "error" },
				{ id: "verifying", labelKey: "Checking", status: "pending" },
				{ id: "done", labelKey: "Done", status: "pending" },
			];
	}
}

/**
 * Truthful display percentage for the progress readout:
 * - null during post-write verification (never shows misleading "100%" while verifying!)
 * - clamped to 0..99 while running so it never claims 100% before completion & verification
 * - 100 only once stage === "done".
 */
export function exportProgressPercent(
	job: Job | null | undefined,
	fallbackProgress: number | null | undefined,
	stage: ExportStageInfo,
): number | null {
	if (stage.kind === "verifying" || stage.kind === "download-started" || stage.kind === "unverified") return null;
	if (stage.kind === "done") return 100;
	const raw = job?.progress ?? fallbackProgress;
	if (raw == null || !Number.isFinite(raw) || raw < 0) return null;
	const pct = Math.round(Math.max(0, Math.min(1, raw)) * 100);
	if (stage.kind === "preparing" && pct === 0) return null;
	return Math.min(99, pct);
}

/** Only an explicit verification result may trigger a successful-verification badge or animation. */
export function isExportVerifiedDone(job: Job | null | undefined): boolean {
	return job?.status === "done" && job.verification === "verified";
}

// Scoped export lifecycle helpers (FX-15, FX-16, FX-19):
// - Immutable runId / artifactId tracking so late verification or manifest writes never patch a newer export.
// - Explicit delivery verification states (written-unchecked, verifying, verified, inconclusive, invalid) with
//   no-reencode verification retry and single-emission proof announcement.
// - Exception- and absence-safe room check re-entry guard for mounted browser/desktop export controls.
import { exactRate } from "@/export/frame-count";
import { gifFps, planGifExport, type ExportTarget } from "@/export/target";
import { frameRateToFloat } from "@/fps/utils";
import { t } from "@/i18n";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { WrittenExportExpectation, WrittenExportResult } from "./check-written";
import type { ExportManifest, SaveManifestOptions } from "./manifest";

export function buildDeliveryExpectation({
	target,
	seconds,
	expectedFrames,
	optionsFps,
	includeAudio,
	resultExpectedAudio,
	alpha,
	artifactId,
}: {
	target: Pick<ExportTarget, "container" | "codec" | "width" | "height" | "fps">;
	seconds: number;
	expectedFrames?: number | null;
	optionsFps?: { numerator: number; denominator: number } | null;
	includeAudio?: boolean;
	resultExpectedAudio?: boolean;
	alpha?: boolean;
	artifactId?: string;
}): WrittenExportExpectation {
	const isGifTarget = target.container === "gif";
	const effectiveFps = isGifTarget ? gifFps(target.fps) : target.fps;
	const sameRateAsOptions = Boolean(
		optionsFps &&
			optionsFps.numerator > 0 &&
			optionsFps.denominator > 0 &&
			Math.abs(frameRateToFloat(optionsFps) - effectiveFps) < 0.001,
	);
	const rationalRate = sameRateAsOptions && optionsFps
		? { numerator: optionsFps.numerator, denominator: optionsFps.denominator }
		: isGifTarget
			? null
			: exactRate(effectiveFps);

	let resolvedSeconds = seconds;
	let resolvedExpectedFrames: number | undefined;
	if (isGifTarget) {
		const rawPlan = planGifExport({
			seconds,
			fps: effectiveFps,
			fpsNum: rationalRate?.numerator,
			fpsDen: rationalRate?.denominator,
		});
		const masterPlan = optionsFps && optionsFps.numerator > 0 && optionsFps.denominator > 0
			? planGifExport({
					seconds,
					fps: effectiveFps,
					fpsNum: rationalRate?.numerator,
					fpsDen: rationalRate?.denominator,
					masterFps: optionsFps,
				})
			: rawPlan;
		if (expectedFrames && expectedFrames > 0) {
			const rounded = Math.round(expectedFrames);
			if (rounded === rawPlan.expectedFrames && masterPlan.expectedFrames > 0) {
				resolvedExpectedFrames = masterPlan.expectedFrames;
				resolvedSeconds = masterPlan.seconds;
			} else {
				resolvedExpectedFrames = rounded;
			}
		} else {
			resolvedExpectedFrames = masterPlan.expectedFrames;
			resolvedSeconds = masterPlan.seconds;
		}
	} else if (expectedFrames && expectedFrames > 0) {
		resolvedExpectedFrames = Math.round(expectedFrames);
	}

	return {
		kind: isGifTarget ? "gif" : "video",
		format: target.container,
		codec: isGifTarget ? "gif" : target.codec,
		width: target.width,
		height: target.height,
		fps: effectiveFps,
		...(rationalRate ? { fpsNum: rationalRate.numerator, fpsDen: rationalRate.denominator } : {}),
		seconds: resolvedSeconds,
		audio: isGifTarget ? false : (resultExpectedAudio ?? Boolean(includeAudio)),
		video: true,
		...(isGifTarget ? { animated: true } : {}),
		...(resolvedExpectedFrames && resolvedExpectedFrames > 0 ? { expectedFrames: resolvedExpectedFrames } : {}),
		...(alpha ? { alpha: true } : {}),
		...(artifactId ? { artifactId } : {}),
	};
}

export interface ExportRunRef {
	jobId: string;
	runId: string;
	artifactId: string;
}

let nextRunSeq = 0;

export function createExportRunRef(jobId: string, runId?: string, artifactId?: string): ExportRunRef {
	const seq = ++nextRunSeq;
	const id = runId ?? `export-run-${Date.now().toString(36)}-${seq}`;
	return {
		jobId,
		runId: id,
		artifactId: artifactId ?? `artifact-${id}`,
	};
}

/** Ensures an artifact's journal entry is closed at most once. */
export function onceClose(close: () => void): () => void {
	let done = false;
	return () => {
		if (done) return;
		done = true;
		close();
	};
}

export type ManifestDraftInput = Omit<ExportManifest, "file" | "bytes"> & { probeOnly?: boolean };

export interface VerifySavedExportDeps {
	projectId: string;
	filePath: string;
	bytes: number;
	line: ExportRunRef;
	expect?: WrittenExportExpectation;
	manifest?: ManifestDraftInput;
	closeJournal: () => void;
	verify: (file: string, expect?: WrittenExportExpectation) => Promise<WrittenExportResult>;
	writeManifest?: (filePath: string, manifest: ExportManifest, options?: SaveManifestOptions) => Promise<boolean>;
	reveal?: (filePath: string) => void;
	revealLabel: string;
	formatDetail: (jobId: string) => string;
	onVerified: (info: { projectId: string; path: string; bytes: number; file: string; proofId?: string }) => void;
	onSavedUnverified?: (info: { projectId: string; path: string; bytes: number; file: string; reason?: string }) => void;
	trackVerification?: (line: ExportRunRef, active: boolean) => void;
}

function fileBasename(filePath: string): string {
	const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
	return slash >= 0 ? filePath.slice(slash + 1) : filePath;
}

/**
 * Runs post-write verification strictly scoped to `line.runId` / `line.artifactId`.
 * Late completions or errors can never mutate a different export job, and inconclusive checks keep the
 * written file with a "Retry verification" action without promoting it to verified.
 */
export function verifySavedExport(deps: VerifySavedExportDeps): Promise<WrittenExportResult> {
	const {
		projectId,
		filePath,
		bytes,
		line,
		expect,
		manifest,
		closeJournal,
		verify,
		writeManifest,
		reveal,
		revealLabel,
		formatDetail,
		onVerified,
		onSavedUnverified,
		trackVerification,
	} = deps;

	const file = fileBasename(filePath);
	const closeOnce = onceClose(closeJournal);
	let proofAnnounced = false;
	let attempt = 0;
	let activeChecks = 0;
	let activeManifestAbort: AbortController | null = null;

	const runCheck = async (): Promise<WrittenExportResult> => {
		const thisAttempt = ++attempt;
		// Cancel any superseded in-flight manifest write from an earlier attempt of this artifact.
		activeManifestAbort?.abort();
		activeManifestAbort = null;
		activeChecks++;
		trackVerification?.(line, true);
		const currentJob = jobCenter.findByRunId(line.runId) ?? useJobsStore.getState().jobs.find((j) => j.id === line.jobId && j.runId === line.runId);
		if (currentJob) {
			line.jobId = currentJob.id;
			jobCenter.updateScoped(line.jobId, line.runId, {
				status: "running",
				stage: "Checking the file",
				verification: "verifying",
				progress: 1,
				eta: null,
				cancel: undefined,
				retry: undefined,
				retryLabel: undefined,
			});
		}

		let result: WrittenExportResult;
		try {
			const effectiveExpect: WrittenExportExpectation | undefined = expect
				? { ...expect, artifactId: line.artifactId }
				: manifest
					? {
							seconds: manifest.seconds,
							fps: manifest.fps,
							audio: manifest.audio,
							format: manifest.format,
							width: manifest.width,
							height: manifest.height,
							artifactId: line.artifactId,
						}
					: { artifactId: line.artifactId };
			result = await verify(filePath, effectiveExpect);
		} catch (error) {
			result = {
				status: "inconclusive",
				problem: expect?.alpha ? t("the alpha channel couldn't be verified") : null,
				verified: false,
				reason: error instanceof Error ? error.message : "verification failed",
			};
		} finally {
			activeChecks = Math.max(0, activeChecks - 1);
			if (activeChecks === 0) trackVerification?.(line, false);
			closeOnce();
		}

		// Ignore if a newer retry attempt on this same artifact already started.
		if (thisAttempt !== attempt) return result;

		const liveJob = jobCenter.findByRunId(line.runId);
		if (liveJob) line.jobId = liveJob.id;
		const detail = formatDetail(line.jobId);
		const retryVerification = () => {
			void runCheck();
		};
		const persistManifest = (
			verification: "verified" | "inconclusive" | "invalid",
			baseDetail: string,
			options: { updateDetail?: boolean } = {},
		) => {
			if (!manifest || manifest.probeOnly || !writeManifest) return;
			if (thisAttempt !== attempt) return;
			const { probeOnly: _probe, ...fields } = manifest;
			const controller = new AbortController();
			activeManifestAbort?.abort();
			activeManifestAbort = controller;
			const payload: ExportManifest = {
				...fields,
				file,
				bytes,
				verification,
				artifact_id: line.artifactId,
				verification_attempt: thisAttempt,
			};
			let writePromise: Promise<boolean>;
			try {
				writePromise = Promise.resolve(
					writeManifest(filePath, payload, {
						signal: controller.signal,
						artifactId: line.artifactId,
						attempt: thisAttempt,
					}),
				);
			} catch {
				writePromise = Promise.resolve(false);
			}
			void writePromise
				.catch(() => false)
				.then((saved) => {
					if (activeManifestAbort === controller) activeManifestAbort = null;
					// Never let a stale attempt overwrite a newer verification outcome or detail.
					if (thisAttempt !== attempt || controller.signal.aborted) return;
					if (options.updateDetail === false) return;
					jobCenter.updateScoped(line.jobId, line.runId, {
						messageDetail: `${baseDetail} · ${saved ? t("manifest saved") : t("manifest not saved")}`,
					});
				});
		};

		if (result.status === "verified" && result.verified) {
			const earlier = jobCenter.findByRunId(line.runId);
			const earlierFile =
				earlier?.status === "done" &&
				earlier.runId === line.runId &&
				earlier.messageTitle &&
				earlier.messageTitle !== filePath
					? fileBasename(earlier.messageTitle)
					: null;
			jobCenter.updateScoped(line.jobId, line.runId, {
				status: "done",
				verification: "verified",
				message: earlierFile ? t("Saved {file}", { file: `${earlierFile} + ${file}` }) : t("Saved {file}", { file }),
				messageDetail: detail,
				messageTitle: filePath,
				reveal: reveal ? () => reveal(filePath) : undefined,
				revealLabel,
				retry: undefined,
				retryLabel: undefined,
				cancel: undefined,
				stage: undefined,
				progress: 1,
				seen: false,
				endedAt: Date.now(),
			});
			persistManifest("verified", detail);
			if (!proofAnnounced) {
				proofAnnounced = true;
				onVerified({ projectId, path: filePath, bytes, file, proofId: result.proofId });
			}
			return result;
		}

		if (result.status === "inconclusive") {
			if (expect?.alpha || result.problem) {
				jobCenter.updateScoped(line.jobId, line.runId, {
					status: "error",
					verification: "inconclusive",
					message: t("The exported file is not right: {what}", { what: result.problem ?? t("verification could not complete") }),
					messageDetail: filePath,
					messageTitle: filePath,
					reveal: reveal ? () => reveal(filePath) : undefined,
					revealLabel,
					retry: retryVerification,
					retryLabel: t("Retry verification"),
					cancel: undefined,
					stage: undefined,
					seen: false,
					endedAt: Date.now(),
				});
				persistManifest("inconclusive", filePath, { updateDetail: false });
				return result;
			}
			const unverifiedDetail = `${detail} · ${t("not verified")}`;
			jobCenter.updateScoped(line.jobId, line.runId, {
				status: "done",
				verification: "inconclusive",
				message: t("Saved {file} (not verified)", { file }),
				messageDetail: unverifiedDetail,
				messageTitle: filePath,
				reveal: reveal ? () => reveal(filePath) : undefined,
				revealLabel,
				retry: retryVerification,
				retryLabel: t("Retry verification"),
				cancel: undefined,
				stage: undefined,
				progress: 1,
				seen: false,
				endedAt: Date.now(),
			});
			persistManifest("inconclusive", unverifiedDetail);
			onSavedUnverified?.({ projectId, path: filePath, bytes, file, reason: result.reason });
			return result;
		}

		// status === "invalid"
		jobCenter.updateScoped(line.jobId, line.runId, {
			status: "error",
			verification: "invalid",
			message: t("The exported file is not right: {what}", { what: result.problem ?? t("the file can't be read as a video or sound file") }),
			messageDetail: filePath,
			messageTitle: filePath,
			reveal: reveal ? () => reveal(filePath) : undefined,
			revealLabel,
			retry: undefined,
			retryLabel: undefined,
			cancel: undefined,
			stage: undefined,
			seen: false,
			endedAt: Date.now(),
		});
		persistManifest("invalid", filePath, { updateDetail: false });
		return result;
	};

	return runCheck();
}

export interface RoomReply {
	ok: boolean;
	freeBytes?: number;
	needBytes?: number;
	[key: string]: unknown;
}

export interface ExportContextIdentity {
	projectId: string;
	sceneId: string | null;
}

export interface RoomGuardOutcome {
	proceeded: boolean;
	roomError: string | null;
	spaceUnmeasurable: boolean;
	reason?: "no-context" | "in-flight" | "insufficient-space" | "context-changed";
}

/**
 * Re-entry-safe guard around disk-space checking and export enqueueing (FX-16).
 * Always clears `inFlightRef.current` in a surrounding `finally`, even when the desktop bridge is absent,
 * `room` is missing, throws synchronously, rejects, returns insufficient space, or the active scene changes.
 */
export async function runExportRoomGuard<TRoom extends { ok: boolean } = RoomReply>({
	inFlightRef,
	getContext,
	checkRoom,
	formatInsufficientSpace,
	onRoomError,
	onSpaceUnmeasurable,
	onProceed,
}: {
	inFlightRef: { current: boolean };
	getContext: () => ExportContextIdentity | null;
	checkRoom?: (() => Promise<TRoom | null | undefined> | TRoom | null | undefined) | null;
	formatInsufficientSpace: (room: TRoom) => string;
	onRoomError: (error: string | null) => void;
	onSpaceUnmeasurable?: () => void;
	onProceed: () => void | Promise<void>;
}): Promise<RoomGuardOutcome> {
	const before = getContext();
	if (!before) return { proceeded: false, roomError: null, spaceUnmeasurable: false, reason: "no-context" };
	if (inFlightRef.current) return { proceeded: false, roomError: null, spaceUnmeasurable: false, reason: "in-flight" };

	inFlightRef.current = true;
	try {
		let room: TRoom | null | undefined = null;
		let spaceUnmeasurable = false;
		if (typeof checkRoom === "function") {
			try {
				room = await Promise.resolve().then(() => checkRoom());
				if (room == null) spaceUnmeasurable = true;
			} catch {
				room = null;
				spaceUnmeasurable = true;
			}
		} else {
			spaceUnmeasurable = true;
		}

		// Recheck active project/scene after awaiting room check.
		const after = getContext();
		if (!after || after.projectId !== before.projectId || after.sceneId !== before.sceneId) {
			onRoomError(null);
			return { proceeded: false, roomError: null, spaceUnmeasurable, reason: "context-changed" };
		}

		if (room && !room.ok) {
			const message = formatInsufficientSpace(room);
			onRoomError(message);
			return { proceeded: false, roomError: message, spaceUnmeasurable: false, reason: "insufficient-space" };
		}

		onRoomError(null);
		if (spaceUnmeasurable) onSpaceUnmeasurable?.();
		await onProceed();
		return { proceeded: true, roomError: null, spaceUnmeasurable };
	} finally {
		inFlightRef.current = false;
	}
}

export const SPACE_UNMEASURABLE_NOTICE = "Free disk space couldn't be checked — continuing export.";

/**
 * UI-ready export-start orchestrator over `runExportRoomGuard` (FX-16 / UX-FX-SVC-R04):
 * surfaces a short non-blocking notice when free disk space cannot be measured (absent desktop API,
 * synchronous throw, rejection, or null reply), clears the notice once space is measured cleanly,
 * and keeps blocking errors strictly for genuinely insufficient disk space.
 */
export async function runExportStartWithRoomCheck<TRoom extends { ok: boolean } = RoomReply>({
	inFlightRef,
	getContext,
	checkRoom,
	formatInsufficientSpace,
	onRoomError,
	onRoomNotice,
	onNotifyUnmeasurable,
	translate = t,
	onProceed,
}: {
	inFlightRef: { current: boolean };
	getContext: () => ExportContextIdentity | null;
	checkRoom?: (() => Promise<TRoom | null | undefined> | TRoom | null | undefined) | null;
	formatInsufficientSpace: (room: TRoom) => string;
	onRoomError: (error: string | null) => void;
	onRoomNotice: (notice: string | null) => void;
	onNotifyUnmeasurable?: (notice: string) => void;
	translate?: (key: string) => string;
	onProceed: () => void | Promise<void>;
}): Promise<RoomGuardOutcome> {
	const outcome = await runExportRoomGuard({
		inFlightRef,
		getContext,
		checkRoom,
		formatInsufficientSpace,
		onRoomError: (error) => {
			onRoomError(error);
			if (error) onRoomNotice(null);
		},
		onSpaceUnmeasurable: () => {
			const notice = translate(SPACE_UNMEASURABLE_NOTICE);
			onRoomNotice(notice);
			onNotifyUnmeasurable?.(notice);
		},
		onProceed,
	});
	if (outcome.proceeded && !outcome.spaceUnmeasurable) {
		onRoomNotice(null);
	}
	return outcome;
}

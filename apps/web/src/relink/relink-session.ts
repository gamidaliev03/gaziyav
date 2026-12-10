"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { t } from "@/i18n";
import type { MediaProbe } from "@/media/probe";
import {
	relinkCandidateSelection,
	relinkFromFiles,
	type RelinkCandidateInfo,
	type RelinkMatchResult,
	type RelinkOptions,
	type RelinkResult,
} from "./offline";

export interface RelinkProgress {
	completed: number;
	total: number;
	failed: number;
}

export interface RelinkReviewItem {
	mediaId: string;
	name: string;
	status: "ambiguous" | "incomplete" | "missing";
	reason?: string;
	candidates: RelinkCandidateInfo[];
	failedProbes: File[];
}

export type RelinkSessionPhase = "idle" | "scanning" | "review" | "applying" | "done" | "error";

export interface RelinkSessionState {
	open: boolean;
	projectId: string | null;
	sessionToken: number | null;
	phase: RelinkSessionPhase;
	filesCount: number;
	progress: RelinkProgress;
	cancelled: boolean;
	relinkedIds: string[];
	reviewItems: RelinkReviewItem[];
	failedProbes: File[];
	applyingMediaId: string | null;
	refreshFailed: boolean;
	errorMessage: string | null;
	selectedCandidates: Record<string, File>;
}

const INITIAL_STATE: RelinkSessionState = {
	open: false,
	projectId: null,
	sessionToken: null,
	phase: "idle",
	filesCount: 0,
	progress: { completed: 0, total: 0, failed: 0 },
	cancelled: false,
	relinkedIds: [],
	reviewItems: [],
	failedProbes: [],
	applyingMediaId: null,
	refreshFailed: false,
	errorMessage: null,
	selectedCandidates: {},
};

let state: RelinkSessionState = { ...INITIAL_STATE };
const listeners = new Set<() => void>();

let currentRunId = 0;
let activeAbort: AbortController | null = null;
let sessionFiles: File[] = [];
let sessionProbeCache: WeakMap<File, MediaProbe> | null = null;
let sessionProbeFn: RelinkOptions["probe"] | undefined;
let sessionConcurrency: number | undefined;
let pendingRetryRefresh: (() => Promise<boolean>) | null = null;

function emit(next: RelinkSessionState): void {
	state = next;
	for (const listener of listeners) {
		listener();
	}
}

export function getRelinkSessionState(): RelinkSessionState {
	return state;
}

export function subscribeRelinkSession(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useRelinkSession(): RelinkSessionState {
	return useSyncExternalStore(
		subscribeRelinkSession,
		getRelinkSessionState,
		getRelinkSessionState,
	);
}

function buildReviewItems(result: RelinkResult): RelinkReviewItem[] {
	const items: RelinkReviewItem[] = [];
	const seen = new Set<string>();
	const pushItem = (
		match: RelinkMatchResult,
		status: "ambiguous" | "incomplete" | "missing",
	) => {
		if (seen.has(match.mediaId)) return;
		seen.add(match.mediaId);
		items.push({
			mediaId: match.mediaId,
			name: match.name,
			status,
			reason: match.reason,
			candidates: match.candidates,
			failedProbes: match.failedProbes,
		});
	};
	for (const item of result.ambiguous) pushItem(item, "ambiguous");
	for (const item of result.incomplete) pushItem(item, "incomplete");
	for (const item of result.missingItems ?? []) pushItem(item, "missing");
	return items;
}

function collectFailedProbes(result: RelinkResult): File[] {
	const unique = new Set<File>(result.failedProbes ?? []);
	for (const item of [...result.ambiguous, ...result.incomplete]) {
		for (const file of item.failedProbes) unique.add(file);
	}
	return [...unique];
}

function isOwnEditorSession(
	editor: EditorCore,
	projectId: string | null,
	sessionToken: number | null,
): boolean {
	return (
		projectId !== null &&
		sessionToken !== null &&
		editor.project.getActiveOrNull()?.metadata.id === projectId &&
		editor.media.getSessionToken() === sessionToken
	);
}

async function runScan(
	editor: EditorCore,
	files: File[],
	options: {
		probeCache: WeakMap<File, MediaProbe>;
		probe?: RelinkOptions["probe"];
		concurrency?: number;
		accumulatedRelinkedIds: readonly string[];
		projectId: string;
		sessionToken: number;
		runId: number;
	},
): Promise<RelinkResult | null> {
	const {
		probeCache,
		probe,
		concurrency,
		accumulatedRelinkedIds,
		projectId,
		sessionToken,
		runId,
	} = options;

	activeAbort?.abort();
	const abortController = new AbortController();
	activeAbort = abortController;

	emit({
		...state,
		open: true,
		projectId,
		sessionToken,
		phase: "scanning",
		filesCount: files.length,
		progress: { completed: 0, total: files.length, failed: 0 },
		cancelled: false,
		applyingMediaId: null,
		errorMessage: null,
	});

	try {
		const result = await relinkFromFiles(editor, files, {
			signal: abortController.signal,
			probeCache,
			probe,
			concurrency,
			probeAmbiguous: true,
			onProgress: (progress) => {
				if (runId !== currentRunId) return;
				if (!isOwnEditorSession(editor, projectId, sessionToken)) return;
				emit({
					...state,
					progress,
				});
			},
		});

		if (runId !== currentRunId) return null;
		if (activeAbort === abortController) activeAbort = null;

		if (!isOwnEditorSession(editor, projectId, sessionToken) || result.staleSession) {
			closeRelinkReview();
			return result;
		}

		const relinkedIds = [...new Set([...accumulatedRelinkedIds, ...result.relinked])];
		const reviewItems = buildReviewItems(result);
		const failedProbes = collectFailedProbes(result);
		const cancelled = Boolean(result.cancelled || abortController.signal.aborted);
		pendingRetryRefresh = result.refreshFailed ? (result.retryRefresh ?? null) : null;

		// Auto-close with success toast when every offline clip resolved cleanly without issues.
		if (
			reviewItems.length === 0 &&
			failedProbes.length === 0 &&
			!cancelled &&
			!result.refreshFailed &&
			relinkedIds.length > 0
		) {
			closeRelinkReview();
			toast.success(t("Relinked {n} file(s)", { n: relinkedIds.length }));
			return result;
		}

		// Keep any still-valid candidate selections across retries.
		const nextSelected: Record<string, File> = {};
		for (const item of reviewItems) {
			const prev = state.selectedCandidates[item.mediaId];
			if (prev && item.candidates.some((c) => c.file === prev)) {
				nextSelected[item.mediaId] = prev;
			}
		}

		emit({
			...state,
			open: true,
			phase: "review",
			cancelled,
			relinkedIds,
			reviewItems,
			failedProbes,
			applyingMediaId: null,
			refreshFailed: Boolean(result.refreshFailed),
			errorMessage: result.refreshFailed
				? t("Relinked {n} file(s), but the media list couldn't refresh.", { n: relinkedIds.length })
				: null,
			selectedCandidates: nextSelected,
		});
		return result;
	} catch (error) {
		if (runId !== currentRunId) return null;
		if (activeAbort === abortController) activeAbort = null;
		if (!isOwnEditorSession(editor, projectId, sessionToken)) {
			closeRelinkReview();
			return null;
		}
		const message = error instanceof Error && error.message ? error.message : t("Couldn't scan the selected folder.");
		emit({
			...state,
			open: true,
			phase: "error",
			applyingMediaId: null,
			errorMessage: message,
		});
		return null;
	}
}

/** Starts a managed Relink scan session with live progress, cancellation, scoped probe cache, and persistent review. */
export async function startRelinkSession(
	editor: EditorCore,
	files: readonly File[],
	options: Pick<RelinkOptions, "probe" | "concurrency" | "probeCache"> = {},
): Promise<RelinkResult | null> {
	const project = editor.project.getActiveOrNull();
	if (!project) return null;
	const projectId = project.metadata.id;
	const sessionToken = editor.media.getSessionToken();

	const runId = ++currentRunId;
	sessionFiles = [...files];
	sessionProbeCache = options.probeCache ?? new WeakMap<File, MediaProbe>();
	sessionProbeFn = options.probe;
	sessionConcurrency = options.concurrency;
	pendingRetryRefresh = null;

	emit({
		...INITIAL_STATE,
		open: true,
		projectId,
		sessionToken,
		phase: "scanning",
		filesCount: sessionFiles.length,
		progress: { completed: 0, total: sessionFiles.length, failed: 0 },
	});

	return runScan(editor, sessionFiles, {
		probeCache: sessionProbeCache,
		probe: sessionProbeFn,
		concurrency: sessionConcurrency,
		accumulatedRelinkedIds: [],
		projectId,
		sessionToken,
		runId,
	});
}

/** Cancels an active Relink scan immediately via its AbortController. */
export function cancelRelinkScan(): void {
	if (!activeAbort) return;
	activeAbort.abort();
}

/**
 * Retries failed (or unprobed after cancel) probes using the SAME scoped probeCache so already-succeeded
 * files are reused without re-probing (DATA-REVIEW-08).
 */
export async function retryFailedProbes(
	editor: EditorCore,
	options: Pick<RelinkOptions, "probe" | "concurrency"> = {},
): Promise<RelinkResult | null> {
	if (!state.open || state.phase === "scanning" || state.phase === "applying") return null;
	if (!sessionFiles.length || !sessionProbeCache) return null;
	if (!isOwnEditorSession(editor, state.projectId, state.sessionToken)) {
		closeRelinkReview();
		return null;
	}
	const runId = ++currentRunId;
	const probe = options.probe ?? sessionProbeFn;
	const concurrency = options.concurrency ?? sessionConcurrency;

	return runScan(editor, sessionFiles, {
		probeCache: sessionProbeCache,
		probe,
		concurrency,
		accumulatedRelinkedIds: state.relinkedIds,
		projectId: state.projectId!,
		sessionToken: state.sessionToken!,
		runId,
	});
}

/** Records the user's selected candidate for an ambiguous/incomplete item before explicit Apply. */
export function selectRelinkCandidate(mediaId: string, file: File): void {
	if (!state.open) return;
	emit({
		...state,
		selectedCandidates: {
			...state.selectedCandidates,
			[mediaId]: file,
		},
		errorMessage: null,
	});
}

/** Applies ONLY the explicitly confirmed candidate file for a single missing mediaId. */
export async function applyRelinkCandidate(
	editor: EditorCore,
	mediaId: string,
	explicitFile?: File,
): Promise<boolean> {
	if (!state.open || state.phase === "scanning" || state.phase === "applying") return false;
	const chosenFile = explicitFile ?? state.selectedCandidates[mediaId];
	if (!chosenFile) return false;
	if (!isOwnEditorSession(editor, state.projectId, state.sessionToken)) {
		closeRelinkReview();
		return false;
	}

	const runId = currentRunId;
	const { projectId, sessionToken } = state;

	emit({
		...state,
		phase: "applying",
		applyingMediaId: mediaId,
		errorMessage: null,
	});

	const result = await relinkCandidateSelection(editor, { mediaId, file: chosenFile });
	if (runId !== currentRunId) return false;

	if (!isOwnEditorSession(editor, projectId, sessionToken) || result.staleSession) {
		closeRelinkReview();
		return false;
	}

	if (!result.ok) {
		emit({
			...state,
			phase: "review",
			applyingMediaId: null,
			errorMessage: result.error ?? t("Couldn't apply the selected file."),
		});
		return false;
	}

	const nextRelinked = [...new Set([...state.relinkedIds, mediaId])];
	const nextReviewItems = state.reviewItems.filter((item) => item.mediaId !== mediaId);
	const nextSelected = { ...state.selectedCandidates };
	delete nextSelected[mediaId];
	pendingRetryRefresh = result.refreshFailed ? (result.retryRefresh ?? null) : pendingRetryRefresh;
	const refreshFailed = Boolean(result.refreshFailed || state.refreshFailed);

	if (nextReviewItems.length === 0 && !refreshFailed) {
		closeRelinkReview();
		toast.success(t("Relinked {n} file(s)", { n: nextRelinked.length }));
		return true;
	}

	emit({
		...state,
		phase: "review",
		applyingMediaId: null,
		relinkedIds: nextRelinked,
		reviewItems: nextReviewItems,
		selectedCandidates: nextSelected,
		refreshFailed,
		errorMessage: result.refreshFailed
			? t("Relinked file, but the media list couldn't refresh.")
			: null,
	});
	toast.success(t("Relinked «{name}»", { name: chosenFile.name }));
	return true;
}

/** Retries only the media list refresh after a partial refresh failure without re-writing media. */
export async function retryRelinkRefresh(editor: EditorCore): Promise<boolean> {
	if (!pendingRetryRefresh) return false;
	if (!isOwnEditorSession(editor, state.projectId, state.sessionToken)) {
		closeRelinkReview();
		return false;
	}
	const runId = currentRunId;
	const ok = await pendingRetryRefresh();
	if (runId !== currentRunId) return false;
	if (!isOwnEditorSession(editor, state.projectId, state.sessionToken)) {
		closeRelinkReview();
		return false;
	}
	if (!ok) {
		emit({
			...state,
			errorMessage: t("Still couldn't refresh the media list. Try again."),
		});
		return false;
	}
	pendingRetryRefresh = null;
	if (state.reviewItems.length === 0) {
		const count = state.relinkedIds.length;
		closeRelinkReview();
		toast.success(t("Relinked {n} file(s)", { n: count }));
		return true;
	}
	emit({
		...state,
		refreshFailed: false,
		errorMessage: null,
	});
	return true;
}

/** Closes the Relink Review dialog, aborting any active scan and releasing session file/cache references. */
export function closeRelinkReview(): void {
	currentRunId++;
	activeAbort?.abort();
	activeAbort = null;
	sessionFiles = [];
	sessionProbeCache = null;
	sessionProbeFn = undefined;
	sessionConcurrency = undefined;
	pendingRetryRefresh = null;
	emit({ ...INITIAL_STATE });
}

/** Resets relink session state for isolated unit tests. */
export function resetRelinkSessionForTests(): void {
	closeRelinkReview();
}

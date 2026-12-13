"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { uiLocale } from "@/i18n/locale";
import { cn } from "@/utils/ui";
import { pickFolderAndRelink, type RelinkCandidateInfo } from "./offline";
import {
	applyRelinkCandidate,
	cancelRelinkScan,
	closeRelinkReview,
	retryFailedProbes,
	retryRelinkRefresh,
	selectRelinkCandidate,
	useRelinkSession,
	type RelinkSessionState,
} from "./relink-session";

export function formatRelinkFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	const kb = bytes / 1024;
	if (kb < 1024) return `${kb.toFixed(1)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb.toFixed(1)} MB`;
	return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatRelinkDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return "";
	const mins = Math.floor(seconds / 60);
	const rem = seconds - mins * 60;
	if (mins > 0) return `${mins}:${rem.toFixed(2).padStart(5, "0")}`;
	return `${seconds.toFixed(2)}s`;
}

export function formatCandidateMetadata(candidate: RelinkCandidateInfo): string[] {
	const parts: string[] = [formatRelinkFileSize(candidate.size)];
	if (typeof candidate.duration === "number" && Number.isFinite(candidate.duration) && candidate.duration > 0) {
		parts.push(formatRelinkDuration(candidate.duration));
	}
	if (candidate.width && candidate.height) {
		parts.push(`${candidate.width}×${candidate.height}`);
	}
	if (candidate.timecodeStart) {
		parts.push(`TC ${candidate.timecodeStart}`);
	}
	if (typeof candidate.lastModified === "number" && candidate.lastModified > 0) {
		parts.push(
			new Date(candidate.lastModified).toLocaleString(uiLocale(), {
				day: "numeric",
				month: "short",
				year: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			}),
		);
	}
	return parts;
}

/**
 * Pure body content for RelinkReviewDialog (progress bar, summary + Retry failed/remaining,
 * error alert, and persistent candidate review list). Exported so SSR tests can verify exact
 * rendered DOM without mocking Radix Dialog portals.
 */
export function RelinkReviewBodyContent({
	state,
	editor,
}: {
	state: RelinkSessionState;
	editor: EditorCore;
}) {
	const t = useT();
	const isScanning = state.phase === "scanning";
	const isApplying = state.phase === "applying";
	const progressPct =
		state.progress.total > 0
			? Math.min(100, Math.round((state.progress.completed / state.progress.total) * 100))
			: 0;

	return (
		<>
			{isScanning && (
				<div className="bg-muted/40 flex flex-col gap-2 rounded-md border p-3" data-relink-progress>
					<div className="flex items-center justify-between text-xs">
						<span data-relink-progress-text>
							{t("Scanned {completed} of {total} files", {
								completed: state.progress.completed,
								total: state.progress.total,
							})}
						</span>
						{state.progress.failed > 0 && (
							<span className="text-amber-500" data-relink-progress-failed>
								{t("{failed} failed", { failed: state.progress.failed })}
							</span>
						)}
					</div>
					<div
						role="progressbar"
						aria-valuenow={state.progress.completed}
						aria-valuemin={0}
						aria-valuemax={Math.max(1, state.progress.total)}
						className="bg-muted h-2 w-full overflow-hidden rounded-full"
					>
						<div
							className="bg-primary h-full transition-all"
							style={{ width: `${progressPct}%` }}
						/>
					</div>
				</div>
			)}

			{!isScanning && (state.relinkedIds.length > 0 || state.failedProbes.length > 0 || state.cancelled) && (
				<div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
					<div className="flex flex-wrap items-center gap-3">
						{state.relinkedIds.length > 0 && (
							<span className="text-foreground font-medium" data-relink-resolved-count>
								{t("Relinked: {n}", { n: state.relinkedIds.length })}
							</span>
						)}
						{state.reviewItems.length > 0 && (
							<span className="text-muted-foreground" data-relink-unresolved-count>
								{t("Needs review: {n}", { n: state.reviewItems.length })}
							</span>
						)}
						{state.failedProbes.length > 0 && (
							<span className="text-amber-500" data-relink-failed-count>
								{t("{n} file(s) failed metadata check", { n: state.failedProbes.length })}
							</span>
						)}
					</div>
					{(state.failedProbes.length > 0 || state.cancelled) && (
						<Button
							size="sm"
							variant="outline"
							className="h-7 text-xs"
							disabled={isApplying}
							data-relink-retry-failed
							onClick={() => {
								void retryFailedProbes(editor);
							}}
						>
							{state.cancelled && state.failedProbes.length === 0
								? t("Retry remaining")
								: t("Retry failed")}
						</Button>
					)}
				</div>
			)}

			{state.refreshFailed && (
				<div className="bg-amber-500/10 border-amber-500/30 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
					<span>{t("Files were saved, but the media list couldn't refresh.")}</span>
					<Button
						size="sm"
						variant="outline"
						className="h-7 text-xs"
						disabled={isApplying}
						data-relink-retry-refresh
						onClick={() => {
							void retryRelinkRefresh(editor);
						}}
					>
						{t("Retry refresh")}
					</Button>
				</div>
			)}

			{state.errorMessage && (
				<p
					role="alert"
					data-relink-error
					className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs"
				>
					{state.errorMessage}
				</p>
			)}

			{!isScanning && state.reviewItems.length > 0 && (
				<div className="flex flex-col gap-3" data-relink-review-list>
					{state.reviewItems.map((item) => {
						const selectedFile = state.selectedCandidates[item.mediaId] ?? null;
						const applyingThis = isApplying && state.applyingMediaId === item.mediaId;
						return (
							<div
								key={item.mediaId}
								data-relink-item={item.mediaId}
								data-relink-status={item.status}
								className="flex flex-col gap-2 rounded-md border p-3"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="flex items-center gap-2">
											<span className="truncate text-sm font-medium">{item.name}</span>
											<span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px] font-medium uppercase">
												{item.status === "ambiguous"
													? t("Ambiguous")
													: item.status === "incomplete"
														? t("Incomplete")
														: t("Missing")}
											</span>
										</div>
										{item.reason && (
											<p className="text-muted-foreground mt-0.5 text-xs">{item.reason}</p>
										)}
									</div>
									{item.candidates.length > 0 && (
										<Button
											size="sm"
											className="h-7 shrink-0 text-xs"
											disabled={!selectedFile || isApplying}
											data-relink-apply={item.mediaId}
											onClick={() => {
												void applyRelinkCandidate(editor, item.mediaId);
											}}
										>
											{applyingThis ? t("Applying…") : t("Apply selected")}
										</Button>
									)}
								</div>

								{item.candidates.length > 0 ? (
									<div
										role="radiogroup"
										aria-label={t("Candidate files for {name}", { name: item.name })}
										className="flex flex-col gap-1.5"
									>
										{item.candidates.map((candidate, index) => {
											const isSelected = selectedFile === candidate.file;
											const metaParts = formatCandidateMetadata(candidate);
											return (
												<button
													key={`${candidate.relativePath}:${candidate.size}:${index}`}
													type="button"
													role="radio"
													aria-checked={isSelected}
													disabled={isApplying}
													data-relink-candidate={`${item.mediaId}:${index}`}
													onClick={() => selectRelinkCandidate(item.mediaId, candidate.file)}
													className={cn(
														"flex flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left text-xs transition-colors",
														isSelected
															? "border-primary bg-primary/10 text-foreground"
															: "border-border hover:bg-muted/50 text-foreground",
													)}
												>
													<span className="truncate font-mono text-[11px] font-medium">
														{candidate.relativePath}
													</span>
													<span className="text-muted-foreground flex flex-wrap gap-x-2 text-[11px] tabular-nums">
														{metaParts.map((part, metaIndex) => (
															<span key={metaIndex}>{part}</span>
														))}
													</span>
												</button>
											);
										})}
									</div>
								) : (
									<p className="text-muted-foreground text-xs">
										{item.status === "incomplete"
											? t("Scan was incomplete; retry remaining files to finish searching.")
											: t("No matching file was found in the chosen folder.")}
									</p>
								)}
							</div>
						);
					})}
				</div>
			)}
		</>
	);
}

/**
 * Persistent Relink Review dialog: live scanning progress with Cancel (AbortSignal),
 * manual disambiguation of ambiguous/incomplete candidates with relative paths & metadata,
 * and Retry failed probes reusing the session's scoped probe cache (DATA-REVIEW-08).
 */
export function RelinkReviewDialog() {
	const t = useT();
	const editor = useEditor();
	const activeProjectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null, ["project"]);
	const state = useRelinkSession();

	// Automatically close & abort if the user switches projects while review is open.
	useEffect(() => {
		if (state.open && state.projectId && activeProjectId !== state.projectId) {
			closeRelinkReview();
		}
	}, [activeProjectId, state.open, state.projectId]);

	if (!state.open) return null;

	const isScanning = state.phase === "scanning";
	const isApplying = state.phase === "applying";

	return (
		<Dialog
			open={state.open}
			onOpenChange={(open) => {
				if (!open) closeRelinkReview();
			}}
		>
			<DialogContent
				data-relink-review-dialog
				className="max-w-2xl"
			>
				<DialogHeader>
					<DialogTitle>{t("Relink Offline Media")}</DialogTitle>
					<DialogDescription>
						{isScanning
							? t("Scanning selected folder for matching media files…")
							: state.cancelled
								? t("Scan cancelled before all files were checked. Review candidates below or retry remaining files.")
								: t("Review unresolved clips below and choose the exact file to relink.")}
					</DialogDescription>
				</DialogHeader>

				<DialogBody className="max-h-[60vh] gap-3 overflow-y-auto">
					<RelinkReviewBodyContent state={state} editor={editor} />
				</DialogBody>

				<DialogFooter className="flex-wrap gap-2">
					{isScanning ? (
						<Button
							variant="destructive"
							data-relink-cancel
							data-dialog-cancel=""
							onClick={cancelRelinkScan}
						>
							{t("Cancel scan")}
						</Button>
					) : (
						<>
							<Button
								variant="outline"
								disabled={isApplying}
								data-relink-choose-folder
								onClick={() => pickFolderAndRelink(editor)}
							>
								{t("Choose another folder…")}
							</Button>
							<Button
								variant="secondary"
								disabled={isApplying}
								data-relink-close
								onClick={closeRelinkReview}
							>
								{t("Close")}
							</Button>
						</>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
	getActivePasteOverwriteMeta,
	getActivePasteOverwritePreview,
	subscribePasteOverwritePreview,
	type DestructiveTrackRange,
} from "@/commands/timeline/clipboard/paste";
import { registerCanceller } from "@/editor/cancel-interaction";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { isKeyboardOverlayOpen } from "@/keyboard/navigation";
import type { TimelineTrack } from "@/timeline";
import { useRateStretchTool } from "@/timeline/retime/tool";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { useTimelineStore } from "@/timeline/timeline-store";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm";
import { TIMELINE_LAYERS } from "./layers";
import { getTrackHeight } from "./track-layout";

export const SPARSE_HATCH_BG =
	"repeating-linear-gradient(-45deg, rgba(245, 158, 11, 0.36) 0 6px, rgba(245, 158, 11, 0.12) 6px 12px)";
export const REPLACE_RANGE_HATCH_BG =
	"repeating-linear-gradient(-45deg, rgba(239, 68, 68, 0.42) 0 6px, rgba(239, 68, 68, 0.14) 6px 12px)";

function formatSeconds(ticks: number): string {
	return `${(ticks / TICKS_PER_SECOND).toFixed(2)}s`;
}

export function usePasteOverwritePreview(): ReadonlyArray<DestructiveTrackRange> | null {
	return useSyncExternalStore(
		subscribePasteOverwritePreview,
		getActivePasteOverwritePreview,
		getActivePasteOverwritePreview,
	);
}

/**
 * Pure renderer for hatched destructive Paste Over / Replace Range track overlays (EDIT-20, DATA-REVIEW-09).
 * Renders each DestructiveTrackRange directly on its destination track lane prior to commit,
 * visually distinguishing sparse per-interval overwrite ("over") from whole-range replacement ("replace-range").
 */
export function PasteOverwriteOverlayBoxes({
	ranges,
	tracks,
	zoomLevel,
	rowTop,
}: {
	ranges: ReadonlyArray<DestructiveTrackRange> | null;
	tracks: readonly TimelineTrack[];
	zoomLevel: number;
	rowTop: (trackIndex: number) => number;
}) {
	const t = useT();
	if (!ranges || ranges.length === 0) return null;
	const pixelsPerSecond = BASE_TIMELINE_PIXELS_PER_SECOND * zoomLevel;

	return (
		<div
			data-paste-overwrite-overlay=""
			data-paste-overwrite-mode={ranges[0].mode}
			aria-hidden="true"
			className="pointer-events-none absolute inset-0"
			style={{ zIndex: TIMELINE_LAYERS.dragLine }}
		>
			{ranges.map((range, index) => {
				const trackIndex = tracks.findIndex((track) => track.id === range.trackId);
				const track = trackIndex >= 0 ? tracks[trackIndex] : null;
				if (!track) return null;

				const left = (range.start / TICKS_PER_SECOND) * pixelsPerSecond;
				const width = Math.max(4, ((range.end - range.start) / TICKS_PER_SECOND) * pixelsPerSecond);
				const top = rowTop(trackIndex);
				const height = getTrackHeight({ type: track.type });
				const isFullRange = range.mode === "replace-range";

				return (
					<div
						key={`${range.trackId}:${range.start}:${range.end}:${range.mode}:${index}`}
						data-paste-overwrite-range=""
						data-paste-overwrite-track={range.trackId}
						data-paste-overwrite-start={range.start}
						data-paste-overwrite-end={range.end}
						data-paste-overwrite-mode={range.mode}
						data-paste-overwrite-hatched={range.hatched ? "true" : "false"}
						className={cn(
							"pointer-events-none absolute overflow-hidden rounded-sm border-2",
							isFullRange
								? "border-destructive"
								: "border-caution border-dashed",
						)}
						style={{
							left,
							top,
							width,
							height,
							backgroundImage: isFullRange ? REPLACE_RANGE_HATCH_BG : SPARSE_HATCH_BG,
						}}
					>
						{index === 0 && (
							<span
								className={cn(
									"absolute top-0.5 left-1 rounded-xs px-1 py-px text-[9px] leading-tight font-semibold tracking-tight whitespace-nowrap",
									isFullRange
										? "bg-destructive text-destructive-foreground"
										: "bg-caution text-caution-foreground",
								)}
							>
								{isFullRange ? t("Replace Range") : t("Paste Over")}
							</span>
						)}
					</div>
				);
			})}
		</div>
	);
}

/**
 * Connected timeline track overlay subscribing to getActivePasteOverwritePreview / subscribePasteOverwritePreview.
 */
export function PasteOverwriteTrackOverlay({
	tracks,
	zoomLevel,
	rowTop,
}: {
	tracks: readonly TimelineTrack[];
	zoomLevel: number;
	rowTop: (trackIndex: number) => number;
}) {
	const ranges = usePasteOverwritePreview();
	return (
		<PasteOverwriteOverlayBoxes
			ranges={ranges}
			tracks={tracks}
			zoomLevel={zoomLevel}
			rowTop={rowTop}
		/>
	);
}

/**
 * Interactive pre-commit confirmation & mode-switch bar for Paste Over vs explicit Replace Range (DATA-REVIEW-09).
 * Handles Escape cancellation, Enter commit, and automatic cleanup on playhead navigation, playback start,
 * tool/mode switch, scene/project change, or unmount.
 */
export function PasteOverwritePreviewBar() {
	const t = useT();
	const editor = useEditor();
	const ranges = usePasteOverwritePreview();
	const meta = getActivePasteOverwriteMeta();

	const activeProjectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null, ["project"]);
	const activeSceneId = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id ?? null, ["scenes"]);
	const timelineTool = useTimelineStore((s) => s.tool);
	const rateStretchOn = useRateStretchTool((s) => s.on);

	const active = Boolean(ranges && ranges.length > 0 && meta);
	const baselineRef = useRef<{
		projectId: string | null;
		sceneId: string | null;
		tool: string;
		rateStretchOn: boolean;
		time: number;
	} | null>(null);

	// Capture baseline when preview opens; clear preview when project, scene, or editing tool/mode switches.
	useEffect(() => {
		if (!active || !meta) {
			baselineRef.current = null;
			return;
		}
		const prev = baselineRef.current;
		if (!prev) {
			baselineRef.current = {
				projectId: activeProjectId,
				sceneId: activeSceneId,
				tool: timelineTool,
				rateStretchOn,
				time: meta.time,
			};
			return;
		}
		if (
			prev.projectId !== activeProjectId ||
			prev.sceneId !== activeSceneId ||
			prev.tool !== timelineTool ||
			prev.rateStretchOn !== rateStretchOn
		) {
			editor.clipboard.clearOverwritePreview();
		}
	}, [active, meta, activeProjectId, activeSceneId, timelineTool, rateStretchOn, editor]);

	// Clear preview on Escape, playhead navigation, playback start, track mutation, selection change, or unmount.
	useEffect(() => {
		if (!active || !meta) return;
		const previewTime = meta.time;

		const onKeyDown = (event: KeyboardEvent) => {
			// An open dialog/menu owns its keys even while a paste preview remains underneath.
			if (event.defaultPrevented || event.isComposing || isKeyboardOverlayOpen()) return;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				editor.clipboard.clearOverwritePreview();
				return;
			}
			if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
				const target = event.target as HTMLElement | null;
				if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
					return;
				}
				if (target?.closest("[data-paste-overwrite-bar] button")) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				editor.clipboard.commitActiveOverwritePreview();
			}
		};

		window.addEventListener("keydown", onKeyDown, true);
		const unregisterCancel = registerCanceller({
			fn: () => editor.clipboard.clearOverwritePreview(),
		});
		const offPlayback = editor.playback.subscribe(() => {
			if (
				editor.playback.getIsPlaying() ||
				editor.playback.getCurrentTime() !== previewTime
			) {
				editor.clipboard.clearOverwritePreview();
			}
		});
		const offSelection = editor.selection.subscribe(() => {
			editor.clipboard.clearOverwritePreview();
		});
		const offScenes = editor.scenes.subscribe(() => {
			editor.clipboard.clearOverwritePreview();
		});

		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			unregisterCancel();
			offPlayback();
			offSelection();
			offScenes();
		};
	}, [active, meta, editor]);

	useEffect(() => {
		return () => {
			editor.clipboard.clearOverwritePreview();
		};
	}, [editor]);

	if (!ranges || ranges.length === 0 || !meta) return null;

	const mode = meta.mode;
	const isFullRange = mode === "replace-range";
	const minStart = Math.min(...ranges.map((r) => r.start));
	const maxEnd = Math.max(...ranges.map((r) => r.end));

	const switchMode = (replaceRange: boolean) => {
		editor.clipboard.previewOverwrite({
			time: meta.time,
			targetTrackId: meta.owner?.explicitTarget,
			replaceRange,
			notifyLocked: true,
		});
	};

	return (
		<div
			role="region"
			aria-label={t("Paste Over preview")}
			data-paste-overwrite-bar=""
			data-paste-overwrite-mode={mode}
			className={cn(
				"flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs",
				isFullRange
					? "bg-destructive/10 border-destructive/30"
					: "bg-caution/10 border-caution/30",
			)}
		>
			<div className="flex flex-wrap items-center gap-2">
				<div className="bg-background/80 inline-flex items-center rounded-md border p-0.5" role="group" aria-label={t("Overwrite mode")}>
					<button
						type="button"
						aria-pressed={!isFullRange}
						data-paste-preview-mode="over"
						onClick={() => switchMode(false)}
						className={cn(
							"rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
							!isFullRange
								? "bg-caution text-caution-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{t("Paste Over (Sparse)")}
					</button>
					<button
						type="button"
						aria-pressed={isFullRange}
						data-paste-preview-mode="replace-range"
						onClick={() => switchMode(true)}
						className={cn(
							"rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
							isFullRange
								? "bg-destructive text-destructive-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{t("Replace Range")}
					</button>
				</div>
				<span className="text-muted-foreground tabular-nums" data-paste-preview-summary="">
					{isFullRange
						? t("Replaces entire range {start}–{end} on affected tracks", {
								start: formatSeconds(minStart),
								end: formatSeconds(maxEnd),
							})
						: t("Replaces {n} occupied interval(s) ({start}–{end}); gaps stay intact", {
								n: ranges.length,
								start: formatSeconds(minStart),
								end: formatSeconds(maxEnd),
							})}
				</span>
			</div>

			<div className="flex items-center gap-1.5">
				<Button
					size="sm"
					variant="ghost"
					className="h-6 px-2 text-[11px]"
					data-paste-preview-cancel=""
					onClick={() => editor.clipboard.clearOverwritePreview()}
				>
					{t("Cancel")}
				</Button>
				<Button
					size="sm"
					variant={isFullRange ? "destructive" : "default"}
					className="h-6 px-2.5 text-[11px]"
					data-paste-preview-commit=""
					onClick={() => editor.clipboard.commitActiveOverwritePreview()}
				>
					{isFullRange ? t("Replace Range") : t("Apply Paste Over")}
				</Button>
			</div>
		</div>
	);
}

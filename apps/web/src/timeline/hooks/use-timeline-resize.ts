import { useEffect, useReducer, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useSnapSuspendKey } from "@/hooks/use-snap-suspend-key";
import { useTimelineStore } from "@/timeline/timeline-store";
import { clickSelect } from "@/timeline/hooks/element/use-element-selection";
import { registerCanceller } from "@/editor/cancel-interaction";
import {
	ResizeController,
	type ResizeConfig,
} from "@/timeline/controllers/resize-controller";
import type { ResizeSide } from "@/timeline/group-resize";
import type { SnapPoint } from "@/timeline/snapping";
import { isRetimableElement, type TimelineElement } from "@/timeline";
import { applyElementUpdate } from "@/timeline/update-pipeline";
import { RateStretchController, type StretchHost, mountStretchController } from "@/timeline/retime/stretch-controller";
import { rateStretchOn } from "@/timeline/retime/tool";

export type { ResizeSide };

interface UseTimelineResizeProps {
	zoomLevel: number;
	tracksScrollRef?: React.RefObject<HTMLDivElement | null>;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
}

export function useTimelineResize({
	zoomLevel,
	tracksScrollRef,
	onSnapPointChange,
}: UseTimelineResizeProps) {
	const editor = useEditor();
	const isShiftHeldRef = useSnapSuspendKey();
	const snappingEnabled = useTimelineStore((state) => state.snappingEnabled);

	const config: ResizeConfig = {
		zoomLevel,
		snappingEnabled,
		isShiftHeld: () => isShiftHeldRef.current,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
		getActiveProjectFps: () => editor.project.getActive()?.settings.fps ?? null,
		getScrollLeft: () => tracksScrollRef?.current?.scrollLeft ?? 0,
		getViewportLeft: () => tracksScrollRef?.current?.getBoundingClientRect().left ?? 0,
		getRippleTrackId: () => (editor.command.isRippleEnabled ? editor.scenes.getActiveScene().tracks.main.id : null),
		// Read when a trim starts (live): this hook lives in the timeline shell, which no longer
		// re-renders on selection changes.
		get selectedElements() {
			return editor.selection.getSelectedElements();
		},
		discardPreview: () => editor.timeline.discardPreview(),
		previewElements: (updates) => {
			const tracks = editor.scenes.getActiveScene().tracks;
			const all = [tracks.main, ...tracks.overlay, ...tracks.audio];
			editor.timeline.previewElements({
				updates: updates.map(({ trackId, elementId, patch }) => {
					const element = all.find((track) => track.id === trackId)?.elements.find((e) => e.id === elementId);
					// Reuse the exact update-pipeline result (keyframes, beats, fades, and sliced speed-ramp
					// retime curves) so live preview matches commit, audio, marks, and export (EDIT-05).
					const applied = element
						? applyElementUpdate({ element, patch: patch as Partial<TimelineElement>, context: { tracks, trackId } })
						: undefined;
					const previewUpdates: Partial<TimelineElement> = applied
						? {
								...patch,
								trimStart: applied.trimStart,
								trimEnd: applied.trimEnd,
								startTime: applied.startTime,
								duration: applied.duration,
								animations: applied.animations,
								...("beats" in applied ? { beats: applied.beats } : {}),
								...(isRetimableElement(applied) && "retime" in patch ? { retime: applied.retime } : {}),
							}
						: (patch as Partial<TimelineElement>);
					return {
						trackId,
						elementId,
						updates: previewUpdates,
					};
				}),
			});
		},
		commitElements: (updates) =>
			editor.timeline.updateElements({
				updates: updates.map(({ trackId, elementId, patch }) => ({
					trackId,
					elementId,
					patch: patch as Partial<TimelineElement>,
				})),
			}),
		onSnapPointChange,
		// one rule for a click on a clip, edge or body (timeline/selection-click.ts)
		selectOnClick: (ref, additive, range = false) => clickSelect(editor, ref, { range, toggle: additive && !range }),
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(() => new ResizeController({ configRef }));

	// Rate stretch (timeline/retime): with the R tool on, the edge of a video or a sound changes the clip's speed
	// instead of trimming it; the end of the retime bar on a clip starts the same drag. Anything else (a photo, a title,
	// a locked track) is the trim it always was.
	const stretchHost: StretchHost = {
		editor,
		getZoomLevel: () => zoomLevel,
		getScrollLeft: () => tracksScrollRef?.current?.scrollLeft ?? 0,
		isSnapping: () => snappingEnabled && !isShiftHeldRef.current,
		onSnapPointChange,
		selectOnClick: config.selectOnClick,
	};
	const stretchHostRef = useCommittedRef(stretchHost);
	const [stretch] = useState(() => new RateStretchController(stretchHostRef));
	const [handleResizeStart] = useState(() => (params: Parameters<ResizeController["onResizeStart"]>[0]) => {
		if (rateStretchOn() && stretch.start(params)) return;
		controller.onResizeStart(params);
	});

	const [, rerender] = useReducer((n: number) => n + 1, 0);
	useEffect(() => controller.subscribe(rerender), [controller]);
	useEffect(() => stretch.subscribe(rerender), [stretch]);
	useEffect(() => mountStretchController(stretch), [stretch]);
	useEffect(() => () => stretch.destroy(), [stretch]);

	useEffect(() => {
		if (!controller.isResizing) return;
		return registerCanceller({ fn: () => controller.cancel() });
	}, [controller.isResizing, controller]);

	useEffect(() => () => controller.destroy(), [controller]);

	return {
		// a stretch scrolls the view at its edges as a trim does
		isResizing: controller.isResizing || stretch.isActive,
		handleResizeStart,
		getResizePointerX: () => (stretch.isActive ? stretch.getLastClientX() : controller.getLastClientX()),
	};
}

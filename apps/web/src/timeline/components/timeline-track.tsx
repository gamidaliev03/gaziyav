"use client";

import { Film01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { selectTrackClips } from "@/timeline/hooks/element/use-element-selection";
import { touchingEdges } from "@/timeline/trim/touching";
import { useLinkedItemIds } from "@/timeline/hooks/use-linked-items";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { t, useT } from "@/i18n";
import { LiteClip, TimelineElement, isLiteClipWidth, moveShiftedClips } from "./timeline-element";
import type { TimelineTrack } from "@/timeline";
import type { TimelineElement as TimelineElementType } from "@/timeline";
import { TIMELINE_LAYERS } from "./layers";
import type { ElementDragView } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { addMediaTime, type MediaTime } from "@/wasm";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";
import { TransitionCutMarkers } from "@/transitions/components/cut-markers";
import { cn } from "@/utils/ui";
import { RAMP_CLIPS_PER_FRAME, reportWaitingClips, useZoomRamp } from "@/timeline/zoom-ramp";
import { getLiveTimelineViewport } from "@/timeline/live-pps";
import { speedOff } from "@/timeline/speed-flags";
import { useTimelineStore } from "@/timeline/timeline-store";
import { getTimelineElementClassName } from "./theme";
import { DENSE_CLIP_PX, DENSE_MIN_CLIPS, type DenseRun, mergeDenseRuns } from "@/timeline/dense-runs";
import { queryElementsInWindow } from "@/timeline/windowing";

type ElementHandler = (params: {
	event: React.MouseEvent;
	element: TimelineElementType;
}) => void;

type ResizeHandler = (params: {
	event: React.MouseEvent;
	element: TimelineElementType;
	track: TimelineTrack;
	side: "left" | "right";
}) => void;

/** Horizontal pixel window of the timeline that should have mounted elements. */
export interface TimelineRenderWindow {
	startPx: number;
	endPx: number;
}

interface TimelineTrackContentProps {
	track: TimelineTrack;
	zoomLevel: number;
	dragView: ElementDragView;
	/** Stable handlers (the element passes itself; the track is looked up). */
	onResizeStart: ResizeHandler;
	onElementMouseDown: ElementHandler;
	onElementClick: ElementHandler;
	onTrackMouseDown?: (event: React.MouseEvent) => void;
	onTrackMouseUp?: (event: React.MouseEvent) => void;
	shouldIgnoreClick?: () => boolean;
	targetElementId?: string | null;
	selectedElementIds: ReadonlySet<string>;
	mediaById: ReadonlyMap<string, MediaAsset>;
	/** The repeated stretches of each clip (timeline/duplicate-sources.ts). */
	duplicateMarks: ReadonlyMap<string, { color: string; segments: Array<{ from: number; to: number }> }>;
	renderWindow: TimelineRenderWindow | null;
	/** The main track: its lane is a shade lighter, as in CapCut. */
	isMain?: boolean;
	/** True on the main track when the entire timeline has zero clips. */
	showEmptyPrompt?: boolean;
}

function TimelineTrackContentImpl({
	track,
	zoomLevel,
	dragView,
	onResizeStart,
	onElementMouseDown,
	onElementClick,
	onTrackMouseDown,
	onTrackMouseUp,
	shouldIgnoreClick,
	targetElementId = null,
	selectedElementIds,
	mediaById,
	duplicateMarks,
	renderWindow,
	isMain = false,
	showEmptyPrompt = false,
}: TimelineTrackContentProps) {
	const tr = useT();
	const dragging = dragView.kind === "dragging" ? dragView : null;
	// Clips a few pixels wide are drawn light (LiteClip, isLiteClipWidth); one that shrinks under that width becomes
	// light at once. While the zoom moves no clip becomes whole: one that is not whole yet — it was narrow, or it has
	// just come into the window — is drawn light until the zoom stops, then they become whole a few per frame
	// (zoom-ramp.ts). The clips drawn whole by the last commit, to know which those are:
	const ramp = useZoomRamp({ trackId: track.id, zoomLevel });
	const wholeIds = useRef<ReadonlySet<string> | null>(null);
	const liteOn = !speedOff("lite");
	const rampOn = liteOn && !speedOff("ramp");
	// Selected and dragged clips used to stay mounted wherever they were: ⌘A on a two-hour film mounted all 2 792
	// clips whole. A clip is mounted where it is drawn — a dragged one where the drag has it now.
	const keepOffscreen = speedOff("offscreen");
	const denseOn = !speedOff("dense");
	// An expanded clip (its keyframe lanes shown) is never drawn as part of a run.
	const expandedElementIds = useTimelineStore((s) => s.expandedElementIds);

	// The edges that lie on a cut: there the Select tool's trim zones meet at the cut (no strip of both, no roll).
	const touching = useMemo(() => touchingEdges(track.elements), [track.elements]);
	// What moves with the selected main clip (its sound, titles, captions): a quiet mark, not a second selection.
	const linkedIds = useLinkedItemIds();
	// Clips that only moved skipped their render (see moveShiftedClips): put them at their new start.
	// After the children's layout effects, so clips that did render already show it.
	useLayoutEffect(() => {
		moveShiftedClips(track.elements);
	}, [track.elements]);

	// What this row draws: the clips in the render window queried via O(log N + K) binary search on the
	// sorted interval index (a dragged one where the drag has it now), and the clips too narrow to have a
	// box together as runs of the track's colour (dense-runs.ts). A run takes no pointer events: a press
	// on it reaches the track (box select, deselect, seek), as a press on a clip that narrow always did;
	// box select works from the data, not the DOM.
	type Shown = { element: TimelineElementType; isSelected: boolean; dragTimeOffset: MediaTime | undefined; dragStartTime: MediaTime | undefined };
	let draggedStartTimes: Map<string, MediaTime> | undefined;
	if (dragging && dragging.memberTimeOffsets.size > 0) {
		draggedStartTimes = new Map();
		for (const [id, offset] of dragging.memberTimeOffsets) {
			draggedStartTimes.set(id, addMediaTime({ a: dragging.currentTime, b: offset }));
		}
	}
	let pinnedIds: Set<string> | undefined;
	if (keepOffscreen && (selectedElementIds.size > 0 || (draggedStartTimes && draggedStartTimes.size > 0))) {
		pinnedIds = new Set(selectedElementIds);
		if (draggedStartTimes) {
			for (const id of draggedStartTimes.keys()) pinnedIds.add(id);
		}
	}
	const visibleElements = queryElementsInWindow({
		elements: track.elements,
		zoomLevel,
		renderWindow,
		draggedStartTimes,
		pinnedIds,
	});
	let shown: Shown[] = new Array(visibleElements.length);
	for (let i = 0; i < visibleElements.length; i++) {
		const element = visibleElements[i];
		const isSelected = selectedElementIds.has(element.id);
		const dragTimeOffset = dragging?.memberTimeOffsets.get(element.id);
		const dragStartTime = draggedStartTimes?.get(element.id);
		shown[i] = { element, isSelected, dragTimeOffset, dragStartTime };
	}
	// Clips too narrow to have a box (under DENSE_CLIP_PX) are drawn as runs of the track's colour, on any track: they
	// showed nothing at all (a two-hour film zoomed to fit was an empty main track with its transitions' chips on it).
	// On a crowded track they are not mounted either — there the selected ones are runs of the selection colour.
	let runs: DenseRun[] = [];
	let selectedRuns: DenseRun[] = [];
	if (denseOn) {
		const crowded = shown.length > DENSE_MIN_CLIPS;
		const mounted: Shown[] = [];
		const spans: Array<{ left: number; right: number }> = [];
		const selectedSpans: Array<{ left: number; right: number }> = [];
		for (const item of shown) {
			const { element } = item;
			const width = timelineTimeToPixels({ time: element.duration, zoomLevel });
			// a dragged clip floats with the pointer: it is drawn as itself
			if (width >= DENSE_CLIP_PX || item.dragTimeOffset !== undefined) {
				mounted.push(item);
				continue;
			}
			const left = timelineTimeToPixels({ time: element.startTime, zoomLevel });
			spans.push({ left, right: left + width });
			if (!crowded || element.id === targetElementId || expandedElementIds.has(element.id)) mounted.push(item);
			else if (item.isSelected) selectedSpans.push({ left, right: left + width });
		}
		if (spans.length > 0) {
			shown = mounted;
			runs = mergeDenseRuns(spans);
			selectedRuns = mergeDenseRuns(selectedSpans);
		}
	}

	// Which of the clips are drawn light. `wholeIds` is null on this track's first draw (a project or a timeline just
	// opened): everything wide enough is whole at once, as at rest.
	const lightIds = new Set<string>();
	let stillWaiting = 0;
	if (liteOn) {
		const holdBack = rampOn && ramp.moving && wholeIds.current !== null;
		const waitingClips: Shown[] = [];
		for (const item of shown) {
			const { element } = item;
			if (expandedElementIds.has(element.id)) continue; // its keyframe lanes show whatever its width
			if (isLiteClipWidth({ element, zoomLevel })) lightIds.add(element.id);
			else if (holdBack && item.dragTimeOffset === undefined && !wholeIds.current?.has(element.id)) waitingClips.push(item);
		}
		if (waitingClips.length > 0) {
			let allowed = 0;
			if (ramp.ramping) {
				// the nearest to the middle of the view first
				const { left, width } = getLiveTimelineViewport();
				const middle = left + width / 2;
				const distance = (item: Shown) =>
					Math.abs(timelineTimeToPixels({ time: item.element.startTime + item.element.duration / 2, zoomLevel }) - middle);
				waitingClips.sort((a, b) => distance(a) - distance(b));
				allowed = RAMP_CLIPS_PER_FRAME;
			}
			for (let index = allowed; index < waitingClips.length; index++) lightIds.add(waitingClips[index].element.id);
			stillWaiting = Math.max(0, waitingClips.length - allowed);
		}
	}
	// After every commit: which clips are whole now, and how many still wait (the ramp goes on while any track has some).
	useLayoutEffect(() => {
		const whole = new Set<string>();
		for (const item of shown) if (!lightIds.has(item.element.id)) whole.add(item.element.id);
		wholeIds.current = whole;
		reportWaitingClips(track.id, stillWaiting);
	});

	const localizedTrackName = tr(track.name);

	return (
		// Each row is a lane (design review 05.11: clips floated on one flat black): a faint band, the main one lighter, and
		// a hairline under it drawn as its own layer under the clips, so no clip loses a pixel of height to a border.
		<div className={cn("relative size-full", isMain ? "bg-foreground/[0.035]" : "bg-foreground/[0.015]")}>
			<div aria-hidden className="bg-foreground/5 pointer-events-none absolute inset-x-0 bottom-0 h-px" />
			{/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- spatial gesture surface; the sticky track-select button handles keyboard & direct track selection, this <div> forwards background clicks for box-select / deselect. */}
			<div
				className="relative h-full min-w-full"
				style={{ zIndex: TIMELINE_LAYERS.trackContent }}
				onMouseUp={(event) => {
					if (event.target !== event.currentTarget) return;
					if (shouldIgnoreClick?.()) return;
					onTrackMouseUp?.(event);
				}}
				onMouseDown={(event) => {
					if (event.target !== event.currentTarget) return;
					event.preventDefault();
					onTrackMouseDown?.(event);
				}}
			>
				{track.elements.length === 0 ? (
					// CapCut's empty main track: a dashed box, a film icon and a calm empty-timeline prompt when zero clips exist.
					<div className="text-muted-foreground border-muted/40 pointer-events-none flex size-full items-center gap-2.5 rounded-sm border border-dashed px-7 text-xs">
						<HugeiconsIcon icon={Film01Icon} className="size-4 shrink-0 opacity-75" aria-hidden />
						{showEmptyPrompt && (
							<span data-timeline-empty-prompt="" className="text-muted-foreground/80 truncate">
								{tr("Drop video, photos, or audio here — or open AI Studio")}
							</span>
						)}
					</div>
				) : (
					shown.map(({ element, isSelected, dragTimeOffset, dragStartTime }) => {
						const isBeingDragged = dragTimeOffset !== undefined;
						const dragOffsetY = dragging && isBeingDragged ? dragging.currentMouseY - dragging.startMouseY : undefined;
						const hasBeats = Boolean(element.beats && element.beats.length > 0);
						if (lightIds.has(element.id)) {
							return (
								<LiteClip
									key={element.id}
									element={element}
									trackId={track.id}
									track={track}
									touch={touching.get(element.id)}
									linked={linkedIds.has(element.id)}
									onResizeStart={onResizeStart}
									isSelected={isSelected}
									onElementMouseDown={onElementMouseDown}
									onElementClick={onElementClick}
									dragStartTime={dragStartTime}
									dragOffsetY={dragOffsetY}
									isDropTarget={element.id === targetElementId}
									duplicate={duplicateMarks.get(element.id)}
									zoomLevel={hasBeats ? zoomLevel : undefined}
									renderWindow={hasBeats ? renderWindow : undefined}
								/>
							);
						}
						return (
							<TimelineElement
								key={element.id}
								element={element}
								track={track}
								touch={touching.get(element.id)}
								linked={linkedIds.has(element.id)}
								zoomLevel={zoomLevel}
								isSelected={isSelected}
								onResizeStart={onResizeStart}
								onElementMouseDown={onElementMouseDown}
								onElementClick={onElementClick}
								mediaAsset={
									"mediaId" in element && typeof element.mediaId === "string"
										? (mediaById.get(element.mediaId) ?? null)
										: null
								}
								duplicate={duplicateMarks.get(element.id)}
								dragStartTime={dragStartTime}
								dragOffsetY={dragOffsetY}
								isDropTarget={element.id === targetElementId}
								renderWindow={hasBeats ? renderWindow : undefined}
							/>
						);
					})
				)}
				{runs.map((run, index) => (
					<div
						// biome-ignore lint/suspicious/noArrayIndexKey: runs are redrawn whole on every change; a kept node only gets a new place
						key={`dense:${index}`}
						data-dense-clips={run.count}
						aria-hidden
						className={cn("pointer-events-none absolute inset-y-0 rounded-[1px]", getTimelineElementClassName({ type: track.type }))}
						style={{ left: run.left, width: Math.max(1, run.right - run.left) }}
					/>
				))}
				{selectedRuns.map((run, index) => (
					<div
						// biome-ignore lint/suspicious/noArrayIndexKey: as the runs above
						key={`dense-selected:${index}`}
						data-dense-selected={run.count}
						aria-hidden
						// A selected clip that narrow showed as its 1.5 px ring on each side of no box: a 3 px bar of the ring's colour.
						className="bg-primary pointer-events-none absolute inset-y-0 rounded-[1px]"
						style={{ left: run.left, width: Math.max(3, run.right - run.left) }}
					/>
				))}
				{track.type === "video" && !dragging && (
					<TransitionCutMarkers
						track={track}
						zoomLevel={zoomLevel}
						renderWindow={renderWindow}
					/>
				)}
				{/* 🔒 locked track (CapCut): hatched, and its clips take no clicks, drags or trims. */}
				{track.locked && (
					<div
						data-track-locked
						aria-hidden
						className="absolute inset-0 z-30 cursor-not-allowed rounded-sm bg-[repeating-linear-gradient(135deg,rgba(0,0,0,0.38)_0,rgba(0,0,0,0.38)_4px,transparent_4px,transparent_9px)]"
						onMouseDown={(event) => {
							event.preventDefault();
							event.stopPropagation();
							// blind3 F2: a click here selects nothing AND clears the selection, so Delete never removes a clip the
							// editor is not looking at; one quiet line says why.
							if (event.button !== 0) return;
							EditorCore.getInstance().selection.clearSelection();
							toast(t("Track locked"), { id: "track-locked", duration: 1400 });
						}}
						onClick={(event) => event.stopPropagation()}
						onDoubleClick={(event) => event.stopPropagation()}
					/>
				)}
			</div>
			{/* Sticky left-edge track-select control inside [data-timeline-tracks-scroll]: always on-screen, never covered by clips, and cleanly clickable/keyboard-focusable. */}
			<div className="pointer-events-none absolute inset-0" style={{ zIndex: TIMELINE_LAYERS.trackContent + 1 }}>
				<button
					type="button"
					className="hover:bg-primary/35 focus-visible:bg-primary/50 focus-visible:outline-ring pointer-events-auto sticky top-0 left-0 block h-full w-1 cursor-pointer appearance-none border-0 bg-transparent p-0 outline-none focus-visible:w-2 focus-visible:outline-2 focus-visible:outline-dashed focus-visible:-outline-offset-2 disabled:pointer-events-none"
					aria-label={tr("Select clips on {track}", { track: localizedTrackName })}
					data-timeline-track-select
					data-allow-small=""
					disabled={track.locked || track.elements.length === 0}
					onKeyDown={(event) => {
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						if (!event.repeat) selectTrackClips(EditorCore.getInstance(), track, event.metaKey || event.ctrlKey || event.shiftKey);
					}}
					onClick={(event) => {
						event.stopPropagation();
						selectTrackClips(EditorCore.getInstance(), track, event.metaKey || event.ctrlKey || event.shiftKey);
					}}
				/>
			</div>
		</div>
	);
}

export const TimelineTrackContent = memo(TimelineTrackContentImpl);

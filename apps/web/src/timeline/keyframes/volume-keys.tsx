"use client";

/**
 * The volume line of a clip whose volume has keys (an audio clip, the sound strip of a video clip): the line bends
 * through its points, as Final Cut's and Premiere's. Drag a point (up / down: its level; sideways: its time, frames and
 * the playhead; ⇧ freely), ⌥-drag copies it, ⌥-click on the line adds a point with the level the line has there, a
 * drag on the line between two points moves both up or down, double-click a point puts the playhead on it,
 * right-click it for its interpolation, ⌫ removes the selected points. Every change is one ⌘Z.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { getScalarChannelValueAtTime } from "@/animation/interpolation";
import type { SelectedKeyframeRef } from "@/animation/types";
import { EditorCore } from "@/core";
import { useKeyframeSelection } from "@/timeline/hooks/element/use-keyframe-selection";
import { getLinePosFromDb } from "@/timeline/audio-display";
import { VOLUME_DB_MIN } from "@/timeline/audio-constants";
import type { AudioCapableElement } from "@/timeline/audio-state";
import { cn } from "@/utils/ui";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { addKeyAt, selectForPress, startKeyDrag } from "./drag";
import { DIAMOND_HIT_PX, laneScaleFor, scalarChannelOf } from "./geometry";

export const VOLUME_LINE_HINT = "Drag to adjust clip volume · ⌥-click adds a keyframe";

const VOLUME_SCALE = laneScaleFor({ path: "volume", channel: null });

function committed(trackId: string, elementId: string) {
	return EditorCore.getInstance().timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element ?? null;
}

/** ⌥-click on the flat volume line of a clip without volume keys: its first point. */
export function addVolumeKeyFromPointer({
	trackId,
	element,
	clientX,
	rect,
	free,
}: {
	trackId: string;
	element: AudioCapableElement;
	clientX: number;
	rect: DOMRect;
	free: boolean;
}): void {
	const fresh = committed(trackId, element.id);
	if (!fresh || rect.width <= 0 || element.duration <= 0) return;
	const pps = rect.width / (element.duration / TICKS_PER_SECOND);
	const local = ((clientX - rect.left) / rect.width) * element.duration;
	addKeyAt({ trackId, element: fresh, path: "volume", local, pps, free });
}

export function VolumeKeyLine({
	element,
	trackId,
	samples,
	hitAreaPx,
}: {
	element: AudioCapableElement;
	trackId: string;
	/** The gain over the clip (volume × fades × dips): the line shows what is heard. */
	samples?: readonly number[];
	hitAreaPx: number;
}) {
	const boxRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ w: 0, h: 0 });
	const { isKeyframeSelected } = useKeyframeSelection();
	useLayoutEffect(() => {
		const node = boxRef.current;
		if (!node) return;
		const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);

	const channel = scalarChannelOf(element.animations, "volume");
	const keys = channel?.keys ?? [];
	const duration = Math.max(1, element.duration);
	const { w, h } = size;
	const toX = (ticks: number) => (ticks / duration) * w;
	const yOf = (db: number) => (getLinePosFromDb({ db }) / 100) * h;
	const pps = w / (duration / TICKS_PER_SECOND);

	let points = "";
	if (w > 0 && h > 0) {
		if (samples && samples.length > 1) {
			points = samples
				.map((gain, i) => `${(((i + 0.5) / samples.length) * w).toFixed(1)},${yOf(gain > 0 ? 20 * Math.log10(gain) : VOLUME_DB_MIN).toFixed(1)}`)
				.join(" ");
		} else if (channel) {
			const n = Math.max(2, Math.min(400, Math.round(w / 3)));
			points = Array.from({ length: n + 1 }, (_, i) => {
				const t = (i / n) * duration;
				return `${((i / n) * w).toFixed(1)},${yOf(getScalarChannelValueAtTime({ channel, time: t, fallbackValue: keys[0]?.value ?? 0 })).toFixed(1)}`;
			}).join(" ");
		}
	}

	const refOf = (keyframeId: string): SelectedKeyframeRef => ({ trackId, elementId: element.id, propertyPath: "volume", keyframeId });

	const dragKeys = (event: React.PointerEvent, keys: SelectedKeyframeRef[], grabbed: SelectedKeyframeRef, axis?: "value", onClick?: () => void) => {
		const fresh = committed(trackId, element.id);
		if (!fresh) return;
		startKeyDrag({
			trackId,
			element: fresh,
			keys: keys.map((key) => ({ propertyPath: key.propertyPath, keyframeId: key.keyframeId })),
			grabbed: { propertyPath: grabbed.propertyPath, keyframeId: grabbed.keyframeId },
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			scrollContainer: event.currentTarget.closest<HTMLElement>("[data-timeline-tracks-scroll]"),
			initialFine: event.shiftKey,
			pps,
			copy: event.altKey && axis === undefined,
			scaleOf: (path) => (path === "volume" ? VOLUME_SCALE : null),
			axis,
			// the point follows the pointer at half the strip's height per full travel, as the plain line does
			valueTravelPx: Math.max(24, h * 2),
			onClick,
		});
	};

	const pressPoint = (event: React.PointerEvent, keyframeId: string) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const ref = refOf(keyframeId);
		const picked = selectForPress({ ref, additive: event.shiftKey || event.metaKey });
		dragKeys(event, picked.keys, ref, undefined, picked.onClick);
	};

	const pressLine = (event: React.PointerEvent) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const rect = boxRef.current?.getBoundingClientRect();
		if (!rect || keys.length === 0) return;
		if (event.altKey) {
			addVolumeKeyFromPointer({ trackId, element, clientX: event.clientX, rect, free: event.shiftKey });
			return;
		}
		// between two points: both move up or down together (before the first or after the last: that one)
		const at = ((event.clientX - rect.left) / Math.max(1, rect.width)) * duration;
		const after = keys.findIndex((key) => key.time > at);
		const pair = after === -1 ? [keys[keys.length - 1]] : after === 0 ? [keys[0]] : [keys[after - 1], keys[after]];
		const refs = pair.map((key) => refOf(key.id));
		const ed = EditorCore.getInstance();
		if (!ed.selection.getSelectedElements().some((ref) => ref.elementId === element.id)) {
			ed.selection.setSelectedElements({ elements: [{ trackId, elementId: element.id }] });
		}
		ed.selection.setSelectedKeyframes({ keyframes: refs });
		dragKeys(event, refs, refs[0], "value");
	};

	const seekTo = (event: React.MouseEvent, keyframeId: string) => {
		event.stopPropagation();
		const key = keys.find((candidate) => candidate.id === keyframeId);
		if (key) EditorCore.getInstance().playback.seek({ time: mediaTime({ ticks: element.startTime + key.time }) });
	};

	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	const pointSize = Math.min(DIAMOND_HIT_PX, Math.max(12, h));

	return (
		<div ref={boxRef} className="pointer-events-none absolute inset-0" data-volume-keys={element.id}>
			{points && (
				<svg aria-hidden={false} className="pointer-events-none absolute inset-0 overflow-visible" width={w} height={h}>
					<polyline points={points} fill="none" className="stroke-white/75" strokeWidth={1.5} data-volume-curve="" />
					<polyline
						points={points}
						fill="none"
						stroke="transparent"
						strokeWidth={hitAreaPx}
						className="cursor-ns-resize"
						style={{ pointerEvents: "stroke" }}
						data-volume-line=""
						onPointerDown={pressLine}
						onMouseDown={stop}
						onClick={stop}
						onDoubleClick={stop}
					>
						<title>{VOLUME_LINE_HINT}</title>
					</polyline>
				</svg>
			)}
			{w > 0 &&
				keys.map((key) => {
					const ref = refOf(key.id);
					const selected = isKeyframeSelected({ keyframe: ref });
					return (
						<span
							key={key.id}
							data-kf-volume-key={key.id}
							data-keyframe-refs={JSON.stringify([ref])}
							data-selected={selected ? "" : undefined}
							className="group/kf pointer-events-auto absolute z-[3] flex -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center active:cursor-grabbing"
							style={{ left: toX(key.time), top: yOf(key.value), width: pointSize, height: pointSize }}
							onPointerDown={(event) => pressPoint(event, key.id)}
							onMouseDown={stop}
							onClick={stop}
							onDoubleClick={(event) => seekTo(event, key.id)}
						>
							<span
								aria-hidden
								className={cn(
									"block size-1.5 rotate-45 rounded-[1px] ring-1",
									selected ? "bg-primary ring-white" : "bg-white ring-black/50 group-hover/kf:ring-black/80",
								)}
							/>
						</span>
					);
				})}
		</div>
	);
}

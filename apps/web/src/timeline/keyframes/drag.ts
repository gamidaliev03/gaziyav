/**
 * The pointer gestures on keys (a lane's ◆, a point of the volume line, a Bezier handle). Every gesture previews on the
 * clip (the player and the inspector follow it live) and lands as ONE undo step when the button is let go; Esc puts it
 * back. Snapping: frames and the playhead; ⇧ moves freely (no snapping in time, a fifth as fast in value).
 */
import { resolveAnimationPathValueAtTime } from "@/animation";
import type { AnimationPath, SelectedKeyframeRef } from "@/animation/types";
import { EditorCore } from "@/core";
import { registerCanceller } from "@/editor/cancel-interaction";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { clampKeyGroupDelta } from "@/timeline/controllers/keyframe-drag-controller";
import type { TimelineElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { t } from "@/i18n";
import { mediaTime, roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";
import { type KeyRef, moveKeys, setKeyHandle, toSelectedRefs } from "./edit";
import { draggedValue, type LaneScale, SNAP_PX, VALUE_TRAVEL_PX, yToValue } from "./geometry";
import { useKeyframeLanesStore } from "./lanes-store";

const DRAG_START_PX = 3;

function editor(): EditorCore {
	return EditorCore.getInstance();
}

/** A held key or tangent belongs to a single editing session/timeline, even if the next one has the same IDs. */
function watchGestureContext(ed: EditorCore, cancel: () => void): () => void {
	const snapshot = () => ({
		projectId: ed.project.getActiveOrNull()?.metadata.id ?? null,
		sessionRevision: ed.project.getSessionRevision(),
		sceneId: ed.scenes.getActiveSceneOrNull()?.id ?? null,
	});
	const origin = snapshot();
	const changed = () => {
		const next = snapshot();
		if (next.projectId !== origin.projectId || next.sessionRevision !== origin.sessionRevision || next.sceneId !== origin.sceneId) cancel();
	};
	const stopProject = ed.project.subscribe(changed);
	const stopScenes = ed.scenes.subscribe(changed);
	return () => { stopProject(); stopScenes(); };
}

/** Local ticks on the frame grid of the timeline, and on the playhead when it is within SNAP_PX. */
export function snapLocalTime({
	element,
	local,
	pps,
	free,
}: {
	element: TimelineElement;
	local: number;
	pps: number;
	free: boolean;
}): number {
	if (free) return Math.round(local);
	const ed = editor();
	const playhead = ed.playback.getCurrentTime() - element.startTime;
	if (Math.abs(local - playhead) * (pps / TICKS_PER_SECOND) <= SNAP_PX) return playhead;
	const fps = ed.project.getActive()?.settings.fps;
	if (!fps) return Math.round(local);
	// whole ticks only: the frame grid (wasm) refuses a fraction — an ⌥-click between two ticks added nothing (build 9)
	return roundFrameTicks({ ticks: Math.round(element.startTime + local), fps }) - element.startTime;
}

// ───────────────────────── the value under the pointer ─────────────────────────

let tip: HTMLDivElement | null = null;

/** The small label beside the pointer while a key is dragged (its time or value). */
export function showDragTip(x: number, y: number, text: string | null): void {
	if (typeof document === "undefined") return;
	if (!text) {
		tip?.remove();
		tip = null;
		return;
	}
	if (!tip) {
		tip = document.createElement("div");
		tip.setAttribute("data-keyframe-drag-tip", "");
		tip.className =
			"bg-popover text-popover-foreground pointer-events-none fixed z-[400] rounded-md border px-2 py-1 text-[11px] tabular-nums shadow-md whitespace-nowrap";
		document.body.appendChild(tip);
	}
	tip.textContent = text;
	tip.style.left = `${x + 12}px`;
	tip.style.top = `${y - 28}px`;
}

export function formatKeyValue(path: AnimationPath, value: number): string {
	if (path === "volume") return t("{n} dB", { n: value.toFixed(1) });
	if (path === "opacity") return `${Math.round(value * 100)} %`;
	if (path === "transform.rotate") return `${value.toFixed(1)}°`;
	if (path.startsWith("transform.scale")) return `${Math.round(value * 100)} %`;
	return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2);
}

function formatSeconds(ticks: number): string {
	return t("{s} s", { s: (ticks / TICKS_PER_SECOND).toFixed(2) });
}

// ───────────────────────── moving keys ─────────────────────────

export interface KeyDragSpec {
	trackId: string;
	/** The clip as it is when the press lands (the keys move from here). */
	element: TimelineElement;
	/** The keys that move (one clip); the grabbed one leads the snapping. */
	keys: KeyRef[];
	grabbed: KeyRef;
	pointerId: number;
	startX: number;
	startY: number;
	/** The actual tracks viewport that owns this gesture's horizontal content position. */
	scrollContainer?: HTMLElement | null;
	initialFine?: boolean;
	/** Timeline pixels per second at the current zoom. */
	pps: number;
	/** ⌥: the keys stay and copies move. */
	copy: boolean;
	/** The value scale of each lane a key is on (null: the lane moves its keys in time only). */
	scaleOf: (path: AnimationPath) => LaneScale | null;
	/** "time" or "value" only (a segment of the volume line moves up and down); default: the first direction. */
	axis?: "time" | "value";
	/** Pixels of vertical travel for the whole scale (default VALUE_TRAVEL_PX): the volume line follows its own height. */
	valueTravelPx?: number;
	/** A press that never became a drag (a click). */
	onClick?: (event: PointerEvent) => void;
	/** The gesture is over (committed, cancelled or a click). */
	onEnd?: () => void;
}

export function startKeyDrag(spec: KeyDragSpec): void {
	const ed = editor();
	const base = spec.element.animations;
	const grabbedKey = spec.element.animations?.[spec.grabbed.propertyPath]
		? keyTimeValue(spec.element, spec.grabbed)
		: null;
	const times = spec.keys.map((ref) => keyTimeValue(spec.element, ref)?.time ?? 0);
	let axis: "time" | "value" | null = spec.axis ?? null;
	let active = false;
	let changed = false;
	let moved: KeyRef[] = spec.keys;
	const scroller = spec.scrollContainer;
	const startScroll = scroller?.scrollLeft ?? 0;
	type PointerPosition = { x: number; y: number; fine: boolean };
	let lastPointer: PointerPosition = { x: spec.startX, y: spec.startY, fine: spec.initialFine ?? false };
	let lastPosition: PointerPosition | null = null;
	let ended = false;

	const update = ({ x, y, fine }: PointerPosition) => {
		// Horizontal key time follows the content under the held pointer; vertical
		// value travel remains relative to the press, independent of scrolling.
		const contentX = x + (axis === "value" ? 0 : (scroller?.scrollLeft ?? startScroll) - startScroll);
		const dx = contentX - spec.startX;
		const dy = y - spec.startY;
		if (!active) {
			if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_START_PX) return;
			active = true;
			const canValue = spec.keys.some((ref) => spec.scaleOf(ref.propertyPath) !== null);
			axis = axis ?? (!spec.copy && canValue && Math.abs(dy) > Math.abs(dx) ? "value" : "time");
		}
		if (lastPosition?.x === contentX && lastPosition.y === y && lastPosition.fine === fine) return;
		lastPosition = { x: contentX, y, fine };
		let dt = 0;
		if (axis === "time" && dx !== 0 && grabbedKey) {
			const target = grabbedKey.time + (dx / spec.pps) * TICKS_PER_SECOND;
			const snapped = snapLocalTime({ element: spec.element, local: target, pps: spec.pps, free: fine });
			dt = clampKeyGroupDelta({ deltaTicks: snapped - grabbedKey.time, times, duration: spec.element.duration });
		}
		const dyScaled = spec.valueTravelPx ? (dy * VALUE_TRAVEL_PX) / spec.valueTravelPx : dy;
		changed = dt !== 0 || (axis === "value" && dy !== 0);
		const result = changed ? moveKeys({
			animations: base,
			keys: spec.keys,
			dt,
			duration: spec.element.duration,
			copy: spec.copy,
			valueFor:
				axis === "value"
					? (path, value) => {
							const scale = spec.scaleOf(path);
							return scale ? draggedValue(scale, value, dyScaled, fine) : value;
						}
					: undefined,
		}) : { animations: base, moved: spec.keys };
		moved = result.moved;
		ed.timeline.previewElements({
			updates: [{ trackId: spec.trackId, elementId: spec.element.id, updates: { animations: result.animations } }],
		});
		if (axis === "time" && grabbedKey) showDragTip(x, y, formatSeconds(grabbedKey.time + dt));
		else if (axis === "value" && grabbedKey && typeof grabbedKey.value === "number") {
			const scale = spec.scaleOf(spec.grabbed.propertyPath);
			if (scale) showDragTip(x, y, formatKeyValue(spec.grabbed.propertyPath, draggedValue(scale, grabbedKey.value, dyScaled, fine)));
		}
	};

	const move = (event: PointerEvent) => {
		if (event.pointerId !== spec.pointerId) return;
		lastPointer = { x: event.clientX, y: event.clientY, fine: event.shiftKey };
		update(lastPointer);
		if (active) event.preventDefault();
	};
	const onScroll = () => {
		if (!ended && axis !== "value") update(lastPointer);
	};
	const finish = (commit: boolean, event?: PointerEvent) => {
		if (ended) return;
		ended = true;
		stopContext();
		window.removeEventListener("pointermove", move, true);
		window.removeEventListener("pointerup", up, true);
		window.removeEventListener("pointercancel", cancelPointer, true);
		window.removeEventListener("blur", cancel);
		scroller?.removeEventListener("scroll", onScroll);
		unregister();
		showDragTip(0, 0, null);
		if (!active) {
			if (commit && event) spec.onClick?.(event);
			spec.onEnd?.();
			return;
		}
		if (commit && changed) {
			ed.timeline.commitPreview();
			ed.selection.setSelectedKeyframes({ keyframes: toSelectedRefs(spec.trackId, spec.element.id, moved) });
		} else {
			ed.timeline.discardPreview();
		}
		spec.onEnd?.();
	};
	const up = (event: PointerEvent) => {
		if (event.pointerId !== spec.pointerId) return;
		move(event);
		finish(true, event);
	};
	const cancel = () => finish(false);
	const cancelPointer = (event: PointerEvent) => {
		if (event.pointerId === spec.pointerId) cancel();
	};
	const unregister = registerCanceller({ fn: cancel });
	const stopContext = watchGestureContext(ed, cancel);
	window.addEventListener("pointermove", move, true);
	window.addEventListener("pointerup", up, true);
	window.addEventListener("pointercancel", cancelPointer, true);
	window.addEventListener("blur", cancel);
	scroller?.addEventListener("scroll", onScroll, { passive: true });
}

function keyTimeValue(element: TimelineElement, ref: KeyRef): { time: number; value: unknown } | null {
	const data = element.animations?.[ref.propertyPath];
	if (!data) return null;
	const channels = Array.isArray((data as { keys?: unknown }).keys)
		? [data as { keys: Array<{ id: string; time: number; value: unknown }> }]
		: Object.values(data as Record<string, { keys: Array<{ id: string; time: number; value: unknown }> } | undefined>).filter(
				(channel): channel is { keys: Array<{ id: string; time: number; value: unknown }> } => !!channel,
			);
	for (const channel of channels) {
		const key = channel.keys.find((candidate) => candidate.id === ref.keyframeId);
		if (key) return { time: key.time, value: key.value };
	}
	return null;
}

/**
 * A press on a key: what it selects and which keys of its clip then move. ⇧ / ⌘ add an unselected key to the
 * selection; on a selected key they take it out only when the press stays a click (a ⇧-drag of the selection moves it
 * freely). A plain click on one of several selected keys keeps just it. The clip becomes the selected clip, so the
 * inspector shows the key's parameter. `onClick` is what a press that never became a drag does.
 */
export function selectForPress({
	ref,
	additive,
}: {
	ref: SelectedKeyframeRef;
	additive: boolean;
}): { keys: SelectedKeyframeRef[]; onClick: () => void } {
	const ed = editor();
	const same = (a: SelectedKeyframeRef) => a.elementId === ref.elementId && a.propertyPath === ref.propertyPath && a.keyframeId === ref.keyframeId;
	const selected = ed.selection.getSelectedKeyframes();
	const wasSelected = selected.some(same);
	const keys = wasSelected ? selected : additive ? [...selected, ref] : [ref];
	if (!ed.selection.getSelectedElements().some((element) => element.elementId === ref.elementId)) {
		ed.selection.setSelectedElements({ elements: [{ trackId: ref.trackId, elementId: ref.elementId }] });
	}
	ed.selection.setSelectedKeyframes({ keyframes: keys, anchorKeyframe: ref });
	useKeyframeLanesStore.getState().setFocus({ trackId: ref.trackId, elementId: ref.elementId, propertyPath: ref.propertyPath });
	const onClick = () => {
		if (!wasSelected) return;
		if (additive) ed.selection.setSelectedKeyframes({ keyframes: keys.filter((key) => !same(key)) });
		else if (keys.length > 1) ed.selection.setSelectedKeyframes({ keyframes: [ref], anchorKeyframe: ref });
	};
	return { keys: keys.filter((key) => key.elementId === ref.elementId), onClick };
}

// ───────────────────────── a Bezier handle ─────────────────────────

export function startHandleDrag({
	trackId,
	element,
	path,
	keyframeId,
	pointerId,
	startX,
	startY,
	side,
	lane,
	scale,
	pps,
	keyTime,
	keyValue,
}: {
	trackId: string;
	element: TimelineElement;
	path: AnimationPath;
	keyframeId: string;
	pointerId: number;
	startX: number;
	startY: number;
	side: "left" | "right";
	/** The lane's box: the handle follows the pointer in it. */
	lane: HTMLElement;
	scale: LaneScale;
	pps: number;
	keyTime: number;
	keyValue: number;
}): void {
	const ed = editor();
	const base = element.animations;
	let changed = false;
	let ended = false;
	const move = (event: PointerEvent) => {
		if (event.pointerId !== pointerId) return;
		if (!changed && event.clientX === startX && event.clientY === startY) return;
		event.preventDefault();
		const rect = lane.getBoundingClientRect();
		const keyX = (keyTime / TICKS_PER_SECOND) * pps;
		const dt = ((event.clientX - rect.left - keyX) / pps) * TICKS_PER_SECOND;
		const value = yToValue({ ...scale, floor: undefined, ceiling: undefined, fitted: true }, event.clientY - rect.top, rect.height);
		const animations = setKeyHandle({ animations: base, path, keyframeId, side, handle: { dt, dv: value - keyValue }, broken: event.altKey });
		changed = true;
		ed.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { animations } }] });
	};
	const finish = (commit: boolean) => {
		if (ended) return;
		ended = true;
		stopContext();
		window.removeEventListener("pointermove", move, true);
		window.removeEventListener("pointerup", up, true);
		window.removeEventListener("pointercancel", cancelPointer, true);
		window.removeEventListener("blur", cancel);
		unregister();
		if (commit && changed) ed.timeline.commitPreview();
		else if (changed) ed.timeline.discardPreview();
	};
	const up = (event: PointerEvent) => {
		if (event.pointerId !== pointerId) return;
		move(event);
		finish(true);
	};
	const cancel = () => finish(false);
	const cancelPointer = (event: PointerEvent) => {
		if (event.pointerId === pointerId) cancel();
	};
	const unregister = registerCanceller({ fn: cancel });
	const stopContext = watchGestureContext(ed, cancel);
	window.addEventListener("pointermove", move, true);
	window.addEventListener("pointerup", up, true);
	window.addEventListener("pointercancel", cancelPointer, true);
	window.addEventListener("blur", cancel);
}

// ───────────────────────── adding a key ─────────────────────────

/**
 * ⌥-click: a key of `path` at `local` (snapped to the frame and the playhead) with the value the curve has there —
 * the clip's own value when the parameter has no keys yet. One undo step; the new key is selected.
 */
export function addKeyAt({
	trackId,
	element,
	path,
	local,
	pps,
	free = false,
}: {
	trackId: string;
	element: TimelineElement;
	path: AnimationPath;
	local: number;
	pps: number;
	free?: boolean;
}): SelectedKeyframeRef | null {
	const ed = editor();
	const target = resolveAnimationTarget({ element, path });
	const baseValue = target?.getBaseValue();
	if (baseValue === null || baseValue === undefined) return null;
	const at = Math.min(element.duration, Math.max(0, snapLocalTime({ element, local, pps, free })));
	const value =
		typeof baseValue === "number"
			? resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: path, localTime: at, fallbackValue: baseValue })
			: typeof baseValue === "string"
				? resolveAnimationPathValueAtTime({ animations: element.animations, propertyPath: path, localTime: at, fallbackValue: baseValue })
				: baseValue;
	const keyframeId = generateUUID();
	ed.timeline.upsertKeyframes({
		keyframes: [{ trackId, elementId: element.id, propertyPath: path, time: mediaTime({ ticks: Math.round(at) }), value, keyframeId }],
	});
	// a key already on that frame was given the value instead: select whichever key is there now
	const after = ed.timeline.getElementsWithTracks({ elements: [{ trackId, elementId: element.id }] })[0]?.element;
	const landed = after ? keyAtTime(after, path, Math.round(at)) : null;
	const ref = { trackId, elementId: element.id, propertyPath: path, keyframeId: landed ?? keyframeId };
	ed.selection.setSelectedKeyframes({ keyframes: [ref] });
	useKeyframeLanesStore.getState().setFocus({ trackId, elementId: element.id, propertyPath: path });
	return ref;
}

function keyAtTime(element: TimelineElement, path: AnimationPath, at: number): string | null {
	const data = element.animations?.[path] as { keys?: Array<{ id: string; time: number }> } | Record<string, { keys: Array<{ id: string; time: number }> }> | undefined;
	if (!data) return null;
	const keys = Array.isArray((data as { keys?: unknown }).keys)
		? (data as { keys: Array<{ id: string; time: number }> }).keys
		: Object.values(data as Record<string, { keys: Array<{ id: string; time: number }> }>)[0]?.keys ?? [];
	return keys.find((key) => key.time === at)?.id ?? null;
}

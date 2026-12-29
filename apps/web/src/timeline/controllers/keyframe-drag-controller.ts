import type { MouseEvent as ReactMouseEvent } from "react";
import type { FrameRate } from "opencut-wasm";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import {
	addMediaTime,
	clampMediaTime,
	type MediaTime,
	mediaTime,
	roundFrameTicks,
	snapSeekMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { timelineTimeToSnappedPixels } from "@/timeline";
import { getKeyframeById } from "@/animation";
import { RetimeKeyframeCommand } from "@/commands/timeline/element/keyframes/retime-keyframe";
import { BatchCommand } from "@/commands";
import type { SelectedKeyframeRef } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import type { Command } from "@/commands/base-command";

// --- Session ---

interface PendingSession {
	kind: "pending";
	keyframeRefs: SelectedKeyframeRef[];
	startMouseX: number;
	selectOnDrag?: SelectedKeyframeRef[];
}

interface ActiveSession {
	kind: "active";
	keyframeRefs: SelectedKeyframeRef[];
	startMouseX: number;
	times: number[];
	deltaTicks: number;
}

type Session = { kind: "idle" } | PendingSession | ActiveSession;

// --- Group moves ---

/**
 * How far the dragged keys can move together: the whole group stops at the clip's edges. Each key clamped on its
 * own made every key dragged past an edge land on the edge, where all but one were replaced.
 */
export function clampKeyGroupDelta({
	deltaTicks,
	times,
	duration,
}: {
	deltaTicks: number;
	times: number[];
	duration: number;
}): number {
	if (times.length === 0) return deltaTicks;
	// Keys already past an edge (left beyond a trimmed end) don't push the group: it just can't go further out.
	const earliest = Math.min(0, -Math.min(...times));
	const latest = Math.max(0, duration - Math.max(...times));
	return Math.min(Math.max(deltaTicks, earliest), latest);
}

/**
 * The order to retime keys in: the leading key first, so a selected key never lands on a selected neighbour
 * that hasn't moved yet (a key moved onto another key's time replaces it; dragging two keys by their gap).
 */
export function orderKeysForMove<T extends { keyframe: { time: number } }>({
	moving,
	deltaTicks,
}: {
	moving: T[];
	deltaTicks: number;
}): T[] {
	return [...moving].sort((a, b) =>
		deltaTicks > 0 ? b.keyframe.time - a.keyframe.time : a.keyframe.time - b.keyframe.time,
	);
}

// --- Public state ---

/** Element- and property-scoped key for a dragged keyframe ref (EDIT-08). */
export function getKeyframeDragRefKey(ref: SelectedKeyframeRef): string {
	return `${ref.trackId}\u0000${ref.elementId}\u0000${ref.propertyPath}\u0000${ref.keyframeId}`;
}

export interface KeyframeDragState {
	isDragging: boolean;
	draggingKeyframeIds: Set<string>;
	/** Scoped keyframe keys (`trackId + elementId + propertyPath + keyframeId`) so drag highlights stay confined to one target clip (EDIT-08). */
	draggingKeyframeKeys: Set<string>;
	deltaTicks: number;
}

const IDLE_DRAG_STATE: KeyframeDragState = {
	isDragging: false,
	draggingKeyframeIds: new Set(),
	draggingKeyframeKeys: new Set(),
	deltaTicks: 0,
};

// --- Config ---

export interface KeyframeDragConfig {
	/** A keyframe gesture is owned by the project/session/timeline where it began. */
	context?: {
		getSnapshot: () => { projectId: string | null; sessionRevision: number; sceneId: string | null };
		subscribe: (listener: () => void) => () => void;
	};
	zoomLevel: number;
	getFps: () => FrameRate | null;
	element: TimelineElement;
	displayedStartTime: MediaTime;
	selectedKeyframes: SelectedKeyframeRef[];
	isKeyframeSelected: (args: { keyframe: SelectedKeyframeRef }) => boolean;
	setKeyframeSelection: (args: { keyframes: SelectedKeyframeRef[] }) => void;
	toggleKeyframeSelection: (args: {
		keyframes: SelectedKeyframeRef[];
		isMultiKey: boolean;
	}) => void;
	selectKeyframeRange: (args: {
		orderedKeyframes: SelectedKeyframeRef[];
		targetKeyframes: SelectedKeyframeRef[];
		isAdditive: boolean;
	}) => void;
	executeCommand: (command: Command) => void;
	seek: (args: { time: MediaTime }) => void;
	getTotalDuration: () => MediaTime;
}

export interface KeyframeDragConfigRef {
	readonly current: KeyframeDragConfig;
}

// --- Controller ---

export class KeyframeDragController {
	private session: Session = { kind: "idle" };
	// The release can still generate a click, including when a drag returns to its starting point.
	private didDrag = false;
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: KeyframeDragConfigRef;
	private unsubscribeContext: (() => void) | null = null;
	private scrollContainer: HTMLElement | null = null;
	private startScrollLeft = 0;
	private lastMouseX = 0;

	constructor(deps: { configRef: KeyframeDragConfigRef }) {
		this.configRef = deps.configRef;
		this.onKeyframeMouseDown = this.onKeyframeMouseDown.bind(this);
		this.onKeyframeClick = this.onKeyframeClick.bind(this);
		this.getVisualOffsetPx = this.getVisualOffsetPx.bind(this);
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
		this.handleScroll = this.handleScroll.bind(this);
		this.cancel = this.cancel.bind(this);
	}

	private get config(): KeyframeDragConfig {
		return this.configRef.current;
	}

	get isActive(): boolean {
		return this.session.kind !== "idle";
	}

	get keyframeDragState(): KeyframeDragState {
		if (this.session.kind !== "active") return IDLE_DRAG_STATE;
		const elementId = this.config.element.id;
		const ownRefs = this.session.keyframeRefs.filter(
			(kf) => kf.elementId === elementId,
		);
		if (ownRefs.length === 0) return IDLE_DRAG_STATE;
		return {
			isDragging: true,
			draggingKeyframeIds: new Set(ownRefs.map((kf) => kf.keyframeId)),
			draggingKeyframeKeys: new Set(ownRefs.map(getKeyframeDragRefKey)),
			deltaTicks: this.session.deltaTicks,
		};
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	cancel(): void {
		this.didDrag = this.session.kind !== "idle";
		this.finishSession();
	}

	destroy(): void {
		this.session = { kind: "idle" };
		this.deactivate();
		this.subscribers.clear();
	}

	onKeyframeMouseDown({
		event,
		keyframes,
	}: {
		event: ReactMouseEvent;
		keyframes: SelectedKeyframeRef[];
	}): void {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();

		this.didDrag = false;
		// The compact diamond belongs to its own timeline viewport. Horizontal
		// trackpad/wheel movement changes the content position even at fixed clientX.
		this.scrollContainer?.removeEventListener("scroll", this.handleScroll);
		this.scrollContainer = event.currentTarget?.closest<HTMLElement>("[data-timeline-tracks-scroll]") ?? null;
		this.startScrollLeft = this.scrollContainer?.scrollLeft ?? 0;
		this.lastMouseX = event.clientX;

		const anySelected = keyframes.some((kf) =>
			this.config.isKeyframeSelected({ keyframe: kf }),
		);
		const isModifierKey = event.shiftKey || event.metaKey || event.ctrlKey;

		if (!anySelected && !isModifierKey) {
			this.config.setKeyframeSelection({ keyframes });
		}

		this.session = {
			kind: "pending",
			keyframeRefs: anySelected ? this.config.selectedKeyframes : keyframes,
			startMouseX: event.clientX,
			selectOnDrag: !anySelected && isModifierKey ? [...this.config.selectedKeyframes, ...keyframes] : undefined,
		};
		this.activate();
		this.notify();
	}

	onKeyframeClick({
		event,
		keyframes,
		orderedKeyframes,
		indicatorTime,
	}: {
		event: ReactMouseEvent;
		keyframes: SelectedKeyframeRef[];
		orderedKeyframes: SelectedKeyframeRef[];
		indicatorTime: MediaTime;
	}): void {
		event.stopPropagation();

		const wasDrag = this.didDrag;
		this.didDrag = false;

		if (wasDrag && event.detail !== 0) return;

		const { displayedStartTime, getFps, getTotalDuration, seek } = this.config;
		const fps = getFps();
		const absoluteIndicatorTime = addMediaTime({
			a: displayedStartTime,
			b: indicatorTime,
		});
		const seekTime =
			fps != null
				? snapSeekMediaTime({
						time: absoluteIndicatorTime,
						duration: getTotalDuration(),
						fps,
					})
				: absoluteIndicatorTime;
		seek({ time: seekTime });

		if (event.shiftKey) {
			this.config.selectKeyframeRange({
				orderedKeyframes,
				targetKeyframes: keyframes,
				isAdditive: event.metaKey || event.ctrlKey,
			});
			return;
		}

		this.config.toggleKeyframeSelection({
			keyframes,
			isMultiKey: event.metaKey || event.ctrlKey,
		});
	}

	getVisualOffsetPx({
		indicatorTime,
		indicatorOffsetPx,
		isBeingDragged,
		displayedStartTime,
		elementLeft,
	}: {
		indicatorTime: MediaTime;
		indicatorOffsetPx: number;
		isBeingDragged: boolean;
		displayedStartTime: MediaTime;
		elementLeft: number;
	}): number {
		if (!isBeingDragged || this.session.kind !== "active")
			return indicatorOffsetPx;
		const deltaTime = mediaTime({ ticks: this.session.deltaTicks });
		const clampedTime = clampMediaTime({
			time: addMediaTime({ a: indicatorTime, b: deltaTime }),
			min: ZERO_MEDIA_TIME,
			max: this.config.element.duration,
		});
		return (
			timelineTimeToSnappedPixels({
				time: addMediaTime({ a: displayedStartTime, b: clampedTime }),
				zoomLevel: this.config.zoomLevel,
			}) - elementLeft
		);
	}

	private activate(): void {
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		const context = this.config.context;
		if (context) {
			const origin = context.getSnapshot();
			this.unsubscribeContext = context.subscribe(() => {
				const next = context.getSnapshot();
				if (next.projectId !== origin.projectId || next.sessionRevision !== origin.sessionRevision || next.sceneId !== origin.sceneId) this.cancel();
			});
		}
		document.addEventListener("mousemove", this.handleMouseMove);
		document.addEventListener("mouseup", this.handleMouseUp);
		document.addEventListener("pointercancel", this.cancel);
		window.addEventListener("blur", this.cancel);
		this.scrollContainer?.addEventListener("scroll", this.handleScroll, { passive: true });
	}

	private deactivate(): void {
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		document.removeEventListener("mousemove", this.handleMouseMove);
		document.removeEventListener("mouseup", this.handleMouseUp);
		document.removeEventListener("pointercancel", this.cancel);
		window.removeEventListener("blur", this.cancel);
		this.scrollContainer?.removeEventListener("scroll", this.handleScroll);
		this.scrollContainer = null;
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private finishSession(): void {
		this.session = { kind: "idle" };
		this.deactivate();
		this.notify();
	}

	private commitDrag({
		keyframeRefs,
		deltaTicks,
	}: {
		keyframeRefs: SelectedKeyframeRef[];
		deltaTicks: number;
	}): void {
		const { element } = this.config;
		const moving = orderKeysForMove({ moving: this.keysOf(keyframeRefs), deltaTicks });
		const commands: Command[] = moving.map(
			({ ref, keyframe }) =>
				new RetimeKeyframeCommand({
					trackId: ref.trackId,
					elementId: ref.elementId,
					propertyPath: ref.propertyPath,
					keyframeId: ref.keyframeId,
					nextTime: clampMediaTime({
						time: addMediaTime({
							a: keyframe.time,
							b: mediaTime({ ticks: deltaTicks }),
						}),
						min: ZERO_MEDIA_TIME,
						max: element.duration,
					}),
				}),
		);

		const [first, ...rest] = commands;
		if (!first) return;
		if (rest.length === 0) {
			this.config.executeCommand(first);
		} else {
			this.config.executeCommand(new BatchCommand([first, ...rest]));
		}
	}

	/** The dragged keys of this clip, with their current times. */
	private keysOf(keyframeRefs: SelectedKeyframeRef[]) {
		const { element } = this.config;
		return keyframeRefs.flatMap((ref) => {
			if (ref.elementId !== element.id) return [];
			const keyframe = getKeyframeById({
				animations: element.animations,
				propertyPath: ref.propertyPath,
				keyframeId: ref.keyframeId,
			});
			return keyframe ? [{ ref, keyframe }] : [];
		});
	}

	private updateDrag(clientX: number): boolean {
		this.lastMouseX = clientX;
		const contentX = clientX + (this.scrollContainer?.scrollLeft ?? this.startScrollLeft) - this.startScrollLeft;
		let activated = false;
		if (this.session.kind === "pending") {
			const { keyframeRefs, startMouseX, selectOnDrag } = this.session;
			if (Math.abs(contentX - startMouseX) <= TIMELINE_DRAG_THRESHOLD_PX) return false;

			activated = true;
			this.didDrag = true;
			this.session = {
				kind: "active",
				keyframeRefs,
				startMouseX,
				times: this.keysOf(keyframeRefs).map(({ keyframe }) => keyframe.time),
				deltaTicks: 0,
			};
			if (selectOnDrag) this.config.setKeyframeSelection({ keyframes: selectOnDrag });
		}

		const fps = this.config.getFps();
		if (this.session.kind !== "active" || !fps) return activated;

		const pixelsPerSecond =
			BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel;
		const rawDeltaTicks = Math.round(
			((contentX - this.session.startMouseX) / pixelsPerSecond) *
				TICKS_PER_SECOND,
		);
		const deltaTicks = clampKeyGroupDelta({
			deltaTicks: roundFrameTicks({ ticks: rawDeltaTicks, fps }),
			times: this.session.times,
			duration: this.config.element.duration,
		});
		const changed = deltaTicks !== this.session.deltaTicks;
		this.session.deltaTicks = deltaTicks;
		return activated || changed;
	}

	private handleScroll(): void {
		if (this.session.kind !== "idle" && this.updateDrag(this.lastMouseX)) this.notify();
	}

	private handleMouseMove(event: MouseEvent): void {
		// The release may have happened outside this window. The new cursor position is not a drop target.
		if (event.isTrusted && (event.buttons & 1) === 0) {
			this.cancel();
			return;
		}
		if (this.updateDrag(event.clientX)) this.notify();
	}

	private handleMouseUp({ button, clientX }: MouseEvent): void {
		if (button !== 0 || this.session.kind === "idle") return;
		this.updateDrag(clientX);
		if (this.session.kind === "active" && this.session.deltaTicks !== 0) {
			this.commitDrag(this.session);
		}

		this.finishSession();
	}
}

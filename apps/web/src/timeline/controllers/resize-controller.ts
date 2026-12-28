import { buildResizeMembers } from "@/timeline/group-resize/members";
import { hapticTrimLimit } from "@/haptics";
import { legacyTrim } from "@/timeline/trim/legacy-watch";
import type { MouseEvent as ReactMouseEvent } from "react";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import {
	addMediaTime,
	type MediaTime,
	mediaTime,
	subMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import {
	computeGroupResize,
	type GroupResizeMember,
	type GroupResizeResult,
	type GroupResizeUpdate,
	type ResizeSide,
} from "@/timeline/group-resize";
import { getFeasibleGroupResizeDeltaRange } from "@/timeline/group-resize/compute-resize";
import {
	buildTimelineSnapPoints,
	getTimelineSnapThresholdInTicks,
	resolveTimelineSnap,
	type SnapPoint,
} from "@/timeline/snapping";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import { getPlayheadSnapPoints } from "@/timeline/playhead-snap-source";
import { getMarkerSnapPoints } from "@/assist/snap";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import {
	type SceneTracks,
	type TimelineElement,
	type TimelineTrack,
} from "@/timeline";
import type { ElementRef } from "@/timeline/types";
import type { FrameRate } from "opencut-wasm";
import type { ElementInteractionContext } from "@/timeline/controllers/element-interaction-controller";

// --- Session ---

interface ResizeSession {
	kind: "active";
	side: ResizeSide;
	/** The clip whose edge was pressed, and whether ⌘ / ⇧ was held (a click selects it). */
	pressed: { trackId: string; elementId: string };
	additive: boolean;
	/** ⇧ alone: the click extends the selection from the anchor (timeline/selection-click.ts). */
	range: boolean;
	/** The farthest the pointer went from the press: a press that went away and came back is a drag, not a click. */
	maxDeltaX: number;
	startX: number;
	/** The tracks' scrollLeft at the press: the edge follows the time under the pointer while the view auto-scrolls. */
	startScrollLeft: number;
	/** The latest pointer x (edge auto-scroll speed). */
	lastClientX: number;
	fps: FrameRate;
	members: GroupResizeMember[];
	result: GroupResizeResult | null;
	/** The magnet's clips after the one being lengthened: they move along with its end (see onResizeStart). */
	followers: GroupResizeUpdate[];
	/** The magnet's head: the left edge pulled out grows the clip to the right, its start stays (see withFollowers). */
	pinHead: boolean;
	/** Cached sorted snap points for the active drag gesture (invalidates automatically if tracks or playhead change). */
	cachedSnap?: { tracks: SceneTracks; playheadTime: MediaTime; points: SnapPoint[] };
}

type Session = { kind: "idle" } | ResizeSession;

// --- Config ---

export interface ResizeConfig {
	/** The captured project/session/timeline lifetime, identical to a clip drag. */
	context?: ElementInteractionContext;
	/** A press on an edge that ends without a drag is a click on the clip: it selects it (⌘ / ⇧ add it). */
	selectOnClick?: (ref: { trackId: string; elementId: string }, additive: boolean, range?: boolean) => void;
	zoomLevel: number;
	snappingEnabled: boolean;
	isShiftHeld: () => boolean;
	getSceneTracks: () => SceneTracks;
	getCurrentPlayheadTime: () => MediaTime;
	getActiveProjectFps: () => FrameRate | null;
	/** The tracks scroller's scrollLeft (0 when it isn't mounted). */
	getScrollLeft?: () => number;
	/** The magnetic track (the main track while the magnet is on), else null. */
	getRippleTrackId?: () => string | null;
	selectedElements: ElementRef[];
	discardPreview: () => void;
	previewElements: (updates: GroupResizeUpdate[]) => void;
	commitElements: (updates: GroupResizeUpdate[]) => void;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
}

export interface ResizeConfigRef {
	readonly current: ResizeConfig;
}

// --- Pure helpers ---

// the edge bounds of a resize live with the resize math (group-resize/members.ts): a speed change fits by them too
export { buildResizeMembers };


function hasResizeChanges({
	members,
	result,
}: {
	members: GroupResizeMember[];
	result: GroupResizeResult;
}): boolean {
	return result.updates.some((update) => {
		const member = members.find((m) => m.elementId === update.elementId);
		return (
			member?.trimStart !== update.patch.trimStart ||
			member?.trimEnd !== update.patch.trimEnd ||
			member?.startTime !== update.patch.startTime ||
			member?.duration !== update.patch.duration
		);
	});
}

/**
 * The magnet's followers moved by how much the clip's end grew (only growth: a shorter clip is closed up on commit).
 * The head pulled out on the magnet track (CapCut: the trimmed-off start of a main clip comes back) keeps the clip's start
 * where it is, so it never overlaps the clip before it: the clip grows to the right and pushes the clips after it.
 */
export function withFollowers({
	session,
	result,
}: {
	session: Pick<ResizeSession, "members" | "followers" | "pinHead">;
	result: GroupResizeResult;
}): GroupResizeResult {
	const member = session.members[0];
	const found = result.updates.find((u) => u.elementId === member?.elementId);
	if (!member || !found) return result;
	let update = found;
	let updates = result.updates;
	if (session.pinHead) {
		const pulled = subMediaTime({ a: member.startTime, b: update.patch.startTime });
		if (pulled <= 0) return result;
		update = { ...found, patch: { ...found.patch, startTime: member.startTime } };
		updates = result.updates.map((u) => (u === found ? update : u));
	}
	if (!session.followers.length) return updates === result.updates ? result : { ...result, updates };
	const before = addMediaTime({ a: member.startTime, b: member.duration });
	const after = addMediaTime({ a: update.patch.startTime, b: update.patch.duration });
	const growth = subMediaTime({ a: after, b: before });
	if (growth <= 0) return updates === result.updates ? result : { ...result, updates };
	return {
		...result,
		updates: [
			...updates,
			...session.followers.map((f) => ({ ...f, patch: { ...f.patch, startTime: addMediaTime({ a: f.patch.startTime, b: growth }) } })),
		],
	};
}

// --- Controller ---

export class ResizeController {
	private session: Session = { kind: "idle" };
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: ResizeConfigRef;
	private unsubscribeContext: (() => void) | null = null;

	constructor(deps: { configRef: ResizeConfigRef }) {
		this.configRef = deps.configRef;
		this.onResizeStart = this.onResizeStart.bind(this);
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
		this.handleKeyChange = this.handleKeyChange.bind(this);
		this.handleScroll = this.handleScroll.bind(this);
	}

	private get config(): ResizeConfig {
		return this.configRef.current;
	}

	get isResizing(): boolean {
		return this.session.kind === "active";
	}

	/** Pointer x of the trim in progress (0 when idle). */
	getLastClientX(): number {
		return this.session.kind === "active" ? this.session.lastClientX : 0;
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	cancel(): void {
		this.config.discardPreview();
		this.finishSession();
	}

	destroy(): void {
		// An active trim is ended: the preview is dropped and the legacy trim is closed. A controller that is
		// gone must leave no half-finished resize behind (the preview would stay on the clips for ever).
		if (this.session.kind === "active") this.cancel();
		else this.deactivate();
		this.subscribers.clear();
	}

	onResizeStart({
		event,
		element,
		track,
		side,
	}: {
		event: ReactMouseEvent;
		element: TimelineElement;
		track: TimelineTrack;
		side: ResizeSide;
	}): void {
		// A context-click must not become an active trim. Leave the event to its menu.
		if (typeof event.button === "number" && event.button !== 0) return;
		event.stopPropagation();
		event.preventDefault();

		// UI should prevent this, but be explicit: a new resize start
		// means the previous one is abandoned, not silently replaced.
		if (this.session.kind === "active") this.cancel();

		const fps = this.config.getActiveProjectFps();
		if (!fps) return;

		const ref = { trackId: track.id, elementId: element.id };
		const activeSelection = this.config.selectedElements.some(
			(el) => el.trackId === track.id && el.elementId === element.id,
		)
			? this.config.selectedElements
			: [ref];

		const tracks = this.config.getSceneTracks();
		// The pressed clip first: its edge is the one put on a frame (computeGroupResize's anchor).
		const members = buildResizeMembers({
			tracks,
			selectedElements: activeSelection,
		}).sort((a, b) => Number(b.elementId === element.id) - Number(a.elementId === element.id));
		if (members.length === 0) return;

		// The magnet (CapCut's main track): lengthening a clip pushes the clips after it instead of stopping at the next
		// one. Shortening needs nothing here: the gap it leaves closes when the edit is committed.
		let followers: GroupResizeUpdate[] = [];
		let pinHead = false;
		const rippleTrackId = this.config.getRippleTrackId?.() ?? null;
		const only = members.length === 1 ? members[0] : null;
		if (only && only.trackId === rippleTrackId) {
			const end = addMediaTime({ a: only.startTime, b: only.duration });
			const track = [...tracks.overlay, tracks.main, ...tracks.audio].find((t) => t.id === only.trackId);
			followers = (track?.elements ?? [])
				.filter((el) => el.id !== only.elementId && el.startTime >= end)
				.map((el) => ({
					trackId: only.trackId,
					elementId: el.id,
					patch: { trimStart: el.trimStart, trimEnd: el.trimEnd, startTime: el.startTime, duration: el.duration },
				}));
			if (side === "right") only.rightNeighborBound = null;
			else {
				only.leftNeighborBound = null;
				only.leftUnbounded = true;
				pinHead = true;
			}
		}

		this.config.discardPreview();

		this.session = {
			kind: "active",
			side,
			pressed: ref,
			// The same rule as the clip body: Ctrl/Cmd toggles selection, Shift alone extends its range.
			additive: event.metaKey || event.ctrlKey || event.shiftKey,
			range: event.shiftKey && !event.metaKey && !event.ctrlKey,
			maxDeltaX: 0,
			startX: event.clientX,
			startScrollLeft: this.config.getScrollLeft?.() ?? 0,
			lastClientX: event.clientX,
			fps,
			members,
			result: null,
			followers,
			pinHead,
		};
		this.activate();
		this.notify();
		// the player shows the two frames of this cut while the edge is in the hand (timeline/trim)
		legacyTrim.start({ trackId: track.id, elementId: element.id, side });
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
		if (typeof window !== "undefined") window.addEventListener("blur", this.handleWindowBlur);
		document.addEventListener("pointercancel", this.handleWindowBlur);
		document.addEventListener("keydown", this.handleKeyChange);
		document.addEventListener("keyup", this.handleKeyChange);
		document.addEventListener("scroll", this.handleScroll, true);
	}

	private handleWindowBlur = (): void => {
		this.cancel();
	};

	private deactivate(): void {
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		document.removeEventListener("mousemove", this.handleMouseMove);
		document.removeEventListener("mouseup", this.handleMouseUp);
		if (typeof window !== "undefined") window.removeEventListener("blur", this.handleWindowBlur);
		document.removeEventListener("pointercancel", this.handleWindowBlur);
		document.removeEventListener("keydown", this.handleKeyChange);
		document.removeEventListener("keyup", this.handleKeyChange);
		document.removeEventListener("scroll", this.handleScroll, true);
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private finishSession(): void {
		legacyTrim.end();
		hapticTrimLimit(false);
		this.session = { kind: "idle" };
		this.deactivate();
		this.config.onSnapPointChange?.(null);
		this.notify();
	}

	/** Recomputes the active trim preview using the latest pointer, scroll, zoom, and Shift modifier state. */
	recompute(options?: { shiftOverride?: boolean }): void {
		if (this.session.kind !== "active") return;
		const scrolledPx = (this.config.getScrollLeft?.() ?? 0) - this.session.startScrollLeft;
		if (this.session.maxDeltaX === 0 && scrolledPx === 0 && this.session.result === null) {
			return;
		}
		this.dragTo(this.session.lastClientX, options?.shiftOverride);
	}

	private handleKeyChange(event: KeyboardEvent): void {
		if (this.session.kind !== "active") return;
		if (event?.key === "Shift") {
			this.recompute({ shiftOverride: event.type === "keydown" ? true : false });
		}
	}

	private handleScroll(): void {
		this.recompute();
	}

	private resolveResizePlan({
		session,
		rawDeltaTime,
		shiftHeld,
	}: {
		session: ResizeSession;
		rawDeltaTime: MediaTime;
		shiftHeld: boolean;
	}): {
		result: GroupResizeResult;
		snapPoint: SnapPoint | null;
		limited: boolean;
	} {
		const { snappingEnabled, zoomLevel } = this.config;
		const { minDeltaTime, maxDeltaTime } = getFeasibleGroupResizeDeltaRange({
			members: session.members,
			side: session.side,
			fps: session.fps,
		});
		const physicalLimitHit =
			rawDeltaTime < minDeltaTime || (maxDeltaTime !== null && rawDeltaTime > maxDeltaTime);

		const picked: { snap: SnapPoint | null; delta: MediaTime } = {
			snap: null,
			delta: rawDeltaTime,
		};

		if (snappingEnabled && !shiftHeld) {
			const tracks = this.config.getSceneTracks();
			const playheadTime = this.config.getCurrentPlayheadTime();
			let snapPoints: SnapPoint[];
			if (
				session.cachedSnap &&
				session.cachedSnap.tracks === tracks &&
				session.cachedSnap.playheadTime === playheadTime
			) {
				snapPoints = session.cachedSnap.points;
			} else {
				const excludeElementIds = new Set(session.members.map((m) => m.elementId));
				snapPoints = buildTimelineSnapPoints({
					sources: [
						() => getElementEdgeSnapPoints({ tracks, excludeElementIds }),
						() => getPlayheadSnapPoints({ playheadTime }),
						getMarkerSnapPoints, // assist6: clips snap to markers (beat markers)
						() =>
							getAnimationKeyframeSnapPointsForTimeline({
								tracks,
								excludeElementIds,
							}),
					],
				});
				session.cachedSnap = { tracks, playheadTime, points: snapPoints };
			}
			const maxSnapDistance = getTimelineSnapThresholdInTicks({ zoomLevel });

			let closestSnapDistance = Infinity;

			for (const member of session.members) {
				const baseEdgeTime =
					session.side === "left"
						? member.startTime
						: addMediaTime({ a: member.startTime, b: member.duration });
				const targetTime = addMediaTime({ a: baseEdgeTime, b: rawDeltaTime });
				const effectiveMinDelta =
					session.pinHead && session.side === "left" && minDeltaTime < ZERO_MEDIA_TIME
						? ZERO_MEDIA_TIME
						: minDeltaTime;

				// Binary-search the sorted snapPoints directly around targetTime — O(log S), zero allocations.
				let lo = 0;
				let hi = snapPoints.length;
				while (lo < hi) {
					const mid = (lo + hi) >>> 1;
					if (snapPoints[mid].time < targetTime) lo = mid + 1;
					else hi = mid;
				}
				const checkCandidate = (sp: SnapPoint): boolean => {
					const distance = Math.abs(targetTime - sp.time);
					if (distance > maxSnapDistance) return false;
					if (distance >= closestSnapDistance) return true;
					const delta = subMediaTime({ a: sp.time, b: baseEdgeTime });
					if (delta < effectiveMinDelta) return true;
					if (maxDeltaTime !== null && delta > maxDeltaTime) return true;
					closestSnapDistance = distance;
					picked.snap = sp;
					picked.delta = delta;
					return true;
				};
				for (let i = lo - 1; i >= 0; i--) {
					if (!checkCandidate(snapPoints[i])) break;
				}
				for (let i = lo; i < snapPoints.length; i++) {
					if (!checkCandidate(snapPoints[i])) break;
				}
			}
		}

		let candidateSnapPoint = picked.snap;
		const candidateDeltaTime = picked.delta;

		let computed = computeGroupResize({
			members: session.members,
			side: session.side,
			deltaTime: candidateDeltaTime,
			fps: session.fps,
			exact: candidateSnapPoint !== null,
		});
		let withFollowed = withFollowers({ session, result: computed });

		// Verify a resolved member edge genuinely reaches the advertised snap tick
		if (candidateSnapPoint !== null) {
			const memberIds = new Set(session.members.map((m) => m.elementId));
			const snapTick = candidateSnapPoint.time;
			const reached = withFollowed.updates.some((u) => {
				if (!memberIds.has(u.elementId)) return false;
				const edge =
					session.side === "left"
						? u.patch.startTime
						: addMediaTime({ a: u.patch.startTime, b: u.patch.duration });
				return edge === snapTick;
			});
			if (!reached) {
				candidateSnapPoint = null;
				computed = computeGroupResize({
					members: session.members,
					side: session.side,
					deltaTime: rawDeltaTime,
					fps: session.fps,
					exact: false,
				});
				withFollowed = withFollowers({ session, result: computed });
			}
		}

		return {
			result: withFollowed,
			snapPoint: candidateSnapPoint,
			limited: candidateSnapPoint === null && (computed.limited === true || physicalLimitHit),
		};
	}

	private handleMouseMove(event: MouseEvent): void {
		if (typeof event.buttons === "number" && (event.buttons & 1) === 0 && (event as { isTrusted?: boolean }).isTrusted) {
			this.handleMouseUp(event);
			return;
		}
		const shiftOverride = typeof event.shiftKey === "boolean" ? event.shiftKey : undefined;
		this.dragTo(event.clientX, shiftOverride);
	}

	/** The trim with the pointer at `clientX` (a move, stationary modifier/scroll update, or release). */
	private dragTo(clientX: number, shiftOverride?: boolean): void {
		if (this.session.kind !== "active") return;
		const session = this.session;

		session.lastClientX = clientX;
		session.maxDeltaX = Math.max(session.maxDeltaX, Math.abs(clientX - session.startX));
		const scrolledPx = (this.config.getScrollLeft?.() ?? 0) - session.startScrollLeft;
		const pixelsPerSecond = BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel;
		const rawDeltaTime = mediaTime({
			ticks:
				pixelsPerSecond > 0
					? Math.round(((clientX - session.startX + scrolledPx) / pixelsPerSecond) * TICKS_PER_SECOND)
					: 0,
		});
		const shiftHeld = shiftOverride ?? this.config.isShiftHeld();
		const plan = this.resolveResizePlan({ session, rawDeltaTime, shiftHeld });

		this.config.onSnapPointChange?.(plan.snapPoint);
		hapticTrimLimit(plan.limited);
		session.result = plan.result;
		this.config.previewElements(session.result.updates);
	}

	private handleMouseUp(event?: MouseEvent): void {
		// A second mouse button may be released during a primary drag. Only the primary release ends it.
		if (event && typeof event.buttons === "number" && (event.buttons & 1) !== 0) return;
		if (this.session.kind !== "active") return;
		const session = this.session;
		const finalClientX = event ? event.clientX : session.lastClientX;
		const scrolledPx = (this.config.getScrollLeft?.() ?? 0) - session.startScrollLeft;
		const hasDraggedOrScrolled =
			session.maxDeltaX > 0 ||
			finalClientX !== session.startX ||
			scrolledPx !== 0 ||
			session.result !== null;

		// Recompute using final pointer, horizontal scroll, zoom, and Shift modifier state so release and preview agree.
		if (hasDraggedOrScrolled) {
			const shiftOverride =
				event && typeof event.shiftKey === "boolean"
					? event.shiftKey || this.config.isShiftHeld()
					: undefined;
			this.dragTo(finalClientX, shiftOverride);
		}

		this.config.discardPreview();

		if (
			session.result &&
			hasResizeChanges({ members: session.members, result: session.result })
		) {
			this.config.commitElements(session.result.updates);
		} else if (session.maxDeltaX < 3 && scrolledPx === 0) {
			// CapCut: a click on a clip's edge selects the clip like a click on its body (it did nothing, and the
			// clip that was selected lost its selection).
			this.config.selectOnClick?.(session.pressed, session.additive, session.range);
		}

		this.finishSession();
	}
}

// The drag of a rate stretch: an edge of a clip in the hand, the clip's speed following it. Two ways in — the edge of a
// clip while the Rate stretch tool (R) is on (hooks/use-timeline-resize.ts), and the end of the retime bar on a clip
// (retime-bar.tsx) — one drag: the clip previews its new speed and length while the pointer moves, the release is ONE
// command (the same update the inspector's Speed makes: speed/commit.ts), Esc puts everything back.
//
// Which edge moves: the one that is dragged; on the magnetic main track (and for the first clip of the main track,
// whose start is the timeline's start) the clip keeps its start whichever edge is taken, as the Speed control leaves
// it, and the clips after it move along. The edge stops at the next clip on any other track: nothing is ever trimmed.
import type { MouseEvent as ReactMouseEvent } from "react";
import { getMarkerSnapPoints } from "@/assist/snap";
import type { EditorCore } from "@/core";
import { registerCanceller } from "@/editor/cancel-interaction";
import { hapticTrimLimit } from "@/haptics";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import { findElementOnTrack } from "@/timeline/element-index";
import { planElementUpdates } from "@/timeline/element-update-plan";
import { buildResizeMembers } from "@/timeline/group-resize/members";
import { applyLinkage } from "@/timeline/linkage";
import { getPlayheadSnapPoints } from "@/timeline/playhead-snap-source";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { type SnapPoint, buildTimelineSnapPoints, getTimelineSnapThresholdInTicks, resolveTimelineSnap } from "@/timeline/snapping";
import { isTrackLocked } from "@/timeline/track-lock";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";
import type { FrameRate } from "opencut-wasm";
import { showRetimePreview } from "./preview";
import { type RetimableClip, type StretchResult, isRetimableClip, stretchClip } from "./stretch";

/** What the drag reads from the timeline it lives in (the resize hook's own values). */
export interface StretchHost {
	editor: EditorCore;
	getZoomLevel: () => number;
	/** The tracks scroller's scrollLeft: the edge follows the time under the pointer while the view scrolls. */
	getScrollLeft: () => number;
	/** Snapping is on and ⇧ is not held. */
	isSnapping: () => boolean;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
	/** A press that ends without a drag is a click on the clip. */
	selectOnClick?: (ref: { trackId: string; elementId: string }, additive: boolean, range?: boolean) => void;
}

interface Session {
	trackId: string;
	element: RetimableClip;
	/** The edge that moves (the right one when the clip keeps its start, whichever was pressed). */
	side: "left" | "right";
	/** −1 when the left edge was pressed and the clip keeps its start: pulling it out lengthens the clip to the right. */
	sign: 1 | -1;
	startX: number;
	startScrollLeft: number;
	lastScrollLeft: number;
	lastClientX: number;
	maxDeltaX: number;
	fps: FrameRate;
	leftBound: number | null;
	rightBound: number | null;
	/** The magnet's clips after this one: they move with its end. */
	followers: Array<{ trackId: string; elementId: string; startTime: number }>;
	additive: boolean;
	range: boolean;
	result: StretchResult | null;
	previewBase: SceneTracks | null;
	previewLinkage: EditorCore["command"]["linkage"] | null;
	shown: Set<string>;
	stopCanceller: () => void;
}

const allTracks = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

/** The update a stretch makes: the speed, and the start when the left edge moved (the end stays where it is). */
export function stretchPatch(side: "left" | "right", result: StretchResult): Partial<TimelineElement> {
	return { retime: result.retime, ...(side === "left" ? { startTime: mediaTime({ ticks: result.startTime }) } : {}) } as Partial<TimelineElement>;
}

/** A press that moves less than this is a click. */
const CLICK_PX = 3;

let stretching = false;
/** A rate stretch is in the hand (Esc then ends the drag, not the tool). */
export const isStretching = (): boolean => stretching;

export class RateStretchController {
	private session: Session | null = null;
	private readonly subscribers = new Set<() => void>();
	private unsubscribeContext: (() => void) | null = null;

	constructor(private readonly hostRef: { readonly current: StretchHost }) {
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
	}

	private get host(): StretchHost {
		return this.hostRef.current;
	}

	get editor(): EditorCore {
		return this.host.editor;
	}

	get isActive(): boolean {
		return this.session !== null;
	}

	getLastClientX(): number {
		return this.session?.lastClientX ?? 0;
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	/**
	 * Takes the press when it can stretch the clip: a video or a sound on a track that is not locked. False: the press
	 * is not ours (a photo or a title has no speed: its edge trims as ever).
	 */
	start({ event, element, track, side }: { event: ReactMouseEvent | MouseEvent; element: TimelineElement; track: TimelineTrack; side: "left" | "right" }): boolean {
		if (event.button !== 0 || !isRetimableClip(element) || isTrackLocked(track)) return false;
		const { editor } = this.host;
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!fps || !tracks) return false;
		const ref = { trackId: track.id, elementId: element.id };
		const [member] = buildResizeMembers({ tracks, selectedElements: [ref] });
		if (!member) return false;
		event.stopPropagation();
		event.preventDefault();
		if (this.session) this.cancel();

		const onMain = track.id === tracks.main.id;
		const magnetic = onMain && editor.command.isRippleEnabled;
		// the main track starts at 0: its first clip never moves its start
		const firstOnMain = onMain && tracks.main.elements.every((other) => other.id === element.id || other.startTime >= element.startTime);
		const keepsStart = side === "left" && (magnetic || firstOnMain);
		const end = element.startTime + element.duration;
		const startScrollLeft = this.host.getScrollLeft();
		editor.timeline.discardPreview();
		this.session = {
			trackId: track.id,
			element,
			side: keepsStart ? "right" : side,
			sign: keepsStart ? -1 : 1,
			startX: event.clientX,
			startScrollLeft,
			lastScrollLeft: startScrollLeft,
			lastClientX: event.clientX,
			maxDeltaX: 0,
			fps,
			leftBound: member.leftNeighborBound,
			rightBound: magnetic ? null : member.rightNeighborBound,
			followers: magnetic ? tracks.main.elements.filter((other) => other.id !== element.id && other.startTime >= end).map((other) => ({ trackId: track.id, elementId: other.id, startTime: other.startTime })) : [],
			// The same rule as the clip body: Ctrl/Cmd toggles selection, Shift alone extends its range.
			additive: event.metaKey || event.ctrlKey || event.shiftKey,
			range: event.shiftKey && !event.metaKey && !event.ctrlKey,
			result: null,
			previewBase: null,
			previewLinkage: null,
			shown: new Set(),
			stopCanceller: registerCanceller({ fn: () => this.cancel() }),
		};
		// A held edge belongs to the project/session/timeline where it started, not to one opened mid-gesture.
		// Match the clip drag and classic trim lifetime: even A→B→A must permanently cancel this stretch.
		const snapshot = () => ({
			projectId: editor.project.getActiveOrNull()?.metadata.id ?? null,
			sessionRevision: editor.project.getSessionRevision(),
			sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null,
		});
		const origin = snapshot();
		const changedContext = () => {
			const next = snapshot();
			if (next.projectId !== origin.projectId || next.sessionRevision !== origin.sessionRevision || next.sceneId !== origin.sceneId) this.cancel();
		};
		const stopProject = editor.project.subscribe(changedContext);
		const stopScenes = editor.scenes.subscribe(changedContext);
		this.unsubscribeContext = () => { stopProject(); stopScenes(); };
		stretching = true;
		document.documentElement.setAttribute("data-rate-drag", "");
		document.addEventListener("mousemove", this.handleMouseMove);
		document.addEventListener("mouseup", this.handleMouseUp);
		if (typeof window !== "undefined") window.addEventListener("blur", this.handleWindowBlur);
		document.addEventListener("pointercancel", this.handleWindowBlur);
		document.addEventListener("keydown", this.handleKeyChange);
		document.addEventListener("keyup", this.handleKeyChange);
		document.addEventListener("scroll", this.handleScroll, true);
		this.notify();
		return true;
	}

	private handleWindowBlur = (): void => {
		this.cancel();
	};

	/** Esc, or the timeline going away: the clip as it was. */
	cancel(): void {
		if (!this.session) return;
		this.host.editor.timeline.discardPreview();
		this.finish();
	}

	destroy(): void {
		this.cancel();
		this.subscribers.clear();
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private finish(): void {
		const session = this.session;
		if (!session) return;
		session.stopCanceller();
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		this.session = null;
		stretching = false;
		hapticTrimLimit(false);
		document.documentElement.removeAttribute("data-rate-drag");
		document.removeEventListener("mousemove", this.handleMouseMove);
		document.removeEventListener("mouseup", this.handleMouseUp);
		if (typeof window !== "undefined") window.removeEventListener("blur", this.handleWindowBlur);
		document.removeEventListener("pointercancel", this.handleWindowBlur);
		document.removeEventListener("keydown", this.handleKeyChange);
		document.removeEventListener("keyup", this.handleKeyChange);
		document.removeEventListener("scroll", this.handleScroll, true);
		this.host.onSnapPointChange?.(null);
		this.notify();
	}

	/** How far the moving edge is asked to go, snapped to the clips, the playhead, the markers and the keyframes. */
	private delta(session: Session, raw: number): number {
		if (!this.host.isSnapping()) {
			this.host.onSnapPointChange?.(null);
			return raw;
		}
		const { editor } = this.host;
		const tracks = editor.scenes.getActiveScene().tracks;
		// the clips that move with the edge are not places to snap to
		const excludeElementIds = new Set([session.element.id, ...session.followers.map((f) => f.elementId)]);
		const snapPoints = buildTimelineSnapPoints({
			sources: [
				() => getElementEdgeSnapPoints({ tracks, excludeElementIds }),
				() => getPlayheadSnapPoints({ playheadTime: editor.playback.getCurrentTime() }),
				getMarkerSnapPoints,
				() => getAnimationKeyframeSnapPointsForTimeline({ tracks, excludeElementIds }),
			],
		});
		const edge = session.side === "left" ? session.element.startTime : session.element.startTime + session.element.duration;
		const snap = resolveTimelineSnap({ targetTime: mediaTime({ ticks: Math.round(edge + raw) }), snapPoints, maxSnapDistance: getTimelineSnapThresholdInTicks({ zoomLevel: this.host.getZoomLevel() }) });
		this.host.onSnapPointChange?.(snap.snapPoint ?? null);
		return snap.snapPoint ? snap.snappedTime - edge : raw;
	}

	/** The same stationary modifier/scroll contract as the ordinary clip trim. */
	private recompute = (): void => {
		const session = this.session;
		if (!session || (session.maxDeltaX === 0 && session.result === null && this.host.getScrollLeft() === session.startScrollLeft)) return;
		this.dragTo(session.lastClientX);
	};

	private handleKeyChange = (event: KeyboardEvent): void => {
		if (!event.repeat && (event.key === "Shift" || event.key === "Meta")) this.recompute();
	};

	private handleScroll = (): void => {
		if (this.session && this.host.getScrollLeft() !== this.session.lastScrollLeft) this.recompute();
	};

	private handleMouseMove(event: MouseEvent): void {
		if (typeof event.buttons === "number" && (event.buttons & 1) === 0 && (event as { isTrusted?: boolean }).isTrusted) {
			this.handleMouseUp(event);
			return;
		}
		this.dragTo(event.clientX);
	}

	private dragTo(clientX: number): void {
		const session = this.session;
		if (!session) return;
		const { editor } = this.host;
		session.lastClientX = clientX;
		session.lastScrollLeft = this.host.getScrollLeft();
		const scrolledPx = session.lastScrollLeft - session.startScrollLeft;
		const pointerDelta = clientX - session.startX;
		session.maxDeltaX = Math.max(session.maxDeltaX, Math.abs(pointerDelta), Math.abs(pointerDelta + scrolledPx));
		const zoomLevel = this.host.getZoomLevel();
		const raw = (((clientX - session.startX + scrolledPx) / (BASE_TIMELINE_PIXELS_PER_SECOND * zoomLevel)) * TICKS_PER_SECOND) * session.sign;
		const previous = session.result;
		const result = stretchClip({
			element: session.element,
			side: session.side,
			delta: this.delta(session, raw),
			fps: session.fps,
			leftBound: session.leftBound,
			rightBound: session.rightBound,
			// 100 % is a stop under the hand, as wide as a snap (⇧ lets go of both)
			detent: this.host.isSnapping() ? getTimelineSnapThresholdInTicks({ zoomLevel }) : 0,
		});
		session.result = result;
		hapticTrimLimit(result.limited);
		if (!result.changed) {
			editor.timeline.discardPreview();
			session.previewBase = null;
			session.shown.clear();
			return;
		}
		// the clip as the command will make it (its length from the speed, its keys and beat marks stretched with it)
		const tracks = editor.scenes.getActiveScene().tracks;
		const linkage = editor.command.linkage;
		if (session.previewBase === tracks && session.previewLinkage === linkage && previous?.duration === result.duration
			&& previous.startTime === result.startTime && previous.rate === result.rate) return;
		// Frame rounding can extend the requested edge beyond an older, off-frame neighbour.
		// Use the same final room check as UpdateElementsCommand, before laying out the preview and its linked audio.
		const retimed = planElementUpdates({
			before: tracks,
			updates: [{ trackId: session.trackId, elementId: session.element.id, patch: stretchPatch(session.side, result) }],
			fps: session.fps,
			magnetic: editor.command.isRippleEnabled,
		});
		const next = findElementOnTrack({ tracks: retimed, trackId: session.trackId, elementId: session.element.id })?.element;
		if (!next) {
			this.cancel();
			return;
		}
		const grew = next.duration - session.element.duration;
		const follows = new Map(session.followers.map((follower) => [follower.elementId, follower.startTime]));
		const draft = follows.size > 0 && grew !== 0 ? {
			...retimed,
			main: {
				...retimed.main,
				elements: retimed.main.elements.map((element) => {
					const start = follows.get(element.id);
					return start === undefined ? element : { ...element, startTime: mediaTime({ ticks: start + grew }) };
				}),
			},
		} : retimed;
		const { enabled, kinds } = linkage;
		// A follower on the main track carries its titles, overlays and audio while it moves, just as on release.
		const linked = tracks.overlay.length > 0 || tracks.audio.length > 0
			? applyLinkage({ before: tracks, after: draft, kinds: new Set(enabled ? kinds : []) })
			: draft;
		session.shown = showRetimePreview({ editor, before: tracks, made: retimed, after: linked, previous: session.shown });
		session.previewBase = tracks;
		session.previewLinkage = linkage;
	}

	private handleMouseUp(event?: MouseEvent): void {
		// A second mouse button may be released during a primary drag. Only the primary release ends it.
		if (event && typeof event.buttons === "number" && (event.buttons & 1) !== 0) return;
		const session = this.session;
		if (!session) return;
		// The release owns the actual pointer, scroll and snap mode, even if clientX stayed the same.
		const finalClientX = event ? event.clientX : session.lastClientX;
		if (session.maxDeltaX > 0 || session.result !== null || finalClientX !== session.startX || this.host.getScrollLeft() !== session.startScrollLeft) {
			this.dragTo(finalClientX);
			if (this.session !== session) return;
		}
		const { editor } = this.host;
		const result = session.result;
		editor.timeline.discardPreview();
		this.finish();
		if (session.maxDeltaX < CLICK_PX) {
			// a click on the edge is a click on the clip (and never a change of its speed)
			this.host.selectOnClick?.({ trackId: session.trackId, elementId: session.element.id }, session.additive, session.range);
		} else if (result?.changed) {
			editor.timeline.updateElements({ updates: [{ trackId: session.trackId, elementId: session.element.id, patch: stretchPatch(session.side, result) }] });
		}
	}
}

// The timeline's one controller, for the bar on a clip: its end handle starts the same drag from inside the clip.
let mounted: RateStretchController | null = null;

export function mountStretchController(controller: RateStretchController): () => void {
	mounted = controller;
	return () => {
		if (mounted === controller) mounted = null;
	};
}

/** The bar's end taken in the hand: the clip's right edge, stretched. False when there is no timeline to drag in. */
export function startBarStretch(event: ReactMouseEvent, ref: { trackId: string; elementId: string }): boolean {
	const controller = mounted;
	const tracks = controller ? controller.editor.scenes.getActiveSceneOrNull()?.tracks : null;
	if (!controller || !tracks) return false;
	const track = allTracks(tracks).find((t) => t.id === ref.trackId);
	const element = (track?.elements as TimelineElement[] | undefined)?.find((e) => e.id === ref.elementId);
	if (!track || !element) return false;
	return controller.start({ event, element, track, side: "right" });
}

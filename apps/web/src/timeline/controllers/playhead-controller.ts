import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { registerCanceller } from "@/editor/cancel-interaction";
import type { FrameRate } from "opencut-wasm";
import {
	mediaTime,
	snapSeekMediaTime,
	TICKS_PER_SECOND,
	type MediaTime,
} from "@/wasm";
import {
	buildTimelineSnapPoints,
	getTimelineSnapThresholdInTicks,
	resolveTimelineSnap,
	type SnapPoint,
} from "@/timeline/snapping";
import { hapticPlayheadSnap } from "@/haptics";
import { getBookmarkSnapPoints } from "@/timeline/bookmarks/index";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import {
	getCenteredLineLeft,
	timelineTimeToPixels,
	timelineTimeToSnappedPixels,
} from "@/timeline";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { seekFromPointer } from "@/timeline/pointer-seek";
import type { Bookmark, SceneTracks } from "@/timeline";

// --- Session ---

interface ScrubSession {
	kind: "scrubbing";
	/** Esc returns here, before the first scrub seek. */
	startTime: MediaTime;
	downX: number;
	/** The gap between contact and the exact frame. A ruler press seeks absolutely. */
	grabOffset: number | null;
	/** Touch and pen own a captured pointer. Mouse drags also accept edge-scroll moves. */
	pointerId?: number;
	/** A tap just outside the visible cap still seeks on the ruler. */
	rulerTap?: boolean;
	snapCache?: { tracks: SceneTracks; bookmarks: Bookmark[]; points: SnapPoint[] };
	hasMoved: boolean;
	/** Most recent frame shown by this gesture. */
	currentTime: MediaTime | null;
}

type Session = { kind: "idle" } | ScrubSession;

// --- Config ---

export interface PlayheadConfig {
	zoomLevel: number;
	duration: MediaTime;
	getCurrentTime: () => MediaTime;
	getActiveProjectFps: () => FrameRate | null;
	/** Read the snapping toggle live during a drag. */
	isSnappingEnabled: () => boolean;
	isShiftHeld: () => boolean;
	getIsPlaying: () => boolean;
	getRulerEl: () => HTMLDivElement | null;
	getRulerScrollEl: () => HTMLDivElement | null;
	getTracksScrollEl: () => HTMLDivElement | null;
	getPlayheadEl: () => HTMLDivElement | null;
	getSceneTracks: () => SceneTracks;
	getSceneBookmarks: () => Bookmark[];
	seek: (time: MediaTime) => void;
	setScrubbing: (isScrubbing: boolean) => void;
	setTimelineViewState: (viewState: {
		zoomLevel: number;
		scrollLeft: number;
		playheadTime: MediaTime;
	}) => void;
}

export interface PlayheadConfigRef {
	readonly current: PlayheadConfig;
}

// --- Pure helpers (px → logical) ---

function pixelToTime({
	clientX,
	rulerEl,
	zoomLevel,
	duration,
}: {
	clientX: number;
	rulerEl: HTMLDivElement;
	zoomLevel: number;
	duration: MediaTime;
}): MediaTime {
	const rulerRect = rulerEl.getBoundingClientRect();
	const contentWidth = timelineTimeToPixels({ time: duration, zoomLevel });
	const clampedX = Math.max(
		0,
		Math.min(contentWidth, clientX - rulerRect.left),
	);
	const seconds = Math.max(
		0,
		Math.min(
			duration / TICKS_PER_SECOND,
			clampedX / (BASE_TIMELINE_PIXELS_PER_SECOND * zoomLevel),
		),
	);
	return mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
}

// --- Controller ---

export class PlayheadController {
	private lastMouseClientX = 0;

	private session: Session = { kind: "idle" };
	private readonly configRef: PlayheadConfigRef;
	private unregisterCanceller: (() => void) | null = null;

	constructor(deps: { configRef: PlayheadConfigRef }) {
		this.configRef = deps.configRef;
		this.onPlayheadMouseDown = this.onPlayheadMouseDown.bind(this);
		this.onPlayheadPointerDown = this.onPlayheadPointerDown.bind(this);
		this.onRulerMouseDown = this.onRulerMouseDown.bind(this);
		this.handleMove = this.handleMove.bind(this);
		this.handleRelease = this.handleRelease.bind(this);
		this.handlePointerCancel = this.handlePointerCancel.bind(this);
		this.cancel = this.cancel.bind(this);
	}

	private get config(): PlayheadConfig {
		return this.configRef.current;
	}

	get isActive(): boolean {
		return this.session.kind !== "idle";
	}

	// The mouse scroller covers 100 px at each edge. On a phone a held finger must stay on its frame.
	get canAutoScroll(): boolean {
		return this.session.kind === "scrubbing" && this.session.pointerId === undefined;
	}

	getLastMouseClientX(): number {
		return this.lastMouseClientX;
	}

	/** Esc: abandon the scrub and put the playhead back where the press found it. */
	cancel(): void {
		if (this.session.kind !== "scrubbing") return;
		const { startTime } = this.session;
		this.destroy();
		seekFromPointer(() => this.config.seek(startTime));
	}

	destroy(): void {
		if (!this.isActive) return;
		this.deactivate();
		this.config.setScrubbing(false);
	}

	// --- Public event handlers (bound, stable references) ---

	onPlayheadMouseDown(event: ReactMouseEvent): void {
		this.grabHandle(event);
	}

	onPlayheadPointerDown(event: ReactPointerEvent): void {
		if (event.pointerType === "mouse" || !event.isPrimary) return;
		this.grabHandle(event);
	}

	private grabHandle(event: ReactMouseEvent | ReactPointerEvent): void {
		if (event.button !== 0 || this.isActive || this.config.duration <= 0) return;
		const ruler = this.config.getRulerEl();
		if (!ruler) return;

		event.preventDefault();
		event.stopPropagation();
		const startTime = this.config.getCurrentTime();
		// The painted line may be rounded by half a pixel (several frames when zoomed out).
		const frameX = timelineTimeToPixels({ time: startTime, zoomLevel: this.config.zoomLevel });
		const grabOffset = event.clientX - ruler.getBoundingClientRect().left - frameX;
		let rulerTap = false;
		if ("pointerId" in event) {
			const cap = event.currentTarget.getBoundingClientRect();
			rulerTap = event.clientX < cap.left || event.clientX >= cap.right;
			// The OS may have taken the pointer away before the press reached React.
			try {
				event.currentTarget.setPointerCapture(event.pointerId);
			} catch {
				return;
			}
		}
		this.activate({
			kind: "scrubbing",
			startTime,
			downX: event.clientX,
			grabOffset,
			rulerTap,
			pointerId: "pointerId" in event ? event.pointerId : undefined,
			hasMoved: false,
			currentTime: null,
		});
	}

	onRulerMouseDown(event: ReactMouseEvent): void {
		if (event.button !== 0 || this.isActive || this.config.duration <= 0) return;
		const playhead = this.config.getPlayheadEl();
		if (playhead && event.target instanceof Node && playhead.contains(event.target)) return;

		event.preventDefault();
		this.activate({
			kind: "scrubbing",
			startTime: this.config.getCurrentTime(),
			downX: event.clientX,
			grabOffset: null,
			hasMoved: false,
			currentTime: null,
		});
		this.scrub({ clientX: event.clientX, release: false });
	}

	// --- Public non-session methods ---

	/**
	 * Imperatively updates the playhead DOM element's position (its transform).
	 * Called on scroll and playback events to avoid React re-renders
	 * during animation frame updates.
	 */
	updatePlayheadLeft(time: MediaTime): void {
		const playheadEl = this.config.getPlayheadEl();
		if (!playheadEl) return;

		const centerPixel = timelineTimeToSnappedPixels({
			time,
			zoomLevel: this.config.zoomLevel,
		});
		const scrollLeft = this.config.getRulerScrollEl()?.scrollLeft ?? 0;
		// The line moves outside React. Keep its slider in sync for keyboard and assistive navigation.
		const handle = playheadEl.querySelector("button");
		if (handle && handle.getAttribute("aria-valuenow") !== String(time)) {
			handle.setAttribute("aria-valuenow", String(time));
		}
		// transform, not left: moving the line every frame (playback, scrub,
		// scroll) is then a compositor-only change — no layout, no repaint.
		playheadEl.style.transform = `translate3d(${getCenteredLineLeft({ centerPixel }) - scrollLeft}px, 0, 0)`;
	}

	/**
	 * Updates the playhead position and auto-scrolls to keep the playhead
	 * visible during playback.
	 */
	handlePlaybackUpdate(time: MediaTime): void {
		this.updatePlayheadLeft(time);

		// Auto-scroll only during playback, not while scrubbing.
		if (!this.config.getIsPlaying() || this.session.kind === "scrubbing")
			return;

		const rulerViewport = this.config.getRulerScrollEl();
		const tracksViewport = this.config.getTracksScrollEl();
		if (!rulerViewport || !tracksViewport) return;

		const playheadPixels = timelineTimeToPixels({
			time,
			zoomLevel: this.config.zoomLevel,
		});
		const viewportWidth = rulerViewport.clientWidth;
		const isOutOfView =
			playheadPixels < rulerViewport.scrollLeft ||
			playheadPixels > rulerViewport.scrollLeft + viewportWidth;

		if (isOutOfView) {
			const desiredScroll = Math.max(
				0,
				Math.min(
					rulerViewport.scrollWidth - viewportWidth,
					playheadPixels - viewportWidth / 2,
				),
			);
			rulerViewport.scrollLeft = tracksViewport.scrollLeft = desiredScroll;
		}
	}

	// --- Private ---

	private activate(session: ScrubSession): void {
		this.session = session;
		this.lastMouseClientX = session.downX;
		this.config.setScrubbing(true);
		if (session.pointerId === undefined) {
			window.addEventListener("mousemove", this.handleMove);
			window.addEventListener("mouseup", this.handleRelease);
		} else {
			window.addEventListener("pointermove", this.handleMove);
			window.addEventListener("pointerup", this.handleRelease);
			window.addEventListener("pointercancel", this.handlePointerCancel);
			window.addEventListener("lostpointercapture", this.handlePointerCancel);
		}
		window.addEventListener("blur", this.cancel);
		this.unregisterCanceller = registerCanceller({ fn: this.cancel });
	}

	private deactivate(): void {
		this.session = { kind: "idle" };
		hapticPlayheadSnap(null);
		window.removeEventListener("mousemove", this.handleMove);
		window.removeEventListener("mouseup", this.handleRelease);
		window.removeEventListener("pointermove", this.handleMove);
		window.removeEventListener("pointerup", this.handleRelease);
		window.removeEventListener("pointercancel", this.handlePointerCancel);
		window.removeEventListener("lostpointercapture", this.handlePointerCancel);
		window.removeEventListener("blur", this.cancel);
		this.unregisterCanceller?.();
		this.unregisterCanceller = null;
	}

	// Track and bookmark snapshots are immutable. Reuse their edges only for this gesture, rechecking
	// both references so a change during a drag cannot snap to an obsolete cut or marker.
	private snapPoints(session: ScrubSession): SnapPoint[] {
		const tracks = this.config.getSceneTracks();
		const bookmarks = this.config.getSceneBookmarks();
		const cache = session.snapCache;
		if (cache && cache.tracks === tracks && cache.bookmarks === bookmarks) return cache.points;
		const points = buildTimelineSnapPoints({
			sources: [
				() => getElementEdgeSnapPoints({ tracks }),
				() => getBookmarkSnapPoints({ bookmarks }),
				() => getAnimationKeyframeSnapPointsForTimeline({ tracks }),
			],
		});
		session.snapCache = { tracks, bookmarks, points };
		return points;
	}

	private scrub({ clientX, release }: { clientX: number; release: boolean }): void {
		const session = this.session;
		if (session.kind !== "scrubbing") return;
		const slop = session.pointerId === undefined ? 0 : TIMELINE_DRAG_THRESHOLD_PX;
		if (Math.abs(clientX - session.downX) > slop) session.hasMoved = true;
		// Grabbing the cap pauses playback, but must not pull a parked frame onto a nearby cut.
		if (!session.hasMoved && session.grabOffset !== null) {
			if (!release || !session.rulerTap) return;
			session.grabOffset = null;
		}

		const ruler = this.config.getRulerEl();
		if (!ruler) return;

		const fps = this.config.getActiveProjectFps();
		if (!fps) return;

		const { zoomLevel, duration } = this.config;
		const rawTime = pixelToTime({
			clientX: clientX - (session.grabOffset ?? 0),
			rulerEl: ruler,
			zoomLevel,
			duration,
		});
		const frameTime = snapSeekMediaTime({ time: rawTime, duration, fps });

		let time = frameTime;
		if (session.hasMoved && this.config.isSnappingEnabled() && !this.config.isShiftHeld()) {
			const result = resolveTimelineSnap({
				targetTime: frameTime,
				snapPoints: this.snapPoints(session),
				maxSnapDistance: getTimelineSnapThresholdInTicks({ zoomLevel }),
			});
			hapticPlayheadSnap(result.snapPoint);
			// Beats can land between frames and bookmarks may outlive the original end of the film.
			if (result.snapPoint) time = snapSeekMediaTime({ time: result.snappedTime, duration, fps });
		}

		// A final seek with scrubbing off requests the full preview. Skip repeated previews of the same frame.
		if (!release && session.currentTime === time) return;
		session.currentTime = time;
		seekFromPointer(() => this.config.seek(time));
	}

	private ownsEvent(event: MouseEvent | PointerEvent): boolean {
		return this.session.kind === "scrubbing" &&
			(this.session.pointerId === undefined || ("pointerId" in event && event.pointerId === this.session.pointerId));
	}

	private handlePointerCancel(event: PointerEvent): void {
		if (this.ownsEvent(event)) this.cancel();
	}

	private handleMove(event: MouseEvent): void {
		if (!this.ownsEvent(event)) return;
		this.lastMouseClientX = event.clientX;
		this.scrub({ clientX: event.clientX, release: false });
	}

	private handleRelease(event: MouseEvent): void {
		const session = this.session;
		if (session.kind !== "scrubbing" || !this.ownsEvent(event)) return;
		this.config.setScrubbing(false);

		// A busy browser can deliver the final position only on release.
		this.scrub({ clientX: event.clientX, release: true });
		if (session.currentTime !== null) {
			this.config.setTimelineViewState({
				zoomLevel: this.config.zoomLevel,
				scrollLeft: this.config.getTracksScrollEl()?.scrollLeft ?? 0,
				playheadTime: session.currentTime,
			});
		}

		this.deactivate();
	}
}

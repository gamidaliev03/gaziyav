import type { MouseEvent as ReactMouseEvent } from "react";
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
import { seekFromPointer } from "@/timeline/pointer-seek";
import type { Bookmark, SceneTracks } from "@/timeline";

// --- Session ---

interface ScrubSession {
	kind: "scrubbing";
	/** Esc returns here, before the first scrub seek. */
	startTime: MediaTime;
	/** True when scrub started from a ruler click (not the playhead handle). */
	didStartFromRuler: boolean;
	/** True once the mouse has moved during a ruler drag. */
	hasMoved: boolean;
	/** Most recent frame-snapped time set by scrub(). */
	currentTime: MediaTime | null;
}

type Session = { kind: "idle" } | ScrubSession;

// --- Config ---

export interface PlayheadConfig {
	/** A scrub owns only the project/session/timeline where the pointer was pressed. */
	context?: {
		getSnapshot: () => { projectId: string | null; sessionRevision: number; sceneId: string | null };
		subscribe: (listener: () => void) => () => void;
	};
	zoomLevel: number;
	duration: MediaTime;
	getCurrentTime: () => MediaTime;
	getActiveProjectFps: () => FrameRate | null;
	/** The timeline's snapping toggle (S / magnet button): off means the playhead never snaps. */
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
	private lastScrubScrollLeft = 0;
	private scrubScroller: HTMLDivElement | null = null;

	private session: Session = { kind: "idle" };
	private readonly configRef: PlayheadConfigRef;
	private unregisterCanceller: (() => void) | null = null;
	private unsubscribeContext: (() => void) | null = null;

	constructor(deps: { configRef: PlayheadConfigRef }) {
		this.configRef = deps.configRef;
		this.onPlayheadMouseDown = this.onPlayheadMouseDown.bind(this);
		this.onRulerMouseDown = this.onRulerMouseDown.bind(this);
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
	}

	private get config(): PlayheadConfig {
		return this.configRef.current;
	}

	get isActive(): boolean {
		return this.session.kind !== "idle";
	}

	getLastMouseClientX(): number {
		return this.lastMouseClientX;
	}

	/** Esc: abandon the scrub and put the playhead back where the press found it. */
	cancel(): void {
		if (this.session.kind !== "scrubbing") return;
		const { startTime } = this.session;
		this.abandonScrub();
		seekFromPointer(() => this.config.seek(startTime));
		// A held scroll can already have persisted the intermediate scrub position.
		// Keep the viewport the user scrolled to, but remember the restored time.
		this.config.setTimelineViewState({
			zoomLevel: this.config.zoomLevel,
			scrollLeft: this.config.getTracksScrollEl()?.scrollLeft ?? 0,
			playheadTime: this.config.getCurrentTime(),
		});
	}

	destroy(): void {
		this.abandonScrub();
	}

	/** Leaving the timeline must release the scrub without seeking to the old timeline's time. */
	private abandonScrub(): void {
		const wasScrubbing = this.session.kind === "scrubbing";
		this.session = { kind: "idle" };
		this.deactivate();
		if (!wasScrubbing) return;
		// Leaving the timeline must not leave playback's global scrubbing flag stuck on.
		this.config.setScrubbing(false);
		hapticPlayheadSnap(null);
	}

	// --- Public event handlers (bound, stable references) ---

	onPlayheadMouseDown(event: ReactMouseEvent): void {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		this.session = {
			kind: "scrubbing",
			startTime: this.config.getCurrentTime(),
			didStartFromRuler: false,
			hasMoved: false,
			currentTime: null,
		};
		this.config.setScrubbing(true);
		this.scrub({ event, isElementSnappingEnabled: true });
		this.activate();
	}

	onRulerMouseDown(event: ReactMouseEvent): void {
		if (event.button !== 0) return;
		if (this.config.getPlayheadEl()?.contains(event.target as Node)) return;

		event.preventDefault();
		this.session = {
			kind: "scrubbing",
			startTime: this.config.getCurrentTime(),
			didStartFromRuler: true,
			hasMoved: false,
			currentTime: null,
		};
		this.config.setScrubbing(true);
		// No element-edge snapping on initial ruler click — avoids a jarring jump.
		this.scrub({ event, isElementSnappingEnabled: false });
		this.activate();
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

	private activate(): void {
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		const context = this.config.context;
		if (context) {
			const origin = context.getSnapshot();
			this.unsubscribeContext = context.subscribe(() => {
				const next = context.getSnapshot();
				if (next.projectId !== origin.projectId || next.sessionRevision !== origin.sessionRevision || next.sceneId !== origin.sceneId) {
					// The next timeline owns its remembered playhead; Esc's old start time is not valid here.
					this.abandonScrub();
				}
			});
		}
		if (typeof window !== "undefined") {
			window.addEventListener("mousemove", this.handleMouseMove);
			window.addEventListener("mouseup", this.handleMouseUp);
			window.addEventListener("blur", this.handleWindowBlur);
			window.addEventListener("pointercancel", this.handleWindowBlur);
		}
		this.scrubScroller?.removeEventListener("scroll", this.handleScroll);
		this.scrubScroller = this.config.getRulerScrollEl();
		this.scrubScroller?.addEventListener("scroll", this.handleScroll, { passive: true });
		this.unregisterCanceller?.();
		this.unregisterCanceller = registerCanceller({ fn: () => this.cancel() });
	}

	private handleWindowBlur = (): void => {
		this.cancel();
	};

	private handleScroll = (): void => {
		if (this.session.kind !== "scrubbing" || !this.scrubScroller ||
			this.scrubScroller.scrollLeft === this.lastScrubScrollLeft) return;
		// The ruler's content moves underneath a stationary mouse on a horizontal wheel.
		// An auto-scroll synthetic mousemove may have already sampled it; do not seek twice.
		this.session.hasMoved = true;
		this.scrub({ event: { clientX: this.lastMouseClientX }, isElementSnappingEnabled: true });
	};

	private deactivate(): void {
		this.unsubscribeContext?.();
		this.unsubscribeContext = null;
		if (typeof window !== "undefined") {
			window.removeEventListener("mousemove", this.handleMouseMove);
			window.removeEventListener("mouseup", this.handleMouseUp);
			window.removeEventListener("blur", this.handleWindowBlur);
			window.removeEventListener("pointercancel", this.handleWindowBlur);
		}
		this.scrubScroller?.removeEventListener("scroll", this.handleScroll);
		this.scrubScroller = null;
		this.unregisterCanceller?.();
		this.unregisterCanceller = null;
	}

	/**
	 * Converts pointer position to a frame-snapped timeline time and seeks.
	 * `isElementSnappingEnabled` controls element-edge snapping; frame-level snapping
	 * is always applied.
	 */
	private scrub({
		event,
		isElementSnappingEnabled,
	}: {
		event: Pick<MouseEvent, "clientX">;
		isElementSnappingEnabled: boolean;
	}): void {
		const ruler = this.config.getRulerEl();
		if (!ruler) return;

		const fps = this.config.getActiveProjectFps();
		if (!fps) return;

		const { zoomLevel, duration } = this.config;
		const rawTime = pixelToTime({
			clientX: event.clientX,
			rulerEl: ruler,
			zoomLevel,
			duration,
		});
		const frameTime = snapSeekMediaTime({ time: rawTime, duration, fps });

		const time = (() => {
			if (
				!isElementSnappingEnabled ||
				!this.config.isSnappingEnabled() ||
				this.config.isShiftHeld()
			)
				return frameTime;

			const snapPoints = buildTimelineSnapPoints({
				sources: [
					() =>
						getElementEdgeSnapPoints({ tracks: this.config.getSceneTracks() }),
					() =>
						getBookmarkSnapPoints({
							bookmarks: this.config.getSceneBookmarks(),
						}),
					() =>
						getAnimationKeyframeSnapPointsForTimeline({
							tracks: this.config.getSceneTracks(),
						}),
				],
			});
			const result = resolveTimelineSnap({
				targetTime: frameTime,
				snapPoints,
				maxSnapDistance: getTimelineSnapThresholdInTicks({ zoomLevel }),
			});
			hapticPlayheadSnap(result.snapPoint);
			return result.snapPoint ? result.snappedTime : frameTime;
		})();

		if (this.session.kind === "scrubbing") {
			this.session.currentTime = time;
		}
		this.lastMouseClientX = event.clientX;
		this.lastScrubScrollLeft = (this.scrubScroller ?? this.config.getRulerScrollEl())?.scrollLeft ?? 0;
		seekFromPointer(() => this.config.seek(time));
	}

	private handleMouseMove(event: MouseEvent): void {
		if (this.session.kind !== "scrubbing") return;
		if (typeof event.buttons === "number" && (event.buttons & 1) === 0 && (event as { isTrusted?: boolean }).isTrusted) {
			this.finishScrub(event);
			return;
		}
		this.scrub({ event, isElementSnappingEnabled: true });
		if (this.session.didStartFromRuler) {
			this.session.hasMoved = true;
		}
	}

	private handleMouseUp(event: MouseEvent): void {
		if (event.button !== 0) return;
		this.finishScrub(event);
	}

	private finishScrub(event: MouseEvent): void {
		if (this.session.kind !== "scrubbing") return;

		const session = this.session;
		this.config.setScrubbing(false);

		// The release owns the final position, even when no move/scroll event reported it.
		// A simple ruler click keeps its press-time rule (no element-edge snap).
		const scrolled = (this.scrubScroller?.scrollLeft ?? this.lastScrubScrollLeft) !== this.lastScrubScrollLeft;
		if (scrolled) session.hasMoved = true;
		if (session.didStartFromRuler && !session.hasMoved) {
			this.scrub({ event, isElementSnappingEnabled: false });
		} else if (scrolled || event.clientX !== this.lastMouseClientX) {
			this.scrub({ event, isElementSnappingEnabled: true });
		}

		if (session.currentTime !== null) {
			const releasedAt = session.currentTime;
			seekFromPointer(() => this.config.seek(releasedAt));
			this.config.setTimelineViewState({
				zoomLevel: this.config.zoomLevel,
				scrollLeft: this.config.getTracksScrollEl()?.scrollLeft ?? 0,
				playheadTime: session.currentTime,
			});
		}

		hapticPlayheadSnap(null);
		this.session = { kind: "idle" };
		this.deactivate();
	}
}

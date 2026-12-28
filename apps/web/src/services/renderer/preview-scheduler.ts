import type { AnyBaseNode } from "./nodes/base-node";
import type { RenderIssue } from "./compositor/types";

export interface PreviewRendererLike {
	fps: { numerator: number; denominator: number };
	lastFrameLate: Promise<void> | null;
	lastFrameIssues?: RenderIssue[];
	lastFrameMissingLayers?: RenderIssue[];
	showsOwnFrame(): boolean;
	isCompositorBlocked(): boolean;
	render(options: {
		node: AnyBaseNode;
		time: number;
		complete?: boolean;
		scrubBudgetMs?: number;
	}): Promise<boolean>;
}

export interface PreviewSnapshot {
	scene: AnyBaseNode;
	time: number;
	frame: number;
	playing: boolean;
	scrubbing: boolean;
}

export interface PreviewFrameKey {
	frame: number;
	scene: AnyBaseNode;
	rendererGen: number;
}

export interface PreviewPersistentFailure {
	error: unknown;
	frame: number;
	attempts: number;
}

export interface PreviewSchedulerMetrics {
	renderAttempts: number;
	blockedAttempts: number;
	failedAttempts: number;
	presentedFrames: number;
	availabilitySubscriptions: number;
}

export interface PreviewSchedulerOptions {
	getRenderer: () => PreviewRendererLike;
	getSnapshot: () => PreviewSnapshot | null;
	onCompositorAvailable: (listener: () => void) => () => void;
	onBeforeRender?: (snapshot: PreviewSnapshot, renderer: PreviewRendererLike) => void;
	onPresented?: (
		snapshot: PreviewSnapshot,
		info: { late: Promise<void> | null; incomplete: boolean; degraded: boolean; issues: RenderIssue[] },
	) => void;
	onRetryShaderFailures?: () => void;
	isLastFrameIncomplete?: () => boolean;
	isWarmingShaders?: () => boolean;
	onPersistentFailure?: (failure: PreviewPersistentFailure | null) => void;
	onError?: (error: unknown) => void;
	scrubBudgetMs?: number;
	maxFailureAttempts?: number;
	retryDelayMs?: number;
	requestFrame?: (cb: () => void) => number;
	cancelFrame?: (id: number) => void;
	setTimer?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
	clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

function keysEqual(a: PreviewFrameKey | null, b: PreviewFrameKey | null): boolean {
	return a !== null && b !== null && a.frame === b.frame && a.scene === b.scene && a.rendererGen === b.rendererGen;
}

/**
 * Coordinates program preview frame rendering with strict separation of requested,
 * in-flight, and presented keys (EDIT-14), bounded failure retries, and event-driven
 * suspension while the shared compositor is busy (PERF-12).
 */
export class PreviewFrameScheduler {
	private readonly options: PreviewSchedulerOptions;
	private readonly maxFailureAttempts: number;
	private readonly retryDelayMs: number;
	private readonly scrubBudgetMs: number;
	private readonly requestFrame: (cb: () => void) => number;
	private readonly cancelFrame: (id: number) => void;
	private readonly setTimer: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
	private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void;

	private stopped = false;
	private frameRequestId: number | null = null;
	private retryTimerId: ReturnType<typeof setTimeout> | null = null;
	private unsubscribeAvailable: (() => void) | null = null;

	private rendererGen = 1;
	private requestSequence = 0;
	private inFlight = false;
	private inFlightKey: PreviewFrameKey | null = null;
	private presentedKey: PreviewFrameKey | null = null;
	private incomplete = false;
	private hasShaderFailure = false;
	private pendingAfterInFlight = false;

	private failedKey: PreviewFrameKey | null = null;
	private failureAttempts = 0;
	private persistentFailure: PreviewPersistentFailure | null = null;

	private metrics: PreviewSchedulerMetrics = {
		renderAttempts: 0,
		blockedAttempts: 0,
		failedAttempts: 0,
		presentedFrames: 0,
		availabilitySubscriptions: 0,
	};

	constructor(options: PreviewSchedulerOptions) {
		this.options = options;
		this.maxFailureAttempts = options.maxFailureAttempts ?? 3;
		this.retryDelayMs = options.retryDelayMs ?? 80;
		this.scrubBudgetMs = options.scrubBudgetMs ?? 30;
		this.requestFrame = options.requestFrame ?? ((cb) => requestAnimationFrame(cb));
		this.cancelFrame = options.cancelFrame ?? ((id) => cancelAnimationFrame(id));
		this.setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
		this.clearTimer = options.clearTimer ?? ((id) => clearTimeout(id));
	}

	getMetrics(): PreviewSchedulerMetrics {
		return { ...this.metrics };
	}

	getPresentedKey(): PreviewFrameKey | null {
		return this.presentedKey;
	}

	isIncomplete(): boolean {
		return this.incomplete;
	}

	/** Invalidates the currently presented frame so the next tick redraws even at the same frame/scene. */
	invalidatePresented(): void {
		// A font replacement or GPU reset can arrive while the same frame is being
		// decoded. Do not let that old draw mark the newly invalidated frame clean.
		this.rendererGen += 1;
		this.presentedKey = null;
	}

	/** Called when the CanvasRenderer instance is replaced (e.g. canvas resize or fps change). */
	onRendererChanged(): void {
		this.rendererGen += 1;
		this.presentedKey = null;
		this.failedKey = null;
		this.failureAttempts = 0;
		this.setPersistentFailure(null);
		this.cancelRetryTimer();
		this.detachAvailabilityWaiter();
		this.schedule();
	}

	/** Schedules a render on the next animation frame (coalesced). */
	schedule(): void {
		if (this.stopped) return;
		if (this.inFlight) {
			this.pendingAfterInFlight = true;
			return;
		}
		// While waiting on an exclusive foreground compositor, retain only the latest request without spinning.
		if (this.unsubscribeAvailable !== null) {
			return;
		}
		if (this.frameRequestId === null) {
			this.frameRequestId = this.requestFrame(() => {
				this.frameRequestId = null;
				if (!this.stopped) this.tick();
			});
		}
	}

	/** Draws immediately in the current frame (used during active playback updates). */
	tickNow(): void {
		if (this.stopped) return;
		if (this.frameRequestId !== null) {
			this.cancelFrame(this.frameRequestId);
			this.frameRequestId = null;
		}
		if (this.unsubscribeAvailable !== null) {
			const renderer = this.options.getRenderer();
			if (renderer.isCompositorBlocked()) return;
			this.detachAvailabilityWaiter();
		}
		this.tick();
	}

	/** Explicit user-initiated retry after a persistent frame failure. */
	retryNow(): void {
		if (this.stopped) return;
		this.failedKey = null;
		this.failureAttempts = 0;
		this.presentedKey = null;
		this.setPersistentFailure(null);
		this.cancelRetryTimer();
		this.detachAvailabilityWaiter();
		this.schedule();
	}

	/** Explicit user-initiated retry for degraded frames caused by failed shader compilation (RF-05). */
	retryShaderFailures(): void {
		if (this.stopped) return;
		this.options.onRetryShaderFailures?.();
		this.invalidatePresented();
		this.schedule();
	}

	/** Called when a background shader compile finishes or a retried shader settles. */
	onShaderReady(): void {
		if (!this.incomplete && !this.hasShaderFailure) return;
		this.invalidatePresented();
		this.schedule();
	}

	dispose(): void {
		this.stopped = true;
		this.rendererGen += 1;
		if (this.frameRequestId !== null) {
			this.cancelFrame(this.frameRequestId);
			this.frameRequestId = null;
		}
		this.cancelRetryTimer();
		this.detachAvailabilityWaiter();
	}

	private setPersistentFailure(failure: PreviewPersistentFailure | null): void {
		if (this.persistentFailure === null && failure === null) return;
		this.persistentFailure = failure;
		this.options.onPersistentFailure?.(failure);
	}

	private cancelRetryTimer(): void {
		if (this.retryTimerId !== null) {
			this.clearTimer(this.retryTimerId);
			this.retryTimerId = null;
		}
	}

	private detachAvailabilityWaiter(): void {
		if (this.unsubscribeAvailable) {
			const off = this.unsubscribeAvailable;
			this.unsubscribeAvailable = null;
			this.metrics.availabilitySubscriptions = Math.max(0, this.metrics.availabilitySubscriptions - 1);
			off();
		}
	}

	private waitForCompositorAvailable(renderer: PreviewRendererLike): void {
		if (this.stopped || this.unsubscribeAvailable !== null) return;
		this.metrics.availabilitySubscriptions += 1;
		this.unsubscribeAvailable = this.options.onCompositorAvailable(() => {
			this.detachAvailabilityWaiter();
			this.schedule();
		});
		// Post-subscription check closes the race where the compositor released right before subscribing.
		if (!renderer.isCompositorBlocked()) {
			this.detachAvailabilityWaiter();
			this.schedule();
		}
	}

	private tick(): void {
		if (this.stopped || this.inFlight) return;
		const snapshot = this.options.getSnapshot();
		if (!snapshot) return;

		const renderer = this.options.getRenderer();
		const key: PreviewFrameKey = {
			frame: snapshot.frame,
			scene: snapshot.scene,
			rendererGen: this.rendererGen,
		};

		// A new requested key supersedes any previous failure counter or retry timer.
		if (this.failedKey && !keysEqual(this.failedKey, key)) {
			this.failedKey = null;
			this.failureAttempts = 0;
			this.setPersistentFailure(null);
			this.cancelRetryTimer();
		}

		// Already cleanly presented on this renderer: nothing to do.
		if (keysEqual(this.presentedKey, key) && renderer.showsOwnFrame()) {
			return;
		}

		// Exhausted automatic retries for this exact key: wait for user Retry or a newer frame/scene.
		if (keysEqual(this.failedKey, key) && this.failureAttempts >= this.maxFailureAttempts) {
			return;
		}

		// PERF-12: If the shared compositor is currently held by a foreground exclusive job,
		// suspend retries until availability notifies us instead of spinning at 60 Hz.
		if (renderer.isCompositorBlocked()) {
			this.metrics.blockedAttempts += 1;
			this.waitForCompositorAvailable(renderer);
			return;
		}

		this.cancelRetryTimer();
		this.inFlight = true;
		this.inFlightKey = key;
		this.pendingAfterInFlight = false;
		const seq = ++this.requestSequence;
		this.metrics.renderAttempts += 1;

		const stillFrame = !snapshot.playing;
		// Preroll and a renderer implementation may throw synchronously. Convert
		// those exceptions to a rejected promise without adding an extra async
		// hop to the normal frame/retry path.
		let renderPromise: Promise<boolean>;
		try {
			this.options.onBeforeRender?.(snapshot, renderer);
			renderPromise = renderer.render({
				node: snapshot.scene,
				time: snapshot.time,
				scrubBudgetMs: stillFrame ? this.scrubBudgetMs : undefined,
			});
		} catch (error) {
			renderPromise = Promise.reject(error);
		}
		renderPromise
			.then((rendered) => {
				if (this.stopped || key.rendererGen !== this.rendererGen) return;

				if (!rendered) {
					// Blocked mid-render by a foreground exclusive takeover: do NOT cache presentedKey,
					// do NOT count as a decode failure, and wait for compositor availability.
					this.metrics.blockedAttempts += 1;
					this.waitForCompositorAvailable(renderer);
					return;
				}

				const missingLayers = renderer.lastFrameMissingLayers ?? [];
				const issues = renderer.lastFrameIssues ?? [];
				const hasShaderFailure = issues.some((issue) => issue.kind === "shader-compile-failed");
				const late = renderer.lastFrameLate;
				const isIncomplete = Boolean(this.options.isLastFrameIncomplete?.());
				const isDegraded = isIncomplete || hasShaderFailure || missingLayers.length > 0;
				this.incomplete = isIncomplete;
				this.hasShaderFailure = hasShaderFailure;

				// Check if a newer frame/scene has already been requested while this draw was in flight.
				const latest = this.options.getSnapshot();
				const latestKey: PreviewFrameKey | null = latest
					? { frame: latest.frame, scene: latest.scene, rendererGen: this.rendererGen }
					: null;
				const superseded = latestKey !== null && !keysEqual(latestKey, key);

				// EDIT-14 + FX-12 + RF-05: Publish presentedKey ONLY after a clean draw for the current key
				// with no missing decoded layers, no cold/incomplete passes, and no shader compile failures.
				if (!superseded && !isDegraded) {
					this.presentedKey = key;
				} else if (isDegraded) {
					this.presentedKey = null;
				}

				// Clear failure state on successful draw.
				if (keysEqual(this.failedKey, key)) {
					this.failedKey = null;
					this.failureAttempts = 0;
				}
				this.setPersistentFailure(null);
				this.metrics.presentedFrames += 1;
				this.options.onPresented?.(snapshot, {
					late,
					incomplete: isIncomplete,
					degraded: isDegraded,
					issues,
				});

				if (late) {
					void late.then(() => {
						if (this.stopped || key.rendererGen !== this.rendererGen) return;
						// Coalesce late notification for the latest playhead without overwriting a newer presentation.
						if (this.requestSequence === seq || keysEqual(this.presentedKey, key)) {
							this.presentedKey = null;
							this.schedule();
						}
					});
				}

				if (isIncomplete && !this.options.isWarmingShaders?.()) {
					this.presentedKey = null;
					this.pendingAfterInFlight = true;
				}

				if (superseded) {
					this.pendingAfterInFlight = true;
				}
			})
			.catch((error) => {
				this.options.onError?.(error);
				if (this.stopped || key.rendererGen !== this.rendererGen) return;

				// EDIT-14: NEVER cache a failed frame as presented.
				if (keysEqual(this.presentedKey, key)) {
					this.presentedKey = null;
				}
				this.metrics.failedAttempts += 1;

				const latest = this.options.getSnapshot();
				const latestKey: PreviewFrameKey | null = latest
					? { frame: latest.frame, scene: latest.scene, rendererGen: this.rendererGen }
					: null;
				if (latestKey && !keysEqual(latestKey, key)) {
					// User already moved to a newer frame/scene; render that immediately instead of retrying the old one.
					this.pendingAfterInFlight = true;
					return;
				}

				if (keysEqual(this.failedKey, key)) {
					this.failureAttempts += 1;
				} else {
					this.failedKey = key;
					this.failureAttempts = 1;
				}

				if (this.failureAttempts < this.maxFailureAttempts) {
					const delay = this.retryDelayMs * this.failureAttempts;
					this.cancelRetryTimer();
					this.retryTimerId = this.setTimer(() => {
						this.retryTimerId = null;
						if (!this.stopped) this.schedule();
					}, delay);
				} else {
					this.setPersistentFailure({
						error,
						frame: key.frame,
						attempts: this.failureAttempts,
					});
				}
			})
			.finally(() => {
				this.inFlight = false;
				this.inFlightKey = null;
				if (this.stopped) return;
				// Only wake immediately if a newer request arrived while in-flight AND we aren't suspended on a busy compositor.
				if (this.pendingAfterInFlight && this.unsubscribeAvailable === null) {
					this.pendingAfterInFlight = false;
					this.schedule();
				}
			});
	}
}

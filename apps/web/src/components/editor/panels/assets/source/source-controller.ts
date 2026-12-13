import {
	adjustSourceBoundary,
	computeGotoOutSeconds,
	computeMarkInSeconds,
	computeMarkOutSeconds,
	markedRange,
	resolveMarkedFrameBounds,
	resolveSourceFrameRate,
	secondsToSourceFrame,
	slideSourceRange,
	sourceFrameToSeconds,
	totalSourceFrames,
	useSourceMarks,
	type SourceMarks,
} from "@/media/source-marks";
import type { MediaAsset } from "@/media/types";
import {
	consumePlayOnOpen,
	peekPlayOnOpen,
	useSourceStore,
	type SourceDiagnostics,
	type SourceErrorKind,
	type SourcePlaybackScope,
	type SourceTransportMode,
} from "./source-store";

export type SourceTranslateFn = (
	key: string,
	vars?: Record<string, string | number>,
) => string;

const defaultTranslate: SourceTranslateFn = (key, vars) => {
	if (!vars) return key;
	return key.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
};

/**
 * Strips URL schemes, queries, and POSIX / Windows directory prefixes so local filesystem paths
 * never leak into source headers, toasts, or error banners (EDIT-12).
 */
export function sanitizeSourceDisplayName(rawName: string): string {
	let candidate = rawName.trim();
	if (!candidate) return "Untitled media";

	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
		try {
			const parsed = new URL(candidate);
			candidate = decodeURIComponent(parsed.pathname);
		} catch {
			candidate = candidate.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
			const qIndex = candidate.search(/[?#]/);
			if (qIndex >= 0) candidate = candidate.slice(0, qIndex);
			try {
				candidate = decodeURIComponent(candidate);
			} catch {
				// Keep raw undecoded tail when malformed percent encoding is present.
			}
		}
	}

	const segments = candidate.split(/[/\\]+/).filter((part) => part.length > 0 && part !== "." && part !== "..");
	const base = segments.length > 0 ? segments[segments.length - 1]!.trim() : candidate.trim();
	return base || "Untitled media";
}

export interface SourceMediaElementLike {
	currentTime: number;
	readonly duration: number;
	readonly paused: boolean;
	readonly ended?: boolean;
	playbackRate: number;
	readonly error?: { readonly code?: number; readonly message?: string } | null;
	play: () => Promise<void>;
	pause: () => void;
	load?: () => void;
}

export interface SourceTransportSnapshot {
	assetId: string;
	time: number;
	playing: boolean;
	mode: SourceTransportMode;
	scope: SourcePlaybackScope;
	rate: number;
	requestToken: number;
	diagnostics: SourceDiagnostics;
	activeLoopCount: number;
	announcementCount: number;
}

export type SourceAssetInput = Pick<MediaAsset, "id" | "name" | "type" | "duration" | "fps">;

export interface CreateSourceTransportControllerOptions {
	asset: SourceAssetInput;
	hasSourceUrl: boolean;
	getMedia: () => SourceMediaElementLike | null;
	getMarks?: () => SourceMarks | undefined;
	onUpdate?: (snapshot: SourceTransportSnapshot) => void;
	translate?: SourceTranslateFn;
	raf?: (callback: (timestamp: number) => void) => number;
	caf?: (handle: number) => void;
	now?: () => number;
}

export interface SourceTransportController {
	getSnapshot: () => SourceTransportSnapshot;
	getRequestToken: () => number;
	stop: () => void;
	play: (options?: {
		rate?: number;
		scope?: SourcePlaybackScope;
		fromAutoplay?: boolean;
	}) => void;
	playSelection: (options?: { direction?: 1 | -1; rate?: number }) => void;
	toggle: () => void;
	shuttle: (direction: -1 | 0 | 1) => void;
	step: (frames: number) => void;
	seek: (seconds: number, options?: { preserveAutoplay?: boolean }) => void;
	markIn: () => void;
	markOut: () => void;
	clearMarks: () => void;
	clearIn: () => void;
	clearOut: () => void;
	gotoIn: () => void;
	gotoOut: () => void;
	gotoStart: () => void;
	gotoEnd: () => void;
	retry: () => boolean;
	setSourceUrlAvailable: (hasUrl: boolean) => void;
	onLoadStart: (token?: number) => void;
	onLoadTimeout: (token: number) => void;
	onLoadedMetadata: (token?: number) => void;
	onCanPlay: (token?: number) => void;
	onMediaPlay: (token?: number) => void;
	onMediaPause: (token?: number) => void;
	onTimeUpdate: (token?: number, currentTime?: number) => void;
	onSeeked: (token?: number, currentTime?: number) => void;
	onEnded: (token?: number) => void;
	onMediaError: (
		token?: number,
		mediaError?: { readonly code?: number; readonly message?: string } | null,
	) => void;
	dispose: () => void;
}

function clampShuttleRate(rate: number): number {
	if (!Number.isFinite(rate) || rate <= 1) return 1;
	return Math.min(8, rate);
}

export function createSourceTransportController(
	options: CreateSourceTransportControllerOptions,
): SourceTransportController {
	const { asset, getMedia, onUpdate } = options;
	const tr = options.translate ?? defaultTranslate;
	const getMarks = options.getMarks ?? (() => useSourceMarks.getState().marks[asset.id]);
	const raf =
		options.raf ??
		(typeof requestAnimationFrame === "function"
			? (cb: (ts: number) => void) => requestAnimationFrame(cb)
			: () => 0);
	const caf =
		options.caf ??
		(typeof cancelAnimationFrame === "function"
			? (id: number) => cancelAnimationFrame(id)
			: () => {});
	const now =
		options.now ??
		(typeof performance !== "undefined" ? () => performance.now() : () => Date.now());

	const displayName = sanitizeSourceDisplayName(asset.name);
	const isImage = asset.type === "image";

	let hasSourceUrl = options.hasSourceUrl;
	let disposed = false;
	let requestToken = 1;
	let playbackGeneration = 0;
	let forwardRafId: number | null = null;
	let reverseRafId: number | null = null;
	let reverseLastTimestamp = 0;

	let mode: SourceTransportMode = "stopped";
	let scope: SourcePlaybackScope = "free";
	let rate = 0;
	let time = 0;
	let completedSelectionBoundary: "in" | "out" | null = null;
	let pendingAutoplay = peekPlayOnOpen(asset.id);
	let announcementCount = 0;
	const announcedKeys = new Set<string>();

	const buildMissingMessage = () =>
		tr("«{name}» is unavailable. Relink the missing file to preview it.", {
			name: displayName,
		});

	const makeInitialDiagnostics = (): SourceDiagnostics => {
		if (!hasSourceUrl) {
			const key = `${asset.id}:${requestToken}:failed:missing`;
			announcedKeys.add(key);
			announcementCount += 1;
			return {
				assetId: asset.id,
				requestToken,
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
				announcementKey: key,
			};
		}
		if (isImage) {
			return {
				assetId: asset.id,
				requestToken,
				status: "ready",
			};
		}
		return {
			assetId: asset.id,
			requestToken,
			status: "loading",
		};
	};

	let diagnostics: SourceDiagnostics = makeInitialDiagnostics();

	const getActiveLoopCount = (): number =>
		(forwardRafId !== null ? 1 : 0) + (reverseRafId !== null ? 1 : 0);

	const getSnapshot = (): SourceTransportSnapshot => ({
		assetId: asset.id,
		time,
		playing: mode === "forward" || mode === "reverse",
		mode,
		scope,
		rate,
		requestToken,
		diagnostics,
		activeLoopCount: getActiveLoopCount(),
		announcementCount,
	});

	const isCurrentStoreAsset = (): boolean =>
		!disposed && useSourceStore.getState().assetId === asset.id;

	const publish = (): void => {
		if (disposed) return;
		if (isCurrentStoreAsset()) {
			const store = useSourceStore.getState();
			store.setTransport({
				assetId: asset.id,
				mode,
				scope,
				rate,
			});
			store.setAssetTime(asset.id, time);
			store.setDiagnostics(diagnostics);
		}
		onUpdate?.(getSnapshot());
	};

	const setDiagnosticState = (next: Omit<SourceDiagnostics, "announcementKey">): void => {
		if (disposed || next.requestToken < requestToken) return;
		if (next.status === "blocked" || next.status === "failed") {
			const kind = next.errorKind ?? "unknown";
			const key = `${asset.id}:${next.requestToken}:${next.status}:${kind}`;
			if (
				diagnostics.requestToken === next.requestToken &&
				diagnostics.status === next.status &&
				diagnostics.errorKind === kind &&
				diagnostics.announcementKey === key
			) {
				return;
			}
			if (!announcedKeys.has(key)) {
				announcedKeys.add(key);
				announcementCount += 1;
			}
			diagnostics = {
				...next,
				errorKind: kind,
				announcementKey: key,
			};
			return;
		}
		diagnostics = { ...next };
	};

	const cancelLoops = (): void => {
		if (forwardRafId !== null) {
			caf(forwardRafId);
			forwardRafId = null;
		}
		if (reverseRafId !== null) {
			caf(reverseRafId);
			reverseRafId = null;
		}
	};

	const resolveDuration = (): number => {
		if (asset.duration && Number.isFinite(asset.duration) && asset.duration > 0) {
			return asset.duration;
		}
		const m = getMedia();
		if (m && Number.isFinite(m.duration) && m.duration > 0) {
			return m.duration;
		}
		return 0;
	};

	const assetWithResolvedDuration = (): SourceAssetInput => ({
		...asset,
		duration: resolveDuration() || asset.duration,
	});

	const clearAutoplayIntent = (): void => {
		pendingAutoplay = false;
		consumePlayOnOpen(asset.id);
	};

	const stopInternal = ({ clearAutoplay }: { clearAutoplay: boolean }): void => {
		if (clearAutoplay) {
			clearAutoplayIntent();
		}
		playbackGeneration += 1;
		cancelLoops();
		mode = "stopped";
		rate = 0;
		const m = getMedia();
		if (m) {
			m.pause();
		}
		publish();
	};

	const stop = (): void => {
		stopInternal({ clearAutoplay: true });
	};

	const enforceForwardSelectionBoundary = (candidateTime: number): boolean => {
		if (scope !== "selection") return false;
		const resolvedAsset = assetWithResolvedDuration();
		const bounds = resolveMarkedFrameBounds({
			asset: resolvedAsset,
			marks: getMarks(),
		});
		if (!bounds) return false;
		const fpsRate = resolveSourceFrameRate(resolvedAsset);
		const crossedOut = fpsRate
			? secondsToSourceFrame(candidateTime, fpsRate) >= (bounds.outExclusiveFrame ?? Infinity) ||
				candidateTime >= bounds.end
			: candidateTime >= bounds.end;
		if (!crossedOut) return false;

		const m = getMedia();
		if (m) {
			m.currentTime = bounds.lastValidTime;
		}
		time = bounds.lastValidTime;
		completedSelectionBoundary = "out";
		stop();
		return true;
	};

	const startForwardLoop = (gen: number): void => {
		if (forwardRafId !== null) {
			caf(forwardRafId);
			forwardRafId = null;
		}
		const tick = () => {
			forwardRafId = null;
			if (disposed || gen !== playbackGeneration || mode !== "forward") return;
			const m = getMedia();
			if (!m) {
				stop();
				return;
			}
			const current = m.currentTime;
			if (enforceForwardSelectionBoundary(current)) {
				return;
			}
			time = current;
			forwardRafId = raf(tick);
			publish();
		};
		forwardRafId = raf(tick);
	};

	const classifyError = (
		error: unknown,
		mediaError?: { readonly code?: number; readonly message?: string } | null,
	): { status: "blocked" | "failed"; errorKind: SourceErrorKind; message: string; isAbort: boolean } => {
		const errName =
			error && typeof error === "object" && "name" in error && typeof error.name === "string"
				? error.name
				: "";

		if (errName === "AbortError") {
			return {
				status: "failed",
				errorKind: "unknown",
				message: "",
				isAbort: true,
			};
		}

		if (errName === "NotAllowedError") {
			return {
				status: "blocked",
				errorKind: "autoplay-blocked",
				message: tr(
					"Playback of «{name}» needs manual confirmation. Press Play to start.",
					{ name: displayName },
				),
				isAbort: false,
			};
		}

		if (!hasSourceUrl) {
			return {
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
				isAbort: false,
			};
		}

		const code = mediaError?.code;
		if (code === 1) {
			return {
				status: "failed",
				errorKind: "unknown",
				message: "",
				isAbort: true,
			};
		}
		if (code === 3 || errName === "EncodingError") {
			return {
				status: "failed",
				errorKind: "decode",
				message: tr(
					"«{name}» could not be decoded. Retry loading or relink a valid copy.",
					{ name: displayName },
				),
				isAbort: false,
			};
		}
		if (code === 4 || errName === "NotSupportedError") {
			return {
				status: "failed",
				errorKind: "unsupported",
				message: tr(
					"«{name}» uses an unreadable or unsupported format. Retry or relink a readable copy.",
					{ name: displayName },
				),
				isAbort: false,
			};
		}
		if (code === 2 || errName === "NetworkError") {
			return {
				status: "failed",
				errorKind: "network",
				message: tr("«{name}» could not be read. Retry loading the source.", {
					name: displayName,
				}),
				isAbort: false,
			};
		}
		return {
			status: "failed",
			errorKind: "unknown",
			message: tr("«{name}» could not be played. Retry or relink the file.", {
				name: displayName,
			}),
			isAbort: false,
		};
	};

	const play: SourceTransportController["play"] = ({
		rate: requestedRate = 1,
		scope: requestedScope = "free",
		fromAutoplay = false,
	} = {}) => {
		if (disposed || isImage) return;
		if (!hasSourceUrl) {
			cancelLoops();
			mode = "stopped";
			rate = 0;
			setDiagnosticState({
				assetId: asset.id,
				requestToken,
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
			});
			publish();
			return;
		}

		const m = getMedia();
		if (!m) return;

		cancelLoops();
		const reqToken = requestToken;
		const gen = ++playbackGeneration;
		const clampedRate = clampShuttleRate(requestedRate);
		const resolvedAsset = assetWithResolvedDuration();
		const fpsRate = resolveSourceFrameRate(resolvedAsset);
		const effectiveDuration = resolvedAsset.duration ?? 0;

		let effectiveScope: SourcePlaybackScope = requestedScope;
		if (effectiveScope === "selection") {
			const bounds = resolveMarkedFrameBounds({
				asset: resolvedAsset,
				marks: getMarks(),
			});
			if (!bounds) {
				effectiveScope = "free";
			} else {
				const curTime = m.currentTime;
				const needsSeekToIn = fpsRate
					? secondsToSourceFrame(curTime, fpsRate) < (bounds.inFrame ?? 0) ||
						secondsToSourceFrame(curTime, fpsRate) >= (bounds.outExclusiveFrame ?? Infinity) ||
						completedSelectionBoundary === "out"
					: curTime < bounds.start ||
						curTime >= bounds.end ||
						completedSelectionBoundary === "out";
				if (needsSeekToIn) {
					m.currentTime = bounds.start;
					time = bounds.start;
				} else {
					time = curTime;
				}
				completedSelectionBoundary = null;
			}
		}

		if (effectiveScope === "free") {
			completedSelectionBoundary = null;
			const atTrueEnd =
				Boolean(m.ended) ||
				(effectiveDuration > 0 &&
					(fpsRate
						? secondsToSourceFrame(m.currentTime, fpsRate) >=
							totalSourceFrames(effectiveDuration, fpsRate)
						: m.currentTime >= effectiveDuration));
			if (atTrueEnd) {
				m.currentTime = 0;
				time = 0;
			} else {
				time = m.currentTime;
			}
		}

		scope = effectiveScope;
		rate = clampedRate;
		mode = "pending";
		m.playbackRate = clampedRate;
		if (diagnostics.status === "blocked" && !fromAutoplay) {
			setDiagnosticState({
				assetId: asset.id,
				requestToken: reqToken,
				status: "loading",
			});
		}
		publish();

		let playPromise: Promise<void>;
		try {
			playPromise = m.play();
		} catch (syncError) {
			playPromise = Promise.reject(syncError);
		}

		void playPromise.then(
			() => {
				if (disposed || reqToken !== requestToken || gen !== playbackGeneration) {
					return;
				}
				clearAutoplayIntent();
				setDiagnosticState({
					assetId: asset.id,
					requestToken: reqToken,
					status: "ready",
				});
				if (enforceForwardSelectionBoundary(m.currentTime)) {
					return;
				}
				const alreadyForward = mode === "forward";
				mode = "forward";
				rate = clampedRate;
				scope = effectiveScope;
				time = m.currentTime;
				if (!alreadyForward || forwardRafId === null) {
					startForwardLoop(gen);
				}
				publish();
			},
			(error: unknown) => {
				if (disposed || reqToken !== requestToken || !isCurrentStoreAsset()) {
					cancelLoops();
					return;
				}
				if (gen !== playbackGeneration) {
					return;
				}
				cancelLoops();
				mode = "stopped";
				rate = 0;
				const classified = classifyError(error, m.error);
				if (classified.isAbort) {
					publish();
					return;
				}
				setDiagnosticState({
					assetId: asset.id,
					requestToken: reqToken,
					status: classified.status,
					errorKind: classified.errorKind,
					message: classified.message,
				});
				publish();
			},
		);
	};

	const runReverse = (
		requestedRate = 1,
		requestedScope: SourcePlaybackScope = "free",
	): void => {
		if (disposed || isImage) return;
		if (!hasSourceUrl) {
			cancelLoops();
			mode = "stopped";
			rate = 0;
			setDiagnosticState({
				assetId: asset.id,
				requestToken,
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
			});
			publish();
			return;
		}

		const m = getMedia();
		if (!m) return;

		clearAutoplayIntent();
		m.pause();
		cancelLoops();
		const gen = ++playbackGeneration;
		const clampedRate = clampShuttleRate(requestedRate);
		const resolvedAsset = assetWithResolvedDuration();
		const fpsRate = resolveSourceFrameRate(resolvedAsset);

		const bounds =
			requestedScope === "selection"
				? resolveMarkedFrameBounds({
						asset: resolvedAsset,
						marks: getMarks(),
					})
				: null;
		const effectiveScope: SourcePlaybackScope = bounds ? "selection" : "free";

		if (effectiveScope === "selection" && bounds) {
			const curTime = m.currentTime;
			const needsSeekToOut = fpsRate
				? secondsToSourceFrame(curTime, fpsRate) < (bounds.inFrame ?? 0) ||
					secondsToSourceFrame(curTime, fpsRate) >= (bounds.outExclusiveFrame ?? Infinity) ||
					completedSelectionBoundary === "in"
				: curTime <= bounds.start ||
					curTime >= bounds.end ||
					completedSelectionBoundary === "in";
			if (needsSeekToOut) {
				m.currentTime = bounds.lastValidTime;
				time = bounds.lastValidTime;
			} else {
				time = curTime;
			}
			completedSelectionBoundary = null;
			// Single-frame selection `[In, In+1)`: reverse audition starts and ends on that exact single frame.
			if (bounds.frameCount === 1 || bounds.lastValidTime <= bounds.start) {
				m.currentTime = bounds.start;
				time = bounds.start;
				completedSelectionBoundary = "in";
				mode = "stopped";
				scope = "selection";
				rate = 0;
				publish();
				return;
			}
		} else {
			completedSelectionBoundary = null;
			if (m.currentTime <= 0) {
				m.currentTime = 0;
				time = 0;
				mode = "stopped";
				scope = "free";
				rate = 0;
				publish();
				return;
			}
			time = m.currentTime;
		}

		mode = "reverse";
		scope = effectiveScope;
		rate = clampedRate;
		reverseLastTimestamp = now();

		const tickReverse = (timestamp: number) => {
			reverseRafId = null;
			if (disposed || gen !== playbackGeneration || mode !== "reverse") return;
			const currentMedia = getMedia();
			if (!currentMedia) {
				stop();
				return;
			}
			const elapsed = Math.max(0, (timestamp - reverseLastTimestamp) / 1000);
			reverseLastTimestamp = timestamp;

			const activeBounds =
				scope === "selection"
					? resolveMarkedFrameBounds({
							asset: assetWithResolvedDuration(),
							marks: getMarks(),
						})
					: null;
			const floorBound = activeBounds ? activeBounds.start : 0;
			const rawNext = currentMedia.currentTime - elapsed * rate;

			if (rawNext <= floorBound) {
				currentMedia.currentTime = floorBound;
				time = floorBound;
				if (activeBounds) {
					completedSelectionBoundary = "in";
				}
				stop();
				return;
			}

			currentMedia.currentTime = rawNext;
			time = rawNext;
			reverseRafId = raf(tickReverse);
			publish();
		};

		reverseRafId = raf(tickReverse);
		publish();
	};

	const seek = (
		targetSeconds: number,
		seekOptions?: { preserveAutoplay?: boolean },
	): void => {
		if (disposed) return;
		completedSelectionBoundary = null;
		stopInternal({ clearAutoplay: !seekOptions?.preserveAutoplay });
		const m = getMedia();
		const maxDur = resolveDuration();
		const clamped =
			maxDur > 0
				? Math.max(0, Math.min(maxDur, targetSeconds))
				: Math.max(0, targetSeconds);
		if (m) {
			m.currentTime = clamped;
		}
		time = clamped;
		publish();
	};

	const step = (frames: number): void => {
		if (disposed || isImage) return;
		completedSelectionBoundary = null;
		stop();
		const m = getMedia();
		const baseTime = m ? m.currentTime : time;
		const resolvedAsset = assetWithResolvedDuration();
		const maxDur = resolvedAsset.duration ?? 0;
		const fpsRate = resolveSourceFrameRate(resolvedAsset);

		let targetSeconds: number;
		if (fpsRate) {
			const currentFrame = secondsToSourceFrame(baseTime, fpsRate);
			const maxValidFrame =
				maxDur > 0
					? Math.max(0, totalSourceFrames(maxDur, fpsRate) - 1)
					: Number.POSITIVE_INFINITY;
			const targetFrame = Math.max(0, Math.min(maxValidFrame, currentFrame + frames));
			targetSeconds = sourceFrameToSeconds(targetFrame, fpsRate);
		} else {
			const raw = baseTime + frames / 30;
			targetSeconds = maxDur > 0 ? Math.max(0, Math.min(maxDur, raw)) : Math.max(0, raw);
		}

		if (m) {
			m.currentTime = targetSeconds;
		}
		time = targetSeconds;
		publish();
	};

	const markIn = (): void => {
		if (disposed || isImage) return;
		const m = getMedia();
		const currentSeconds = m ? m.currentTime : time;
		const exactIn = computeMarkInSeconds(assetWithResolvedDuration(), currentSeconds);
		completedSelectionBoundary = null;
		useSourceMarks.getState().setIn({ id: asset.id, seconds: exactIn });
	};

	const markOut = (): void => {
		if (disposed || isImage) return;
		const m = getMedia();
		const currentSeconds = m ? m.currentTime : time;
		const exactOut = computeMarkOutSeconds(assetWithResolvedDuration(), currentSeconds);
		completedSelectionBoundary = null;
		useSourceMarks.getState().setOut({ id: asset.id, seconds: exactOut });
	};

	const clearMarks = (): void => {
		completedSelectionBoundary = null;
		useSourceMarks.getState().clear({ id: asset.id });
	};

	const clearIn = (): void => {
		completedSelectionBoundary = null;
		useSourceMarks.getState().clearIn({ id: asset.id });
	};

	const clearOut = (): void => {
		completedSelectionBoundary = null;
		useSourceMarks.getState().clearOut({ id: asset.id });
	};

	const gotoIn = (): void => {
		const mark = getMarks()?.in;
		if (mark === undefined) return;
		const exactIn = computeMarkInSeconds(assetWithResolvedDuration(), mark);
		seek(exactIn);
	};

	const gotoOut = (): void => {
		const mark = getMarks()?.out;
		if (mark === undefined) return;
		const exactOutFrameTime = computeGotoOutSeconds(assetWithResolvedDuration(), mark);
		seek(exactOutFrameTime);
	};

	const gotoStart = (): void => {
		seek(0);
	};

	const gotoEnd = (): void => {
		seek(resolveDuration());
	};

	const toggle = (): void => {
		if (disposed || isImage) return;
		if (mode !== "stopped") {
			pendingAutoplay = false;
			consumePlayOnOpen(asset.id);
			stop();
			return;
		}
		play({ rate: 1, scope: "free" });
	};

	const shuttle = (direction: -1 | 0 | 1): void => {
		if (disposed || isImage) return;
		if (direction === 0) {
			pendingAutoplay = false;
			consumePlayOnOpen(asset.id);
			stop();
			return;
		}
		const activeScope: SourcePlaybackScope =
			mode !== "stopped" && scope === "selection" ? "selection" : "free";
		if (direction > 0) {
			const nextRate =
				mode === "forward" || mode === "pending"
					? clampShuttleRate((rate || 1) * 2)
					: 1;
			play({ rate: nextRate, scope: activeScope });
		} else {
			const nextRate = mode === "reverse" ? clampShuttleRate((rate || 1) * 2) : 1;
			runReverse(nextRate, activeScope);
		}
	};

	const playSelection: SourceTransportController["playSelection"] = ({
		direction = 1,
		rate: requestedRate = 1,
	} = {}) => {
		if (direction < 0) {
			runReverse(requestedRate, "selection");
		} else {
			play({ rate: requestedRate, scope: "selection" });
		}
	};

	const retry = (): boolean => {
		if (disposed) return false;
		if (diagnostics.status === "recovering" || diagnostics.status === "loading") {
			return false;
		}
		requestToken += 1;
		const token = requestToken;
		cancelLoops();
		mode = "stopped";
		rate = 0;

		if (!hasSourceUrl) {
			setDiagnosticState({
				assetId: asset.id,
				requestToken: token,
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
			});
			publish();
			return true;
		}

		setDiagnosticState({
			assetId: asset.id,
			requestToken: token,
			status: "recovering",
		});
		publish();
		const m = getMedia();
		m?.load?.();
		return true;
	};

	const setSourceUrlAvailable = (nextHasUrl: boolean): void => {
		if (disposed || hasSourceUrl === nextHasUrl) return;
		hasSourceUrl = nextHasUrl;
		requestToken += 1;
		cancelLoops();
		mode = "stopped";
		rate = 0;
		if (!hasSourceUrl) {
			setDiagnosticState({
				assetId: asset.id,
				requestToken,
				status: "failed",
				errorKind: "missing",
				message: buildMissingMessage(),
			});
		} else {
			setDiagnosticState({
				assetId: asset.id,
				requestToken,
				status: isImage ? "ready" : "loading",
			});
		}
		publish();
	};

	const onLoadStart = (token = requestToken): void => {
		if (disposed || token !== requestToken || !hasSourceUrl) return;
		if (diagnostics.status !== "recovering" && diagnostics.status !== "blocked") {
			setDiagnosticState({
				assetId: asset.id,
				requestToken: token,
				status: "loading",
			});
			publish();
		}
	};

	const onLoadedMetadata = (token = requestToken): void => {
		if (disposed || token !== requestToken) return;
		const m = getMedia();
		if (m) {
			time = m.currentTime;
		}
		publish();
	};

	const onCanPlay = (token = requestToken): void => {
		if (disposed || token !== requestToken) return;
		if (diagnostics.status !== "blocked") {
			setDiagnosticState({
				assetId: asset.id,
				requestToken: token,
				status: "ready",
			});
			publish();
		}
		if (
			mode === "stopped" &&
			diagnostics.status !== "blocked" &&
			(pendingAutoplay || peekPlayOnOpen(asset.id))
		) {
			pendingAutoplay = true;
			play({ rate: 1, scope: "free", fromAutoplay: true });
		}
	};

	const onMediaPlay = (token = requestToken): void => {
		if (disposed || token !== requestToken) return;
		if (mode === "reverse") {
			// Reverse uses paused element + rAF; ensure native playback never runs concurrently.
			getMedia()?.pause();
			return;
		}
		clearAutoplayIntent();
		setDiagnosticState({
			assetId: asset.id,
			requestToken: token,
			status: "ready",
		});
		const m = getMedia();
		if (m && enforceForwardSelectionBoundary(m.currentTime)) {
			return;
		}
		if (mode === "pending") {
			// Native "play" event fires before HTMLMediaElement.play() resolves; keep the same
			// playbackGeneration so the in-flight promise settles under the same ownership.
			const gen = playbackGeneration;
			mode = "forward";
			rate = rate || 1;
			if (m) {
				time = m.currentTime;
			}
			if (forwardRafId === null) {
				startForwardLoop(gen);
			}
			publish();
			return;
		}
		if (mode !== "forward") {
			const gen = ++playbackGeneration;
			mode = "forward";
			rate = rate || 1;
			if (m) {
				time = m.currentTime;
			}
			startForwardLoop(gen);
			publish();
		}
	};

	const onMediaPause = (token = requestToken): void => {
		if (disposed || token !== requestToken) return;
		// Reverse shuttle intentionally pauses the HTMLMediaElement while stepping backward via rAF.
		if (mode === "reverse" || mode === "pending") return;
		if (mode === "forward") {
			stop();
		}
	};

	const onTimeUpdate = (token = requestToken, currentTime?: number): void => {
		if (disposed || token !== requestToken) return;
		const m = getMedia();
		const nextTime = currentTime ?? m?.currentTime ?? time;
		if ((mode === "forward" || mode === "pending") && enforceForwardSelectionBoundary(nextTime)) {
			return;
		}
		if (mode === "stopped") {
			time = nextTime;
			publish();
		}
	};

	const onSeeked = (token = requestToken, currentTime?: number): void => {
		if (disposed || token !== requestToken) return;
		const m = getMedia();
		const nextTime = currentTime ?? m?.currentTime ?? time;
		if ((mode === "forward" || mode === "pending") && enforceForwardSelectionBoundary(nextTime)) {
			return;
		}
		time = nextTime;
		publish();
	};

	const onEnded = (token = requestToken): void => {
		if (disposed || token !== requestToken) return;
		if (scope === "selection") {
			const bounds = resolveMarkedFrameBounds({
				asset: assetWithResolvedDuration(),
				marks: getMarks(),
			});
			if (bounds) {
				const m = getMedia();
				if (m) m.currentTime = bounds.lastValidTime;
				time = bounds.lastValidTime;
				completedSelectionBoundary = "out";
			}
		}
		stop();
	};

	const onMediaError = (
		token = requestToken,
		mediaError?: { readonly code?: number; readonly message?: string } | null,
	): void => {
		if (disposed || token !== requestToken || !isCurrentStoreAsset()) return;
		playbackGeneration += 1;
		cancelLoops();
		mode = "stopped";
		rate = 0;
		const errInfo = mediaError ?? getMedia()?.error ?? { code: 4 };
		const classified = classifyError(null, errInfo);
		if (classified.isAbort) {
			publish();
			return;
		}
		setDiagnosticState({
			assetId: asset.id,
			requestToken: token,
			status: classified.status,
			errorKind: classified.errorKind,
			message: classified.message,
		});
		publish();
	};

	const dispose = (): void => {
		if (disposed) return;
		cancelLoops();
		playbackGeneration += 1;
		mode = "stopped";
		rate = 0;
		const m = getMedia();
		if (m) {
			m.pause();
		}
		if (isCurrentStoreAsset()) {
			useSourceStore.getState().setTransport({
				assetId: asset.id,
				mode: "stopped",
				scope: "free",
				rate: 0,
			});
		}
		disposed = true;
	};

	// Publish initial diagnostics/transport for the active asset.
	publish();

	return {
		getSnapshot,
		getRequestToken: () => requestToken,
		stop,
		play,
		playSelection,
		toggle,
		shuttle,
		step,
		seek,
		markIn,
		markOut,
		clearMarks,
		clearIn,
		clearOut,
		gotoIn,
		gotoOut,
		gotoStart,
		gotoEnd,
		retry,
		setSourceUrlAvailable,
		onLoadStart,
		onLoadTimeout(token) {
			if (token !== requestToken || !isCurrentStoreAsset()) return;
			if (diagnostics.status !== "loading" && diagnostics.status !== "recovering") return;
			stop();
			onMediaError(token, { code: 2 });
		},
		onLoadedMetadata,
		onCanPlay,
		onMediaPlay,
		onMediaPause,
		onTimeUpdate,
		onSeeked,
		onEnded,
		onMediaError,
		dispose,
	};
}

// ============================================================================
// Source Range Drag & Accessible Keyboard Slider Controller (EDIT-13)
// ============================================================================

export type SourceDragKind = "scrub" | "move-range" | "trim-in" | "trim-out";

export interface SourceBarRect {
	left: number;
	width: number;
}

export interface SourceRangeDragSession {
	readonly assetId: string;
	readonly pointerId: number;
	readonly kind: SourceDragKind;
	readonly startClientX: number;
	lastClientX: number;
	readonly barRect: SourceBarRect;
	readonly originMarks: SourceMarks | undefined;
	readonly originRange: { start: number; end: number } | null;
	readonly originTime: number;
	moved: boolean;
	previewMarks: SourceMarks | undefined;
}

export interface CreateSourceRangeDragControllerOptions {
	getAsset: () => Pick<MediaAsset, "id" | "type" | "duration" | "fps">;
	getDuration: () => number;
	getTime: () => number;
	getPersistedMarks?: (assetId: string) => SourceMarks | undefined;
	commitMarks?: (assetId: string, marks: SourceMarks | undefined) => void;
	onPreviewMarksChange?: (previewMarks: SourceMarks | undefined) => void;
	onSeek?: (seconds: number) => void;
	dragThresholdPx?: number;
}

export interface SourceRangeDragController {
	isDragging: () => boolean;
	getSession: () => SourceRangeDragSession | null;
	getPreviewMarks: () => SourceMarks | undefined;
	pointerDown: (args: {
		pointerId: number;
		clientX: number;
		barRect: SourceBarRect;
		kind?: SourceDragKind;
	}) => boolean;
	pointerMove: (args: {
		pointerId: number;
		clientX: number;
		barRect?: SourceBarRect;
	}) => boolean;
	pointerUp: (args: {
		pointerId: number;
		clientX: number;
		barRect?: SourceBarRect;
	}) => boolean;
	pointerCancel: (args: { pointerId: number }) => boolean;
	lostPointerCapture: (args: { pointerId: number }) => boolean;
	escape: () => boolean;
	abort: () => boolean;
}

function cloneMarks(marks: SourceMarks | undefined): SourceMarks | undefined {
	if (!marks || (marks.in === undefined && marks.out === undefined)) return undefined;
	return {
		...(marks.in !== undefined ? { in: marks.in } : {}),
		...(marks.out !== undefined ? { out: marks.out } : {}),
	};
}

export function createSourceRangeDragController(
	options: CreateSourceRangeDragControllerOptions,
): SourceRangeDragController {
	const {
		getAsset,
		getDuration,
		getTime,
		onPreviewMarksChange,
		onSeek,
		dragThresholdPx = 3,
	} = options;
	const getPersistedMarks =
		options.getPersistedMarks ?? ((id: string) => useSourceMarks.getState().marks[id]);
	const commitMarks =
		options.commitMarks ??
		((id: string, marks: SourceMarks | undefined) => {
			useSourceMarks.getState().setMarks({ id, marks });
		});

	let session: SourceRangeDragSession | null = null;

	const timeAtClientX = (clientX: number, rect: SourceBarRect, duration: number): number => {
		const width = Math.max(1, rect.width);
		const clampedX = Math.max(0, Math.min(clientX - rect.left, width));
		return (clampedX / width) * Math.max(0, duration);
	};

	const resolveDragMarks = ({
		active,
		clientX,
		rect,
		duration,
		asset,
	}: {
		active: SourceRangeDragSession;
		clientX: number;
		rect: SourceBarRect;
		duration: number;
		asset: Pick<MediaAsset, "id" | "type" | "duration" | "fps">;
	}): { moved: boolean; marks: SourceMarks | undefined } => {
		const effectiveClientX = Number.isFinite(clientX) ? clientX : active.lastClientX;
		const dx = effectiveClientX - active.startClientX;
		if (!active.moved && Math.abs(dx) < dragThresholdPx) {
			return { moved: false, marks: active.previewMarks };
		}
		const deltaSeconds = (dx / rect.width) * duration;
		const assetForMath = { ...asset, duration };

		if (active.kind === "move-range" && active.originRange) {
			const slid = slideSourceRange({
				originRange: active.originRange,
				deltaSeconds,
				duration,
				asset: assetForMath,
			});
			return { moved: true, marks: { in: slid.start, out: slid.end } };
		}
		if (active.kind === "trim-in") {
			const baseIn = active.originMarks?.in ?? active.originRange?.start ?? 0;
			return {
				moved: true,
				marks: adjustSourceBoundary({
					boundary: "in",
					marks: active.originMarks,
					targetSeconds: baseIn + deltaSeconds,
					duration,
					asset: assetForMath,
				}),
			};
		}
		if (active.kind === "trim-out") {
			const baseOut = active.originMarks?.out ?? active.originRange?.end ?? duration;
			return {
				moved: true,
				marks: adjustSourceBoundary({
					boundary: "out",
					marks: active.originMarks,
					targetSeconds: baseOut + deltaSeconds,
					duration,
					asset: assetForMath,
				}),
			};
		}
		return { moved: active.moved, marks: active.previewMarks };
	};

	const rollbackSession = (aborted: SourceRangeDragSession): void => {
		onPreviewMarksChange?.(undefined);
		// Defensively ensure persisted store holds exact origin marks.
		commitMarks(aborted.assetId, cloneMarks(aborted.originMarks));
		if (aborted.kind === "scrub" && aborted.moved) {
			onSeek?.(aborted.originTime);
		}
	};

	return {
		isDragging: () => session !== null,
		getSession: () => session,
		getPreviewMarks: () => session?.previewMarks,

		pointerDown: ({ pointerId, clientX, barRect, kind: explicitKind }) => {
			// Ignore secondary touches / pointers while an active drag session owns the bar (EDIT-13).
			if (session !== null) return false;
			const asset = getAsset();
			const duration = Math.max(0, getDuration());
			if (duration <= 0) return false;

			const persisted = cloneMarks(getPersistedMarks(asset.id));
			const activeRange = markedRange({
				asset: { ...asset, duration },
				marks: persisted,
			});
			const clickedTime = timeAtClientX(clientX, barRect, duration);

			let resolvedKind: SourceDragKind;
			if (explicitKind) {
				resolvedKind = explicitKind;
			} else if (
				activeRange &&
				clickedTime >= activeRange.start &&
				clickedTime <= activeRange.end
			) {
				resolvedKind = "move-range";
			} else {
				resolvedKind = "scrub";
			}

			session = {
				assetId: asset.id,
				pointerId,
				kind: resolvedKind,
				startClientX: clientX,
				lastClientX: clientX,
				barRect: { left: barRect.left, width: Math.max(1, barRect.width) },
				originMarks: persisted,
				originRange: activeRange ? { ...activeRange } : null,
				originTime: getTime(),
				moved: false,
				previewMarks: persisted,
			};

			if (resolvedKind === "scrub") {
				onSeek?.(clickedTime);
			}
			return true;
		},

		pointerMove: ({ pointerId, clientX, barRect }) => {
			if (!session || session.pointerId !== pointerId) return false;
			const asset = getAsset();
			if (asset.id !== session.assetId) {
				const stale = session;
				session = null;
				rollbackSession(stale);
				return false;
			}

			const duration = Math.max(0, getDuration());
			const rect = barRect
				? { left: barRect.left, width: Math.max(1, barRect.width) }
				: session.barRect;

			if (session.kind === "scrub") {
				if (Number.isFinite(clientX)) {
					session.lastClientX = clientX;
					if (Math.abs(clientX - session.startClientX) >= 1) {
						session.moved = true;
					}
					onSeek?.(timeAtClientX(clientX, rect, duration));
				}
				return true;
			}

			const resolved = resolveDragMarks({
				active: session,
				clientX,
				rect,
				duration,
				asset,
			});
			if (Number.isFinite(clientX)) {
				session.lastClientX = clientX;
			}
			if (!resolved.moved) {
				return true;
			}
			session.moved = true;
			session.previewMarks = resolved.marks;

			onPreviewMarksChange?.(cloneMarks(session.previewMarks));
			return true;
		},

		pointerUp: ({ pointerId, clientX, barRect }) => {
			if (!session || session.pointerId !== pointerId) return false;
			const finished = session;
			session = null;
			onPreviewMarksChange?.(undefined);

			const asset = getAsset();
			if (asset.id !== finished.assetId) {
				commitMarks(finished.assetId, cloneMarks(finished.originMarks));
				return false;
			}

			const duration = Math.max(0, getDuration());
			const rect = barRect
				? { left: barRect.left, width: Math.max(1, barRect.width) }
				: finished.barRect;

			const effectiveClientX = Number.isFinite(clientX) ? clientX : finished.lastClientX;

			if (finished.kind === "scrub") {
				if (effectiveClientX !== finished.lastClientX) {
					onSeek?.(timeAtClientX(effectiveClientX, rect, duration));
				}
				return true;
			}

			const resolved = resolveDragMarks({
				active: finished,
				clientX: effectiveClientX,
				rect,
				duration,
				asset,
			});

			if (resolved.moved && resolved.marks) {
				commitMarks(finished.assetId, cloneMarks(resolved.marks));
			} else if (finished.kind === "move-range" && !resolved.moved) {
				onSeek?.(timeAtClientX(effectiveClientX, rect, duration));
			}
			return true;
		},

		pointerCancel: ({ pointerId }) => {
			if (!session || session.pointerId !== pointerId) return false;
			const aborted = session;
			session = null;
			rollbackSession(aborted);
			return true;
		},

		lostPointerCapture: ({ pointerId }) => {
			if (!session || session.pointerId !== pointerId) return false;
			const aborted = session;
			session = null;
			rollbackSession(aborted);
			return true;
		},

		escape: () => {
			if (!session) return false;
			const aborted = session;
			session = null;
			rollbackSession(aborted);
			return true;
		},

		abort: () => {
			if (!session) return false;
			const aborted = session;
			session = null;
			rollbackSession(aborted);
			return true;
		},
	};
}

export interface HandleSourceSliderKeyInput {
	target: "playhead" | "in" | "out";
	key: string;
	shiftKey?: boolean;
	asset: Pick<MediaAsset, "id" | "type" | "duration" | "fps">;
	duration: number;
	currentTime: number;
	marks: SourceMarks | undefined;
	onSeek: (seconds: number) => void;
	onCommitMarks: (marks: SourceMarks | undefined) => void;
	onClearIn: () => void;
	onClearOut: () => void;
}

/**
 * Pure keyboard slider handler for Source playhead, In boundary, and Out boundary controls (EDIT-13).
 * Returns `true` when the key was handled.
 */
export function handleSourceSliderKeyDown(input: HandleSourceSliderKeyInput): boolean {
	const {
		target,
		key,
		shiftKey = false,
		asset,
		duration,
		currentTime,
		marks,
		onSeek,
		onCommitMarks,
		onClearIn,
		onClearOut,
	} = input;
	const safeDuration = Math.max(0, duration);
	if (safeDuration <= 0) return false;

	const assetWithDur = { ...asset, duration: safeDuration };
	const fpsRate = resolveSourceFrameRate(assetWithDur);
	const stepFrames = shiftKey || key === "PageUp" || key === "PageDown" ? 10 : 1;
	const stepSeconds = fpsRate
		? (stepFrames * fpsRate.denominator) / fpsRate.numerator
		: shiftKey || key === "PageUp" || key === "PageDown"
			? 1
			: 0.1;

	if (target === "playhead") {
		if (key === "ArrowLeft" || key === "ArrowDown" || key === "PageDown") {
			if (fpsRate) {
				const frame = Math.max(0, secondsToSourceFrame(currentTime, fpsRate) - stepFrames);
				onSeek(sourceFrameToSeconds(frame, fpsRate));
			} else {
				onSeek(Math.max(0, currentTime - stepSeconds));
			}
			return true;
		}
		if (key === "ArrowRight" || key === "ArrowUp" || key === "PageUp") {
			if (fpsRate) {
				const maxFrame = Math.max(0, totalSourceFrames(safeDuration, fpsRate) - 1);
				const frame = Math.min(maxFrame, secondsToSourceFrame(currentTime, fpsRate) + stepFrames);
				onSeek(sourceFrameToSeconds(frame, fpsRate));
			} else {
				onSeek(Math.min(safeDuration, currentTime + stepSeconds));
			}
			return true;
		}
		if (key === "Home") {
			onSeek(0);
			return true;
		}
		if (key === "End") {
			if (fpsRate) {
				const maxFrame = Math.max(0, totalSourceFrames(safeDuration, fpsRate) - 1);
				onSeek(sourceFrameToSeconds(maxFrame, fpsRate));
			} else {
				onSeek(safeDuration);
			}
			return true;
		}
		return false;
	}

	const boundary: "in" | "out" = target;
	if (key === "Backspace" || key === "Delete") {
		if (boundary === "in") onClearIn();
		else onClearOut();
		return true;
	}

	const baseValue =
		boundary === "in"
			? (marks?.in ?? 0)
			: (marks?.out ?? safeDuration);

	let nextTargetSeconds: number | null = null;
	if (key === "ArrowLeft" || key === "ArrowDown" || key === "PageDown") {
		nextTargetSeconds = baseValue - stepSeconds;
	} else if (key === "ArrowRight" || key === "ArrowUp" || key === "PageUp") {
		nextTargetSeconds = baseValue + stepSeconds;
	} else if (key === "Home") {
		nextTargetSeconds = 0;
	} else if (key === "End") {
		nextTargetSeconds = safeDuration;
	}

	if (nextTargetSeconds === null) return false;

	const adjusted = adjustSourceBoundary({
		boundary,
		marks,
		targetSeconds: nextTargetSeconds,
		duration: safeDuration,
		asset: assetWithDur,
	});
	onCommitMarks(adjusted);
	return true;
}

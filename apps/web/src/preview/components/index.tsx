"use client";

import { onFontReady } from "@/fonts/bundled";
import { useSecondaries } from "@/colour/grade/secondaries/view";
import { useLayerProxies } from "@/montage/layer-proxies";
import { playbackTracks } from "@/montage/compositions";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { useContainerSize } from "@/hooks/use-container-size";
import { usePlayerFullscreen } from "@/preview/hooks/use-player-fullscreen";
import { cn } from "@/utils/ui";
import { formatOf } from "@/preview/canvas-format";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { frameRateToFloat } from "@/fps/utils";
import { useActionHandler } from "@/actions/use-action-handler";
import {
	CanvasRenderer,
	onCompositorAvailable,
	onCompositorTakeover,
	previewDecodeScale,
} from "@/services/renderer/canvas-renderer";
import { isWarming, onShaderReady } from "@/services/renderer/compositor/pipeline-warmup";
import { wasmCompositor } from "@/services/renderer/compositor/wasm-compositor";
import { prerollUpcomingClips } from "@/services/renderer/preroll";
import {
	PreviewFrameScheduler,
	type PreviewPersistentFailure,
} from "@/services/renderer/preview-scheduler";
import type { RenderIssue } from "@/services/renderer/compositor/types";
import {
	PreviewRenderIssuesNotice,
	previewIssuesSignature,
} from "./render-issues-notice";
import { setThumbnailsPaused } from "@/services/video-cache/thumbnails";
import { TICKS_PER_SECOND } from "@/wasm";
import { buildScene } from "@/services/renderer/scene-builder";
import { PreviewOverlayLayer } from "./overlay-layer";
import { PreviewInteractionOverlay } from "./preview-interaction-overlay";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import type {
	PreviewOverlayControl,
	PreviewOverlayInstance,
} from "@/preview/overlays";
import { PreviewContextMenu } from "./context-menu";
import { PreviewToolbar } from "./toolbar";
import { SourcePlayer } from "@/components/editor/panels/assets/source/source-monitor";
import {
	PreviewViewportProvider,
	usePreviewViewportState,
} from "./preview-viewport";
import { effectiveQuality, QUALITY_FACTOR, usePlaybackQuality } from "@/preview/playback-quality";
import { t } from "@/i18n";
import { PlayerTitle } from "./player-title";
export { PlayerTitle };
import { PlayerDropHint, usePlayerDrop } from "./player-drop";
import { ScopesStrip } from "@/colour/scopes/strip";

/** Preview frames are decoded this much sharper than the screen needs (clips zoomed in, Zoom Punch). */
const DECODE_HEADROOM = 1.25;
/** Scrubbing: how long a video layer may take to reach the hand's time before the frame shows its last one. */
const SCRUB_LAYER_BUDGET_MS = 30;

function usePreviewSize() {
	const canvasSize = useEditor(
		(e) => e.project.getActive()?.settings.canvasSize,
	);

	return {
		width: canvasSize?.width,
		height: canvasSize?.height,
	};
}

function normalizeWheelDelta({
	delta,
	deltaMode,
	pageSize,
}: {
	delta: number;
	deltaMode: number;
	pageSize: number;
}): number {
	if (deltaMode === WheelEvent.DOM_DELTA_LINE) {
		return delta * 16;
	}

	if (deltaMode === WheelEvent.DOM_DELTA_PAGE) {
		return delta * pageSize;
	}

	return delta;
}

export function PreviewPanel({
	overlayControls,
	overlayInstances,
	onOverlayVisibilityChange,
}: {
	overlayControls: PreviewOverlayControl[];
	overlayInstances: PreviewOverlayInstance[];
	onOverlayVisibilityChange: (params: {
		overlayId: string;
		isVisible: boolean;
	}) => void;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [container, setContainer] = useState<HTMLDivElement | null>(null);
	const { isFullscreen, toggleFullscreen } = usePlayerFullscreen();
	// CapCut ⇧⌘F: the player full screen, like its button.
	useActionHandler("player-fullscreen", () => toggleFullscreen(), undefined);
	const handleContainerRef = useCallback((node: HTMLDivElement | null) => {
		containerRef.current = node;
		setContainer(node);
	}, []);
	// A tile dropped on the player goes on the timeline at the playhead (player-drop.tsx).
	const { over: dropOver, dropProps } = usePlayerDrop();

	return (
		<div
			ref={handleContainerRef}
			{...dropProps}
			data-preview-fullscreen={isFullscreen ? "true" : undefined}
			className={cn(
				"panel bg-background flex min-h-0 min-w-0 flex-col",
				isFullscreen ? "fixed inset-0 z-[60]" : "relative size-full rounded-sm border",
			)}
		>
			<PreviewCanvas
				container={container}
				isFullscreen={isFullscreen}
				onToggleFullscreen={toggleFullscreen}
				overlayControls={overlayControls}
				overlayInstances={overlayInstances}
				onOverlayVisibilityChange={onOverlayVisibilityChange}
			/>
			<RenderTreeController />
			{dropOver && <PlayerDropHint />}
		</div>
	);
}

function RenderTreeController() {
	const editor = useEditor();
	const tracks = useEditor(
		(e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveScene().tracks,
	);
	const mediaAssets = useEditor((e) => e.media.getAssets());
	// Only the background: the project object changes on every zoom/scroll save,
	// which re-ran a deep compare of every track here (296 clips: several ms).
	const background = useEditor(
		(e) => e.project.getActiveOrNull()?.settings.background ?? null,
		["project"],
	);
	const scenes = useEditor((e) => e.scenes.getScenes());
	const proxyVersion = useLayerProxies((s) => s.version);
	// the grading window's key view (Matte / Highlight) is put into the picture by buildScene (preview only)
	const gradeView = useSecondaries((s) => s.view);
	const gradeSample = useSecondaries((s) => s.sample);

	const { width, height } = usePreviewSize();

	// Inputs are immutable store snapshots: identity changes exactly when they do.
	// biome-ignore lint/correctness/useExhaustiveDependencies: scenes, the proxy version and the grade view change the picture though the effect reads them through the editor
	useEffect(() => {
		if (!background) return;

		const duration = editor.timeline.getTotalDuration();
		const renderTree = buildScene({
			// Remotion AI Compositions play as their inner clips; AI layers go to the Remotion overlay.
			tracks: playbackTracks(editor, tracks),
			mediaAssets,
			duration,
			canvasSize: { width, height },
			background,
			isPreview: true,
		});

		editor.renderer.setRenderTree({ renderTree });
	}, [tracks, scenes, mediaAssets, background, width, height, editor, proxyVersion, gradeView, gradeSample]);

	return null;
}

function PreviewCanvas({
	container,
	isFullscreen,
	onToggleFullscreen,
	overlayControls,
	overlayInstances,
	onOverlayVisibilityChange,
}: {
	container: HTMLElement | null;
	isFullscreen: boolean;
	onToggleFullscreen: () => void;
	overlayControls: PreviewOverlayControl[];
	overlayInstances: PreviewOverlayInstance[];
	onOverlayVisibilityChange: (params: {
		overlayId: string;
		isVisible: boolean;
	}) => void;
}) {
	const canvasMountRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const schedulerRef = useRef<PreviewFrameScheduler | null>(null);
	const [previewFailure, setPreviewFailure] = useState<PreviewPersistentFailure | null>(null);
	const [previewIssues, setPreviewIssues] = useState<RenderIssue[]>([]);
	const [shaderRetryState, setShaderRetryState] = useState({
		canRetry: false,
		attemptsUsed: 0,
		maxRetries: 3,
	});
	const previewIssuesSigRef = useRef("");
	const { width: nativeWidth, height: nativeHeight } = usePreviewSize();
	const viewportSize = useContainerSize({ containerRef: viewportRef });
	const editor = useEditor();
	// Settings only (same object across zoom/scroll saves, unlike the project).
	const projectSettings = useEditor(
		(e) => e.project.getActive().settings,
		["project"],
	);
	// The scene is read in the frame loop below, not subscribed to: a subscription re-rendered the whole
	// preview (toolbar, overlays, context menu, source player) on every timeline edit for nothing.
	const viewport = usePreviewViewportState({
		canvasHeight: nativeHeight,
		canvasWidth: nativeWidth,
		viewportHeight: viewportSize.height,
		viewportRef,
		viewportWidth: viewportSize.width,
	});
	const { canPan, panByScreenDelta, scaleZoom } = viewport;

	const renderer = useMemo(() => {
		return new CanvasRenderer({
			width: nativeWidth,
			height: nativeHeight,
			fps: projectSettings.fps,
			capDecodeSize: true,
		});
	}, [nativeWidth, nativeHeight, projectSettings.fps]);

	// WebGPU presents directly. WebGL keeps the player's last frame separate from effects thumbnails.
	useEffect(() => {
		const mount = canvasMountRef.current;
		if (!mount) return;
		const outputCanvas = renderer.getPreviewCanvas();
		outputCanvas.style.display = "block";
		outputCanvas.style.width = "100%";
		outputCanvas.style.height = "100%";
		mount.appendChild(outputCanvas);
		return () => {
			if (outputCanvas.parentElement === mount) {
				mount.removeChild(outputCanvas);
			}
		};
	}, [renderer]);

	// Frames are requested only when the picture can change: the playhead moved (seek, playback), the
	// scene changed, another renderer drew into the shared compositor (export, snapshot), or a frame could
	// not be drawn yet. A requestAnimationFrame loop used to run forever: on an idle editor that was a full
	// frame on the main thread 60–120 times a second.
	const wakeRef = useRef<() => void>(() => {});

	// Filmstrip thumbnails decode only while the preview neither plays nor scrubs.
	useEffect(() => {
		const sync = () => setThumbnailsPaused(editor.playback.getIsPlaying() || editor.playback.getIsScrubbing());
		sync();
		const unsubscribe = editor.playback.subscribe(sync);
		return () => {
			unsubscribe();
			setThumbnailsPaused(false);
		};
	}, [editor.playback]);

	// Video frames as sharp as the picture on screen in device pixels (a 4K project in a ~900 px panel: a quarter
	// of the pixels per frame), with headroom for zoomed-in clips; in 1/8 steps so a resize re-decodes rarely, and
	// smaller only once the size has settled.
	const sceneWidth = viewport.sceneWidth;
	const appliedScaleRef = useRef(0);
	const quality = usePlaybackQuality(effectiveQuality);
	useEffect(() => {
		if (!nativeWidth || !sceneWidth) return;
		const scale = previewDecodeScale({
			sceneWidth,
			canvasWidth: nativeWidth,
			devicePixelRatio: window.devicePixelRatio,
			headroom: DECODE_HEADROOM,
		}) * QUALITY_FACTOR[quality];
		const apply = () => {
			appliedScaleRef.current = scale;
			if (renderer.setDecodeScale(scale)) {
				schedulerRef.current?.invalidatePresented();
				wakeRef.current();
			}
		};
		if (scale >= appliedScaleRef.current) {
			apply();
			return;
		}
		const timer = setTimeout(apply, 400);
		return () => clearTimeout(timer);
	}, [renderer, sceneWidth, nativeWidth, quality]);

	useEffect(() => {
		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => renderer,
			getSnapshot: () => {
				const renderTree = editor.renderer.getRenderTree();
				if (!renderTree) return null;
				// The preview axis shows the frame under the pointer on the timeline; the playhead's otherwise.
				const renderTime = Math.min(
					editor.playback.getPreviewTime() ?? editor.playback.getCurrentTime(),
					editor.timeline.getLastFrameTime(),
				);
				const ticksPerFrame = Math.max(
					1,
					Math.round((TICKS_PER_SECOND * renderer.fps.denominator) / renderer.fps.numerator),
				);
				const frame = Math.floor(renderTime / ticksPerFrame);
				return {
					scene: renderTree,
					time: renderTime,
					frame,
					playing: editor.playback.getIsPlaying(),
					scrubbing: editor.playback.getIsScrubbing(),
				};
			},
			onCompositorAvailable,
			onBeforeRender: (snapshot, activeRenderer) => {
				// Also where the playhead rests (not while scrubbing): Play then starts with the next cut's decoder ready.
				if (snapshot.playing || !snapshot.scrubbing) {
					prerollUpcomingClips({
						renderer: activeRenderer as CanvasRenderer,
						root: snapshot.scene,
						time: snapshot.time,
						throttle: snapshot.playing,
					});
				}
			},
			onPresented: (snapshot, { late, issues }) => {
				const failedShaderIds = issues
					.filter((issue) => issue.kind === "shader-compile-failed" && issue.shader)
					.map((issue) => issue.shader!);
				const retry = renderer.getFailedShaderRetryState(failedShaderIds);
				const nextSig = `${previewIssuesSignature(issues)}|retry:${retry.canRetry}:${retry.attemptsUsed}/${retry.maxRetries}`;
				if (nextSig !== previewIssuesSigRef.current) {
					previewIssuesSigRef.current = nextSig;
					setPreviewIssues(issues.length > 0 ? [...issues] : []);
					setShaderRetryState(retry);
				}
				// Speed tests (perf-core.mjs) count the frames the player really shows; nothing happens unless they ask.
				const stats = (
					window as { __previewStats?: { frames: number; frame: number; at: number; partial?: number } }
				).__previewStats;
				if (stats) {
					stats.frames++;
					stats.frame = snapshot.frame;
					stats.at = performance.now();
					// a layer still showed its last frame (scrubbing)
					if (late) stats.partial = (stats.partial ?? 0) + 1;
				}
			},
			onRetryShaderFailures: () => {
				renderer.retryFailedShaders();
			},
			isLastFrameIncomplete: () => wasmCompositor.lastFrameIncomplete,
			isWarmingShaders: () => isWarming(wasmCompositor.getOwnerDevice()),
			onPersistentFailure: (failure) => setPreviewFailure(failure),
			onError: (error) => console.error("Preview frame failed", error),
			scrubBudgetMs: SCRUB_LAYER_BUDGET_MS,
		});
		schedulerRef.current = scheduler;
		const schedule = () => scheduler.schedule();
		wakeRef.current = schedule;
		schedule();

		const unsubscribers = [
			editor.playback.subscribe(schedule),
			// Playback advances in its own animation frame: draw in that same frame, as the old loop could.
			editor.playback.onUpdate(() => scheduler.tickNow()),
			editor.renderer.subscribe(schedule),
			editor.timeline.subscribe(schedule),
			editor.playback.onPreviewTime(schedule),
			onCompositorTakeover(schedule),
			// a downloaded font replaced its stand-in: the paused frame shows the real letters
			onFontReady(() => {
				scheduler.invalidatePresented();
				schedule();
			}),
			onShaderReady((event) => {
				const owner = wasmCompositor.getOwnerDevice();
				if (owner && event && event.device !== owner) return;
				scheduler.onShaderReady();
			}),
			(() => {
				const onGpuLost = () => {
					scheduler.invalidatePresented();
					schedule();
				};
				window.addEventListener("gz-gpu-device-lost", onGpuLost);
				return () => window.removeEventListener("gz-gpu-device-lost", onGpuLost);
			})(),
		];
		return () => {
			scheduler.dispose();
			if (schedulerRef.current === scheduler) schedulerRef.current = null;
			for (const unsubscribe of unsubscribers) unsubscribe();
			wakeRef.current = () => {};
		};
	}, [renderer, editor.playback, editor.renderer, editor.timeline]);

	useEffect(() => {
		const container = viewportRef.current;
		if (!container) return;

		let pendingZoomDelta = 0;
		let pendingPanDeltaX = 0;
		let pendingPanDeltaY = 0;
		let zoomRafId: ReturnType<typeof requestAnimationFrame> | null = null;
		let panRafId: ReturnType<typeof requestAnimationFrame> | null = null;

		const onWheel = (event: WheelEvent) => {
			const normalizedDeltaX = normalizeWheelDelta({
				delta: event.deltaX,
				deltaMode: event.deltaMode,
				pageSize: container.clientWidth,
			});
			const normalizedDeltaY = normalizeWheelDelta({
				delta: event.deltaY,
				deltaMode: event.deltaMode,
				pageSize: container.clientHeight,
			});
			const isZoomGesture = event.ctrlKey || event.metaKey;
			if (isZoomGesture) {
				event.preventDefault();
				pendingZoomDelta += normalizedDeltaY;

				if (zoomRafId === null) {
					zoomRafId = requestAnimationFrame(() => {
						const cappedDelta =
							Math.sign(pendingZoomDelta) *
							Math.min(Math.abs(pendingZoomDelta), 30);
						const zoomFactor = Math.exp(-cappedDelta / 300);

						scaleZoom({ factor: zoomFactor });
						pendingZoomDelta = 0;
						zoomRafId = null;
					});
				}

				return;
			}

			if (!canPan) {
				return;
			}

			if (normalizedDeltaX === 0 && normalizedDeltaY === 0) {
				return;
			}

			event.preventDefault();
			pendingPanDeltaX += normalizedDeltaX;
			pendingPanDeltaY += normalizedDeltaY;

			if (panRafId === null) {
				panRafId = requestAnimationFrame(() => {
					panByScreenDelta({
						deltaX: pendingPanDeltaX,
						deltaY: pendingPanDeltaY,
					});
					pendingPanDeltaX = 0;
					pendingPanDeltaY = 0;
					panRafId = null;
				});
			}
		};

		container.addEventListener("wheel", onWheel, {
			capture: true,
			passive: false,
		});

		return () => {
			container.removeEventListener("wheel", onWheel, {
				capture: true,
			});
			if (zoomRafId !== null) {
				cancelAnimationFrame(zoomRafId);
			}
			if (panRafId !== null) {
				cancelAnimationFrame(panRafId);
			}
		};
	}, [canPan, panByScreenDelta, scaleZoom]);

	return (
		<PreviewViewportProvider value={viewport}>
			<div className="flex size-full min-h-0 min-w-0 flex-col">
				{/* Covering the window (player full screen), the title row is the window's title bar: room for the
				    traffic lights on the left, and it drags the window (studio-titlebar). In the editor the row is gone
				    (design review 05.11: «Player» over the player only took height from the picture): the name stays for
				    VoiceOver, ≡ moves to the end of the player's bar. */}
				{isFullscreen ? (
					<div className="studio-titlebar flex h-9 shrink-0 items-center justify-between px-3 text-sm font-medium" data-player-title>
						<PlayerTitle />
					</div>
				) : (
					<div className="sr-only" data-player-title>
						<PlayerTitle />
					</div>
				)}
				{/* A press on the player's empty margin (outside the frame's own area) deselects, as beside the frame. */}
				<div
					className="relative flex min-h-0 min-w-0 flex-1 p-1 pb-0"
					onPointerDown={(event) => {
						if (event.target === event.currentTarget && event.button === 0) editor.selection.clearSelection();
					}}
				>
					<ContextMenu>
						<ContextMenuTrigger asChild>
							<div
								ref={viewportRef}
								className="relative flex size-full min-h-0 min-w-0 items-center justify-center overflow-hidden"
							>
							<div
								ref={canvasMountRef}
								data-preview-frame=""
								className="absolute block border"
								style={{
									left: viewport.sceneLeft,
									top: viewport.sceneTop,
									width: viewport.sceneWidth,
									height: viewport.sceneHeight,
									background:
										projectSettings.background.type === "blur"
											? "transparent"
											: projectSettings.background.color,
								}}
							/>
								<PreviewOverlayLayer
									instances={overlayInstances}
									plane="under-interaction"
								/>
								{!previewFailure && (
									<EmptyPreviewFormatPill
										centerX={viewport.sceneLeft + viewport.sceneWidth / 2}
										centerY={viewport.sceneTop + viewport.sceneHeight / 2}
										sceneWidth={viewport.sceneWidth}
										canvasSize={projectSettings.canvasSize}
										fps={projectSettings.fps}
									/>
								)}
								<PreviewInteractionOverlay />
								<PreviewOverlayLayer
									instances={overlayInstances}
									plane="over-interaction"
								/>
								{!previewFailure && previewIssues.length > 0 && (
									<PreviewRenderIssuesNotice
										issues={previewIssues}
										onRetry={() => schedulerRef.current?.retryShaderFailures()}
										canRetry={shaderRetryState.canRetry}
										retryAttempts={shaderRetryState.attemptsUsed}
										maxRetries={shaderRetryState.maxRetries}
									/>
								)}
								{previewFailure && (
									<div
										role="alert"
										aria-live="assertive"
										className="text-foreground absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-md border border-[var(--gz-err-border)] bg-[var(--gz-s3)] px-3 py-1.5 text-xs"
									>
										<span>{t("Preview frame failed to render")}</span>
										<button
											type="button"
											onClick={() => schedulerRef.current?.retryNow()}
											className="bg-primary text-primary-foreground rounded px-2 py-0.5 text-xs font-medium hover:opacity-90"
										>
											{t("Retry")}
										</button>
									</div>
								)}
							</div>
						</ContextMenuTrigger>
						<PreviewContextMenu
							onToggleFullscreen={onToggleFullscreen}
							container={container}
							overlayControls={overlayControls}
							onOverlayVisibilityChange={onOverlayVisibilityChange}
						/>
					</ContextMenu>
					{/* A media item clicked in Media plays here, over the timeline's picture. */}
					<SourcePlayer isFullscreen={isFullscreen} onToggleFullscreen={onToggleFullscreen} />
				</div>
				{/* The colour scopes (src/colour/scopes): a strip between the picture and the bar, nothing while closed. */}
				<ScopesStrip />
				<PreviewToolbar isFullscreen={isFullscreen} onToggleFullscreen={onToggleFullscreen} />
			</div>
		</PreviewViewportProvider>
	);
}

/** Calm format pill text for an empty preview canvas (e.g. "16:9 · 1920×1080 · 30 fps"). */
export function formatEmptyPreviewLabel({
	canvasSize,
	fps,
}: {
	canvasSize: { width: number; height: number };
	fps: Parameters<typeof frameRateToFloat>[0];
}): string {
	const ratio = formatOf(canvasSize) ?? dimensionToAspectRatio(canvasSize);
	const rate = frameRateToFloat(fps);
	const ntsc = [23.976, 29.97, 59.94].find((value) => Math.abs(value - rate) < 0.01);
	const fpsText = `${ntsc ?? Number(rate.toFixed(2))} fps`;
	return `${ratio} · ${canvasSize.width}×${canvasSize.height} · ${fpsText}`;
}

/** Understated format pill shown only when the timeline has zero clips; pointer-events-none with no blur/transitions. */
const EmptyPreviewFormatPill = memo(function EmptyPreviewFormatPill({
	centerX,
	centerY,
	sceneWidth,
	canvasSize,
	fps,
}: {
	centerX: number;
	centerY: number;
	sceneWidth: number;
	canvasSize: { width: number; height: number };
	fps: Parameters<typeof frameRateToFloat>[0];
}) {
	const t = useT();
	const isEmpty = useEditor((e) => {
		const scene = e.scenes.getActiveSceneOrNull();
		if (!scene) return true;
		const tracks = [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio];
		return tracks.every((track) => track.elements.length === 0);
	}, ["timeline", "scenes"]);

	if (!isEmpty) return null;

	return (
		<>
			<div
				data-preview-empty-format=""
				aria-hidden="true"
				className="pointer-events-none absolute z-[1] max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 truncate rounded-full border border-white/10 bg-black/55 px-3 py-1 font-mono text-[11px] tracking-wide text-white/65 tabular-nums select-none"
				style={{
					left: centerX,
					top: centerY,
					maxWidth: sceneWidth > 16 ? sceneWidth - 16 : undefined,
				}}
			>
				{formatEmptyPreviewLabel({ canvasSize, fps })}
			</div>
			{sceneWidth >= 220 && (
				<div
					data-preview-empty-hint=""
					aria-hidden="true"
					className="pointer-events-none absolute z-[1] max-w-[calc(100%-2rem)] -translate-x-1/2 truncate text-center text-[11px] text-white/45 select-none"
					style={{
						left: centerX,
						top: centerY + 24,
						maxWidth: sceneWidth - 24,
					}}
				>
					{t("Drop media or add text to the timeline")}
				</div>
			)}
		</>
	);
});



"use client";

import { useT } from "@/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft01Icon, FullScreenIcon, MoreHorizontalIcon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useResizeObserver } from "@/hooks/use-resize-observer";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import {
	buildLandingElement,
	computeGotoOutSeconds,
	formatSourceMarkedDuration,
	formatSourcePosition,
	formatSourceTotalDuration,
	markedRange,
	useSourceMarks,
	type SourceMarks,
} from "@/media/source-marks";
import type { MediaAsset } from "@/media/types";
import { pickFolderAndRelink } from "@/relink/offline";
import { sayFittedToVideo } from "@/sound/fitted";
import { mediaIndex } from "@/timeline/drag-media";
import { addAssetsAtPlayhead } from "@/timeline/placement/row-place";
import { cn } from "@/utils/ui";
import {
	createSourceRangeDragController,
	createSourceTransportController,
	handleSourceSliderKeyDown,
	sanitizeSourceDisplayName,
	type SourceDragKind,
	type SourceRangeDragController,
	type SourceTransportController,
	type SourceTransportSnapshot,
} from "./source-controller";
import {
	SOURCE_SCOPE_ATTR,
	sourceControls,
	takeOpenAt,
	useSourceStore,
	type SourceControls,
} from "./source-store";
import { useAssetUrl, useWaveformPeaks, WaveformBars } from "./tile-media";

/** Puts the marked range (or the whole item) on the timeline at the playhead. */
export function insertSourceRange({ editor, asset }: { editor: EditorCore; asset: MediaAsset }): void {
	const element = buildLandingElement({
		asset,
		startTime: editor.playback.getCurrentTime(),
		tracks: editor.scenes.getActiveSceneOrNull()?.tracks,
	});
	editor.timeline.insertElement({ element, placement: { mode: "auto" } });
	// a song cut to the video's end says so, with the whole song one click away (sound/fitted.ts)
	sayFittedToVideo(editor, asset, element);
}

/**
 * into the row on the main track — at the cut after the clip under the playhead — and the playhead goes to the new
 * clip's end, so the next «+» lays the next clip after it; a sound goes under the film at the playhead. Several items
 * go in their order, as one undo step.
 */
export function insertMediaIntoRow({ editor, assets }: { editor: EditorCore; assets: readonly MediaAsset[] }): void {
	if (assets.length === 1 && assets[0].type === "audio") {
		insertSourceRange({ editor, asset: assets[0] });
		return;
	}
	addAssetsAtPlayhead({ editor, assets });
}

/**
 * Source preview in the main player (as in CapCut): a media item clicked in Media plays here with its own playhead,
 * scrub bar and In/Out, over the timeline's picture, so the Media tiles never move. Space / J K L / I O / ← → act on
 * it while the focus is in Media or here; double-click on the tile, ↵ or «Insert» put only the marked range on the
 * timeline at the playhead. The timeline's picture comes back with ✕, when the timeline plays or on a press in the
 * timeline.
 */
type SourceViewportProps = {
	isFullscreen: boolean;
	onToggleFullscreen: () => void;
};

export function SourcePlayer({ isFullscreen, onToggleFullscreen }: SourceViewportProps) {
	const editor = useEditor();
	const assetId = useSourceStore((state) => state.assetId);
	const close = useSourceStore((state) => state.close);
	const asset = useEditor(
		(e) => (assetId ? mediaIndex(e.media.getAssets()).get(assetId) ?? null : null),
		["media"],
	);
	useEffect(() => {
		if (assetId && !asset) close();
	}, [assetId, asset, close]);
	useEffect(() => {
		if (!assetId) return;
		const offPlay = editor.playback.subscribe(() => {
			if (editor.playback.getIsPlaying()) close();
		});
		// Any press in the timeline (ruler, a clip, an empty row) goes back to the timeline's picture. Not a selection
		// change by itself: an insert from the source selects the new clip, and the source stays for the next range.
		const onPress = (event: PointerEvent) => {
			if ((event.target as Element | null)?.closest?.('section[data-timeline-panel]')) close();
		};
		document.addEventListener("pointerdown", onPress, true);
		return () => {
			offPlay();
			document.removeEventListener("pointerdown", onPress, true);
		};
	}, [assetId, close, editor]);
	if (!asset) return null;
	return (
		<Monitor
			key={asset.id}
			asset={asset}
			editor={editor}
			onClose={close}
			isFullscreen={isFullscreen}
			onToggleFullscreen={onToggleFullscreen}
		/>
	);
}

function Monitor({
	asset,
	editor,
	onClose,
	isFullscreen,
	onToggleFullscreen,
}: { asset: MediaAsset; editor: EditorCore; onClose: () => void } & SourceViewportProps) {
	const tr = useT();
	const url = useAssetUrl(asset);
	const media = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
	// React clears the ref before passive cleanup. Stop the old element here, while
	// it is still reachable, so switching sources never leaves a detached player.
	const bindMedia = useCallback((next: HTMLVideoElement | HTMLAudioElement | null) => {
		if (media.current && media.current !== next) media.current.pause();
		media.current = next;
	}, []);
	const root = useRef<HTMLDivElement>(null);
	const secondaryActions = useRef<HTMLDivElement>(null);
	const moreButton = useRef<HTMLButtonElement>(null);
	const [layout, setLayout] = useState({ compact: true, short: true });
	const [moreOpen, setMoreOpen] = useState(false);
	useEffect(() => {
		// The player's existing Escape shortcut exits full screen in the capture phase.
		// Close this menu too, so it cannot linger over the restored, smaller panel.
		setMoreOpen(false);
	}, [isFullscreen]);
	const onResize = useCallback((entry: ResizeObserverEntry) => {
		const compact = entry.contentRect.width < 640;
		const short = entry.contentRect.height < 280;
		// Move keyboard focus before hiding the optional controls. The media and transport
		// stay in the same DOM positions: resizing must not restart playback or clear marks.
		if (compact && secondaryActions.current?.contains(document.activeElement)) {
			moreButton.current?.focus({ preventScroll: true });
		}
		setLayout((previous) =>
			previous.compact === compact && previous.short === short ? previous : { compact, short },
		);
	}, []);
	useResizeObserver({ ref: root, onResize });
	const marks = useSourceMarks((state) => state.marks[asset.id]);
	const clearMarks = useSourceMarks((state) => state.clear);
	const [previewMarks, setPreviewMarks] = useState<SourceMarks | undefined>(undefined);

	const duration = asset.duration ?? 0;
	const isImage = asset.type === "image";
	const peaks = useWaveformPeaks(asset.type === "audio" ? asset : null, 120);
	const displayName = sanitizeSourceDisplayName(asset.name);

	const trRef = useRef(tr);
	trRef.current = tr;
	const assetRef = useRef(asset);
	assetRef.current = asset;

	const [snapshot, setSnapshot] = useState<SourceTransportSnapshot>(() => ({
		assetId: asset.id,
		time: 0,
		playing: false,
		mode: "stopped",
		scope: "free",
		rate: 0,
		requestToken: 1,
		diagnostics: {
			assetId: asset.id,
			requestToken: 1,
			status: !url ? "failed" : isImage ? "ready" : "loading",
			...(!url
				? {
						errorKind: "missing" as const,
						message: tr("«{name}» is unavailable. Relink the missing file to preview it.", {
							name: displayName,
						}),
						announcementKey: `${asset.id}:1:failed:missing`,
					}
				: {}),
		},
		activeLoopCount: 0,
		announcementCount: !url ? 1 : 0,
	}));

	const controllerRef = useRef<SourceTransportController | null>(null);

	// The source monitor's Insert (↵ with I / O marked) stays the pro edit at the playhead (pro-core H).
	const insert = useCallback(() => {
		const currentAsset = assetRef.current;
		insertSourceRange({ editor, asset: currentAsset });
		const activeRange = markedRange({ asset: currentAsset });
		const safeName = sanitizeSourceDisplayName(currentAsset.name);
		if (activeRange) {
			const formatted = formatSourceMarkedDuration({
				asset: currentAsset,
				range: activeRange,
				translate: trRef.current,
			});
			toast.success(
				trRef.current("Inserted {duration} of «{name}»", {
					duration: formatted.label,
					name: safeName,
				}),
				{ duration: 1500 },
			);
		} else {
			toast.success(
				trRef.current("Inserted «{name}»", {
					name: safeName,
				}),
				{ duration: 1500 },
			);
		}
	}, [editor]);

	const insertRef = useRef(insert);
	insertRef.current = insert;

	useEffect(() => {
		const ctrl = createSourceTransportController({
			asset: assetRef.current,
			hasSourceUrl: Boolean(url),
			getMedia: () => media.current,
			onUpdate: (next) => setSnapshot(next),
			translate: (key, vars) => trRef.current(key, vars),
		});
		controllerRef.current = ctrl;

		const controls: SourceControls = {
			toggle: () => ctrl.toggle(),
			shuttle: (direction) => ctrl.shuttle(direction),
			step: (frames) => ctrl.step(frames),
			markIn: () => ctrl.markIn(),
			markOut: () => ctrl.markOut(),
			clearMarks: () => ctrl.clearMarks(),
			clearIn: () => ctrl.clearIn(),
			clearOut: () => ctrl.clearOut(),
			gotoIn: () => ctrl.gotoIn(),
			gotoOut: () => ctrl.gotoOut(),
			gotoStart: () => ctrl.gotoStart(),
			gotoEnd: () => ctrl.gotoEnd(),
			seek: (seconds) => ctrl.seek(seconds),
			insert: () => insertRef.current(),
			playSelection: (opts) => ctrl.playSelection(opts),
			retry: () => {
				ctrl.retry();
			},
		};
		sourceControls.current = controls;

		// Opened by a mark on a hovered tile: open at that mark's timestamp without cancelling play-on-open.
		const at = takeOpenAt(asset.id);
		if (at !== null) {
			ctrl.seek(at, { preserveAutoplay: true });
		}

		return () => {
			if (sourceControls.current === controls) {
				sourceControls.current = null;
			}
			ctrl.dispose();
			controllerRef.current = null;
		};
		// Controller lifetime is strictly bound to asset.id; url availability updates are pushed via setSourceUrlAvailable below.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [asset.id]);

	useEffect(() => {
		controllerRef.current?.setSourceUrlAvailable(Boolean(url));
	}, [url]);

	const { time, playing, scope: playbackScope, diagnostics, requestToken } = snapshot;
	useEffect(() => {
		if (diagnostics.status !== "loading" && diagnostics.status !== "recovering") return;
		const ctrl = controllerRef.current;
		const timeout = window.setTimeout(() => ctrl?.onLoadTimeout(requestToken), 30_000);
		return () => window.clearTimeout(timeout);
	}, [diagnostics.status, requestToken]);
	const effectiveMarks = previewMarks ?? marks;
	const effectiveRange = markedRange({ asset, marks: effectiveMarks });
	const posText = formatSourcePosition({ seconds: time, asset });
	const totalText = formatSourceTotalDuration({ duration, asset });
	const markedInfo = effectiveRange
		? formatSourceMarkedDuration({ asset, range: effectiveRange, translate: tr })
		: null;

	const selectionPlaying = playing && playbackScope === "selection";
	const toggleSelectionPlayback = () => {
		if (selectionPlaying) controllerRef.current?.stop();
		else controllerRef.current?.playSelection({ direction: 1, rate: 1 });
	};
	const positionLabel = tr("Position {current} of {total}", { current: posText, total: totalText });
	const inLabel = tr("Mark source In point (I)");
	const outLabel = tr("Mark source Out point (O)");
	const expandLabel = isFullscreen
		? tr("Return source preview to its panel (Esc)")
		: tr("Expand source preview");

	const showDiagnosticBanner =
		diagnostics.status === "blocked" ||
		diagnostics.status === "failed" ||
		diagnostics.status === "recovering";

	return (
		<div
			ref={root}
			tabIndex={-1}
			data-source-monitor
			{...{ [SOURCE_SCOPE_ATTR]: "" }}
			data-source-layout={layout.compact ? "compact" : "wide"}
			data-source-short={layout.short || undefined}
			className={cn(
				"group/source absolute inset-0 z-20 flex min-w-0 flex-col overflow-y-auto bg-[var(--gz-stage)] p-2 outline-none",
				layout.short ? "gap-1" : "gap-2",
			)}
			onPointerDown={() => {
				// Clicking anywhere in the source preview makes it the keyboard target (Space, I, O…).
				if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true });
			}}
		>
			<div className="flex min-w-0 shrink-0 items-center gap-1.5">
				<span className="rounded border border-[var(--gz-line)] bg-[var(--gz-s2)] px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-muted-foreground group-focus-within/source:border-[var(--gz-accent-border)] group-focus-within/source:bg-[var(--gz-accent-soft)] group-focus-within/source:text-foreground">
					SOURCE
				</span>
				<span className="min-w-0 flex-1 truncate text-xs" title={displayName} translate="no" data-source-title>
					{displayName}
				</span>
				<Button
					variant="ghost"
					size="icon"
					className="size-7 shrink-0"
					data-source-expand
					aria-label={expandLabel}
					title={expandLabel}
					aria-pressed={isFullscreen}
					onClick={onToggleFullscreen}
				>
					<HugeiconsIcon icon={FullScreenIcon} className="size-3.5" />
				</Button>
				{/* The way back to the edit remains available even when media fails to load. */}
				<button
					type="button"
					data-source-back
					aria-label={tr("Back to the timeline")}
					title={tr("Back to the timeline's picture")}
					className={cn(
						"bg-foreground text-background hover:bg-foreground/90 focus-visible:ring-ring flex h-7 shrink-0 items-center justify-center gap-1 rounded-full text-[11px] font-medium focus-visible:ring-2 focus-visible:outline-hidden",
						layout.compact ? "w-7" : "pr-2.5 pl-2",
					)}
					onClick={() => {
						controllerRef.current?.stop();
						onClose();
					}}
				>
					<HugeiconsIcon icon={ArrowLeft01Icon} className="size-3" />
					<span className={layout.compact ? "sr-only" : undefined}>{tr("Back to timeline")}</span>
				</button>
			</div>

			{/* Single deduplicated live region announcing current-asset diagnostic state once (EDIT-12). */}
			<div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-source-live-region>
				{(diagnostics.status === "blocked" || diagnostics.status === "failed") && diagnostics.message
					? diagnostics.message
					: ""}
			</div>

			<div
				data-source-media
				className="relative flex min-h-16 flex-1 items-center justify-center overflow-hidden rounded bg-black ring-1 ring-inset ring-white/[0.06]"
			>
				{isImage ? (
					url ? (
						// eslint-disable-next-line @next/next/no-img-element
						<img
							key={requestToken}
							src={url}
							alt={displayName}
							className="max-h-full max-w-full object-contain"
							onLoad={() => controllerRef.current?.onCanPlay(requestToken)}
							onError={() =>
								controllerRef.current?.onMediaError(requestToken, {
									code: 3,
									message: "Image decode failed",
								})
							}
						/>
					) : null
				) : asset.type === "video" ? (
					url ? (
						// biome-ignore lint/a11y/useMediaCaption: source preview of the user's own clip
						// eslint-disable-next-line jsx-a11y/media-has-caption
						<video
							ref={bindMedia}
							src={url}
							preload="auto"
							playsInline
							className="size-full cursor-pointer object-contain"
							onClick={() => controllerRef.current?.toggle()}
							onLoadStart={() => controllerRef.current?.onLoadStart(requestToken)}
							onLoadedMetadata={() => controllerRef.current?.onLoadedMetadata(requestToken)}
							onCanPlay={() => controllerRef.current?.onCanPlay(requestToken)}
							onPlay={() => controllerRef.current?.onMediaPlay(requestToken)}
							onPause={() => controllerRef.current?.onMediaPause(requestToken)}
							onTimeUpdate={(e) =>
								controllerRef.current?.onTimeUpdate(requestToken, e.currentTarget.currentTime)
							}
							onSeeked={(e) =>
								controllerRef.current?.onSeeked(requestToken, e.currentTarget.currentTime)
							}
							onEnded={() => controllerRef.current?.onEnded(requestToken)}
							onError={(e) =>
								controllerRef.current?.onMediaError(requestToken, e.currentTarget.error)
							}
						/>
					) : null
				) : (
					<div className="text-primary/80 flex h-1/3 w-full items-center px-4">
						<WaveformBars peaks={peaks} className="h-full w-full" />
						{url ? (
							// eslint-disable-next-line jsx-a11y/media-has-caption
							<audio
								ref={bindMedia}
								src={url}
								preload="auto"
								onLoadStart={() => controllerRef.current?.onLoadStart(requestToken)}
								onLoadedMetadata={() => controllerRef.current?.onLoadedMetadata(requestToken)}
								onCanPlay={() => controllerRef.current?.onCanPlay(requestToken)}
								onPlay={() => controllerRef.current?.onMediaPlay(requestToken)}
								onPause={() => controllerRef.current?.onMediaPause(requestToken)}
								onTimeUpdate={(e) =>
									controllerRef.current?.onTimeUpdate(requestToken, e.currentTarget.currentTime)
								}
								onSeeked={(e) =>
									controllerRef.current?.onSeeked(requestToken, e.currentTarget.currentTime)
								}
								onEnded={() => controllerRef.current?.onEnded(requestToken)}
								onError={(e) =>
									controllerRef.current?.onMediaError(requestToken, e.currentTarget.error)
								}
							/>
						) : null}
					</div>
				)}

				{!showDiagnosticBanner && (diagnostics.status === "loading" || (asset.type === "audio" && peaks === null)) && (
					<div data-source-loading="" aria-label={tr("Loading…")} role="progressbar" className="pointer-events-none absolute inset-x-[30%] bottom-2 h-0.5 overflow-hidden rounded-full bg-white/10">
						<span className="gaziyav-progress-wait bg-primary absolute inset-y-0 w-1/3 rounded-full" />
					</div>
				)}
				{showDiagnosticBanner && (
					<div
						data-source-diagnostic={diagnostics.status}
						className="bg-[var(--gz-s3)] border-[var(--gz-line-float)] text-foreground absolute inset-x-2 bottom-2 flex max-h-[calc(100%_-_1rem)] flex-wrap items-center justify-between gap-2 overflow-y-auto rounded-md border p-2 text-xs"
					>
						<p className="min-w-0 flex-1">
							{diagnostics.status === "recovering"
								? tr("Retrying «{name}»…", { name: displayName })
								: (diagnostics.message ??
									tr("«{name}» could not be played.", { name: displayName }))}
						</p>
						<div className="flex shrink-0 items-center gap-1.5">
							{diagnostics.status === "blocked" ? (
								<Button
									size="sm"
									className="h-6 px-2 text-[11px]"
									data-source-manual-play
									onClick={() => controllerRef.current?.play({ rate: 1, scope: "free" })}
								>
									{tr("Play")}
								</Button>
							) : (
								<>
									{url && (
										<Button
											size="sm"
											variant="secondary"
											className="h-6 px-2 text-[11px]"
											data-source-retry
											disabled={diagnostics.status === "recovering"}
											onClick={() => controllerRef.current?.retry()}
										>
											{diagnostics.status === "recovering" ? tr("Retrying…") : tr("Retry")}
										</Button>
									)}
									<Button
										size="sm"
										variant="outline"
										className="h-6 px-2 text-[11px]"
										data-source-relink
										onClick={() => pickFolderAndRelink(editor)}
									>
										{tr("Relink…")}
									</Button>
								</>
							)}
						</div>
					</div>
				)}
			</div>

			{!isImage && (
				<>
					<ScrubBar
						asset={asset}
						duration={duration}
						time={time}
						posText={posText}
						range={effectiveRange}
						marks={effectiveMarks}
						onPreviewMarksChange={setPreviewMarks}
						onSeek={(t) => controllerRef.current?.seek(t)}
						onClearIn={() => controllerRef.current?.clearIn()}
						onClearOut={() => controllerRef.current?.clearOut()}
					/>
					<div className="flex min-w-0 shrink-0 items-center gap-1" data-source-transport>
						<Button
							variant="ghost"
							size="icon"
							className={cn(
								"size-7 shrink-0 transition-none hover:bg-[var(--gz-hover)] focus-visible:ring-2 focus-visible:ring-ring",
								playing && "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)]",
							)}
							data-source-play-free
							data-source-play-state={playing ? "playing" : "paused"}
							aria-pressed={playing}
							aria-label={playing ? tr("Pause source") : tr("Play source")}
							title={playing ? tr("Pause source") : tr("Play source")}
							onClick={() => controllerRef.current?.toggle()}
						>
							<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3.5" />
						</Button>
						<span
							data-source-timecode
							data-timecode=""
							aria-label={positionLabel}
							title={positionLabel}
							className="text-muted-foreground min-w-0 flex-1 truncate font-mono text-[10px] tabular-nums"
						>
							{posText}{!layout.compact && (" / " + totalText)}
						</span>
						{markedInfo && (
							<span
								data-source-marked-duration
								data-timecode=""
								aria-label={tr("Marked duration: {duration}", { duration: markedInfo.accessibleLabel })}
								title={markedInfo.accessibleLabel}
								className={cn(
									"h-5 max-w-[20%] min-w-0 truncate rounded border border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] px-1.5 font-mono text-[10px] leading-[18px] text-foreground tabular-nums",
									layout.compact && "hidden",
								)}
							>
								{markedInfo.label}
							</span>
						)}
						<div
							ref={secondaryActions}
							className={cn("flex max-w-[45%] min-w-0 items-center gap-1", layout.compact && "hidden")}
						>
							<Button
								variant={selectionPlaying ? "secondary" : "outline"}
								size="sm"
								className="h-7 min-w-0 shrink px-1.5 text-[10px]"
								data-source-play-selection
								disabled={!effectiveRange}
								aria-label={selectionPlaying ? tr("Stop selection playback") : tr("Play Selection")}
								title={selectionPlaying ? tr("Stop selection playback") : tr("Play marked [In, Out) selection")}
								onClick={toggleSelectionPlayback}
							>
								<span className="truncate">{selectionPlaying ? tr("Stop Selection") : tr("Play Selection")}</span>
							</Button>
							<Button
								variant="ghost"
								size="sm"
								className="h-7 shrink-0 px-1 text-[10px]"
								title={tr("Clear In/Out (⌥X)")}
								aria-label={tr("Clear In/Out (⌥X)")}
								disabled={!effectiveRange}
								onClick={() => clearMarks({ id: asset.id })}
								data-source-clear
							>
								{tr("Clear")}
							</Button>
						</div>
						{/* Primary boundary controls stay fixed at the right as marks appear or the panel changes size.
						    Only these literal editing abbreviations bypass the generic fade In/Out translations. */}
						<Button
							variant="outline"
							size="sm"
							className={cn(
								"h-7 shrink-0 px-2 text-[11px] tabular-nums",
								effectiveMarks?.in !== undefined && "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground",
							)}
							title={inLabel}
							aria-label={inLabel}
							onClick={() => controllerRef.current?.markIn()}
							data-source-mark="in"
							data-source-mark-active={effectiveMarks?.in !== undefined ? "true" : undefined}
						>
							<span translate="no">In</span>
						</Button>
						<Button
							variant="outline"
							size="sm"
							className={cn(
								"h-7 shrink-0 px-2 text-[11px] tabular-nums",
								effectiveMarks?.out !== undefined && "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground",
							)}
							title={outLabel}
							aria-label={outLabel}
							onClick={() => controllerRef.current?.markOut()}
							data-source-mark="out"
							data-source-mark-active={effectiveMarks?.out !== undefined ? "true" : undefined}
						>
							<span translate="no">Out</span>
						</Button>
						<DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
							<DropdownMenuTrigger asChild>
								<Button
									ref={moreButton}
									variant="ghost"
									size="icon"
									className="size-7 shrink-0"
									data-source-more
									aria-label={tr("More source controls")}
									title={tr("More source controls")}
								>
									<HugeiconsIcon icon={MoreHorizontalIcon} className="size-3.5" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent
								align="end"
								className="max-w-[calc(100vw-1rem)]"
								onCloseAutoFocus={(event) => {
									event.preventDefault();
									event.stopPropagation();
									moreButton.current?.focus({ preventScroll: true });
								}}
							>
								<DropdownMenuLabel className="text-muted-foreground font-mono text-[10px] tabular-nums">
									{posText} / {totalText}
									{markedInfo && <span className="ml-2">{markedInfo.label}</span>}
								</DropdownMenuLabel>
								<DropdownMenuItem
									disabled={!effectiveRange}
									data-source-play-selection-menu
									onSelect={toggleSelectionPlayback}
								>
									{selectionPlaying ? tr("Stop selection playback") : tr("Play Selection")}
								</DropdownMenuItem>
								<DropdownMenuItem
									disabled={!effectiveRange}
									data-source-clear-menu
									onSelect={() => clearMarks({ id: asset.id })}
								>
									{tr("Clear In/Out (⌥X)")}
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem onSelect={onToggleFullscreen}>{expandLabel}</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				</>
			)}
			<div className="flex min-w-0 shrink-0 items-center gap-1.5">
				<Button
					size="sm"
					className="h-7 min-w-0 flex-1 font-mono text-xs tabular-nums"
					onClick={insert}
					aria-label={tr("Insert {what} at playhead", {
						what: markedInfo ? markedInfo.accessibleLabel : tr("whole clip"),
					})}
					title={tr("Insert at the timeline playhead (↵ or double-click the tile)")}
					data-source-insert
				>
					<span className="truncate">
						{tr("Insert {what} at playhead", {
							what: markedInfo ? markedInfo.label : tr("whole clip"),
						})}
					</span>
				</Button>
			</div>
		</div>
	);
}

function ScrubBar({
	asset,
	duration,
	time,
	posText,
	range,
	marks,
	onPreviewMarksChange,
	onSeek,
	onClearIn,
	onClearOut,
}: {
	asset: MediaAsset;
	duration: number;
	time: number;
	posText: string;
	range: { start: number; end: number } | null;
	marks: SourceMarks | undefined;
	onPreviewMarksChange: (preview: SourceMarks | undefined) => void;
	onSeek: (t: number) => void;
	onClearIn: () => void;
	onClearOut: () => void;
}) {
	const tr = useT();
	const bar = useRef<HTMLDivElement>(null);

	const assetRef = useRef(asset);
	assetRef.current = asset;
	const durationRef = useRef(duration);
	durationRef.current = duration;
	const timeRef = useRef(time);
	timeRef.current = time;
	const onSeekRef = useRef(onSeek);
	onSeekRef.current = onSeek;
	const onPreviewRef = useRef(onPreviewMarksChange);
	onPreviewRef.current = onPreviewMarksChange;

	const dragControllerRef = useRef<SourceRangeDragController | null>(null);
	if (!dragControllerRef.current) {
		dragControllerRef.current = createSourceRangeDragController({
			getAsset: () => assetRef.current,
			getDuration: () => durationRef.current,
			getTime: () => timeRef.current,
			onPreviewMarksChange: (preview) => onPreviewRef.current(preview),
			onSeek: (seconds) => onSeekRef.current(seconds),
		});
	}

	useEffect(() => {
		const ctrl = dragControllerRef.current;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !ctrl?.isDragging()) return;
			if (ctrl.escape()) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			ctrl?.abort();
		};
	}, []);

	const safeDuration = Math.max(duration, 0.001);
	const pct = (t: number) => `${(Math.max(0, Math.min(t, duration)) / safeDuration) * 100}%`;

	const getBarRect = () => {
		const r = bar.current?.getBoundingClientRect();
		return { left: r?.left ?? 0, width: Math.max(1, r?.width ?? 1) };
	};

	const startPointerGesture = (
		event: React.PointerEvent<HTMLElement>,
		explicitKind?: SourceDragKind,
	) => {
		const ctrl = dragControllerRef.current;
		const barEl = bar.current;
		if (!ctrl || !barEl) return;
		if (ctrl.isDragging()) {
			event.preventDefault();
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		try {
			barEl.setPointerCapture(event.pointerId);
		} catch {
			// Synthetic test pointer events may omit browser capture registration.
		}
		ctrl.pointerDown({
			pointerId: event.pointerId,
			clientX: event.clientX,
			barRect: getBarRect(),
			kind: explicitKind,
		});
	};

	const effectiveIn = marks?.in !== undefined ? Math.max(0, Math.min(duration, marks.in)) : 0;
	const effectiveOut =
		marks?.out !== undefined ? Math.max(effectiveIn, Math.min(duration, marks.out)) : duration;

	const inValueText =
		marks?.in !== undefined
			? formatSourcePosition({ seconds: effectiveIn, asset })
			: tr("Not set ({timecode})", {
					timecode: formatSourcePosition({ seconds: 0, asset }),
				});
	const outValueText =
		marks?.out !== undefined
			? formatSourcePosition({
					seconds: computeGotoOutSeconds(asset, effectiveOut),
					asset,
				})
			: tr("Not set ({timecode})", {
					timecode: formatSourceTotalDuration({ duration, asset }),
				});

	const onSliderKey = (
		target: "playhead" | "in" | "out",
		event: React.KeyboardEvent<HTMLDivElement>,
	) => {
		if (event.key === "Escape" && dragControllerRef.current?.escape()) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const persistedMarks = useSourceMarks.getState().marks[asset.id];
		const handled = handleSourceSliderKeyDown({
			target,
			key: event.key,
			shiftKey: event.shiftKey,
			asset,
			duration,
			currentTime: time,
			marks: persistedMarks,
			onSeek,
			onCommitMarks: (nextMarks) =>
				useSourceMarks.getState().setMarks({ id: asset.id, marks: nextMarks }),
			onClearIn,
			onClearOut,
		});
		if (handled) {
			event.preventDefault();
			event.stopPropagation();
		}
	};

	return (
		<div
			ref={bar}
			data-source-scrub
			className={cn("relative h-5 shrink-0 cursor-pointer touch-none overflow-hidden rounded bg-[var(--gz-well)] ring-1 ring-inset ring-[var(--gz-line)]")}
			onPointerDown={(event) => startPointerGesture(event)}
			onPointerMove={(event) => {
				dragControllerRef.current?.pointerMove({
					pointerId: event.pointerId,
					clientX: event.clientX,
					barRect: getBarRect(),
				});
			}}
			onPointerUp={(event) => {
				dragControllerRef.current?.pointerUp({
					pointerId: event.pointerId,
					clientX: event.clientX,
					barRect: getBarRect(),
				});
			}}
			onPointerCancel={(event) => {
				dragControllerRef.current?.pointerCancel({ pointerId: event.pointerId });
			}}
			onLostPointerCapture={(event) => {
				dragControllerRef.current?.lostPointerCapture({ pointerId: event.pointerId });
			}}
		>
			{range && (
				<div
					data-source-range
					className="border-primary absolute inset-y-0 cursor-grab border-x-2 bg-[var(--gz-accent-soft)] active:cursor-grabbing"
					style={{
						left: pct(range.start),
						width: `calc(${pct(range.end)} - ${pct(range.start)})`,
					}}
				/>
			)}
			{!range && marks?.in !== undefined && (
				<div
					className="bg-primary pointer-events-none absolute inset-y-0 w-0.5"
					style={{ left: pct(marks.in) }}
				/>
			)}
			{!range && marks?.out !== undefined && (
				<div
					className="bg-primary pointer-events-none absolute inset-y-0 w-0.5"
					style={{ left: pct(marks.out) }}
				/>
			)}

			{/* Accessible Source In boundary slider handle (EDIT-13) */}
			<div
				role="slider"
				tabIndex={0}
				data-source-handle="in"
				aria-label={tr("Source In point")}
				aria-valuemin={0}
				aria-valuemax={Number(effectiveOut.toFixed(3))}
				aria-valuenow={Number(effectiveIn.toFixed(3))}
				aria-valuetext={inValueText}
				className="hover:bg-primary/60 focus-visible:bg-primary focus-visible:ring-ring absolute inset-y-0 z-10 w-1.5 -translate-x-1/2 cursor-ew-resize rounded-xs outline-none focus-visible:ring-2"
				style={{ left: pct(effectiveIn) }}
				onPointerDown={(event) => startPointerGesture(event, "trim-in")}
				onKeyDown={(event) => onSliderKey("in", event)}
			/>

			{/* Accessible Source Out boundary slider handle (EDIT-13) */}
			<div
				role="slider"
				tabIndex={0}
				data-source-handle="out"
				aria-label={tr("Source Out point")}
				aria-valuemin={Number(effectiveIn.toFixed(3))}
				aria-valuemax={Number(duration.toFixed(3))}
				aria-valuenow={Number(effectiveOut.toFixed(3))}
				aria-valuetext={outValueText}
				className="hover:bg-primary/60 focus-visible:bg-primary focus-visible:ring-ring absolute inset-y-0 z-10 w-1.5 -translate-x-1/2 cursor-ew-resize rounded-xs outline-none focus-visible:ring-2"
				style={{ left: pct(effectiveOut) }}
				onPointerDown={(event) => startPointerGesture(event, "trim-out")}
				onKeyDown={(event) => onSliderKey("out", event)}
			/>

			{/* Accessible Source Playhead scrub slider (EDIT-13) */}
			<div
				role="slider"
				tabIndex={0}
				data-source-scrub-slider
				aria-label={tr("Source playhead")}
				aria-valuemin={0}
				aria-valuemax={Number(duration.toFixed(3))}
				aria-valuenow={Number(time.toFixed(3))}
				aria-valuetext={posText}
				className="focus-visible:ring-ring absolute inset-y-0 z-20 w-1 -translate-x-1/2 cursor-ew-resize bg-foreground outline-none focus-visible:ring-2 dark:bg-white"
				style={{ left: pct(time) }}
				onPointerDown={(event) => startPointerGesture(event, "scrub")}
				onKeyDown={(event) => onSliderKey("playhead", event)}
			/>
		</div>
	);
}

"use client";

import { type ReactNode, useSyncExternalStore, useState, useEffect } from "react";
import { useEditor } from "@/editor/use-editor";
import { formatFrameTimecode } from "@/fps/timecode";
import { invokeAction, type TActionWithOptionalArgs } from "@/actions";
import { shuttlePlayback } from "@/actions/shuttle";
import { formatShortcut, type ShortcutKey } from "@/actions/keybinding";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { EditableTimecode } from "@/components/editable-timecode";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	AspectRatioIcon,
	DashboardSpeed01Icon,
	FullScreenIcon,
	MoreHorizontalIcon,
	PauseIcon,
	PlayIcon,
	RepeatIcon,
	ZoomInAreaIcon,
} from "@hugeicons/core-free-icons";
import { useLoopStore } from "@/preview/loop-store";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Separator } from "@/components/ui/separator";
import {
	Select,
	SelectTrigger,
	SelectContent,
	SelectItem,
	SelectSeparator,
} from "@/components/ui/select";
import { PREVIEW_ZOOM_PRESETS } from "@/preview/zoom";
import { usePreviewViewport } from "./preview-viewport";
import type { MediaTime } from "@/wasm";
import { CANVAS_FORMATS, formatOf, sizeInFormat } from "@/preview/canvas-format";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { isAppleDevice } from "@/utils/platform";
import { cn } from "@/utils/ui";
import { useShellStore } from "@/components/editor/shell-store";
import { useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { MarkupButton } from "./markup";
import { effectiveQuality, type PlaybackQuality, usePlaybackQuality } from "@/preview/playback-quality";
import { useT } from "@/i18n";

/** Formats a localized action label with its active shortcut, omitting parentheses when unbound. */
export function formatToolbarHint({ label, shortcut }: { label: string; shortcut: string }): string {
	return shortcut ? `${label} (${shortcut})` : label;
}

/** Formats the zoom selector tooltip with localized labels and optional active zoom-in shortcut. */
export function formatZoomHint({
	zoomLabel,
	valueLabel,
	zoomInLabel,
	shortcut,
}: {
	zoomLabel: string;
	valueLabel: string;
	zoomInLabel: string;
	shortcut: string;
}): string {
	const base = `${zoomLabel}: ${valueLabel}`;
	return shortcut ? `${base} · ${zoomInLabel} ${shortcut}` : base;
}

/** Reads the first formatted shortcut for `action` from a live keybindings map, or "" when unbound. */
export function getShortcutLabelFromMap(
	keybindings: ReadonlyMap<ShortcutKey, TActionWithOptionalArgs>,
	action: TActionWithOptionalArgs,
	isMac: boolean = isAppleDevice(),
): string {
	for (const [key, bound] of keybindings) {
		if (bound === action) return formatShortcut({ shortcut: key, isMac });
	}
	return "";
}

/** Subscribes to the active keymap and interface language so toolbar hints refresh immediately on remap. */
function useActionShortcutLabel(action: TActionWithOptionalArgs): string {
	const keybindings = useSyncExternalStore(
		useKeybindingsStore.subscribe,
		() => useKeybindingsStore.getState().keybindings,
		() => useKeybindingsStore.getState().keybindings,
	);
	// Subscribe to language changes because formatShortcut localizes keys like Space ("Пробел").
	useT();
	return getShortcutLabelFromMap(keybindings, action);
}

/**
 * CapCut's player bar buttons: plain text or an icon, no box and no ▾ — «Full», 🔍, «Ratio» and ⛶ fit a narrow player
 * (at 1440 × 900 the player is ~400 px wide and the boxed menus pushed ⛶ out of it).
 */
const BAR_TRIGGER =
	"h-7 gap-1 border border-transparent bg-transparent px-1.5 text-xs text-foreground/85 outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none [&>svg:last-child]:hidden";

export function PreviewToolbar({
	isFullscreen = false,
	onToggleFullscreen,
	menu,
}: {
	isFullscreen?: boolean;
	onToggleFullscreen: () => void;
	/** The timelines menu (≡): at the end of the bar, the player has no title row of its own. */
	menu?: ReactNode;
}) {
	const t = useT();
	const fullscreenKey = useActionShortcutLabel("player-fullscreen");
	const fullscreenLabel = isFullscreen ? t("Exit full screen") : t("Preview full screen");
	const fullscreenTitle = isFullscreen
		? t("Exit full screen (Esc)")
		: formatToolbarHint({ label: t("Preview full screen"), shortcut: fullscreenKey });

	return (
		<div className="@container/ptb w-full min-w-0 border-t border-[var(--gz-divider)]" data-player-bar-container="">
			<div
				className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-1 @max-[31rem]/ptb:px-2 @max-[24rem]/ptb:grid-cols-[auto_1fr_auto] @max-[24rem]/ptb:gap-1 @max-[24rem]/ptb:px-1"
				data-player-bar=""
			>
				<TimecodeDisplay />
				{/* One cell: three columns, so a fourth child dropped the right side to a second line and took the picture's height (user, 07.11). */}
				<div className="flex shrink-0 items-center justify-self-center gap-0.5">
					<PlayPauseButton />
					<span className="contents @max-[24rem]/ptb:hidden">
						<LoopButton />
					</span>
				</div>
				{/* As in CapCut: playback resolution · player zoom · Ratio · (safe zones) · full screen */}
				<div className="flex shrink-0 items-center justify-self-end gap-1 @max-[24rem]/ptb:gap-0">
					<span className="contents @max-[20rem]/ptb:hidden">
						<QualitySelect />
					</span>
					<ZoomSelect />
					<FormatSelect />
					<Separator orientation="vertical" className="h-4 @max-[31rem]/ptb:hidden" />
					{/* Fold Markup into FoldedControlsMenu at <= 24rem (e.g. 1280×800 @ 150%) so timecode never clips; ⇧⌘; still works. */}
					<span className="contents @max-[24rem]/ptb:hidden">
						<MarkupButton />
					</span>
					<FoldedControlsMenu />
					<Button
						variant="text"
						size="icon"
						className="size-7 shrink-0 justify-center rounded-md"
						onClick={onToggleFullscreen}
						title={fullscreenTitle}
						aria-label={fullscreenLabel}
						aria-pressed={isFullscreen}
						data-fullscreen-toggle=""
					>
						<HugeiconsIcon icon={FullScreenIcon} />
					</Button>
					{menu && <span className="contents @max-[24rem]/ptb:hidden">{menu}</span>}
				</div>
			</div>
		</div>
	);
}

/** Accessible fallback menu when narrow container widths fold Loop & Markup (< 24rem) or Playback resolution (< 20rem). */
function FoldedControlsMenu() {
	const t = useT();
	const loop = useLoopStore((s) => s.loop);
	const loopKey = useActionShortcutLabel("toggle-loop");
	const markupKey = useActionShortcutLabel("toggle-markup");
	const quality = usePlaybackQuality(effectiveQuality);
	const setQuality = usePlaybackQuality((s) => s.setQuality);
	const label = t("More controls");

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="text"
					size="icon"
					className="hidden size-7 shrink-0 justify-center rounded-md @max-[24rem]/ptb:inline-flex"
					aria-label={label}
					title={label}
					data-player-bar-overflow=""
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				<DropdownMenuCheckboxItem
					checked={loop}
					onCheckedChange={() => invokeAction("toggle-loop")}
					data-overflow-loop=""
				>
					{t("Loop playback")}
					{loopKey && <DropdownMenuShortcut>{loopKey}</DropdownMenuShortcut>}
				</DropdownMenuCheckboxItem>
				<DropdownMenuItem
					onSelect={() => invokeAction("toggle-markup")}
					data-overflow-markup=""
				>
					{t("Markup")}
					{markupKey && <DropdownMenuShortcut>{markupKey}</DropdownMenuShortcut>}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuSub>
					<DropdownMenuSubTrigger data-overflow-quality="">
						{t("Playback resolution")}
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent>
						<DropdownMenuRadioGroup
							value={quality}
							onValueChange={(value) => setQuality(value as PlaybackQuality)}
						>
							{(Object.keys(QUALITY_LABEL) as PlaybackQuality[]).map((q) => (
								<DropdownMenuRadioItem key={q} value={q} data-overflow-quality-option={q}>
									{t(QUALITY_LABEL[q])}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
					</DropdownMenuSubContent>
				</DropdownMenuSub>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function TimecodeDisplay() {
	const editor = useEditor();
	const totalDuration = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const [currentTime, setCurrentTime] = useState<MediaTime>(() =>
		editor.playback.getCurrentTime(),
	);
	// while the time is typed, «/ total» fades (opacity only: its box stays) and the dimmed timecode uses its room
	const [editingTime, setEditingTime] = useState(false);

	useEffect(() => {
		const unsubscribeUpdate = editor.playback.onUpdate(setCurrentTime);
		const unsubscribeSeek = editor.playback.onSeek(setCurrentTime);
		return () => {
			unsubscribeUpdate();
			unsubscribeSeek();
		};
	}, [editor.playback]);

	return (
		<div
			className="flex min-w-0 shrink-0 items-center [&_[data-editable-timecode=editing]]:mx-0! [&_[data-editable-timecode=editing]]:w-[calc(11ch+0.75rem)]!"
			data-player-timecode=""
		>
			<EditableTimecode
				time={currentTime}
				duration={totalDuration}
				format="HH:MM:SS:FF"
				fps={fps}
				onTimeChange={({ time }) => {
					// a typed time stops the playback first (a seek only moves the playhead; nothing is marked dirty)
					editor.playback.pause();
					editor.playback.seek({ time });
				}}
				className="mx-0 shrink-0 whitespace-nowrap text-center data-[editable-timecode=display]:w-[calc(11ch+0.75rem)]!"
				onEditingChange={setEditingTime}
			/>
			{/* A narrow preview keeps the playhead time only; the total is on the timeline ruler. */}
			{/* The playhead time's hover box reaches 4 px under the slash: the slash lets those clicks through. */}
			<span className={cn("text-muted-foreground pointer-events-none px-2 font-mono text-xs @max-[31rem]/ptb:hidden", editingTime && "opacity-0")}>/</span>
			<span
				data-timecode=""
				className={cn("text-muted-foreground font-mono text-xs tabular-nums @max-[31rem]/ptb:hidden", editingTime && "opacity-0")}
			>
				{formatFrameTimecode({ time: totalDuration, fps })}
			</span>
		</div>
	);
}

const QUALITY_LABEL: Record<PlaybackQuality, string> = { full: "Full", high: "High", low: "Low" };

/** Playback resolution (CapCut: Full / High / Low): a lighter player on a slow Mac; the export is not affected. */
function QualitySelect() {
	const t = useT();
	const quality = usePlaybackQuality(effectiveQuality);
	const setQuality = usePlaybackQuality((s) => s.setQuality);
	return (
		<Select value={quality} onValueChange={(value) => setQuality(value as PlaybackQuality)}>
			<SelectTrigger
				className={cn(
					BAR_TRIGGER,
					quality !== "full" && "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary",
				)}
				// both words through t(): a composed English tooltip stayed English in Russian (check-edit RU, 13.11)
				title={`${t("Playback resolution")}: ${t(QUALITY_LABEL[quality])}`}
				aria-label={t("Playback resolution")}
				data-quality-select
				data-quality-value={quality}
			>
				<HugeiconsIcon icon={DashboardSpeed01Icon} className={cn("size-4", quality !== "full" && "text-primary")} />
			</SelectTrigger>
			<SelectContent>
				{(Object.keys(QUALITY_LABEL) as PlaybackQuality[]).map((q) => (
					<SelectItem key={q} value={q} data-quality={q}>
						{t(QUALITY_LABEL[q])}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function ZoomSelect() {
	const t = useT();
	const { isAtFit, zoomPercent, fitToScreen, setViewportPercent } =
		usePreviewViewport();

	const displayLabel = isAtFit ? t("Fit") : `${zoomPercent}%`;
	const zoomInKey = useActionShortcutLabel("player-zoom-in");
	const zoomLabel = t("Zoom");

	const onValueChange = (value: string) => {
		if (value === "fit") {
			fitToScreen();
		} else {
			setViewportPercent({ percent: Number(value) });
		}
	};

	return (
		<Select
			value={isAtFit ? "fit" : String(zoomPercent)}
			onValueChange={onValueChange}
		>
			<SelectTrigger
				className={cn(
					BAR_TRIGGER,
					!isAtFit && "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary font-medium",
				)}
				title={formatZoomHint({
					zoomLabel,
					valueLabel: displayLabel,
					zoomInLabel: t("zoom in"),
					shortcut: zoomInKey,
				})}
				aria-label={`${zoomLabel}: ${displayLabel}`}
				data-zoom-select
				data-zoom-active={!isAtFit ? "true" : "false"}
				data-zoom-value={isAtFit ? "fit" : String(zoomPercent)}
			>
				<HugeiconsIcon icon={ZoomInAreaIcon} className="size-4 shrink-0" />
				<span
					data-zoom-readout=""
					className="text-[11px] leading-none tabular-nums @max-[31rem]/ptb:hidden"
				>
					{displayLabel}
				</span>
			</SelectTrigger>
			<SelectContent>
				<SelectItem value="fit">{t("Fit")}</SelectItem>
				<SelectSeparator />
				{PREVIEW_ZOOM_PRESETS.map((preset) => (
					<SelectItem key={preset} value={String(preset)}>
						<span className="tabular-nums">{preset}%</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * The video's shape, right under it: switching a vertical cut to 16:9 or 1:1 was three clicks deep in the project
 * menu. The short side (the quality) stays; «More sizes…» opens Project settings for 4:3 and custom sizes. Undoable.
 */
function FormatSelect() {
	const t = useT();
	const editor = useEditor();
	const canvasSize = useEditor((e) => e.project.getActive().settings.canvasSize);
	const current = formatOf(canvasSize);
	const label = current ?? dimensionToAspectRatio(canvasSize);

	const onValueChange = (value: string) => {
		if (value === "more") {
			useShellStore.getState().setDialog("settings");
			return;
		}
		const format = CANVAS_FORMATS.find((f) => f.id === value);
		if (!format || format.id === current) return;
		editor.project.updateSettings({
			settings: { canvasSize: sizeInFormat(canvasSize, format.id), canvasSizeMode: "preset" },
		});
	};

	return (
		<Select value={current ?? "custom"} onValueChange={onValueChange}>
			<SelectTrigger
				className={BAR_TRIGGER}
				title={t("Ratio: {label}", { label })}
				aria-label={t("Video format: {label}", { label })}
				data-format-select
				data-format-value={current ?? "custom"}
			>
				<HugeiconsIcon icon={AspectRatioIcon} className="size-4 shrink-0" />
				<span
					data-format-readout=""
					className="text-[11px] leading-none tabular-nums @max-[34rem]/ptb:hidden"
				>
					{label}
				</span>
			</SelectTrigger>
			<SelectContent>
				{CANVAS_FORMATS.map((format) => (
					<SelectItem key={format.id} value={format.id}>
						<span className="tabular-nums">{format.id}</span>
						<span className="text-muted-foreground ml-2 text-xs">
							{t(format.label)} · {t(format.hint)}
						</span>
					</SelectItem>
				))}
				{!current && (
					<SelectItem value="custom" disabled>
						{t("{label} · custom", { label })}
					</SelectItem>
				)}
				<SelectSeparator />
				<SelectItem value="more">{t("More sizes…")}</SelectItem>
			</SelectContent>
		</Select>
	);
}

/** Loop playback: the In–Out range, or the whole edit, plays round and round. Lit while on. */
function LoopButton() {
	const t = useT();
	const loop = useLoopStore((s) => s.loop);
	const loopKey = useActionShortcutLabel("toggle-loop");
	const label = t("Loop playback");
	return (
		<Button
			variant="text"
			size="icon"
			aria-pressed={loop}
			data-loop-toggle
			className={cn(
				"size-7 rounded-md",
				loop && "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)]",
			)}
			onClick={() => invokeAction("toggle-loop")}
			aria-label={label}
			title={formatToolbarHint({ label, shortcut: loopKey })}
		>
			<HugeiconsIcon icon={RepeatIcon} />
		</Button>
	);
}

function PlayPauseButton() {
	const t = useT();
	const playKey = useActionShortcutLabel("toggle-play");
	const timelinePlaying = useEditor((e) => e.playback.getIsPlaying());
	// J / L run the film with the player paused (the playhead stepped frame by frame): the button must read Pause
	// while one of them is running, as it does while the player itself plays.
	const shuttling = useSyncExternalStore(shuttlePlayback.subscribe, shuttlePlayback.isRunning, () => false);
	// A media item showing in the player (the Source preview) is what Play plays, and what the button reflects.
	const sourceShown = useSyncExternalStore(
		useSourceStore.subscribe,
		() => useSourceStore.getState().assetId !== null,
		() => useSourceStore.getState().assetId !== null,
	);
	const sourcePlaying = useSyncExternalStore(
		useSourceStore.subscribe,
		() => useSourceStore.getState().assetId !== null && useSourceStore.getState().playing,
		() => useSourceStore.getState().assetId !== null && useSourceStore.getState().playing,
	);
	const isPlaying = sourceShown ? sourcePlaying : timelinePlaying || shuttling;
	// An empty timeline has nothing to play: greyed out, as in CapCut (not a button that does nothing). Not while a
	// media item is open in the player: that item plays.
	const empty = useEditor((e) => e.timeline.getTotalDuration() <= 0) && !sourceShown;
	const verb = isPlaying ? t("Pause") : t("Play");

	return (
		<Button
			variant="text"
			size="icon"
			disabled={empty && !isPlaying}
			onClick={() => invokeAction("toggle-play")}
			aria-label={verb}
			aria-pressed={isPlaying}
			title={formatToolbarHint({ label: verb, shortcut: playKey })}
			data-play-toggle=""
			data-play-state={isPlaying ? "playing" : "paused"}
			className={cn(
				"size-8 rounded-full border transition-none",
				isPlaying
					? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary"
					: "border-[var(--gz-line)] bg-[var(--gz-s2)] text-foreground hover:bg-[var(--gz-hover)]",
				empty && !isPlaying && "border-transparent bg-transparent opacity-45",
			)}
		>
			<HugeiconsIcon icon={isPlaying ? PauseIcon : PlayIcon} />
		</Button>
	);
}

import { memo, useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import {
	TooltipProvider,
	Tooltip,
	TooltipTrigger,
	TooltipContent,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { TIMELINE_ZOOM_BUTTON_FACTOR } from "./interaction";
import { TIMELINE_ZOOM_MAX } from "@/timeline/scale";
import { sliderToZoom, zoomToSlider } from "@/timeline/zoom-utils";
import { type TActionWithOptionalArgs, invokeAction } from "@/actions";
import {
	getActionShortcutLabel,
	useKeybindingsStore,
} from "@/actions/keybindings-store";
import {
	canToggleSourceAudio,
	getSourceAudioActionLabel,
	isSourceAudioSeparated,
} from "@/timeline/audio-separation";
import { hasMediaId } from "@/timeline";
import { cn } from "@/utils/ui";
import { NestedTimelineBar } from "./nested-timeline-bar";
import { useTimelineStore } from "@/timeline/timeline-store";
import { TrimToolIcon } from "@/timeline/trim/components/trim-icon";
import { RateStretchIcon } from "@/timeline/retime/icon";
import { useRateStretchTool } from "@/timeline/retime/tool";
import { setRateStretchTool } from "@/timeline/retime/use-rate-stretch-tool";
import {
	ArrowDown01Icon,
	BackwardIcon,
	CropIcon,
	Bookmark02Icon,
	Cursor01Icon,
	CursorInWindowIcon,
	Delete02Icon,
	FitToScreenIcon,
	FlipHorizontalIcon,
	Link02Icon,
	Mic01Icon,
	RedoIcon,
	RotateClockwiseIcon,
	SnowIcon,
	ScissorIcon,
	StopIcon,
	MagnetIcon,
	SearchAddIcon,
	SearchMinusIcon,
	AlignLeftIcon,
	AlignRightIcon,
	Chart03Icon,
	UndoIcon,
	Unlink02Icon,
} from "@hugeicons/core-free-icons";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LINKAGE_KINDS, type PreviewAxisMode } from "@/timeline/timeline-store";
import { useVoiceoverRecorder } from "@/voiceover/recorder";
import { toast } from "sonner";
import { CropDialog, openCropForSelection } from "./crop-dialog";
import { HugeiconsIcon } from "@/components/ui/icon";
import { OcRippleIcon } from "@/components/icons";
import { GraphEditorPopover } from "./graph-editor/popover";
import { PopoverTrigger } from "@/components/ui/popover";
import { useGraphEditorController } from "./graph-editor/use-controller";
import { TimelineMoreMenu } from "./toolbar-more";
import { actionName } from "@/actions/names";
import { useT } from "@/i18n";
import { whyNot } from "@/actions/preconditions";
import { useSelectedCut } from "@/transitions/commands";
import { MixerToolbarButton } from "@/sound/mixer/toolbar-button";


export const TimelineToolbar = memo(function TimelineToolbar({
	zoomLevel,
	minZoom,
	setZoomLevel,
}: {
	zoomLevel: number;
	minZoom: number;
	setZoomLevel: ({ zoom }: { zoom: number }) => void;
}) {
	const handleZoom = ({ direction }: { direction: "in" | "out" }) => {
		const newZoomLevel =
			direction === "in"
				? Math.min(TIMELINE_ZOOM_MAX, zoomLevel * TIMELINE_ZOOM_BUTTON_FACTOR)
				: Math.max(minZoom, zoomLevel / TIMELINE_ZOOM_BUTTON_FACTOR);
		setZoomLevel({ zoom: newZoomLevel });
	};

	// Keep the edit and zoom groups in reach in a narrow panel. A second compact row costs less than hiding the
	// rightmost controls behind an invisible horizontal scrollbar; the slider keeps its focus when the panel resizes.
	return (
		<div className="@container">
			<MemoNestedBar />
			{/* A row is 32 px including its divider, with the same 28 px targets and 14 px icons. */}
			<div
				data-timeline-toolbar=""
				// the two sides never touch (8 px at the least)
				className="flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-px border-b border-[var(--gz-divider)] px-2 [&_button_svg]:size-3.5"
			>
				<ToolbarLeftSection />

				<ToolbarRightSection
					zoomLevel={zoomLevel}
					minZoom={minZoom}
					onZoomChange={(zoom) => setZoomLevel({ zoom })}
					onZoom={handleZoom}
				/>
			</div>
		</div>
	);
});

function handleToolbarAction({
	action,
	event,
}: {
	action: TActionWithOptionalArgs;
	event: React.MouseEvent;
}) {
	event.stopPropagation();
	invokeAction(action);
}

/**
 * CapCut's left side: Tool ▾ (Select A / Split B), Undo, Redo, Split, Delete left (Q), Delete right (W), Delete, Marker,
 * then the tools for the selected clip (Freeze, Reverse, Mirror, Rotate, Extract audio). The buttons act on the
 * selection when clicked, so they don't watch it: only the selection tools (their own component) re-render on it.
 */
const ToolbarLeftSection = memo(function ToolbarLeftSection() {
	const editor = useEditor();
	// Grey when there is nothing to do (CapCut): no step to take back or redo; no clip under the playhead to split
	// (a selection elsewhere splits nothing).
	const canUndo = useSyncExternalStore(
		(listener) => editor.command.subscribeHistory(listener),
		() => editor.command.canUndo(),
		() => editor.command.canUndo(),
	);
	const canRedo = useSyncExternalStore(
		(listener) => editor.command.subscribeHistory(listener),
		() => editor.command.canRedo(),
		() => editor.command.canRedo(),
	);
	// CapCut shows a clip's own tools (Freeze, Reverse, Crop…) only while a clip is selected.
	const hasSelection = useEditor((e) => e.selection.getSelectedElements().length > 0, ["selection"]);
	// ⌫'s own precondition (actions/preconditions.ts): greyed with its reason, like Split, never a button that does nothing
	const clickedCut = useSelectedCut((s) => s.cut);
	const deleteWhy = useEditor(() => (clickedCut ? null : whyNot("delete-selected")), ["selection", "scenes", "timeline"]);
	// The split action's own rule (actions/preconditions.ts): the selected clips under the playhead, or the main
	// track's clip there; a locked track is never cut. Greyed with its reason, like Delete: never a button that does
	// nothing (the old rule counted every track's clip and a locked one too).
	const splitWhy = useEditor(() => whyNot("split"), ["playback", "scenes", "timeline", "selection"]);

	return (
		<div className="flex min-h-[calc(2rem-1px)] max-w-full flex-wrap items-center gap-1">
			{/* One project, one timeline (the owner, 12.11): no Text / Scenes switch and no «+ Add timeline» here — a
			    part of the film goes into a compound clip (⌥G). An older project's extra timelines keep their tabs. */}
			<TooltipProvider delayDuration={200} skipDelayDuration={400} disableHoverableContent>
				<ToolSelector />

				<div className="bg-border mx-1 h-6 w-px" />

				<ToolbarButton
					icon={<HugeiconsIcon icon={UndoIcon} />}
					tooltip="Undo"
					shortcutAction="undo"
					disabled={!canUndo}
					onClick={({ event }) => handleToolbarAction({ action: "undo", event })}
				/>
				<ToolbarButton
					icon={<HugeiconsIcon icon={RedoIcon} />}
					tooltip="Redo"
					shortcutAction="redo"
					disabled={!canRedo}
					onClick={({ event }) => handleToolbarAction({ action: "redo", event })}
				/>

				<div className="bg-border mx-1 h-6 w-px" />

				<ToolbarButton
					icon={<HugeiconsIcon icon={ScissorIcon} />}
					tooltip={splitWhy ?? "Split"}
					shortcutAction="split"
					disabled={!!splitWhy}
					onClick={({ event }) => handleToolbarAction({ action: "split", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={Delete02Icon} />}
					tooltip={deleteWhy ?? "Delete"}
					label="Delete"
					shortcutAction="delete-selected"
					disabled={!!deleteWhy}
					onClick={({ event }) =>
						handleToolbarAction({ action: "delete-selected", event })
					}
				/>

				{/* Final Cut's bar (the owner, 12.11): the rest — Q / W, the marker, the clip's tools, assist, voice-over,
				    preview axis, linkage kinds — is in this one «⋯», the clip's right-click menu and the shortcuts. */}
				<TimelineMoreMenu />
				{hasSelection && <GraphEditorButton />}
			</TooltipProvider>
		</div>
	);
});

/**
 * Select (A), Split (B), Trim (T) or Rate stretch (R): with Split, a click on a clip cuts it there (CapCut's blade);
 * with Rate stretch, a clip's edge changes its speed instead of trimming it (timeline/retime).
 */
function ToolSelector() {
	const t = useT();
	const storeTool = useTimelineStore((s) => s.tool);
	const tool = useRateStretchTool((s) => s.on) ? "rate" : storeTool;
	useKeybindingsStore((state) => state.keybindings);
	const label = (action: TActionWithOptionalArgs) => getActionShortcutLabel({ action });
	const shortLabel =
		tool === "rate"
			? t("Rate")
			: tool === "trim"
				? t("Trim")
				: tool === "split"
					? t("Blade")
					: t("Select");
	const isModeActive = tool !== "select";
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="text"
					size="sm"
					className={cn(
						"h-7 shrink-0 gap-1 rounded-sm px-1.5 text-xs",
						isModeActive && "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)]",
					)}
					aria-label={t(tool === "rate" ? "Rate stretch tool" : tool === "trim" ? "Trim tool" : tool === "split" ? "Split tool" : "Select tool")}
					title={t(
						tool === "rate"
							? "Rate stretch tool: drag a clip's edge to change its speed"
							: tool === "trim"
								? "Trim tool: drag a cut to roll it, an edge to ripple it, a clip to slip it (⌥: slide)"
								: tool === "split"
									? "Split tool: click a clip to cut it"
									: "Select tool",
					)}
					data-timeline-tool={tool}
				>
					{tool === "rate" ? <RateStretchIcon /> : tool === "trim" ? <TrimToolIcon /> : <HugeiconsIcon icon={tool === "split" ? ScissorIcon : Cursor01Icon} />}
					<span className="hidden text-[11px] font-medium @min-[56rem]:inline">{shortLabel}</span>
					<HugeiconsIcon icon={ArrowDown01Icon} className="size-3 opacity-70" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup
					value={tool}
					onValueChange={(value) => {
						// one tool at a time: Rate stretch sits on Select, any other choice lets it go
						if (value === "rate") return setRateStretchTool(true);
						setRateStretchTool(false);
						useTimelineStore.getState().setTool(value as "select" | "split" | "trim");
					}}
				>
					<DropdownMenuRadioItem value="select" data-tool-option="select">
						{actionName("tool-select")} <span className="text-muted-foreground ml-auto pl-4 text-xs">{label("tool-select")}</span>
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="split" data-tool-option="split">
						{actionName("tool-split")} <span className="text-muted-foreground ml-auto pl-4 text-xs">{label("tool-split")}</span>
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="trim" data-tool-option="trim">
						{actionName("tool-trim")} <span className="text-muted-foreground ml-auto pl-4 text-xs">{label("tool-trim")}</span>
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="rate" data-tool-option="rate">
						{actionName("tool-rate-stretch")} <span className="text-muted-foreground ml-auto pl-4 text-xs">{label("tool-rate-stretch")}</span>
					</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}



function GraphEditorButton() {
	const graphEditor = useGraphEditorController();
	// only when the selection has a keyframe curve to edit (progressive disclosure, 12.11)
	if (!graphEditor.canOpen && !graphEditor.open) return null;
	return (
		<GraphEditorPopover
			open={graphEditor.open}
			onOpenChange={graphEditor.onOpenChange}
			value={
				graphEditor.state.status === "ready"
					? graphEditor.state.cubicBezier
					: null
			}
			message={graphEditor.state.message}
			componentOptions={graphEditor.state.componentOptions}
			activeComponentKey={graphEditor.state.activeComponentKey}
			onActiveComponentKeyChange={graphEditor.onActiveComponentKeyChange}
			onPreviewValue={graphEditor.onPreviewValue}
			onCommitValue={graphEditor.onCommitValue}
			onCancelPreview={graphEditor.onCancelPreview}
		>
			<ToolbarButton
				icon={<HugeiconsIcon icon={Chart03Icon} />}
				label="Keyframe curve"
				tooltip={graphEditor.tooltip}
				disabled={!graphEditor.canOpen}
				buttonWrapper={(button) =>
					graphEditor.canOpen ? (
						<PopoverTrigger asChild>{button}</PopoverTrigger>
					) : (
						button
					)
				}
			/>
		</GraphEditorPopover>
	);
}

// The toolbar re-renders on every zoom step (the zoom slider); its other parts have no props and
// watch their own state, so they are memoized and skip those renders.
const MemoNestedBar = memo(NestedTimelineBar);

/**
 * CapCut's right side: 🎙 Record voiceover, Main track magnet (P), Auto snapping (N), Linkage (`) ▾, Preview axis (S) ▾,
 * Zoom to fit (⇧Z), −, slider, +.
 */
function ToolbarRightSection({
	zoomLevel,
	minZoom,
	onZoomChange,
	onZoom,
}: {
	zoomLevel: number;
	minZoom: number;
	onZoomChange: (zoom: number) => void;
	onZoom: (options: { direction: "in" | "out" }) => void;
}) {
	return (
		<div className="ml-auto flex min-h-[calc(2rem-1px)] max-w-full flex-wrap items-center justify-end gap-1">
			<ToolbarModes />

			<div className="bg-border mx-1 h-6 w-px" />

			<ZoomControls zoomLevel={zoomLevel} minZoom={minZoom} onZoomChange={onZoomChange} onZoom={onZoom} />
		</div>
	);
}

/**
 * Record voiceover, magnet, snapping, linkage, preview axis: nothing here follows the zoom. A zoom step re-rendered
 * them all, tooltips and menus included (~0.6 ms of every step with 180 clips); only the zoom controls do now.
 */
const ToolbarModes = memo(function ToolbarModes() {
	const snappingEnabled = useTimelineStore((s) => s.snappingEnabled);
	const rippleEditingEnabled = useTimelineStore((s) => s.rippleEditingEnabled);
	const linkageEnabled = useTimelineStore((s) => s.linkageEnabled);
	const recording = useVoiceoverRecorder((s) => s.recording);

	return (
		<TooltipProvider delayDuration={200} skipDelayDuration={400} disableHoverableContent>
			{/* recording: its stop stays in reach here (the start is in «⋯» and its shortcut) */}
			{recording && (
				<ToolbarButton
					icon={<HugeiconsIcon icon={StopIcon} className="text-red-500" />}
					isActive
					tooltip="Stop recording"
					shortcutAction="record-voiceover"
					onClick={({ event }) => handleToolbarAction({ action: "record-voiceover", event })}
				/>
			)}

			<div className="bg-[var(--gz-well)]/75 flex h-7 items-center gap-0.5 rounded-md px-0.5">
				<ToolbarButton
					icon={<OcRippleIcon size={24} className="scale-110" />}
					isActive={rippleEditingEnabled}
					tooltip="Main track magnet"
					shortcutAction="toggle-ripple-editing"
					dataId="magnet"
					onClick={({ event }) => handleToolbarAction({ action: "toggle-ripple-editing", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={MagnetIcon} />}
					isActive={snappingEnabled}
					tooltip="Auto snapping (hold ⌘ to drag freely)"
					label="Auto snapping"
					shortcutAction="toggle-snapping"
					dataId="snapping"
					onClick={({ event }) => handleToolbarAction({ action: "toggle-snapping", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={Link02Icon} />}
					isActive={linkageEnabled}
					tooltip="Linkage"
					shortcutAction="toggle-linkage"
					dataId="linkage"
					onClick={({ event }) => handleToolbarAction({ action: "toggle-linkage", event })}
				/>

				{/* the mixer (src/sound/mixer): docks at the right of the timeline */}
				<MixerToolbarButton />
			</div>
		</TooltipProvider>
	);
});

/** Zoom to fit, −, the slider, +: the part of the toolbar that follows the zoom. */
function ZoomControls({
	zoomLevel,
	minZoom,
	onZoomChange,
	onZoom,
}: {
	zoomLevel: number;
	minZoom: number;
	onZoomChange: (zoom: number) => void;
	onZoom: (options: { direction: "in" | "out" }) => void;
}) {
	const t = useT();
	useKeybindingsStore((state) => state.keybindings);
	const zoomFitLabel = t("Zoom to fit");
	const zoomOutLabel = t("Zoom out");
	const zoomInLabel = t("Zoom in");
	return (
		<div className="flex h-[calc(2rem-1px)] shrink-0 items-center gap-1">
			<Button
				variant="text"
				size="icon"
				aria-label={zoomFitLabel}
				data-testid="timeline-zoom-fit"
				title={`${zoomFitLabel}${shortcutSuffix("timeline-zoom-fit")}`}
				onClick={(event) => handleToolbarAction({ action: "timeline-zoom-fit", event })}
			>
				<HugeiconsIcon icon={FitToScreenIcon} />
			</Button>
			<Button
				variant="text"
				size="icon"
				aria-label={zoomOutLabel}
				title={`${zoomOutLabel}${shortcutSuffix("timeline-zoom-out")}`}
				onClick={() => onZoom({ direction: "out" })}
			>
				<HugeiconsIcon icon={SearchMinusIcon} />
			</Button>
			<Slider
				aria-label={t("Zoom")}
				className="w-28 @max-[420px]:w-16"
				value={[zoomToSlider({ zoomLevel, minZoom })]}
				onValueChange={(values) =>
					onZoomChange(sliderToZoom({ sliderPosition: values[0], minZoom }))
				}
				min={0}
				max={1}
				step={0.005}
			/>
			<Button
				variant="text"
				size="icon"
				aria-label={zoomInLabel}
				title={`${zoomInLabel}${shortcutSuffix("timeline-zoom-in")}`}
				onClick={() => onZoom({ direction: "in" })}
			>
				<HugeiconsIcon icon={SearchAddIcon} />
			</Button>
		</div>
	);
}



function shortcutSuffix(action: TActionWithOptionalArgs): string {
	const shortcut = getActionShortcutLabel({ action });
	return shortcut ? ` (${shortcut})` : "";
}

function ToolbarButton({
	icon,
	tooltip,
	onClick,
	disabled,
	isActive,
	buttonWrapper,
	shortcutAction,
	label,
	dataId,
	className,
}: {
	className?: string;
	icon: React.ReactNode;
	tooltip: string;
	/** data-toolbar-button, for tests and the shortcuts window. */
	dataId?: string;
	/** Short accessible name when the tooltip is a sentence (default: the tooltip). */
	label?: string;
	/** Shows the action's current shortcut next to the tooltip («Split ⌘B»). */
	shortcutAction?: TActionWithOptionalArgs;
	onClick?: ({ event }: { event: React.MouseEvent }) => void;
	disabled?: boolean;
	isActive?: boolean;
	buttonWrapper?: (button: React.ReactElement) => React.ReactElement;
}) {
	// Re-render when the keymap or language changes (preset switch, rebinding, locale switch).
	const t = useT();
	useKeybindingsStore((state) => state.keybindings);
	const shortcut = shortcutAction
		? getActionShortcutLabel({ action: shortcutAction })
		: "";
	const tooltipText = t(tooltip);
	const accessibleLabel = label ? t(label) : tooltipText;
	const button = (
		<Button
			variant="text"
			size="icon"
			aria-label={accessibleLabel}
			aria-pressed={isActive}
			data-toolbar-button={dataId}
			disabled={disabled}
			onClick={onClick ? (event) => onClick({ event }) : undefined}
			className={cn(
				// one box for every toolbar button (the header button rule: 28 × 28)
				"size-7 shrink-0 rounded-sm",
				isActive && "bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)]",
				disabled ? "cursor-not-allowed opacity-40" : "",
				!disabled && className,
			)}
		>
			{icon}
		</Button>
	);
	const trigger = disabled ? (
		<span className={cn("inline-flex", className)}>{button}</span>
	) : buttonWrapper ? (
		buttonWrapper(button)
	) : (
		button
	);

	return (
		<Tooltip delayDuration={200}>
			<TooltipTrigger asChild>{trigger}</TooltipTrigger>
			<TooltipContent>
				<span className="flex items-center gap-2">
					{tooltipText}
					{shortcut && <kbd className="font-sans opacity-60">{shortcut}</kbd>}
				</span>
			</TooltipContent>
		</Tooltip>
	);
}

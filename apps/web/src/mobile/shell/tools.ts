// File switching and export live in the header. Aspect ratio stays beside playback.
import type { TActionWithOptionalArgs } from "@/actions";
import { DEMO } from "@/demo/flag";

export type SheetId = "media" | "director" | "edit" | "text" | "audio" | "filters" | "format";

interface PhoneTool {
	id: "import" | Exclude<SheetId, "media" | "format">;
	label: string;
	icon: string;
	sheet: SheetId;
}

export const PHONE_TOOLS: readonly PhoneTool[] = [
	{ id: "import", label: "Media", icon: "Add01Icon", sheet: "media" },
	{ id: "director", label: "Auto edit", icon: "SparklesIcon", sheet: "director" },
	{ id: "edit", label: "Edit", icon: "ScissorIcon", sheet: "edit" },
	{ id: "text", label: "Text", icon: "TextFontIcon", sheet: "text" },
	{ id: "audio", label: "Audio", icon: "MusicNote01Icon", sheet: "audio" },
	{ id: "filters", label: "Effects", icon: "ColorsIcon", sheet: "filters" },
];

/** The «Edit» sheet's row when a clip is selected — the actions the desktop's keys run (one undo step each). The browser
 * edition leaves out Reverse: its reversed copy is a job of the app (it answered nothing there). */
export const EDIT_ACTIONS: ReadonlyArray<{ action: TActionWithOptionalArgs; label: string; icon: string }> = ([
	{ action: "split", label: "Split", icon: "ScissorIcon" },
	{ action: "delete-selected", label: "Delete", icon: "Delete02Icon" },
	{ action: "duplicate-selected", label: "Duplicate", icon: "Copy01Icon" },
	{ action: "speed-duration", label: "Speed", icon: "DashboardSpeed01Icon" },
	{ action: "reverse-selected", label: "Reverse", icon: "ArrowReloadHorizontalIcon" },
	{ action: "freeze-frame", label: "Freeze", icon: "PauseIcon" },
	{ action: "toggle-elements-muted-selected", label: "Mute", icon: "VolumeOffIcon" },
] as const).filter((a) => !DEMO || a.action !== "reverse-selected");

/** Always at hand above the timeline (not in a sheet): play, undo, redo — the three a hand needs most. */
export const TOP_ACTIONS: ReadonlyArray<{ action: TActionWithOptionalArgs; label: string; icon: string }> = [
	{ action: "undo", label: "Undo", icon: "ArrowTurnBackwardIcon" },
	{ action: "toggle-play", label: "Play", icon: "PlayIcon" },
	{ action: "redo", label: "Redo", icon: "ArrowTurnForwardIcon" },
];

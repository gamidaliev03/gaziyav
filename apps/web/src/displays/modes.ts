// The second display's modes: what each puts there and what stays on the main screen (docs/maps-1127/displays.md says
// whom each serves and why). English here; Russian in src/i18n/ru-1127-displays.ts.
import type { PanelKey } from "@/editor/panel-store";
import type { DisplayMode, DisplaySurface, PlacementReason, ViewingStandard } from "./types";

export interface ModeInfo {
	id: DisplayMode;
	label: string;
	/** One line under the label in the menu: what goes where. */
	line: string;
	/** What lives on the second display in this mode. */
	surfaces: DisplaySurface[];
	/** The editor's panels that leave the main screen's layout (they are on the second display, or behind its picture). */
	away: PanelKey[];
}

export const MODES: ModeInfo[] = [
	{ id: "editing", label: "Editing", line: "The player and the inspector there, the timeline and Media here", surfaces: ["player", "details"], away: ["player", "details"] },
	{ id: "timeline", label: "Timeline", line: "The whole timeline there, the player and Media here", surfaces: ["timeline"], away: ["timeline"] },
	{ id: "monitor", label: "Monitor", line: "The project's clean picture there, full screen", surfaces: ["program"], away: ["player"] },
	{ id: "color", label: "Color", line: "The picture in its colour standard and the scopes there, the grading here", surfaces: ["program", "scopes"], away: [] },
	{ id: "sound", label: "Sound", line: "The mixer there", surfaces: ["mixer"], away: [] },
	{ id: "ai", label: "AI", line: "The AI tools open there", surfaces: ["ai"], away: [] },
	{ id: "canvas", label: "Node canvas", line: "The canvas lives there: drag results onto the timeline here", surfaces: ["canvas"], away: [] },
	{ id: "normal", label: "Normal", line: "Nothing of the editor there", surfaces: [], away: [] },
];

export const modeInfo = (mode: DisplayMode): ModeInfo => MODES.find((m) => m.id === mode) ?? MODES[MODES.length - 1];

/** Why the mode was picked by itself (shown once, in the quiet line on connect). */
export const REASON_LINES: Record<PlacementReason, string> = {
	chosen: "As you chose for this screen",
	portrait: "A screen turned upright: the vertical picture, full height",
	tv: "A TV: the project's clean picture",
	reference: "An HDR reference screen: the clean picture in its own colours",
	larger: "A bigger screen: the player there, a bigger timeline here",
	smaller: "A second screen: the project's clean picture",
	mirrored: "Mirrored: both screens show the same",
	taken: "This mode is on another screen already",
};

export const STANDARD_LABELS: Record<ViewingStandard, string> = {
	auto: "Auto",
	srgb: "sRGB — as the main screen",
	rec709: "Rec.709 — gamma 2.4",
	p3d65: "P3-D65 — gamma 2.6",
	pq1000: "HDR PQ — 1000 nits",
	hlg: "HDR HLG — 1000 nits",
};

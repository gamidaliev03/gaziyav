// What the shell (GaziyavShell/modules/displays.js) says about the displays, and what each second display is set to.
// The shell detects and decides; the page draws the surfaces (./bridge.tsx).

export type DisplayMode = "editing" | "timeline" | "monitor" | "color" | "sound" | "ai" | "canvas" | "normal";
export const DISPLAY_MODES: readonly DisplayMode[] = ["editing", "timeline", "monitor", "color", "sound", "ai", "canvas", "normal"];

/**
 * How the program's code values become light on that display:
 * auto — sRGB on a Mac display, Rec.709 (2.4) on a TV / reference monitor, HDR (PQ / HLG) for an HDR project on a
 * display with headroom; srgb — the Mac's own colour management, exactly as the main screen shows it; rec709 —
 * BT.1886, gamma 2.4 (broadcast); p3d65 — gamma 2.6 in a P3 container (cinema mastering); pq1000 — SMPTE ST 2084,
 * 1 000 cd/m² mastering, reference white 203 cd/m²; hlg — ITU-R BT.2100 HLG on a 1 000 cd/m² display.
 */
export type ViewingStandard = "auto" | "srgb" | "rec709" | "p3d65" | "pq1000" | "hlg";
export const VIEWING_STANDARDS: readonly ViewingStandard[] = ["auto", "srgb", "rec709", "p3d65", "pq1000", "hlg"];

export type GuideKind = "off" | "broadcast" | "social";

export interface DisplaySettings {
	standard: ViewingStandard;
	/** A calibration LUT (.cube) for this monitor, applied in its signal domain, last. */
	lut: { path: string; name: string } | null;
	guides: GuideKind;
	falseColor: boolean;
	/** Zebra stripes from this % of signal up (0: off). */
	zebra: number;
	timecode: boolean;
	/** «Монитор»: the scopes beside the picture. */
	scopes: boolean;
}

export interface DisplayFact {
	id: number;
	key: string;
	name: string;
	builtin: boolean;
	kind: "builtin" | "monitor" | "tv" | "reference" | "tablet";
	main: boolean;
	larger: boolean;
	bounds: { x: number; y: number; width: number; height: number };
	workArea: { x: number; y: number; width: number; height: number };
	scale: number;
	hz: number;
	rotation: number;
	portrait: boolean;
	pixels: [number, number];
	inches: number | null;
	depth: number;
	gamut: "srgb" | "p3" | "rec2020";
	colorSpace: string;
	/** EDR headroom: at most (`potential`), now, and in a reference mode (0: none). 1 = SDR only. */
	hdr: { potential: number; now: number; reference: number };
	mirrored: boolean;
}

export type PlacementReason = "chosen" | "portrait" | "tv" | "reference" | "larger" | "smaller" | "mirrored" | "taken";

export interface Placement {
	id: number;
	key: string;
	name: string;
	mode: DisplayMode;
	chosen: boolean;
	suggested: DisplayMode;
	reason: PlacementReason;
	settings: DisplaySettings;
	/** What «auto» means there for an SDR project. */
	autoStandard: Exclude<ViewingStandard, "auto">;
	/** «open»: the page opens (or keeps) this display's window. */
	window: "open" | "none";
	/** The person closed its window: not now, until the display comes again or a mode is chosen. */
	paused: boolean;
	fullscreen: boolean;
	bounds: { x: number; y: number; width: number; height: number };
}

export interface DisplaysState {
	at: number;
	reason: string;
	displays: DisplayFact[];
	main: number | null;
	placements: Placement[];
	added: string[];
	removed: string[];
	test: boolean;
}

/** The surfaces a second display can carry; each lives in one place at a time (the program picture may be on several). */
export type DisplaySurface = "program" | "player" | "details" | "timeline" | "scopes" | "mixer" | "ai" | "canvas";

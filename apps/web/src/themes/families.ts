// «Minimal» — the plain look the app had before 27.11 and its default again — and «Liquid glass», each dark and light
// (27.11: «оставляем базовую кастомизацию ликвид глас, вариации тёмной и светлой темы»; the themed skins and the other
// plain looks stay removed). A look is two palettes on the app's own tokens plus a material; the engine (./engine.ts)
// turns a palette into CSS variables and makes any accent readable on it. The Claude chat column takes its colours from
// the same palettes (./chat-look.ts).

/** How surfaces are made: flat and opaque, no lines, no glows (minimal), or translucent shelves over a softly lit room
 * (glass). */
export type Material = "minimal" | "glass";

export interface Palette {
	/** the window's canvas: behind the panels, the header, Home */
	room: string;
	/** soft light in the room (glass): two coloured glows; the room stays `room` under them */
	glow?: [string, string];
	/** the side panels (library, inspector) and any panel's own colour */
	panel: string;
	/** the player: the darkest (or the most neutral) place, the film is the brightest thing on it */
	stage: string;
	/** the timeline panel (always opaque) */
	timeline: string;
	/** hover, tiles, cards inside a panel (`accent`) */
	raised: string;
	/** `muted`: quiet fills, disabled buttons */
	muted: string;
	/** fields, slider tracks, a switch's track */
	well: string;
	/** the chosen segment / tab key (flat when `keyTop` is not given) */
	key: string;
	keyTop?: string;
	/** hairlines */
	border: string;
	/** menus, popovers, dialogs (laid over the window at `floatAlpha`) */
	float: string;
	floatAlpha: number;
	fg: string;
	fgMuted: string;
	destructive: string;
	constructive: string;
	caution: string;
	/** the look's own accent (the user may choose any other) */
	accent: string;
	/** the colour of the light for highlights, as hex */
	lamp: string;
}

export interface Family {
	id: string;
	/** English name; Russian in src/i18n/ru-themes.ts */
	name: string;
	material: Material;
	dark: Palette;
	light: Palette;
}

/** A new profile opens in Minimal; every profile was moved to it once by the engine's version 5 (./engine.ts). */
export const DEFAULT_FAMILY = "minimal";

export const FAMILIES: Family[] = [
	{
		// as it was before 27.11 (snap-1127/web-src/themes/families.ts): the same colours, the engine's flat branch
		id: "minimal",
		name: "Minimal look",
		material: "minimal",
		dark: {
			room: "#161618",
			panel: "#1f1f22",
			stage: "#0b0b0c",
			timeline: "#1c1c1f",
			raised: "#2a2a2e",
			muted: "#333337",
			well: "#2a2a2e",
			key: "#3d3d42",
			border: "#2c2c30",
			float: "#2a2a2d",
			floatAlpha: 0.94,
			fg: "#f5f5f7",
			fgMuted: "#a1a1a6",
			destructive: "#ff453a",
			constructive: "#30d158",
			caution: "#ffd60a",
			accent: "#0a84ff",
			lamp: "#ffffff",
		},
		light: {
			room: "#e8e8ea",
			panel: "#ffffff",
			stage: "#f2f2f4",
			timeline: "#fbfbfc",
			raised: "#f0f0f2",
			muted: "#e3e3e6",
			well: "#ececee",
			key: "#ffffff",
			border: "#e2e2e5",
			float: "#f6f6f7",
			floatAlpha: 0.95,
			fg: "#1d1d1f",
			fgMuted: "#636368",
			destructive: "#d70015",
			constructive: "#1f7a36",
			caution: "#b25000",
			accent: "#007aff",
			lamp: "#ffffff",
		},
	},
	{
		id: "glass",
		name: "Liquid glass",
		material: "glass",
		// 27.11: the dark variant went down to the darkness the chat column had (its pane L* 5, its cards L* 8; the editor's
		// shelves were 11–19, its timeline 9): the room near black, the glows deeper, every level a few steps lower — a
		// shelf over the plain room and the timeline now sit at L* 7–8, still ≥ 4 L* off the room. The player's surround
		// is as it was.
		dark: {
			room: "#07090d",
			glow: ["#2a44c2", "#6d33b5"],
			panel: "#1b1e28",
			stage: "#07080b",
			timeline: "#13161d",
			raised: "#20242f",
			muted: "#272c39",
			well: "#0c0e15",
			key: "#2c3142",
			keyTop: "#363c50",
			border: "#222633",
			float: "#1c1f2a",
			floatAlpha: 0.8,
			fg: "#f4f6fb",
			fgMuted: "#a9afc0",
			destructive: "#ff453a",
			constructive: "#30d158",
			caution: "#ffd60a",
			accent: "#0a84ff",
			lamp: "#ffffff",
		},
		light: {
			room: "#e9edf6",
			glow: ["#7aa2ff", "#ff9ccc"],
			panel: "#ffffff",
			stage: "#eef0f5",
			timeline: "#f6f8fc",
			raised: "#eef1f8",
			muted: "#e1e5ef",
			well: "#e7eaf2",
			key: "#ffffff",
			border: "#dde2ec",
			float: "#ffffff",
			floatAlpha: 0.78,
			fg: "#161a22",
			fgMuted: "#565c69",
			destructive: "#d70015",
			constructive: "#1f7a36",
			caution: "#b25000",
			accent: "#007aff",
			lamp: "#ffffff",
		},
	},
];

export function familyById(id: string | undefined | null): Family | undefined {
	return FAMILIES.find((f) => f.id === id);
}

/** The accent swatches: Apple's system colours, then the old amber. */
export const ACCENT_SWATCHES: Array<{ hex: string; name: string }> = [
	{ hex: "#0a84ff", name: "Blue" },
	{ hex: "#5e5ce6", name: "Indigo" },
	{ hex: "#bf5af2", name: "Purple" },
	{ hex: "#ff375f", name: "Pink" },
	{ hex: "#ff453a", name: "Red" },
	{ hex: "#ff9f0a", name: "Orange" },
	{ hex: "#e8a33d", name: "Amber" },
	{ hex: "#30d158", name: "Green" },
	{ hex: "#64d2ff", name: "Cyan" },
	{ hex: "#98989d", name: "Graphite" },
];

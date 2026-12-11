// Gaziyav's two looks: «Minimal» (the default Studio Obsidian / Alabaster opaque system) and «Liquid glass»,
// each dark and light. A look is two palettes on the app's own tokens plus a material; the engine (./engine.ts)
// turns a palette into CSS variables and makes every interactive, AI, and status colour readable on every surface.
// The Claude chat column takes its colours from the same palettes (./chat-look.ts).

/** How surfaces are made: opaque studio panels with crisp hairlines and subtle depth (minimal), or translucent shelves
 * over a softly lit room (glass). */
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
	/** the look's own primary interactive accent (the user may choose any other) */
	accent: string;
	/** dedicated calm accent for AI tools, badges and agent surfaces (distinct from primary and error) */
	ai: string;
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

/** A new profile opens in Minimal; legacy profiles (ev <= 4) migrate to it once (./engine.ts). */
export const DEFAULT_FAMILY = "minimal";

export const FAMILIES: Family[] = [
	{
		// D1 Studio Obsidian (dark) & Crisp Alabaster (light): clear L0→L4 surface hierarchy, recessed input wells,
		// crisp structural hairlines, neutral matte video stage, vibrant primary accent, and restrained AI indigo.
		id: "minimal",
		name: "Minimal look",
		material: "minimal",
		dark: {
			room: "#0d0f14",
			panel: "#161922",
			stage: "#08090c",
			timeline: "#151821",
			raised: "#212633",
			muted: "#262b38",
			well: "#0e1118",
			key: "#2b3142",
			keyTop: "#343b50",
			border: "#2a3040",
			float: "#1a1e29",
			floatAlpha: 0.96,
			fg: "#f4f6fb",
			fgMuted: "#9ea7ba",
			destructive: "#f87171",
			constructive: "#34d399",
			caution: "#fbbf24",
			accent: "#2e8bff",
			ai: "#9b87f5",
			lamp: "#ffffff",
		},
		light: {
			room: "#e6eaf2",
			panel: "#ffffff",
			stage: "#eef1f6",
			timeline: "#f7f9fc",
			raised: "#ebeff7",
			muted: "#e2e7f0",
			well: "#ecf0f6",
			key: "#ffffff",
			keyTop: "#ffffff",
			border: "#d3dae6",
			float: "#ffffff",
			floatAlpha: 0.97,
			fg: "#141821",
			fgMuted: "#555e70",
			destructive: "#d70015",
			constructive: "#15803d",
			caution: "#b45309",
			accent: "#166ef0",
			ai: "#6352d9",
			lamp: "#ffffff",
		},
	},
	{
		id: "glass",
		name: "Liquid glass",
		material: "glass",
		// Translucent glass shelves over a deep studio room with subtle atmospheric glow; video stage and timeline stay opaque.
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
			destructive: "#f87171",
			constructive: "#34d399",
			caution: "#fbbf24",
			accent: "#2e8bff",
			ai: "#a594ff",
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
			keyTop: "#ffffff",
			border: "#dde2ec",
			float: "#ffffff",
			floatAlpha: 0.78,
			fg: "#161a22",
			fgMuted: "#565c69",
			destructive: "#d70015",
			constructive: "#15803d",
			caution: "#b45309",
			accent: "#166ef0",
			ai: "#6352d9",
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

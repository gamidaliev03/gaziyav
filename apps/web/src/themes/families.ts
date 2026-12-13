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
		// crisp structural hairlines, neutral matte video stage, vibrant primary accent, and a lighter peach for generation controls.
		id: "minimal",
		name: "Minimal look",
		material: "minimal",
		dark: {
			room: "#0e1012",
			panel: "#191a1d",
			stage: "#08090c",
			timeline: "#17191c",
			raised: "#242629",
			muted: "#2a2b2f",
			well: "#101113",
			key: "#303134",
			keyTop: "#393b40",
			border: "#303237",
			float: "#1d1e21",
			floatAlpha: 0.96,
			fg: "#faf6f0",
			fgMuted: "#aba9a5",
			destructive: "#f87171",
			constructive: "#34d399",
			caution: "#fbbf24",
			accent: "#ff744a",
			ai: "#ffb38e",
			lamp: "#ffffff",
		},
		light: {
			room: "#efeae4",
			panel: "#ffffff",
			stage: "#f1efed",
			timeline: "#fbf8f3",
			raised: "#f2eee9",
			muted: "#ebe5df",
			well: "#f0ede8",
			key: "#ffffff",
			keyTop: "#ffffff",
			border: "#dfd7ce",
			float: "#ffffff",
			floatAlpha: 0.97,
			fg: "#211c19",
			fgMuted: "#625c57",
			destructive: "#d70015",
			constructive: "#15803d",
			caution: "#b45309",
			accent: "#a53a1e",
			ai: "#903746",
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
			glow: ["#913b22", "#70404a"],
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
			fg: "#faf6f0",
			fgMuted: "#a9afc0",
			destructive: "#f87171",
			constructive: "#34d399",
			caution: "#fbbf24",
			accent: "#ff744a",
			ai: "#ffb38e",
			lamp: "#ffffff",
		},
		light: {
			room: "#e9edf6",
			glow: ["#ff996e", "#f7c597"],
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
			accent: "#a53a1e",
			ai: "#903746",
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

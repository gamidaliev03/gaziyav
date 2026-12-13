// The Claude chat column in the editor's look (27.11, the owner: «единый дизайн для чата с клодом и для остальной
// монтажки»). The column is a page of its own (GaziyavShell/chat, another origin), so it cannot read the editor's CSS
// variables: this file makes its tokens from the SAME engine output — one source. The chat lies on the window's frame:
// its pane is the room's colour, one surface level under the editor's panels (S1: ≥ 4 L*), and what stands on it (the
// composer, cards, menus) is the editor's opaque panel. Text, the hairline and the filled button are the editor's own
// variables; accent words and the status colours are the palette's, floored for reading on the column's two flat
// surfaces (the editor floors the same colours over its glass). The shell carries the result to the column (studioApp.setChatLook → modules/agent-host.js),
// which lets through only the names of CHAT_TOKENS with values of CHAT_VALUE; GaziyavShell/chat/brand/theme.css holds
// chatLook(DEFAULT_STATE) for the first frame (the unit test compares them).
import { contrast, ensureContrast, over, rgba, shiftL } from "./color";
import { familyOf, type Mode, MODES, normalizeState, resolve, type ThemeState } from "./engine";

/** The chat's token names (its design system's own), in the order they are written. */
export const CHAT_TOKENS = [
	"--bg-app",
	"--bg-titlebar",
	"--bg-panel",
	"--bg-viewer",
	"--bg-raised",
	"--dock-line",
	"--bg-field",
	"--bg-hover",
	"--bg-pressed",
	"--bg-selected",
	"--bg-picked",
	"--text",
	"--text-muted",
	"--text-faint",
	"--text-selection",
	"--border",
	"--border-strong",
	"--primary",
	"--primary-hover",
	"--on-primary",
	"--accent",
	"--accent-soft",
	"--on-accent",
	"--switch-on",
	"--ok",
	"--warn",
	"--err",
] as const;
export type ChatToken = (typeof CHAT_TOKENS)[number];
export type ChatTokens = Record<ChatToken, string>;

/** What a token's value may be: an opaque colour or one at an alpha (the shell refuses anything else). */
export const CHAT_VALUE = /^(#[0-9a-f]{6}|rgb\(\d{1,3} \d{1,3} \d{1,3} \/ (0|1|0?\.\d{1,3})\))$/;

export interface ChatLook {
	v: 1;
	/** the variant the editor shows now (the column follows it at once) */
	mode?: Mode;
	dark: ChatTokens;
	light: ChatTokens;
}

function tokens(state: ThemeState, mode: Mode): ChatTokens {
	const family = familyOf(state);
	const palette = family[mode];
	const r = resolve(family, mode, state);
	const dark = mode === "dark";
	const v = r.vars;
	const pane = v["--gz-room"];
	const raised = v["--gz-timeline"];
	const on = [pane, raised];
	const text = v["--foreground"];
	const muted = v["--muted-foreground"];
	const fill = v["--gz-accent-fill"];
	const onFill = v["--primary-foreground"];
	const delta = dark ? 0.05 : -0.05;
	const hover = shiftL(fill, delta);
	const accent = ensureContrast(state.accent ?? palette.accent, on, 4.5);
	return {
		"--bg-app": pane,
		"--bg-titlebar": pane,
		"--bg-panel": pane,
		"--bg-viewer": pane,
		"--bg-raised": raised,
		// the seam between the editor and the column: the editor's hairline, visible on the frame
		"--dock-line": ensureContrast(v["--gz-hairline"], [pane], 1.25, dark ? 1 : -1),
		"--bg-field": rgba(text, dark ? 0.07 : 0.055),
		"--bg-hover": rgba(text, dark ? 0.06 : 0.05),
		"--bg-pressed": rgba(text, dark ? 0.12 : 0.09),
		"--bg-selected": rgba(fill, dark ? 0.2 : 0.13),
		"--bg-picked": rgba(fill, dark ? 0.2 : 0.14),
		"--text": text,
		"--text-muted": muted,
		// the third text level (times, hints): still text, so it keeps 4.5 : 1 on the pane and on a card
		"--text-faint": ensureContrast(over(muted, 0.62, pane), on, 4.5),
		"--text-selection": rgba(fill, dark ? 0.4 : 0.26),
		"--border": rgba(text, dark ? 0.09 : 0.1),
		"--border-strong": rgba(text, dark ? 0.17 : 0.18),
		// the one filled button (send) is the editor's filled button; accent words and marks are the same accent as text
		"--primary": fill,
		// A custom fill may already be at the contrast limit. Shift the other way in that case.
		"--primary-hover": hover !== fill && contrast(hover, onFill) >= 4.5 ? hover : shiftL(fill, -delta),
		"--on-primary": onFill,
		"--accent": accent,
		"--accent-soft": rgba(fill, dark ? 0.18 : 0.12),
		"--on-accent": contrast(accent, "#ffffff") >= 4.5 ? "#ffffff" : "#0b0b0c",
		"--switch-on": fill,
		"--ok": ensureContrast(palette.constructive, on, 4.5),
		"--warn": ensureContrast(palette.caution, on, 4.5),
		"--err": ensureContrast(palette.destructive, on, 4.5),
	};
}

/** The chat's tokens for a state, in both variants; `mode` is the variant the editor shows now. */
export function chatLook(raw: ThemeState, mode?: Mode): ChatLook {
	const state = normalizeState(raw);
	const look: ChatLook = { v: 1, dark: tokens(state, "dark"), light: tokens(state, "light") };
	if (mode && MODES.includes(mode)) look.mode = mode;
	return look;
}

/** Hands the look to the column (inside the Mac app only; a browser tab has no column). */
export function sendChatLook(state: ThemeState) {
	if (typeof window === "undefined") return;
	const app = (window as unknown as { studioApp?: { setChatLook?: (look: ChatLook) => void } }).studioApp;
	if (!app?.setChatLook) return;
	try {
		app.setChatLook(chatLook(state, document.documentElement.classList.contains("dark") ? "dark" : "light"));
	} catch {}
}

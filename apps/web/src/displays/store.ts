// The page's side of the displays: the shell's state (who is connected, which mode each second display has) and the
// surfaces that are on a second display right now (a surface counts only once its window is open and ready).
import { create } from "zustand";
import type { PanelKey } from "@/editor/panel-store";
import { modeInfo } from "./modes";
import type { DisplayMode, DisplaySettings, DisplaySurface, DisplaysState, Placement } from "./types";

/** A second display's window, ready to draw into: its own window and document, and the element the surface goes in. */
export interface DisplayHost {
	key: string;
	win: Window;
	root: HTMLElement;
	/** Where the window's own portals go (menus, tooltips, dialogs opened inside it). */
	portal: HTMLElement;
	/** The window's own title strip above `root` (px): a surface laid over the whole window starts under it. */
	top: number;
}

interface DisplaysStore {
	state: DisplaysState | null;
	/** Ready windows by display key. */
	windows: Record<string, DisplayHost>;
	/** The header menu's open request (View → Second Display → Display Settings…). */
	menuFor: string | null;
	setState: (state: DisplaysState | null) => void;
	setWindow: (key: string, host: DisplayHost | null) => void;
	openMenu: (key: string | null) => void;
}

export const useDisplays = create<DisplaysStore>()((set) => ({
	state: null,
	windows: {},
	menuFor: null,
	setState: (state) => set({ state }),
	setWindow: (key, host) =>
		set((s) => {
			if (host) return { windows: { ...s.windows, [key]: host } };
			const { [key]: _, ...rest } = s.windows;
			return { windows: rest };
		}),
	openMenu: (key) => set({ menuFor: key }),
}));

/** The placements with a window the page should keep open. */
export const openPlacements = (state: DisplaysState | null): Placement[] => (state?.placements ?? []).filter((p) => p.window === "open" && p.mode !== "normal");

/** Which ready window carries a surface (the program picture: the first of them). */
export function hostOf(store: Pick<DisplaysStore, "state" | "windows">, surface: DisplaySurface): DisplayHost | null {
	for (const p of openPlacements(store.state)) {
		const host = store.windows[p.key];
		// «Монитор» with «Scopes beside the picture» carries the scopes too
		const scopes = surface === "scopes" && p.mode === "monitor" && p.settings.scopes;
		if (host && (scopes || modeInfo(p.mode).surfaces.includes(surface))) return host;
	}
	return null;
}

/** The editor's panels that are on a second display now (they leave the main screen's arrangement). */
export function panelsAway(store: Pick<DisplaysStore, "state" | "windows">): PanelKey[] {
	const out = new Set<PanelKey>();
	for (const p of openPlacements(store.state)) if (store.windows[p.key]) for (const k of modeInfo(p.mode).away) out.add(k);
	return [...out];
}

/** The second display (the largest one that is not the main screen), for the header's one menu. */
export const secondPlacement = (state: DisplaysState | null): Placement | null => state?.placements[0] ?? null;

export const displayOf = (state: DisplaysState | null, key: string) => state?.displays.find((d) => d.key === key) ?? null;

// ── talking to the shell (GaziyavShell/modules/displays.js; `gz:` channels only) ──
type GzBridge = { invoke: (channel: string, ...args: unknown[]) => Promise<unknown>; on: (channel: string, cb: (...args: unknown[]) => void) => () => void };
export const shellBridge = (): GzBridge | null =>
	typeof window === "undefined" ? null : ((window as unknown as { studioApp?: { gz?: GzBridge } }).studioApp?.gz ?? null);

export async function setDisplayMode(key: string, mode: DisplayMode): Promise<void> {
	const state = (await shellBridge()?.invoke("gz:displays-set", { key, mode })) as DisplaysState | null;
	if (state) useDisplays.getState().setState(state);
}
export async function setDisplaySettings(key: string, settings: Partial<DisplaySettings>): Promise<void> {
	const state = (await shellBridge()?.invoke("gz:displays-set", { key, settings })) as DisplaysState | null;
	if (state) useDisplays.getState().setState(state);
}
export async function resumeDisplay(key: string): Promise<void> {
	const state = (await shellBridge()?.invoke("gz:displays-set", { key, resume: true })) as DisplaysState | null;
	if (state) useDisplays.getState().setState(state);
}

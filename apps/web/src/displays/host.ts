"use client";

// The hooks other parts of the editor use to live on a second display (docs/maps-1127/design-owners.md, «displays»).
// Light on purpose (a zustand store and React only): the shared UI components import it.
//
// - useDisplayHost(surface): the second display's window that carries `surface` («mixer», «ai», «canvas»…), or null.
//   A component that finds one renders into `host.root` (createPortal) instead of the editor's body, sized by
//   useHostRoom(host) instead of the editor's window.
// - useDisplayPortalContainer(): inside such a window, where Radix portals (menus, tooltips, dialogs, selects) go —
//   the shared UI components' Portal wrappers call it while rendering (never at import: tooltip.tsx is in the server
//   graph) and pass it as `container`, so a menu opened on the second display opens there.
// - useDisplayAway(): the editor's panels (player, inspector, timeline) that are on a second display now: the main
//   screen's arrangement leaves them out (displayLayout).
// - registerPanelHosts(hosts): the editor page's panel elements, which a second display's window takes in.
import { createContext, createElement, type ReactNode, useContext, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { LayoutNode, PanelKey } from "@/editor/panel-store";
import { type DisplayHost, hostOf, panelsAway, useDisplays } from "./store";
import type { DisplaySurface } from "./types";

export type { DisplayHost } from "./store";

export function useDisplayHost(surface: DisplaySurface | null): DisplayHost | null {
	return useDisplays((s) => (surface ? hostOf(s, surface) : null));
}

/** The room a surface has in a second display's window: the whole window under its title strip, followed. */
export function useHostRoom(host: DisplayHost | null): { w: number; h: number; top: number } | null {
	const read = () => (host ? { w: host.win.innerWidth, h: host.win.innerHeight, top: host.top } : null);
	const [room, setRoom] = useState(read);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the host is what changes the room
	useEffect(() => {
		setRoom(read());
		if (!host) return;
		const on = () => setRoom(read());
		host.win.addEventListener("resize", on);
		return () => host.win.removeEventListener("resize", on);
	}, [host]);
	return room;
}

const PortalContainer = createContext<HTMLElement | undefined>(undefined);
/** Radix portals inside a second display's window go into it (undefined on the main screen: the page's body). */
export const useDisplayPortalContainer = () => useContext(PortalContainer);
export function DisplayPortalProvider({ container, children }: { container: HTMLElement | undefined; children: ReactNode }) {
	return createElement(PortalContainer.Provider, { value: container }, children);
}

export function useDisplayAway(): PanelKey[] {
	return useDisplays(useShallow((s) => panelsAway(s)));
}

/**
 * The main screen's arrangement without the panels that are away: their slots go, a group left with one item becomes
 * that item, and a group whose items changed gets its own id (its sizes are kept apart from the full layout's).
 */
export function displayLayout(node: LayoutNode, away: readonly PanelKey[]): LayoutNode | null {
	if (!away.length) return node;
	if ("panel" in node) return away.includes(node.panel) ? null : node;
	const items = node.items.map((item) => displayLayout(item, away)).filter((x): x is LayoutNode => !!x);
	if (!items.length) return null;
	if (items.length === 1) return items[0];
	const changed = items.length !== node.items.length || items.some((item, i) => item !== node.items[i]);
	return changed ? { ...node, group: `${node.group}~${[...away].sort().join("+")}`, items } : node;
}

let panelHosts: Partial<Record<PanelKey, HTMLDivElement>> = {};
export function registerPanelHosts(hosts: Partial<Record<PanelKey, HTMLDivElement>> | null): void {
	panelHosts = hosts ?? {};
}
export const panelHost = (key: PanelKey): HTMLDivElement | null => panelHosts[key] ?? null;

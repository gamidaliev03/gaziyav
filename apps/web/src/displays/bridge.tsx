"use client";

// Mounted once on the editor page: listens to the shell (GaziyavShell/modules/displays.js) — a display connected,
// gone, changed, a mode chosen — keeps each second display's window open while its mode wants one, and says once,
// in one quiet line with «Change», what a newly connected display got and why.
import { useEffect } from "react";
import { toast } from "sonner";
import { bindAction } from "@/actions/registry";
import { t } from "@/i18n";
import { modeInfo, REASON_LINES } from "./modes";
import { openPlacements, secondPlacement, setDisplayMode, shellBridge, useDisplays } from "./store";
import type { DisplayMode, DisplaysState } from "./types";
import { DisplayWindow } from "./window";

// ⌘K and the shortcuts the person may bind: the second display's mode, its settings
const modeAction = (mode: DisplayMode) => () => {
	const p = secondPlacement(useDisplays.getState().state);
	if (p) void setDisplayMode(p.key, mode);
	else toast(t("No second screen is connected"));
};
bindAction("display-mode-editing", modeAction("editing"));
bindAction("display-mode-timeline", modeAction("timeline"));
bindAction("display-mode-monitor", modeAction("monitor"));
bindAction("display-mode-color", modeAction("color"));
bindAction("display-mode-sound", modeAction("sound"));
bindAction("display-mode-ai", modeAction("ai"));
bindAction("display-mode-canvas", modeAction("canvas"));
bindAction("display-mode-normal", modeAction("normal"));
bindAction("display-settings", () => {
	const p = secondPlacement(useDisplays.getState().state);
	if (p) useDisplays.getState().openMenu(p.key);
	else toast(t("No second screen is connected"));
});

/** The quiet line for a display that just came (once per connect). */
function tellNewcomers(state: DisplaysState) {
	for (const key of state.added) {
		const p = state.placements.find((x) => x.key === key);
		if (!p) continue;
		const display = state.displays.find((d) => d.key === key);
		toast(`${display?.name ?? p.name}: ${t(modeInfo(p.mode).label)}`, {
			description: t(REASON_LINES[p.reason]),
			action: { label: t("Change"), onClick: () => useDisplays.getState().openMenu(key) },
			duration: 6000,
		});
	}
}

export function DisplaysBridge() {
	const state = useDisplays((s) => s.state);
	useEffect(() => {
		const bridge = shellBridge();
		if (!bridge) return;
		let alive = true;
		void (bridge.invoke("gz:displays-get") as Promise<DisplaysState | null>).then((s) => {
			if (alive && s) useDisplays.getState().setState(s);
		});
		const offState = bridge.on("gz:displays", (s) => {
			const next = s as DisplaysState;
			useDisplays.getState().setState(next);
			tellNewcomers(next);
		});
		const offMenu = bridge.on("gz:displays-menu", (a) => useDisplays.getState().openMenu((a as { key?: string } | null)?.key ?? null));
		return () => {
			alive = false;
			offState();
			offMenu();
			useDisplays.getState().setState(null);
		};
	}, []);
	return (
		<>
			{openPlacements(state).map((p) => (
				<DisplayWindow key={p.key} placement={p} />
			))}
		</>
	);
}

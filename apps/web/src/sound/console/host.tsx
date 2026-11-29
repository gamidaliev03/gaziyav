"use client";

// Where the Mixer window lives: rendered into the page's body from the place the docked mixer had (mixer/dock.tsx),
// so the timeline's layout is not touched. Closed, none of the window's code is loaded. It opens on demand only: a
// window left open when the app quit does not come back by itself at the next start (its rectangle does).
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { SOUND_MIXER } from "../features";
import { useSoundUi } from "../ui-store";

const ConsoleWindow = dynamic(() => import("./window"), { ssr: false });

/** Nothing while the mixer is switched off (sound/features.ts) or closed. */
export const ConsoleHost = () => (SOUND_MIXER ? <Host /> : null);

/** Once per page: the open state kept from the last session is dropped. */
let startedClosed = false;

function useStartClosed() {
	useEffect(() => {
		if (startedClosed) return;
		startedClosed = true;
		const close = () => {
			if (useSoundUi.getState().mixerOpen) useSoundUi.getState().setMixerOpen(false);
		};
		const persist = (useSoundUi as unknown as { persist?: { hasHydrated: () => boolean; onFinishHydration: (fn: () => void) => () => void } }).persist;
		if (!persist || persist.hasHydrated()) {
			close();
			return;
		}
		return persist.onFinishHydration(close);
	}, []);
}

function Host() {
	useStartClosed();
	const open = useSoundUi((s) => s.mixerOpen);
	if (!open || typeof document === "undefined") return null;
	return createPortal(
		<PanelErrorBoundary name="Mixer">
			<ConsoleWindow />
		</PanelErrorBoundary>,
		document.body,
	);
}

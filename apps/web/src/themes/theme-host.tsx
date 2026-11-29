"use client";

// Keeps the look in step outside Settings. Renders nothing.
// · A record made by an older engine is made again on start, as Minimal (once: ./engine.ts `stateOfRecord`). The boot
//   script already painted the default Minimal in its place (./boot.ts), so such a profile opens in Minimal from the
//   first frame; here its accent, tint and sliders come back and the record is written anew.
// · A profile with nothing stored gets the default written once, with a flag.
// · A change made in another window of the app shows here too.
// · The Claude chat column is told the look on start and whenever the dark / light variant changes (./chat-look.ts).
import { useEffect } from "react";
import { STORAGE_KEY } from "./boot";
import { sendChatLook } from "./chat-look";
import { DEFAULT_STATE, ENGINE_VERSION, makeRecord } from "./engine";
import { applyRecord, useThemeStore } from "./store";

export const MIGRATED_KEY = "gz-theme-migrated";

export function ThemeHost() {
	useEffect(() => {
		try {
			if (!localStorage.getItem(STORAGE_KEY) && !localStorage.getItem(MIGRATED_KEY)) {
				applyRecord(makeRecord(DEFAULT_STATE));
				localStorage.setItem(MIGRATED_KEY, `${DEFAULT_STATE.family}-1`);
			}
		} catch {}
		useThemeStore.getState().refresh();
		sendChatLook(useThemeStore.getState().state);
		// the variant: next-themes moves the `dark` class (Settings, View → Appearance, the system's own switch)
		const variant = new MutationObserver(() => sendChatLook(useThemeStore.getState().state));
		variant.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
		const onStorage = (e: StorageEvent) => {
			if (e.key !== STORAGE_KEY || !e.newValue) return;
			try {
				const record = JSON.parse(e.newValue);
				if (!record?.state || typeof record.css !== "string") return;
				if (record.ev === ENGINE_VERSION) window.__gzTheme?.apply(record);
				useThemeStore.getState().refresh();
				sendChatLook(useThemeStore.getState().state);
			} catch {}
		};
		window.addEventListener("storage", onStorage);
		return () => {
			variant.disconnect();
			window.removeEventListener("storage", onStorage);
		};
	}, []);
	return null;
}

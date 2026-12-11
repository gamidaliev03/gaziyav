"use client";

// The look's settings (the look itself — Minimal or Liquid glass —, accent, tint, the glass sliders), applied at once and remembered (localStorage «gz-theme», read
// again before the next start's first paint by ./boot.ts). Nothing to save: every change is on screen the moment it is
// made — in the editor and in the Claude chat column beside it (./chat-look.ts).
import { create } from "zustand";
import { STORAGE_KEY } from "./boot";
import { sendChatLook } from "./chat-look";
import { DEFAULT_STATE, ENGINE_VERSION, makeRecord, normalizeState, stateOfRecord, type ThemeRecord, type ThemeState } from "./engine";

/** The stored record, whatever engine made it (its state is made safe by the caller). */
function readStored(): ThemeRecord | null {
	if (typeof window === "undefined") return null;
	try {
		const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
		return s && typeof s === "object" && s.state ? (s as ThemeRecord) : null;
	} catch {
		return null;
	}
}

/** Puts a record on screen and stores it (the boot script's own `apply` when it ran; the same steps otherwise). */
export function applyRecord(record: ThemeRecord) {
	if (typeof window === "undefined") return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
	} catch {}
	if (window.__gzTheme) window.__gzTheme.apply(record);
	else {
		const d = document.documentElement;
		let s = document.getElementById("gz-theme");
		if (!s) {
			s = document.createElement("style");
			s.id = "gz-theme";
			document.head.appendChild(s);
		}
		s.textContent = record.css;
		d.setAttribute("data-gz-theme", record.state.family);
		d.setAttribute("data-gz-material", record.material);
		d.setAttribute("data-gz-motion", record.state.motion === "reduced" ? "reduced" : "system");
	}
	sendChatLook(record.state);
}

interface ThemeStore {
	state: ThemeState;
	set: (patch: Partial<ThemeState>) => void;
	/** Everything back to the default: Minimal, its own accent, no tint, the middle of each slider. */
	reset: () => void;
	/** The record was changed elsewhere (another window, the engine's new version): take it. */
	refresh: () => void;
}

export const useThemeStore = create<ThemeStore>()((set, get) => ({
	state: stateOfRecord(readStored()),
	set: (patch) => {
		const state = normalizeState({ ...get().state, ...patch });
		applyRecord(makeRecord(state));
		set({ state });
	},
	reset: () => {
		applyRecord(makeRecord(DEFAULT_STATE));
		set({ state: { ...DEFAULT_STATE } });
	},
	refresh: () => {
		const record = readStored();
		const state = stateOfRecord(record);
		// a record from another version of the engine (a look that is gone among them, or 1.0.74's forced glass) is made
		// again with this one, as Minimal: the accent, the tint and the sliders it held are kept (once — the new record is
		// of this version, so a look picked afterwards stays)
		// (a record of this version without its CSS — a test's or a hand-written one — is made whole too: the boot script
		// could not paint it)
		if (!record || record.ev !== ENGINE_VERSION || record.state.family !== state.family || typeof record.css !== "string" || !record.css) applyRecord(makeRecord(state));
		set({ state });
	},
}));

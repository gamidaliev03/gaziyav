"use client";

import { create } from "zustand";

export interface ToolTrace {
	tool: string;
	summary: string;
	ok: boolean;
	output: string;
}

export interface ChatMessage {
	id: string;
	role: "user" | "assistant";
	content: string;
	traces?: ToolTrace[];
	mutated?: boolean;
	error?: boolean;
	at: number;
}

export interface FloatingPoint {
	x: number;
	y: number;
}

interface BrowserChatState {
	open: boolean;
	wide: boolean;
	busy: boolean;
	status: string;
	calloutDismissed: boolean;
	messages: ChatMessage[];
	fabPos: FloatingPoint | null;
	panelPos: FloatingPoint | null;
	setOpen: (open: boolean) => void;
	toggle: (open?: boolean) => void;
	toggleWide: () => void;
	dismissCallout: () => void;
	setFabPos: (pos: FloatingPoint | null) => void;
	setPanelPos: (pos: FloatingPoint | null) => void;
	setBusy: (busy: boolean, status?: string) => void;
	addMessage: (msg: Omit<ChatMessage, "id" | "at">) => string;
	patchMessage: (id: string, patch: Partial<ChatMessage>) => void;
	clear: () => void;
}

const CALLOUT_KEY = "gz-web-chat-callout-seen";
const FAB_POS_KEY = "gz-web-chat-fab-pos";
const PANEL_POS_KEY = "gz-web-chat-panel-pos";

const readCalloutDismissed = () => {
	try {
		return typeof localStorage !== "undefined" && localStorage.getItem(CALLOUT_KEY) === "1";
	} catch {
		return false;
	}
};

const readSavedPos = (key: string): FloatingPoint | null => {
	try {
		if (typeof localStorage === "undefined") return null;
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<FloatingPoint>;
		if (typeof parsed.x === "number" && Number.isFinite(parsed.x) && typeof parsed.y === "number" && Number.isFinite(parsed.y)) {
			return { x: parsed.x, y: parsed.y };
		}
		return null;
	} catch {
		return null;
	}
};

const writeSavedPos = (key: string, pos: FloatingPoint | null) => {
	try {
		if (typeof localStorage === "undefined") return;
		if (pos) localStorage.setItem(key, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
		else localStorage.removeItem(key);
	} catch {}
};

export const useBrowserChat = create<BrowserChatState>()((set, get) => ({
	open: false,
	wide: false,
	busy: false,
	status: "",
	calloutDismissed: readCalloutDismissed(),
	messages: [],
	fabPos: readSavedPos(FAB_POS_KEY),
	panelPos: readSavedPos(PANEL_POS_KEY),
	setOpen: (open) => {
		if (open) {
			try {
				localStorage.setItem(CALLOUT_KEY, "1");
			} catch {}
		}
		set((s) => ({ open, calloutDismissed: open ? true : s.calloutDismissed }));
	},
	toggle: (open) => {
		const next = open === undefined ? !get().open : open;
		get().setOpen(next);
	},
	toggleWide: () => set((s) => ({ wide: !s.wide })),
	dismissCallout: () => {
		try {
			localStorage.setItem(CALLOUT_KEY, "1");
		} catch {}
		set({ calloutDismissed: true });
	},
	setFabPos: (pos) => {
		writeSavedPos(FAB_POS_KEY, pos);
		set({ fabPos: pos });
	},
	setPanelPos: (pos) => {
		writeSavedPos(PANEL_POS_KEY, pos);
		set({ panelPos: pos });
	},
	setBusy: (busy, status = "") => set({ busy, status }),
	addMessage: (msg) => {
		const id = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		set((s) => ({ messages: [...s.messages, { ...msg, id, at: Date.now() }] }));
		return id;
	},
	patchMessage: (id, patch) =>
		set((s) => ({
			messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
		})),
	clear: () => set({ messages: [], status: "" }),
}));

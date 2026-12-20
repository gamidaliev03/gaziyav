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

interface BrowserChatState {
	open: boolean;
	wide: boolean;
	busy: boolean;
	status: string;
	calloutDismissed: boolean;
	messages: ChatMessage[];
	setOpen: (open: boolean) => void;
	toggle: (open?: boolean) => void;
	toggleWide: () => void;
	dismissCallout: () => void;
	setBusy: (busy: boolean, status?: string) => void;
	addMessage: (msg: Omit<ChatMessage, "id" | "at">) => string;
	patchMessage: (id: string, patch: Partial<ChatMessage>) => void;
	clear: () => void;
}

const CALLOUT_KEY = "gz-web-chat-callout-seen";
const readCalloutDismissed = () => {
	try {
		return typeof localStorage !== "undefined" && localStorage.getItem(CALLOUT_KEY) === "1";
	} catch {
		return false;
	}
};

export const useBrowserChat = create<BrowserChatState>()((set, get) => ({
	open: false,
	wide: false,
	busy: false,
	status: "",
	calloutDismissed: readCalloutDismissed(),
	messages: [],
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

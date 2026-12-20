"use client";

// The Claude chat column as a column of the frame (the owner, 28.11: «чат с Клодом должен вызываться какой-то кнопкой
// маленькой сверху справа, а не в View, и не перекрывать всё подряд, а быть частью каркаса»).
// - `ChatColumnBridge`: follows the shell's column (studio:chat-column → components/ui/chat-inset.ts), tells the shell
//   where the header row ends (the column starts under it); leaving the editor gives the room back.
// - `ChatButton`: the header's last button at the top right — the one header button (WsIconButton: 28 px, 16 px glyph),
//   pressed while the column is open, ⌃⌘K (View → Claude Chat stays the second way).
import { AiChat02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useSyncExternalStore } from "react";
import { setChatInset, useChatInset } from "@/components/ui/chat-inset";
import { WsIconButton } from "@/components/ui/workspace-window";
import { DEMO } from "@/demo/flag";
import { useT } from "@/i18n";
import { useBrowserChat } from "@/web/chat/store";

type Column = { open: boolean; width: number; full?: boolean };
let full = false;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useFullChat = () => useSyncExternalStore(subscribe, () => full, () => false);
function applyColumn(v: Column | null) {
	const nextFull = Boolean(v?.open && v.full);
	if (nextFull !== full) {
		full = nextFull;
		const editor = document.querySelector<HTMLElement>("[data-editor-root]");
		if (editor) editor.inert = full;
		for (const cb of listeners) cb();
	}
	setChatInset(v?.open && !full ? v.width : 0);
}
type ChatApi = {
	toggle: (open?: boolean) => Promise<boolean>;
	state: () => Promise<Column | null>;
	onColumn?: (cb: (v: Column) => void) => () => void;
	frame?: (top: number) => void;
};
const chatApi = (): ChatApi | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { studioApp?: { chat?: ChatApi } }).studioApp?.chat);

export const closeChat = () => {
	void chatApi()?.toggle(false).then(() => {
		requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-chat-toggle="closed"]')?.focus());
	});
};

export function ChatColumnBridge() {
	useEffect(() => {
		const api = chatApi();
		if (!api) return;
		let live = true;
		let received = false;
		const off = api.onColumn?.((v) => { received = true; applyColumn(v); });
		void api.state().then((v) => { if (live && !received) applyColumn(v); }).catch(() => {});
		// the header row's bottom, as drawn (and again whenever it changes)
		const header = document.querySelector<HTMLElement>(".pc-header.studio-titlebar");
		const tell = () => header && api.frame?.(header.getBoundingClientRect().bottom);
		tell();
		const watch = header ? new ResizeObserver(tell) : null;
		if (header) watch?.observe(header);
		return () => {
			off?.();
			live = false;
			watch?.disconnect();
			applyColumn(null);
		};
	}, []);
	return null;
}

export function ChatButton() {
	const t = useT();
	const inset = useChatInset();
	const full = useFullChat();
	const browserOpen = useBrowserChat((s) => s.open);
	const native = chatApi();
	if (!native) {
		if (!DEMO) return null;
		return (
			<WsIconButton
				icon={AiChat02Icon}
				label={t("AI Editor")}
				shortcut="⌃⌘K"
				active={browserOpen}
				aria-pressed={browserOpen}
				data-chat-toggle={browserOpen ? "open" : "closed"}
				onClick={() => useBrowserChat.getState().toggle()}
			/>
		);
	}
	const open = full || inset > 0;
	return (
		<WsIconButton
			icon={AiChat02Icon}
			label={t(full ? "Back" : "Editing assistant")}
			shortcut="⌃⌘K"
			active={open}
			aria-pressed={open}
			data-chat-toggle={open ? "open" : "closed"}
			onClick={() => void native.toggle(!open)}
		/>
	);
}

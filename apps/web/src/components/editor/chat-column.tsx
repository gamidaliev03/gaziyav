"use client";

// The Claude chat column as a column of the frame (the owner, 28.11: «чат с Клодом должен вызываться какой-то кнопкой
// маленькой сверху справа, а не в View, и не перекрывать всё подряд, а быть частью каркаса»).
// - `ChatColumnBridge`: follows the shell's column (studio:chat-column → components/ui/chat-inset.ts), tells the shell
//   where the header row ends (the column starts under it); leaving the editor gives the room back.
// - `ChatButton`: the header's last button at the top right — the one header button (WsIconButton: 28 px, 16 px glyph),
//   pressed while the column is open, ⌃⌘K (View → Claude Chat stays the second way).
import { AiChat02Icon } from "@hugeicons/core-free-icons";
import { useEffect } from "react";
import { chatInset, setChatInset, useChatInset } from "@/components/ui/chat-inset";
import { WsIconButton } from "@/components/ui/workspace-window";
import { useT } from "@/i18n";

type Column = { open: boolean; width: number };
/** The editor's own minimum width (the app window's minimum); the shell holds the same number (agent-host.js). */
const EDITOR_MIN_PX = 720;
type ChatApi = {
	toggle: (open?: boolean) => Promise<boolean>;
	state: () => Promise<Column | null>;
	onColumn?: (cb: (v: Column) => void) => () => void;
	frame?: (top: number) => void;
};
const chatApi = (): ChatApi | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { studioApp?: { chat?: ChatApi } }).studioApp?.chat);

export function ChatColumnBridge() {
	useEffect(() => {
		const api = chatApi();
		if (!api) return;
		// the editor is never squeezed under its minimum beside the column: too narrow, the column closes by itself
		const fits = (width: number) => window.innerWidth - width >= EDITOR_MIN_PX;
		const apply = (v: Column | null) => {
			if (v?.open && !fits(v.width)) {
				setChatInset(0);
				void api.toggle(false);
				return;
			}
			setChatInset(v?.open ? v.width : 0);
		};
		const onResize = () => {
			const w = chatInset();
			if (w > 0 && !fits(w)) apply({ open: true, width: w });
		};
		window.addEventListener("resize", onResize);
		void api.state().then(apply).catch(() => {});
		const off = api.onColumn?.(apply);
		// the header row's bottom, as drawn (and again whenever it changes)
		const header = document.querySelector<HTMLElement>(".pc-header.studio-titlebar");
		const tell = () => header && api.frame?.(header.getBoundingClientRect().bottom);
		tell();
		const watch = header ? new ResizeObserver(tell) : null;
		if (header) watch?.observe(header);
		return () => {
			off?.();
			window.removeEventListener("resize", onResize);
			watch?.disconnect();
			setChatInset(0);
		};
	}, []);
	return null;
}

export function ChatButton() {
	const t = useT();
	const open = useChatInset() > 0;
	if (!chatApi()) return null;
	return (
		<WsIconButton
			icon={AiChat02Icon}
			label={t("Editing assistant")}
			shortcut="⌃⌘K"
			active={open}
			aria-pressed={open}
			data-chat-toggle={open ? "open" : "closed"}
			onClick={() => void chatApi()?.toggle(!open)}
		/>
	);
}

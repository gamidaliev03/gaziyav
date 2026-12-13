"use client";

// The Claude chat column as a column of the frame (the owner, 28.11: «чат с Клодом должен вызываться какой-то кнопкой
// маленькой сверху справа, а не в View, и не перекрывать всё подряд, а быть частью каркаса»).
// - `ChatColumnBridge`: follows the shell's column (studio:chat-column → components/ui/chat-inset.ts), tells the shell
//   where the header row ends (the column starts under it); leaving the editor gives the room back.
// - `ChatButton`: the header's last button at the top right — the one header button (WsIconButton: 28 px, 16 px glyph),
//   pressed while the column is open, ⌃⌘K (View → Claude Chat stays the second way).
import { AiChat02Icon, AiMagicIcon } from "@hugeicons/core-free-icons";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { setChatInset, useChatInset } from "@/components/ui/chat-inset";
import { WsIconButton } from "@/components/ui/workspace-window";
import { useLang, useT } from "@/i18n";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Progress } from "@/components/ui/progress";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { getCutDirectorLabel, onOpenCutDirector, selectedCutSources } from "@/agent/director/open";

const Director = lazy(() => import("@/agent/director/cut-director").then(({ CutDirector }) => ({ default: CutDirector })));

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
	const lang = useLang((s) => s.lang);
	const inset = useChatInset();
	const full = useFullChat();
	const open = full || inset > 0;
	const label = getCutDirectorLabel(lang);
	// Two identical requests can target different timeline clips. Remount to
	// release the previous recognition job and any outstanding chat reply.
	const request = useRef(0);
	const [director, show] = useState<{ key: number; ids?: readonly string[]; brief?: string } | null>(null);
	useEffect(() => onOpenCutDirector((ids, brief) => show({ key: ++request.current, ids: ids ?? selectedCutSources(), brief })), []);
	return (
		<>
			<button
				type="button"
				data-cut-toggle=""
				aria-label={label}
				aria-haspopup="dialog"
				title={label}
				onClick={() => show({ key: ++request.current, ids: selectedCutSources() })}
				className="bg-primary/10 text-primary hover:bg-primary/20 focus-visible:ring-ring flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 min-[1200px]:px-2.5"
			>
				<HugeiconsIcon icon={AiMagicIcon} className="size-4" />
				<span className="hidden min-[1200px]:inline" data-no-translate="">{label}</span>
			</button>
			{chatApi() && (
				<WsIconButton
					icon={AiChat02Icon}
					label={t(full ? "Back" : "Editing assistant")}
					shortcut="⌃⌘K"
					active={open}
					aria-pressed={open}
					data-chat-toggle={open ? "open" : "closed"}
					onClick={() => void chatApi()?.toggle(!open)}
				/>
			)}
			<Dialog open={!!director} onOpenChange={(next) => { if (!next) show(null); }}>
				<DialogContent layout="custom" className="max-w-[480px] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl py-1" aria-describedby={undefined}>
					<DialogTitle className="sr-only">{label}</DialogTitle>
					<PanelErrorBoundary name={label}>
						<Suspense fallback={<div className="p-8"><Progress aria-label={label} /></div>}>
							{director && <Director key={director.key} sourceIds={director.ids} initialBrief={director.brief} onDone={() => show(null)} />}
						</Suspense>
					</PanelErrorBoundary>
				</DialogContent>
			</Dialog>
		</>
	);
}

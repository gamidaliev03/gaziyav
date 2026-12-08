"use client";

// A floating tool window inside the editor page: dragged by its title bar, resized by any edge or corner, maximised by
// a double-click on the title or its button, closed by × or Esc (while focus is in it). Its rectangle is kept per id
// (tool-window-store.ts) and held inside the viewport. Non-modal: the player and the timeline stay live under it, and
// the editor keeps its keys — the window takes only Esc and what its focused control uses.
// Rendered into the body (portal), above the editor panels and the full-screen player, below menus, tooltips and
// dialogs (z 300+).
import { Cancel01Icon, Maximize01Icon, Minimize01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { editorRoomWidth } from "./chat-inset";
import { useDisplayHost, useHostRoom } from "@/displays/host";
import { fitToolRect, TITLE_BAR, type ToolRect, useToolWindows } from "./tool-window-store";
import { WS_GAP, WS_HEADER_H, WS_ICON_BOX, WS_INSET, WsIconButton } from "./workspace-window";

// The header follows the one header rule (workspace-window.tsx, docs/maps-1127/design-owners.md): 44 px, WsIconButton
// (28 px box, 16 px glyph) 8 px apart, the close last with equal top and right inset; tools that do not fit fold into «⋯».
const TITLE_H = WS_HEADER_H;
const EDGE = 6;
type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
// the resize edges lie outside the frame (as the workspace window's): never over the window's content
const EDGE_CLASS: Record<Edge, string> = {
	n: "inset-x-2 -top-1.5 cursor-ns-resize",
	s: "inset-x-2 -bottom-1.5 cursor-ns-resize",
	e: "inset-y-2 -right-1.5 cursor-ew-resize",
	w: "inset-y-2 -left-1.5 cursor-ew-resize",
	ne: "-top-1.5 -right-1.5 cursor-nesw-resize",
	sw: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
	nw: "-top-1.5 -left-1.5 cursor-nwse-resize",
	se: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
};
const edgeSize = (edge: Edge) => (edge.length === 2 ? { width: EDGE * 2, height: EDGE * 2 } : edge === "n" || edge === "s" ? { height: EDGE } : { width: EDGE });

function useViewport() {
	// the editor's room: the window less the chat column (chat-inset.ts; its opening fires «resize»)
	const [size, setSize] = useState(() => ({ w: editorRoomWidth(), h: window.innerHeight }));
	useEffect(() => {
		const on = () => setSize({ w: editorRoomWidth(), h: window.innerHeight });
		window.addEventListener("resize", on);
		return () => window.removeEventListener("resize", on);
	}, []);
	return size;
}

export interface ToolWindowProps {
	/** The key its rectangle is kept under. */
	id: string;
	/** The window's name (title bar and accessible name). */
	title: string;
	/** Beside the name in the title bar (the target, a chip). */
	subtitle?: ReactNode;
	/** The title bar's right side, before maximise and close. */
	toolbar?: ReactNode;
	/** Where it opens the first time, from the viewport's size. */
	defaultRect: (view: { w: number; h: number }) => ToolRect;
	minSize: { w: number; h: number };
	onClose: () => void;
	children: ReactNode;
	className?: string;
	stack?: { layer: number; active: boolean; activate: () => void };
}

export function ToolWindow({ id, title, subtitle, toolbar, defaultRect, minSize, onClose, children, className, stack }: ToolWindowProps) {
	const t = useT();
	// «ИИ» on a second display (src/displays): an AI tool's window opens in that screen's window, the screen its room
	const host = useDisplayHost(id.startsWith("ai:") ? "ai" : null);
	const hostRoom = useHostRoom(host);
	const pageView = useViewport();
	const view = host && hostRoom ? { w: hostRoom.w, h: hostRoom.h } : pageView;
	const firstRect = (v: { w: number; h: number }): ToolRect => (host ? { x: Math.round(v.w * 0.08), y: TITLE_BAR + 12, w: Math.round(v.w * 0.84), h: Math.max(minSize.h, v.h - TITLE_BAR - 36) } : defaultRect(v));
	const stored = useToolWindows((s) => s.rects[id]);
	const max = useToolWindows((s) => s.maximised[id] ?? false);
	const [moving, setMoving] = useState<ToolRect | null>(null);
	const root = useRef<HTMLDivElement>(null);
	// maximised: the whole page under the app's title bar (the Mac's window buttons live there: a title under them is unreadable)
	const rect = max ? { x: 8, y: TITLE_BAR + 4, w: view.w - 16, h: view.h - TITLE_BAR - 12 } : fitToolRect(moving ?? stored ?? firstRect(view), view, minSize);
	const setMax = (on: boolean) => useToolWindows.getState().setMaximised(id, on);
	// the toolbar folds into «⋯» when the title would be cut by it, and comes back once its measured width fits again
	const titleRef = useRef<HTMLSpanElement>(null);
	const barRef = useRef<HTMLDivElement>(null);
	const spacerRef = useRef<HTMLSpanElement>(null);
	const [folded, setFolded] = useState(false);
	const need = useRef(0);
	useLayoutEffect(() => {
		if (!toolbar) return;
		const check = () => {
			const title = titleRef.current, bar = barRef.current, spacer = spacerRef.current;
			if (!title || !spacer) return;
			if (!folded && bar && title.scrollWidth > title.clientWidth + 1) {
				need.current = bar.getBoundingClientRect().width;
				setFolded(true);
			} else if (folded && spacer.getBoundingClientRect().width >= need.current - WS_ICON_BOX) setFolded(false);
		};
		check();
		const watch = new ResizeObserver(check);
		if (root.current) watch.observe(root.current);
		return () => watch.disconnect();
	}, [toolbar, folded]);

	// Opens or returns to the foreground with its controls in reach of the keys.
	const active = stack?.active ?? true;
	useEffect(() => {
		if (active && !root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true });
	}, [active]);

	/** A drag of the title (move) or an edge (resize), kept on release. */
	const startDrag = (event: React.PointerEvent, edge: Edge | "move") => {
		if (event.button !== 0 || max) return;
		if (edge === "move" && (event.target as HTMLElement).closest("button, input, [role=menu]")) return;
		event.preventDefault();
		event.stopPropagation();
		const from = { x: event.clientX, y: event.clientY, rect };
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		let last = rect;
		const move = (e: PointerEvent) => {
			const dx = e.clientX - from.x;
			const dy = e.clientY - from.y;
			const r = { ...from.rect };
			if (edge === "move") {
				r.x += dx;
				r.y += dy;
			} else {
				if (edge.includes("e")) r.w = Math.max(minSize.w, from.rect.w + dx);
				if (edge.includes("s")) r.h = Math.max(minSize.h, from.rect.h + dy);
				if (edge.includes("w")) {
					r.w = Math.max(minSize.w, from.rect.w - dx);
					r.x = from.rect.x + from.rect.w - r.w;
				}
				if (edge.includes("n")) {
					r.h = Math.max(minSize.h, from.rect.h - dy);
					r.y = from.rect.y + from.rect.h - r.h;
				}
			}
			last = fitToolRect(r, view, minSize);
			setMoving(last);
		};
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
			handle.removeEventListener("lostpointercapture", up);
			setMoving(null);
			useToolWindows.getState().setRect(id, last);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
		handle.addEventListener("lostpointercapture", up);
	};

	if (typeof document === "undefined") return null;
	return createPortal(
		<div
			ref={root}
			role="dialog"
			aria-label={title}
			tabIndex={-1}
			data-tool-window={id}
			data-tool-window-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
			className={cn(
				"bg-popover text-popover-foreground fixed z-[120] flex flex-col rounded-lg border shadow-[0_8px_32px_rgba(0,0,0,0.28)] outline-hidden select-none",
				className,
			)}
			style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: stack?.layer }}
			onPointerDownCapture={stack?.activate}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || moving) return;
				const target = event.target as HTMLElement;
				// (a menu opened from the window is portalled outside it: its Esc is the menu's own; a field keeps its own)
				if (!root.current?.contains(target) || target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
				event.preventDefault();
				event.stopPropagation();
				onClose();
			}}
		>
			{/* the frame's clip (the edges lie outside it) */}
			<div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
			{/* biome-ignore lint/a11y/noStaticElementInteractions: the title bar moves the window by the pointer; the keyboard has its own ways */}
			<div
				className="flex shrink-0 cursor-default items-center border-b pl-4"
				style={{ height: TITLE_H, gap: WS_GAP, paddingRight: WS_INSET }}
				data-tool-window-title=""
				onPointerDown={(event) => startDrag(event, "move")}
				onDoubleClick={(event) => {
					if (!(event.target as HTMLElement).closest("button")) setMax(!max);
				}}
			>
				<span ref={titleRef} className="min-w-0 shrink truncate text-[13px] font-semibold" title={title}>{title}</span>
				{subtitle}
				<span ref={spacerRef} className="min-w-0 flex-1" />
				{toolbar && !folded && (
					<div ref={barRef} className="flex shrink-0 items-center" style={{ gap: WS_GAP }} data-tool-window-toolbar="">
						{toolbar}
					</div>
				)}
				{toolbar && folded && (
					<Popover>
						<PopoverTrigger asChild>
							<WsIconButton icon={MoreHorizontalIcon} label={t("More")} data-tool-window-more="" />
						</PopoverTrigger>
						<PopoverContent align="end" className="flex w-auto flex-col items-stretch gap-1 p-1">
							{toolbar}
						</PopoverContent>
					</Popover>
				)}
				<WsIconButton icon={max ? Minimize01Icon : Maximize01Icon} label={max ? t("Restore") : t("Maximise")} data-tool-window-max="" onClick={() => setMax(!max)} />
				<WsIconButton icon={Cancel01Icon} label={t("Close")} data-tool-window-close="" onClick={onClose} />
			</div>
			<div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
			</div>
			{!max &&
				EDGES.map((edge) => (
					<div
						key={edge}
						aria-hidden
						data-tool-window-resize={edge}
						className={cn("absolute z-10 touch-none", EDGE_CLASS[edge])}
						style={edgeSize(edge)}
						onPointerDown={(event) => startDrag(event, edge)}
					/>
				))}
		</div>,
		host?.root ?? document.body,
	);
}

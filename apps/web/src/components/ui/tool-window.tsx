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
import { captureFocusTarget, isRestorableFocusTarget } from "./dialog";
import { registerWindowReturnFocus } from "./window-focus-return";
import { useDisplayHost, useHostRoom } from "@/displays/host";
import { computeDragRect, fitToolRect, TITLE_BAR, type ToolRect, type ToolResizeEdge, useToolWindows } from "./tool-window-store";
import { WS_GAP, WS_HEADER_H, WS_ICON_BOX, WS_INSET, WsIconButton } from "./workspace-window";

// The header follows the one header rule (workspace-window.tsx, docs/maps-1127/design-owners.md): 44 px, WsIconButton
// (28 px box, 16 px glyph) 8 px apart, the close last with equal top and right inset; tools that do not fit fold into «⋯».
const TITLE_H = WS_HEADER_H;
const EDGE = 6;
type Edge = ToolResizeEdge;
const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

export interface DragHandleTarget {
	addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
	removeEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => void;
	setPointerCapture?: (pointerId: number) => void;
	releasePointerCapture?: (pointerId: number) => void;
	hasPointerCapture?: (pointerId: number) => boolean;
}

export interface DragWindowTarget {
	addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
	removeEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => void;
}

export interface ToolWindowDragTransaction {
	readonly pointerId: number;
	readonly startRect: ToolRect;
	isActive: () => boolean;
	cancel: () => void;
}

/**
 * Tracks a single pointer move/resize gesture with its initiating pointer ID and original rectangle.
 * Commits only on matching `pointerup`; cancels and restores `startRect` on `pointercancel`, unexpected
 * `lostpointercapture`, `Escape`, window `blur`, or explicit cancellation (e.g. unmount / host removal).
 */
export function beginToolWindowDrag({
	handle,
	win,
	pointerId,
	edge,
	startX,
	startY,
	startRect,
	view,
	minSize,
	onPreview,
	onCommit,
	onCancel,
}: {
	handle: DragHandleTarget;
	win: DragWindowTarget;
	pointerId: number;
	edge: Edge | "move";
	startX: number;
	startY: number;
	startRect: ToolRect;
	view: { w: number; h: number };
	minSize: { w: number; h: number };
	onPreview: (rect: ToolRect) => void;
	onCommit: (rect: ToolRect) => void;
	onCancel: (startRect: ToolRect) => void;
}): ToolWindowDragTransaction {
	const initial = fitToolRect(startRect, view, minSize);
	let current = initial;
	let finished = false;

	const cleanup = () => {
		handle.removeEventListener("pointermove", onMove);
		handle.removeEventListener("pointerup", onUp);
		handle.removeEventListener("pointercancel", onCancelEvent);
		handle.removeEventListener("lostpointercapture", onLostCapture);
		win.removeEventListener("keydown", onKeyDown, true);
		win.removeEventListener("blur", onBlur);
		try {
			if (handle.hasPointerCapture?.(pointerId)) {
				handle.releasePointerCapture?.(pointerId);
			}
		} catch {}
	};

	const cancel = () => {
		if (finished) return;
		finished = true;
		cleanup();
		onCancel(initial);
	};

	const computeAt = (e: PointerEvent): ToolRect =>
		Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
			? computeDragRect({
					startRect: initial,
					edge,
					dx: e.clientX - startX,
					dy: e.clientY - startY,
					view,
					minSize,
				})
			: fitToolRect(current, view, minSize);

	const onMove: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (e.pointerId !== pointerId) return;
		current = computeAt(e);
		onPreview(current);
	};

	const onUp: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (e.pointerId !== pointerId) return;
		finished = true;
		const finalRect = computeAt(e);
		cleanup();
		onCommit(finalRect);
	};

	const onCancelEvent: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (e.pointerId !== pointerId) return;
		cancel();
	};

	const onLostCapture: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (typeof e.pointerId === "number" && e.pointerId !== pointerId) return;
		cancel();
	};

	const onKeyDown: EventListener = (raw) => {
		if (finished) return;
		const e = raw as KeyboardEvent;
		if (e.key !== "Escape") return;
		e.preventDefault();
		e.stopPropagation();
		cancel();
	};

	const onBlur: EventListener = () => {
		cancel();
	};

	try {
		handle.setPointerCapture?.(pointerId);
	} catch {}
	handle.addEventListener("pointermove", onMove);
	handle.addEventListener("pointerup", onUp);
	handle.addEventListener("pointercancel", onCancelEvent);
	handle.addEventListener("lostpointercapture", onLostCapture);
	win.addEventListener("keydown", onKeyDown, true);
	win.addEventListener("blur", onBlur);

	return {
		pointerId,
		startRect: initial,
		isActive: () => !finished,
		cancel,
	};
}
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
	// Strictly one-way per-mount enter flag: cleared permanently on animationend, drag/resize start, or fallback timer
	// so dropping/releasing a window can never toggle animation-name back to gz-window-in and flash opacity: 0.
	const [entering, setEntering] = useState(true);
	const dragRef = useRef<ToolWindowDragTransaction | null>(null);
	const root = useRef<HTMLDivElement>(null);
	// maximised: the whole page under the app's title bar (the Mac's window buttons live there: a title under them is unreadable)
	const rect = max
		? { x: 8, y: TITLE_BAR + 4, w: Math.max(1, view.w - 16), h: Math.max(1, view.h - TITLE_BAR - 12) }
		: fitToolRect(moving ?? stored ?? firstRect(view), view, minSize);
	const setMax = (on: boolean) => useToolWindows.getState().setMaximised(id, on);

	useEffect(() => {
		if (!entering) return;
		const timer = setTimeout(() => setEntering(false), 250);
		return () => clearTimeout(timer);
	}, [entering]);

	useEffect(() => {
		return () => {
			dragRef.current?.cancel();
			dragRef.current = null;
		};
	}, [host]);
	// the toolbar folds into «⋯» when the title would be cut by it, and comes back once its measured width fits again
	const titleRef = useRef<HTMLSpanElement>(null);
	const barRef = useRef<HTMLDivElement>(null);
	const spacerRef = useRef<HTMLSpanElement>(null);
	const [folded, setFolded] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);
	const need = useRef(0);
	// Maximise/restore or unfolding closes the overflow popover so nested popovers never stay orphaned.
	useEffect(() => {
		setMoreOpen(false);
	}, [max, folded]);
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

	// Capture the triggering element before mount commit so child autoFocus / effects cannot overwrite it.
	const returnFocusRef = useRef<HTMLElement | null>(null);
	const capturedFocusRef = useRef(false);
	if (!capturedFocusRef.current) {
		capturedFocusRef.current = true;
		returnFocusRef.current = captureFocusTarget();
	}

	useLayoutEffect(() => registerWindowReturnFocus(root.current, returnFocusRef), [host]);

	// Restore focus to the connected triggering control on close unless another modal/window now owns focus.
	useEffect(() => {
		return () => {
			const before = returnFocusRef.current;
			if (!before || !isRestorableFocusTarget(before)) return;
			const activeEl = document.activeElement;
			const stillInsideOrBody = !activeEl || activeEl === document.body || activeEl === document.documentElement || root.current?.contains(activeEl);
			if (!stillInsideOrBody) return;
			const openModal = [...document.querySelectorAll<HTMLElement>(
				'[role="dialog"][data-state="open"]:not([data-gz-surface="popover"]), [role="alertdialog"][data-state="open"]:not([data-gz-surface="popover"])',
			)].some((el) => !el.closest("[data-radix-popper-content-wrapper]"));
			if (openModal) return;
			before.focus({ preventScroll: true });
		};
	}, []);

	// Opens or returns to the foreground with its controls in reach of the keys.
	const active = stack?.active ?? true;
	useEffect(() => {
		if (active && !root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true });
	}, [active]);

	/** A drag of the title (move) or an edge (resize), kept only on matching release. */
	const startDrag = (event: React.PointerEvent, edge: Edge | "move") => {
		if (event.button !== 0 || max || dragRef.current?.isActive()) return;
		if (edge === "move" && (event.target as HTMLElement).closest("button, input, [role=menu]")) return;
		event.preventDefault();
		event.stopPropagation();
		setEntering(false);
		const handle = event.currentTarget as HTMLElement;
		const ownerWin = handle.ownerDocument?.defaultView ?? window;
		dragRef.current = beginToolWindowDrag({
			handle,
			win: ownerWin,
			pointerId: event.pointerId,
			edge,
			startX: event.clientX,
			startY: event.clientY,
			startRect: rect,
			view,
			minSize,
			onPreview: (next) => setMoving(next),
			onCommit: (committed) => {
				dragRef.current = null;
				setMoving(null);
				useToolWindows.getState().setRect(id, committed);
			},
			onCancel: () => {
				dragRef.current = null;
				setMoving(null);
			},
		});
	};

	if (typeof document === "undefined") return null;
	return createPortal(
		<div
			ref={root}
			role="dialog"
			aria-label={title}
			tabIndex={-1}
			data-gz-surface="window"
			data-gz-entering={entering ? "" : undefined}
			data-tool-window={id}
			data-tool-window-active={active ? "true" : "false"}
			data-tool-window-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
			className={cn(
				"bg-popover text-popover-foreground fixed z-[120] flex flex-col rounded-lg border shadow-[0_8px_32px_rgba(0,0,0,0.28)] outline-hidden select-none",
				className,
			)}
			style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: stack?.layer }}
			onAnimationEnd={(event) => {
				if (event.target === event.currentTarget && event.animationName === "gz-window-in") setEntering(false);
			}}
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
					<Popover open={moreOpen} onOpenChange={setMoreOpen}>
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

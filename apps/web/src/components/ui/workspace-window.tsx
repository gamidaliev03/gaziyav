"use client";

// A workspace window (WISHES 126): a full, large window for one kind of work — colour grading, mixing — opened over the
// editor at nearly the whole app window (a margin all round, the app's own title bar left free). It is dragged by its
// header, resized by any edge or corner, maximised by a double-click on the header or its button, closed by × or Esc,
// and remembers its rectangle (workspace-window-store.ts). The editor under it is veiled and left exactly as it was;
// the editor's keys (Space, ←/→, ⌘Z) keep working, the workspace takes only Esc.
//
// THE HEADER RULE (one row that can never collide):
// - the title at the left, whole, never cut;
//   from the end into a «⋯» menu, so nothing is ever cut, squeezed or drawn under another control;
// - at the right the control group: «⋯» (when something folded), maximise, close — ONE icon-button system: the same
//   28 px box, the same 16 px glyph from the one icon set, centred on the title's line, 8 px apart; the close button is
//   last, with the same 8 px from the header's top and from the window's right edge, its corner concentric with the
//   window's (the window's radius less that inset).
// Every header tooltip stays inside the window (WsHint).
import { Cancel01Icon, Maximize01Icon, Minimize01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import {
	type ButtonHTMLAttributes,
	createContext,
	forwardRef,
	type ReactElement,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLang, useT } from "@/i18n";
import { cn } from "@/utils/ui";
import {
	defaultWorkspaceRect,
	fitWorkspaceRect,
	maximisedWorkspaceRect,
	toolsThatFit,
	useWorkspaceWindows,
	type WorkspaceRect,
	type WorkspaceRoom,
} from "./workspace-window-store";
import { editorRoomWidth } from "./chat-inset";
import { isRestorableFocusTarget } from "./dialog";
import { useDisplayHost, useHostRoom } from "@/displays/host";

/** The header's height; an icon button's box; the gap between two header items; the inset of the last button. */
export const WS_HEADER_H = 44;
export const WS_ICON_BOX = 28;
export const WS_GAP = 8;
export const WS_INSET = (WS_HEADER_H - WS_ICON_BOX) / 2;
const EDGE = 6;
export type WorkspaceResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Edge = WorkspaceResizeEdge;
const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

export interface WorkspaceDragHandleTarget {
	addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
	removeEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
	setPointerCapture?: (pointerId: number) => void;
	releasePointerCapture?: (pointerId: number) => void;
	hasPointerCapture?: (pointerId: number) => boolean;
}

export interface WorkspaceDragWindowTarget {
	addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
	removeEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
}

export interface WorkspaceWindowDragTransaction {
	readonly pointerId: number;
	readonly startRect: WorkspaceRect;
	isActive: () => boolean;
	cancel: () => void;
}

/** Pure clamped rect computation shared identically by pointermove preview and matching pointerup commit. */
export function computeWorkspaceDragRect(
	edge: WorkspaceResizeEdge | "move",
	from: { x: number; y: number; rect: WorkspaceRect },
	clientX: number,
	clientY: number,
	room: WorkspaceRoom,
	minSize: { w: number; h: number },
): WorkspaceRect {
	const dx = clientX - from.x;
	const dy = clientY - from.y;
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
	return fitWorkspaceRect(r, room, minSize);
}

/**
 * Tracks a single workspace move/resize pointer transaction keyed by `pointerId`.
 * Recomputes and commits the final rect from matching `pointerup` coordinates; rolls back without committing on
 * `pointercancel`, unexpected `lostpointercapture`, `Escape`, window `blur`, or explicit cancellation (e.g. unmount).
 */
export function beginWorkspaceWindowDrag({
	handle,
	win,
	pointerId,
	edge,
	startX,
	startY,
	startRect,
	room,
	minSize,
	onPreview,
	onCommit,
	onCancel,
}: {
	handle: WorkspaceDragHandleTarget;
	win: WorkspaceDragWindowTarget;
	pointerId: number;
	edge: WorkspaceResizeEdge | "move";
	startX: number;
	startY: number;
	startRect: WorkspaceRect;
	room: WorkspaceRoom;
	minSize: { w: number; h: number };
	onPreview: (rect: WorkspaceRect) => void;
	onCommit: (rect: WorkspaceRect) => void;
	onCancel: (startRect: WorkspaceRect) => void;
}): WorkspaceWindowDragTransaction {
	const initial = fitWorkspaceRect(startRect, room, minSize);
	const from = { x: startX, y: startY, rect: initial };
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

	const computeFromEvent = (e: PointerEvent): WorkspaceRect =>
		Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
			? computeWorkspaceDragRect(edge, from, e.clientX, e.clientY, room, minSize)
			: current;

	const onMove: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (e.pointerId !== pointerId) return;
		current = computeFromEvent(e);
		onPreview(current);
	};

	const onUp: EventListener = (raw) => {
		if (finished) return;
		const e = raw as PointerEvent;
		if (e.pointerId !== pointerId) return;
		finished = true;
		const finalRect = computeFromEvent(e);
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
// The resize edges lie OUTSIDE the window's frame, as a Mac window's do: never over its content (a readout at the
// bottom of the mixer lay under the bottom edge, 1.0.75 build 1).
const EDGE_CLASS: Record<Edge, string> = {
	n: "inset-x-3 -top-1.5 cursor-ns-resize",
	s: "inset-x-3 -bottom-1.5 cursor-ns-resize",
	e: "inset-y-3 -right-1.5 cursor-ew-resize",
	w: "inset-y-3 -left-1.5 cursor-ew-resize",
	ne: "-top-1.5 -right-1.5 cursor-nesw-resize",
	sw: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
	nw: "-top-1.5 -left-1.5 cursor-nwse-resize",
	se: "-right-1.5 -bottom-1.5 cursor-nwse-resize",
};
const edgeSize = (edge: Edge) => (edge.length === 2 ? { width: EDGE * 2, height: EDGE * 2 } : edge === "n" || edge === "s" ? { height: EDGE } : { width: EDGE });

/** The page below the app's title bar, followed as the app window is resized. */
function useRoom(): WorkspaceRoom {
	const read = (): WorkspaceRoom => {
		const bar = document.querySelector<HTMLElement>(".pc-header.studio-titlebar");
		const top = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
		// the editor's room: the window less the chat column (chat-inset.ts)
		return { w: editorRoomWidth(), h: window.innerHeight, top };
	};
	const [room, setRoom] = useState(read);
	useEffect(() => {
		const on = () => setRoom(read());
		window.addEventListener("resize", on);
		on();
		return () => window.removeEventListener("resize", on);
	}, []);
	return room;
}

const WorkspaceBoundary = createContext<HTMLElement | null>(null);
export const useWorkspaceBoundary = () => useContext(WorkspaceBoundary);

/** A tooltip that stays inside the workspace window (the label, then its shortcut), after 400 ms, hover only. */
export function WsHint({ label, shortcut, side = "bottom", children }: { label?: ReactNode; shortcut?: string; side?: "top" | "bottom" | "left" | "right"; children: ReactElement }) {
	const boundary = useWorkspaceBoundary();
	if (!label) return children;
	return (
		<Tooltip delayDuration={400}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent
				side={side}
				collisionBoundary={boundary ?? undefined}
				collisionPadding={8}
				avoidCollisions
				className="flex max-w-72 items-baseline gap-2 px-2 py-1 text-xs leading-snug"
				data-ws-tooltip=""
			>
				<span className="whitespace-pre-line">{label}</span>
				{shortcut && (
					<kbd className="bg-foreground/[0.08] border-foreground/10 text-muted-foreground shrink-0 rounded border px-1 py-px font-sans text-[10.5px] leading-none tabular-nums">
						{shortcut}
					</kbd>
				)}
			</TooltipContent>
		</Tooltip>
	);
}

/** The corner of a header button: concentric with the window's corner, never under 6 px. */
const BUTTON_RADIUS = `max(6px, calc(var(--gz-r-dialog, 12px) - ${WS_INSET}px))`;

/**
 * The one icon button of every workspace header (and any header that follows its rule): a 28 px box, a 16 px glyph,
 * quiet until hovered. `label` is its accessible name and its tooltip.
 */
export const WsIconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconSvgElement; label: string; shortcut?: string; active?: boolean }>(
	function WsIconButton({ icon, label, shortcut, active, className, style, ...rest }, ref) {
		return (
			<WsHint label={label} shortcut={shortcut}>
				<button
					ref={ref}
					type="button"
					aria-label={label}
					data-ws-icon=""
					className={cn(
						"text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring grid shrink-0 cursor-pointer place-items-center transition-[background-color,color] duration-100 ease-out outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40",
						active && "bg-accent text-foreground",
						className,
					)}
					style={{ width: WS_ICON_BOX, height: WS_ICON_BOX, borderRadius: BUTTON_RADIUS, ...style }}
					{...rest}
				>
					<HugeiconsIcon icon={icon} className="size-4" />
				</button>
			</WsHint>
		);
	},
);

/** A header tool with words: the icon button's height, its corner, 10 px each side; the words never wrap or cut. */
export const WsTextButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; hint?: string; shortcut?: string }>(
	function WsTextButton({ active, hint, shortcut, className, style, children, ...rest }, ref) {
		const button = (
			<button
				ref={ref}
				type="button"
				data-ws-text=""
				className={cn(
					"text-foreground/85 hover:bg-accent hover:text-foreground focus-visible:ring-ring shrink-0 cursor-pointer px-2.5 text-[12px] leading-none font-medium whitespace-nowrap transition-[background-color,color] duration-100 ease-out outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40",
					active && "bg-accent text-foreground",
					className,
				)}
				style={{ height: WS_ICON_BOX, borderRadius: BUTTON_RADIUS, ...style }}
				{...rest}
			>
				{children}
			</button>
		);
		return hint || shortcut ? (
			<WsHint label={hint} shortcut={shortcut}>
				{button}
			</WsHint>
		) : (
			button
		);
	},
);

/** One tool of a workspace header: how it is drawn in the header, and the same command as rows of the «⋯» menu. */
export interface WorkspaceTool {
	id: string;
	/** The header item (a WsTextButton, a WsIconButton, or a menu trigger made of one). */
	node: ReactNode;
	/** Its rows in the «⋯» menu when it does not fit (DropdownMenuItem…, a separator first if it starts a group). */
	menu: ReactNode;
}

export interface WorkspaceWindowProps {
	/** The key its rectangle is kept under; also `data-workspace`. */
	id: string;
	title: string;
	tools?: WorkspaceTool[];
	/** Under this size the layout cannot hold: the window is never made smaller (the app window permitting). */
	minSize: { w: number; h: number };
	onClose: () => void;
	/** Esc first goes here (a picker to end, a mode to leave): true = taken, the window stays. */
	onEscape?: () => boolean;
	children: ReactNode;
	className?: string;
}

export function WorkspaceWindow({ id, title, tools = [], minSize, onClose, onEscape, children, className }: WorkspaceWindowProps) {
	const t = useT();
	// on a second display («Звук»: the mixer, src/displays): its window is the room, filled whole, no veil
	const host = useDisplayHost(id === "mixer" ? "mixer" : null);
	const hostRoom = useHostRoom(host);
	const pageRoom = useRoom();
	const room = (host && hostRoom) || pageRoom;
	const stored = useWorkspaceWindows((s) => s.rects[id]);
	const max = useWorkspaceWindows((s) => s.maximised[id] ?? false);
	const [moving, setMoving] = useState<WorkspaceRect | null>(null);
	// Strictly one-way per-mount enter flag: cleared permanently on animationend, drag/resize start, or fallback timer
	// so dropping/releasing the window never replays gz-window-in from opacity: 0.
	const [entering, setEntering] = useState(true);
	const dragRef = useRef<WorkspaceWindowDragTransaction | null>(null);
	const [root, setRoot] = useState<HTMLDivElement | null>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const rect = max || host ? maximisedWorkspaceRect(room) : fitWorkspaceRect(moving ?? stored ?? defaultWorkspaceRect(room), room, minSize);
	const setMax = (on: boolean) => useWorkspaceWindows.getState().setMaximised(id, on);
	const closeRef = useRef(onClose);
	closeRef.current = onClose;
	const escapeRef = useRef(onEscape);
	escapeRef.current = onEscape;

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

	// Capture the triggering element before mount commit so child autoFocus / effects cannot overwrite it.
	const returnFocusRef = useRef<HTMLElement | null>(null);
	const capturedFocusRef = useRef(false);
	if (!capturedFocusRef.current) {
		capturedFocusRef.current = true;
		if (typeof document !== "undefined") {
			const activeEl = document.activeElement;
			if (activeEl instanceof HTMLElement && activeEl !== document.body && activeEl !== document.documentElement) {
				returnFocusRef.current = activeEl;
			}
		}
	}

	// opens with the keys inside it; on close the focus goes back where it was in the editor
	useEffect(() => {
		// (on a second display it waits for the person: focusing it would take the keyboard from the editor)
		if (!host && !rootRef.current?.contains(document.activeElement)) rootRef.current?.focus({ preventScroll: true });
		return () => {
			const before = returnFocusRef.current;
			if (!before || !isRestorableFocusTarget(before)) return;
			const activeEl = document.activeElement;
			const stillInsideOrBody = !activeEl || activeEl === document.body || activeEl === document.documentElement || rootRef.current?.contains(activeEl);
			if (!stillInsideOrBody) return;
			const openModal = [...document.querySelectorAll<HTMLElement>(
				'[role="dialog"][data-state="open"]:not([data-gz-surface="popover"]), [role="alertdialog"][data-state="open"]:not([data-gz-surface="popover"])',
			)].some((el) => !el.closest("[data-radix-popper-content-wrapper]"));
			if (openModal) return;
			before.focus({ preventScroll: true });
		};
	}, []);

	// Esc closes — from anywhere inside, or with the focus left on the page itself; never while a menu, a dialog or a
	// field of the workspace has it (they take their own Esc first)
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (dragRef.current?.isActive()) {
				event.preventDefault();
				event.stopPropagation();
				dragRef.current.cancel();
				return;
			}
			const el = document.activeElement as HTMLElement | null;
			const inside = !!el && !!rootRef.current?.contains(el);
			if (!inside && el && el !== document.body) return;
			if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
			if (document.querySelector('[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
			event.preventDefault();
			if (escapeRef.current?.()) return;
			event.stopPropagation();
			closeRef.current();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	/** A drag of the header (move) or an edge (resize), kept only on matching release. */
	const startDrag = (event: React.PointerEvent, edge: Edge | "move") => {
		if (event.button !== 0 || max || host || dragRef.current?.isActive()) return;
		if (edge === "move" && (event.target as HTMLElement).closest("button, input, a, [role=menu]")) return;
		event.preventDefault();
		event.stopPropagation();
		setEntering(false);
		const handle = event.currentTarget as HTMLElement;
		const ownerWin = handle.ownerDocument?.defaultView ?? window;
		dragRef.current = beginWorkspaceWindowDrag({
			handle,
			win: ownerWin,
			pointerId: event.pointerId,
			edge,
			startX: event.clientX,
			startY: event.clientY,
			startRect: rect,
			room,
			minSize,
			onPreview: (next) => setMoving(next),
			onCommit: (finalRect) => {
				dragRef.current = null;
				setMoving(null);
				useWorkspaceWindows.getState().setRect(id, finalRect);
			},
			onCancel: () => {
				dragRef.current = null;
				setMoving(null);
			},
		});
	};

	if (typeof document === "undefined") return null;
	return createPortal(
		<>
			{/* the editor under the workspace: veiled, and no press reaches it (the app's title bar stays free) */}
			{!host && <div aria-hidden data-workspace-veil={id} data-gz-scrim="" className="fixed bottom-0 left-0 right-[var(--gz-chat-w,0px)] z-[118] bg-[var(--gz-veil,rgb(0_0_0/0.35))]" style={{ top: room.top }} />}
			<div
				ref={(el) => {
					rootRef.current = el;
					setRoot(el);
				}}
				role="dialog"
				aria-modal={false}
				aria-label={title}
				tabIndex={-1}
				data-gz-surface="window"
				data-gz-entering={entering ? "" : undefined}
				data-workspace={id}
				// (the editor's key listener leaves Esc to a window marked so)
				data-tool-window="workspace"
				data-workspace-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
				data-workspace-max={max || host ? "1" : "0"}
				data-workspace-display={host ? host.key : undefined}
				// (no overflow-hidden here: the edges lie outside; the frame's own clip is the inner box)
				className={cn("bg-popover text-popover-foreground fixed z-[120] flex flex-col border outline-hidden select-none", className)}
				style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, ...(max || host ? { borderRadius: 0, ...(host ? { borderWidth: 0 } : null) } : null) }}
				onAnimationEnd={(event) => {
					if (event.target === event.currentTarget && event.animationName === "gz-window-in") setEntering(false);
				}}
			>
				<WorkspaceBoundary.Provider value={root}>
					<div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
					{/* biome-ignore lint/a11y/noStaticElementInteractions: the header moves the window by the pointer; the keyboard has its own ways */}
					<div
						// (its hairline is drawn inside its 44 px, so the controls sit exactly 8 px from its top)
						className="relative flex shrink-0 cursor-default items-center"
						style={{ height: WS_HEADER_H, paddingLeft: 16, paddingRight: WS_INSET, gap: WS_GAP }}
						data-workspace-header=""
						onPointerDown={(event) => startDrag(event, "move")}
						onDoubleClick={(event) => {
							if (!(event.target as HTMLElement).closest("button")) setMax(!max);
						}}
					>
						<span aria-hidden className="bg-border pointer-events-none absolute inset-x-0 bottom-0 h-px" />
						<h2 className="shrink-0 text-[13px] leading-none font-semibold whitespace-nowrap" data-workspace-title="">
							{title}
						</h2>
						<HeaderTools tools={tools} max={max} onMax={() => setMax(!max)} onClose={onClose} t={t} />
					</div>
					<div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
					</div>
				</WorkspaceBoundary.Provider>
				{!max &&
					!host &&
					EDGES.map((edge) => (
						<div
							key={edge}
							aria-hidden
							data-workspace-resize={edge}
							className={cn("absolute z-10 touch-none", EDGE_CLASS[edge])}
							style={edgeSize(edge)}
							onPointerDown={(event) => startDrag(event, edge)}
						/>
					))}
			</div>
		</>,
		host?.root ?? document.body,
	);
}

/**
 * The toolbar and the control group. The toolbar row takes what the title leaves (its width never depends on its
 * content), each tool keeps its own width; the widths are measured on the drawn tools and kept for the folded ones,
 * measured again when the language changes or a tool is added.
 */
function HeaderTools({ tools, max, onMax, onClose, t }: { tools: WorkspaceTool[]; max: boolean; onMax: () => void; onClose: () => void; t: (s: string) => string }) {
	const row = useRef<HTMLDivElement>(null);
	const widths = useRef(new Map<string, number>());
	const lang = useLang((s) => s.lang);
	const ids = tools.map((tool) => tool.id).join("|");
	const [shown, setShown] = useState(tools.length);
	const [moreOpen, setMoreOpen] = useState(false);
	const measureKey = `${lang}|${ids}`;
	const lastKey = useRef("");
	// whether the «⋯» is drawn now (it takes its box from the toolbar row's width)
	const moreDrawn = useRef(false);
	moreDrawn.current = shown < tools.length;

	// Maximise/restore or unfolding closes the folded «⋯» menu so nested popovers never stay orphaned.
	useEffect(() => {
		setMoreOpen(false);
	}, [max, shown]);

	const fit = useCallback(() => {
		const el = row.current;
		if (!el) return;
		for (const child of el.querySelectorAll<HTMLElement>(":scope > [data-ws-tool]")) {
			const w = child.getBoundingClientRect().width;
			if (w > 0) widths.current.set(child.dataset.wsTool ?? "", w);
		}
		const all = ids ? ids.split("|").map((id) => widths.current.get(id) ?? 0) : [];
		// the «⋯» joins the control group: the toolbar row loses its box and one gap (given back while measuring)
		const room = el.clientWidth + (moreDrawn.current ? WS_ICON_BOX + WS_GAP : 0);
		const n = toolsThatFit(all, room, WS_GAP, WS_ICON_BOX);
		setShown((old) => (old === n ? old : n));
	}, [ids]);

	// a new language or set of tools: every tool drawn once to be measured, then folded again (before the paint)
	useLayoutEffect(() => {
		if (lastKey.current !== measureKey) {
			lastKey.current = measureKey;
			if (shown !== tools.length) {
				setShown(tools.length);
				return;
			}
		}
		fit();
	});

	useEffect(() => {
		const el = row.current;
		if (!el) return;
		const observer = new ResizeObserver(() => fit());
		observer.observe(el);
		for (const child of el.querySelectorAll(":scope > [data-ws-tool]")) observer.observe(child);
		return () => observer.disconnect();
	}, [fit]);

	const folded = tools.slice(shown);
	return (
		<>
			<div ref={row} className="flex min-w-0 flex-1 items-center overflow-hidden" style={{ gap: WS_GAP }} data-ws-tools="" data-ws-tools-shown={shown}>
				{tools.slice(0, shown).map((tool) => (
					<div key={tool.id} data-ws-tool={tool.id} className="flex shrink-0 items-center">
						{tool.node}
					</div>
				))}
			</div>
			<div className="flex shrink-0 items-center" style={{ gap: WS_GAP }} data-ws-controls="">
				{folded.length > 0 && (
					<DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
						<DropdownMenuTrigger asChild>
							<WsIconButton icon={MoreHorizontalIcon} label={t("More")} data-workspace-more="" data-ws-folded={folded.map((f) => f.id).join(" ")} />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" collisionPadding={8} className="min-w-48" data-workspace-more-menu="">
							{folded.map((tool) => (
								<div key={tool.id} data-ws-folded-tool={tool.id} className="contents">
									{tool.menu}
								</div>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				)}
				<WsIconButton icon={max ? Minimize01Icon : Maximize01Icon} label={max ? t("Restore") : t("Maximise")} onClick={onMax} data-workspace-max-button="" />
				<WsIconButton icon={Cancel01Icon} label={t("Close")} shortcut="Esc" onClick={onClose} data-workspace-close="" />
			</div>
		</>
	);
}

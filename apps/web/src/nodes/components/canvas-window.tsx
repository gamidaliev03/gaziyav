"use client";

// The canvas window (its own chunk, drawn by canvas-host.tsx only while open): the header — back to the editor, the
// boards of the project, undo / redo of the board, fit, «Tidy», «+», and the board's one «Run» with its price — then
// the project's Media at the left and the board.
// The board's keys live here: ⌘Z / ⇧⌘Z undo and redo the BOARD (never the timeline), ⌫ deletes, ⌘D duplicates,
// ⌘A selects every node; the Mac menu's Edit → Undo / Redo / Select All do the same while the canvas is up.
import "@xyflow/react/dist/base.css";
import { Add01Icon, ArrowDown01Icon, ArrowLeft01Icon, FitToScreenIcon, Folder01Icon, MagicWand01Icon, PlayIcon, Redo02Icon, StopIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import { getNodesBounds, ReactFlowProvider, type ReactFlowInstance, useReactFlow } from "@xyflow/react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { EditorCore } from "@/core";
import { useFal } from "@/fal/client";
import { usd } from "@/fal/models";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { isTypableDOMElement } from "@/utils/browser";
import { cn } from "@/utils/ui";
import { nodeById, OUT_TYPE } from "../model";
import { kindOfMedia } from "../params";
import { canRedo, canUndo, shownBoard, useNodesStore } from "../store";
import type { AddMenuState } from "./add-menu";
import { BoardCanvas } from "./board";

/** «Show all» never frames the board smaller than this: the cards at their own size. */
const READABLE_ZOOM = 1;
import { cancelNode, previewBoard, resumeBoard, runBoard } from "../run";
import { useBoardRun, useCanvasFocus } from "./canvas-state";
import { freeSpot, kindsTaking, NODE_W, needOf, sayNeed, wireVerdict } from "./flow";
import { kindName } from "./kinds";
import { MediaDrawer } from "./media-drawer";
import { OwnResumeLine } from "@/owngpu/components/machine-line";
import { duplicateNodes } from "./node-card";
import { nodeService } from "../params";
import { jobServiceNow } from "@/fal/client";
import type { BoardNode } from "../model";

/**
 * «Show all», but never smaller than a readable board (the owner's 1.0.74 note: «Fit» of a full board drew tiny cards):
 * when every node fits at a zoom where the cards read (CONTROLS_ZOOM, where each control is its own size again), the
 * board is framed as before; otherwise it is shown at that zoom (1: the cards at their own size) from its left edge (and its top when it is taller), and
 * the rest is a scroll away — the board pans by the wheel or the trackpad.
 */
function fitReadable(rf: ReactFlowInstance, o: { padding: number; duration?: number }) {
	const nodes = rf.getNodes();
	const box = document.querySelector("[data-canvas-board]")?.getBoundingClientRect();
	if (!nodes.length || !box?.width) return void rf.fitView({ padding: o.padding, duration: o.duration, maxZoom: 1 });
	const b = getNodesBounds(nodes);
	const fit = Math.min(1, box.width / (b.width * (1 + 2 * o.padding)), box.height / (b.height * (1 + 2 * o.padding)));
	// readable = the cards at their own size (every control its own 24 px and more)
	const zoom = READABLE_ZOOM;
	if (fit >= zoom) return void rf.fitView({ padding: o.padding, duration: o.duration, maxZoom: 1 });
	const margin = 32;
	const x = margin - b.x * zoom;
	const tall = b.height * zoom + 2 * margin > box.height;
	const y = tall ? margin - b.y * zoom : (box.height - b.height * zoom) / 2 - b.y * zoom;
	void rf.setViewport({ x, y, zoom }, { duration: o.duration });
}

function IconButton({ icon, label, onClick, disabled, on, data }: { icon: IconSvgElement; label: string; onClick: () => void; disabled?: boolean; on?: boolean; data?: string }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			disabled={disabled}
			onClick={onClick}
			aria-pressed={on}
			className={cn("text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md transition-colors disabled:opacity-40", on && "bg-foreground/[0.08] text-foreground")}
			{...(data ? { [`data-${data}`]: "" } : {})}
		>
			<HugeiconsIcon icon={icon} className="size-4" />
		</button>
	);
}

/** The boards of the project: pick one, add one, rename the shown one in place, delete it (asked first). */
function BoardSwitch() {
	const t = useT();
	const doc = useNodesStore((s) => s.doc);
	const board = useNodesStore(shownBoard);
	const [renaming, setRenaming] = useState(false);
	const [asking, setAsking] = useState(false);
	if (!doc || !board) return null;
	return (
		<div className="flex min-w-0 items-center gap-0.5" data-canvas-boards={doc.list.length}>
			{renaming ? (
				<input
					// biome-ignore lint/a11y/noAutofocus: renaming starts in the field
					autoFocus
					defaultValue={board.name}
					onBlur={(e) => {
						useNodesStore.getState().renameBoard(board.id, e.target.value);
						setRenaming(false);
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							e.stopPropagation();
							setRenaming(false);
						}
					}}
					className="bg-background h-7 w-40 rounded-md border px-2 text-[13px] outline-none"
					data-canvas-board-name-field
				/>
			) : (
				<button type="button" onDoubleClick={() => setRenaming(true)} title={t("Double-click to rename")} className="hover:bg-accent h-7 max-w-52 truncate rounded-md px-2 text-[13px] font-medium transition-colors" data-canvas-board-name>
					{t(board.name)}
				</button>
			)}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button type="button" aria-label={t("Boards")} className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 place-items-center rounded-md transition-colors" data-canvas-boards-menu>
						<HugeiconsIcon icon={ArrowDown01Icon} className="size-3.5" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="min-w-48">
					{doc.list.map((b) => (
						<DropdownMenuItem key={b.id} onSelect={() => useNodesStore.getState().showBoard(b.id)} data-canvas-board-row={b.id} className={cn(b.id === board.id && "font-semibold")}>
							<span className="truncate">{t(b.name)}</span>
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => useNodesStore.getState().addBoard(`Board ${doc.list.length + 1}`)} data-canvas-board-new>
						{t("New board")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => setRenaming(true)}>{t("Rename board")}</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => setAsking(true)} className="text-destructive" data-canvas-board-delete>
						{t("Delete board")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<AlertDialog open={asking} onOpenChange={setAsking}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Delete «{name}»?", { name: t(board.name) })}</AlertDialogTitle>
						<AlertDialogDescription>{t("The board goes with its nodes. What they made stays in Media.")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter data-dialog-footer>
						<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction onClick={() => useNodesStore.getState().removeBoard(board.id)}>{t("Delete")}</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

const typing = () => {
	const el = document.activeElement;
	return el instanceof HTMLElement && (isTypableDOMElement({ element: el }) || el.isContentEditable);
};

/** The board's keys and the Mac menu's Edit commands, only while the canvas is up. */
function useBoardKeys() {
	useEffect(() => {
		const s = () => useNodesStore.getState();
		const del = () => {
			const { nodes, edges } = s().selection;
			if (nodes.length || edges.length) s().removeSelection(nodes, edges);
			return nodes.length > 0 || edges.length > 0;
		};
		const selectAll = () => {
			const b = shownBoard(s());
			if (b) s().select({ nodes: b.nodes.map((n) => n.id), edges: [] });
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || typing() || document.querySelector('[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="alertdialog"][data-state="open"], [data-canvas-popup]')) return;
			const mod = e.metaKey || e.ctrlKey;
			const k = e.key.toLowerCase();
			let done = true;
			if (mod && k === "z") e.shiftKey ? s().redo() : s().undo();
			else if (mod && k === "y") s().redo();
			else if (mod && k === "d") duplicateNodes(s().selection.nodes);
			else if (mod && k === "a") selectAll();
			else if (!mod && (e.key === "Backspace" || e.key === "Delete")) done = del();
			else done = false;
			if (!done) return;
			e.preventDefault();
			e.stopPropagation();
		};
		window.addEventListener("keydown", onKey, true);
		// the Mac menu (Edit → Undo…) reaches the page through window.__studioMenu: the board's while the canvas is up
		const w = window as unknown as { __studioMenu?: (cmd: string) => boolean };
		const before = w.__studioMenu;
		const mine = (cmd: string) => {
			if (!typing()) {
				if (cmd === "undo") return s().undo(), true;
				if (cmd === "redo") return s().redo(), true;
				if (cmd === "selectAll") return selectAll(), true;
			}
			if (cmd === "undo" || cmd === "redo" || cmd === "selectAll" || cmd === "copy" || cmd === "cut") return false;
			return before ? before(cmd) : false;
		};
		w.__studioMenu = mine;
		return () => {
			window.removeEventListener("keydown", onKey, true);
			if (w.__studioMenu === mine) w.__studioMenu = before;
		};
	}, []);
}

function CanvasBody({ drawer }: { drawer: boolean }) {
	const rf = useReactFlow();
	const tr = useT();
	const board = useNodesStore(shownBoard);
	const menuOpener = useRef<((state: AddMenuState) => void) | null>(null);
	const onAddAt = useCallback((open: (state: AddMenuState) => void) => {
		menuOpener.current = open;
	}, []);
	const boardId = board?.id;
	// a board shown: results whose Media item is gone are emptied, then a saved job of a node is followed again (a run
	// that was going when the page reloaded)
	useEffect(() => {
		if (boardId) void resumeBoard();
	}, [boardId]);

	const middle = () => {
		const el = document.querySelector("[data-canvas-board]")?.getBoundingClientRect();
		return el ? { x: el.left + el.width / 2, y: el.top + el.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
	};
	// the cards on the board as React Flow measured them: a new card goes where it hides none of them
	const freeNear = (at: { x: number; y: number }) =>
		freeSpot(
			rf.getNodes().map((n) => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? NODE_W, h: n.measured?.height ?? 200 })),
			at,
			{ w: NODE_W, h: 260 },
		);
	const dropAsset = (assetId: string, client: { x: number; y: number } | null) => {
		const asset = EditorCore.getInstance().media.getAssets().find((a) => a.id === assetId);
		const kind = asset && kindOfMedia(asset.type);
		const current = shownBoard(useNodesStore.getState());
		if (!kind || !current) return;
		let at: { x: number; y: number };
		let onCard: string | null = null;
		if (client) {
			const under = document.elementFromPoint(client.x, client.y);
			if (!under?.closest("[data-canvas-board]")) return;
			onCard = under.closest(".react-flow__node")?.getAttribute("data-id") ?? null;
			at = rf.screenToFlowPosition(client);
		} else {
			const c = rf.screenToFlowPosition(middle());
			at = freeNear({ x: c.x - NODE_W / 2, y: c.y - 80 });
		}
		const s = useNodesStore.getState();
		const id = s.addNode(kind, { x: Math.round(at.x), y: Math.round(at.y) }, { mode: "media", source: { from: "media", id: assetId } });
		// let go on a card: the item goes into that card's fitting port (a picture on a Video by AI: its first frame)
		const after = onCard && shownBoard(useNodesStore.getState());
		if (after && onCard) {
			const v = wireVerdict(after, { nodeId: id, handleId: "out", type: "source" }, onCard);
			if (v.ok) s.connect(v.from, v.to);
		}
	};

	// the header's «+»: the menu under the button, the node in the middle of the view
	useEffect(() => {
		const onAdd = (e: Event) => {
			const r = (e as CustomEvent<DOMRect>).detail;
			const c = rf.screenToFlowPosition(middle());
			// one card selected: what takes its output comes first, after it and wired
			const s = useNodesStore.getState();
			const b = shownBoard(s);
			const one = s.selection.nodes.length === 1 && b ? nodeById(b, s.selection.nodes[0]) : undefined;
			const after = one ? { nodeId: one.id, name: one.title || tr(kindName(one.kind)) } : undefined;
			menuOpener.current?.({ x: r.left, y: r.bottom + 4, at: freeNear({ x: c.x - NODE_W / 2, y: c.y - 80 }), ...(one && after ? { after, choices: kindsTaking(OUT_TYPE[one.kind]) } : {}) });
		};
		window.addEventListener("gz-canvas-add", onAdd);
		return () => window.removeEventListener("gz-canvas-add", onAdd);
	}, [rf, tr]);
	// «Tidy»: the board laid out, then framed
	useEffect(() => {
		const onTidy = () => {
			useNodesStore.getState().tidy();
			window.setTimeout(() => fitReadable(rf, { padding: 0.2, duration: 160 }), 40);
		};
		window.addEventListener("gz-canvas-tidy", onTidy);
		return () => window.removeEventListener("gz-canvas-tidy", onTidy);
	}, [rf]);
	// a chain built from «В канве»: once its first card is drawn, the cursor goes to its field
	const focusId = useCanvasFocus((s) => s.id);
	useEffect(() => {
		if (!focusId) return;
		let tries = 0;
		const timer = window.setInterval(() => {
			const card = document.querySelector(`[data-node-card="${focusId}"]`);
			const field = card?.querySelector<HTMLElement>("[data-node-field], [data-node-media-pick], [data-node-upload]");
			if (field || ++tries > 40) {
				window.clearInterval(timer);
				field?.focus();
				useCanvasFocus.setState({ id: null });
			}
		}, 100);
		return () => window.clearInterval(timer);
	}, [focusId]);
	// the board's «Run» as it stands, asked again a moment after the board stops changing
	useEffect(() => {
		if (!board) return;
		let off = false;
		const timer = window.setTimeout(() => {
			previewBoard(board)
				.then((p) => !off && useBoardRun.setState({ preview: p }))
				.catch(() => !off && useBoardRun.setState({ preview: null }));
		}, 300);
		return () => {
			off = true;
			window.clearTimeout(timer);
		};
	}, [board]);
	useEffect(() => {
		const onFit = () => fitReadable(rf, { padding: 0.2, duration: 160 });
		window.addEventListener("gz-canvas-fit", onFit);
		return () => window.removeEventListener("gz-canvas-fit", onFit);
	}, [rf]);
	// a board never framed before shows all its nodes
	useEffect(() => {
		const b = shownBoard(useNodesStore.getState());
		if (!b?.nodes.length || b.view.x !== 0 || b.view.y !== 0 || b.view.zoom !== 1) return;
		const timer = window.setTimeout(() => fitReadable(rf, { padding: 0.25 }), 60);
		return () => window.clearTimeout(timer);
	}, [boardId, rf]);

	if (!board) return null;
	return (
		<div className="flex min-h-0 flex-1">
			{drawer && <MediaDrawer onDrop={dropAsset} />}
			<div className="relative min-w-0 flex-1">
				<BoardCanvas key={board.id} board={board} onAddAt={onAddAt} />
			</div>
		</div>
	);
}

/**
 * The board's one «Run»: everything not made yet or out of date, once, with the price of all of it on the button. While
 * it runs it is «Stop». Nothing to make, or only what waits for the person: it is off and says why on hover.
 */
function RunButton() {
	const t = useT();
	const preview = useBoardRun((s) => s.preview);
	const board = useNodesStore(shownBoard);
	const busy = useNodesStore((s) => Object.values(s.runs).some((r) => r.status === "running" || r.status === "waiting"));
	if (busy)
		return (
			<button type="button" onClick={() => cancelNode()} className="bg-muted hover:bg-muted/80 ml-1 flex h-7 items-center gap-1 rounded-md px-2.5 text-[12px] font-medium transition-colors" data-canvas-run="busy">
				<HugeiconsIcon icon={StopIcon} className="size-3.5" />
				{t("Stop")}
			</button>
		);
	const steps = preview?.plan.steps.length ?? 0;
	const price = preview?.price;
	const firstNeed = (() => {
		if (!board || !preview) return "";
		for (const id of [...preview.blocked, ...Object.keys(preview.held)]) {
			const n = needOf(board, id);
			const text = n ? sayNeed(t, n) : preview.held[id] ? t(preview.held[id]) : "";
			const node = nodeById(board, id);
			if (text && node) return `${node.title || t(kindName(node.kind))}: ${text}`;
		}
		return "";
	})();
	const label = !steps ? t("Run") : price && price.usd > 0 ? t(price.estimated ? "Run · up to {price}" : "Run · {price}", { price: usd(price.usd) }) : t("Run");
	const why = steps ? "" : firstNeed || (board?.nodes.length ? t("Everything on the board is made") : t("Add a step first"));
	return (
		<>
		{/* wish 157: before the run starts the own card, which card it will be (nothing when no card is kept or one is on) */}
		{board?.nodes.some(runsOnOwnCard) && (
			<span className="ml-1 hidden max-w-[22rem] md:inline-flex">
				<OwnResumeLine />
			</span>
		)}
		<button
			type="button"
			disabled={!steps}
			title={why || undefined}
			onClick={() =>
				void runBoard().then((r) => {
					if (r?.failed && !useNodesStore.getState().runs[r.failed.nodeId]) toast.error(t(r.failed.error));
				})
			}
			className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground ml-1 flex h-7 items-center gap-1 rounded-md pr-2.5 pl-2 text-[12px] font-medium tabular-nums transition-colors"
			data-canvas-run={steps ? "ready" : "off"}
			data-canvas-run-price={price?.usd ?? ""}
			data-canvas-run-steps={steps}
		>
			<HugeiconsIcon icon={PlayIcon} className="size-3.5" />
			{label}
		</button>
		</>
	);
}

/** The service a node's run resolves to, as the run does it: the node's own service mark, else the job's (Settings →
 * Services, the project's pick over Settings'); a node that makes nothing (typed text, a file) runs nowhere. */
const NODE_JOB: Partial<Record<BoardNode["kind"], string>> = { picture: "image", video: "video", voice: "tts", lipsync: "lipsync", dub: "tts" };
function runsOnOwnCard(n: BoardNode): boolean {
	const job = NODE_JOB[n.kind];
	if (!job) return false;
	if ((n.kind === "picture" || n.kind === "video" || n.kind === "voice") && n.mode && n.mode !== "generate") return false;
	return (nodeService(n.params) ?? jobServiceNow(job as never)) === "own";
}

export function CanvasWindow() {
	const t = useT();
	const undoable = useNodesStore(canUndo);
	const redoable = useNodesStore(canRedo);
	const [drawer, setDrawer] = useState(true);
	useBoardKeys();
	// the keys as they are now (a node's «Add a key» read the page's first answer, before a key was saved): 1.0.74
	useEffect(() => {
		void useFal.getState().refresh();
	}, []);
	return (
		<ReactFlowProvider>
			<div className="flex size-full min-h-0 flex-col" data-node-canvas>
				<header className="studio-titlebar pc-header flex h-9 shrink-0 items-center gap-1 pr-1 pl-[73px]">
					<button
						type="button"
						onClick={() => useNodesStore.getState().close()}
						className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors"
						data-canvas-close
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} className="size-3.5" />
						{t("Back to the editor")}
					</button>
					<span className="bg-border mx-1 h-4 w-px" />
					<BoardSwitch />
					<span className="flex-1" />
					<IconButton icon={Folder01Icon} label={t("Media")} on={drawer} onClick={() => setDrawer((v) => !v)} data="canvas-media-toggle" />
					<IconButton icon={Undo02Icon} label={t("Undo")} disabled={!undoable} onClick={() => useNodesStore.getState().undo()} data="canvas-undo" />
					<IconButton icon={Redo02Icon} label={t("Redo")} disabled={!redoable} onClick={() => useNodesStore.getState().redo()} data="canvas-redo" />
					<IconButton icon={FitToScreenIcon} label={t("Show all")} onClick={() => window.dispatchEvent(new Event("gz-canvas-fit"))} data="canvas-fit" />
					<IconButton icon={MagicWand01Icon} label={t("Tidy: lay the chains out left to right")} onClick={() => window.dispatchEvent(new Event("gz-canvas-tidy"))} data="canvas-tidy" />
					<button
						type="button"
						onClick={(e) => window.dispatchEvent(new CustomEvent("gz-canvas-add", { detail: e.currentTarget.getBoundingClientRect() }))}
						// not the accent: the one accent on the canvas is a node's «Make»
						className="hover:bg-accent ml-1 flex h-7 items-center gap-1 rounded-md border pr-2.5 pl-2 text-[12px] font-medium transition-colors"
						data-canvas-add
					>
						<HugeiconsIcon icon={Add01Icon} className="size-3.5" />
						{t("Node")}
					</button>
					<RunButton />
				</header>
				<CanvasBody drawer={drawer} />
			</div>
		</ReactFlowProvider>
	);
}

"use client";

// The board: React Flow over the store. Pan by dragging the ground (or two fingers), zoom by pinch or ⌘ + wheel, a
// quiet dotted ground. A pulled wire: the cards that take it stay lit (the rest dim), the pointer says where it lands
// («→ Sound», «replaces …») or why it cannot, in plain words; let go anywhere on a card that takes it, it goes to that
// card's fitting port; let go on the ground, it offers the kinds that take it. A replaced wire says so (with Undo).
// A double-click on the ground offers every kind; Media tiles and files dropped here become nodes; an empty board
// offers the ready chains. The store is the truth: React Flow keeps only what it measures and the drag in hand.
import {
	applyNodeChanges,
	Background,
	BackgroundVariant,
	BaseEdge,
	type Connection,
	type ConnectionLineComponentProps,
	type Edge,
	type EdgeProps,
	type FinalConnectionState,
	getBezierPath,
	type Node,
	type NodeChange,
	ReactFlow,
	useConnection,
	useReactFlow,
	useStore,
	useStoreApi,
} from "@xyflow/react";
import { type CSSProperties, type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { useLang, useT } from "@/i18n";
import { importToMedia } from "@/studio/client/editor-bridge";
import { cn } from "@/utils/ui";
import { canConnect, type Board as BoardDoc, inPort, type NodeKind, nodeById, OUT_TYPE, type PortRef, type PortType, portsOf } from "../model";
import { kindOfMedia } from "../params";
import { shownBoard, useNodesStore } from "../store";
import { AddMenu, type AddMenuState } from "./add-menu";
import { useWireHover, type WireHover } from "./canvas-state";
import { handleType, kindsFeeding, kindsTaking, NODE_W, OUT, sayWhy, type WireChoice, type WireEnd, type WireVerdict, wireFor, wireVerdict } from "./flow";
import { kindName, wireColorForType } from "./kinds";
import { NodeCard } from "./node-card";
import { ReadyChains } from "./ready-chains";

const NODE_TYPES = { card: NodeCard };

export interface WireVisuals {
	stroke: string;
	strokeWidth: number;
	strokeDasharray?: string;
	opacity: number;
	glow: boolean;
	flowing: boolean;
}

/** Pure wire styling by source output type and interaction/runtime state (tested directly). */
export function wireVisuals({
	outType,
	selected,
	leaving,
	active,
}: {
	outType?: PortType;
	selected?: boolean;
	leaving?: boolean;
	active?: boolean;
}): WireVisuals {
	if (leaving) {
		return {
			stroke: "var(--destructive)",
			strokeWidth: 2.6,
			strokeDasharray: "5 4",
			opacity: 1,
			glow: false,
			flowing: false,
		};
	}
	return {
		stroke: wireColorForType(outType),
		strokeWidth: selected ? 2.8 : 2.1,
		opacity: selected || active ? 1 : 0.86,
		glow: !!selected || !!active,
		flowing: !!active,
	};
}

function Wire({ id, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data }: EdgeProps) {
	const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
	// the wire a pulled one would replace: dashed in the refusal colour until the hand moves on
	const leaving = useWireHover((s) => s.ok && s.replaces.includes(id));
	const active = useNodesStore((s) => s.runs[target]?.status === "running");
	const outType = (data as { outType?: PortType } | undefined)?.outType;
	const v = wireVisuals({ outType, selected, leaving, active });
	return (
		<g data-canvas-wire-type={outType ?? ""}>
			{v.glow && (
				<path
					d={path}
					fill="none"
					stroke={v.stroke}
					strokeWidth={selected ? 7 : 6}
					strokeOpacity={selected ? 0.24 : 0.18}
					strokeLinecap="round"
					className="pointer-events-none"
				/>
			)}
			<BaseEdge
				id={id}
				path={path}
				interactionWidth={18}
				style={{
					stroke: v.stroke,
					strokeWidth: v.strokeWidth,
					strokeOpacity: v.opacity,
					strokeDasharray: v.strokeDasharray,
					strokeLinecap: "round",
				}}
			/>
			{v.flowing && (
				<path
					d={path}
					fill="none"
					stroke="var(--foreground)"
					strokeWidth={1.6}
					strokeOpacity={0.7}
					strokeDasharray="6 10"
					strokeLinecap="round"
					className="gz-wire-flow pointer-events-none"
				/>
			)}
		</g>
	);
}
const EDGE_TYPES = { wire: Wire };

function PulledWire({ fromX, fromY, toX, toY, fromPosition, toPosition, connectionStatus }: ConnectionLineComponentProps) {
	const [path] = getBezierPath({ sourceX: fromX, sourceY: fromY, targetX: toX, targetY: toY, sourcePosition: fromPosition, targetPosition: toPosition });
	// over a card the hand's verdict decides (a card takes a wire anywhere on it); elsewhere the port in reach does
	const hover = useWireHover();
	const conn = useConnection();
	const board = useNodesStore(shownBoard);
	const fromNode = conn.inProgress && conn.fromHandle && board ? nodeById(board, conn.fromHandle.nodeId) : undefined;
	const pulledType = fromNode && conn.fromHandle ? handleType(fromNode, conn.fromHandle.id) : null;
	const refused = hover.over ? !hover.ok : connectionStatus === "invalid";
	const stroke = refused ? "var(--destructive)" : wireColorForType(pulledType);
	return (
		<g>
			{!refused && (
				<path
					d={path}
					fill="none"
					stroke={stroke}
					strokeWidth={6}
					strokeOpacity={0.22}
					strokeLinecap="round"
				/>
			)}
			<path
				d={path}
				fill="none"
				strokeWidth={2.4}
				strokeLinecap="round"
				strokeDasharray={refused ? "5 4" : undefined}
				style={{ stroke }}
			/>
		</g>
	);
}

const toRef = (node: string, handle: string | null | undefined, fallback: string): PortRef => ({ node, port: handle ?? fallback });

/** The card under a point of the screen (its id), or null. */
const cardAt = (x: number, y: number): string | null => document.elementFromPoint(x, y)?.closest(".react-flow__node")?.getAttribute("data-id") ?? null;

/** The line at the pointer while a wire is in the hand, and for a moment after a refused one is let go. */
function WireHint({ said }: { said: { text: string; x: number; y: number } | null }) {
	const t = useT();
	const conn = useConnection();
	const [pt, setPt] = useState<{ x: number; y: number } | null>(null);
	const board = useNodesStore(shownBoard);
	useEffect(() => {
		if (!conn.inProgress) {
			setPt(null);
			useWireHover.setState({ over: null, ok: false, port: undefined, replaces: [] });
			return;
		}
		const move = (e: PointerEvent | MouseEvent) => setPt({ x: e.clientX, y: e.clientY });
		window.addEventListener("pointermove", move, true);
		return () => window.removeEventListener("pointermove", move, true);
	}, [conn.inProgress]);
	const from = conn.inProgress ? conn.fromHandle : null;
	const over = pt ? cardAt(pt.x, pt.y) : null;
	const handle = conn.inProgress && conn.toHandle && conn.toHandle.nodeId === over ? conn.toHandle.id : null;
	const verdict: WireVerdict | null = from && board && over ? wireVerdict(board, { nodeId: from.nodeId, handleId: from.id ?? null, type: from.type }, over, handle) : null;
	// what the cards and wires read: set only when the verdict itself changes (the key), not on every pointer move
	const hover: WireHover = verdict ? { over, ok: verdict.ok, port: verdict.ok ? verdict.to.port : undefined, replaces: verdict.ok ? verdict.replaces : [] } : { over: null, ok: false, port: undefined, replaces: [] };
	const hoverKey = JSON.stringify(hover);
	useEffect(() => {
		useWireHover.setState(JSON.parse(hoverKey) as WireHover);
	}, [hoverKey]);
	let text: string | null = null;
	let ok = false;
	if (verdict && board && from) {
		if (verdict.ok) {
			ok = true;
			const target = nodeById(board, verdict.to.node);
			const port = from.type === "source" && target ? inPort(target, verdict.to.port)?.label : undefined;
			const gone = verdict.replaces.map((id) => board.edges.find((e) => e.id === id)).map((e) => (e ? nodeById(board, e.from.node) : undefined))[0];
			const into = port ? t("Into «{port}»", { port: t(port) }) : t("Connect");
			text = gone ? `${into} · ${t("replaces «{name}»", { name: gone.title || t(kindName(gone.kind)) })}` : into;
		} else text = sayWhy(t, verdict);
	}
	const at = pt && text ? pt : said;
	if (!at) return null;
	const words = pt && text ? text : (said?.text ?? "");
	const refused = pt && text ? !ok : true;
	return (
		<div
			className={cn(
				"pointer-events-none fixed z-50 max-w-72 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug font-medium shadow-xl backdrop-blur-md",
				refused ? "border-destructive/45 bg-popover/95 text-destructive" : "border-border/80 bg-popover/95 text-popover-foreground",
			)}
			style={{ left: at.x + 14, top: at.y + 18 }}
			{...(refused ? { "data-canvas-wire-why": "" } : { "data-canvas-wire-to": "" })}
		>
			{words}
		</div>
	);
}

/** The store's board as React Flow nodes, keeping what React Flow measured and the place of a node in the hand. */
function flowNodes(board: BoardDoc, selected: string[], prev: Node[], holding: Map<string, { x: number; y: number }>): Node[] {
	const before = new Map(prev.map((n) => [n.id, n]));
	const sel = new Set(selected);
	return board.nodes.map((n) => {
		const old = before.get(n.id);
		return {
			id: n.id,
			type: "card",
			position: holding.get(n.id) ?? { x: n.x, y: n.y },
			data: {},
			selected: sel.has(n.id),
			dragHandle: ".gz-node-grip",
			width: n.w ?? NODE_W,
			...(old?.measured && { measured: old.measured }),
		};
	});
}

/**
 * Under this zoom a node's smallest control (its ⋯, 24 px) would be under 20 px on screen. There the cards' buttons,
 * tabs and menus grow inside the card by as much as the board shrinks, so each stays at least 21 px on screen and
 * pressable at every zoom («Fit» of a full board included) — the card's layout makes room for them (1.0.74).
 */
export const CONTROLS_ZOOM = 0.875;
export const HIT_CSS = `[data-canvas-board][data-small-zoom] .react-flow__node :is(button, select, a[href], [role=button], [role=tab], [role=menuitem], [role=checkbox]) { min-height: var(--gz-hit); min-width: var(--gz-hit); }
[data-canvas-board] .react-flow__node { transition: none !important; }
@keyframes gz-wire-flow { to { stroke-dashoffset: -32; } }
@keyframes gz-node-running-pulse { 0%, 100% { opacity: 0.45; transform: scale(1); } 50% { opacity: 0.9; transform: scale(1.012); } }
.gz-wire-flow { animation: gz-wire-flow 0.9s linear infinite; }
.gz-node-running { position: relative; }
.gz-node-running::after { content: ""; position: absolute; inset: -3px; border-radius: inherit; border: 2px solid color-mix(in oklab, var(--gz-ai, var(--primary)) 65%, transparent); pointer-events: none; will-change: transform, opacity; animation: gz-node-running-pulse 1.8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .gz-wire-flow, .gz-node-running, .gz-node-running::after { animation: none !important; }
  [data-canvas-board] [data-canvas-recipe]:hover, [data-canvas-board] [data-node-port] > span { transform: none !important; transition: none !important; }
}
html[data-gz-motion="reduced"] .gz-wire-flow,
html[data-gz-motion="reduced"] .gz-node-running,
html[data-gz-motion="reduced"] .gz-node-running::after { animation: none !important; }
html[data-gz-motion="reduced"] [data-canvas-board] [data-canvas-recipe]:hover,
html[data-gz-motion="reduced"] [data-canvas-board] [data-node-port] > span { transform: none !important; transition: none !important; }`;

/**
 * Skip committing node dimensions into the board store while zoomed below CONTROLS_ZOOM or while a wire drag is in
 * progress (progressive port auto-expansion during wire drag is transient and must never reflow cards below or mutate
 * undo history).
 */
export function shouldMeasureBoard({
	hasMeasured,
	smallZoom,
	pullingWire,
}: {
	hasMeasured: boolean;
	smallZoom: boolean;
	pullingWire: boolean;
}): boolean {
	return hasMeasured && !smallZoom && !pullingWire;
}

export function BoardCanvas({ board, onAddAt }: { board: BoardDoc; onAddAt: (open: (state: AddMenuState) => void) => void }) {
	const t = useT();
	const rf = useReactFlow();
	const rfStore = useStoreApi();
	const zoom = useStore((s) => s.transform[2]);
	const hit = zoom < CONTROLS_ZOOM ? Math.ceil(21 / Math.max(0.05, zoom)) : 0;
	// under CONTROLS_ZOOM the cards' controls grow by as much as the board shrinks: those sizes are not the cards' own,
	// so they are not measured (a card that only looks taller at a small zoom never moves the cards under it)
	const smallZoom = useRef(false);
	smallZoom.current = hit > 0;
	// while pulling a wire, compatible optional ports expand transiently: never feed that temporary height into measure()
	const pullingWire = useRef(false);
	pullingWire.current = useConnection((c) => c.inProgress);
	const selection = useNodesStore((s) => s.selection);
	const [nodes, setNodes] = useState<Node[]>([]);
	const holding = useRef(new Map<string, { x: number; y: number }>());
	const [menu, setMenu] = useState<AddMenuState | null>(null);
	const wrap = useRef<HTMLDivElement>(null);

	useEffect(() => setNodes((prev) => flowNodes(board, selection.nodes, prev, holding.current)), [board, selection.nodes]);
	// the header's «+» opens the same menu, in the middle of the view
	useEffect(() => onAddAt(setMenu), [onAddAt]);

	// a wire's screen-reader name in the interface's words, by the cards' names (React Flow's own was «Edge from <id> to <id>»)
	const lang = useLang((s) => s.lang);
	const edges = useMemo<Edge[]>(() => {
		const sel = new Set(selection.edges);
		const name = (id: string) => {
			const n = nodeById(board, id);
			return n ? n.title || t(kindName(n.kind)) : "";
		};
		return board.edges.map((e) => {
			const fromNode = nodeById(board, e.from.node);
			return {
				id: e.id,
				source: e.from.node,
				sourceHandle: e.from.port,
				target: e.to.node,
				targetHandle: e.to.port,
				type: "wire",
				selected: sel.has(e.id),
				data: { outType: fromNode ? OUT_TYPE[fromNode.kind] : undefined },
				ariaLabel: t("Wire from «{from}» to «{to}»", { from: name(e.from.node), to: name(e.to.node) }),
			};
		});
		// biome-ignore lint/correctness/useExhaustiveDependencies: the names follow the cards and the language
	}, [board.edges, board.nodes, selection.edges, lang]);
	// React Flow's own hidden descriptions and labels, in the interface's words
	const ariaLabelConfig = useMemo(
		() => ({
			"node.a11yDescription.default": t("Press Enter or Space to select a node, Escape to cancel."),
			"node.a11yDescription.keyboardDisabled": t("Press Enter or Space to select a node, Escape to cancel."),
			"node.a11yDescription.ariaLiveMessage": ({ x, y }: { direction: string; x: number; y: number }) => t("The node moved: {x}, {y}", { x, y }),
			"edge.a11yDescription.default": t("Press Enter or Space to select a wire, Escape to cancel."),
			"handle.ariaLabel": t("Port"),
		}),
		// biome-ignore lint/correctness/useExhaustiveDependencies: read again when the language changes
		[lang],
	);

	const onNodesChange = useCallback((changes: NodeChange[]) => {
		setNodes((cur) => applyNodeChanges(changes, cur));
		const moved: Record<string, { x: number; y: number }> = {};
		const measured: Record<string, { w: number; h: number }> = {};
		let selectionChanged = false;
		for (const c of changes) {
			if (c.type === "position") {
				if (c.dragging && c.position) holding.current.set(c.id, c.position);
				else if (!c.dragging) {
					const at = c.position ?? holding.current.get(c.id);
					if (at) moved[c.id] = { x: Math.round(at.x), y: Math.round(at.y) };
					holding.current.delete(c.id);
				}
			} else if (c.type === "select") selectionChanged = true;
			else if (c.type === "dimensions" && c.dimensions) measured[c.id] = { w: Math.round(c.dimensions.width), h: Math.round(c.dimensions.height) };
		}
		const activeDrag = pullingWire.current || !!rfStore.getState().connection.inProgress;
		if (shouldMeasureBoard({ hasMeasured: Object.keys(measured).length > 0, smallZoom: smallZoom.current, pullingWire: activeDrag })) {
			useNodesStore.getState().measure(measured);
		}
		if (Object.keys(moved).length) useNodesStore.getState().moveNodes(moved);
		if (selectionChanged) {
			const s = useNodesStore.getState();
			const next = new Set(s.selection.nodes);
			for (const c of changes) if (c.type === "select") c.selected ? next.add(c.id) : next.delete(c.id);
			s.select({ nodes: [...next] });
		}
	}, [rfStore]);

	const onEdgesChange = useCallback((changes: Array<{ type: string; id?: string; selected?: boolean }>) => {
		const s = useNodesStore.getState();
		const next = new Set(s.selection.edges);
		let changed = false;
		for (const c of changes) {
			if (c.type !== "select" || !c.id) continue;
			changed = true;
			c.selected ? next.add(c.id) : next.delete(c.id);
		}
		if (changed) s.select({ edges: [...next] });
	}, []);

	const isValidConnection = useCallback(
		(c: Connection | Edge) => {
			const current = shownBoard(useNodesStore.getState()) ?? board;
			return canConnect(current, toRef(c.source, c.sourceHandle, OUT), toRef(c.target, c.targetHandle, "")).ok;
		},
		[board],
	);

	/** A wire made: a single port's old wire gone says so, with Undo (the board's ⌘Z). */
	const connect = useCallback(
		(from: PortRef, to: PortRef) => {
			const check = useNodesStore.getState().connect(from, to);
			if (check.ok && check.replaces?.length) toast(t("The old wire is replaced"), { action: { label: t("Undo"), onClick: () => useNodesStore.getState().undo() } });
			return check;
		},
		[t],
	);
	const onConnect = useCallback((c: Connection) => void connect(toRef(c.source, c.sourceHandle, OUT), toRef(c.target, c.targetHandle, "")), [connect]);
	// ⌥-drag: the cards in the hand move, and copies of them (with their wires) stay where they were
	const altDrag = useRef<Record<string, { x: number; y: number }> | null>(null);
	const onNodeDragStart = useCallback((event: { altKey?: boolean }, _node: Node, dragged: Node[]) => {
		altDrag.current = event.altKey ? Object.fromEntries(dragged.map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }])) : null;
	}, []);
	const onNodeDragStop = useCallback(() => {
		const from = altDrag.current;
		altDrag.current = null;
		if (from && Object.keys(from).length) useNodesStore.getState().copyChain(Object.keys(from), from);
	}, []);
	const [said, setSaid] = useState<{ text: string; x: number; y: number } | null>(null);
	useEffect(() => {
		if (!said) return;
		const timer = window.setTimeout(() => setSaid(null), 2400);
		return () => window.clearTimeout(timer);
	}, [said]);

	// a wire let go on a card: its fitting port (or why not); on the ground: the kinds that take (or feed) it
	const onConnectEnd = useCallback(
		(event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
			if (state.isValid || !state.fromHandle) return;
			const current = shownBoard(useNodesStore.getState());
			const fromNode = current && nodeById(current, state.fromHandle.nodeId);
			if (!current || !fromNode) return;
			const point = "changedTouches" in event ? event.changedTouches[0] : event;
			const over = cardAt(point.clientX, point.clientY) ?? (state.toHandle?.nodeId && state.toHandle.nodeId !== fromNode.id ? state.toHandle.nodeId : null);
			const end: WireEnd = { nodeId: fromNode.id, handleId: state.fromHandle.id ?? null, type: state.fromHandle.type };
			if (over) {
				const v = wireVerdict(current, end, over, state.toHandle?.nodeId === over ? state.toHandle.id : null);
				if (v.ok) connect(v.from, v.to);
				else if (v.why !== "self") setSaid({ text: sayWhy(t, v), x: point.clientX, y: point.clientY });
				return;
			}
			const target = document.elementFromPoint(point.clientX, point.clientY);
			if (!target?.closest?.(".react-flow__pane")) return;
			const at = rf.screenToFlowPosition({ x: point.clientX, y: point.clientY });
			let choices: WireChoice[];
			if (state.fromHandle.type === "source") {
				const type = handleType(fromNode, state.fromHandle.id);
				choices = type ? kindsTaking(type) : [];
			} else {
				const port = state.fromHandle.id;
				choices = kindsFeeding((port && portsOf(fromNode).inputs.find((p) => p.id === port)?.accepts) || []);
			}
			const from = { nodeId: state.fromHandle.nodeId, id: state.fromHandle.id ?? null, type: state.fromHandle.type };
			// pulled from an in-port, the new node stands to the left of it
			setMenu({ x: point.clientX, y: point.clientY, at: from.type === "source" ? at : { x: at.x - NODE_W, y: at.y }, choices, from });
		},
		[rf, t, connect],
	);

	const pick = (choice: WireChoice | { kind: NodeKind; port?: undefined; mode?: WireChoice["mode"] }) => {
		const m = menu;
		setMenu(null);
		if (!m) return;
		const s = useNodesStore.getState();
		const init = choice.mode ? { mode: choice.mode } : undefined;
		// «+» with one card selected: a kind that takes what it makes comes after it, wired
		if (m.after && choice.port) {
			const { check } = s.addAfter(m.after.nodeId, choice.kind, choice.port, init);
			if (!check.ok) toast.error(t("These two do not connect"));
		} else if (m.from && choice.port) {
			// the node and its wire: one step
			const from = m.from;
			const { check } = s.addConnected(choice.kind, m.at, init, (id) => wireFor(from, id, choice as WireChoice));
			if (!check.ok) toast.error(t("These two do not connect"));
		} else s.addNode(choice.kind, m.at, init);
	};

	// files from the Mac dropped on the board: into Media, then a node each, side by side
	const onDrop = async (e: DragEvent) => {
		const files = [...e.dataTransfer.files];
		if (!files.length) return;
		e.preventDefault();
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		let at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
		for (const file of files) {
			try {
				const asset = await importToMedia(editor, file, projectId, "source");
				const kind = kindOfMedia(asset.type);
				if (!kind) continue;
				useNodesStore.getState().addNode(kind, at, { mode: "file", source: { from: "media", id: asset.id } });
				at = { x: at.x + NODE_W + 32, y: at.y };
			} catch (err) {
				toast.error(t((err as Error).message));
			}
		}
	};

	return (
		<div
			ref={wrap}
			className="absolute inset-0"
			data-canvas-board
			data-small-zoom={hit ? "" : undefined}
			style={hit ? ({ "--gz-hit": `${hit}px` } as CSSProperties) : undefined}
			onDoubleClick={(e) => {
				if (!(e.target as Element).closest(".react-flow__pane")) return;
				setMenu({ x: e.clientX, y: e.clientY, at: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) });
			}}
			onDragOver={(e) => {
				if (e.dataTransfer.types.includes("Files")) {
					e.preventDefault();
					e.dataTransfer.dropEffect = "copy";
				}
			}}
			onDrop={(e) => void onDrop(e)}
		>
			<ReactFlow
				nodes={nodes}
				edges={edges}
				ariaLabelConfig={ariaLabelConfig}
				nodeTypes={NODE_TYPES}
				edgeTypes={EDGE_TYPES}
				onNodesChange={onNodesChange}
				onEdgesChange={onEdgesChange}
				onConnect={onConnect}
				onConnectEnd={onConnectEnd}
				onNodeDragStart={onNodeDragStart}
				onNodeDragStop={onNodeDragStop}
				isValidConnection={isValidConnection}
				connectionLineComponent={PulledWire}
				connectionRadius={28}
				defaultViewport={board.view}
				onMoveEnd={(_, vp) => useNodesStore.getState().setView(vp)}
				minZoom={0.2}
				maxZoom={2}
				panOnScroll
				zoomOnPinch
				zoomActivationKeyCode="Meta"
				zoomOnDoubleClick={false}
				selectionKeyCode="Shift"
				multiSelectionKeyCode="Meta"
				deleteKeyCode={null}
				nodesFocusable={false}
				edgesFocusable={false}
				elevateNodesOnSelect
				proOptions={{ hideAttribution: true }}
				className="[&_.react-flow__pane]:cursor-grab [&_.react-flow__pane.dragging]:cursor-grabbing"
			>
				<Background variant={BackgroundVariant.Dots} gap={20} size={1.25} color="color-mix(in oklab, var(--foreground) 17%, transparent)" />
				<WireHint said={said} />
			</ReactFlow>
			<style>{HIT_CSS}</style>
			{board.nodes.length === 0 && !menu && <ReadyChains />}
			{menu && <AddMenu state={menu} onPick={pick} onClose={() => setMenu(null)} />}
		</div>
	);
}

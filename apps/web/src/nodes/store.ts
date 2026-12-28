// The canvas's state: open or not, the open project's boards, the shown board, the selection, the board's own undo
// history (never the timeline's), and the runtime state of running nodes. Not persisted by zustand: the boards ride the
// project (TProject.boards) through the saver the window installs with setSaver().
import { create } from "zustand";
import {
	type Board,
	type BoardNode,
	type BoardsDoc,
	type BoardEdge,
	type BoardView,
	canConnect,
	canPickTake,
	type ConnectCheck,
	emptyBoard,
	dropMissingMedia,
	replaceBoardMedia,
	replaceBoardsMedia,
	emptyDoc,
	isPicked,
	MAX_TAKES,
	makeEdge,
	makeNode,
	MODES,
	modeOf,
	type NodeJob,
	type NodeKind,
	type NodeMode,
	type NodeOutput,
	nodeSig,
	outputKey,
	type PortRef,
	type SourceRef,
	settle,
	type StarterHint,
	starterBoard,
	stableJson,
	validateBoards,
} from "./model";
import type { DeferredNodeChange, NodeRun } from "./types";
import { afterSpot, boxesOf, freeSpot, GAP, guessSize, reflowBelow, type Sizes, tidyLayout } from "./components/flow";

export const HISTORY_LIMIT = 100;
/** Typing into one setting within this many ms is one undo step. */
export const MERGE_MS = 1000;
export const SAVE_DELAY_MS = 400;

export interface BoardHistory {
	past: Board[];
	future: Board[];
	/** The last step's merge key (node:setting) and time: the next edit with the same key joins it. */
	mergeKey?: string;
	mergeAt?: number;
}

export interface Selection {
	nodes: string[];
	edges: string[];
}

/**
 * Where the boards are written (the window installs it): the project they belong to and its boards. false: they could
 * not be written (the project is not the active one any more) — they wait and are written when it is active again.
 */
export type Saver = (projectId: string, doc: BoardsDoc) => boolean | void;

export interface NodesState {
	open: boolean;
	projectId: string | null;
	doc: BoardsDoc | null;
	selection: Selection;
	history: Record<string, BoardHistory>;
	/** By node id; cleared on close of the project. */
	runs: Record<string, NodeRun>;
	/** The cards' sizes as React Flow measured them (not saved): new cards are placed by them, never on another card. */
	sizes: Sizes;

	/** Opens the canvas on a project's saved boards (TProject.boards, anything: it is validated); a new project's empty board starts by the hint. */
	openFor(projectId: string, saved: unknown, hint?: StarterHint): void;
	close(): void;
	/** The project was closed or switched: forget its boards (saved first). */
	unload(): void;

	addBoard(name?: string, hint?: StarterHint): string;
	renameBoard(boardId: string, name: string): void;
	removeBoard(boardId: string): void;
	showBoard(boardId: string): void;

	/** A node at `at`, or the nearest free place from there (cards never lie on each other). */
	addNode(kind: NodeKind, at: { x: number; y: number }, init?: Partial<Omit<BoardNode, "id" | "kind">>): string;
	/** Several nodes in one step (a duplicate of a selection), moved together to a free place; the new ones are selected. Returns their ids in order. */
	addNodes(list: Array<{ kind: NodeKind; at: { x: number; y: number }; init?: Partial<Omit<BoardNode, "id" | "kind">> }>): string[];
	/** A ready chain: its nodes and wires in one step, moved together to a free place; the nodes are selected. */
	addGraph(nodes: BoardNode[], edges: BoardEdge[]): string[];
	/** «Try another model»: a copy of the node fed by the same wires, under it, with nothing made yet: one step. */
	branchNode(id: string): string | null;
	/** Copies of these nodes with the wires between them and the wires that feed them (⌥-drag, a chain twice): one step. */
	copyChain(ids: string[], at?: Record<string, { x: number; y: number }>): string[];
	/** A node made after `fromId`, wired from its out-port into `port`, placed right of it (or down its column): one step. */
	addAfter(fromId: string, kind: NodeKind, port: string, init?: Partial<Omit<BoardNode, "id" | "kind">>): { id: string; check: ConnectCheck };
	/**
	 * A node made from a wire let go on the ground, with that wire, in one step. `wire(id)` gives the wire for the new
	 * node's id; a wire that does not connect leaves the node without it (check says why).
	 */
	addConnected(kind: NodeKind, at: { x: number; y: number }, init: Partial<Omit<BoardNode, "id" | "kind">> | undefined, wire: (id: string) => { from: PortRef; to: PortRef }): { id: string; check: ConnectCheck };
	removeNodes(ids: string[]): void;
	/** Nodes and wires gone in one step (⌫ on a selection that holds both). */
	removeSelection(nodeIds: string[], edgeIds: string[]): void;
	/** Drag end: every moved node in one step. */
	moveNodes(positions: Record<string, { x: number; y: number }>): void;
	/** «Tidy»: the board laid out left to right (flow.ts tidyLayout), one step. */
	tidy(): void;
	/** React Flow measured a card (not an undo step, not saved). */
	measure(sizes: Sizes): void;
	resizeNode(id: string, size: { w: number; h: number }): void;
	renameNode(id: string, title: string): void;
	/** Merges into params; typing into the same setting within MERGE_MS is one step. */
	setParams(id: string, patch: Record<string, unknown>): void;
	setMode(id: string, mode: NodeMode): void;
	setSource(id: string, source: SourceRef | undefined): void;
	/** Atomically updates mode + source (+ settled output) in one single undo step. */
	setSourceWithMode(id: string, mode: NodeMode, source: SourceRef): void;
	connect(from: PortRef, to: PortRef): ConnectCheck;
	disconnect(edgeIds: string[]): void;

	/** A run's result: the previous output goes to takes. Written into the history too, so ⌘Z never loses a paid result. */
	setOutput(id: string, output: NodeOutput, boardId?: string): void;
	/** Shows an earlier take (index in takes) as the output. */
	pickTake(id: string, index: number): void;
	clearOutput(id: string): void;
	/** The service job of a running node (saved, for reattach); undefined clears it. Not an undo step. */
	setJob(id: string, job: NodeJob | undefined, boardId?: string): void;
	/** A result/receipt received for a closed project, applied when that exact project opens again. */
	deferNodeChange(projectId: string, boardId: string, nodeId: string, change: DeferredNodeChange): void;
	/** A media replacement is one timeline undo step. Board history follows the new media identity. */
	replaceMedia(projectId: string, from: { id: string; name: string }, to: { id: string; name: string }): BoardsDoc | null;
	/** Results whose Media asset is gone are emptied. */
	pruneMedia(has: (mediaId: string) => boolean): void;

	setView(view: BoardView): void;
	select(selection: Partial<Selection>): void;

	undo(): void;
	redo(): void;

	setRun(nodeId: string, run: Partial<NodeRun> | null): void;

	/** The window installs where the boards are written (project + markDirty). Returns the uninstall. */
	setSaver(saver: Saver | null): () => void;
	/** Writes now what is waiting for the save delay. false: it could not be written (they wait for the project). */
	flushSave(): boolean;
}

// ─── helpers outside the store (testable, no React) ───────────────────────────────────────────────────────────────

export function shownBoard(s: Pick<NodesState, "doc">): Board | undefined {
	const doc = s.doc;
	return doc ? (doc.list.find((b) => b.id === doc.shown) ?? doc.list[0]) : undefined;
}

export function boardOf(s: Pick<NodesState, "doc">, boardId?: string): Board | undefined {
	return boardId ? s.doc?.list.find((b) => b.id === boardId) : shownBoard(s);
}

export function canUndo(s: Pick<NodesState, "doc" | "history">): boolean {
	const b = shownBoard(s);
	return !!b && !!s.history[b.id]?.past.length;
}

export function canRedo(s: Pick<NodesState, "doc" | "history">): boolean {
	const b = shownBoard(s);
	return !!b && !!s.history[b.id]?.future.length;
}

const mapNode = (board: Board, id: string, fn: (n: BoardNode) => BoardNode): Board => ({ ...board, nodes: board.nodes.map((n) => (n.id === id ? fn(n) : n)) });

let saver: Saver | null = null;
/** Cards made in this session (their first measure is compared with their guessed size). */
const madeHere = new Set<string>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pending = false;
/**
 * The boards of a project that could not be written when it was left (its project was not the active one any more):
 * they are put back when that project is opened again, never lost.
 */
const keptDocs = new Map<string, BoardsDoc>();
// The active project's board saver cannot write a closed project. Hold late callbacks for the
// original owner in this session, then apply and save them in arrival order when it is opened.
const deferredChanges = new Map<string, Array<{ boardId: string; nodeId: string; change: DeferredNodeChange }>>();

export const useNodesStore = create<NodesState>()((set, get) => {
	const scheduleSave = () => {
		pending = true;
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => get().flushSave(), SAVE_DELAY_MS);
	};

	const putBoard = (board: Board) => {
		const doc = get().doc;
		if (!doc) return;
		set({ doc: { ...doc, list: doc.list.map((b) => (b.id === board.id ? board : b)) } });
		scheduleSave();
	};

	/** One undoable step on the shown board. */
	const edit = (fn: (board: Board) => Board, mergeKey?: string) => {
		const s = get();
		const board = shownBoard(s);
		if (!board) return;
		const changed = fn(board);
		if (changed === board) return;
		const next = { ...settle(changed), updatedAt: Date.now() };
		const h = s.history[board.id] ?? { past: [], future: [] };
		const now = Date.now();
		const merge = !!mergeKey && h.mergeKey === mergeKey && now - (h.mergeAt ?? 0) < MERGE_MS && h.past.length > 0;
		const past = merge ? h.past : [...h.past, board].slice(-HISTORY_LIMIT);
		set({ history: { ...s.history, [board.id]: { past, future: [], mergeKey, mergeAt: now } } });
		putBoard(next);
	};

	/** A new card's place: `at` when nothing lies there, else the nearest free place. */
	const placeOne = (board: Board, node: BoardNode, order: "right" | "down" = "right"): BoardNode => {
		madeHere.add(node.id);
		const at = freeSpot(boxesOf(board, get().sizes), { x: node.x, y: node.y }, guessSize(node), GAP, order);
		return at.x === node.x && at.y === node.y ? node : { ...node, ...at };
	};
	/** New cards moved together (their shape kept) to the nearest free place of their box. */
	const placeGroup = (board: Board, nodes: BoardNode[]): BoardNode[] => {
		for (const n of nodes) madeHere.add(n.id);
		if (nodes.length < 2) return nodes.map((n) => placeOne(board, n));
		const boxes = nodes.map((n) => ({ x: n.x, y: n.y, ...guessSize(n) }));
		const x0 = Math.min(...boxes.map((b) => b.x));
		const y0 = Math.min(...boxes.map((b) => b.y));
		const w = Math.max(...boxes.map((b) => b.x + b.w)) - x0;
		const h = Math.max(...boxes.map((b) => b.y + b.h)) - y0;
		const at = freeSpot(boxesOf(board, get().sizes), { x: x0, y: y0 }, { w, h });
		return nodes.map((n) => ({ ...n, x: n.x + at.x - x0, y: n.y + at.y - y0 }));
	};

	/** Not an undo step: applied to the board and to every snapshot of its history that has the node. */
	const through = (boardId: string | undefined, id: string, fn: (n: BoardNode, snapshot: Board) => BoardNode) => {
		const s = get();
		const board = boardOf(s, boardId);
		if (!board) return;
		// A paid job can be accepted or finish while its node exists only in Undo or Redo.
		let touched = false;
		const fix = (snapshot: Board) => {
			if (!snapshot.nodes.some((n) => n.id === id)) return snapshot;
			touched = true;
			return settle(mapNode(snapshot, id, (node) => fn(node, snapshot)));
		};
		const next = fix(board);
		const h = s.history[board.id];
		if (h) {
			const past = h.past.map(fix);
			const future = h.future.map(fix);
			if (touched) set({ history: { ...s.history, [board.id]: { ...h, past, future, mergeKey: undefined } } });
		}
		if (next !== board) putBoard({ ...next, updatedAt: Date.now() });
	};

	return {
		open: false,
		projectId: null,
		doc: null,
		selection: { nodes: [], edges: [] },
		history: {},
		runs: {},
		sizes: {},

		openFor(projectId, saved, hint) {
			const s = get();
			if (s.projectId === projectId && s.doc) {
				set({ open: true });
				return;
			}
			if (s.projectId && s.projectId !== projectId) s.unload();
			// the boards of this project that could not be written when it was left come back (they are newer
			// than what the project holds)
			const kept = keptDocs.get(projectId);
			if (kept) keptDocs.delete(projectId);
			const loaded = kept ? { v: 1 as const, shown: kept.shown, list: kept.list } : validateBoards(saved);
			const doc = loaded ? { ...loaded, list: loaded.list.map((b) => settle(b)) } : emptyDoc(hint);
			set({ open: true, projectId, doc, selection: { nodes: [], edges: [] }, history: {}, runs: {}, sizes: {} });
			if (kept) scheduleSave();
			else if (!loaded && hint) scheduleSave();
			const deferred = deferredChanges.get(projectId);
			if (deferred) {
				deferredChanges.delete(projectId);
				for (const { boardId, nodeId, change } of deferred) get().deferNodeChange(projectId, boardId, nodeId, change);
			}
		},
		close() {
			set({ open: false });
			get().flushSave();
		},
		unload() {
			const written = get().flushSave();
			// the boards could not be written (the project is not the active one any more): they are kept and put
			// back when that project is opened again
			const { projectId, doc } = get();
			if (!written && projectId && doc) keptDocs.set(projectId, doc);
			// The dirty state now belongs to keptDocs, not the next active project.
			pending = false;
			set({ open: false, projectId: null, doc: null, selection: { nodes: [], edges: [] }, history: {}, runs: {}, sizes: {} });
		},

		addBoard(name, hint) {
			const doc = get().doc;
			if (!doc) return "";
			const board = hint ? starterBoard(hint, name) : emptyBoard(name ?? `Board ${doc.list.length + 1}`);
			set({ doc: { ...doc, shown: board.id, list: [...doc.list, board] }, selection: { nodes: [], edges: [] } });
			scheduleSave();
			return board.id;
		},
		renameBoard(boardId, name) {
			const board = boardOf(get(), boardId);
			if (board && name.trim() && name !== board.name) putBoard({ ...board, name: name.trim(), updatedAt: Date.now() });
		},
		removeBoard(boardId) {
			const s = get();
			if (!s.doc) return;
			const list = s.doc.list.filter((b) => b.id !== boardId);
			if (list.length === s.doc.list.length) return;
			const keep = list.length ? list : [emptyBoard()];
			const shown = keep.some((b) => b.id === s.doc?.shown) ? s.doc.shown : keep[0].id;
			const { [boardId]: _gone, ...history } = s.history;
			set({ doc: { ...s.doc, shown, list: keep }, history, selection: { nodes: [], edges: [] } });
			scheduleSave();
		},
		showBoard(boardId) {
			const doc = get().doc;
			if (!doc || doc.shown === boardId || !doc.list.some((b) => b.id === boardId)) return;
			set({ doc: { ...doc, shown: boardId }, selection: { nodes: [], edges: [] } });
			scheduleSave();
		},

		addNode(kind, at, init) {
			const node = makeNode(kind, at, init);
			edit((b) => ({ ...b, nodes: [...b.nodes, placeOne(b, node)] }));
			set({ selection: { nodes: [node.id], edges: [] } });
			return node.id;
		},
		addNodes(list) {
			const made = list.map((x) => makeNode(x.kind, x.at, x.init));
			if (!made.length) return [];
			edit((b) => ({ ...b, nodes: [...b.nodes, ...placeGroup(b, made)] }));
			set({ selection: { nodes: made.map((n) => n.id), edges: [] } });
			return made.map((n) => n.id);
		},
		addGraph(nodes, edges) {
			if (!nodes.length) return [];
			edit((b) => {
				const withNodes = { ...b, nodes: [...b.nodes, ...placeGroup(b, nodes)] };
				const ok: BoardEdge[] = [];
				for (const e of edges) {
					const c = canConnect({ ...withNodes, edges: [...withNodes.edges, ...ok] }, e.from, e.to);
					if (c.ok && !c.replaces) ok.push(e);
				}
				return { ...withNodes, edges: [...withNodes.edges, ...ok] };
			});
			set({ selection: { nodes: nodes.map((n) => n.id), edges: [] } });
			return nodes.map((n) => n.id);
		},
		branchNode(id) {
			const board = shownBoard(get());
			const n = board?.nodes.find((x) => x.id === id);
			if (!board || !n) return null;
			const h = get().sizes[id]?.h ?? guessSize(n).h;
			const copy = makeNode(n.kind, { x: n.x, y: n.y + h + GAP }, { ...(n.mode && { mode: n.mode }), params: JSON.parse(JSON.stringify(n.params ?? {})), ...(n.w && { w: n.w }) });
			edit((b) => {
				const placed = placeOne(b, copy, "down");
				const wires = b.edges.filter((e) => e.to.node === id).map((e) => makeEdge(e.from, { node: copy.id, port: e.to.port }));
				return { ...b, nodes: [...b.nodes, placed], edges: [...b.edges, ...wires] };
			});
			set({ selection: { nodes: [copy.id], edges: [] } });
			return copy.id;
		},
		copyChain(ids, at) {
			const board = shownBoard(get());
			if (!board) return [];
			const set0 = new Set(ids);
			const originals = board.nodes.filter((n) => set0.has(n.id));
			if (!originals.length) return [];
			const map = new Map<string, string>();
			const copies = originals.map((n) => {
				const c = makeNode(n.kind, at?.[n.id] ?? { x: n.x, y: n.y }, { ...(n.mode && { mode: n.mode }), params: JSON.parse(JSON.stringify(n.params ?? {})), ...(n.w && { w: n.w }), ...(n.title && { title: n.title }), ...(n.source && { source: JSON.parse(JSON.stringify(n.source)) }), ...(n.output && { output: { ...n.output } }) });
				map.set(n.id, c.id);
				return c;
			});
			edit((b) => {
				const wires = b.edges
					.filter((e) => set0.has(e.to.node))
					.map((e) => makeEdge({ node: map.get(e.from.node) ?? e.from.node, port: e.from.port }, { node: map.get(e.to.node) as string, port: e.to.port }));
				return { ...b, nodes: [...b.nodes, ...placeGroup(b, copies)], edges: [...b.edges, ...wires] };
			});
			return copies.map((c) => c.id);
		},
		addAfter(fromId, kind, port, init) {
			const board = shownBoard(get());
			const draft = makeNode(kind, { x: 0, y: 0 }, init);
			const at = board ? afterSpot(board, get().sizes, fromId, guessSize(draft)) : { x: 0, y: 0 };
			return get().addConnected(kind, at, init, (id) => ({ from: { node: fromId, port: "out" }, to: { node: id, port } }));
		},
		addConnected(kind, at, init, wire) {
			const node = makeNode(kind, at, init);
			let check: ConnectCheck = { ok: false, reason: "no-node" };
			edit((b) => {
				const withNode = { ...b, nodes: [...b.nodes, placeOne(b, node, "down")] };
				const w = wire(node.id);
				check = canConnect(withNode, w.from, w.to);
				if (!check.ok) return withNode;
				const drop = new Set(check.replaces ?? []);
				return { ...withNode, edges: [...withNode.edges.filter((e) => !drop.has(e.id)), makeEdge(w.from, w.to)] };
			});
			set({ selection: { nodes: [node.id], edges: [] } });
			return { id: node.id, check };
		},
		removeSelection(nodeIds, edgeIds) {
			const nodes = new Set(nodeIds);
			const edges = new Set(edgeIds);
			edit((b) =>
				b.nodes.some((n) => nodes.has(n.id)) || b.edges.some((e) => edges.has(e.id))
					? { ...b, nodes: b.nodes.filter((n) => !nodes.has(n.id)), edges: b.edges.filter((e) => !edges.has(e.id) && !nodes.has(e.from.node) && !nodes.has(e.to.node)) }
					: b,
			);
			set({ selection: { nodes: [], edges: [] } });
		},
		removeNodes(ids) {
			const gone = new Set(ids);
			edit((b) => (b.nodes.some((n) => gone.has(n.id)) ? { ...b, nodes: b.nodes.filter((n) => !gone.has(n.id)), edges: b.edges.filter((e) => !gone.has(e.from.node) && !gone.has(e.to.node)) } : b));
			const sel = get().selection;
			set({ selection: { nodes: sel.nodes.filter((id) => !gone.has(id)), edges: [] } });
		},
		moveNodes(positions) {
			edit((b) => {
				let moved = false;
				const nodes = b.nodes.map((n) => {
					const p = positions[n.id];
					if (!p || (p.x === n.x && p.y === n.y)) return n;
					moved = true;
					return { ...n, x: p.x, y: p.y };
				});
				return moved ? { ...b, nodes } : b;
			});
		},
		tidy() {
			const board = shownBoard(get());
			if (board) get().moveNodes(tidyLayout(board, get().sizes));
		},
		measure(sizes) {
			const cur = get().sizes;
			if (Object.entries(sizes).every(([id, s]) => cur[id]?.w === s.w && cur[id]?.h === s.h)) return;
			set({ sizes: { ...cur, ...sizes } });
			// a card grew (its result came, a list opened): the cards it now lies on move down — not an undo step. A card
			// made here counts from its guessed size; a saved board's cards only from their first measure on.
			const board = shownBoard(get());
			if (!board) return;
			const grown = Object.entries(sizes)
				.filter(([id, s]) => {
					const n = board.nodes.find((x) => x.id === id);
					const was = cur[id]?.h ?? (n && madeHere.has(id) ? guessSize(n).h : undefined);
					return was !== undefined && s.h > was + 2;
				})
				.map(([id]) => id);
			if (!grown.length) return;
			const moved = reflowBelow(board, get().sizes, grown);
			if (!Object.keys(moved).length) return;
			// the undo history keeps the repair where a step has the card where it stood (⌘Z never lays it back on another)
			const was = new Map(board.nodes.map((n) => [n.id, `${n.x},${n.y}`]));
			const fix = (b: Board): Board => ({ ...b, nodes: b.nodes.map((n) => (moved[n.id] && was.get(n.id) === `${n.x},${n.y}` ? { ...n, ...moved[n.id] } : n)) });
			const h = get().history[board.id];
			if (h) set({ history: { ...get().history, [board.id]: { ...h, past: h.past.map(fix), future: h.future.map(fix) } } });
			putBoard({ ...fix(board), updatedAt: Date.now() });
		},
		resizeNode(id, size) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				return !n || (n.w === size.w && n.h === size.h) ? b : mapNode(b, id, (x) => ({ ...x, w: size.w, h: size.h }));
			});
		},
		renameNode(id, title) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				const next = title.trim() || undefined;
				return !n || n.title === next ? b : mapNode(b, id, (x) => ({ ...x, title: next }));
			}, `${id}:title`);
		},
		setParams(id, patch) {
			const keys = Object.keys(patch).sort().join(",");
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				if (!n) return b;
				const params = { ...n.params, ...patch };
				for (const k of Object.keys(patch)) if (patch[k] === undefined) delete params[k];
				return stableJson(params) === stableJson(n.params) ? b : mapNode(b, id, (x) => ({ ...x, params }));
			}, `${id}:p:${keys}`);
		},
		setMode(id, mode) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				if (!n || modeOf(n) === mode || !MODES[n.kind].includes(mode)) return b;
				const prevMode = modeOf(n);
				const wasSourceMode = isPicked(n) || prevMode === "timeline" || prevMode === "typed";
				const nextIsSourceMode = mode === "file" || mode === "media" || mode === "timeline" || mode === "typed";
				// ports change with the mode: wires into ports the new mode has not are dropped
				// a picked or taken value belongs to its mode; a generated output is preserved in takes when switching to an empty source mode
				const changed = mapNode(b, id, (x) => {
					const next: BoardNode = { ...x, mode };
					delete next.source;
					if (wasSourceMode) {
						delete next.output;
					} else if (nextIsSourceMode && x.output) {
						if (prevMode === "generate") next.takes = [x.output, ...(x.takes ?? [])].slice(0, MAX_TAKES);
						delete next.output;
					}
					return next;
				});
				const edges = changed.edges.filter((e) => e.to.node !== id || canConnect({ ...changed, edges: changed.edges.filter((o) => o.id !== e.id) }, e.from, e.to).ok);
				return { ...changed, edges };
			});
		},
		setSource(id, source) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				if (!n || stableJson(n.source) === stableJson(source)) return b;
				return mapNode(b, id, (x) => {
					const next: BoardNode = { ...x };
					if (source) next.source = source;
					else delete next.source;
					// a picked value is its source: no source, no value
					if (!source && (isPicked(x) || modeOf(x) === "timeline")) delete next.output;
					return next;
				});
			});
		},
		setSourceWithMode(id, mode, source) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				if (!n || !MODES[n.kind].includes(mode)) return b;
				if (modeOf(n) === mode && stableJson(n.source) === stableJson(source)) return b;
				const changed = mapNode(b, id, (x) => {
					const next = { ...x, mode, source };
					if (modeOf(x) === "generate" && (mode === "media" || mode === "file" || mode === "timeline") && x.output) {
						next.takes = [x.output, ...(x.takes ?? [])].slice(0, MAX_TAKES);
						delete next.output;
					}
					return next;
				});
				const edges = changed.edges.filter((e) => e.to.node !== id || canConnect({ ...changed, edges: changed.edges.filter((o) => o.id !== e.id) }, e.from, e.to).ok);
				return { ...changed, edges };
			});
		},
		connect(from, to) {
			const board = shownBoard(get());
			if (!board) return { ok: false, reason: "no-node" };
			const check = canConnect(board, from, to);
			if (!check.ok) return check;
			const drop = new Set(check.replaces ?? []);
			edit((b) => ({ ...b, edges: [...b.edges.filter((e) => !drop.has(e.id)), makeEdge(from, to)] }));
			return check;
		},
		disconnect(edgeIds) {
			const gone = new Set(edgeIds);
			edit((b) => (b.edges.some((e) => gone.has(e.id)) ? { ...b, edges: b.edges.filter((e) => !gone.has(e.id)) } : b));
			const sel = get().selection;
			set({ selection: { nodes: sel.nodes, edges: sel.edges.filter((id) => !gone.has(id)) } });
		},

		setOutput(id, output, boardId) {
			through(boardId, id, (n, snapshot) => {
				// A generation may finish after the user chooses a source or switches to typed text.
				// Those modes derive their live output from the source; settle() would otherwise
				// overwrite this paid result (or leave an orphan on an empty source). Keep it as
				// a separate take in every history snapshot, never replace the source.
				if (!canPickTake(n) && output.sig !== nodeSig(snapshot, id)) {
					if (n.takes?.some((take) => outputKey(take) === outputKey(output))) return n;
					return { ...n, takes: [output, ...(n.takes ?? [])].slice(0, MAX_TAKES) };
				}
				const newTake = !!n.output && (n.output.mediaId !== output.mediaId || n.output.text !== output.text);
				const takes = newTake ? [n.output as NodeOutput, ...(n.takes ?? [])].slice(0, MAX_TAKES) : n.takes;
				const next: BoardNode = { ...n, output };
				if (takes?.length) next.takes = takes;
				return next;
			});
		},
		pickTake(id, index) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				const take = n?.takes?.[index];
				if (!n || !take || !canPickTake(n)) return b;
				const rest = (n.takes ?? []).filter((_, i) => i !== index);
				return mapNode(b, id, (x) => ({ ...x, output: take, takes: n.output ? [n.output, ...rest] : rest }));
			});
		},
		clearOutput(id) {
			edit((b) => {
				const n = b.nodes.find((x) => x.id === id);
				if (!n?.output) return b;
				return mapNode(b, id, (x) => {
					const next: BoardNode = { ...x, takes: [x.output as NodeOutput, ...(x.takes ?? [])].slice(0, MAX_TAKES) };
					delete next.output;
					return next;
				});
			});
		},
		setJob(id, job, boardId) {
			through(boardId, id, (n) => {
				const next: BoardNode = { ...n };
				if (job) next.job = job;
				else delete next.job;
				return next;
			});
		},
		deferNodeChange(projectId, boardId, nodeId, change) {
			if (!projectId) return;
			if (get().projectId === projectId) {
				if (change.kind === "job") get().setJob(nodeId, change.job, boardId);
				else get().setOutput(nodeId, change.output, boardId);
				return;
			}
			const changes = deferredChanges.get(projectId) ?? [];
			changes.push({ boardId, nodeId, change });
			deferredChanges.set(projectId, changes);
		},
		replaceMedia(projectId, from, to) {
			const state = get();
			if (state.projectId !== projectId) {
				const kept = keptDocs.get(projectId);
				if (!kept) return null;
				const next = replaceBoardsMedia(kept, from, to);
				if (next !== kept) keptDocs.set(projectId, next);
				return next;
			}
			const { doc, history } = state;
			if (!doc) return null;
			const next = replaceBoardsMedia(doc, from, to);
			const swap = (board: Board) => replaceBoardMedia(board, from, to);
			const patchedHistory = Object.fromEntries(Object.entries(history).map(([id, entry]) => [
				id,
				{ ...entry, past: entry.past.map(swap), future: entry.future.map(swap), mergeKey: undefined },
			]));
			set({ doc: next, history: patchedHistory });
			if (next !== doc) scheduleSave();
			return next;
		},
		pruneMedia(has) {
			const doc = get().doc;
			if (!doc) return;
			const list = doc.list.map((b) => {
				const d = dropMissingMedia(b, has);
				return d === b ? b : settle(d);
			});
			if (list.every((b, i) => b === doc.list[i])) return;
			set({ doc: { ...doc, list } });
			scheduleSave();
		},

		setView(view) {
			const board = shownBoard(get());
			if (!board) return;
			const v = board.view;
			if (v.x === view.x && v.y === view.y && v.zoom === view.zoom) return;
			putBoard({ ...board, view: { x: view.x, y: view.y, zoom: view.zoom } });
		},
		select(selection) {
			const cur = get().selection;
			set({ selection: { nodes: selection.nodes ?? cur.nodes, edges: selection.edges ?? cur.edges } });
		},

		undo() {
			const s = get();
			const board = shownBoard(s);
			const h = board && s.history[board.id];
			if (!board || !h?.past.length) return;
			const prev = h.past[h.past.length - 1];
			set({ history: { ...s.history, [board.id]: { past: h.past.slice(0, -1), future: [board, ...h.future] } } });
			putBoard({ ...prev, view: board.view });
		},
		redo() {
			const s = get();
			const board = shownBoard(s);
			const h = board && s.history[board.id];
			if (!board || !h?.future.length) return;
			const [next, ...future] = h.future;
			set({ history: { ...s.history, [board.id]: { past: [...h.past, board].slice(-HISTORY_LIMIT), future } } });
			putBoard({ ...next, view: board.view });
		},

		setRun(nodeId, run) {
			const runs = { ...get().runs };
			if (run === null) delete runs[nodeId];
			else runs[nodeId] = { ...runs[nodeId], ...run, status: run.status ?? runs[nodeId]?.status ?? "idle" };
			set({ runs });
		},

		setSaver(fn) {
			saver = fn;
			// A save may have waited while no editor was attached. Retry as soon as
			// a saver is available, even if the person does not make another edit.
			if (saver && pending) get().flushSave();
			return () => {
				if (saver === fn) {
					get().flushSave();
					saver = null;
				}
			};
		},
		flushSave() {
			if (saveTimer) clearTimeout(saveTimer);
			saveTimer = null;
			const { projectId, doc } = get();
			if (!pending) return true;
			if (!projectId || !doc) return true;
			// A detached saver is not a successful write. In particular React can
			// unmount the old host after switching projects but before unload().
			if (!saver) return false;
			// the saver says whether the boards were written: when it could not, they wait (they are written when
			// that project is the active one again) — never dropped
			if (saver(projectId, doc) === false) return false;
			pending = false;
			return true;
		},
	};
});

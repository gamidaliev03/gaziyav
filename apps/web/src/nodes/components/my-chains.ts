// «Save as my chain»: a chain of the board kept as the person's own preset, shown next to the ready chains on an empty
// board (one press builds it again, in any project). Kept on this Mac (the page's storage, read in try/catch): the
// steps, their settings and their wires — never what they made or the Media items they held (those are the project's).
import { create } from "zustand";
import { type Board, type BoardEdge, type BoardNode, emptyBoard, makeEdge, makeNode, migrateNodeParams, MODES, type NodeKind, type NodeMode, NODE_KINDS } from "../model";
import { guessSize, tidyLayout } from "./flow";
import { kindName } from "./kinds";

export interface SavedChain {
	id: string;
	name: string;
	nodes: Array<{ key: string; kind: NodeKind; mode?: NodeMode; params: Record<string, unknown>; x: number; y: number }>;
	wires: Array<[string, string, string]>;
}

const KEY = "gaziyav.canvas.myChains";
const MAX = 24;

function read(): SavedChain[] {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
		return Array.isArray(v) ? v.filter((c) => c && typeof c.id === "string" && Array.isArray(c.nodes) && c.nodes.every((n: { kind: NodeKind }) => NODE_KINDS.includes(n.kind))) : [];
	} catch {
		return [];
	}
}

function write(list: SavedChain[]) {
	try {
		localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
	} catch {}
}

export const useMyChains = create<{ list: SavedChain[] }>(() => ({ list: typeof window === "undefined" ? [] : read() }));

/** The cards joined to `id` by wires (its whole chain). */
export function chainOf(board: Board, id: string): string[] {
	const seen = new Set<string>();
	const stack = [id];
	while (stack.length) {
		const x = stack.pop() as string;
		if (seen.has(x)) continue;
		seen.add(x);
		for (const e of board.edges) {
			if (e.from.node === x) stack.push(e.to.node);
			if (e.to.node === x) stack.push(e.from.node);
		}
	}
	return [...seen];
}

/** Saves these cards (and the wires between them) as a chain of one's own; its name says its steps. */
export function saveChain(board: Board, ids: string[], t: (s: string) => string): SavedChain | null {
	const keep = new Set(ids);
	const nodes = board.nodes.filter((n) => keep.has(n.id));
	if (!nodes.length) return null;
	const x0 = Math.min(...nodes.map((n) => n.x));
	const y0 = Math.min(...nodes.map((n) => n.y));
	const ordered = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
	const chain: SavedChain = {
		id: `c${Date.now().toString(36)}`,
		name: ordered.map((n) => n.title || t(kindName(n.kind))).join(" → "),
		nodes: nodes.map((n) => ({ key: n.id, kind: n.kind, ...(n.mode && { mode: n.mode }), params: JSON.parse(JSON.stringify(n.params ?? {})), x: n.x - x0, y: n.y - y0 })),
		wires: board.edges.filter((e) => keep.has(e.from.node) && keep.has(e.to.node)).map((e) => [e.from.node, e.to.node, e.to.port]),
	};
	const list = [chain, ...useMyChains.getState().list];
	write(list);
	useMyChains.setState({ list: list.slice(0, MAX) });
	return chain;
}

export function removeChain(id: string) {
	const list = useMyChains.getState().list.filter((c) => c.id !== id);
	write(list);
	useMyChains.setState({ list });
}

/** A saved chain built again from `at`: new cards, the same settings and wires, tidied. */
export function buildSaved(chain: SavedChain, at: { x: number; y: number }): { nodes: BoardNode[]; edges: BoardEdge[]; first: string } {
	const map = new Map<string, BoardNode>();
	const nodes = chain.nodes.map((n) => {
		const mode = n.mode && MODES[n.kind].includes(n.mode) ? n.mode : undefined;
		const made = makeNode(n.kind, { x: at.x + n.x, y: at.y + n.y }, { ...(mode && { mode }), params: migrateNodeParams(n.kind, JSON.parse(JSON.stringify(n.params ?? {}))) });
		map.set(n.key, made);
		return made;
	});
	const edges = chain.wires.flatMap(([a, b, port]) => {
		const from = map.get(a);
		const to = map.get(b);
		return from && to ? [makeEdge({ node: from.id, port: "out" }, { node: to.id, port })] : [];
	});
	const board: Board = { ...emptyBoard(), nodes, edges };
	const places = tidyLayout(board, Object.fromEntries(nodes.map((n) => [n.id, guessSize(n)])), { origin: at });
	const laid = nodes.map((n) => ({ ...n, ...(places[n.id] ?? {}) }));
	return { nodes: laid, edges, first: [...laid].sort((a, b) => a.x - b.x || a.y - b.y)[0].id };
}

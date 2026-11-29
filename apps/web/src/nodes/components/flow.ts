// The board ↔ the drawn graph, and the rules the window needs that are not the model's: which kinds a dragged wire
// may become, what a duplicate copies, where a new node goes (never on another), which port a wire let go on a card
// takes and why it cannot, the next steps a finished card offers, what a card needs from the person, and «Tidy».
// Pure (no React, no editor) so it is tested beside it.
import { usd } from "@/fal/models";
import type { ChainPrice } from "../types";
import {
	type Board,
	type BoardNode,
	canConnect,
	MODES,
	NODE_KINDS,
	type NodeKind,
	type NodeMode,
	OUT_TYPE,
	type PortRef,
	type PortType,
	modeOf,
	portsOf,
	topoOrder,
	typeFits,
} from "../model";

/** Handle ids: the out-port is «out», an in-port is its own id. */
export const OUT = "out";

export const NODE_W = 288;

/** A kind (and the mode) a wire may become when it is dropped on the ground, and the port it plugs into. */
export interface WireChoice {
	kind: NodeKind;
	mode?: NodeMode;
	/** The new node's port the wire goes to (from an out-port) — or «out» when the wire was pulled from an in-port. */
	port: string;
}

/**
 * Pulled from an out-port of `type`: every kind with an in-port that takes it (in its first mode that has one: a Picture
 * fed a text is a generating Picture). One row per kind, in the kinds' order.
 */
export function kindsTaking(type: PortType): WireChoice[] {
	const out: WireChoice[] = [];
	for (const kind of NODE_KINDS) {
		const modes: Array<NodeMode | undefined> = MODES[kind].length ? [...MODES[kind]] : [undefined];
		for (const mode of modes) {
			const port = portsOf({ kind, mode }).inputs.find((p) => typeFits(type, p));
			if (port) {
				out.push({ kind, ...(mode && { mode }), port: port.id });
				break;
			}
		}
	}
	return out;
}

/** Pulled from an in-port that accepts `accepts`: every kind whose output fits, in its default mode. */
export function kindsFeeding(accepts: readonly PortType[]): WireChoice[] {
	return NODE_KINDS.filter((k) => accepts.includes(OUT_TYPE[k])).map((kind) => ({ kind, port: OUT }));
}

/** The type of what a handle carries: the out-port's type, or an in-port's first accepted type. */
export function handleType(node: Pick<BoardNode, "kind" | "mode">, handleId: string | null | undefined): PortType | null {
	if (!handleId || handleId === OUT) return OUT_TYPE[node.kind];
	return portsOf(node).inputs.find((p) => p.id === handleId)?.accepts[0] ?? null;
}

/** While a wire is pulled: does this in-port take it? (from the out-port of `from`) */
export function portLit(board: Board, from: PortRef | null, to: PortRef): boolean {
	if (!from) return false;
	return canConnect(board, from, to).ok;
}

/** The copy a duplicate makes: settings, source and what it made; never the running job; 32 px down and right. */
export function copyInit(n: BoardNode, offset = 32): { at: { x: number; y: number }; init: Partial<Omit<BoardNode, "id" | "kind">> } {
	const init: Partial<Omit<BoardNode, "id" | "kind">> = { params: JSON.parse(JSON.stringify(n.params ?? {})) };
	if (n.mode) init.mode = n.mode;
	if (n.w) init.w = n.w;
	if (n.h) init.h = n.h;
	if (n.title) init.title = n.title;
	if (n.source) init.source = JSON.parse(JSON.stringify(n.source));
	if (n.output) init.output = { ...n.output };
	return { at: { x: n.x + offset, y: n.y + offset }, init };
}

/** A free place to the right of everything, or `near` when given. */
export function placeFor(board: Board, near?: { x: number; y: number }): { x: number; y: number } {
	if (near) return { x: Math.round(near.x), y: Math.round(near.y) };
	if (!board.nodes.length) return { x: 0, y: 0 };
	const right = Math.max(...board.nodes.map((n) => n.x + (n.w ?? NODE_W)));
	const top = Math.min(...board.nodes.map((n) => n.y));
	return { x: right + 64, y: top };
}

/** The wire to make when a new node is spawned from a dropped wire. */
export function wireFor(fromHandle: { nodeId: string; id: string | null; type: "source" | "target" }, newNode: string, choice: WireChoice): { from: PortRef; to: PortRef } {
	return fromHandle.type === "source"
		? { from: { node: fromHandle.nodeId, port: fromHandle.id ?? OUT }, to: { node: newNode, port: choice.port } }
		: { from: { node: newNode, port: OUT }, to: { node: fromHandle.nodeId, port: fromHandle.id ?? "" } };
}

/** A node that is made by a press (the rest — typed, picked, taken — has its value at once). */
export function isRunnable(node: Pick<BoardNode, "kind" | "mode">): boolean {
	const mode = modeOf(node);
	return mode === undefined || mode === "generate";
}

/** The button's words: what the press does and what it costs, once for the whole chain. An estimate (the voice not made
 *  yet) is an upper bound — the bill follows the real speech — so it reads «up to», never «from» (1.0.74). */
export function makeLabel(t: (s: string, v?: Record<string, string | number>) => string, price: ChainPrice | null, fresh: "empty" | "fresh" | "stale"): string {
	const verb = fresh === "fresh" ? "New take" : fresh === "stale" ? "Make again" : "Make";
	if (!price || price.blocking || !(price.usd > 0)) return t(verb);
	const p = usd(price.usd);
	if (price.steps > 1) return t(price.estimated ? `${verb} · up to {price} for {n} steps` : `${verb} · {price} for {n} steps`, { price: p, n: price.steps });
	return t(price.estimated ? `${verb} · up to {price}` : `${verb} · {price}`, { price: p });
}


export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type Size = { w: number; h: number };
/** What React Flow measured of each card (not saved): a new card is placed by these, else by guessSize. */
export type Sizes = Record<string, Size>;

/** The space a card takes between two cards (a column's or a row's gap). */
export const GAP = 32;

/**
 * Where a new card of `size` goes near `at` without lying on another card: `at` itself when it is free, else the next
 * free place — «right»: along the same row, then the rows below; «down»: down the same column (a node after another
 * keeps its column), then the next columns (cards never hide each other's controls).
 */
export function freeSpot(boxes: readonly Box[], at: { x: number; y: number }, size: Size, gap = GAP, order: "right" | "down" = "right"): { x: number; y: number } {
	const hits = (x: number, y: number) => boxes.some((b) => x < b.x + b.w + gap && x + size.w + gap > b.x && y < b.y + b.h + gap && y + size.h + gap > b.y);
	if (order === "down") {
		for (let col = 0; col < 12; col++) {
			for (let k = 0; k < 240; k++) {
				const x = Math.round(at.x + col * (size.w + gap));
				const y = Math.round(at.y + k * 24);
				if (!hits(x, y)) return { x, y };
			}
		}
	}
	for (let row = 0; row < 40; row++) {
		for (let col = 0; col < 12; col++) {
			const x = Math.round(at.x + col * (size.w + gap));
			const y = Math.round(at.y + row * (size.h + gap));
			if (!hits(x, y)) return { x, y };
		}
	}
	return { x: Math.round(at.x), y: Math.round(at.y) };
}

/**
 * A card's size before React Flow has measured it, by what it holds: its header, source switch, ports, controls, button
 * — and, for a card that comes with its value (a clip from Media, a dropped file), the result card and «Next:» under it.
 */
export function guessSize(node: Pick<BoardNode, "kind" | "mode" | "w"> & Partial<Pick<BoardNode, "source" | "output">>): Size {
	const mode = modeOf(node);
	const ports = portsOf(node).inputs.length;
	const head = 36 + (MODES[node.kind].length > 1 ? 40 : 0) + (ports ? 6 + ports * 24 : 0) + 20;
	const body =
		node.kind === "voice" ? 210 : node.kind === "lipsync" || node.kind === "dub" ? 40 : mode === "generate" ? (node.kind === "text" ? 80 : node.kind === "video" ? 150 : 130) : mode === "typed" ? 110 : 40;
	const shown = node.output?.mediaId || node.source?.from === "media" || node.source?.from === "clip" ? (OUT_TYPE[node.kind] === "audio" ? 120 : 260) + 36 : 0;
	return { w: node.w ?? NODE_W, h: head + body + shown + (isRunnable(node) ? 40 : 0) };
}

/** Every card's box on the board (measured, else guessed). */
export function boxesOf(board: Board, sizes: Sizes = {}, skip?: ReadonlySet<string>): Box[] {
	return board.nodes.filter((n) => !skip?.has(n.id)).map((n) => ({ x: n.x, y: n.y, ...(sizes[n.id] ?? guessSize(n)) }));
}

/**
 * A card that grew (its result came, a list opened) lies on the cards under it: those are moved down just enough, and
 * the cards under them in turn — the column keeps its order and nothing lies on anything. Cards above or beside it stay.
 * Returns the new places of the cards that move (empty: nothing to do).
 */
export function reflowBelow(board: Board, sizes: Sizes, grown: readonly string[], gap = GAP): Record<string, { x: number; y: number }> {
	const box = new Map(board.nodes.map((n) => [n.id, { x: n.x, y: n.y, ...(sizes[n.id] ?? guessSize(n)) }]));
	const moved: Record<string, { x: number; y: number }> = {};
	const queue = [...grown].filter((id) => box.has(id));
	for (let guard = 0; queue.length && guard < 500; guard++) {
		const id = queue.shift() as string;
		const g = box.get(id) as Box;
		for (const [other, b] of box) {
			if (other === id || b.y < g.y || b.x >= g.x + g.w || b.x + b.w <= g.x || b.y >= g.y + g.h + gap) continue;
			b.y = Math.round(g.y + g.h + gap);
			moved[other] = { x: b.x, y: b.y };
			queue.push(other);
		}
	}
	return moved;
}

/** Where a card made after `fromId` goes: right of it on its row, else further down that column. */
export function afterSpot(board: Board, sizes: Sizes, fromId: string, size: Size): { x: number; y: number } {
	const from = board.nodes.find((n) => n.id === fromId);
	if (!from) return freeSpot(boxesOf(board, sizes), { x: 0, y: 0 }, size);
	const w = sizes[from.id]?.w ?? from.w ?? NODE_W;
	return freeSpot(boxesOf(board, sizes), { x: from.x + w + GAP * 2, y: from.y }, size, GAP, "down");
}

// ─── wires that cannot go wrong ───────────────────────────────────────────────────────────────────────────────────

/** The handle a wire is pulled from. */
export interface WireEnd {
	nodeId: string;
	handleId: string | null;
	type: "source" | "target";
}

/** What a wire let go on a card does: the two ports it joins (and the wire it replaces), or why it cannot. */
export type WireVerdict =
	| { ok: true; from: PortRef; to: PortRef; replaces: string[] }
	| { ok: false; why: "self" | "type" | "mode" | "none" | "cycle" | "same"; card: string; what: PortType; takes: PortType[] };

/** «a sound», «a video»… (English for t(); the Russian table has the forms a sentence needs). */
export const WHAT: Record<PortType, string> = { text: "a text", audio: "a sound", picture: "a picture", video: "a video" };

/**
 * The in-ports of `node` a wire of `type` may go to, best first: the port of its own type before one that takes it as a
 * second type (a clip's sound), a free one before a wired single one (that would be replaced), a required one first.
 */
export function portsFor(board: Board, node: BoardNode, type: PortType): string[] {
	const ports = portsOf(node).inputs.filter((p) => typeFits(type, p));
	const wired = new Set(board.edges.filter((e) => e.to.node === node.id).map((e) => e.to.port));
	const rank = (p: (typeof ports)[number]) => (p.accepts[0] === type ? 0 : 4) + (wired.has(p.id) && !p.many ? 2 : 0) + (p.required ? 0 : 1);
	return ports
		.map((p, i) => ({ p, i }))
		.sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
		.map((x) => x.p.id);
}

/**
 * A wire from `end` let go on the card `overId` (on its port `overHandle`, or anywhere on it): the port under the
 * pointer when it takes the wire, else the card's best port for it (portsFor), else the reason in plain words.
 */
export function wireVerdict(board: Board, end: WireEnd, overId: string, overHandle?: string | null): WireVerdict {
	const a = board.nodes.find((n) => n.id === end.nodeId);
	const b = board.nodes.find((n) => n.id === overId);
	const card = b?.title || (b ? KIND_NAME_OF[b.kind] : "");
	if (!a || !b) return { ok: false, why: "none", card, what: "text", takes: [] };
	if (a.id === b.id) return { ok: false, why: "self", card, what: OUT_TYPE[a.kind], takes: [] };
	if (end.type === "source") {
		const from = { node: a.id, port: end.handleId ?? OUT };
		const type = OUT_TYPE[a.kind];
		const tries = [...(overHandle && overHandle !== OUT ? [overHandle] : []), ...portsFor(board, b, type).filter((p) => p !== overHandle)];
		let refusal: "cycle" | "same" | undefined;
		for (const port of tries) {
			const c = canConnect(board, from, { node: b.id, port });
			if (c.ok) return { ok: true, from, to: { node: b.id, port }, replaces: c.replaces ?? [] };
			if (c.reason === "cycle" || c.reason === "same") refusal ??= c.reason;
		}
		const takes = [...new Set(portsOf(b).inputs.flatMap((p) => p.accepts))];
		if (refusal) return { ok: false, why: refusal, card, what: type, takes };
		// a Picture / Video that brings its value takes nothing; in AI it would take this
		const ai = MODES[b.kind].includes("generate") && modeOf(b) !== "generate" && portsOf({ kind: b.kind, mode: "generate" }).inputs.some((p) => typeFits(type, p));
		if (ai) return { ok: false, why: "mode", card, what: type, takes };
		return { ok: false, why: takes.length ? "type" : "none", card, what: type, takes };
	}
	// pulled from an in-port of a: the card's out-port into it
	const to = { node: a.id, port: end.handleId ?? "" };
	const from = { node: b.id, port: OUT };
	const c = canConnect(board, from, to);
	if (c.ok) return { ok: true, from, to, replaces: c.replaces ?? [] };
	const takes = [...(portsOf(a).inputs.find((p) => p.id === to.port)?.accepts ?? [])];
	return { ok: false, why: c.reason === "cycle" || c.reason === "same" ? c.reason : "type", card: a.title || KIND_NAME_OF[a.kind], what: OUT_TYPE[b.kind], takes };
}

type Tr = (s: string, v?: Record<string, string | number>) => string;

/** The verdict's reason as one plain sentence (t: the page's translate). */
export function sayWhy(t: Tr, v: Extract<WireVerdict, { ok: false }>): string {
	const card = v.card;
	const list = (types: PortType[]) => types.map((x) => t(WHAT[x])).join(` ${t("or")} `);
	switch (v.why) {
		case "self":
			return t("A card cannot feed itself");
		case "cycle":
			return t("That would make a loop");
		case "same":
			return t("Already connected");
		case "mode":
			return t("Switch «{card}» to AI first — then it takes {what}", { card: t(card), what: t(WHAT[v.what]) });
		case "none":
			return t("«{card}» takes nothing in", { card: t(card) });
		default:
			return t("«{card}» takes {takes}, not {what}", { card: t(card), takes: list(v.takes), what: t(WHAT[v.what]) });
	}
}

/** The kinds' names on the cards (kinds.ts KIND_NAME, kept here too so this file stays free of the icons). */
const KIND_NAME_OF: Record<NodeKind, string> = { text: "Text", audio: "Audio", picture: "Picture", video: "Video", voice: "Voice", lipsync: "Lipsync", dub: "Translation" };

// ─── the chain picks up the next step ─────────────────────────────────────────────────────────────────────────────

/** What a creator does next with what a card made, by its type: one press makes that card after it, wired. */
const NEXT: Record<PortType, WireChoice[]> = {
	text: [
		{ kind: "voice", port: "text" },
		{ kind: "picture", mode: "generate", port: "prompt" },
		{ kind: "video", mode: "generate", port: "prompt" },
	],
	picture: [
		{ kind: "video", mode: "generate", port: "start" },
		{ kind: "lipsync", port: "face" },
	],
	video: [
		{ kind: "lipsync", port: "face" },
		{ kind: "dub", port: "video" },
	],
	audio: [{ kind: "lipsync", port: "sound" }],
};

/** The next steps a card offers on its out-port: only once it has something to pass on and feeds nothing yet. */
export function nextSteps(board: Board, node: BoardNode): WireChoice[] {
	const out = node.output;
	if (!out || (out.type === "text" && !out.text?.trim())) return [];
	if (board.edges.some((e) => e.from.node === node.id)) return [];
	return NEXT[OUT_TYPE[node.kind]];
}

// ─── what a card needs from the person ────────────────────────────────────────────────────────────────────────────

/** A card's need in plain words (English for t()), and the in-port it points at. */
export interface Need {
	text: string;
	vars?: Record<string, string>;
	port?: string;
}

/** «a video or a picture» for a port's accepted types (the parts are translated where shown). */
export const whatOf = (types: readonly PortType[]): string[] => types.map((x) => WHAT[x]);

/**
 * What a card needs before a run can make it, that only the person can give: a pick, a wire into a required port. The
 * runners' own reasons (no words, no key) come with the price (perNode[id].blocking) and are shown the same way.
 */
export function needOf(board: Board, nodeId: string): Need | undefined {
	const node = board.nodes.find((n) => n.id === nodeId);
	if (!node) return undefined;
	const mode = modeOf(node);
	if (!node.source && (mode === "file" || mode === "media")) {
		const what = node.kind === "picture" ? "a picture" : node.kind === "video" ? "a video" : "a sound";
		return { text: mode === "file" ? "Choose {what} from the Mac" : "Pick {what} from Media", vars: { what } };
	}
	if (!node.source && mode === "timeline") return { text: "Select a clip on the timeline and take it" };
	const wired = new Set(board.edges.filter((e) => e.to.node === nodeId).map((e) => e.to.port));
	const missing = portsOf(node).inputs.find((p) => p.required && !wired.has(p.id));
	if (missing) return { text: "Connect {what} to «{port}»", vars: { what: whatOf(missing.accepts).join("|"), port: missing.label }, port: missing.id };
	return undefined;
}

/** A need as one sentence (t: the page's translate; «a|b» lists are joined by «or»). */
export function sayNeed(t: Tr, need: Need): string {
	const vars: Record<string, string> = {};
	for (const [k, v] of Object.entries(need.vars ?? {})) vars[k] = v.split("|").map((x) => t(x)).join(` ${t("or")} `);
	return t(need.text, vars);
}

// ─── tidy ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The board laid out left to right: a card's column is one after the card that feeds it (a card that only feeds stands
 * just before the card it feeds), each chain on its own band under the one before; in a column the cards keep the
 * order that crosses the fewest wires, each as near the height of what feeds it as the cards above allow; a wire that
 * jumps a column keeps a lane in it, so no card stands on its way. Returns the new place of every card.
 */
export function tidyLayout(board: Board, sizes: Sizes = {}, o: { colGap?: number; rowGap?: number; origin?: { x: number; y: number } } = {}): Record<string, { x: number; y: number }> {
	const colGap = o.colGap ?? 80;
	const rowGap = o.rowGap ?? 40;
	const nodes = board.nodes;
	if (!nodes.length) return {};
	const origin = o.origin ?? { x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) };
	const size = (id: string) => sizes[id] ?? guessSize(nodes.find((n) => n.id === id) as BoardNode);
	const order = topoOrder(board);
	const ins = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
	const outs = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
	for (const e of board.edges) {
		if (!ins.has(e.to.node) || !outs.has(e.from.node)) continue;
		ins.get(e.to.node)?.push(e.from.node);
		outs.get(e.from.node)?.push(e.to.node);
	}
	// chains: the cards joined by wires, in the order of their top card on the board now
	const comp = new Map<string, number>();
	let comps = 0;
	for (const n of [...nodes].sort((a, b) => a.y - b.y || a.x - b.x)) {
		if (comp.has(n.id)) continue;
		const stack = [n.id];
		while (stack.length) {
			const id = stack.pop() as string;
			if (comp.has(id)) continue;
			comp.set(id, comps);
			stack.push(...(ins.get(id) ?? []), ...(outs.get(id) ?? []));
		}
		comps++;
	}
	// columns: after the feeders; a card that feeds moves right to just before the first card it feeds
	const layer = new Map<string, number>();
	for (const id of order) layer.set(id, Math.max(0, ...(ins.get(id) ?? []).map((f) => (layer.get(f) ?? 0) + 1)));
	for (const id of [...order].reverse()) {
		const o2 = (outs.get(id) ?? []).map((c) => layer.get(c) ?? 0);
		if (o2.length) layer.set(id, Math.min(...o2) - 1);
	}
	const out: Record<string, { x: number; y: number }> = {};
	let top = origin.y;
	for (let c = 0; c < comps; c++) {
		const ids = order.filter((id) => comp.get(id) === c);
		const depth = Math.max(...ids.map((id) => layer.get(id) ?? 0)) + 1;
		// items of each column: the cards and the lanes of wires that jump it
		type Item = { id: string; lane: boolean; h: number; w: number; feeders: string[]; takers: string[] };
		const cols: Item[][] = Array.from({ length: depth }, () => []);
		const items = new Map<string, Item>();
		for (const id of ids) {
			const s = size(id);
			const it: Item = { id, lane: false, h: s.h, w: s.w, feeders: [], takers: [] };
			items.set(id, it);
			cols[layer.get(id) ?? 0].push(it);
		}
		for (const e of board.edges) {
			if (comp.get(e.from.node) !== c || !items.has(e.to.node)) continue;
			let prev = e.from.node;
			const la = layer.get(e.from.node) ?? 0;
			const lb = layer.get(e.to.node) ?? 0;
			for (let l = la + 1; l < lb; l++) {
				const lane: Item = { id: `${e.id}~${l}`, lane: true, h: 24, w: 0, feeders: [prev], takers: [] };
				items.set(lane.id, lane);
				cols[l].push(lane);
				items.get(prev)?.takers.push(lane.id);
				prev = lane.id;
			}
			items.get(e.to.node)?.feeders.push(prev);
			items.get(prev)?.takers.push(e.to.node);
		}
		// the order in a column: as the board has it now, then by the mean place of the feeders (and of the takers back)
		const yNow = (it: Item) => nodes.find((n) => n.id === it.id)?.y ?? 0;
		for (const col of cols) col.sort((a, b) => yNow(a) - yNow(b));
		const pos = new Map<string, number>();
		const index = () => {
			for (const col of cols)
				col.forEach((it, i) => {
					pos.set(it.id, i);
				});
		};
		index();
		const mean = (list: string[]) => (list.length ? list.reduce((s, id) => s + (pos.get(id) ?? 0), 0) / list.length : Number.NaN);
		for (let sweep = 0; sweep < 4; sweep++) {
			const range = sweep % 2 === 0 ? cols.slice(1) : cols.slice(0, -1).reverse();
			for (const col of range) {
				const key = new Map(col.map((it) => [it.id, mean(sweep % 2 === 0 ? it.feeders : it.takers)]));
				col.sort((a, b) => {
					const ka = key.get(a.id) as number;
					const kb = key.get(b.id) as number;
					return (Number.isNaN(ka) ? (pos.get(a.id) ?? 0) : ka) - (Number.isNaN(kb) ? (pos.get(b.id) ?? 0) : kb);
				});
				col.forEach((it, i) => {
					pos.set(it.id, i);
				});
			}
		}
		// heights: each card as near the middle of what feeds it as the cards above it allow; a card that only feeds,
		// near the middle of what it feeds (a second pass from the right)
		const mid = new Map<string, number>();
		const place = (col: Item[], want: (it: Item) => number) => {
			let floor = Number.NEGATIVE_INFINITY;
			for (const it of col) {
				const w = want(it);
				const y = Math.max(floor, Number.isNaN(w) ? floor : w - it.h / 2);
				const yy = Number.isFinite(y) ? y : 0;
				mid.set(it.id, yy + it.h / 2);
				floor = yy + it.h + (it.lane ? rowGap / 2 : rowGap);
			}
		};
		const avg = (list: string[]) => (list.length ? list.reduce((s, id) => s + (mid.get(id) ?? 0), 0) / list.length : Number.NaN);
		for (const col of cols) place(col, (it) => avg(it.feeders));
		for (let l = depth - 2; l >= 0; l--) place(cols[l], (it) => (it.feeders.length ? (mid.get(it.id) as number) : avg(it.takers)));
		// a wire that jumps columns runs from port to port: a card of a column between that stands on its line steps
		// up or down out of it (whichever is the shorter way), pushing its neighbours in that column along
		const at = (id: string) => (mid.get(id) ?? 0) - size(id).h / 2;
		const portY = (id: string, port: string) => {
			const n = nodes.find((x) => x.id === id) as BoardNode;
			if (port === OUT) return at(id) + 18;
			const i = Math.max(0, portsOf(n).inputs.findIndex((p) => p.id === port));
			return at(id) + 36 + (MODES[n.kind].length > 1 ? 40 : 0) + 6 + i * 24 + 12;
		};
		for (let pass = 0; pass < 3; pass++) {
			for (const e of board.edges) {
				if (comp.get(e.from.node) !== c) continue;
				const la = layer.get(e.from.node) ?? 0;
				const lb = layer.get(e.to.node) ?? 0;
				if (lb - la < 2) continue;
				const y1 = portY(e.from.node, OUT);
				const y2 = portY(e.to.node, e.to.port);
				const lo = Math.min(y1, y2) - 16;
				const hi = Math.max(y1, y2) + 16;
				for (let l = la + 1; l < lb; l++) {
					const real = cols[l].filter((it) => !it.lane);
					for (const it of real) {
						const top0 = at(it.id);
						if (top0 > hi || top0 + it.h < lo) continue;
						const up = top0 + it.h - lo;
						const down = hi - top0;
						const dy = up <= down ? -up : down;
						mid.set(it.id, (mid.get(it.id) ?? 0) + dy);
						// the column stays in order without a card on a card
						const sorted = [...real].sort((x, y) => at(x.id) - at(y.id));
						const k = sorted.indexOf(it);
						if (dy < 0)
							for (let j = k - 1; j >= 0; j--) {
								const over = at(sorted[j].id) + sorted[j].h + rowGap - at(sorted[j + 1].id);
								if (over > 0) mid.set(sorted[j].id, (mid.get(sorted[j].id) ?? 0) - over);
							}
						else
							for (let j = k + 1; j < sorted.length; j++) {
								const over = at(sorted[j - 1].id) + sorted[j - 1].h + rowGap - at(sorted[j].id);
								if (over > 0) mid.set(sorted[j].id, (mid.get(sorted[j].id) ?? 0) + over);
							}
					}
				}
			}
		}
		// the band starts at `top`
		const band = ids.map((id) => (mid.get(id) ?? 0) - size(id).h / 2);
		const shift = top - Math.min(...band);
		let x = origin.x;
		for (const col of cols) {
			for (const it of col) if (!it.lane) out[it.id] = { x: Math.round(x), y: Math.round((mid.get(it.id) ?? 0) - it.h / 2 + shift) };
			x += Math.max(0, ...col.map((it) => it.w)) + colGap;
		}
		top = Math.max(...ids.map((id) => (out[id]?.y ?? top) + size(id).h)) + rowGap * 2;
	}
	return out;
}

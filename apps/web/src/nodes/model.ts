// The node canvas's board document (wish 108): nodes, typed ports, wires, the order a chain runs in and when a result
// is stale. Pure code: no editor, no React, no fetch — the store, the runners and the window build on it.
// Saved with the project as TProject.boards (services/storage/service.ts copies the field). Only ids of Media assets
// and plain values are kept: never a File, a studio fileId or a cloud reference id (those die in hours).

export type PortType = "text" | "audio" | "picture" | "video";

/** Face swap is not a node (it is being removed from the product). */
export type NodeKind = "text" | "audio" | "picture" | "video" | "voice" | "lipsync" | "dub";

/** Where a media node's value comes from. typed: text only; generate: the generator of that kind. */
export type NodeMode = "typed" | "file" | "media" | "timeline" | "generate";

export const NODE_KINDS: readonly NodeKind[] = ["text", "audio", "picture", "video", "voice", "lipsync", "dub"];
export const PORT_TYPES: readonly PortType[] = ["text", "audio", "picture", "video"];

/** The modes each kind offers, the first one is the default. Transform kinds (voice, lipsync, dub) have none. */
export const MODES: Record<NodeKind, readonly NodeMode[]> = {
	text: ["typed", "timeline", "generate"],
	audio: ["file", "media", "timeline"],
	picture: ["file", "media", "timeline", "generate"],
	video: ["file", "media", "timeline", "generate"],
	voice: [],
	lipsync: [],
	dub: [],
};

/** The type of what each kind makes (one out-port per node, id "out"). */
export const OUT_TYPE: Record<NodeKind, PortType> = {
	text: "text",
	audio: "audio",
	picture: "picture",
	video: "video",
	voice: "audio",
	lipsync: "video",
	dub: "video",
};

export interface InPort {
	id: string;
	/** What may be wired in: the first is the port's own type; an audio port also takes a video (the clip's sound). */
	accepts: readonly PortType[];
	/** Many wires (reference pictures); otherwise a new wire replaces the old one. */
	many?: boolean;
	/** The node cannot run without it. */
	required?: boolean;
	/** English label, shown through t(). */
	label: string;
}

export interface OutPort {
	id: "out";
	type: PortType;
	label: string;
}

export interface NodePorts {
	inputs: InPort[];
	outputs: OutPort[];
}

/** A piece of the source a node was taken from. A picked file is imported into Media at once and kept as {from:"media"}. */
export type SourceRef =
	| { from: "media"; id: string }
	| {
			from: "clip";
			elementId: string;
			trackId: string;
			mediaId: string;
			name: string;
			type: "video" | "image" | "audio" | "text";
			/** Seconds of the source: trimStart and duration × retime rate. */
			trim?: { from: number; length: number };
			/** Text clips: the words. */
			text?: string;
	  }
	| { from: "span"; start: number; end: number; what: "audio-under" | "mix" | "frame" | "words" };

/** What a node made: a Media asset (picture, sound, video) or a text. */
export interface NodeOutput {
	type: PortType;
	text?: string;
	mediaId?: string;
	/** Seconds of the asset to use (a timeline piece); absent = the whole asset. */
	trim?: { from: number; length: number };
	name?: string;
	seconds?: number;
	costUsd?: number;
	model?: string;
	/** The timeline clip a Lipsync or Dub result was made from. */
	sourceClip?: Extract<SourceRef, { from: "clip" }>;
	madeAt: number;
	/** nodeSig() of the node when this was made: differs from the current one → stale. */
	sig: string;
}

/** A job that was going when the board was saved, picked up again on open (decision 7). */
export interface NodeJob {
	api: "studio" | "cloud" | "voice";
	id?: string;
	startedAt: number;
	modelId?: string;
	nextLipsyncModelId?: string;
	/** Original total approved ceiling for an accepted voice→lipsync dub (USD, including zero). */
	dubBudgetUsd?: number;
	/** Stop requested while the known Studio job was still unverified. Only explicit Retry resumes monitoring. */
	waitStopped?: true;
	/** The sig the result will carry. */
	sig: string;
	sourceClip?: Extract<SourceRef, { from: "clip" }>;
}

export interface BoardNode {
	id: string;
	kind: NodeKind;
	mode?: NodeMode;
	x: number;
	y: number;
	w?: number;
	h?: number;
	title?: string;
	/** The node's settings (model, prompt, voice, aspect…), plain JSON only. */
	params: Record<string, unknown>;
	source?: SourceRef;
	output?: NodeOutput;
	/** Earlier results, newest first. */
	takes?: NodeOutput[];
	job?: NodeJob;
}

export interface PortRef {
	node: string;
	port: string;
}

export interface BoardEdge {
	id: string;
	from: PortRef;
	to: PortRef;
}

export interface BoardView {
	x: number;
	y: number;
	zoom: number;
}

export interface Board {
	id: string;
	name: string;
	nodes: BoardNode[];
	edges: BoardEdge[];
	view: BoardView;
	updatedAt: number;
}

/** TProject.boards: every board of the project and the one shown first. */
export interface BoardsDoc {
	v: 1;
	shown: string;
	list: Board[];
}

/** Independent project copies retain the board, Media picks, completed output and takes, but cannot
 *  follow or cancel the original project's accepted service orders. The source doc is untouched. */
export function boardsForProjectCopy(doc: BoardsDoc): BoardsDoc {
	// Old snapshots are not validated until the canvas opens. Do not make an otherwise
	// copyable project fail on malformed or missing optional board data.
	if (!Array.isArray(doc.list)) return doc;
	return { ...doc, list: doc.list.map((board) => !board || !Array.isArray(board.nodes) ? board : ({
		...board,
		nodes: board.nodes.map((node) => {
			if (!node || typeof node !== "object") return node;
			const { job: _job, ...copy } = node;
			return copy;
		}),
	})) };
}

export const MAX_TAKES = 12;

// ─── ids ──────────────────────────────────────────────────────────────────────────────────────────────────────────

let counter = 0;
export function newId(prefix: string): string {
	counter = (counter + 1) % 1e6;
	return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ─── ports ────────────────────────────────────────────────────────────────────────────────────────────────────────

const OUT_LABEL: Record<PortType, string> = { text: "Text", audio: "Sound", picture: "Picture", video: "Video" };

export function modeOf(node: Pick<BoardNode, "kind" | "mode">): NodeMode | undefined {
	const modes = MODES[node.kind];
	if (!modes.length) return undefined;
	return node.mode && modes.includes(node.mode) ? node.mode : modes[0];
}

/** The ports of a node, by its kind and mode. */
export function portsOf(node: Pick<BoardNode, "kind" | "mode">): NodePorts {
	const out: OutPort[] = [{ id: "out", type: OUT_TYPE[node.kind], label: OUT_LABEL[OUT_TYPE[node.kind]] }];
	const mode = modeOf(node);
	const inputs: InPort[] = [];
	switch (node.kind) {
		case "text":
			if (mode === "generate") inputs.push({ id: "idea", accepts: ["text"], label: "Idea" });
			break;
		case "picture":
			if (mode === "generate") {
				inputs.push({ id: "prompt", accepts: ["text"], label: "Prompt" });
				inputs.push({ id: "refs", accepts: ["picture"], many: true, label: "References" });
			}
			break;
		case "video":
			if (mode === "generate") {
				inputs.push({ id: "prompt", accepts: ["text"], label: "Prompt" });
				inputs.push({ id: "start", accepts: ["picture"], label: "First frame" });
				inputs.push({ id: "end", accepts: ["picture"], label: "Last frame" });
				inputs.push({ id: "refs", accepts: ["picture"], many: true, label: "References" });
				inputs.push({ id: "clip", accepts: ["video"], label: "Video" });
				inputs.push({ id: "sound", accepts: ["audio", "video"], label: "Sound" });
			}
			break;
		case "voice":
			// unwired: the node's own params.text
			inputs.push({ id: "text", accepts: ["text"], label: "Text" });
			break;
		case "lipsync":
			inputs.push({ id: "face", accepts: ["video", "picture"], required: true, label: "Video or picture" });
			inputs.push({ id: "sound", accepts: ["audio", "video"], required: true, label: "Sound" });
			break;
		case "dub":
			inputs.push({ id: "video", accepts: ["video"], required: true, label: "Video" });
			break;
		case "audio":
			break;
	}
	return { inputs, outputs: out };
}

export function inPort(node: Pick<BoardNode, "kind" | "mode">, portId: string): InPort | undefined {
	return portsOf(node).inputs.find((p) => p.id === portId);
}

/** Type rule alone: same type, plus a video's sound into an audio port, plus what the port lists. */
export function typeFits(from: PortType, port: Pick<InPort, "accepts">): boolean {
	return port.accepts.includes(from);
}

// ─── graph ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function nodeById(board: Board, id: string): BoardNode | undefined {
	return board.nodes.find((n) => n.id === id);
}

/** Wires into a node, in port order then wire order. */
export function edgesInto(board: Board, nodeId: string): BoardEdge[] {
	const node = nodeById(board, nodeId);
	if (!node) return [];
	const order = portsOf(node).inputs.map((p) => p.id);
	return board.edges
		.filter((e) => e.to.node === nodeId)
		.sort((a, b) => order.indexOf(a.to.port) - order.indexOf(b.to.port));
}

export function edgesFrom(board: Board, nodeId: string): BoardEdge[] {
	return board.edges.filter((e) => e.from.node === nodeId);
}

/** Would a wire from → to close a loop (to already feeds from)? */
export function wouldCycle(board: Board, fromNode: string, toNode: string): boolean {
	if (fromNode === toNode) return true;
	const seen = new Set<string>();
	const stack = [toNode];
	while (stack.length) {
		const id = stack.pop() as string;
		if (id === fromNode) return true;
		if (seen.has(id)) continue;
		seen.add(id);
		for (const e of edgesFrom(board, id)) stack.push(e.to.node);
	}
	return false;
}

export type ConnectRefusal = "no-node" | "no-port" | "self" | "type" | "cycle" | "same";
export type ConnectCheck = { ok: true; replaces?: string[] } | { ok: false; reason: ConnectRefusal };

/** Can an out-port be wired into an in-port? `replaces`: the wire(s) a single in-port drops for the new one. */
export function canConnect(board: Board, from: PortRef, to: PortRef): ConnectCheck {
	const a = nodeById(board, from.node);
	const b = nodeById(board, to.node);
	if (!a || !b) return { ok: false, reason: "no-node" };
	if (a.id === b.id) return { ok: false, reason: "self" };
	const out = portsOf(a).outputs.find((p) => p.id === from.port);
	const port = inPort(b, to.port);
	if (!out || !port) return { ok: false, reason: "no-port" };
	if (!typeFits(out.type, port)) return { ok: false, reason: "type" };
	const existing = board.edges.filter((e) => e.to.node === b.id && e.to.port === port.id);
	if (existing.some((e) => e.from.node === a.id && e.from.port === from.port)) return { ok: false, reason: "same" };
	if (wouldCycle(board, a.id, b.id)) return { ok: false, reason: "cycle" };
	return port.many || !existing.length ? { ok: true } : { ok: true, replaces: existing.map((e) => e.id) };
}

/** A node and everything that feeds it, feeders first. */
export function upstreamOrder(board: Board, nodeId: string): string[] {
	const out: string[] = [];
	const done = new Set<string>();
	const visit = (id: string, path: Set<string>) => {
		if (done.has(id) || path.has(id) || !nodeById(board, id)) return;
		path.add(id);
		for (const e of edgesInto(board, id)) visit(e.from.node, path);
		path.delete(id);
		done.add(id);
		out.push(id);
	};
	visit(nodeId, new Set());
	return out;
}

/** A node and everything it feeds, in an order where each comes after all its feeders that are in the list. */
export function downstreamOrder(board: Board, nodeId: string): string[] {
	const reach = new Set<string>();
	const stack = [nodeId];
	while (stack.length) {
		const id = stack.pop() as string;
		if (reach.has(id) || !nodeById(board, id)) continue;
		reach.add(id);
		for (const e of edgesFrom(board, id)) stack.push(e.to.node);
	}
	return topoOrder(board).filter((id) => reach.has(id));
}

/** Every node, feeders first (Kahn; nodes on a loop, which validate() never lets in, are left out). */
export function topoOrder(board: Board): string[] {
	const indeg = new Map<string, number>(board.nodes.map((n) => [n.id, 0]));
	for (const e of board.edges) if (indeg.has(e.to.node) && indeg.has(e.from.node)) indeg.set(e.to.node, (indeg.get(e.to.node) ?? 0) + 1);
	const queue = board.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
	const out: string[] = [];
	while (queue.length) {
		const id = queue.shift() as string;
		out.push(id);
		for (const e of edgesFrom(board, id)) {
			const d = (indeg.get(e.to.node) ?? 0) - 1;
			indeg.set(e.to.node, d);
			if (d === 0) queue.push(e.to.node);
		}
	}
	return out;
}

/** What is wired into each in-port: the feeders' outputs (missing ones left out). */
export type NodeInputs = Record<string, NodeOutput[]>;

export function inputsOf(board: Board, nodeId: string): NodeInputs {
	const inputs: NodeInputs = {};
	for (const e of edgesInto(board, nodeId)) {
		const out = nodeById(board, e.from.node)?.output;
		if (!out) continue;
		(inputs[e.to.port] ??= []).push(out);
	}
	return inputs;
}

/** Required in-ports with no wire. */
export function missingInputs(board: Board, nodeId: string): InPort[] {
	const node = nodeById(board, nodeId);
	if (!node) return [];
	const wired = new Set(edgesInto(board, nodeId).map((e) => e.to.port));
	return portsOf(node).inputs.filter((p) => p.required && !wired.has(p.id));
}

// ─── freshness ────────────────────────────────────────────────────────────────────────────────────────────────────

/** JSON with sorted keys: the same settings give the same string. */
export function stableJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	const obj = value as Record<string, unknown>;
	return `{${Object.keys(obj)
		.filter((k) => obj[k] !== undefined)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
		.join(",")}}`;
}

/** FNV-1a, 2 × 32 bits: short, stable, enough to tell settings apart. */
export function hash(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x01000193 ^ text.length;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193) >>> 0;
		b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
	}
	return a.toString(36) + b.toString(36);
}

/** What identifies a made output for the nodes it feeds: a new take is a new identity. */
export function outputKey(out: NodeOutput | undefined): string {
	if (!out) return "-";
	return `${out.sig}/${out.mediaId ?? hash(out.text ?? "")}/${out.trim ? `${out.trim.from}+${out.trim.length}` : ""}/${out.madeAt}`;
}

/** The signature a node's output must carry to be fresh: its kind, mode, settings, source and what is wired in. */
export function nodeSig(board: Board, nodeId: string): string {
	const node = nodeById(board, nodeId);
	if (!node) return "";
	const wires = edgesInto(board, nodeId).map((e) => `${e.to.port}<${outputKey(nodeById(board, e.from.node)?.output)}`);
	return hash(stableJson({ k: node.kind, m: modeOf(node) ?? null, p: node.params, s: node.source ?? null, w: wires }));
}

export type Freshness = "empty" | "fresh" | "stale";

/** empty: nothing made; stale: made, but a setting, the source or something upstream changed since. */
export function freshness(board: Board, nodeId: string): Freshness {
	const memo = new Map<string, Freshness>();
	const of = (id: string, path: Set<string>): Freshness => {
		const known = memo.get(id);
		if (known) return known;
		const node = nodeById(board, id);
		let f: Freshness = "empty";
		if (node?.output && !path.has(id)) {
			path.add(id);
			f = node.output.sig === nodeSig(board, id) ? "fresh" : "stale";
			if (f === "fresh") for (const e of edgesInto(board, id)) if (of(e.from.node, path) !== "fresh") f = "stale";
			path.delete(id);
		}
		memo.set(id, f);
		return f;
	};
	return of(nodeId, new Set());
}

export function videoSourceOfNode(board: Board, nodeId: string): Extract<SourceRef, { from: "clip" }> | undefined {
	const node = nodeById(board, nodeId);
	const port = node?.kind === "lipsync" ? "face" : node?.kind === "dub" ? "video" : undefined;
	if (!port) return undefined;
	const wire = edgesInto(board, nodeId).find((edge) => edge.to.port === port);
	const source = wire && nodeById(board, wire.from.node)?.source;
	return source?.from === "clip" && source.type === "video" ? source : undefined;
}

/** Only the current take may replace the video clip that fed a Lipsync or Dub node. */
export function replacementSource(board: Board | undefined, nodeId: string, output: NodeOutput | undefined): Extract<SourceRef, { from: "clip" }> | undefined {
	if (!board || !output?.mediaId) return undefined;
	const node = nodeById(board, nodeId);
	if (!node?.output || outputKey(node.output) !== outputKey(output) || freshness(board, nodeId) !== "fresh") return undefined;
	const source = videoSourceOfNode(board, nodeId);
	const original = output.sourceClip;
	if (!source || (original && stableJson(source) !== stableJson(original))) return undefined;
	return source;
}

/** Media-node modes whose value is picked, not made: without a pick nothing can make it. */
export function isPicked(node: BoardNode): boolean {
	const m = modeOf(node);
	return m === "file" || m === "media";
}

/** Earlier generated takes can only take over output in a mode that does not derive it from a chosen source. */
export function canPickTake(node: BoardNode): boolean {
	const mode = modeOf(node);
	return mode === undefined || mode === "generate" || (mode === "timeline" && node.source?.from === "span");
}

/**
 * The output a node has without a run: typed words, a picked Media asset, a timeline clip's piece (or a text clip's
 * words). undefined: the node must be run (generate, voice, lipsync, dub, a timeline span) or has nothing picked yet.
 */
export function immediateOutput(board: Board, nodeId: string): NodeOutput | undefined {
	const node = nodeById(board, nodeId);
	if (!node) return undefined;
	const mode = modeOf(node);
	const type = OUT_TYPE[node.kind];
	const sig = nodeSig(board, nodeId);
	const keep = node.output;
	const same = (o: Omit<NodeOutput, "madeAt" | "sig">): NodeOutput => {
		const unchanged = keep && keep.text === o.text && keep.mediaId === o.mediaId && stableJson(keep.trim) === stableJson(o.trim);
		return { ...(unchanged ? keep : {}), ...o, madeAt: unchanged ? keep.madeAt : Date.now(), sig };
	};
	if (node.kind === "text" && mode === "typed") return same({ type, text: typeof node.params.text === "string" ? node.params.text : "" });
	const src = node.source;
	if (!src) return undefined;
	if ((mode === "file" || mode === "media") && src.from === "media") return same({ type, mediaId: src.id, ...(keep?.mediaId === src.id && keep.name !== undefined && { name: keep.name }) });
	if (mode === "timeline" && src.from === "clip") {
		if (node.kind === "text") return src.type === "text" && src.text !== undefined ? same({ type, text: src.text }) : undefined;
		if (src.type === "text" || !src.mediaId) return undefined;
		return same({ type, mediaId: src.mediaId, name: src.name, ...(src.trim && { trim: src.trim, seconds: src.trim.length }) });
	}
	return undefined;
}

/** Gives every node that needs no run its current output (after an edit). Same board when nothing changed. */
export function settle(board: Board): Board {
	let next = board;
	for (const id of topoOrder(board)) {
		const out = immediateOutput(next, id);
		const node = nodeById(next, id) as BoardNode;
		if (!out || stableJson(out) === stableJson(node.output)) continue;
		next = { ...next, nodes: next.nodes.map((n) => (n.id === id ? { ...n, output: out } : n)) };
	}
	return next;
}

// ─── planning a press ─────────────────────────────────────────────────────────────────────────────────────────────

export type RunScope = "node" | "downstream";

export interface PlanStep {
	nodeId: string;
	/** The node already has a fresh result: this press makes another take. */
	again: boolean;
}

export type BlockReason = "pick" | "input";
export interface PlanBlock {
	nodeId: string;
	reason: BlockReason;
	/** input: the required ports with no wire. */
	ports?: string[];
}

export interface RunPlanResult {
	steps: PlanStep[];
	blocked: PlanBlock[];
}

/**
 * What a press really runs. «node»: the node and, before it, every feeder whose result is missing or stale, in order.
 * «downstream»: the node, then every node it feeds (with their own missing feeders). Fresh feeders are skipped; the
 * pressed node always runs (again: true when it was fresh). A picked node with nothing picked, or a required port with
 * no wire, blocks the plan.
 */
export function planRun(board: Board, nodeId: string, scope: RunScope = "node"): RunPlanResult {
	const targets = scope === "downstream" ? downstreamOrder(board, nodeId) : [nodeId];
	const want = new Set<string>();
	for (const t of targets) for (const id of upstreamOrder(board, t)) want.add(id);
	const steps: PlanStep[] = [];
	const blocked: PlanBlock[] = [];
	const willRun = new Set<string>();
	for (const id of topoOrder(board)) {
		if (!want.has(id)) continue;
		const node = nodeById(board, id) as BoardNode;
		const pressed = id === nodeId || (scope === "downstream" && targets.includes(id));
		const feederRuns = edgesInto(board, id).some((e) => willRun.has(e.from.node));
		const f = freshness(board, id);
		if (!pressed && f === "fresh" && !feederRuns) continue;
		if (isPicked(node) || (modeOf(node) === "timeline" && !node.source)) {
			// a picked value is not made by a run (settle() keeps it current); nothing picked blocks
			if (f !== "fresh") blocked.push({ nodeId: id, reason: "pick" });
			continue;
		}
		const missing = missingInputs(board, id);
		if (missing.length) {
			blocked.push({ nodeId: id, reason: "input", ports: missing.map((p) => p.id) });
			continue;
		}
		willRun.add(id);
		steps.push({ nodeId: id, again: f === "fresh" && pressed && !feederRuns });
	}
	return { steps, blocked };
}

/**
 * The board's one «Run»: every node that is not made yet or is out of date, in order, made once — nothing that is
 * fresh runs again (no new takes). A node that needs the person (nothing picked, a required port with no wire) is in
 * `blocked`, and every node after it waits out this run; the other chains on the board run all the same.
 */
export function planBoard(board: Board): RunPlanResult {
	const steps: PlanStep[] = [];
	const blocked: PlanBlock[] = [];
	const willRun = new Set<string>();
	const held = new Set<string>();
	for (const id of topoOrder(board)) {
		const node = nodeById(board, id) as BoardNode;
		const feeders = edgesInto(board, id).map((e) => e.from.node);
		if (feeders.some((f) => held.has(f))) {
			held.add(id);
			continue;
		}
		const f = freshness(board, id);
		if (f === "fresh" && !feeders.some((x) => willRun.has(x))) continue;
		if (isPicked(node) || (modeOf(node) === "timeline" && !node.source)) {
			if (f !== "fresh") {
				blocked.push({ nodeId: id, reason: "pick" });
				held.add(id);
			}
			continue;
		}
		const missing = missingInputs(board, id);
		if (missing.length) {
			blocked.push({ nodeId: id, reason: "input", ports: missing.map((p) => p.id) });
			held.add(id);
			continue;
		}
		willRun.add(id);
		steps.push({ nodeId: id, again: false });
	}
	return { steps, blocked };
}

/** A plan without the steps in `out` and every step after them (they wait for what cannot run now). */
export function dropSteps<P extends { steps: PlanStep[] }>(board: Board, plan: P, out: ReadonlySet<string>): P {
	if (!out.size) return plan;
	const gone = new Set<string>();
	for (const id of out) for (const d of downstreamOrder(board, id)) gone.add(d);
	return { ...plan, steps: plan.steps.filter((s) => !gone.has(s.nodeId)) };
}

// ─── creating ─────────────────────────────────────────────────────────────────────────────────────────────────────

const KIND_TITLE: Record<NodeKind, string> = {
	text: "Text",
	audio: "Audio",
	picture: "Picture",
	video: "Video",
	voice: "Voice",
	lipsync: "Lipsync",
	dub: "Dub",
};

export function kindTitle(kind: NodeKind): string {
	return KIND_TITLE[kind];
}

export function makeNode(kind: NodeKind, at: { x: number; y: number }, init: Partial<Omit<BoardNode, "id" | "kind">> = {}): BoardNode {
	const node: BoardNode = { id: newId("n"), kind, x: at.x, y: at.y, params: {}, ...init };
	const mode = MODES[kind][0];
	if (mode && !node.mode) node.mode = mode;
	return node;
}

export function makeEdge(from: PortRef, to: PortRef): BoardEdge {
	return { id: newId("e"), from: { ...from }, to: { ...to } };
}

export function emptyBoard(name = "Board 1"): Board {
	return { id: newId("b"), name, nodes: [], edges: [], view: { x: 0, y: 0, zoom: 1 }, updatedAt: Date.now() };
}

/** Which AI hub section was open when the canvas was opened: the empty board starts with the matching nodes. */
export type StarterHint = "image" | "video" | "lipsync" | "dub" | "voice";

export function starterBoard(hint?: StarterHint, name?: string): Board {
	const board = emptyBoard(name);
	const add = (kind: NodeKind, x: number, y: number, mode?: NodeMode) => {
		const n = makeNode(kind, { x, y }, mode ? { mode } : {});
		board.nodes.push(n);
		return n;
	};
	const wire = (a: BoardNode, b: BoardNode, port: string) => board.edges.push(makeEdge({ node: a.id, port: "out" }, { node: b.id, port }));
	switch (hint) {
		case "image":
			add("picture", 0, 0, "generate");
			break;
		case "video":
			add("video", 0, 0, "generate");
			break;
		case "voice": {
			const t = add("text", 0, 0);
			wire(t, add("voice", 360, 0), "text");
			break;
		}
		case "lipsync": {
			const v = add("video", 0, 0, "media");
			const t = add("text", 0, 260);
			const voice = add("voice", 360, 260);
			const l = add("lipsync", 720, 100);
			wire(t, voice, "text");
			wire(v, l, "face");
			wire(voice, l, "sound");
			break;
		}
		case "dub": {
			const v = add("video", 0, 0, "media");
			wire(v, add("dub", 360, 0), "video");
			break;
		}
	}
	return board;
}

export function emptyDoc(hint?: StarterHint): BoardsDoc {
	const board = starterBoard(hint);
	return { v: 1, shown: board.id, list: [board] };
}

// ─── loading a saved document ─────────────────────────────────────────────────────────────────────────────────────

const LEGACY_NODE_MODELS: Partial<Record<NodeKind, Readonly<Record<string, string>>>> = {
	picture: {
		"own/qwen-image-21": "modal/qwen-image-2.1",
		"own/h3-image": "modal/h3-image",
		"own/h3-image-quick": "modal/h3-image-quick",
	},
	video: {
		"own/minimax-h3-t2v": "modal/h3-video/text",
		"own/minimax-h3-t2v-quick": "modal/h3-video-quick/text",
	},
	voice: {
		"own/qwen3-tts": "modal/qwen3-tts",
		"wavespeed-ai/qwen3-tts/text-to-speech": "modal/qwen3-tts",
	},
	lipsync: { "own/latentsync16": "modal/latentsync-1.6" },
	dub: { "own/latentsync16": "modal/latentsync-1.6" },
};

/** Legacy provider choices are discarded; only exact model equivalents migrate. Unknown models stay visible and are refused. */
export function migrateNodeParams(kind: NodeKind, saved: Record<string, unknown>): Record<string, unknown> {
	const params = { ...saved };
	delete params.service;
	if (typeof params.model === "string") {
		const model = LEGACY_NODE_MODELS[kind]?.[params.model];
		if (model) params.model = model;
	}
	return params;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const optNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const optStr = (v: unknown) => (typeof v === "string" ? v : undefined);

function readTrim(v: unknown): { from: number; length: number } | undefined {
	if (!isObj(v)) return undefined;
	const from = optNum(v.from);
	const length = optNum(v.length);
	return from !== undefined && length !== undefined && from >= 0 && length > 0 ? { from, length } : undefined;
}

function readSource(v: unknown): SourceRef | undefined {
	if (!isObj(v)) return undefined;
	if (v.from === "media" && isStr(v.id)) return { from: "media", id: v.id };
	if (v.from === "clip" && isStr(v.elementId) && isStr(v.trackId) && typeof v.mediaId === "string") {
		const type = v.type === "video" || v.type === "image" || v.type === "audio" || v.type === "text" ? v.type : undefined;
		if (!type) return undefined;
		const trim = readTrim(v.trim);
		const text = optStr(v.text);
		return { from: "clip", elementId: v.elementId, trackId: v.trackId, mediaId: v.mediaId, name: optStr(v.name) ?? "", type, ...(trim && { trim }), ...(text !== undefined && { text }) };
	}
	if (v.from === "span" && (v.what === "audio-under" || v.what === "mix" || v.what === "frame" || v.what === "words")) {
		const start = optNum(v.start);
		const end = optNum(v.end);
		if (start === undefined || end === undefined || end < start) return undefined;
		return { from: "span", start, end, what: v.what };
	}
	return undefined;
}

export function readOutput(v: unknown): NodeOutput | undefined {
	if (!isObj(v) || !PORT_TYPES.includes(v.type as PortType) || typeof v.sig !== "string") return undefined;
	const type = v.type as PortType;
	const text = optStr(v.text);
	const mediaId = isStr(v.mediaId) ? v.mediaId : undefined;
	if (type === "text" ? text === undefined : !mediaId) return undefined;
	const trim = readTrim(v.trim);
	const out: NodeOutput = { type, madeAt: num(v.madeAt, 0), sig: v.sig };
	if (text !== undefined) out.text = text;
	if (mediaId) out.mediaId = mediaId;
	if (trim) out.trim = trim;
	const name = optStr(v.name);
	if (name !== undefined) out.name = name;
	const seconds = optNum(v.seconds);
	if (seconds !== undefined) out.seconds = seconds;
	const cost = optNum(v.costUsd);
	if (cost !== undefined) out.costUsd = cost;
	const model = optStr(v.model);
	if (model !== undefined) out.model = model;
	const sourceClip = readSource(v.sourceClip);
	if (sourceClip?.from === "clip" && sourceClip.type === "video") out.sourceClip = sourceClip;
	return out;
}

function readJob(v: unknown): NodeJob | undefined {
	if (!isObj(v) || (v.api !== "studio" && v.api !== "cloud" && v.api !== "voice")) return undefined;
	const sourceClip = readSource(v.sourceClip);
	const dubBudgetUsd = v.api === "voice" ? optNum(v.dubBudgetUsd) : undefined;
	return { api: v.api, ...(isStr(v.id) && { id: v.id }), startedAt: num(v.startedAt, 0), sig: optStr(v.sig) ?? "", ...(isStr(v.modelId) && { modelId: v.modelId }), ...(isStr(v.nextLipsyncModelId) && { nextLipsyncModelId: v.nextLipsyncModelId }), ...(dubBudgetUsd !== undefined && dubBudgetUsd >= 0 && { dubBudgetUsd }), ...(v.api !== "cloud" && isStr(v.id) && v.waitStopped === true && { waitStopped: true as const }), ...(sourceClip?.from === "clip" && sourceClip.type === "video" && { sourceClip }) };
}

/** Plain JSON only (drops functions, Files, Blobs, cycles), at most 64 KB a node. */
function readParams(v: unknown): Record<string, unknown> {
	if (!isObj(v)) return {};
	try {
		const text = JSON.stringify(v);
		if (!text || text.length > 65536) return {};
		const back = JSON.parse(text);
		return isObj(back) ? back : {};
	} catch {
		return {};
	}
}

function readNode(v: unknown): BoardNode | undefined {
	if (!isObj(v) || !isStr(v.id) || !NODE_KINDS.includes(v.kind as NodeKind)) return undefined;
	const kind = v.kind as NodeKind;
	const node: BoardNode = { id: v.id, kind, x: num(v.x, 0), y: num(v.y, 0), params: migrateNodeParams(kind, readParams(v.params)) };
	const modes = MODES[kind];
	if (modes.length) node.mode = modes.includes(v.mode as NodeMode) ? (v.mode as NodeMode) : modes[0];
	const w = optNum(v.w);
	const h = optNum(v.h);
	if (w !== undefined && w > 0) node.w = w;
	if (h !== undefined && h > 0) node.h = h;
	const title = optStr(v.title);
	if (title) node.title = title;
	const source = readSource(v.source);
	if (source) node.source = source;
	const output = readOutput(v.output);
	if (output && output.type === OUT_TYPE[kind]) node.output = output;
	if (Array.isArray(v.takes)) {
		const takes = v.takes
			.map(readOutput)
			.filter((o): o is NodeOutput => !!o && o.type === OUT_TYPE[kind])
			.slice(0, MAX_TAKES);
		if (takes.length) node.takes = takes;
	}
	const job = readJob(v.job);
	if (job) node.job = job;
	return node;
}

/** A saved board, cleaned: unknown kinds, bad wires (missing node or port, wrong type, a second wire into a single port, loops) are dropped. */
export function validateBoard(v: unknown): Board | undefined {
	if (!isObj(v) || !isStr(v.id)) return undefined;
	const nodes: BoardNode[] = [];
	const ids = new Set<string>();
	for (const raw of Array.isArray(v.nodes) ? v.nodes : []) {
		const n = readNode(raw);
		if (n && !ids.has(n.id)) {
			ids.add(n.id);
			nodes.push(n);
		}
	}
	const view = isObj(v.view) ? { x: num(v.view.x, 0), y: num(v.view.y, 0), zoom: Math.min(4, Math.max(0.1, num(v.view.zoom, 1))) } : { x: 0, y: 0, zoom: 1 };
	const board: Board = { id: v.id, name: optStr(v.name) || "Board", nodes, edges: [], view, updatedAt: num(v.updatedAt, 0) };
	const edgeIds = new Set<string>();
	for (const raw of Array.isArray(v.edges) ? v.edges : []) {
		if (!isObj(raw) || !isStr(raw.id) || edgeIds.has(raw.id) || !isObj(raw.from) || !isObj(raw.to)) continue;
		const from = { node: String(raw.from.node ?? ""), port: String(raw.from.port ?? "") };
		const to = { node: String(raw.to.node ?? ""), port: String(raw.to.port ?? "") };
		const check = canConnect(board, from, to);
		if (!check.ok || check.replaces) continue;
		edgeIds.add(raw.id);
		board.edges.push({ id: raw.id, from, to });
	}
	return board;
}

/** TProject.boards as saved (or anything else): a clean document, or undefined when there is no board in it. */
export function validateBoards(v: unknown): BoardsDoc | undefined {
	if (!isObj(v)) return undefined;
	const list: Board[] = [];
	const ids = new Set<string>();
	for (const raw of Array.isArray(v.list) ? v.list : []) {
		const b = validateBoard(raw);
		if (b && !ids.has(b.id)) {
			ids.add(b.id);
			list.push(b);
		}
	}
	if (!list.length) return undefined;
	const shown = isStr(v.shown) && ids.has(v.shown) ? v.shown : list[0].id;
	return { v: 1, shown, list };
}

type MediaIdentity = { id: string; name: string };

export function replaceBoardMedia(board: Board, from: MediaIdentity, to: MediaIdentity): Board {
	const clip = (source?: Extract<SourceRef, { from: "clip" }>) =>
		source?.mediaId === from.id
			? { ...source, mediaId: to.id, name: source.name === from.name ? to.name : source.name }
			: source;
	const output = (value: NodeOutput): NodeOutput =>
		value.mediaId === from.id
			? { ...value, mediaId: to.id, name: value.name === from.name ? to.name : value.name }
			: value;
	const nodes = board.nodes.map((node) => {
		const source = node.source?.from === "media" && node.source.id === from.id
			? { ...node.source, id: to.id }
			: node.source?.from === "clip" ? clip(node.source) : node.source;
		const result = node.output && output(node.output);
		const takes = node.takes?.map(output);
		if (source === node.source && result === node.output && takes?.every((take, i) => take === node.takes?.[i]) !== false) return node;
		return { ...node, source, output: result, takes };
	});
	return nodes.every((node, i) => node === board.nodes[i]) ? board : settle({ ...board, nodes });
}

export function replaceBoardsMedia(doc: BoardsDoc, from: MediaIdentity, to: MediaIdentity): BoardsDoc {
	const list = doc.list.map((board) => replaceBoardMedia(board, from, to));
	return list.every((board, i) => board === doc.list[i]) ? doc : { ...doc, list };
}

/** Outputs whose Media asset is gone (removed from Media) are emptied; takes too. Returns the same board when nothing changed. */
export function dropMissingMedia(board: Board, has: (mediaId: string) => boolean): Board {
	let changed = false;
	const keep = (o: NodeOutput | undefined) => !o || o.type === "text" || (!!o.mediaId && has(o.mediaId));
	const nodes = board.nodes.map((n) => {
		const outOk = keep(n.output);
		const takes = n.takes?.filter((o) => keep(o));
		const sourceOk = n.source?.from !== "media" || has(n.source.id);
		if (outOk && takes?.length === n.takes?.length && sourceOk) return n;
		changed = true;
		const next: BoardNode = { ...n };
		if (!outOk) delete next.output;
		if (takes?.length) next.takes = takes;
		else delete next.takes;
		if (!sourceOk) delete next.source;
		return next;
	});
	return changed ? { ...board, nodes } : board;
}

import { describe, expect, test } from "bun:test";
import {
	type Board,
	type BoardNode,
	canConnect,
	downstreamOrder,
	emptyBoard,
	freshness,
	inputsOf,
	makeEdge,
	makeNode,
	type NodeKind,
	type NodeMode,
	nodeSig,
	planRun,
	portsOf,
	replacementSource,
	settle,
	starterBoard,
	upstreamOrder,
	validateBoards,
} from "../model";
import { createStubEngine, type NodeRunner, onCancel, priceChain, type RunnerTable } from "../types";

const add = (b: Board, kind: NodeKind, mode?: NodeMode, params: Record<string, unknown> = {}): BoardNode => {
	const n = makeNode(kind, { x: 0, y: 0 }, { ...(mode && { mode }), params });
	b.nodes.push(n);
	return n;
};
const wire = (b: Board, a: BoardNode, to: BoardNode, port: string) => {
	b.edges.push(makeEdge({ node: a.id, port: "out" }, { node: to.id, port }));
};
const made = (b: Board, n: BoardNode, mediaId = `m-${n.id}`) => {
	const i = b.nodes.findIndex((x) => x.id === n.id);
	b.nodes[i] = { ...b.nodes[i], output: { type: portsOf(n).outputs[0].type, mediaId, madeAt: Date.now(), sig: nodeSig(b, n.id) } };
};

/** Text (typed) → Voice → Lipsync ← Video (from Media). */
function chain() {
	let b = emptyBoard();
	const text = add(b, "text", "typed", { text: "Hello" });
	const voice = add(b, "voice");
	const video = add(b, "video", "media");
	b.nodes[2] = { ...video, source: { from: "media", id: "clip1" } };
	const lip = add(b, "lipsync");
	wire(b, text, voice, "text");
	wire(b, video, lip, "face");
	wire(b, voice, lip, "sound");
	b = settle(b);
	return { b, text, voice, video, lip };
}

describe("ports and wires", () => {
	test("only matching types connect; a video's sound goes into an audio port", () => {
		const b = emptyBoard();
		const t = add(b, "text");
		const pic = add(b, "picture", "media");
		const vid = add(b, "video", "media");
		const aud = add(b, "audio", "media");
		const gen = add(b, "video", "generate");
		const lip = add(b, "lipsync");
		const voice = add(b, "voice");
		expect(canConnect(b, { node: t.id, port: "out" }, { node: voice.id, port: "text" }).ok).toBe(true);
		expect(canConnect(b, { node: pic.id, port: "out" }, { node: gen.id, port: "start" }).ok).toBe(true);
		expect(canConnect(b, { node: vid.id, port: "out" }, { node: lip.id, port: "sound" }).ok).toBe(true);
		expect(canConnect(b, { node: pic.id, port: "out" }, { node: lip.id, port: "face" }).ok).toBe(true);
		expect(canConnect(b, { node: aud.id, port: "out" }, { node: lip.id, port: "face" })).toEqual({ ok: false, reason: "type" });
		expect(canConnect(b, { node: t.id, port: "out" }, { node: gen.id, port: "start" })).toEqual({ ok: false, reason: "type" });
		expect(canConnect(b, { node: t.id, port: "out" }, { node: pic.id, port: "prompt" })).toEqual({ ok: false, reason: "no-port" });
	});

	test("a single port: a new wire replaces the old; references take many", () => {
		const b = emptyBoard();
		const p1 = add(b, "picture", "media");
		const p2 = add(b, "picture", "media");
		const gen = add(b, "video", "generate");
		wire(b, p1, gen, "start");
		wire(b, p1, gen, "refs");
		expect(canConnect(b, { node: p2.id, port: "out" }, { node: gen.id, port: "start" })).toEqual({ ok: true, replaces: [b.edges[0].id] });
		expect(canConnect(b, { node: p2.id, port: "out" }, { node: gen.id, port: "refs" })).toEqual({ ok: true });
		expect(canConnect(b, { node: p1.id, port: "out" }, { node: gen.id, port: "refs" })).toEqual({ ok: false, reason: "same" });
	});

	test("a loop is refused", () => {
		const b = emptyBoard();
		const t = add(b, "text", "generate");
		const p = add(b, "picture", "generate");
		const v = add(b, "video", "generate");
		wire(b, p, v, "start");
		expect(canConnect(b, { node: p.id, port: "out" }, { node: p.id, port: "refs" })).toEqual({ ok: false, reason: "self" });
		const p2 = add(b, "picture", "generate");
		wire(b, p, p2, "refs");
		expect(canConnect(b, { node: p2.id, port: "out" }, { node: p.id, port: "refs" })).toEqual({ ok: false, reason: "cycle" });
		expect(t.kind).toBe("text");
	});

	test("ports follow the mode", () => {
		expect(portsOf({ kind: "picture", mode: "media" }).inputs).toEqual([]);
		expect(portsOf({ kind: "picture", mode: "generate" }).inputs.map((p) => p.id)).toEqual(["prompt", "refs"]);
		expect(portsOf({ kind: "video", mode: "generate" }).inputs.map((p) => p.id)).toEqual(["prompt", "start", "end", "refs", "clip", "sound"]);
		expect(portsOf({ kind: "dub" }).outputs[0].type).toBe("video");
	});
});

describe("order and freshness", () => {
	test("upstream and downstream orders", () => {
		const { b, text, voice, video, lip } = chain();
		const up = upstreamOrder(b, lip.id);
		expect(up.indexOf(text.id)).toBeLessThan(up.indexOf(voice.id));
		expect(up.at(-1)).toBe(lip.id);
		expect(up).toContain(video.id);
		expect(downstreamOrder(b, text.id)).toEqual([text.id, voice.id, lip.id]);
	});

	test("Run on a lipsync with no voice yet runs voice then lipsync; with a fresh voice only the lipsync", () => {
		const { b, voice, lip } = chain();
		expect(planRun(b, lip.id).steps.map((s) => s.nodeId)).toEqual([voice.id, lip.id]);
		made(b, voice);
		expect(planRun(b, lip.id)).toEqual({ steps: [{ nodeId: lip.id, again: false }], blocked: [] });
		made(b, lip);
		expect(planRun(b, lip.id).steps).toEqual([{ nodeId: lip.id, again: true }]);
	});

	test("editing the words marks voice and lipsync stale, not the video; a new voice take marks only the lipsync", () => {
		const { b, text, voice, video, lip } = chain();
		made(b, voice);
		made(b, lip);
		expect([freshness(b, voice.id), freshness(b, lip.id)]).toEqual(["fresh", "fresh"]);
		const edited = settle({ ...b, nodes: b.nodes.map((n) => (n.id === text.id ? { ...n, params: { text: "Bye" } } : n)) });
		expect(freshness(edited, voice.id)).toBe("stale");
		expect(freshness(edited, lip.id)).toBe("stale");
		expect(freshness(edited, video.id)).toBe("fresh");
		made(b, voice, "another-take");
		expect(freshness(b, voice.id)).toBe("fresh");
		expect(freshness(b, lip.id)).toBe("stale");
		expect(planRun(b, lip.id).steps.map((s) => s.nodeId)).toEqual([lip.id]);
		expect(inputsOf(b, lip.id).sound[0].mediaId).toBe("another-take");
	});

	test("a paid take targets the source clip, even if the new wire carries the same file and trim", () => {
		const { b, voice, video, lip } = chain();
		const source = { from: "clip", type: "video", elementId: "a", trackId: "row", mediaId: "clip1", name: "A", trim: { from: 1, length: 2 } } as const;
		b.nodes = b.nodes.map((node) => node.id === video.id ? { ...node, mode: "timeline", source } : node);
		const board = settle(b);
		made(board, voice);
		made(board, lip);
		const last = board.nodes.find((node) => node.id === lip.id)?.output;
		if (!last) throw new Error("Lipsync take is missing");
		last.sourceClip = source;
		expect(replacementSource(board, lip.id, last)?.elementId).toBe("a");

		const switched = { ...board, nodes: board.nodes.map((node) => node.id === video.id ? { ...node, source: { ...source, elementId: "b" } } : node) };
		const repriced = settle(switched);
		expect(replacementSource(repriced, lip.id, last)).toBeUndefined();
	});

	test("a missing pick or a missing wire blocks", () => {
		const b = emptyBoard();
		const v = add(b, "video", "media");
		const lip = add(b, "lipsync");
		wire(b, v, lip, "face");
		const plan = planRun(b, lip.id);
		expect(plan.blocked).toEqual([
			{ nodeId: v.id, reason: "pick" },
			{ nodeId: lip.id, reason: "input", ports: ["sound"] },
		]);
	});

	test("run from here: the node and its dependents", () => {
		const { b, text, voice, lip } = chain();
		expect(planRun(b, text.id, "downstream").steps.map((s) => s.nodeId)).toEqual([text.id, voice.id, lip.id]);
	});

	test("a timeline clip piece is its output at once; a text clip gives its words", () => {
		let b = emptyBoard();
		const a = add(b, "audio", "timeline");
		b.nodes[0] = { ...a, source: { from: "clip", elementId: "e", trackId: "t", mediaId: "m", name: "x", type: "video", trim: { from: 2, length: 3 } } };
		const t = add(b, "text", "timeline");
		b.nodes[1] = { ...t, source: { from: "clip", elementId: "e2", trackId: "t2", mediaId: "", name: "", type: "text", text: "Hi" } };
		b = settle(b);
		expect(b.nodes[0].output).toMatchObject({ type: "audio", mediaId: "m", trim: { from: 2, length: 3 } });
		expect(b.nodes[1].output).toMatchObject({ type: "text", text: "Hi" });
		expect(freshness(b, a.id)).toBe("fresh");
	});
});

describe("chain price and the stub engine", () => {
	const quote = (usd: number, extra = {}): NodeRunner => ({
		price: () => ({ usd, steps: usd ? 1 : 0, ...extra }),
		run: async (node, _in, ctl) => ({ type: portsOf(node).outputs[0].type, mediaId: `r-${node.id}`, madeAt: Date.now(), sig: ctl.sig, costUsd: usd }),
	});

	test("one price for the steps that will run", async () => {
		const { b, voice, lip } = chain();
		const table: RunnerTable = { voice: quote(0.01, { estimated: true }), lipsync: quote(0.2) };
		const engine = createStubEngine(table, { board: () => b, setOutput() {}, setJob() {}, setRun() {}, projectId: () => "p" });
		const price = await priceChain(table, engine.plan(b, lip.id), b);
		expect(price).toMatchObject({ usd: 0.21, steps: 2, estimated: true });
		made(b, voice);
		expect((await engine.priceOf(engine.plan(b, lip.id), b)).usd).toBe(0.2);
		const cached: RunnerTable = { ...table, lipsync: quote(0.2, { cached: true }) };
		expect((await priceChain(cached, engine.plan(b, lip.id), b)).usd).toBe(0);
	});

	test("the stub runs the plan in order and writes each output", async () => {
		let { b, voice, lip } = chain();
		const runs: string[] = [];
		const engine = createStubEngine(
			{ voice: quote(0.01), lipsync: quote(0.2) },
			{
				board: () => b,
				setOutput: (_bid, id, out) => {
					runs.push(id);
					b = { ...b, nodes: b.nodes.map((n) => (n.id === id ? { ...n, output: out } : n)) };
				},
				setJob() {},
				setRun() {},
				projectId: () => "p",
			},
		);
		const report = await engine.run(engine.plan(b, lip.id));
		expect(runs).toEqual([voice.id, lip.id]);
		expect(report).toMatchObject({ done: [voice.id, lip.id], cancelled: false, usd: 0.21 });
		expect(freshness(b, lip.id)).toBe("fresh");
	});
});

describe("job cancellation", () => {
	test("cancelling before a job is followed still reaches the service, and a later cancel fires once", () => {
		const early = new AbortController();
		let earlyStops = 0;
		early.abort();
		const offEarly = onCancel(early.signal, () => earlyStops++);
		expect(earlyStops).toBe(1);
		offEarly();

		const later = new AbortController();
		let laterStops = 0;
		const offLater = onCancel(later.signal, () => laterStops++);
		later.abort();
		offLater();
		expect(laterStops).toBe(1);
	});
});

describe("loading a saved document", () => {
	test("bad nodes and wires are dropped, good ones kept", () => {
		const { b, voice, lip } = chain();
		const raw = JSON.parse(
			JSON.stringify({
				v: 1,
				shown: "nope",
				list: [
					{
						...b,
						nodes: [...b.nodes, { id: "fs", kind: "faceswap", x: 0, y: 0, params: {} }, { id: voice.id, kind: "voice" }],
						edges: [...b.edges, { id: "bad", from: { node: lip.id, port: "out" }, to: { node: voice.id, port: "text" } }, { id: "ghost", from: { node: "x", port: "out" }, to: { node: lip.id, port: "face" } }],
					},
					{ nope: true },
				],
			}),
		);
		const doc = validateBoards(raw);
		expect(doc?.list.length).toBe(1);
		expect(doc?.shown).toBe(b.id);
		expect(doc?.list[0].nodes.map((n) => n.id)).toEqual(b.nodes.map((n) => n.id));
		expect(doc?.list[0].edges.map((e) => e.id)).toEqual(b.edges.map((e) => e.id));
		expect(validateBoards(undefined)).toBeUndefined();
		expect(validateBoards({ list: [] })).toBeUndefined();
	});

	test("only known fields survive (no file ids, no Files)", () => {
		const b = emptyBoard();
		const n = add(b, "picture", "generate");
		const raw = { v: 1, shown: b.id, list: [{ ...b, nodes: [{ ...n, fileId: "abc", output: { type: "picture", mediaId: "m", sig: "s", madeAt: 1, fileId: "abc", refId: "r" } }] }] };
		const doc = validateBoards(raw);
		expect(JSON.stringify(doc)).not.toContain("abc");
		expect(doc?.list[0].nodes[0].output).toEqual({ type: "picture", mediaId: "m", sig: "s", madeAt: 1 });
	});

	test("starter boards are valid", () => {
		for (const hint of ["image", "video", "lipsync", "dub", "voice"] as const) {
			const b = starterBoard(hint);
			const doc = validateBoards({ v: 1, shown: b.id, list: [b] });
			expect(doc?.list[0].edges.length).toBe(b.edges.length);
		}
	});
});

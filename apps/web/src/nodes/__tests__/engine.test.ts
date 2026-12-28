import { describe, expect, test } from "bun:test";
import { createEngine, type StepCtl } from "../engine";
import { type Board, type BoardNode, freshness, makeEdge, makeNode, type NodeInputs, type NodeJob, type NodeOutput, settle } from "../model";
import type { EngineHooks, NodeRun, NodeRunner, PreviewQuoteCache, RunnerTable } from "../types";

// A board Text (typed) → Voice → Lipsync ← Video (from Media), and a hooks harness that keeps it like the store does.
function lipsyncBoard() {
	const text = makeNode("text", { x: 0, y: 0 }, { params: { text: "Hello there" } });
	const video = makeNode("video", { x: 0, y: 200 }, { mode: "media", source: { from: "media", id: "m-video" } });
	const voice = makeNode("voice", { x: 300, y: 0 });
	const lip = makeNode("lipsync", { x: 600, y: 100 });
	let board: Board = {
		id: "b1",
		name: "Board",
		nodes: [text, video, voice, lip],
		edges: [makeEdge({ node: text.id, port: "out" }, { node: voice.id, port: "text" }), makeEdge({ node: voice.id, port: "out" }, { node: lip.id, port: "sound" }), makeEdge({ node: video.id, port: "out" }, { node: lip.id, port: "face" })],
		view: { x: 0, y: 0, zoom: 1 },
		updatedAt: 0,
	};
	board = settle(board);
	const runs: Record<string, NodeRun> = {};
	const jobs: Array<[string, NodeJob | undefined]> = [];
	const hooks: EngineHooks = {
		board: (id) => (id === board.id ? board : undefined),
		setOutput: (_b, n, o) => {
			board = { ...board, nodes: board.nodes.map((x) => (x.id === n ? { ...x, output: o } : x)) };
		},
		setJob: (_b, n, j) => {
			jobs.push([n, j]);
			board = { ...board, nodes: board.nodes.map((x) => (x.id === n ? (j ? { ...x, job: j } : (({ job: _, ...rest }) => rest)(x)) : x)) };
		},
		setRun: (n, r) => {
			if (r === null) delete runs[n];
			else runs[n] = { ...runs[n], ...r, status: r.status ?? runs[n]?.status ?? "idle" } as NodeRun;
		},
		projectId: () => "p1",
	};
	return {
		ids: { text: text.id, video: video.id, voice: voice.id, lip: lip.id },
		get board() {
			return board;
		},
		set board(b: Board) {
			board = b;
		},
		runs,
		jobs,
		hooks,
	};
}

const out = (type: NodeOutput["type"], extra: Partial<NodeOutput> = {}): NodeOutput => ({ type, mediaId: `m-${Math.random().toString(36).slice(2, 8)}`, madeAt: Date.now(), sig: "", ...extra });

test("canvas previews share pending quotes and a purchase checks the current price", async () => {
	const b = lipsyncBoard();
	const cache: PreviewQuoteCache = new WeakMap();
	const prices: Array<boolean | undefined> = [];
	let actualPrice = 0.01;
	let account = "a".repeat(64);
	let orders = 0;
	const engine = createEngine({
		voice: {
			price: (_node, _inputs, { again } = {}) => {
				prices.push(again);
				return { usd: actualPrice, steps: 1, account };
			},
			run: async (_node, _inputs, ctl) => {
				orders++;
				expect(ctl).toMatchObject({ budgetUsd: 0.02, quotedUsd: 0.02, budgetAccount: account });
				return out("audio");
			},
		},
	}, b.hooks, { limitUsd: () => 0.1 });
	const plan = engine.plan(b.board, b.ids.voice);
	const [boardQuote, cardQuote] = await Promise.all([
		engine.priceOf(plan, b.board, cache),
		engine.priceOf(plan, b.board, cache),
	]);
	expect(boardQuote.usd).toBe(0.01);
	expect(cardQuote.usd).toBe(0.01);
	expect(prices).toEqual([false]);
	const take = { ...plan, steps: plan.steps.map((step) => ({ ...step, again: true })) };
	expect((await engine.priceOf(take, b.board, cache)).usd).toBe(0.01);
	actualPrice = 0.02;
	expect((await engine.run(plan, cardQuote)).failed?.error).toContain("The price has changed.");
	expect(prices).toEqual([false, true, false]);
	expect(orders).toBe(0);
	const refreshed = await engine.priceOf(plan, b.board);
	account = "b".repeat(64);
	expect((await engine.run(plan, refreshed)).failed?.error).toContain("The generation account changed.");
	expect(orders).toBe(0);
	const current = await engine.priceOf(plan, b.board);
	expect((await engine.run(plan, current)).done).toContain(b.ids.voice);
	expect(orders).toBe(1);
});

test("canvas voice waits for consent to the reservation and carries its ceiling and account together", async () => {
	const board = lipsyncBoard();
	const account = "a".repeat(64);
	let allow = false;
	let started = 0;
	const engine = createEngine({
		voice: {
			price: () => ({ usd: 0.019, steps: 1, estimated: true, account }),
			run: async (_node, _inputs, ctl) => {
				started++;
				expect(ctl).toMatchObject({ budgetUsd: 0.019, budgetAccount: account });
				return out("audio", { costUsd: 0.008 });
			},
		},
	}, board.hooks, { limitUsd: () => 0.01, confirm: async (price) => {
		expect(price.usd).toBe(0.019);
		return allow;
	} });
	expect((await engine.run(engine.plan(board.board, board.ids.voice))).cancelled).toBe(true);
	expect(started).toBe(0);
	allow = true;
	expect((await engine.run(engine.plan(board.board, board.ids.voice))).usd).toBe(0.008);
	expect(started).toBe(1);
});

test("a result is never written into another project's board (a duplicated project keeps the board and node ids)", async () => {
	const harness = lipsyncBoard();
	const written: string[] = [];
	const jobs: string[] = [];
	let project = "p1";
	const runner: NodeRunner = {
		price: () => ({ usd: 0, steps: 1 }),
		run: async (_node, _inputs, ctl) => {
			// the user opened another project while the node was running
			project = "p2";
			ctl.onJob?.({ api: "voice", id: "id", startedAt: 42, sig: ctl.sig });
			return out("audio");
		},
	};
	const hooks: EngineHooks = {
		...harness.hooks,
		projectId: () => project,
		setOutput: (_b, n) => {
			written.push(n);
		},
		setJob: (_board, node) => jobs.push(node),
	};
	const engine = createEngine({ voice: runner }, hooks);
	const plan = engine.plan(harness.board, harness.ids.voice);
	await engine.run(plan);
	expect(written).toEqual([]);
	expect(jobs).toEqual([]);
});

test("changing an upstream prompt while it runs blocks the obsolete downstream lipsync", async () => {
	const b = lipsyncBoard();
	let lipsyncCalls = 0;
	const voice: NodeRunner = {
		price: () => ({ usd: 0.1, steps: 1 }),
		run: async () => {
			b.board = settle({
				...b.board,
				nodes: b.board.nodes.map((node) => node.id === b.ids.text ? { ...node, params: { text: "A newer script" } } : node),
			});
			return out("audio", { costUsd: 0.1 });
		},
	};
	const lip: NodeRunner = {
		price: () => ({ usd: 0.2, steps: 1 }),
		run: async () => {
			lipsyncCalls++;
			return out("video");
		},
	};
	const engine = createEngine({ voice, lipsync: lip }, b.hooks);
	const report = await engine.run(engine.plan(b.board, b.ids.lip));
	expect(lipsyncCalls).toBe(0);
	expect(report.done).toEqual([b.ids.voice]);
	expect(report.failed?.nodeId).toBe(b.ids.lip);
	expect(freshness(b.board, b.ids.voice)).toBe("stale");
});

test("changing project while approving a price cannot run an identical board in the new project", async () => {
	const b = lipsyncBoard();
	const provider = standIns();
	let projectId = "p1";
	const engine = createEngine(provider.table, { ...b.hooks, projectId: () => projectId }, {
		limitUsd: () => 0,
		confirm: async () => {
			projectId = "duplicate";
			return true;
		},
	});
	const report = await engine.run(engine.plan(b.board, b.ids.lip));
	expect(report.cancelled).toBe(true);
	expect(provider.calls).toEqual([]);
});

interface Call {
	kind: string;
	inputs: NodeInputs;
	ctl: StepCtl;
}

/** Stand-in runners: voice $0.01, lipsync $0.20 (or cached), each recording its call. */
function standIns(o: { failVoice?: string; holdLip?: boolean; cachedLip?: boolean; voiceUsd?: number } = {}) {
	const calls: Call[] = [];
	let release: () => void = () => {};
	const voice: NodeRunner = {
		price: (_n, inputs) => ({ usd: o.voiceUsd ?? 0.01, steps: 1, estimated: !inputs.text?.length }),
		run: async (node: BoardNode, inputs, ctl) => {
			calls.push({ kind: node.kind, inputs, ctl: ctl as StepCtl });
			ctl.onStage("Voice", 0.5);
			ctl.onJob?.({ api: "voice", id: "job-voice", startedAt: Date.now(), sig: ctl.sig });
			if (o.failVoice) throw new Error(o.failVoice);
			return out("audio", { costUsd: o.voiceUsd ?? 0.01, seconds: 2 });
		},
	};
	const lipsync: NodeRunner = {
		price: () => (o.cachedLip ? { usd: 0, steps: 1, cached: true } : { usd: 0.2, steps: 1 }),
		run: async (node, inputs, ctl) => {
			calls.push({ kind: node.kind, inputs, ctl: ctl as StepCtl });
			ctl.onJob?.({ api: "studio", id: "job-lip", startedAt: Date.now(), sig: ctl.sig });
			if (o.holdLip)
				await new Promise<void>((resolve, reject) => {
					release = resolve;
					ctl.signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")));
				});
			return out("video", { costUsd: 0.2 });
		},
		reattach: async (_node, job) => (job.id === "job-lip" ? out("video", { costUsd: 0 }) : null),
	};
	const table: RunnerTable = { voice, lipsync };
	return { table, calls, release: () => release() };
}

describe("the node engine", () => {
	test("plan: a press on Lipsync runs the voice first; fresh results are skipped; a fresh node makes a new take", async () => {
		const b = lipsyncBoard();
		const s = standIns();
		const e = createEngine(s.table, b.hooks);
		const plan = e.plan(b.board, b.ids.lip);
		expect(plan.steps.map((x) => x.nodeId)).toEqual([b.ids.voice, b.ids.lip]);
		expect(plan.blocked).toEqual([]);
		await e.run(plan);
		expect(freshness(b.board, b.ids.lip)).toBe("fresh");
		const again = e.plan(b.board, b.ids.lip);
		expect(again.steps).toEqual([{ nodeId: b.ids.lip, again: true }]);
	});

	test("one price for the chain: the sum of what will run, marked estimated when a step's inputs are not made yet", async () => {
		const b = lipsyncBoard();
		const e = createEngine(standIns().table, b.hooks);
		const price = await e.priceOf(e.plan(b.board, b.ids.lip), b.board);
		expect(price.usd).toBe(0.21);
		expect(price.steps).toBe(2);
		expect(price.estimated).toBe(true);
		expect(Object.keys(price.perNode).sort()).toEqual([b.ids.voice, b.ids.lip].sort());
		const cached = createEngine(standIns({ cachedLip: true }).table, b.hooks);
		const p2 = await cached.priceOf(cached.plan(b.board, b.ids.lip), b.board);
		expect(p2.usd).toBe(0.01);
		expect(p2.steps).toBe(1);
	});

	test("run in order: the lipsync gets the voice's result; stages, jobs and results land on the nodes; the report sums the cost", async () => {
		const b = lipsyncBoard();
		const s = standIns();
		const e = createEngine(s.table, b.hooks);
		const report = await e.run(e.plan(b.board, b.ids.lip));
		expect(s.calls.map((c) => c.kind)).toEqual(["voice", "lipsync"]);
		const voiceOut = b.board.nodes.find((n) => n.id === b.ids.voice)?.output;
		expect(s.calls[1].inputs.sound?.[0].mediaId).toBe(voiceOut?.mediaId as string);
		expect(s.calls[1].inputs.face?.[0].mediaId).toBe("m-video");
		expect(s.calls[0].inputs.text?.[0].text).toBe("Hello there");
		expect(report).toEqual({ done: [b.ids.voice, b.ids.lip], cancelled: false, usd: 0.21 });
		expect(b.runs[b.ids.voice].status).toBe("done");
		expect(b.runs[b.ids.lip].status).toBe("done");
		expect(s.calls.every((c) => c.ctl.projectId === "p1")).toBe(true);
		// the job was saved while it ran and cleared at the end
		expect(b.jobs.some(([n, j]) => n === b.ids.lip && j?.id === "job-lip")).toBe(true);
		expect(b.board.nodes.every((n) => !n.job)).toBe(true);
		// The exact voice quote is reserved first. The estimated lipsync gets the remaining consent.
		expect(s.calls[0].ctl.budgetUsd).toBe(0.01);
		expect(s.calls[1].ctl.budgetUsd).toBe(0.2);
	});

	test("a failure in the middle stops the chain with the service's own sentence on that node", async () => {
		const b = lipsyncBoard();
		const s = standIns({ failVoice: "WaveSpeed's balance is empty. Top it up in Settings → Services." });
		const e = createEngine(s.table, b.hooks);
		const report = await e.run(e.plan(b.board, b.ids.lip));
		expect(report.failed).toEqual({ nodeId: b.ids.voice, error: "WaveSpeed's balance is empty. Top it up in Settings → Services." });
		expect(s.calls.map((c) => c.kind)).toEqual(["voice"]);
		expect(b.runs[b.ids.voice]).toMatchObject({ status: "error", error: "WaveSpeed's balance is empty. Top it up in Settings → Services." });
		expect(b.runs[b.ids.lip]).toBeUndefined();
		expect(b.board.nodes.find((n) => n.id === b.ids.lip)?.output).toBeUndefined();
	});

	test("cancel: the running node stops, its job is dropped, the finished voice keeps its result", async () => {
		const b = lipsyncBoard();
		const s = standIns({ holdLip: true });
		const e = createEngine(s.table, b.hooks);
		const running = e.run(e.plan(b.board, b.ids.lip));
		for (let i = 0; i < 50 && s.calls.length < 2; i++) await new Promise((r) => setTimeout(r, 2));
		expect(e.running()).toEqual([b.ids.lip]);
		e.cancel(b.ids.lip);
		const report = await running;
		expect(report.cancelled).toBe(true);
		expect(report.done).toEqual([b.ids.voice]);
		expect(b.runs[b.ids.lip].status).toBe("cancelled");
		expect(b.board.nodes.find((n) => n.id === b.ids.lip)?.job).toBeUndefined();
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.output).toBeDefined();
		expect(e.running()).toEqual([]);
	});

	test("a paid file finishing during Stop is kept and no downstream task is submitted", async () => {
		const b = lipsyncBoard();
		let accepted!: () => void;
		let finish!: () => void;
		const started = new Promise<void>((resolve) => { accepted = resolve; });
		const importing = new Promise<void>((resolve) => { finish = resolve; });
		let downstream = 0;
		const e = createEngine({
			voice: {
				price: () => ({ usd: 0.01, steps: 1 }),
				run: async (_node, _inputs, ctl) => {
					ctl.onJob?.({ api: "voice", id: "paid", startedAt: 1, sig: ctl.sig });
					accepted();
					await importing;
					return out("audio", { mediaId: "already-paid", costUsd: 0.01 });
				},
			},
			lipsync: {
				price: () => ({ usd: 0.02, steps: 1 }),
				run: async () => { downstream++; return out("video"); },
			},
		}, b.hooks);
		const running = e.run(e.plan(b.board, b.ids.lip));
		await started;
		e.cancel(b.ids.voice);
		finish();
		expect(await running).toMatchObject({ cancelled: true, done: [b.ids.voice], usd: 0.01 });
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)).toMatchObject({ output: { mediaId: "already-paid" } });
		expect(downstream).toBe(0);
	});

	test("staleness: new words make the voice and the lipsync stale, and the next press makes both again", async () => {
		const b = lipsyncBoard();
		const s = standIns();
		const e = createEngine(s.table, b.hooks);
		await e.run(e.plan(b.board, b.ids.lip));
		b.board = settle({ ...b.board, nodes: b.board.nodes.map((n) => (n.id === b.ids.text ? { ...n, params: { text: "Other words" } } : n)) });
		expect(freshness(b.board, b.ids.voice)).toBe("stale");
		expect(freshness(b.board, b.ids.lip)).toBe("stale");
		expect(freshness(b.board, b.ids.video)).toBe("fresh");
		const plan = e.plan(b.board, b.ids.lip);
		expect(plan.steps.map((x) => [x.nodeId, x.again])).toEqual([
			[b.ids.voice, false],
			[b.ids.lip, false],
		]);
	});

	test("a wire missing blocks the press before anything is spent", async () => {
		const b = lipsyncBoard();
		b.board = { ...b.board, edges: b.board.edges.filter((x) => x.to.port !== "face") };
		const s = standIns();
		const e = createEngine(s.table, b.hooks);
		const report = await e.run(e.plan(b.board, b.ids.lip));
		expect(report.failed).toEqual({ nodeId: b.ids.lip, error: "Connect the inputs first" });
		expect(s.calls).toEqual([]);
	});

	test("a sum above the spend limit asks once; a no runs nothing", async () => {
		const b = lipsyncBoard();
		const s = standIns();
		let asked = 0;
		const no = createEngine(s.table, b.hooks, { limitUsd: () => 0.1, confirm: async () => (asked++, false) });
		const r1 = await no.run(no.plan(b.board, b.ids.lip));
		expect(r1.cancelled).toBe(true);
		expect(asked).toBe(1);
		expect(s.calls).toEqual([]);
		const under = createEngine(s.table, b.hooks, { limitUsd: () => 1, confirm: async () => (asked++, false) });
		await under.run(under.plan(b.board, b.ids.lip));
		expect(asked).toBe(1);
		expect(s.calls.length).toBe(2);
	});

	test("two presses at once pay once: the second waits for the first's flight", async () => {
		const b = lipsyncBoard();
		const s = standIns({ holdLip: true });
		const e = createEngine(s.table, b.hooks);
		const plan = e.plan(b.board, b.ids.lip);
		const a = e.run(plan);
		for (let i = 0; i < 50 && s.calls.length < 2; i++) await new Promise((r) => setTimeout(r, 2));
		const second = e.run(e.plan(b.board, b.ids.lip));
		await new Promise((r) => setTimeout(r, 5));
		s.release();
		const [ra, rb] = await Promise.all([a, second]);
		expect(s.calls.filter((c) => c.kind === "lipsync").length).toBe(1);
		expect(ra.done).toContain(b.ids.lip);
		expect(rb.done).toContain(b.ids.lip);
	});

	test.each([false, true])("shared orders retain their original authorization when a branch stops (stop both: %s)", async (stopBoth) => {
		const b = lipsyncBoard();
		const sibling = makeNode("lipsync", { x: 700, y: 400 });
		const wires = b.board.edges.filter((edge) => edge.to.node === b.ids.lip).map((edge) => makeEdge(edge.from, { ...edge.to, node: sibling.id }));
		b.board = settle({ ...b.board, nodes: [...b.board.nodes, sibling], edges: [...b.board.edges, ...wires] });
		let release!: () => void;
		const held = new Promise<void>((resolve) => { release = resolve; });
		const calls: string[] = [];
		let accepted!: () => void;
		const ordered = new Promise<void>((resolve) => { accepted = resolve; });
		const engine = createEngine({
			voice: {
				price: () => ({ usd: 0.1, steps: 1 }),
				run: async (node, _inputs, ctl) => {
					calls.push(node.id);
					ctl.onJob?.({ api: "cloud", id: "same-order", startedAt: 1, sig: ctl.sig });
					accepted();
					await held;
					ctl.signal.throwIfAborted();
					return out("audio", { costUsd: 0.1 });
				},
				reattach: async (_node, job) => {
					expect(stopBoth).toBe(true);
					expect(job.id).toBe("same-order");
					return null;
				},
			},
			lipsync: {
				price: () => ({ usd: 0.2, steps: 1 }),
				run: async (node, _inputs, ctl) => {
					calls.push(node.id);
					expect((ctl as StepCtl).budgetUsd).toBe(0.2);
					return out("video", { costUsd: 0.2 });
				},
			},
		}, b.hooks);
		const firstPlan = engine.plan(b.board, b.ids.lip);
		const first = engine.run(firstPlan, await engine.priceOf(firstPlan, b.board));
		await ordered;
		const otherPlan = engine.plan(b.board, sibling.id);
		const shown = await engine.priceOf(otherPlan, b.board);
		expect(shown.usd).toBe(0.2);
		const other = engine.run(otherPlan, shown);
		await Bun.sleep(0);
		expect(b.runs[sibling.id].status).toBe("waiting");
		engine.cancel(b.ids.lip);
		if (stopBoth) engine.cancel(sibling.id);
		release();
		const [stopped, completed] = await Promise.all([first, other]);
		expect(stopped.cancelled).toBe(true);
		expect(completed.cancelled).toBe(stopBoth);
		if (stopBoth) {
			expect(calls).toEqual([b.ids.voice]);
			const retry = engine.plan(b.board, b.ids.voice);
			const recoveryQuote = await engine.priceOf(retry, b.board);
			expect(recoveryQuote.usd).toBe(0);
			expect((await engine.run(retry, recoveryQuote)).failed?.error).toContain("previous job ended");
			expect(calls).toEqual([b.ids.voice]);
			return;
		}
		expect(completed.done).toEqual([b.ids.voice, sibling.id]);
		expect(calls).toEqual([b.ids.voice, sibling.id]);
		expect(stopped.usd).toBe(0.1);
		expect(completed.usd).toBe(0.2);
	});

	test("a second quote returning after the first result keeps that result", async () => {
		const b = lipsyncBoard();
		let quotes = 0;
		let runs = 0;
		let finishQuote = () => {};
		const voice: NodeRunner = {
			price: async () => {
				if (++quotes === 2) await new Promise<void>((resolve) => { finishQuote = resolve; });
				return { usd: 0.01, steps: 1 };
			},
			run: async () => { runs++; return out("audio", { costUsd: 0.01 }); },
		};
		const e = createEngine({ voice }, b.hooks);
		const plan = e.plan(b.board, b.ids.voice);
		const first = e.run(plan);
		const second = e.run(plan);
		await first;
		finishQuote();
		expect(await second).toMatchObject({ done: [b.ids.voice], usd: 0 });
		expect(runs).toBe(1);
	});

	test("retry follows an accepted job even if a new quote is offline", async () => {
		const b = lipsyncBoard();
		let runs = 0;
		let pickups = 0;
		const voice: NodeRunner = {
			price: () => {
				if (runs) throw new Error("Prices are offline");
				return { usd: 0.01, steps: 1 };
			},
			run: async (_node, _inputs, ctl) => {
				runs++;
				ctl.onJob?.({ api: "voice", id: "accepted-voice", startedAt: 1, sig: ctl.sig });
				throw new Error("Connection temporarily down");
			},
			reattach: async (_node, job) => {
				pickups++;
				expect(job.id).toBe("accepted-voice");
				return out("audio", { mediaId: "recovered" });
			},
		};
		const e = createEngine({ voice }, b.hooks);
		const first = await e.run(e.plan(b.board, b.ids.voice));
		expect(first.failed?.error).toBe("Connection temporarily down");
		expect(b.board.nodes.find((node) => node.id === b.ids.voice)?.job?.id).toBe("accepted-voice");
		expect(await e.run(e.plan(b.board, b.ids.voice))).toMatchObject({ done: [b.ids.voice], usd: 0 });
		expect(b.board.nodes.find((node) => node.id === b.ids.voice)?.output?.mediaId).toBe("recovered");
		expect({ runs, pickups }).toEqual({ runs: 1, pickups: 1 });
	});

	test("stopping the wait preserves the accepted cloud job and Retry only follows it", async () => {
		const b = lipsyncBoard();
		let submissions = 0;
		let accepted!: () => void;
		const started = new Promise<void>((resolve) => { accepted = resolve; });
		const runner: NodeRunner = {
			price: () => ({ usd: 0.05, steps: 1 }),
			run: async (_node, _inputs, ctl) => {
				submissions++;
				ctl.onJob?.({ api: "cloud", id: "already-accepted", startedAt: 10, sig: ctl.sig });
				accepted();
				await new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true }));
				throw new Error("unreachable");
			},
			reattach: async (_node, job) => {
				expect(job.id).toBe("already-accepted");
				return out("audio", { mediaId: "same-cloud-output" });
			},
		};
		const engine = createEngine({ voice: runner }, b.hooks);
		const initial = engine.run(engine.plan(b.board, b.ids.voice));
		await started;
		engine.cancel(b.ids.voice);
		expect((await initial).cancelled).toBe(true);
		expect(b.runs[b.ids.voice]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		expect(b.board.nodes.find((node) => node.id === b.ids.voice)?.job?.id).toBe("already-accepted");
		expect(await engine.run(engine.plan(b.board, b.ids.voice))).toMatchObject({ done: [b.ids.voice], usd: 0 });
		expect(submissions).toBe(1);
	});

	test("a saved job that ends without a result never submits a replacement on the same Run", async () => {
		const b = lipsyncBoard();
		b.hooks.setJob(b.board.id, b.ids.voice, { api: "cloud", id: "saved-ended", startedAt: 1, sig: "saved" });
		let submissions = 0;
		const runner: NodeRunner = {
			price: () => ({ usd: 0.05, steps: 1 }),
			run: async () => { submissions++; return out("audio"); },
			reattach: async () => null,
		};
		const engine = createEngine({ voice: runner }, b.hooks);
		const result = await engine.run(engine.plan(b.board, b.ids.voice));
		expect(result.failed?.error).toContain("previous job ended without a result");
		expect(submissions).toBe(0);
		expect(await engine.run(engine.plan(b.board, b.ids.voice))).toMatchObject({ done: [b.ids.voice] });
		expect(submissions).toBe(1);
	});

	test("after a reload a saved job is followed again: its result lands on the node, the job is cleared", async () => {
		const b = lipsyncBoard();
		const e = createEngine(standIns().table, b.hooks);
		b.board = { ...b.board, nodes: b.board.nodes.map((n) => (n.id === b.ids.lip ? { ...n, job: { api: "studio", id: "job-lip", startedAt: 1, sig: "sig-at-start" } } : n.id === b.ids.voice ? { ...n, job: { api: "voice", id: "gone", startedAt: 1, sig: "x" } } : n)) };
		await e.reattach(b.board);
		const lip = b.board.nodes.find((n) => n.id === b.ids.lip);
		expect(lip?.output?.sig).toBe("sig-at-start");
		expect(lip?.job).toBeUndefined();
		expect(b.runs[b.ids.lip].status).toBe("done");
		// the voice runner has no reattach: its job is simply dropped
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.job).toBeUndefined();
	});

	test("independent branches run side by side; one step at a time with concurrency 1", async () => {
		const a = makeNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "a" } });
		const c = makeNode("picture", { x: 0, y: 200 }, { mode: "generate", params: { prompt: "c" } });
		const v = makeNode("video", { x: 300, y: 0 }, { mode: "generate", params: { prompt: "v" } });
		let board: Board = { id: "b2", name: "B", nodes: [a, c, v], edges: [makeEdge({ node: a.id, port: "out" }, { node: v.id, port: "start" }), makeEdge({ node: c.id, port: "out" }, { node: v.id, port: "end" })], view: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
		let live = 0;
		let peak = 0;
		const order: string[] = [];
		const gen: NodeRunner = {
			price: () => ({ usd: 0.05, steps: 1 }),
			run: async (node) => {
				live++;
				peak = Math.max(peak, live);
				await new Promise((r) => setTimeout(r, 10));
				live--;
				order.push(node.id);
				return out(node.kind === "video" ? "video" : "picture");
			},
		};
		const hooks: EngineHooks = {
			board: () => board,
			setOutput: (_b, n, o) => {
				board = { ...board, nodes: board.nodes.map((x) => (x.id === n ? { ...x, output: o } : x)) };
			},
			setJob: () => {},
			setRun: () => {},
			projectId: () => "p",
		};
		const e = createEngine({ "picture:generate": gen, "video:generate": gen }, hooks);
		const r = await e.run(e.plan(board, v.id));
		expect(peak).toBe(2);
		expect(order[2]).toBe(v.id);
		expect(r.usd).toBe(0);
		board = { ...board, nodes: board.nodes.map((n) => ({ ...n, output: undefined })) };
		peak = 0;
		const one = createEngine({ "picture:generate": gen, "video:generate": gen }, hooks, { concurrency: 1 });
		await one.run(one.plan(board, v.id));
		expect(peak).toBe(1);
	});

	test("a second press after settings change waits for the old flight, then makes the current settings", async () => {
		const b = lipsyncBoard();
		const words: string[] = [];
		let release = () => {};
		const voice: NodeRunner = {
			price: () => ({ usd: 0.01, steps: 1 }),
			run: async (_node, inputs) => {
				const text = inputs.text?.[0]?.text ?? "";
				words.push(text);
				if (words.length === 1) await new Promise<void>((resolve) => (release = resolve));
				return out("audio", { mediaId: `m-${text}` });
			},
		};
		const e = createEngine({ voice }, b.hooks);
		const first = e.run(e.plan(b.board, b.ids.voice));
		for (let i = 0; i < 50 && !words.length; i++) await new Promise((r) => setTimeout(r, 2));
		b.board = settle({ ...b.board, nodes: b.board.nodes.map((n) => (n.id === b.ids.text ? { ...n, params: { text: "Other words" } } : n)) });
		const second = e.run(e.plan(b.board, b.ids.voice));
		await new Promise((r) => setTimeout(r, 5));
		release();
		await Promise.all([first, second]);
		expect(words).toEqual(["Hello there", "Other words"]);
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.output?.mediaId).toBe("m-Other words");
		expect(freshness(b.board, b.ids.voice)).toBe("fresh");
	});

	test("a failed pickup keeps the saved job so the next resume retries it", async () => {
		const b = lipsyncBoard();
		let attempts = 0;
		const voice: NodeRunner = {
			price: () => ({ usd: 0.01, steps: 1 }),
			run: async () => out("audio"),
			reattach: async () => {
				attempts++;
				if (attempts === 1) throw new Error("The local server is temporarily unavailable");
				return out("audio", { mediaId: "m-recovered" });
			},
		};
		b.board = { ...b.board, nodes: b.board.nodes.map((n) => (n.id === b.ids.voice ? { ...n, job: { api: "voice", id: "job-saved", startedAt: 1, sig: "saved-sig" } } : n)) };
		const e = createEngine({ voice }, b.hooks);
		await e.reattach(b.board);
		expect(attempts).toBe(1);
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.job?.id).toBe("job-saved");
		expect(b.runs[b.ids.voice]).toMatchObject({ status: "error", error: "The local server is temporarily unavailable" });
		await e.reattach(b.board);
		expect(attempts).toBe(2);
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.output).toMatchObject({ mediaId: "m-recovered", sig: "saved-sig" });
		expect(b.board.nodes.find((n) => n.id === b.ids.voice)?.job).toBeUndefined();
	});
});

test("changing a wired text after its price is shown does not submit the new words under old approval", async () => {
	const b = lipsyncBoard();
	const words: string[] = [];
	let replaceText = true;
	const engine = createEngine({
		voice: {
			price: () => ({ usd: 0.1, steps: 1 }),
			run: async (_node, inputs) => { words.push(inputs.text?.[0]?.text ?? ""); return out("audio"); },
		},
	}, b.hooks, { limitUsd: () => 0, confirm: async () => {
		if (replaceText) {
			replaceText = false;
			b.board = settle({ ...b.board, nodes: b.board.nodes.map(node => node.id === b.ids.text
				? { ...node, params: { text: "A new private draft" } } : node) });
		}
		return true;
	} });
	const first = await engine.run(engine.plan(b.board, b.ids.voice));
	expect(first.failed?.error).toContain("An input changed");
	expect(words).toEqual([]);
	const second = await engine.run(engine.plan(b.board, b.ids.voice));
	expect(second.done).toEqual([b.ids.voice]);
	expect(words).toEqual(["A new private draft"]);
});

test.each(["price", "consent"])("stopping while a %s is pending cannot later submit a node", async (stage) => {
	const b = lipsyncBoard();
	let wait!: () => void, proceed!: () => void;
	const entered = new Promise<void>(resolve => { wait = resolve; });
	const gate = new Promise<void>(resolve => { proceed = resolve; });
	let orders = 0;
	const engine = createEngine({
		voice: {
			price: async () => {
				if (stage === "price") { wait(); await gate; }
				return { usd: 0.1, steps: 1 };
			},
			run: async () => { orders++; return out("audio"); },
		},
	}, b.hooks, { limitUsd: () => 0, confirm: async () => {
		if (stage === "consent") { wait(); await gate; }
		return true;
	} });
	const running = engine.run(engine.plan(b.board, b.ids.voice));
	await entered;
	engine.cancel(b.ids.voice);
	proceed();
	expect(await running).toMatchObject({ cancelled: true, done: [] });
	expect(orders).toBe(0);
});

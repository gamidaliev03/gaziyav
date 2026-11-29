// The node engine (wish 108): what a press really runs, its one price, the run in order with the stages on each node,
// cancel, and the jobs picked up again after a reload. Pure code over the runner table and the store's hooks (no editor,
// no fetch): the runners in ./run make the paid calls, this file only decides when and in which order.
//   - plan: the pressed node and every feeder whose result is missing or stale (fresh ones are skipped);
//   - priceOf: one sum for the whole press; estimated when a step is priced before its inputs exist;
//   - run: a sum above the spend limit asks once (the press is the consent under it); steps start when what feeds them is
//     made (independent branches side by side, at most `concurrency`); a failed step stops the chain with the service's
//     own sentence on that node; a node already running (another press, a picked-up job) is waited for, never paid twice;
//   - cancel: one node (its chain stops), or everything; finished nodes keep their results;
//   - reattach: every node with a saved job is followed again; its result lands as if the run had never stopped.
import {
	type Board,
	type BoardNode,
	edgesInto,
	inPort,
	inputsOf,
	type NodeInputs,
	type NodeJob,
	type NodeOutput,
	nodeById,
	nodeSig,
	OUT_TYPE,
	planRun,
	portsOf,
	type RunScope,
} from "./model";
import {
	BLOCK_TEXT,
	type ChainPlan,
	type ChainPrice,
	type NodeEngine,
	type EngineHooks,
	type NodeRunner,
	type PriceQuote,
	type RunCtl,
	type RunnerTable,
	type RunReport,
	runnerFor,
} from "./types";

/** What a runner gets beyond RunCtl: the dollars still agreed for this press (a step priced by estimate stays under it). */
export interface StepCtl extends RunCtl {
	budgetUsd?: number;
	/** On a pick-up after a reload: what is wired into the node now (a job of several calls goes on from it). */
	inputs?: NodeInputs;
}

export interface EngineOptions {
	/** Above this sum the press asks once (useStudioStore.confirmAbove); none: never asks. */
	limitUsd?: () => number;
	/** The one question for a sum above the limit: true = go. Without it a sum above the limit runs (the press is the consent). */
	confirm?: (price: ChainPrice, plan: ChainPlan) => Promise<boolean>;
	/** Steps of one press running at once (independent branches). Default 3, as the lipsync slots. */
	concurrency?: number;
}

export interface Engine extends NodeEngine {
	/** Nodes running now (a press or a picked-up job). */
	running(): string[];
}

const NOT_HERE = "This node cannot run here";
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)) || "Something went wrong";
const isAbort = (e: unknown) => !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";

/**
 * What is wired into each port, as runners read it: a port with a wire is always there — an empty list while its
 * feeder has made nothing yet (priced by estimate) — and a port with no wire is absent (the node's own setting counts).
 */
export function wiredInputs(board: Board, nodeId: string): NodeInputs {
	const inputs = inputsOf(board, nodeId);
	for (const e of edgesInto(board, nodeId)) inputs[e.to.port] ??= [];
	return inputs;
}

/** The prices of a plan's steps, summed once. A step whose feeders run in the same press is an estimate. */
export async function priceSteps(table: RunnerTable, plan: ChainPlan, board: Board): Promise<ChainPrice> {
	const perNode: Record<string, PriceQuote> = {};
	const inPlan = new Set(plan.steps.map((s) => s.nodeId));
	let usd = 0;
	let steps = 0;
	let estimated = false;
	let blocking: string | undefined = plan.blocked.length ? BLOCK_TEXT[plan.blocked[0].reason] : undefined;
	for (const step of plan.steps) {
		const node = nodeById(board, step.nodeId);
		const runner = node && runnerFor(table, node);
		if (!node || !runner) {
			blocking ??= NOT_HERE;
			continue;
		}
		let q: PriceQuote;
		try {
			q = await runner.price(node, wiredInputs(board, node.id));
		} catch (e) {
			q = { usd: 0, steps: 0, estimated: true, blocking: message(e) };
		}
		if (edgesInto(board, node.id).some((e) => inPlan.has(e.from.node)) && !q.cached) q = { ...q, estimated: true };
		perNode[node.id] = q;
		usd += q.cached ? 0 : q.usd;
		steps += q.cached ? 0 : q.steps;
		estimated ||= !!q.estimated;
		blocking ??= q.blocking;
	}
	return { usd: round(usd), estimated, steps, perNode, ...(blocking && { blocking }) };
}

/** The inputs a step really has now; a required port whose feeder made nothing stops it. */
function readyInputs(board: Board, node: BoardNode): NodeInputs {
	const inputs = wiredInputs(board, node.id);
	for (const p of portsOf(node).inputs) if (p.required && !inputs[p.id]?.length) throw new Error(BLOCK_TEXT.input);
	return inputs;
}

interface Flight {
	ac: AbortController;
	done: Promise<NodeOutput | null>;
}

export function createEngine(table: RunnerTable, hooks: EngineHooks, options: EngineOptions = {}): Engine {
	const flights = new Map<string, Flight>();
	const chains = new Set<{ ac: AbortController; nodes: Set<string> }>();
	const concurrency = Math.max(1, options.concurrency ?? 3);

	/** One node, made once: a second press while it runs waits for the same flight. */
	function fly(boardId: string, node: BoardNode, runner: NodeRunner, inputs: NodeInputs, ctl: Omit<StepCtl, "signal" | "onStage" | "onJob" | "sig">, outer: AbortSignal): Flight {
		const ac = new AbortController();
		const stop = () => ac.abort();
		if (outer.aborted) ac.abort();
		else outer.addEventListener("abort", stop, { once: true });
		const board = hooks.board(boardId) as Board;
		const sig = nodeSig(board, node.id);
		hooks.setRun(node.id, { status: "running", stage: undefined, progress: 0, error: undefined, ownStart: undefined });
		const done = (async () => {
			try {
				const out = await runner.run(node, inputs, {
					...ctl,
					signal: ac.signal,
					sig,
					onStage: (stage, progress, extra) => {
						if (!ac.signal.aborted) hooks.setRun(node.id, { stage, ...(progress !== undefined && { progress }), ownStart: extra?.ownStart });
					},
					onJob: (job: NodeJob) => hooks.setJob(boardId, node.id, { ...job, sig }),
				} as StepCtl);
				if (ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
				const output: NodeOutput = { ...out, type: out.type ?? OUT_TYPE[node.kind], sig, madeAt: out.madeAt || Date.now() };
				hooks.setOutput(boardId, node.id, output);
				hooks.setJob(boardId, node.id, undefined);
				hooks.setRun(node.id, { status: "done", stage: undefined, progress: 1, error: undefined });
				return output;
			} catch (e) {
				hooks.setJob(boardId, node.id, undefined);
				if (ac.signal.aborted || isAbort(e)) {
					hooks.setRun(node.id, { status: "cancelled", stage: undefined, progress: undefined });
					throw new DOMException("Cancelled", "AbortError");
				}
				hooks.setRun(node.id, { status: "error", stage: undefined, progress: undefined, error: message(e) });
				throw e;
			} finally {
				outer.removeEventListener("abort", stop);
				if (flights.get(node.id)?.ac === ac) flights.delete(node.id);
			}
		})();
		const flight = { ac, done };
		flights.set(node.id, flight);
		done.catch(() => {});
		return flight;
	}

	const engine: Engine = {
		plan(board, nodeId, scope: RunScope = "node") {
			return { boardId: board.id, target: nodeId, scope, ...planRun(board, nodeId, scope) };
		},

		priceOf: (plan, board) => priceSteps(table, plan, board),

		async run(plan) {
			const report: RunReport = { done: [], cancelled: false, usd: 0 };
			const fail = (nodeId: string, error: string): RunReport => {
				hooks.setRun(nodeId, { status: "error", error, stage: undefined, progress: undefined });
				return { ...report, failed: { nodeId, error } };
			};
			if (plan.blocked.length) return fail(plan.blocked[0].nodeId, BLOCK_TEXT[plan.blocked[0].reason]);
			const board0 = hooks.board(plan.boardId);
			if (!board0) return { ...report, failed: { nodeId: plan.target, error: NOT_HERE } };
			if (!plan.steps.length) return report;
			const price = await priceSteps(table, plan, board0);
			if (price.blocking) {
				const at = plan.steps.find((s) => price.perNode[s.nodeId]?.blocking === price.blocking || !price.perNode[s.nodeId])?.nodeId ?? plan.target;
				return fail(at, price.blocking);
			}
			const limit = options.limitUsd?.() ?? Number.POSITIVE_INFINITY;
			if (price.usd > limit + 1e-9 && options.confirm && !(await options.confirm(price, plan))) return { ...report, cancelled: true };
			// what the press agreed to: the sum shown, or the limit under which no question is asked
			const agreed = Math.max(price.usd, Number.isFinite(limit) ? limit : price.usd);
			const projectId = hooks.projectId();
			const chain = { ac: new AbortController(), nodes: new Set(plan.steps.map((s) => s.nodeId)) };
			chains.add(chain);
			for (const s of plan.steps) if (!flights.has(s.nodeId)) hooks.setRun(s.nodeId, { status: "waiting", stage: undefined, progress: undefined, error: undefined, price: price.perNode[s.nodeId] });

			const feeders = new Map(plan.steps.map((s) => [s.nodeId, edgesInto(board0, s.nodeId).map((e) => e.from.node).filter((id) => chain.nodes.has(id))]));
			const pending = [...plan.steps];
			const finished = new Set<string>();
			const active = new Map<string, Promise<void>>();
			let stop = false;

			const exec = async (step: (typeof plan.steps)[number]) => {
				const id = step.nodeId;
				const before = flights.get(id);
				if (before) {
					// already being made (another press, a picked-up job): its result is this step's
					const out = await before.done;
					if (!out) throw new Error(NOT_HERE);
					finished.add(id);
					report.done.push(id);
					return;
				}
				const board = hooks.board(plan.boardId);
				const node = board && nodeById(board, id);
				const runner = node && runnerFor(table, node);
				if (!board || !node || !runner) throw new Error(NOT_HERE);
				const inputs = readyInputs(board, node);
				const flight = fly(plan.boardId, node, runner, inputs, { projectId, again: step.again, ...(price.estimated && { budgetUsd: Math.max(0, round(agreed - report.usd)) }) }, chain.ac.signal);
				const out = await flight.done;
				if (out) {
					finished.add(id);
					report.done.push(id);
					report.usd = round(report.usd + (out.costUsd ?? 0));
				}
			};

			try {
				while (pending.length || active.size) {
					if (!stop) {
						for (let i = 0; i < pending.length && active.size < concurrency; ) {
							const step = pending[i];
							if (!(feeders.get(step.nodeId) ?? []).every((f) => finished.has(f))) {
								i++;
								continue;
							}
							pending.splice(i, 1);
							const job = exec(step).catch((e) => {
								if (report.failed || report.cancelled) return;
								if (chain.ac.signal.aborted || isAbort(e)) {
									report.cancelled = true;
									chain.ac.abort();
								} else {
									report.failed = { nodeId: step.nodeId, error: message(e) };
									if (!flights.has(step.nodeId)) hooks.setRun(step.nodeId, { status: "error", error: message(e), stage: undefined, progress: undefined });
								}
								stop = true;
							});
							active.set(step.nodeId, job.finally(() => active.delete(step.nodeId)));
						}
						if (chain.ac.signal.aborted) {
							report.cancelled = true;
							stop = true;
						}
					}
					if (stop && !active.size) break;
					if (!active.size) {
						// nothing can start (a feeder outside the plan made nothing): the rest waits for no one
						const step = pending[0];
						if (step) report.failed ??= { nodeId: step.nodeId, error: BLOCK_TEXT.input };
						break;
					}
					await Promise.race(active.values());
				}
			} finally {
				chains.delete(chain);
				// the steps that never started go back to idle (dropped, not failed)
				for (const s of pending) if (!flights.has(s.nodeId)) hooks.setRun(s.nodeId, null);
			}
			return report;
		},

		cancel(nodeId) {
			if (!nodeId) {
				for (const c of chains) c.ac.abort();
				for (const f of flights.values()) f.ac.abort();
				return;
			}
			const flight = flights.get(nodeId);
			if (flight) flight.ac.abort();
			// a waiting node: its press stops (what runs in it is stopped, what waits is dropped)
			for (const c of chains) if (c.nodes.has(nodeId)) c.ac.abort();
		},

		async reattach(board) {
			const projectId = hooks.projectId();
			const picks: Promise<unknown>[] = [];
			for (const node of board.nodes) {
				const job = node.job;
				if (!job || flights.has(node.id)) continue;
				const runner = runnerFor(table, node);
				if (!runner?.reattach) {
					hooks.setJob(board.id, node.id, undefined);
					continue;
				}
				const ac = new AbortController();
				hooks.setRun(node.id, { status: "running", stage: "Picking up", progress: undefined, error: undefined });
				const done = (async (): Promise<NodeOutput | null> => {
					try {
						const out = await (runner.reattach as NonNullable<NodeRunner["reattach"]>)(node, job, {
							signal: ac.signal,
							onStage: (stage, progress, extra) => {
								if (!ac.signal.aborted) hooks.setRun(node.id, { stage, ...(progress !== undefined && { progress }), ownStart: extra?.ownStart });
							},
							projectId,
							sig: job.sig,
							inputs: wiredInputs(board, node.id),
							// a job of several calls (a dub: the voice, then the lips) saves the one it goes on to
							onJob: (next: NodeJob) => hooks.setJob(board.id, node.id, { ...next, sig: job.sig }),
						} as StepCtl);
						if (ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
						hooks.setJob(board.id, node.id, undefined);
						if (!out) {
							hooks.setRun(node.id, null);
							return null;
						}
						const output: NodeOutput = { ...out, type: out.type ?? OUT_TYPE[node.kind], sig: job.sig, madeAt: out.madeAt || Date.now() };
						hooks.setOutput(board.id, node.id, output);
						hooks.setRun(node.id, { status: "done", stage: undefined, progress: 1 });
						return output;
					} catch (e) {
						hooks.setJob(board.id, node.id, undefined);
						if (ac.signal.aborted || isAbort(e)) hooks.setRun(node.id, { status: "cancelled", stage: undefined, progress: undefined });
						else hooks.setRun(node.id, { status: "error", stage: undefined, progress: undefined, error: message(e) });
						return null;
					} finally {
						if (flights.get(node.id)?.ac === ac) flights.delete(node.id);
					}
				})();
				flights.set(node.id, { ac, done });
				picks.push(done);
			}
			await Promise.all(picks);
		},

		running: () => [...flights.keys()],
	};
	return engine;
}

/** The port a wire lands on, for a runner reading one input («face», «sound»): the first output wired there. */
export function firstInput(inputs: NodeInputs, port: string): NodeOutput | undefined {
	return inputs[port]?.[0];
}

/** Whether the node takes this port at all (a runner of a mode with no such port ignores it). */
export const hasPort = (node: Pick<BoardNode, "kind" | "mode">, port: string): boolean => !!inPort(node, port);

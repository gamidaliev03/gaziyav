// The node engine (wish 108): what a press really runs, its one price, the run in order with the stages on each node,
// cancel, and the jobs picked up again after a reload. Pure code over the runner table and the store's hooks (no editor,
// no fetch): the runners in ./run make the paid calls, this file only decides when and in which order.
//   - plan: the pressed node and every feeder whose result is missing or stale (fresh ones are skipped);
//   - priceOf: one sum for the whole press; estimated when a step is priced before its inputs exist;
//   - run: a sum above the spend limit asks once (the press is the consent under it); steps start when what feeds them is
//     made (independent branches side by side, at most `concurrency`); a failed step stops the chain with the service's
//     own sentence on that node; a node already running with the same settings is joined, never paid twice, while changed
//     settings run after its old flight;
//   - cancel: one node (its chain stops), or everything; finished nodes keep their results;
//   - reattach: every node with a saved job is followed again; its result lands as if the run had never stopped.
import {
	type Board,
	type BoardNode,
	edgesInto,
	freshness,
	inPort,
	inputsOf,
	type NodeInputs,
	type NodeJob,
	type NodeOutput,
	nodeById,
	nodeSig,
	outputKey,
	OUT_TYPE,
	planRun,
	portsOf,
	stableJson,
	videoSourceOfNode,
	type RunScope,
} from "./model";
import {
	BLOCK_TEXT,
	type ChainPlan,
	type ChainPrice,
	type NodeEngine,
	type EngineHooks,
	type NodeRunner,
	type NodeRun,
	type PriceQuote,
	type PreviewQuoteCache,
	type RunCtl,
	type RunnerTable,
	type RunReport,
	runnerFor,
	StudioWaitStopped,
} from "./types";

/** What a runner gets beyond RunCtl: the dollars still agreed for this press (a step priced by estimate stays under it). */
export interface StepCtl extends RunCtl {
	budgetUsd?: number;
	budgetAccount?: string;
	quotedUsd?: number;
	quotedVoiceModelId?: string;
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
const NO_RECOVERY = "The previous job ended without a result. Check the price before starting it again.";
const STOP_WAITING = "Stopped waiting. Retry checks the same job.";
const CANNOT_VERIFY = "The previous job could not be verified. Retry follows the same job.";

/** Picture/video cloud receipts always belong to generation, even if a saved card now uses a source. */
const cloudGenerationReceipt = (node: BoardNode): boolean =>
	node.job?.api === "cloud" && !!node.job.id && (node.kind === "picture" || node.kind === "video");

function recoveryRunner(table: RunnerTable, node: BoardNode): NodeRunner | undefined {
	return cloudGenerationReceipt(node)
		? runnerFor(table, { kind: node.kind, mode: "generate" })
		: runnerFor(table, node);
}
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
export async function priceSteps(table: RunnerTable, plan: ChainPlan, board: Board, previewQuotes?: PreviewQuoteCache): Promise<ChainPrice> {
	const perNode: Record<string, PriceQuote> = {};
	const inPlan = new Set(plan.steps.map((s) => s.nodeId));
	let usd = 0;
	let steps = 0;
	let estimated = false;
	let blocking: string | undefined = plan.blocked.length ? BLOCK_TEXT[plan.blocked[0].reason] : undefined;
	for (const step of plan.steps) {
		const node = nodeById(board, step.nodeId);
		const runner = node && runnerFor(table, node);
		if (!node) {
			blocking ??= NOT_HERE;
			continue;
		}
		if (node.job && recoveryRunner(table, node)?.reattach) {
			perNode[node.id] = { usd: 0, steps: 0, cached: true };
			continue;
		}
		if (cloudGenerationReceipt(node)) {
			perNode[node.id] = { usd: 0, steps: 0, blocking: CANNOT_VERIFY, retryable: true };
			blocking ??= CANNOT_VERIFY;
			continue;
		}
		if (!runner) {
			blocking ??= NOT_HERE;
			continue;
		}
		let q: PriceQuote;
		try {
			const inputs = wiredInputs(board, node.id);
			q = await (previewQuotes
				? previewQuote(previewQuotes, runner, node, inputs, step.again)
				: runner.price(node, inputs, step));
		} catch (e) {
			q = { usd: 0, steps: 0, estimated: true, blocking: message(e), retryable: true };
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

function previewQuote(cache: PreviewQuoteCache, runner: NodeRunner, node: BoardNode, inputs: NodeInputs, again: boolean): Promise<PriceQuote> {
	let variants = cache.get(node);
	if (!variants) {
		variants = new Map();
		cache.set(node, variants);
	}
	const key = stableJson([again, inputs]);
	let quote = variants.get(key);
	if (!quote) {
		quote = Promise.resolve().then(() => runner.price(node, inputs, { again }));
		variants.set(key, quote);
	}
	return quote;
}

/** The inputs a step really has now; a required port whose feeder made nothing stops it. */
function readyInputs(board: Board, node: BoardNode): NodeInputs {
	const inputs = wiredInputs(board, node.id);
	if (edgesInto(board, node.id).some((e) => freshness(board, e.from.node) === "stale")) {
		throw new Error("An input changed during the run. Check the price and run again.");
	}
	for (const p of portsOf(node).inputs) if (p.required && !inputs[p.id]?.length) throw new Error(BLOCK_TEXT.input);
	return inputs;
}

/** The settings the user agreed to run, excluding results that may be produced by this chain. */
function stepSettings(board: Board, node: BoardNode, steps: ReadonlySet<string>): string {
	// An input supplied by this press changes legitimately as its feeder finishes. A picked
	// clip or already-made take outside the plan, however, was agreed exactly as it was.
	const wires = edgesInto(board, node.id).map(({ from, to }) => [
		from, to.port, steps.has(from.node) ? null : outputKey(nodeById(board, from.node)?.output),
	]);
	return stableJson([node.kind, node.mode ?? null, node.params, node.source ?? null, wires]);
}

interface Flight {
	consumers?: Set<AbortSignal>;
	ac: AbortController;
	done: Promise<NodeOutput | null>;
	nodeId: string;
	projectId: string;
	sig: string;
	/** Last actual progress even while its project is closed; restored without starting another job. */
	runState: NodeRun;
}

/** Cancel a shared job only when its last requesting chain stops. A background recovery owns its own lifetime. */
function followFlight(flight: Flight, signal: AbortSignal): Promise<NodeOutput | null> {
	const consumers = flight.consumers;
	if (!consumers) return flight.done;
	consumers.add(signal);
	const stop = () => {
		consumers.delete(signal);
		if (!consumers.size) flight.ac.abort();
	};
	signal.addEventListener("abort", stop, { once: true });
	if (signal.aborted) stop();
	return flight.done.finally(() => {
		consumers.delete(signal);
		signal.removeEventListener("abort", stop);
	});
}

export function createEngine(table: RunnerTable, hooks: EngineHooks, options: EngineOptions = {}): Engine {
	const flights = new Map<string, Flight>();
	const chains = new Set<{ ac: AbortController; nodes: Set<string>; projectId: string }>();
	const concurrency = Math.max(1, options.concurrency ?? 3);
	const key = (projectId: string, boardId: string, nodeId: string) => JSON.stringify([projectId, boardId, nodeId]);
	const isActive = (projectId: string) => hooks.projectId() === projectId;
	const setRun = (projectId: string, nodeId: string, run: Partial<NodeRun> | null) => {
		if (isActive(projectId)) hooks.setRun(nodeId, run);
	};
	const setJob = (projectId: string, boardId: string, nodeId: string, job: NodeJob | undefined) => {
		if (isActive(projectId)) hooks.setJob(boardId, nodeId, job);
		else hooks.deferNodeChange?.(projectId, boardId, nodeId, { kind: "job", job });
	};
	const setOutput = (projectId: string, boardId: string, nodeId: string, output: NodeOutput) => {
		if (isActive(projectId)) hooks.setOutput(boardId, nodeId, output);
		else hooks.deferNodeChange?.(projectId, boardId, nodeId, { kind: "output", output });
	};
	const stillCurrent = (projectId: string, boardId: string, nodeId: string, sig: string) => {
		const board = isActive(projectId) ? hooks.board(boardId) : undefined;
		return !!board && nodeSig(board, nodeId) === sig && !edgesInto(board, nodeId).some((edge) => freshness(board, edge.from.node) === "stale");
	};

	/** One node, made once for one signature: a second press of the same settings waits for the same flight. */
	function fly(boardId: string, projectId: string, node: BoardNode, runner: NodeRunner, inputs: NodeInputs, ctl: Omit<StepCtl, "signal" | "onStage" | "onJob" | "sig">): Flight {
		const flightKey = key(projectId, boardId, node.id);
		const ac = new AbortController();
		const board = hooks.board(boardId) as Board;
		const sig = nodeSig(board, node.id);
		const sourceClip = videoSourceOfNode(board, node.id);
		let savedCloudJob: NodeJob | undefined;
		let savedStudioJob: NodeJob | undefined;
		const runState: NodeRun = { status: "running", stage: undefined, progress: 0, error: undefined, ownStart: undefined };
		setRun(projectId, node.id, runState);
		const done = (async () => {
			try {
				const out = await runner.run(node, inputs, {
					...ctl,
					signal: ac.signal,
					sig,
					stillCurrent: () => stillCurrent(projectId, boardId, node.id, sig),
					onStage: (stage, progress, extra) => {
						if (ac.signal.aborted) return;
						const update = { stage, ...(progress !== undefined && { progress }), ownStart: extra?.ownStart };
						Object.assign(runState, update);
						setRun(projectId, node.id, update);
					},
					onJob: (job: NodeJob) => {
						const receipt = { ...job, sig, ...(sourceClip && { sourceClip }) };
						savedCloudJob = job.api === "cloud" && !!job.id ? receipt : undefined;
						savedStudioJob = job.api !== "cloud" && !!job.id && runner.reattach ? receipt : undefined;
						setJob(projectId, boardId, node.id, receipt);
					},
				} as StepCtl);
				const output: NodeOutput = { ...out, type: out.type ?? OUT_TYPE[node.kind], sig, madeAt: out.madeAt || Date.now(), ...(sourceClip && { sourceClip }) };
				// The result belongs to the project the press started in. Another project may hold a board with the
				// same id (a duplicated project keeps the ids): the result is never written into that one.
				setOutput(projectId, boardId, node.id, output);
				setJob(projectId, boardId, node.id, undefined);
				setRun(projectId, node.id, { status: "done", stage: undefined, progress: 1, error: undefined });
				return output;
			} catch (e) {
				if (ac.signal.aborted || isAbort(e)) {
					const stoppedStudio = e instanceof StudioWaitStopped ? savedStudioJob : undefined;
					// Only an actual local Stop/abort pauses the saved cloud receipt.
					// A foreign-owner error (even while stopping) is not a stop receipt.
					const stoppedCloud = ac.signal.aborted && isAbort(e) ? savedCloudJob : undefined;
					const stopped = stoppedStudio ?? stoppedCloud;
					if (stopped) setJob(projectId, boardId, node.id, { ...stopped, waitStopped: true });
					else if (!savedCloudJob) setJob(projectId, boardId, node.id, undefined);
					setRun(projectId, node.id, { status: "cancelled", stage: savedCloudJob || stoppedStudio ? STOP_WAITING : undefined, progress: undefined });
					throw new DOMException("Cancelled", "AbortError");
				}
				if (!runner.reattach) setJob(projectId, boardId, node.id, undefined);
				setRun(projectId, node.id, { status: "error", stage: undefined, progress: undefined, error: message(e) });
				throw e;
			} finally {
				if (flights.get(flightKey)?.ac === ac) flights.delete(flightKey);
			}
		})();
		const flight: Flight = { ac, done, nodeId: node.id, projectId, sig, runState, consumers: new Set() };
		flights.set(flightKey, flight);
		done.catch(() => {});
		return flight;
	}

	const engine: Engine = {
		plan(board, nodeId, scope: RunScope = "node") {
			return { boardId: board.id, projectId: hooks.projectId(), target: nodeId, scope, ...planRun(board, nodeId, scope) };
		},

		priceOf: (plan, board, previewQuotes) => priceSteps(table, plan, board, previewQuotes),

		async run(plan, displayedPrice) {
			const report: RunReport = { done: [], cancelled: false, usd: 0 };
			const projectId = plan.projectId ?? hooks.projectId();
			if (!isActive(projectId)) return { ...report, cancelled: true };
			const flightKey = (nodeId: string) => key(projectId, plan.boardId, nodeId);
			const fail = (nodeId: string, error: string): RunReport => {
				if (!flights.has(flightKey(nodeId))) setRun(projectId, nodeId, { status: "error", error, stage: undefined, progress: undefined });
				return { ...report, failed: { nodeId, error } };
			};
			if (plan.blocked.length) return fail(plan.blocked[0].nodeId, BLOCK_TEXT[plan.blocked[0].reason]);
			const board0 = hooks.board(plan.boardId);
			if (!board0) return { ...report, failed: { nodeId: plan.target, error: NOT_HERE } };
			if (!plan.steps.length) return report;
			const chain = { ac: new AbortController(), nodes: new Set(plan.steps.map((s) => s.nodeId)), projectId };
			// Stop (including deleting a node) must cover pricing and spend confirmation, not
			// just an already submitted job. An overlapping press may still be in either phase.
			chains.add(chain);
			let price: ChainPrice;
			let limit: number;
			try {
				price = await priceSteps(table, plan, board0);
				if (chain.ac.signal.aborted || !isActive(projectId)) return { ...report, cancelled: true };
				if (price.blocking) {
					const at = plan.steps.find((s) => price.perNode[s.nodeId]?.blocking === price.blocking || !price.perNode[s.nodeId])?.nodeId ?? plan.target;
					return fail(at, price.blocking);
				}
				if (displayedPrice) {
					const changedAccount = plan.steps.find(({ nodeId }) => {
						const account = displayedPrice.perNode[nodeId]?.account;
						const current = price.perNode[nodeId];
						return account && !current?.cached && account !== current?.account;
					});
					if (changedAccount) return fail(changedAccount.nodeId, "The generation account changed. Check the price and run again.");
					if (price.usd > displayedPrice.usd + 1e-9) {
						const changed = plan.steps.find(({ nodeId }) => {
							const current = price.perNode[nodeId];
							const shown = displayedPrice.perNode[nodeId];
							return !!current && !current.cached && current.usd > (shown?.cached ? 0 : shown?.usd ?? 0);
						});
						return fail(plan.target || changed?.nodeId || plan.steps[0].nodeId, "The price has changed. Check the new price and run again.");
					}
				}
				limit = options.limitUsd?.() ?? Number.POSITIVE_INFINITY;
				if (price.usd > limit + 1e-9 && options.confirm && !(await options.confirm(price, plan))) return { ...report, cancelled: true };
				if (chain.ac.signal.aborted || !isActive(projectId)) return { ...report, cancelled: true };
			} finally {
				chains.delete(chain);
			}
			// A priced button authorizes its displayed ceiling. Programmatic plans still use the configured limit.
			const agreed = displayedPrice?.usd ?? Math.max(price.usd, Number.isFinite(limit) ? limit : price.usd);
			chains.add(chain);
			for (const s of plan.steps) if (!flights.has(flightKey(s.nodeId))) setRun(projectId, s.nodeId, { status: "waiting", stage: undefined, progress: undefined, error: undefined, price: price.perNode[s.nodeId] });

			const feeders = new Map(plan.steps.map((s) => [s.nodeId, edgesInto(board0, s.nodeId).map((e) => e.from.node).filter((id) => chain.nodes.has(id))]));
			const pending = [...plan.steps];
			const finished = new Set<string>();
			const active = new Map<string, Promise<void>>();
			let reserved = 0;
			let estimating = false;
			let stop = false;

			const consume = async (flight: Flight, submittedHere: boolean) => {
				const out = await followFlight(flight, chain.ac.signal);
				if (!out) throw new Error(NOT_HERE);
				finished.add(flight.nodeId);
				report.done.push(flight.nodeId);
				// A later press priced an accepted job at zero. Keep its cost on the press that ordered it,
				// including when that press stops while another branch still needs its result.
				if (submittedHere) report.usd = round(report.usd + (out.costUsd ?? 0));
				if (chain.ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
			};

			const exec = async (step: (typeof plan.steps)[number], budgetUsd?: number) => {
				const id = step.nodeId;
				const planned = nodeById(board0, id);
				for (;;) {
					if (chain.ac.signal.aborted || !isActive(projectId)) throw new DOMException("Cancelled", "AbortError");
					const board = hooks.board(plan.boardId);
					const node = board && nodeById(board, id);
					const runner = node && runnerFor(table, node);
					if (!board || !node || !planned) throw new Error(NOT_HERE);
					const recover = node.job && recoveryRunner(table, node);
					if (cloudGenerationReceipt(node) && !recover?.reattach) throw new Error(CANNOT_VERIFY);
					if (!runner && !recover?.reattach) throw new Error(NOT_HERE);
					if (stepSettings(board, node, chain.nodes) !== stepSettings(board0, planned, chain.nodes)) throw new Error("An input changed during the run. Check the price and run again.");
					const before = flights.get(flightKey(id));
					if (before) {
						if (before.sig === nodeSig(board, id)) {
							// The same settings are already being made: join that flight instead of paying twice.
							return consume(before, false);
						}
						// Settings changed while the old flight ran. Wait for it, then look again: another press may have started the new one.
						try {
							await before.done;
						} catch {}
						if (chain.ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
						continue;
					}
					if (node.output && stableJson(node.output) !== stableJson(planned.output) && freshness(board, id) === "fresh") {
						finished.add(id);
						report.done.push(id);
						return;
					}
					if (node.job && recover?.reattach) {
						await engine.reattach(board, id);
						if (chain.ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
						const resumed = hooks.board(plan.boardId);
						const next = resumed && nodeById(resumed, id);
						if (next?.job) throw new Error("The previous job could not be verified. Retry follows the same job.");
						if (!next?.output || next.output === node.output) throw new Error(NO_RECOVERY);
						finished.add(id);
						report.done.push(id);
						return;
					}
					if (!runner) throw new Error(NOT_HERE);
					const inputs = readyInputs(board, node);
					const quote = price.perNode[id];
					const flight = fly(plan.boardId, projectId, node, runner, inputs, {
						projectId, again: step.again, budgetUsd, budgetAccount: quote?.account, quotedUsd: quote?.usd, quotedVoiceModelId: quote?.voiceModelId,
					});
					return consume(flight, true);
				}
			};

			try {
				while (pending.length || active.size) {
					if (!stop) {
						for (let i = 0; i < pending.length && active.size < concurrency && !estimating; ) {
							const step = pending[i];
							if (!(feeders.get(step.nodeId) ?? []).every((f) => finished.has(f))) {
								i++;
								continue;
							}
							const quote = price.perNode[step.nodeId];
							const uncertain = !!quote?.estimated && !quote.cached;
							// Exact branches can run together. An estimated charge gets the remainder after they settle.
							if (uncertain && active.size) {
								i++;
								continue;
							}
							const available = Math.max(0, round(agreed - report.usd - reserved));
							const stepPrice = quote?.cached ? 0 : quote?.usd ?? 0;
							const budget = displayedPrice || price.estimated ? (uncertain ? available : Math.min(available, stepPrice)) : undefined;
							reserved += budget ?? 0;
							estimating = uncertain;
							pending.splice(i, 1);
							const job = exec(step, budget).catch((e) => {
								if (report.failed || report.cancelled) return;
								if (chain.ac.signal.aborted || isAbort(e)) {
									report.cancelled = true;
									chain.ac.abort();
								} else {
									report.failed = { nodeId: step.nodeId, error: message(e) };
									if (!flights.has(flightKey(step.nodeId))) setRun(projectId, step.nodeId, { status: "error", error: message(e), stage: undefined, progress: undefined });
								}
								stop = true;
							});
							active.set(step.nodeId, job.finally(() => {
								active.delete(step.nodeId);
								reserved = round(reserved - (budget ?? 0));
								if (uncertain) estimating = false;
							}));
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
				for (const s of pending) if (!flights.has(flightKey(s.nodeId))) setRun(projectId, s.nodeId, null);
			}
			return report;
		},

		cancel(nodeId) {
			const projectId = hooks.projectId();
			for (const f of flights.values()) if (f.projectId === projectId && (!nodeId || f.nodeId === nodeId)) f.ac.abort();
			for (const c of chains) if (c.projectId === projectId && (!nodeId || c.nodes.has(nodeId))) c.ac.abort();
		},

		async reattach(board, nodeId) {
			const projectId = hooks.projectId();
			const picks: Promise<unknown>[] = [];
			for (const node of board.nodes) {
				if (nodeId !== undefined && node.id !== nodeId) continue;
				const job = node.job;
				const flightKey = key(projectId, board.id, node.id);
				const existing = flights.get(flightKey);
				if (existing) {
					// Opening a project clears the store's runtime state. Restore the same live
					// job's Stop/progress, even before it has a receipt; do not attach or start again.
					if (!existing.ac.signal.aborted) setRun(projectId, node.id, existing.runState);
					continue;
				}
				if (!job) continue;
				// Opening the canvas is not consent to restart monitoring (or advance
				// a multi-stage dub) after an explicit Stop.
				if (job.waitStopped && job.id && nodeId === undefined) {
					setRun(projectId, node.id, { status: "cancelled", stage: STOP_WAITING, progress: undefined });
					continue;
				}
				const runner = recoveryRunner(table, node);
				if (!runner?.reattach) {
					// An accepted generation must never be forgotten just because its current mode
					// does not implement recovery (or the provider is unavailable in this build).
					if (cloudGenerationReceipt(node) || (job.waitStopped && job.id)) {
						setRun(projectId, node.id, { status: "error", stage: undefined, progress: undefined, error: CANNOT_VERIFY });
					} else {
						setJob(projectId, board.id, node.id, undefined);
					}
					continue;
				}
				let activeReceipt = job;
				if (job.waitStopped && job.id) {
					const { waitStopped: _, ...resumed } = job;
					activeReceipt = resumed;
					setJob(projectId, board.id, node.id, resumed);
				}
				const ac = new AbortController();
				const runState: NodeRun = { status: "running", stage: "Picking up", progress: undefined, error: undefined, ownStart: undefined };
				setRun(projectId, node.id, runState);
				const done = (async (): Promise<NodeOutput | null> => {
					try {
						const out = await (runner.reattach as NonNullable<NodeRunner["reattach"]>)(node, job, {
							signal: ac.signal,
							onStage: (stage, progress, extra) => {
								if (ac.signal.aborted) return;
								const update = { stage, ...(progress !== undefined && { progress }), ownStart: extra?.ownStart };
								Object.assign(runState, update);
								setRun(projectId, node.id, update);
							},
							projectId,
							sig: job.sig,
							stillCurrent: () => stillCurrent(projectId, board.id, node.id, job.sig) && (!job.sourceClip || stableJson(videoSourceOfNode(hooks.board(board.id) ?? board, node.id)) === stableJson(job.sourceClip)),
							inputs: wiredInputs(board, node.id),
							// a job of several calls (a dub: the voice, then the lips) saves the one it goes on to
							onJob: (next: NodeJob) => {
								activeReceipt = { ...next, sig: job.sig, ...(job.sourceClip && { sourceClip: job.sourceClip }) };
								setJob(projectId, board.id, node.id, activeReceipt);
							},
						} as StepCtl);
						if (!out) {
							if (ac.signal.aborted) throw new DOMException("Cancelled", "AbortError");
							setJob(projectId, board.id, node.id, undefined);
							setRun(projectId, node.id, { status: "error", stage: undefined, progress: undefined, error: NO_RECOVERY });
							return null;
						}
						const output: NodeOutput = { ...out, type: out.type ?? OUT_TYPE[node.kind], sig: job.sig, madeAt: out.madeAt || Date.now(), ...(job.sourceClip && { sourceClip: job.sourceClip }) };
						setOutput(projectId, board.id, node.id, output);
						setJob(projectId, board.id, node.id, undefined);
						setRun(projectId, node.id, { status: "done", stage: undefined, progress: 1 });
						return output;
					} catch (e) {
						if (ac.signal.aborted || isAbort(e)) {
							const stoppedStudio = e instanceof StudioWaitStopped && activeReceipt.api !== "cloud" && !!activeReceipt.id;
							const stoppedCloud = activeReceipt.api === "cloud" && !!activeReceipt.id && ac.signal.aborted && isAbort(e);
							if (stoppedStudio || stoppedCloud) setJob(projectId, board.id, node.id, { ...activeReceipt, waitStopped: true });
							else if (activeReceipt.api !== "cloud") setJob(projectId, board.id, node.id, undefined);
							setRun(projectId, node.id, { status: "cancelled", stage: activeReceipt.api === "cloud" || stoppedStudio ? STOP_WAITING : undefined, progress: undefined });
						} else {
							// A pickup error can be transient. Keep the service id so the next resume can retry instead of paying again.
							setRun(projectId, node.id, { status: "error", stage: undefined, progress: undefined, error: message(e) });
						}
						return null;
					} finally {
						if (flights.get(flightKey)?.ac === ac) flights.delete(flightKey);
					}
				})();
				flights.set(flightKey, { ac, done, nodeId: node.id, projectId, sig: job.sig, runState });
				picks.push(done);
			}
			await Promise.all(picks);
		},

		running: () => [...flights.values()].filter((flight) => isActive(flight.projectId)).map((flight) => flight.nodeId),
	};
	return engine;
}

/** The port a wire lands on, for a runner reading one input («face», «sound»): the first output wired there. */
export function firstInput(inputs: NodeInputs, port: string): NodeOutput | undefined {
	return inputs[port]?.[0];
}

/** Whether the node takes this port at all (a runner of a mode with no such port ignores it). */
export const hasPort = (node: Pick<BoardNode, "kind" | "mode">, port: string): boolean => !!inPort(node, port);

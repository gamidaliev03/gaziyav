// The two seams of the node canvas: a runner (one per kind / mode: what a node costs and how it is made, through the
// same calls the left panel's generators make) and the engine (plans a press, prices the whole chain once, runs it,
// cancels, picks up jobs after a reload). The stub engine at the bottom is real enough to compile and test against:
// it runs a plan one step after another; the engine file replaces it with the concurrency and spend rules.
import {
	type Board,
	type BoardNode,
	inputsOf,
	modeOf,
	type NodeInputs,
	type NodeJob,
	type NodeKind,
	type NodeMode,
	type NodeOutput,
	nodeById,
	nodeSig,
	type PlanBlock,
	type PlanStep,
	planRun,
	type RunScope,
} from "./model";

/** What one node costs. steps: the paid calls it makes (a dub is a voice and a lipsync = 2; free steps 0). */
export interface PriceQuote {
	usd: number;
	/** Account that supplied a reservation used in the spend confirmation. */
	account?: string;
	/** Voice model the price used, including when the node follows the project's default. */
	voiceModelId?: string;
	/** Priced before its inputs exist (lengths guessed): the real price may differ. */
	estimated?: boolean;
	/** The service already has this result (a cached lipsync): usd is 0. */
	cached?: boolean;
	/** An explicit take was sent but the editor is missing its receipt. */
	recovering?: boolean;
	/** Why it cannot run now (no key for the chosen service, a check failed): English, shown through t(). */
	blocking?: string;
	/** The price request failed and can be checked again. */
	retryable?: boolean;
	steps: number;
}

/** Shared by the board and card previews for one snapshot of the graph and services. */
export type PreviewQuoteCache = WeakMap<BoardNode, Map<string, Promise<PriceQuote>>>;

export interface RunCtl {
	signal: AbortSignal;
	/** English stage name (shown through t()) and 0..1 when known; `ownStart`: the own card's start percent while it starts. */
	onStage(stage: string, progress?: number, extra?: { ownStart?: number }): void;
	/** The service job as soon as it has an id: saved on the node so a reload picks it up. */
	onJob?(job: NodeJob): void;
	/** The project the run started in: results are imported there, never into another open one. */
	projectId: string;
	/** Recheck before another paid call after asynchronous preparation. */
	stillCurrent?(): boolean;
	/** The node's sig at the start: the output must carry it. */
	sig: string;
	/** A new take: the service must not hand back the previous result (cloud again: true, lipsync fresh: true). */
	again?: boolean;
}

export interface NodeRunner {
	price(node: BoardNode, inputs: NodeInputs, options?: { again?: boolean }): PriceQuote | Promise<PriceQuote>;
	/** Makes the node's output; any Media result is already in Media when this resolves. Rejects on abort. */
	run(node: BoardNode, inputs: NodeInputs, ctl: RunCtl): Promise<NodeOutput>;
	/** A job saved on the node (decision 7): its output when it finished, null when it is gone. */
	reattach?(node: BoardNode, job: NodeJob, ctl: RunCtl): Promise<NodeOutput | null>;
}

/** Runners by `kind` or `kind:mode` (the more exact key wins). */
export type RunnerTable = Partial<Record<NodeKind | `${NodeKind}:${NodeMode}`, NodeRunner>>;

export function runnerFor(table: RunnerTable, node: Pick<BoardNode, "kind" | "mode">): NodeRunner | undefined {
	const mode = modeOf(node);
	return (mode && table[`${node.kind}:${mode}` as const]) || table[node.kind];
}

export type NodeStatus = "idle" | "waiting" | "running" | "done" | "error" | "cancelled";

/** Runtime state of a node (the store keeps it; never saved). */
export interface NodeRun {
	status: NodeStatus;
	stage?: string;
	progress?: number;
	/** English message, shown through t(). */
	error?: string;
	price?: PriceQuote;
	/** The own card's start percent while the card starts (its start ring on the node), else undefined. */
	ownStart?: number;
}

export interface ChainPlan extends PlanStepsOf {
	boardId: string;
	projectId?: string;
	target: string;
	scope: RunScope;
}
interface PlanStepsOf {
	steps: PlanStep[];
	blocked: PlanBlock[];
}

/** One price for the whole press: «Make · $0.34 for 3 steps». */
export interface ChainPrice {
	usd: number;
	estimated: boolean;
	/** Paid calls in all. */
	steps: number;
	perNode: Record<string, PriceQuote>;
	/** The first reason the chain cannot run (a blocked node, a runner's blocking). */
	blocking?: string;
}

export interface RunReport {
	done: string[];
	failed?: { nodeId: string; error: string };
	cancelled: boolean;
	usd: number;
}

/** A receipt or completed take delivered after its owning project was unloaded. */
export type DeferredNodeChange = { kind: "job"; job: NodeJob | undefined } | { kind: "output"; output: NodeOutput };

export interface EngineHooks {
	/** Current board (the store's shown board, or the one with that id). */
	board(boardId: string): Board | undefined;
	setOutput(boardId: string, nodeId: string, output: NodeOutput): void;
	setJob(boardId: string, nodeId: string, job: NodeJob | undefined): void;
	setRun(nodeId: string, run: Partial<NodeRun> | null): void;
	/** A dormant owner can be updated on its next opening; never address the active duplicate. */
	deferNodeChange?(projectId: string, boardId: string, nodeId: string, change: DeferredNodeChange): void;
	projectId(): string;
}

export interface NodeEngine {
	plan(board: Board, nodeId: string, scope?: RunScope): ChainPlan;
	priceOf(plan: ChainPlan, board: Board, previewQuotes?: PreviewQuoteCache): Promise<ChainPrice>;
	/** Runs the plan after the press (the press is the consent under the spend limit; above it the engine asks once). */
	run(plan: ChainPlan, displayedPrice?: ChainPrice): Promise<RunReport>;
	/** One node, or everything running when no id. */
	cancel(nodeId?: string): void;
	/** On opening a board: every node with a saved job is followed again. */
	reattach(board: Board, nodeId?: string): Promise<void>;
}

export const BLOCK_TEXT: Record<PlanBlock["reason"], string> = {
	pick: "Pick a source first",
	input: "Connect the inputs first",
};

/** A Studio receipt was accepted, but the person stopped waiting before its result was picked up. */
export class StudioWaitStopped extends DOMException {
	constructor() { super("Stopped waiting. Retry checks the same job.", "AbortError"); }
}

export function onCancel(signal: AbortSignal, cancel: () => void): () => void {
	if (signal.aborted) cancel();
	else signal.addEventListener("abort", cancel, { once: true });
	return () => signal.removeEventListener("abort", cancel);
}

/** Sums the runners' prices of a plan. Inputs not made yet are empty: the runner prices by estimate. */
export async function priceChain(table: RunnerTable, plan: ChainPlan, board: Board): Promise<ChainPrice> {
	const perNode: Record<string, PriceQuote> = {};
	let usd = 0;
	let steps = 0;
	let estimated = false;
	let blocking: string | undefined = plan.blocked.length ? BLOCK_TEXT[plan.blocked[0].reason] : undefined;
	for (const step of plan.steps) {
		const node = nodeById(board, step.nodeId);
		const runner = node && runnerFor(table, node);
		if (!node || !runner) {
			blocking ??= "This node cannot run here";
			continue;
		}
		const q = await runner.price(node, inputsOf(board, node.id));
		perNode[node.id] = q;
		usd += q.cached ? 0 : q.usd;
		steps += q.steps;
		estimated ||= !!q.estimated;
		blocking ??= q.blocking;
	}
	return { usd: Math.round(usd * 1e4) / 1e4, estimated, steps, perNode, ...(blocking && { blocking }) };
}

/** The stub: plans and prices like the real one, runs the steps one after another, no spend question, no reattach. */
export function createStubEngine(table: RunnerTable, hooks: EngineHooks): NodeEngine {
	const running = new Map<string, AbortController>();
	return {
		plan(board, nodeId, scope = "node") {
			return { boardId: board.id, target: nodeId, scope, ...planRun(board, nodeId, scope) };
		},
		priceOf: (plan, board) => priceChain(table, plan, board),
		async run(plan) {
			const report: RunReport = { done: [], cancelled: false, usd: 0 };
			let stopped: string | undefined;
			if (plan.blocked.length) return { ...report, failed: { nodeId: plan.blocked[0].nodeId, error: BLOCK_TEXT[plan.blocked[0].reason] } };
			for (const s of plan.steps) hooks.setRun(s.nodeId, { status: "waiting" });
			for (const step of plan.steps) {
				const board = hooks.board(plan.boardId);
				const node = board && nodeById(board, step.nodeId);
				const runner = node && runnerFor(table, node);
				if (!board || !node || !runner) {
					report.failed = { nodeId: step.nodeId, error: "This node cannot run here" };
					break;
				}
				const ac = new AbortController();
				running.set(node.id, ac);
				stopped = node.id;
				hooks.setRun(node.id, { status: "running", progress: 0 });
				try {
					const out = await runner.run(node, inputsOf(board, node.id), {
						signal: ac.signal,
						onStage: (stage, progress) => hooks.setRun(node.id, { stage, progress }),
						onJob: (job) => hooks.setJob(plan.boardId, node.id, job),
						projectId: hooks.projectId(),
						sig: nodeSig(board, node.id),
						again: step.again,
					});
					hooks.setOutput(plan.boardId, node.id, out);
					hooks.setJob(plan.boardId, node.id, undefined);
					hooks.setRun(node.id, { status: "done", progress: 1 });
					report.done.push(node.id);
					report.usd = Math.round((report.usd + (out.costUsd ?? 0)) * 1e4) / 1e4;
				} catch (e) {
					const cancelled = ac.signal.aborted;
					hooks.setJob(plan.boardId, node.id, undefined);
					hooks.setRun(node.id, cancelled ? { status: "cancelled" } : { status: "error", error: e instanceof Error ? e.message : String(e) });
					if (cancelled) report.cancelled = true;
					else report.failed = { nodeId: node.id, error: e instanceof Error ? e.message : String(e) };
					break;
				} finally {
					running.delete(node.id);
				}
			}
			for (const s of plan.steps) if (!report.done.includes(s.nodeId) && s.nodeId !== stopped) hooks.setRun(s.nodeId, null);
			return report;
		},
		cancel(nodeId) {
			for (const [id, ac] of running) if (!nodeId || id === nodeId) ac.abort();
		},
		async reattach() {},
	};
}

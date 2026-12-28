// The node canvas's working half: one runner per operation, the engine bound to the store, and what the window calls —
// press (plan + one price + run), price, cancel, pick up jobs after a reload, «Add to timeline», picking a source.
// Import this only in the editor page (it reaches the editor, the generators and the app's server).
import { usePoint } from "@/cloud/client";
import { approveSpend } from "@/cloud/spend";
import { t } from "@/i18n";
import { useStudioStore } from "@/studio/client/studio-store";
import { createEngine, type Engine, wiredInputs } from "../engine";
import { dropMissingMedia, dropSteps, edgesInto, nodeSig, planBoard, type RunScope } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { ChainPlan, ChainPrice, EngineHooks, PreviewQuoteCache, RunnerTable, RunReport } from "../types";
import { pictureGenerateRunner, videoGenerateRunner } from "./cloud";
import { hasAsset } from "./common";
import { dubRunner } from "./dub";
import { lipsyncRunner } from "./lipsync";
import { generateTextRunner, timelineRunner, timelineTextRunner, typedTextRunner } from "./sources";
import { voiceRunner } from "./voice";

import { addToTimeline } from "./sources";

export { addToTimeline, importPicked, replaceSourceClip, selectedSource, selectedSpan, sourceClipOf } from "./sources";
export { nodeModels, videoModeOf } from "./cloud";
export { lipModelOf } from "./lipsync";
export { voiceBody } from "./voice";

/** Face swap is not here (it is being removed from the product). Picked values (a file, a Media asset) need no runner. */
export const RUNNERS: RunnerTable = {
	"text:typed": typedTextRunner,
	"text:timeline": timelineTextRunner,
	"text:generate": generateTextRunner,
	"audio:timeline": timelineRunner("audio"),
	"picture:timeline": timelineRunner("picture"),
	"video:timeline": timelineRunner("video"),
	"picture:generate": pictureGenerateRunner,
	"video:generate": videoGenerateRunner,
	voice: voiceRunner,
	lipsync: lipsyncRunner,
	dub: dubRunner,
};

const S = () => useNodesStore.getState();

export const nodeHooks: EngineHooks = {
	board: (id) => boardOf(S(), id),
	setOutput: (b, n, o) => S().setOutput(n, o, b),
	setJob: (b, n, j) => S().setJob(n, j, b),
	setRun: (n, r) => S().setRun(n, r),
	deferNodeChange: (p, b, n, change) => S().deferNodeChange(p, b, n, change),
	projectId: () => S().projectId ?? "",
};

/** The one engine of the page: the spend rule of the panels (a sum above «Ask above» in Settings asks once). */
export const nodeEngine: Engine = createEngine(RUNNERS, nodeHooks, {
	limitUsd: () => useStudioStore.getState().confirmAbove,
	confirm: async (price: ChainPrice) => {
		const status = usePoint.getState().status;
		const paid = Object.values(price.perNode).filter(quote => quote.usd > 0);
		const scope = status?.account && status.backend && paid.length && paid.every(quote => quote.account === status.account)
			? { backend: status.backend, account: status.account } : undefined;
		return !!(await approveSpend(t("{n} steps on the canvas", { n: price.steps }), price.usd, undefined, false, { scope }));
	},
});

useNodesStore.subscribe((current, previous) => {
	if (!current.projectId || current.projectId !== previous.projectId || current.doc === previous.doc) return;
	for (const oldBoard of previous.doc?.list ?? []) {
		const board = boardOf(current, oldBoard.id);
		if (board === oldBoard) continue;
		const ids = new Set(board?.nodes.map((node) => node.id));
		for (const node of oldBoard.nodes) if (!ids.has(node.id)) nodeEngine.cancel(node.id);
	}
});

/** The plan of a press on a node of the shown board (null: no board). */
export function planFor(nodeId: string, scope: RunScope = "node"): ChainPlan | null {
	const board = shownBoard(S());
	return board ? nodeEngine.plan(board, nodeId, scope) : null;
}

/** The one price a node's button shows for its press («Make · $0.34 for 3 steps»). */
export async function priceFor(nodeId: string, scope: RunScope = "node"): Promise<ChainPrice | null> {
	const board = shownBoard(S());
	const plan = board && nodeEngine.plan(board, nodeId, scope);
	return plan && board ? nodeEngine.priceOf(plan, board) : null;
}

/** A press: what feeds the node first (when not made yet), then the node; results into Media, never onto the timeline. */
export async function press(nodeId: string, scope: RunScope = "node"): Promise<RunReport | null> {
	const plan = planFor(nodeId, scope);
	return plan ? nodeEngine.run(plan) : null;
}

export const cancelNode = (nodeId?: string) => nodeEngine.cancel(nodeId);

/** The board's one «Run»: what it makes, its one price, and what waits for the person (by node, plain words). */
export interface BoardPreview {
	plan: ChainPlan;
	price: ChainPrice;
	/** Nodes a runner cannot make now, with its reason (no words, no key…); they and what follows them wait. */
	held: Record<string, string>;
	/** Nodes that need a pick or a wire (model planBoard). */
	blocked: string[];
}

/** What «Run» on the shown board would do now: every node not made or out of date, minus what waits for the person. */
export async function previewBoard(board = shownBoard(S()), previewQuotes?: PreviewQuoteCache): Promise<BoardPreview | null> {
	if (!board) return null;
	// a result whose Media item was removed counts as not made (Run makes it again), a pick as not picked
	board = dropMissingMedia(board, hasAsset);
	const whole = planBoard(board);
	const plan0: ChainPlan = { boardId: board.id, projectId: nodeHooks.projectId(), target: "", scope: "downstream", steps: whole.steps, blocked: [] };
	const first = await nodeEngine.priceOf(plan0, board, previewQuotes);
	const held: Record<string, string> = {};
	for (const s of plan0.steps) {
		const q = first.perNode[s.nodeId];
		if (!q) held[s.nodeId] = "This node cannot run here";
		else if (q.blocking) held[s.nodeId] = q.blocking;
	}
	const plan = dropSteps(board, plan0, new Set(Object.keys(held)));
	const perNode = Object.fromEntries(plan.steps.map((s) => [s.nodeId, first.perNode[s.nodeId]]).filter(([, q]) => !!q));
	const quotes = Object.values(perNode) as ChainPrice["perNode"][string][];
	const price: ChainPrice = {
		usd: Math.round(quotes.reduce((a, q) => a + (q.cached ? 0 : q.usd), 0) * 1e4) / 1e4,
		steps: quotes.reduce((a, q) => a + (q.cached ? 0 : q.steps), 0),
		// a step fed by another step of the same run is priced before its input exists
		estimated: quotes.some((q) => q.estimated) || plan.steps.some((s) => edgesInto(board, s.nodeId).some((e) => plan.steps.some((x) => x.nodeId === e.from.node))),
		perNode,
	};
	return { plan, price, held, blocked: whole.blocked.map((b) => b.nodeId) };
}

/** «Run»: the whole board, once (what is made stays made); what waits for the person is left for later. */
export async function runBoard(displayed?: BoardPreview): Promise<RunReport | null> {
	if (displayed && shownBoard(S())?.id !== displayed.plan.boardId) return null;
	const preview = displayed ?? await previewBoard();
	if (!preview?.plan.steps.length) return null;
	return nodeEngine.run(preview.plan, displayed?.price);
}

/**
 * On opening the canvas: the saved jobs are followed again. A result or a pick whose Media item was removed stays on its
 * node, marked missing on the card (never emptied silently): undoing the removal in the editor brings it back as it was.
 */
export async function resumeBoard(): Promise<void> {
	const board = shownBoard(S());
	if (board) await nodeEngine.reattach(board);
}

/** What a node's runner reads now (the window's form shows the wired values from it). */
export function inputsFor(nodeId: string) {
	const board = shownBoard(S());
	return board ? wiredInputs(board, nodeId) : {};
}

// The built app's harness drives the canvas through the same calls (test/node-canvas-run.mjs).
if (typeof window !== "undefined") {
	(window as unknown as { __gzNodes?: unknown }).__gzNodes = { store: useNodesStore, engine: nodeEngine, press, priceFor, planFor, cancelNode, resumeBoard, previewBoard, runBoard, nodeSig, addToTimeline: (id: string) => addToTimeline(boardOf(S())?.nodes.find((n) => n.id === id)?.output) };
}

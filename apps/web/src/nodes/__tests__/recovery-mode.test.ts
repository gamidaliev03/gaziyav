import { expect, test } from "bun:test";
import { createEngine } from "../engine";
import { type Board, type BoardsDoc, type NodeKind, type NodeJob, type NodeMode, nodeSig, freshness, type SourceRef } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks, NodeRunner, RunnerTable } from "../types";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) as Board;
const hooks: EngineHooks = {
	board: (id) => boardOf(S(), id),
	projectId: () => S().projectId ?? "",
	setOutput: (b, n, o) => S().setOutput(n, o, b),
	setJob: (b, n, job) => S().setJob(n, job, b),
	setRun: (n, run) => S().setRun(n, run),
};

const cases: Array<[NodeKind, NodeMode, SourceRef]> = [
	["picture", "media", { from: "media", id: "source-original" }],
	["video", "timeline", { from: "clip", mediaId: "source-original", elementId: "clip", trackId: "track", name: "Source", type: "video", trim: { from: 1, length: 3 } }],
];

test.each(cases)("accepted %s order remains recoverable after switching to %s and reopening", async (kind, mode, source) => {
	S().openFor(`cloud-receipt-${kind}`, undefined);
	let saved: BoardsDoc | undefined;
	const off = S().setSaver((_pid, doc) => { saved = JSON.parse(JSON.stringify(doc)) as BoardsDoc; return true; });
	try {
		const id = S().addNode(kind, { x: 0, y: 0 }, { mode: "generate", params: { model: "fixture-original-model", prompt: "Original prompt" } });
		const sig = nodeSig(board(), id);
		const receipt: NodeJob = { api: "cloud", id: `accepted-order-${kind}`, startedAt: 1, sig };
		S().setJob(id, receipt);
		S().setSourceWithMode(id, mode, source);
		S().setParams(id, { model: "fixture-different-model" });
		expect(S().flushSave()).toBe(true);
		const projectId = S().projectId!;
		S().unload();
		S().openFor(projectId, saved);

		let pulls = 0;
		let submissions = 0;
		let quotes = 0;
		const generator: NodeRunner = {
			price: () => { quotes++; return { usd: 9, steps: 1 }; },
			run: async () => { submissions++; throw new Error("no new order allowed"); },
			reattach: async (_n, job) => {
				pulls++;
				expect(job).toEqual(receipt);
				if (pulls === 1) throw new Error("Fixture temporary disconnect");
				return { type: kind as "picture" | "video", mediaId: "recovered-result", madeAt: 2, sig: "" };
			},
		};
		const table: RunnerTable = { [`${kind}:generate`]: generator, [`${kind}:timeline`]: { price: () => ({ usd: 0, steps: 1 }), run: async () => { throw new Error("wrong source runner"); } } };
		const engine = createEngine(table, hooks);
		await engine.reattach(board());
		expect(pulls).toBe(1);
		expect(board().nodes[0].job).toEqual(receipt);
		expect(S().runs[id]).toMatchObject({ status: "error", error: "Fixture temporary disconnect" });
		await engine.reattach(board(), id);
		expect(pulls).toBe(2);
		expect(board().nodes[0].output?.mediaId).toBe("source-original");
		expect(board().nodes[0].takes?.[0]).toMatchObject({ mediaId: "recovered-result", sig });
		expect(board().nodes[0].job).toBeUndefined();
		expect(S().runs[id]?.status).toBe("done");
		S().setMode(id, "generate");
		S().pickTake(id, 0);
		expect(board().nodes[0].output?.mediaId).toBe("recovered-result");
		expect(freshness(board(), id)).toBe("stale"); // the different model was not the original paid order
		expect(quotes).toBe(0);
		expect(submissions).toBe(0);
	} finally {
		S().unload();
		off();
	}
});

test("unavailable cloud recovery cannot discard a receipt or silently quote a new purchase", async () => {
	S().openFor("unavailable-recovery", undefined);
	const off = S().setSaver(() => true);
	try {
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const receipt: NodeJob = { api: "cloud", id: "known-order", startedAt: 1, sig: nodeSig(board(), id) };
		S().setJob(id, receipt);
		let quotes = 0;
		let submissions = 0;
		const engine = createEngine({
			"picture:generate": {
				price: () => { quotes++; return { usd: 1, steps: 1 }; },
				run: async () => { submissions++; throw new Error("no replacement order allowed"); },
			},
		}, hooks);
		await engine.reattach(board());
		expect(board().nodes[0].job).toEqual(receipt);
		expect(S().runs[id]?.status).toBe("error");
		const plan = engine.plan(board(), id);
		expect((await engine.priceOf(plan, board())).blocking).toContain("previous job could not be verified");
		expect((await engine.run(plan)).failed?.error).toContain("previous job could not be verified");
		expect(board().nodes[0].job).toEqual(receipt);
		expect(quotes).toBe(0);
		expect(submissions).toBe(0);
	} finally {
		S().unload();
		off();
	}
});

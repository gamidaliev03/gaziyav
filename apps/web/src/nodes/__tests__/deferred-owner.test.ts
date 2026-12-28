import { expect, test } from "bun:test";
import { createEngine } from "../engine";
import { type Board, type BoardsDoc, type NodeJob, nodeSig } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks } from "../types";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) as Board;

// No provider, account or file upload: the gates represent the acceptance and completion of one synthetic job.
test("late receipt and result belong to an unloaded project, never to its duplicate", async () => {
	const A = "fixture-deferred-project-a";
	const B = "fixture-deferred-project-b";
	const saves = new Map<string, BoardsDoc>();
	S().openFor(A, undefined);
	const off = S().setSaver((pid, doc) => { saves.set(pid, JSON.parse(JSON.stringify(doc))); return true; });
	const started = Promise.withResolvers<void>();
	const deliverReceipt = Promise.withResolvers<void>();
	const accepted = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const hooks: EngineHooks = {
		board: id => boardOf(S(), id),
		projectId: () => S().projectId ?? "",
		setOutput: (b, n, o) => S().setOutput(n, o, b),
		setJob: (b, n, j) => S().setJob(n, j, b),
		setRun: (n, r) => S().setRun(n, r),
		deferNodeChange: (pid, boardId, nodeId, change) => S().deferNodeChange(pid, boardId, nodeId, change),
	};
	let running: ReturnType<ReturnType<typeof createEngine>["run"]> | undefined;
	let submits = 0;
	try {
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "synthetic fixture" } });
		const sig = nodeSig(board(), id);
		const receipt: NodeJob = { api: "cloud", id: "accepted-fixture", sig, startedAt: 1 };
		expect(S().flushSave()).toBe(true);
		const duplicate = saves.get(A); // both projects share board and node ids, as project duplicates do
		const engine = createEngine({
			"picture:generate": {
				price: () => ({ usd: 0, steps: 1 }),
				run: async (_node, _inputs, ctl) => {
					submits++;
					started.resolve();
					await deliverReceipt.promise;
					ctl.onJob?.(receipt);
					accepted.resolve();
					await finish.promise;
					return { type: "picture", mediaId: "result-of-a", madeAt: 2, sig: "" };
				},
			},
		}, hooks);
		running = engine.run(engine.plan(board(), id));
		await started.promise;

		S().openFor(B, duplicate);
		deliverReceipt.resolve();
		await accepted.promise;
		expect(board().nodes[0].job).toBeUndefined();
		expect(board().nodes[0].output).toBeUndefined();
		S().openFor(A, saves.get(A));
		expect(board().nodes[0].job).toEqual(receipt);
		expect(S().flushSave()).toBe(true);

		S().openFor(B, duplicate);
		finish.resolve();
		expect((await running).done).toEqual([id]);
		expect(board().nodes[0].job).toBeUndefined();
		expect(board().nodes[0].output).toBeUndefined();
		S().openFor(A, saves.get(A));
		expect(board().nodes[0].job).toBeUndefined();
		expect(board().nodes[0].output).toMatchObject({ mediaId: "result-of-a", sig });
		expect(S().flushSave()).toBe(true);
		S().unload();
		S().openFor(A, saves.get(A));
		expect(board().nodes[0].output?.mediaId).toBe("result-of-a");
		expect(board().nodes[0].job).toBeUndefined();
		expect(submits).toBe(1);
	} finally {
		deliverReceipt.resolve(); finish.resolve();
		await running?.catch(() => {});
		S().unload(); off();
	}
});

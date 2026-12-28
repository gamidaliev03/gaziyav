import { expect, test } from "bun:test";
import { createEngine, type StepCtl } from "../engine";
import { type Board, type BoardsDoc, type NodeOutput } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks } from "../types";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) as Board;
const hooks: EngineHooks = {
	board: id => boardOf(S(), id), projectId: () => S().projectId ?? "",
	setOutput: (b, n, o) => S().setOutput(n, o, b),
	setJob: (b, n, j) => S().setJob(n, j, b),
	setRun: (n, r) => S().setRun(n, r),
	deferNodeChange: (pid, bid, nid, change) => S().deferNodeChange(pid, bid, nid, change),
};

for (const receipt of [true, false]) test(`reopen displays the owning live flight and its Stop (${receipt ? "accepted receipt" : "before receipt"})`, async () => {
	const A = `reopen-flight-a-${receipt}`, B = `reopen-flight-b-${receipt}`;
	const saves = new Map<string, BoardsDoc>();
	S().openFor(A, undefined);
	const off = S().setSaver((pid, doc) => { saves.set(pid, JSON.parse(JSON.stringify(doc))); return true; });
	const started = new Map([A, B].map(pid => [pid, Promise.withResolvers<void>()]));
	const pending = new Map<string, { ctl: StepCtl; complete: () => void }>();
	let recoveries = 0, submissions = 0;
	const engine = createEngine({
		"picture:generate": {
			price: () => ({ usd: 0, steps: 1 }),
			run: async (_node, _inputs, ctl) => {
				submissions++;
				if (receipt) ctl.onJob?.({ api: "cloud", id: `${ctl.projectId}-mock-job`, startedAt: 1, sig: ctl.sig });
				ctl.onStage("Synthetic starting", 0.1);
				const result = Promise.withResolvers<NodeOutput>();
				ctl.signal.addEventListener("abort", () => result.reject(new DOMException("Cancelled", "AbortError")), { once: true });
				pending.set(ctl.projectId, { ctl, complete: () => result.resolve({ type: "picture", mediaId: `${ctl.projectId}-result`, madeAt: 2, sig: "" }) });
				started.get(ctl.projectId)?.resolve();
				return result.promise;
			},
			reattach: async () => { recoveries++; throw new Error("A second recovery must not start while the original flight lives"); },
		},
	}, hooks);
	let arun: ReturnType<typeof engine.run> | undefined, brun: ReturnType<typeof engine.run> | undefined;
	try {
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Synthetic fixture" } });
		expect(S().flushSave()).toBe(true);
		const duplicate = saves.get(A)!;
		saves.set(B, duplicate); // the unopened duplicate already exists on disk
		arun = engine.run(engine.plan(board(), id));
		await started.get(A)!.promise;
		expect(S().runs[id]).toMatchObject({ status: "running", progress: 0.1 });

		S().openFor(B, duplicate);
		expect(S().runs[id]).toBeUndefined(); // another project with the same ids still has no A state
		brun = engine.run(engine.plan(board(), id));
		await started.get(B)!.promise;
		pending.get(A)!.ctl.onStage("Synthetic rendering", 0.65);
		expect(S().runs[id]).toMatchObject({ status: "running", stage: "Synthetic starting", progress: 0.1 });

		S().openFor(A, saves.get(A));
		await engine.reattach(board()); // the exact operation CanvasBody calls at board open
		expect(S().runs[id]).toMatchObject({ status: "running", stage: "Synthetic rendering", progress: 0.65 });
		expect(recoveries).toBe(0);
		expect(submissions).toBe(2); // one per original owner only
		engine.cancel(id); // the actual node Stop action
		expect((await arun).cancelled).toBe(true);
		expect(pending.get(A)!.ctl.signal.aborted).toBe(true);
		expect(pending.get(B)!.ctl.signal.aborted).toBe(false);

		S().openFor(B, saves.get(B));
		await engine.reattach(board());
		expect(S().runs[id]).toMatchObject({ status: "running", stage: "Synthetic starting", progress: 0.1 });
		pending.get(B)!.complete();
		expect((await brun).done).toEqual([id]);
		expect(board().nodes[0].output?.mediaId).toBe(`${B}-result`);
		expect(recoveries).toBe(0);
		expect(submissions).toBe(2);
	} finally {
		for (const task of pending.values()) task.complete();
		await Promise.allSettled([arun, brun]);
		S().unload(); off();
	}
});

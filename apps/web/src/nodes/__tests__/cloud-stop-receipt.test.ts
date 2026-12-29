import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointJob } from "@/cloud/client";
import { createEngine } from "../engine";
import { type Board, type NodeJob, type NodeOutput, nodeSig } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks } from "../types";

beforeAll(installOpenCutWasm);
const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) as Board;
const hooks: EngineHooks = {
	board: id => boardOf(S(), id), projectId: () => S().projectId ?? "",
	setOutput: (b, n, o) => S().setOutput(n, o, b), setJob: (b, n, j) => S().setJob(n, j, b),
	setRun: (n, r) => S().setRun(n, r), deferNodeChange: (p, b, n, c) => S().deferNodeChange(p, b, n, c),
};
const cases: Array<{ name: string; kind: "picture" | "video"; backend: "wavespeed" | "modal"; existing: boolean; final: "succeeded" | "failed"; ordinary?: boolean }> = [
	{ name: "fresh accepted picture after Stop cannot auto-import a finished result on reopening", kind: "picture", backend: "wavespeed", existing: false, final: "succeeded" },
	{ name: "accepted video after Stop cannot auto-retry interrupted receipt on reopening", kind: "video", backend: "modal", existing: true, final: "failed" },
	{ name: "ordinary accepted picture that was never stopped still recovers on reopen", kind: "picture", backend: "wavespeed", existing: true, final: "succeeded", ordinary: true },
];

for (const [i, c] of cases.entries()) test(c.name, async () => {
	const point = await import("@/cloud/client");
	const { pictureGenerateRunner, videoGenerateRunner } = await import("../run/cloud");
	const previous = point.usePoint.getState();
	const project = `fixture-cloud-stop-${i}`, receiptId = `accepted-cloud-fixture-${i}`;
	const modelId = `${c.backend}/fixture-model`;
	const kind = c.kind === "picture" ? "image" : "video";
	const sourceJob: PointJob = { id: receiptId, backend: c.backend, kind, model: modelId, prompt: "Synthetic shapes", cost: 0.05, state: "running", progress: 0, error: null, files: [], at: 1, projectId: project, input: { backend: c.backend, kind, model: modelId, prompt: "Synthetic shapes" } };
	const complete = () => ({ ...sourceJob, state: "succeeded" as const, progress: 100 });
	const calls: string[] = [];
	const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	let polls = 0;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const models = spyOn(point, "pointModels").mockResolvedValue([{ id: modelId, title: "Synthetic model", kind, api: c.backend }]);
	const quote = spyOn(point, "quotePoint").mockResolvedValue({ cost: .05, exact: true, account: "fixture-account" });
	const read = spyOn(point, "readPointJob").mockImplementation(async id => { calls.push("read:" + id); return sourceJob; });
	const imported = spyOn(point, "resultToMedia").mockImplementation(async j => {
		calls.push("import:" + j.id);
		return { id: "fixture-result", name: "Synthetic file", type: kind, file: new File(["mock"], "synthetic") };
	});
	point.usePoint.setState({
		status: { connected: true, backend: c.backend, account: "fixture-account" },
		jobs: c.existing ? [sourceJob] : [],
		start: async () => { calls.push("start"); point.usePoint.setState({ jobs: [sourceJob] }); return sourceJob; },
		poll: async id => {
			calls.push("poll:" + id);
			polls++;
			if (!c.ordinary && (!c.existing || polls > 1)) { reached.resolve(); await release.promise; }
		},
		retry: async (id, resumeOnly) => {
			calls.push("retry:" + id + ":" + resumeOnly);
			if (id !== receiptId || !resumeOnly) throw new Error("A new generation is not allowed in fixture");
			const job = complete(); point.usePoint.setState({ jobs: [job] }); return job;
		},
		cancel: async id => { calls.push("cancel:" + id); throw new Error("Synthetic disconnected cancellation"); },
	});
	S().openFor(project, undefined);
	let saved: string | undefined;
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const old: NodeOutput = { type: c.kind, mediaId: "earlier-take", madeAt: 1, sig: "earlier" };
		const id = S().addNode(c.kind, { x: 0, y: 0 }, { mode: "generate", params: { model: modelId, prompt: "Synthetic shapes" }, output: old });
		const node = () => board().nodes.find(n => n.id === id)!;
		const engine = createEngine({ "picture:generate": pictureGenerateRunner, "video:generate": videoGenerateRunner }, hooks);
		if (c.existing) {
			const receipt: NodeJob = { api: "cloud", id: receiptId, startedAt: 1, sig: nodeSig(board(), id) };
			S().setJob(id, receipt);
		}
		if (c.ordinary) {
			point.usePoint.setState({ jobs: [complete()] });
		} else {
			const pending = c.existing ? engine.reattach(board(), id) : (async () => {
				const plan = engine.plan(board(), id);
				return engine.run(plan, await engine.priceOf(plan, board()));
			})();
			await Promise.race([reached.promise, pending.then(() => { throw new Error("Generation ended before accepted poll"); })]);
			expect(node().job?.id).toBe(receiptId);
			engine.cancel(id);
			release.resolve();
			await pending;
			// The cloud job is still accepted even though the user's cancel request failed.
			expect(calls).toContain("cancel:" + receiptId);
			expect(node().job?.id).toBe(receiptId);
			expect(node().output).toEqual(old);
			expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		}
		expect(S().flushSave()).toBe(true);
		S().unload();
		S().openFor(project, JSON.parse(saved!));
		const reopened = createEngine({ "picture:generate": pictureGenerateRunner, "video:generate": videoGenerateRunner }, hooks);
		point.usePoint.setState({ jobs: [c.final === "succeeded" ? complete() : { ...sourceJob, state: "failed", error: "interrupted", canResume: true }] });
		const before = [...calls];
		await reopened.reattach(board());
		if (c.ordinary) {
			expect(calls).toEqual(["import:" + receiptId]);
		} else {
			expect(calls).toEqual(before);
			expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
			expect(node().output).toEqual(old);
			expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
			await reopened.reattach(board(), id);
			expect(calls.slice(before.length)).toEqual(c.final === "failed" ? ["retry:" + receiptId + ":true", "import:" + receiptId] : ["import:" + receiptId]);
		}
		expect(node().output?.mediaId).toBe("fixture-result");
		expect(node().job).toBeUndefined();
		expect(calls.filter(c => c === "start")).toHaveLength(c.existing ? 0 : 1);
		expect(fetch).not.toHaveBeenCalled();
	} finally { release.resolve(); S().unload(); off(); point.usePoint.setState(previous); fetch.mockRestore(); models.mockRestore(); quote.mockRestore(); read.mockRestore(); imported.mockRestore(); }
});

test("Stop while the first recovery poll is pending cannot import its late completed result", async () => {
	const point = await import("@/cloud/client");
	const { pictureGenerateRunner } = await import("../run/cloud");
	const previous = point.usePoint.getState();
	const project = "fixture-first-poll-stop", receiptId = "fixture-first-poll-job";
	const queued: PointJob = { id: receiptId, backend: "wavespeed", kind: "image", model: "fixture-model", prompt: "", cost: .05, state: "running", progress: 0, error: null, files: [], at: 1, projectId: project };
	const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external request"); }) as unknown as typeof globalThis.fetch);
	const imported = spyOn(point, "resultToMedia").mockResolvedValue({ id: "late-take", name: "Synthetic", type: "image", file: new File(["mock"], "late.png") });
	const calls: string[] = [];
	point.usePoint.setState({
		jobs: [queued],
		poll: async () => { calls.push("poll"); reached.resolve(); await release.promise; point.usePoint.setState({ jobs: [{ ...queued, state: "succeeded", progress: 100 }] }); },
		cancel: async () => { calls.push("cancel"); },
		retry: async () => { calls.push("retry"); throw new Error("Unexpected Retry"); },
		start: async () => { calls.push("start"); throw new Error("Unexpected new generation"); },
	});
	S().openFor(project, undefined);
	const off = S().setSaver(() => true);
	try {
		const old: NodeOutput = { type: "picture", mediaId: "old-take", sig: "old", madeAt: 1 };
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Synthetic" }, output: old });
		S().setJob(id, { api: "cloud", id: receiptId, startedAt: 1, sig: nodeSig(board(), id) });
		const engine = createEngine({ "picture:generate": pictureGenerateRunner }, hooks);
		const node = () => board().nodes[0];
		const pending = engine.reattach(board(), id);
		await reached.promise;
		engine.cancel(id);
		release.resolve();
		await pending;
		expect(imported).not.toHaveBeenCalled();
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		expect(node().output).toEqual(old);
		expect(calls).toEqual(["poll"]);
		await engine.reattach(board());
		expect(imported).not.toHaveBeenCalled();
		await engine.reattach(board(), id);
		expect(imported).toHaveBeenCalledTimes(1);
		expect(node().output?.mediaId).toBe("late-take");
		expect(calls).toEqual(["poll"]);
		expect(fetch).not.toHaveBeenCalled();
	} finally { release.resolve(); S().unload(); off(); point.usePoint.setState(previous); fetch.mockRestore(); imported.mockRestore(); }
});

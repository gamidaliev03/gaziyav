import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointJob } from "@/cloud/client";
import { createEngine } from "../engine";
import { type Board, type NodeJob, nodeSig } from "../model";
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
const source = "source-fixture-owner", copy = "copy-fixture-owner";
const asset = { id: "result-mock", name: "Synthetic result", type: "image" as const, file: new File(["mock"], "result.png", { type: "image/png" }) };
const record = (state: PointJob["state"], projectId?: string): PointJob => ({
	id: "receipt-fixture", backend: "wavespeed", kind: "image", model: "synthetic-model", prompt: "synthetic prompt", cost: 0,
	state, progress: 0, error: state === "failed" ? "Synthetic interrupted generation" : null, files: [], at: 1, projectId,
	...(state === "failed" && { canResume: true, input: { backend: "wavespeed", kind: "image", model: "synthetic-model", prompt: "synthetic prompt" } }),
});

async function fixture(job: PointJob, localKnown = true, pollMode: "complete" | "wait" | "foreign-result" = "complete", foreignDuringRead = false) {
	const point = await import("@/cloud/client");
	const { pictureGenerateRunner } = await import("../run/cloud");
	const previous = point.usePoint.getState();
	const calls: string[] = [];
	const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	let polls = 0;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { calls.push("unexpected network"); throw new Error("Network is forbidden in synthetic receipt fixture"); }) as unknown as typeof globalThis.fetch);
	const read = spyOn(point, "readPointJob").mockImplementation(async () => { calls.push("read mock"); if (foreignDuringRead) point.usePoint.setState({ jobs: [{ ...job, projectId: source }] }); return job; });
	const result = spyOn(point, "resultToMedia").mockImplementation(async (j) => { calls.push(`import:${j.projectId}`); return asset; });
	point.usePoint.setState({ jobs: localKnown ? [job] : [],
		poll: async () => {
			calls.push("poll"); polls++;
			if (pollMode === "wait") {
				if (polls >= 2) { reached.resolve(); await release.promise; }
			} else point.usePoint.setState({ jobs: [{ ...job, state: "succeeded", progress: 100, ...(pollMode === "foreign-result" && { projectId: source }) }] });
		},
		retry: async () => { calls.push("retry"); const next: PointJob = { ...job, state: "succeeded", progress: 100, ...(pollMode === "foreign-result" && { projectId: source }) }; point.usePoint.setState({jobs:[next]}); return next; },
		cancel: async () => { calls.push("cancel"); },
	});
	S().openFor(copy, undefined);
	const off = S().setSaver(() => true);
	const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "synthetic prompt" } });
	const receipt: NodeJob = { api: "cloud", id: job.id, startedAt: 1, sig: nodeSig(board(), id) };
	S().setJob(id, receipt);
	const engine = createEngine({ "picture:generate": pictureGenerateRunner }, hooks);
	return { point, calls, engine, id, receipt, reached, release, close() {
		release.resolve(); S().unload(); off(); point.usePoint.setState(previous); result.mockRestore(); read.mockRestore(); fetch.mockRestore();
	} };
}

for (const state of ["queued", "failed", "succeeded"] as const) test(`known foreign ${state} receipt is not polled, resumed, stopped or imported into the copy`, async () => {
	const original = record(state, source);
	const f = await fixture(original);
	try {
		await f.engine.reattach(board());
		f.engine.cancel(f.id);
		expect(f.calls).toEqual([]);
		expect(board().nodes[0].job).toEqual(f.receipt);
		expect(board().nodes[0].output).toBeUndefined();
		expect(S().runs[f.id]).toMatchObject({ status: "error", error: expect.stringContaining("another project") });
		expect(f.point.usePoint.getState().jobs).toEqual([original]);
	} finally { f.close(); }
});

for (const knownOwner of [copy, undefined]) test(`known ${knownOwner ? "correct-owner" : "legacy ownerless"} result can still be recovered`, async () => {
	const f = await fixture(record("succeeded", knownOwner));
	try {
		await f.engine.reattach(board());
		expect(f.calls).toEqual([`import:${copy}`]);
		expect(board().nodes[0].output?.mediaId).toBe(asset.id);
		expect(board().nodes[0].job).toBeUndefined();
		expect(S().runs[f.id]?.status).toBe("done");
	} finally { f.close(); }
});

test("a status read with explicit foreign owner is not reassigned to the copy", async () => {
	const f = await fixture(record("succeeded", source), false);
	try {
		await f.engine.reattach(board());
		expect(f.calls).toEqual(["read mock"]);
		expect(f.point.usePoint.getState().jobs).toEqual([]);
		expect(board().nodes[0].job).toEqual(f.receipt);
		expect(board().nodes[0].output).toBeUndefined();
		expect(S().runs[f.id]?.error).toContain("another project");
	} finally { f.close(); }
});

test("Stop cannot cancel a job whose locally known owner changed while its poll was in flight", async () => {
	const current = record("running", copy);
	const f = await fixture(current, true, "wait");
	const pending = f.engine.reattach(board());
	try {
		await f.reached.promise;
		// A later local status update identifies this receipt as belonging to another project.
		f.point.usePoint.setState({ jobs: [{ ...current, projectId: source }] });
		f.engine.cancel(f.id);
		f.release.resolve();
		await pending;
		expect(f.calls).toEqual(["poll", "poll"]); // both began before the mismatch became known
		expect(board().nodes[0].job).toEqual(f.receipt);
		expect(board().nodes[0].output).toBeUndefined();
	} finally { f.release.resolve(); await pending; f.close(); }
});


for (const state of ["queued", "failed"] as const) test(`a ${state === "queued" ? "poll" : "retry"} response identifying a different owner never imports that result`, async () => {
	const f = await fixture(record(state, copy), true, "foreign-result");
	try {
		await f.engine.reattach(board());
		expect(f.calls).toEqual([state === "queued" ? "poll" : "retry"]);
		expect(f.point.usePoint.getState().jobs[0].projectId).toBe(source);
		expect(board().nodes[0].job).toEqual(f.receipt);
		expect(board().nodes[0].output).toBeUndefined();
		expect(S().runs[f.id]?.error).toContain("another project");
	} finally { f.close(); }
});

test("an ownerless legacy status read remains recoverable", async () => {
	const f = await fixture(record("succeeded"), false);
	try {
		await f.engine.reattach(board());
		expect(f.calls).toEqual(["read mock", `import:${copy}`]);
		expect(board().nodes[0].output?.mediaId).toBe(asset.id);
		expect(board().nodes[0].job).toBeUndefined();
	} finally { f.close(); }
});


test("an ownerless cold read cannot overwrite an explicit foreign receipt discovered while the read was pending", async () => {
	const f = await fixture(record("succeeded"), false, "complete", true);
	try {
		await f.engine.reattach(board());
		expect(f.calls).toEqual(["read mock"]);
		expect(f.point.usePoint.getState().jobs[0].projectId).toBe(source);
		expect(board().nodes[0].job).toEqual(f.receipt);
		expect(board().nodes[0].output).toBeUndefined();
	} finally { f.close(); }
});

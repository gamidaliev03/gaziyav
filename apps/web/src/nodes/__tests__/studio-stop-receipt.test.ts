import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import type { JobState } from "@/studio/client/api";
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
async function waitUntil(predicate: () => boolean) {
	for (let i = 0; i < 200; ++i) {
		if (predicate()) return;
		await new Promise(resolve => setTimeout(resolve, 5));
	}
	throw new Error("Fixture did not reach accepted job");
}

const cases = [
	{ name: "fresh voice receipt survives unverified Stop, restart and explicit Retry", kind: "voice", existing: false, cancelled: false },
	{ name: "restored voice receipt survives second Stop and checks known cancellation only on explicit Retry", kind: "voice", existing: true, cancelled: true },
	{ name: "restored lipsync receipt survives unverified Stop, restart and explicit Retry", kind: "lipsync", existing: true, cancelled: false },
] as const;

for (const [i, c] of cases.entries()) test(c.name, async () => {
	const { studioApi } = await import("@/studio/client/api");
	const common = await import("../run/common");
	const { voiceRunner } = await import("../run/voice");
	const { lipsyncRunner } = await import("../run/lipsync");
	const { useFal } = await import("@/fal/client");
	const previous = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const project = `fixture-studio-stop-${i}`;
	const receiptId = `accepted-local-studio-fixture-${i}`;
	let status: JobState["status"] = "running";
	const state = () => ({ id: receiptId, kind: c.kind, status, startedAt: 1, cost: 0.01, stages: [], ...(status === "done" && { result: { fileId: "synthetic-result", duration: 2 } }) });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		if (String(input) === "/api/studio/jobs/generate-voice") return Response.json(state());
		throw new Error("No external requests");
	}) as unknown as typeof globalThis.fetch);
	const quote = spyOn(studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, cached: false, account: "fixture-account" });
	const read = spyOn(studioApi, "job").mockImplementation(async id => { expect(id).toBe(receiptId); return state(); });
	const cancel = spyOn(studioApi, "cancel").mockImplementation(async () => { throw new Error("Fixture cancellation request disconnected"); });
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (_id, name) => ({ id: "recovered-media", name, type: c.kind === "voice" ? "audio" : "video", file: new File(["synthetic"], name), duration: 2 }));
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const old: NodeOutput = { type: c.kind === "voice" ? "audio" : "video", mediaId: "earlier-take", madeAt: 1, sig: "earlier" };
		const id = S().addNode(c.kind, { x: 0, y: 0 }, { params: c.kind === "voice" ? { model: PAID_QWEN_TTS, text: "Synthetic text", voice: "own:vivian" } : { model: PAID_SYNC_3 }, output: old });
		const node = () => board().nodes.find(n => n.id === id)!;
		const engine = createEngine({ voice: voiceRunner, lipsync: lipsyncRunner }, hooks);
		let pending: Promise<unknown>;
		if (c.existing) {
			const receipt: NodeJob = { api: c.kind === "voice" ? "voice" : "studio", id: receiptId, startedAt: 1, sig: nodeSig(board(), id), modelId: c.kind === "voice" ? PAID_QWEN_TTS : PAID_SYNC_3 };
			S().setJob(id, receipt);
			pending = engine.reattach(board(), id);
			await waitUntil(() => read.mock.calls.length > 0);
		} else {
			const plan = engine.plan(board(), id);
			const price = await engine.priceOf(plan, board());
			pending = engine.run(plan, price);
			await waitUntil(() => node().job?.id === receiptId);
		}
		// The accepted synthetic Studio receipt exists and the job was still running. Cancel transport fails.
		await new Promise(resolve => setTimeout(resolve, 10));
		expect(engine.running()).toContain(id);
		engine.cancel(id);
		await pending;
		expect(cancel).toHaveBeenCalledWith(receiptId);
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		expect(node().output).toEqual(old);
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		const attempts = fetch.mock.calls.length;
		expect(attempts).toBe(c.existing ? 0 : 1);
		expect(S().flushSave()).toBe(true);
		S().unload();
		S().openFor(project, JSON.parse(saved!));
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		status = c.cancelled ? "cancelled" : "done";
		const polls = read.mock.calls.length;
		const reopened = createEngine({ voice: voiceRunner, lipsync: lipsyncRunner }, hooks);
		await reopened.reattach(board());
		// Opening the board cannot resume a job that the person had explicitly stopped.
		expect(read.mock.calls.length).toBe(polls);
		expect(node().job?.id).toBe(receiptId);
		expect(node().output).toEqual(old);
		await reopened.reattach(board(), id);
		expect(read.mock.calls.length).toBe(polls + 1);
		expect(fetch.mock.calls.length).toBe(attempts);
		expect(node().job).toBeUndefined();
		if (c.cancelled) {
			expect(node().output).toEqual(old);
			expect(S().runs[id]?.status).toBe("error");
			expect(imported).not.toHaveBeenCalled();
		} else {
			expect(node().output?.mediaId).toBe("recovered-media");
			expect(S().runs[id]?.status).toBe("done");
			expect(imported).toHaveBeenCalledTimes(1);
		}
	} finally {
		S().unload(); off(); fetch.mockRestore(); quote.mockRestore(); read.mockRestore(); cancel.mockRestore(); active.mockRestore(); imported.mockRestore(); useFal.setState({ status: previous });
	}
});

test("a server-confirmed terminal cancellation clears the original receipt and leaves the old take", async () => {
	const { studioApi } = await import("@/studio/client/api");
	const { voiceRunner } = await import("../run/voice");
	const receiptId = "confirmed-cancelled-fixture";
	let reads = 0;
	const read = spyOn(studioApi, "job").mockImplementation(async () => ({
		id: receiptId, kind: "voice", startedAt: 1, stages: [], cost: 0, status: reads++ === 0 ? "running" : "cancelled",
	}));
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const cancel = spyOn(studioApi, "cancel");
	S().openFor("fixture-confirmed-cancel", undefined);
	const off = S().setSaver(() => true);
	try {
		const old: NodeOutput = { type: "audio", mediaId: "previous-take", madeAt: 1, sig: "previous" };
		const id = S().addNode("voice", { x: 0, y: 0 }, { params: { model: PAID_QWEN_TTS, text: "Synthetic" }, output: old });
		S().setJob(id, { api: "voice", id: receiptId, startedAt: 1, sig: nodeSig(board(), id) });
		const engine = createEngine({ voice: voiceRunner }, hooks);
		await engine.reattach(board(), id);
		const node = board().nodes.find(n => n.id === id)!;
		expect(reads).toBe(2);
		expect(node.job).toBeUndefined();
		expect(node.output).toEqual(old);
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: undefined });
		expect(cancel).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
	} finally { S().unload(); off(); read.mockRestore(); fetch.mockRestore(); cancel.mockRestore(); }
});

test("Stop during a disconnected initial receipt read preserves the known order without a new request", async () => {
	const { studioApi } = await import("@/studio/client/api");
	const common = await import("../run/common");
	const { voiceRunner } = await import("../run/voice");
	const receiptId = "pending-read-fixture";
	let rejectRead!: (error: Error) => void;
	const pendingRead = new Promise<JobState>((_, reject) => { rejectRead = reject; });
	const read = spyOn(studioApi, "job").mockImplementation(async () => pendingRead);
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const cancel = spyOn(studioApi, "cancel");
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (_id, name) => ({
		id: "recovered-media", name, type: "audio", file: new File(["synthetic"], name), duration: 2,
	}));
	S().openFor("fixture-disconnected-read", undefined);
	const off = S().setSaver(() => true);
	try {
		const old: NodeOutput = { type: "audio", mediaId: "previous-take", madeAt: 1, sig: "previous" };
		const id = S().addNode("voice", { x: 0, y: 0 }, { params: { model: PAID_QWEN_TTS, text: "Synthetic" }, output: old });
		S().setJob(id, { api: "voice", id: receiptId, startedAt: 1, sig: nodeSig(board(), id) });
		const node = () => board().nodes.find(n => n.id === id)!;
		const engine = createEngine({ voice: voiceRunner }, hooks);
		const running = engine.reattach(board(), id);
		await waitUntil(() => read.mock.calls.length === 1);
		engine.cancel(id);
		rejectRead(new Error("Fixture initial status read disconnected"));
		await running;
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		expect(node().output).toEqual(old);
		expect(cancel).not.toHaveBeenCalled();
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		await engine.reattach(board());
		expect(read).toHaveBeenCalledTimes(1);
		read.mockImplementation(async () => ({ id: receiptId, kind: "voice", status: "done", startedAt: 1, stages: [], cost: .01, result: { fileId: "synthetic" } }));
		await engine.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(2);
		expect(fetch).not.toHaveBeenCalled();
		expect(node().output?.mediaId).toBe("recovered-media");
		expect(node().job).toBeUndefined();
	} finally { S().unload(); off(); read.mockRestore(); fetch.mockRestore(); cancel.mockRestore(); imported.mockRestore(); }
});

const lateStatuses = [
	{ name: "restored Voice initial status", phase: "initial", kind: "voice", existing: true, via: "node" },
	{ name: "restored Lipsync initial status", phase: "initial", kind: "lipsync", existing: true, via: "node" },
	{ name: "restored Voice ongoing status", phase: "poll", kind: "voice", existing: true, via: "node" },
	{ name: "fresh Voice ongoing status", phase: "poll", kind: "voice", existing: false, via: "node" },
	{ name: "fresh Voice late accepted start", phase: "start", kind: "voice", existing: false, via: "node" },
	{ name: "restored Voice Activity Cancel", phase: "poll", kind: "voice", existing: true, via: "activity" },
	{ name: "fresh Voice Activity Cancel", phase: "poll", kind: "voice", existing: false, via: "activity" },
	{ name: "restored Voice Activity then node Stop", phase: "poll", kind: "voice", existing: true, via: "both" },
	{ name: "restored Voice node then Activity Cancel", phase: "poll", kind: "voice", existing: true, via: "reverse" },
	{ name: "Activity Stop with buffered terminal failure", phase: "poll", kind: "voice", existing: true, via: "activity", terminal: "failed" },
	{ name: "Activity Stop with buffered confirmed cancellation", phase: "poll", kind: "voice", existing: true, via: "activity", terminal: "cancelled" },
] as const;

for (const [i, c] of lateStatuses.entries()) test(`${c.name}: ${"terminal" in c ? "verified terminal state clears receipt without import" : "Stop ignores buffered Done and explicit Retry uses only the same receipt"}`, async () => {
	const { studioApi } = await import("@/studio/client/api");
	const common = await import("../run/common");
	const { voiceRunner } = await import("../run/voice");
	const { lipsyncRunner } = await import("../run/lipsync");
	const { useFal } = await import("@/fal/client");
	const { useJobsStore, jobCenter } = await import("@/jobs/store");
	const previousJobs = useJobsStore.getState().jobs;
	useJobsStore.setState({ jobs: [] });
	const previous = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const project = `fixture-studio-late-${i}`;
	const receiptId = `accepted-studio-late-${i}`;
	const state = (status: JobState["status"]): JobState => ({ id: receiptId, kind: c.kind, status, startedAt: 1, cost: 0.01, stages: [], ...(status === "done" && { result: { fileId: "synthetic-result", duration: 2 } }) });
	let release!: (s: JobState) => void;
	const held = new Promise<JobState>(resolve => { release = resolve; });
	// This transport deliberately ignores the AbortSignal: a buffered response still
	// arrives after Stop, just as a response whose bytes are already available can.
	let waiting = false;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
		if (String(input) === "/api/studio/jobs/generate-voice") {
			if (c.phase === "start") { waiting = true; return Response.json(await held); }
			return Response.json(state("running"));
		}
		throw new Error("Unexpected external request");
	}) as unknown as typeof globalThis.fetch);
	const quote = spyOn(studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, cached: false, account: "fixture-account" });
	let reads = 0;
	let retry = false;
	const read = spyOn(studioApi, "job").mockImplementation(async id => {
		expect(id).toBe(receiptId);
		if (retry) return state("done");
		if (++reads === (c.existing && c.phase === "poll" ? 2 : 1)) { waiting = true; return held; }
		return state("running");
	});
	const cancel = spyOn(studioApi, "cancel").mockResolvedValue({ cancelled: false });
	const active = spyOn(common, "activeIs").mockReturnValue(false);
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (_id, name) => ({ id: "recovered-media", name, type: c.kind === "voice" ? "audio" : "video", file: new File(["synthetic"], name), duration: 2 }));
	let saved: string | undefined;
	S().openFor(project, undefined);
	const off = S().setSaver((_p, doc) => { saved = JSON.stringify(doc); return true; });
	try {
		const old: NodeOutput = { type: c.kind === "voice" ? "audio" : "video", mediaId: "earlier-take", madeAt: 1, sig: "earlier" };
		const id = S().addNode(c.kind, { x: 0, y: 0 }, { params: c.kind === "voice" ? { model: PAID_QWEN_TTS, text: "Synthetic text", voice: "own:vivian" } : { model: PAID_SYNC_3 }, output: old });
		const node = () => board().nodes.find(n => n.id === id)!;
		const engine = createEngine({ voice: voiceRunner, lipsync: lipsyncRunner }, hooks);
		let pending: Promise<unknown>;
		if (c.existing) {
			S().setJob(id, { api: c.kind === "voice" ? "voice" : "studio", id: receiptId, startedAt: 1, sig: nodeSig(board(), id), modelId: c.kind === "voice" ? PAID_QWEN_TTS : PAID_SYNC_3 });
			pending = engine.reattach(board(), id);
		} else {
			const plan = engine.plan(board(), id);
			pending = engine.run(plan, await engine.priceOf(plan, board()));
		}
		await waitUntil(() => waiting);
		expect(engine.running()).toContain(id);
		if (c.via === "node") engine.cancel(id);
		else {
			// Same real job-center dispatch/removal as the Activity Cancel button.
			const row = useJobsStore.getState().jobs.find(j => j.status === "running");
			expect(row?.cancel).toBeDefined();
			if (c.via === "reverse") engine.cancel(id);
			row!.cancel!();
			jobCenter.remove(row!.id);
			if (c.via === "both") engine.cancel(id);
		}
		release(state("terminal" in c ? c.terminal : "done"));
		await pending;
		expect(node().output).toEqual(old);
		if ("terminal" in c) {
			expect(node().job).toBeUndefined();
			expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: undefined });
			expect(imported).not.toHaveBeenCalled();
			expect(cancel.mock.calls).toEqual([[receiptId]]);
			expect(fetch).not.toHaveBeenCalled();
			return;
		}
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		expect(imported).not.toHaveBeenCalled();
		expect(S().runs[id]).toMatchObject({ status: "cancelled", stage: "Stopped waiting. Retry checks the same job." });
		expect(cancel).toHaveBeenCalledTimes(c.phase === "initial" ? 0 : 1);
		if (c.phase !== "initial") expect(cancel).toHaveBeenCalledWith(receiptId);
		const attempts = c.existing ? 0 : 1;
		expect(fetch).toHaveBeenCalledTimes(attempts);
		expect(S().flushSave()).toBe(true);
		S().unload();
		S().openFor(project, JSON.parse(saved!));
		const reopened = createEngine({ voice: voiceRunner, lipsync: lipsyncRunner }, hooks);
		const polls = read.mock.calls.length;
		retry = true;
		await reopened.reattach(board());
		expect(read).toHaveBeenCalledTimes(polls);
		expect(node().output).toEqual(old);
		expect(node().job).toMatchObject({ id: receiptId, waitStopped: true });
		await reopened.reattach(board(), id);
		expect(read).toHaveBeenCalledTimes(polls + 1);
		expect(fetch).toHaveBeenCalledTimes(attempts);
		expect(imported).toHaveBeenCalledTimes(1);
		expect(node().output?.mediaId).toBe("recovered-media");
		expect(node().job).toBeUndefined();
		expect(S().runs[id]?.status).toBe("done");
	} finally {
		release(state("done"));
		S().unload(); off(); fetch.mockRestore(); quote.mockRestore(); read.mockRestore(); cancel.mockRestore(); active.mockRestore(); imported.mockRestore(); useFal.setState({ status: previous }); useJobsStore.setState({ jobs: previousJobs });
	}
});

test("Activity Cancel is scoped to its own receipt; another simultaneous job still delivers", async () => {
	const { studioApi } = await import("@/studio/client/api");
	const common = await import("../run/common");
	const { voiceRunner } = await import("../run/voice");
	const { useJobsStore, jobCenter } = await import("@/jobs/store");
	const previousJobs = useJobsStore.getState().jobs;
	useJobsStore.setState({ jobs: [] });
	const receipts = ["fixture-activity-a", "fixture-activity-b"];
	const state = (id: string, status: JobState["status"]): JobState => ({ id, kind: "voice", status, startedAt: 1, cost: 0.01, stages: [], ...(status === "done" && { result: { fileId: id, duration: 2 } }) });
	const gates = new Map<string, { promise: Promise<JobState>; release: (s: JobState) => void }>();
	const counts = new Map<string, number>();
	for (const id of receipts) {
		let release!: (s: JobState) => void;
		const promise = new Promise<JobState>(resolve => { release = resolve; });
		gates.set(id, { promise, release });
	}
	const read = spyOn(studioApi, "job").mockImplementation(async id => {
		expect(receipts).toContain(id);
		const count = (counts.get(id) ?? 0) + 1;
		counts.set(id, count);
		return count === 1 ? state(id, "running") : gates.get(id)!.promise;
	});
	const cancel = spyOn(studioApi, "cancel").mockResolvedValue({ cancelled: false });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const imported = spyOn(common, "studioResultToMedia").mockImplementation(async (id, name) => ({ id: `result-${id}`, name, type: "audio", file: new File(["synthetic"], name), duration: 2 }));
	S().openFor("fixture-activity-owner", undefined);
	const off = S().setSaver(() => true);
	try {
		const nodes = receipts.map((receipt, i) => {
			const old: NodeOutput = { type: "audio", mediaId: `old-${i}`, madeAt: 1, sig: "previous" };
			const id = S().addNode("voice", { x: i * 400, y: 0 }, { params: { model: PAID_QWEN_TTS, text: `Synthetic ${i}` }, output: old });
			S().setJob(id, { api: "voice", id: receipt, startedAt: 1, sig: nodeSig(board(), id), modelId: PAID_QWEN_TTS });
			return { id, old, node: () => board().nodes.find(n => n.id === id)! };
		});
		const [a, b] = nodes;
		const engine = createEngine({ voice: voiceRunner }, hooks);
		const first = engine.reattach(board(), a.id);
		await waitUntil(() => counts.get(receipts[0]) === 2);
		const rowA = useJobsStore.getState().jobs.find(j => j.status === "running")!;
		expect(rowA.cancel).toBeDefined();
		const second = engine.reattach(board(), b.id);
		await waitUntil(() => counts.get(receipts[1]) === 2);
		expect(useJobsStore.getState().jobs.filter(j => j.status === "running")).toHaveLength(2);
		rowA.cancel!(); jobCenter.remove(rowA.id);
		// A stale double click from the same row must not issue another DELETE.
		rowA.cancel!();
		for (const id of receipts) gates.get(id)!.release(state(id, "done"));
		await Promise.all([first, second]);
		expect(a.node().output).toEqual(a.old);
		expect(a.node().job).toMatchObject({ id: receipts[0], waitStopped: true });
		expect(b.node().output?.mediaId).toBe(`result-${receipts[1]}`);
		expect(b.node().job).toBeUndefined();
		expect(cancel.mock.calls).toEqual([[receipts[0]]]);
		expect(imported.mock.calls.map(c => c[0])).toEqual([receipts[1]]);
		expect(fetch).not.toHaveBeenCalled();
		await engine.reattach(board(), a.id);
		expect(a.node().output?.mediaId).toBe(`result-${receipts[0]}`);
		expect(imported.mock.calls.map(c => c[0])).toEqual([receipts[1], receipts[0]]);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		for (const id of receipts) gates.get(id)!.release(state(id, "done"));
		S().unload(); off(); read.mockRestore(); cancel.mockRestore(); fetch.mockRestore(); imported.mockRestore(); useJobsStore.setState({ jobs: previousJobs });
	}
});

import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointJob } from "../client";

let point: typeof import("../client").usePoint;
let pointJobPrice: typeof import("../client").pointJobPrice;
let activity: typeof import("../components/active-job");
const realFetch = globalThis.fetch;

beforeAll(async () => {
	await installOpenCutWasm();
	({ usePoint: point, pointJobPrice } = await import("../client"));
	activity = await import("../components/active-job");
}, 60_000);

afterEach(() => {
	point.setState({ jobs: [] });
	globalThis.fetch = realFetch;
});

function generation(id: string, options: Partial<PointJob> = {}): PointJob {
	return { id, kind: "image", projectId: "project", backend: "modal", model: "qwen", prompt: "fixture", at: 0, cost: 0, state: "queued", progress: 1, error: null, files: [], ...options };
}

function respondTo(run: (url: string, init?: RequestInit) => Promise<Response> | Response) {
	globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		return run(url, init);
	}, { preconnect: realFetch.preconnect });
}

test("a slow read is shared while another generation advances independently", async () => {
	const a = generation("queued-slow");
	const b = generation("running-fast", { state: "running", progress: 26 });
	const slow = Promise.withResolvers<Response>();
	const twoFast = Promise.withResolvers<void>();
	let slowReads = 0;
	let fastReads = 0;
	respondTo((url) => {
		if (url === `/api/cloud/job/${a.id}`) {
			slowReads++;
			return slow.promise;
		}
		if (url === `/api/cloud/job/${b.id}`) {
			if (++fastReads === 2) twoFast.resolve();
			return Response.json({ ...b, progress: fastReads === 1 ? 44 : 70 });
		}
		throw new Error(`Unexpected request: ${url}`);
	});
	point.setState({ jobs: [a, b] });
	const poll = point.getState().poll;
	const first = poll();
	let second: Promise<void> | undefined;
	try {
		await poll(b.id);
		expect(point.getState().jobs[1].progress).toBe(44);
		second = poll();
		await twoFast.promise;
		await poll(b.id);
		expect(point.getState().jobs[1].progress).toBe(70);
		expect([slowReads, fastReads]).toEqual([1, 2]);
	} finally {
		slow.resolve(Response.json(a));
		await Promise.all([first, second]);
	}
	expect(point.getState().jobs[0]).toMatchObject({ id: a.id, state: "queued" });
});

test("a reattached job immediately replaces its old read and ignores the stale response", async () => {
	const job = generation("reattaching");
	const old = Promise.withResolvers<Response>();
	let replacedSignal: AbortSignal | null | undefined;
	let reads = 0;
	respondTo((url, init) => {
		expect(url).toBe(`/api/cloud/job/${job.id}`);
		if (++reads === 1) {
			replacedSignal = init?.signal;
			return old.promise;
		}
		return Response.json({ ...job, state: "running", progress: 70 });
	});
	point.setState({ jobs: [job] });
	const poll = point.getState().poll;
	const first = poll(job.id);
	point.setState({ jobs: [{ ...job }] });
	const reattached = poll(job.id);
	try {
		await reattached;
		expect(replacedSignal?.aborted).toBe(true);
		expect(reads).toBe(2);
	} finally {
		old.resolve(Response.json({ ...job, state: "failed", error: "stale before reattach" }));
		await first;
	}
	expect(point.getState().jobs[0]).toMatchObject({ id: job.id, state: "running", progress: 70, error: null });
});

test("a malformed response leaves the previous card active so it can recover on the next poll", async () => {
	const job = generation("malformed-status", { state: "running", progress: 40 });
	let reads = 0;
	respondTo((url) => {
		expect(url).toBe(`/api/cloud/job/${job.id}`);
		return ++reads === 1 ? new Response("<html>Restarting</html>") : Response.json({ ...job, progress: 60 });
	});
	point.setState({ jobs: [job] });
	await point.getState().poll(job.id);
	expect(point.getState().jobs[0]).toMatchObject({ state: "running", progress: 40, files: [], error: expect.stringContaining("checked again") });
	await point.getState().poll(job.id);
	expect(point.getState().jobs[0]).toMatchObject({ state: "running", progress: 60, error: null });
});

test("Stop reads a newer status even if a pre-cancellation poll was already in flight", async () => {
	const job = generation("stopping");
	const previous = Promise.withResolvers<Response>();
	let beforeStopSignal: AbortSignal | null | undefined;
	let reads = 0;
	respondTo((url, init) => {
		if (url === `/api/cloud/cancel/${job.id}`) {
			return Response.json({ ok: true });
		}
		if (url === `/api/cloud/job/${job.id}`) {
			if (++reads === 1) {
				beforeStopSignal = init?.signal;
				return previous.promise;
			}
			return Response.json({ ...job, state: "failed", error: "Cancelled" });
		}
		throw new Error(`Unexpected request: ${url}`);
	});
	point.setState({ jobs: [job] });
	const priorPoll = point.getState().poll(job.id);
	try {
		await point.getState().cancel(job.id);
		expect(reads).toBe(2);
		expect(beforeStopSignal?.aborted).toBe(true);
	} finally {
		previous.resolve(Response.json(job));
		await priorPoll;
	}
	expect(point.getState().jobs[0]).toMatchObject({ id: job.id, state: "failed", error: "Cancelled" });
});

test("history must keep a stopped receipt with Retry available and preserve prior charge guards", () => {
	const job = generation("stopped-receipt", { backend: "wavespeed", state: "failed", error: "Cancelled" });
	expect(activity.dismissStoppedPointJob({ ...job, canResume: true })).toBe(false);
	expect(activity.dismissStoppedPointJob({ ...job, canResume: false, terminal: true })).toBe(true);
	expect(activity.dismissStoppedPointJob({ ...job, backend: "modal", chargePending: true })).toBe(false);
	expect(activity.dismissStoppedPointJob({ ...job, backend: "modal", chargedUsd: 0.02 })).toBe(false);
	expect(activity.dismissStoppedPointJob({ ...job, backend: "modal", chargedUsd: 0 })).toBe(true);
	expect(activity.dismissStoppedPointJob({ ...job, state: "succeeded" })).toBe(false);
	expect(activity.dismissStoppedPointJob(undefined)).toBe(false);
});

test("Retry identifies the exact saved generation and its backend even after changing active service", async () => {
	const job = generation("stored-wave", { backend: "wavespeed", state: "failed", cost: 0.25, input: { kind: "image", backend: "wavespeed", prompt: "fixture", model: "fixture-wave-model" } });
	const oldStatus = point.getState().status;
	const calls: string[] = [];
	let sent: unknown;
	respondTo((url, init) => {
		calls.push(`${init?.method ?? "GET"} ${url}`);
		if (url === "/api/cloud/generate") {
			sent = JSON.parse(String(init?.body));
			return Response.json({ jobId: job.id, backend: "wavespeed", cost: job.cost, same: { state: "running" } });
		}
		if (url === `/api/cloud/job/${job.id}`) return Response.json({ ...job, state: "running" });
		throw new Error(`Unexpected request: ${url}`);
	});
	point.setState({ jobs: [job], status: { connected: true, backend: "modal" } });
	try {
		expect((await point.getState().retry(job.id, true)).id).toBe(job.id);
		expect(sent).toMatchObject({ backend: "wavespeed", retry: true, resumeOnly: true, retryJobId: job.id });
		expect(calls).toEqual(["POST /api/cloud/generate", `GET /api/cloud/job/${job.id}`]);
	} finally {
		point.setState({ status: oldStatus });
	}
});

test("the Point summary prioritizes the project's running image and keeps queued jobs free of placeholder percentages", () => {
	const t = (text: string) => text;
	const foreign = generation("foreign-running", { projectId: "other", state: "running", progress: 84 });
	const video = generation("video-running", { kind: "video", state: "running", progress: 40 });
	const newest = generation("newest-queued", { stage: "Queued on Modal", startPct: 1 });
	const older = generation("older-queued", { startPct: 1 });
	const running = generation("already-running", { state: "running", progress: 70 });
	const jobs = [foreign, video, newest, older, running];
	expect(activity.pointProjectActivity(jobs, "project", "image", t)).toEqual({
		lead: { job: running, label: "Generating", detail: "70%", queued: false },
		running: 1,
		queued: 2,
	});
	expect(activity.pointJobActivity(newest, t)).toEqual({ queued: true, label: "Queued on Modal", detail: undefined });
	expect(activity.pointJobActivity(older, t)).toEqual({ queued: true, label: "Queued", detail: undefined });
	expect(activity.pointJobActivity(generation("own", { model: "own/fixture", startPct: 18 }), t).detail).toBe("18%");
	expect(activity.pointProjectActivity([foreign], "project", "image", t).lead).toBeUndefined();
});

test("each failed Modal take displays its own reported charge, including zero, without borrowing a quote", async () => {
	const actual = generation("charged", { cost: 0.18 });
	const free = generation("free", { cost: 0.18 });
	const missing = generation("unreported", { cost: 0.18 });
	const t = (text: string) => text;
	const server = new Map([[actual.id, 0.031], [free.id, 0]]);
	respondTo((url) => {
		const job = [actual, free, missing].find((take) => url === `/api/cloud/job/${take.id}`);
		if (job) return Response.json({ ...job, state: "failed", chargedUsd: server.get(job.id) });
		throw new Error(`Unexpected request: ${url}`);
	});
	point.setState({ jobs: [actual, free, missing] });
	expect(pointJobPrice(actual, t)).toMatch(/^≈ \$/);
	await point.getState().poll();
	const jobs = point.getState().jobs;
	expect(jobs.map((job) => job.chargedUsd)).toEqual([0.031, 0, undefined]);
	expect(jobs.map((job) => job.cost)).toEqual([0.18, 0.18, 0.18]);
	expect(jobs.map((job) => pointJobPrice(job, t))).toEqual(["$0.031", "$0", "—"]);
	expect(pointJobPrice({ ...jobs[2], backend: "wavespeed" }, t)).toBe("$0.18");
});

test("a canceled take marked for reconciliation refreshes its own charge and stops after confirmation", async () => {
	const pending = generation("stopped-pending", { state: "failed", error: "Cancelled", cost: 0.18, chargePending: true });
	const other = generation("other-failed", { state: "failed", chargedUsd: 0.012 });
	const deferred = Promise.withResolvers<Response>();
	let reads = 0;
	respondTo((url) => {
		expect(url).toBe(`/api/cloud/job/${pending.id}`);
		if (++reads === 1) return deferred.promise;
		return Response.json({ state: "failed", chargedUsd: 0.031 });
	});
	point.setState({ jobs: [pending, other] });
	const refresh = point.getState().refreshCharge;
	const first = refresh(pending.id);
	const shared = refresh(pending.id);
	expect(reads).toBe(1);
	deferred.resolve(Response.json({ state: "failed", chargePending: true }));
	await Promise.all([first, shared]);
	expect(point.getState().jobs).toEqual([pending, other]);
	await refresh(pending.id);
	await refresh(pending.id);
	await refresh(other.id);
	expect(reads).toBe(2);
	expect(point.getState().jobs).toEqual([{ ...pending, chargedUsd: 0.031, chargePending: false }, other]);
});

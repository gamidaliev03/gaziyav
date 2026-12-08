import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointJob, PointStatus } from "../client";

let point: typeof import("../client").usePoint;
const realFetch = globalThis.fetch;
const localRoute = "/api/cloud/status?check=0";
const modalRoute = "/api/cloud/status?service=modal";
const modal = { configured: true, connected: false, backend: "modal", account: "fixture-modal-a" } satisfies PointStatus;

beforeAll(async () => {
	await installOpenCutWasm();
	point = (await import("../client")).usePoint;
}, 60_000);

afterEach(() => {
	globalThis.fetch = realFetch;
	point.setState({ status: null, checkingConnection: false, jobs: [] });
});

function respondTo(run: (url: string, init?: RequestInit) => Promise<Response> | Response) {
	globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		return run(url, init);
	}, { preconnect: realFetch.preconnect });
}

test("overlapping checks share one live probe and a transient app read failure cannot override its answer", async () => {
	const probe = Promise.withResolvers<Response>();
	const calls: string[] = [];
	let localAvailable = true;
	respondTo((url) => {
		calls.push(url);
		if (url === localRoute) {
			if (!localAvailable) throw new Error("app read temporarily delayed");
			return Response.json(modal);
		}
		if (url === modalRoute) return probe.promise;
		throw new Error(`Unexpected request: ${url}`);
	});
	const old = { ...modal, problem: "offline", error: "Could not check the connection. Try again." } satisfies PointStatus;
	point.setState({ status: old });
	const refresh = point.getState().refresh;
	const manual = refresh(true);
	try {
		expect(await refresh("unless-modal")).toBe(old);
		expect(calls).toEqual([localRoute, modalRoute]);
		expect(point.getState().checkingConnection).toBe(true);
		localAvailable = false;
		expect(await refresh()).toBe(old);
		expect(point.getState().checkingConnection).toBe(true);
		probe.resolve(Response.json({ ...modal, connected: true }));
		expect((await manual).connected).toBe(true);
		expect(point.getState().status?.problem).toBeUndefined();
		expect(point.getState().checkingConnection).toBe(false);
		expect(calls).toEqual([localRoute, modalRoute, localRoute]);
	} finally {
		probe.resolve(Response.json(modal));
		await manual;
	}
});

test("the same provider's changed account replaces the probe and an old reply cannot overwrite its auth error", async () => {
	const first = Promise.withResolvers<Response>();
	const began = Promise.withResolvers<void>();
	const next = { ...modal, account: "fixture-modal-b" };
	let changed = false;
	let firstSignal: AbortSignal | undefined;
	let probes = 0;
	respondTo((url, init) => {
		if (url === localRoute) return Response.json(changed ? next : modal);
		if (url !== modalRoute) throw new Error(`Unexpected request: ${url}`);
		if (++probes === 1) {
			firstSignal = init?.signal ?? undefined;
			began.resolve();
			return first.promise;
		}
		return Response.json({ ...next, problem: "auth", error: "Modal rejected this connection. Check it in Settings." });
	});
	const refresh = point.getState().refresh;
	const old = refresh(true);
	try {
		await began.promise;
		await refresh();
		changed = true;
		const current = await refresh(true);
		expect(current).toMatchObject({ backend: "modal", account: next.account, connected: false, problem: "auth" });
		expect(firstSignal?.aborted).toBe(true);
		first.resolve(Response.json({ ...modal, connected: true }));
		expect(await old).toBe(current);
		expect(point.getState().status).toBe(current);
		expect(probes).toBe(2);
	} finally {
		first.resolve(Response.json(modal));
		await old;
	}
});

test("cached job progress stays visible when the provider confirms an outage", async () => {
	const job: PointJob = {
		id: "qwen-fixture", kind: "image", backend: "modal", model: "fixture-qwen", prompt: "Fixture",
		cost: 0, state: "queued", progress: 1, error: null, files: [], at: 0,
	};
	const current = { ...job, state: "running", progress: 70, stage: "Generating" };
	respondTo((url) => {
		if (url === localRoute) return Response.json(modal);
		if (url === modalRoute) return Response.json({ ...modal, problem: "offline", error: "Modal is temporarily unavailable. Your tokens are saved." });
		if (url === `/api/cloud/job/${job.id}`) return Response.json(current);
		throw new Error(`Unexpected request: ${url}`);
	});
	point.setState({ jobs: [job] });
	await Promise.all([point.getState().refresh(true), point.getState().poll()]);
	expect(point.getState().status).toMatchObject({ problem: "offline", connected: false });
	expect(point.getState().checkingConnection).toBe(false);
	expect(point.getState().jobs[0]).toMatchObject({ id: job.id, state: "running", progress: 70, error: null });
});

test("an unconfigured service is shown without a remote probe", async () => {
	const calls: string[] = [];
	respondTo((url) => {
		calls.push(url);
		return Response.json({ connected: false, configured: false, backend: "wavespeed", problem: "missing" });
	});
	expect(await point.getState().refresh(true)).toMatchObject({ connected: false, backend: "wavespeed", problem: "missing" });
	expect(calls).toEqual([localRoute]);
	expect(point.getState().checkingConnection).toBe(false);
});

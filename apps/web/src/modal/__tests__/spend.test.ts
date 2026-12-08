import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generationJobStatus } from "@/cloud/server";
import { addModalSpend, cancelModalJob, modalSpent, readModalJobSpend, runModal } from "../provider";
import { scheduleModalSpendRecovery } from "../reconcile-spend";
import { modalJobSpend } from "../spend";

const settings = ["STUDIO_TEST", "LIPSYNC_HOME", "MODAL_TEST_URL", "MODAL_TEST_KEY", "MODAL_MAX_JOB_SECONDS"];
let previous: Record<string, string | undefined>;
let folder: string;
let fetchMock: ReturnType<typeof spyOn>;

beforeEach(() => {
	previous = Object.fromEntries(settings.map((name) => [name, process.env[name]]));
	folder = fs.mkdtempSync(path.join(os.tmpdir(), "modal-spend-fixture-"));
	process.env.STUDIO_TEST = "1";
	process.env.LIPSYNC_HOME = folder;
	process.env.MODAL_TEST_URL = `https://${path.basename(folder).toLowerCase()}.test`;
	process.env.MODAL_TEST_KEY = "fixture";
	delete process.env.MODAL_MAX_JOB_SECONDS;
	fetchMock = spyOn(globalThis, "fetch");
});

afterEach(() => {
	fetchMock.mockRestore();
	for (const [name, value] of Object.entries(previous)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	fs.rmSync(folder, { recursive: true, force: true });
});

const stopped = (id: string, cost: number, status = "canceled") => ({ id, kind: "image_edit", status, finished_at: Date.now() / 1000, cost_usd: cost, cost_estimate: 99 });

test("normal cancellation and retry count the confirmed Modal charge once", async () => {
	const admitted = Promise.withResolvers<void>();
	const abort = new AbortController();
	const requests: string[] = [];
	fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
		const route = `${init?.method ?? "GET"} ${new URL(input).pathname}`;
		requests.push(route);
		if (route === "POST /api/jobs") return Response.json({ id: "stopped", status: "queued" });
		if (route === "POST /api/jobs/stopped/cancel") return Response.json(stopped("stopped", 0.0335));
		throw new Error(`Unexpected ${route}`);
	});
	const running = runModal("modal/h3-image-quick", { prompt: "synthetic cancel" }, "image", { signal: abort.signal, onSubmitted: () => admitted.resolve() });
	await admitted.promise;
	abort.abort();
	await expect(running).rejects.toThrow(/Cancelled/);
	await cancelModalJob("stopped");
	expect(requests).toEqual(["POST /api/jobs", "POST /api/jobs/stopped/cancel", "POST /api/jobs/stopped/cancel"]);
	expect(modalJobSpend("stopped")).toBe(0.0335);
	expect(modalSpent()).toEqual({ total: 0.0335, byTask: { image: 0.0335 } });
});

test("execution timeout and provider failure record only their finished amounts", async () => {
	let id = "timed";
	fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
		const route = `${init?.method ?? "GET"} ${new URL(input).pathname}`;
		if (route === "POST /api/jobs") return Response.json({ id, status: "queued" });
		if (route === "POST /api/jobs/timed/cancel") return Response.json(stopped("timed", 0.0687));
		if (route === "GET /api/jobs/timed") return Response.json({ id, kind: "image", status: "running", started_at: Date.now() / 1000 - 2, cost_usd: 31 });
		if (route === "GET /api/jobs/failed") return Response.json({ ...stopped("failed", 0.0061, "error"), error: "synthetic remote error" });
		throw new Error(`Unexpected ${route}`);
	});
	await expect(runModal("modal/h3-image-quick", { prompt: "synthetic deadline" }, "image", { timeoutSeconds: 0.05 })).rejects.toThrow(/time limit/i);
	id = "failed";
	await expect(runModal("modal/h3-image-quick", { prompt: "synthetic failure" }, "image")).rejects.toThrow(/synthetic remote error/);
	expect(modalJobSpend("timed")).toBe(0.0687);
	expect(modalJobSpend("failed")).toBe(0.0061);
	expect(modalSpent().total).toBeCloseTo(0.0748, 8);
});

test("unconfirmed charges, mismatched IDs and initial zero are not posted", async () => {
	const replies = [
		{ id: "stopped", kind: "image", status: "cancel_requested", cost_usd: 0, cost_estimate: 9 },
		stopped("different", 0.03),
		stopped("stopped", 0, "error"),
		stopped("stopped", 0),
	];
	fetchMock.mockImplementation(async () => Response.json(replies.shift()));
	for (let i = 0; i < 3; i++) {
		await cancelModalJob("stopped");
		expect(modalJobSpend("stopped")).toBeUndefined();
	}
	await cancelModalJob("stopped");
	expect(modalJobSpend("stopped")).toBe(0);
	addModalSpend("image", 77, "stopped");
	expect(modalSpent().total).toBe(0);
});

function localFailure(id: string, remote: string) {
	const local = path.join(folder, "ai-results");
	fs.mkdirSync(local, { recursive: true });
	fs.writeFileSync(path.join(local, `${id}.json`), JSON.stringify({
		api: "modal", job: remote, state: "failed", spent: false, at: Date.now(), kind: "image", task: "image", model: "Fixture", cost: 0.22,
	}));
}

test("background and an old job card recover the same receipts without delaying the status", async () => {
	const ids = [1, 2, 3, 4].map((n) => `gen-v2-${String(n).padStart(32, "0")}`);
	const prices = new Map<string, number>([["old-cancel", 0.0335], ["old-zero", 0], ["old-timeout", 0.0687]]);
	for (const [index, job] of [...prices.keys(), "unsettled"].entries()) localFailure(ids[index], job);
	addModalSpend("image", 0.1895, "previous-finishes");
	const release = Promise.withResolvers<void>();
	const requests: string[] = [];
	fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
		const match = new URL(input).pathname.match(/^\/api\/jobs\/([^/]+)\/spend$/);
		if (!match || init?.method) throw new Error("The recovery attempted an operation other than a receipt GET");
		const id = match[1];
		requests.push(id);
		await release.promise;
		const cost = prices.get(id);
		return Response.json({ receipt: cost === undefined ? null : stopped(id, cost) });
	});
	const scan = scheduleModalSpendRecovery();
	expect(scheduleModalSpendRecovery()).toBe(scan);
	expect(generationJobStatus(ids[0])).toMatchObject({ state: "failed", chargePending: true });
	const simultaneous = readModalJobSpend("old-cancel");
	release.resolve();
	await scan;
	expect(await simultaneous).toBe(0.0335);
	expect(requests).toEqual(["old-cancel", "old-zero", "old-timeout", "unsettled"]);
	expect(generationJobStatus(ids[0])).toMatchObject({ state: "failed", cost: 0.22, chargedUsd: 0.0335 });
	expect(generationJobStatus(ids[1]).chargedUsd).toBe(0);
	expect(generationJobStatus(ids[1]).chargePending).toBeUndefined();
	expect(generationJobStatus(ids[3]).chargedUsd).toBeUndefined();
	expect(modalSpent().total).toBeCloseTo(0.2917, 8);
	expect(scheduleModalSpendRecovery()).toBeUndefined();
});

test("an old deployment's missing receipt endpoint cools down across different job IDs", async () => {
	let called = 0;
	fetchMock.mockImplementation(async () => { called++; return Response.json({}, { status: 404 }); });
	localFailure(`gen-v2-${"1".repeat(32)}`, "one");
	localFailure(`gen-v2-${"2".repeat(32)}`, "two");
	await scheduleModalSpendRecovery();
	expect(await readModalJobSpend("one")).toBeUndefined();
	expect(await readModalJobSpend("two")).toBeUndefined();
	expect(called).toBe(1);
	expect(modalSpent().total).toBe(0);
});

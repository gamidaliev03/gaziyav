import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "modal-money-"));
process.env.STUDIO_TEST = "1";
process.env.LIPSYNC_HOME = directory;
process.env.MODAL_TEST_URL = "https://modal.test";
process.env.MODAL_TEST_KEY = "test";

const provider = await import("../provider");

let requests: Array<{ path: string; method: string; body?: Record<string, unknown> }>;
let polls: Array<Record<string, unknown>>;
let cancelAnswer: Record<string, unknown>;
let fetchMock: ReturnType<typeof spyOn>;
const running = (n: number) => Array.from({ length: n }, () => ({ status: "running", progress: 0.4 }));
const done = { status: "done", outputs: [{ rel: "out/result.png" }], cost_usd: 0.02 };

beforeEach(() => {
	requests = [];
	polls = [...running(20), done];
	cancelAnswer = { id: "job-local", status: "canceled" };
	fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
		requests.push({ path: url.pathname, method, ...(body ? { body } : {}) });
		if (url.pathname === "/api/jobs" && method === "POST") return Response.json({ id: "job-local", status: "queued" });
		if (url.pathname === "/api/jobs/job-local/cancel") return Response.json(cancelAnswer);
		if (url.pathname === "/api/jobs/job-local") {
			const next = polls.length > 1 ? polls.shift() : polls[0];
			return Response.json(next);
		}
		if (url.pathname === "/api/files/out/result.png") return new Response("picture-bytes");
		return Response.json({ detail: "missing" }, { status: 404 });
	}) as unknown as typeof fetch);
});

afterEach(() => fetchMock.mockRestore());
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

const posts = () => requests.filter((request) => request.path === "/api/jobs" && request.method === "POST");
const cancels = () => requests.filter((request) => request.path.endsWith("/cancel"));

describe("one paid job for one request", () => {
	test("the stop of one caller does not stop the job the other one follows", async () => {
		const abort = new AbortController();
		const first = provider.runModal("modal/h3-image-quick", { prompt: "two surfaces" }, "image", { signal: abort.signal, resumeKey: "left" });
		await new Promise((resolve) => setTimeout(resolve, 20));
		const second = provider.runModal("modal/h3-image-quick", { prompt: "two surfaces" }, "image", { resumeKey: "right" });
		await new Promise((resolve) => setTimeout(resolve, 20));
		abort.abort();
		await expect(first).rejects.toThrow(/Cancelled/);
		const answer = await second;
		expect(answer.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-local\/0$/);
		expect(posts()).toHaveLength(1);
		// the job belongs to the second caller now: it was not stopped under it
		expect(cancels()).toHaveLength(0);
	});

	test("a caller that comes while the job runs joins it instead of buying a second one", async () => {
		const first = provider.runModal("modal/h3-image-quick", { prompt: "late surface" }, "image", { resumeKey: "first" });
		await new Promise((resolve) => setTimeout(resolve, 40));
		const second = provider.runModal("modal/h3-image-quick", { prompt: "late surface" }, "image", { resumeKey: "second" });
		const [a, b] = await Promise.all([first, second]);
		expect(posts()).toHaveLength(1);
		expect(b.images?.[0]?.url).toBe(a.images?.[0]?.url);
	});

	test("every request carries an idempotency key, so a lost answer buys the same job", async () => {
		await provider.runModal("modal/h3-image-quick", { prompt: "with a key" }, "image", { resumeKey: "named" });
		expect(posts()[0]?.body?.meta).toMatchObject({ idempotencyKey: "named" });
		await provider.runModal("modal/h3-image-quick", { prompt: "without a key" }, "image", { resumeKey: "other" });
		expect(posts()[1]?.body?.meta).toMatchObject({ idempotencyKey: "other" });
	});

	test("a cancel that was not confirmed keeps the job id: the retry follows it", async () => {
		cancelAnswer = { id: "job-local", status: "cancel_requested" };
		const abort = new AbortController();
		const runningJob = provider.runModal("modal/h3-image-quick", { prompt: "not confirmed" }, "image", { signal: abort.signal, resumeKey: "kept" });
		await new Promise((resolve) => setTimeout(resolve, 40));
		abort.abort();
		await expect(runningJob).rejects.toThrow(/did not confirm cancellation/);
		polls = [...running(2), done];
		const answer = await provider.runModal("modal/h3-image-quick", { prompt: "not confirmed" }, "image", { resumeKey: "kept" });
		expect(answer.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-local\/0$/);
		expect(posts()).toHaveLength(1);
	});

	test("the ledger counts one job once, however often its answer comes back", () => {
		provider.addModalSpend("image", 0.02, "job-1");
		provider.addModalSpend("image", 0.02, "job-1");
		provider.addModalSpend("image", 0.03, "job-2");
		const spent = provider.modalSpent();
		expect(spent.total).toBeCloseTo(0.05, 6);
		expect(spent.byTask.image).toBeCloseTo(0.05, 6);
	});
});

test("a held result stays with the workspace that paid, including after key rotation", async () => {
	const original = process.env.MODAL_TEST_URL!;
	const key = process.env.MODAL_TEST_KEY;
	const options = { resumeKey: "switch-workspace" };
	const run = () => provider.runModal("modal/h3-image-quick", { prompt: "workspace check" }, "image", options);
	polls = [done];
	try {
		const first = await run();
		const result = first.images![0].url;
		const before = requests.length;
		process.env.MODAL_TEST_URL = "https://other.modal.test";
		await expect(run()).rejects.toThrow(/Reconnect the Modal workspace/);
		await expect(provider.fetchModalResult(result, path.join(directory, "wrong.png"))).rejects.toThrow(/Reconnect the Modal workspace/);
		expect(requests.length).toBe(before);
		expect(fs.existsSync(path.join(directory, "wrong.png"))).toBe(false);
		process.env.MODAL_TEST_URL = original;
		process.env.MODAL_TEST_KEY = "rotated";
		expect((await run()).images![0].url).toBe(result);
		await provider.fetchModalResult(result, path.join(directory, "right.png"));
		expect(fs.readFileSync(path.join(directory, "right.png"), "utf8")).toBe("picture-bytes");
		expect(posts()).toHaveLength(1);
	} finally {
		process.env.MODAL_TEST_URL = original;
		process.env.MODAL_TEST_KEY = key;
	}
});

test("an unscoped job from an older editor survives a 404 on the wrong workspace", async () => {
	const { paidMap } = await import("@/ai/paid-jobs");
	const ledger = paidMap<{ id: string; at: number; scope?: string }>("modal");
	const resumeKey = "old-editor-job";
	const original = process.env.MODAL_TEST_URL!;
	ledger.set(resumeKey, { id: "legacy-paid", at: Date.now() });
	const calls: string[] = [];
	fetchMock.mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
		if (url.origin === original && url.pathname === "/api/jobs/legacy-paid") return Response.json({ id: "legacy-paid", ...done });
		return Response.json({}, { status: 404 });
	}) as typeof fetch);
	const run = () => provider.runModal("modal/h3-image-quick", {}, "image", { resumeKey });
	try {
		process.env.MODAL_TEST_URL = "https://other.modal.test";
		await expect(run()).rejects.toThrow(/Reconnect the Modal workspace/);
		expect(ledger.get(resumeKey)?.id).toBe("legacy-paid");
		process.env.MODAL_TEST_URL = original;
		expect((await run()).job).toBe("legacy-paid");
		expect(ledger.has(resumeKey)).toBe(false);
		const { PaidMap } = await import("@/ai/paid-jobs");
		const restored = new PaidMap<{ id: string; at: number; scope?: string }>("modal");
		expect([...restored.values()].find((row) => row.id === "legacy-paid")?.scope).toMatch(/^[a-f0-9]{20}$/);
		expect(calls).toEqual(["GET /api/jobs/legacy-paid", "GET /api/jobs/legacy-paid"]);
	} finally {
		process.env.MODAL_TEST_URL = original;
	}
});

// A finished generation that could not be brought into Media (no room on disk, an unreadable result, the agent's call
// stopped before it imported) must not stay «running» for ever — and Retry must never start a second paid generation
// for it: the first one is paid for already.

import { beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PointJob } from "@/cloud/client";
import type { DurableRecord } from "../durable";

let client: typeof import("@/cloud/client");
let source: typeof import("../point-source");
let store: typeof import("../store");

const generation = (over: Partial<PointJob> = {}): PointJob => ({
	id: "j1",
	kind: "image",
	model: "modal/h3-image-quick",
	prompt: "a cat",
	cost: 0.03,
	state: "succeeded",
	progress: 100,
	error: null,
	files: [],
	at: Date.now(),
	quiet: true,
	...over,
});

const record = ({ jobId, ...over }: { jobId: string } & Partial<DurableRecord>): DurableRecord => ({
	id: `ai:${jobId}`,
	kind: "other",
	title: "a cat",
	target: {},
	state: "failed",
	progress: null,
	resume: { type: "ai", jobId, input: { kind: "image", prompt: "a cat", model: "modal/h3-image-quick" } },
	startedAt: Date.now(),
	...over,
});

const mine = (id: string) => store.useJobsStore.getState().jobs.find((j) => j.id === id);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeAll(async () => {
	await installOpenCutWasm();
	store = await import("../store");
	client = await import("@/cloud/client");
	source = await import("../point-source");
});

beforeEach(() => {
	store.useJobsStore.setState({ jobs: [] });
	client.usePoint.setState({ jobs: [] });
});

describe("a finished generation that could not be brought into Media", () => {
	test("fails its job with the reason and a Retry that imports again — no new generation", async () => {
		store.jobCenter.start({ id: "ai:j1", kind: "other", title: "a cat", resume: { type: "ai", jobId: "j1" }, place: { media: { assetId: "asset-1", name: "a cat", type: "image", origin: "result" } } });
		const start = spyOn(client.usePoint.getState(), "start");
		await expect(client.resultToMedia(generation())).rejects.toThrow("This result has no file.");
		expect(mine("ai:j1")?.status).toBe("error");
		expect(mine("ai:j1")?.message).toBe("This result has no file.");
		expect(typeof mine("ai:j1")?.retry).toBe("function");
		// Retry: the result is asked for again, a second generation is not
		mine("ai:j1")?.retry?.();
		await settle();
		expect(start).not.toHaveBeenCalled();
		expect(mine("ai:j1")?.status).toBe("error");
		expect(typeof mine("ai:j1")?.retry).toBe("function");
		start.mockRestore();
	});

	test.each([true, false])("temporary result is released after project storage settles (saved=%s)", async (saved) => {
		const { EditorCore } = await import("@/core");
		const downloads = await import("@/media/download-file");
		const processing = await import("@/media/processing");
		const { storageService } = await import("@/services/storage/service");
		const ed = EditorCore.getInstance();
		const job = generation({ id: `temporary-${saved}`, projectId: "origin", files: [{ path: "result.mp4", name: "result.mp4", kind: "video" }] });
		const temp = new File(["result bytes"], "result.mp4", { type: "video/mp4" });
		const stored = new File([temp], temp.name, { type: temp.type });
		const processed = { name: temp.name, file: temp, type: "video" as const };
		const events: string[] = [];
		const previous = spyOn(storageService, "loadMediaAsset").mockResolvedValue(null);
		const get = spyOn(downloads, "downloadMediaFile").mockResolvedValue({ file: temp, release: async () => { events.push("release"); } });
		const process = spyOn(processing, "processMediaAssets").mockResolvedValue([processed]);
		const add = spyOn(ed.media, "addMediaAsset").mockImplementation(async ({ useStoredFile, projectId, asset }) => {
			expect(useStoredFile).toBe(true);
			expect(projectId).toBe("origin");
			expect(asset.file).toBe(temp);
			await Promise.resolve();
			events.push("save");
			return saved ? { ...processed, file: stored, id: client.resultMediaId(job.id) } : null;
		});
		try {
			const result = client.resultToMedia(job);
			if (saved) expect((await result).file).toBe(stored);
			else await expect(result).rejects.toThrow("Not enough disk space");
			expect(get).toHaveBeenCalledWith({ url: `/api/cloud/file/${job.id}/0`, name: temp.name, headers: { "X-Studio": "1" } });
			expect(process).toHaveBeenCalledWith({ files: [temp] });
			expect(events).toEqual(["save", "release"]);
		} finally {
			add.mockRestore();
			process.mockRestore();
			get.mockRestore();
			previous.mockRestore();
		}
	});

	test("a quiet one whose import never comes stops being «running»", async () => {
		store.jobCenter.start({ id: "ai:j5", kind: "other", title: "a cat", resume: { type: "ai", jobId: "j5" }, place: { media: { assetId: "asset-5", name: "a cat", type: "image", origin: "result" } } });
		source.watchQuietImport({ id: "ai:j5", job: generation({ id: "j5" }), graceMs: 0 });
		await settle();
		expect(mine("ai:j5")?.status).toBe("error");
		expect(mine("ai:j5")?.message).toMatch(/nothing is charged again/);
		expect(typeof mine("ai:j5")?.retry).toBe("function");
	});

	test("one whose import was asked for is left alone", async () => {
		await client.resultToMedia(generation({ id: "j7" })).catch(() => {});
		store.jobCenter.start({ id: "ai:j7", kind: "other", title: "a cat", resume: { type: "ai", jobId: "j7" } });
		source.watchQuietImport({ id: "ai:j7", job: generation({ id: "j7" }), graceMs: 0 });
		await settle();
		expect(mine("ai:j7")?.status).toBe("running");
	});
});

describe("Retry of a generation restored after a restart", () => {
	test("opening an already imported result after reload reuses the Media asset without a download", async () => {
		const { EditorCore } = await import("@/core");
		const editor = EditorCore.getInstance();
		const original = generation({ id: "persisted-result", projectId: "old-project" });
		const asset = { id: client.resultMediaId(original.id), type: "image" as const, name: "old take.png", file: new File(["image"], "old take.png") };
		const project = { metadata: { id: "old-project" } } as NonNullable<ReturnType<typeof editor.project.getActiveOrNull>>;
		const active = spyOn(editor.project, "getActiveOrNull").mockReturnValue(project);
		const assets = spyOn(editor.media, "getAssets").mockReturnValue([asset]);
		const fetch = spyOn(globalThis, "fetch");
		try {
			expect(await client.resultToMedia(original)).toBe(asset);
			expect(fetch).not.toHaveBeenCalled();
		} finally {
			fetch.mockRestore();
			assets.mockRestore();
			active.mockRestore();
		}
	});

	test("brings a finished one's result in again — nothing is charged", async () => {
		client.usePoint.setState({ jobs: [generation({ id: "j2", files: [{ path: "ai-results/j2-0.png", name: "j2-0.png", kind: "image" }] })] });
		const start = spyOn(client.usePoint.getState(), "start");
		// the stand-in answers for the whole of fetch (its overloads and Bun's own members)
		// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
		const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async () => new Response("gone", { status: 404 })) as unknown as typeof fetch);
		await expect(source.retryAi(record({ jobId: "j2" }))).rejects.toThrow(/no longer on this Mac/);
		expect(fetchMock).toHaveBeenCalled();
		expect(start).not.toHaveBeenCalled();
		fetchMock.mockRestore();
		start.mockRestore();
	});

	test("forwards explicit retry for the saved generation", async () => {
		client.usePoint.setState({ jobs: [generation({ id: "j3", state: "failed", error: "boom" })] });
		const start = spyOn(client.usePoint.getState(), "start").mockResolvedValue(generation({ id: "j4" }));
		await source.retryAi(record({ jobId: "j3" }));
		expect(start).toHaveBeenCalledTimes(1);
		expect(start.mock.calls[0]?.[0]).toMatchObject({ prompt: "a cat" });
		expect(start.mock.calls[0]?.[1]).toMatchObject({ retry: true });
		start.mockRestore();
	});

	test("a retry that returns the same job ID makes its existing card pollable again", async () => {
		const input = { kind: "image" as const, model: "modal/h3-image-quick", prompt: "a cat" };
		const previous = generation({ id: "same-id", projectId: "saved-project", sceneId: "older-scene", take: "saved-take", input, state: "failed", error: "unconfirmed" });
		client.usePoint.setState({ jobs: [previous] });
		let request: Record<string, unknown> | undefined;
		const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (_url: RequestInfo | URL, init?: RequestInit) => {
			if (String(_url).endsWith("/job/" + previous.id)) return Response.json({ ...previous, state: "queued", error: null });
			request = JSON.parse(String(init?.body));
			return Response.json({ jobId: previous.id, backend: "modal", cost: previous.cost });
		}) as unknown as typeof fetch);
		try {
			const resumed = await client.usePoint.getState().retry(previous.id);
			expect(request).toMatchObject({ retry: true, again: false, scope: "saved-project", take: "saved-take" });
			expect(resumed).toMatchObject({ id: previous.id, state: "queued", error: null });
			expect(client.usePoint.getState().jobs).toEqual([resumed]);
		} finally {
			fetchMock.mockRestore();
		}
	});

	test("Job Center Retry keeps the same active row and restores the Retry action when loading fails", async () => {
		const previous = generation({ id: "center-retry", state: "failed", error: "Lost connection" });
		store.jobCenter.start({ id: `ai:${previous.id}`, kind: "other", title: previous.prompt, status: "error" });
		const retry = spyOn(client.usePoint.getState(), "retry");
		try {
			retry.mockRejectedValueOnce(new Error("Still offline"));
			await source.retryPointJobInCenter(previous);
			expect(mine(`ai:${previous.id}`)).toMatchObject({ status: "error", retry: expect.any(Function), message: "Still offline" });
			retry.mockResolvedValueOnce({ ...previous, state: "running", error: null });
			await source.retryPointJobInCenter(previous);
			expect(mine(`ai:${previous.id}`)).toMatchObject({ status: "running" });
		} finally {
			retry.mockRestore();
		}
	});

	test("with no browser history, a durable receipt reads the saved result before considering any submission", async () => {
		const id = "disk-only-result";
		const completed = generation({ id, files: [{ path: "saved.png", name: "saved.png", kind: "image" }] });
		const requests: string[] = [];
		const net = spyOn(globalThis, "fetch").mockImplementation((async (url: RequestInfo | URL) => {
			requests.push(String(url));
			return String(url).endsWith(`/job/${id}`) ? Response.json(completed) : new Response("gone", { status: 404 });
		}) as unknown as typeof fetch);
		try {
			await expect(source.retryAi(record({ jobId: id }))).rejects.toThrow(/no longer on this Mac/);
			expect(requests).toEqual([`/api/cloud/job/${id}`, `/api/cloud/file/${id}/0`]);
		} finally {
			net.mockRestore();
		}
	});
	test("ordinary Generate reconciles the existing failed card with the server after a restart", async () => {
		const input = { kind: "video" as const, model: "modal/h3-video-quick", prompt: "a cat" };
		const card = generation({ id: "interrupted-video", kind: "video", state: "failed", error: "interrupted", input, projectId: "project", sceneId: "scene" });
		const files = [{ path: "saved.mp4", name: "saved.mp4", kind: "video" as const }];
		client.usePoint.setState({ jobs: [card] });
		const calls: string[] = [];
		const net = spyOn(globalThis, "fetch").mockImplementation((async (url: RequestInfo | URL) => {
			const path = String(url);
			if (path.endsWith("/generate")) {
				calls.push("submit");
				return Response.json({ jobId: card.id, cost: card.cost });
			}
			if (path.endsWith("/job/" + card.id)) {
				calls.push("read");
				return Response.json({ ...card, state: "succeeded", files, error: null });
			}
			return Response.json({});
		}) as unknown as typeof fetch);
		try {
			const resolved = await client.usePoint.getState().start(input, { projectId: "project", sceneId: "scene" });
			expect(resolved).toMatchObject({ id: card.id, state: "succeeded", files, projectId: "project", sceneId: "scene" });
			expect(client.usePoint.getState().jobs).toEqual([resolved]);
			expect(calls).toEqual(["submit", "read"]);
		} finally {
			net.mockRestore();
		}
	});

	test("an interrupted status polled before Generate cannot overwrite the resumed job", async () => {
		const input = { kind: "video" as const, model: "modal/h3-video-quick", prompt: "a cat" };
		const card = generation({ id: "overlapping-status", kind: "video", state: "running", input, projectId: "project" });
		client.usePoint.setState({ jobs: [card] });
		let releaseStale!: (response: Response) => void;
		const stale = new Promise<Response>((resolve) => { releaseStale = resolve; });
		let reads = 0;
		const net = spyOn(globalThis, "fetch").mockImplementation((async (url: RequestInfo | URL) => {
			if (String(url).endsWith("/generate")) return Response.json({ jobId: card.id, cost: card.cost });
			if (++reads === 1) return stale;
			return Response.json({ ...card, progress: 57 });
		}) as unknown as typeof fetch);
		try {
			const oldRead = client.usePoint.getState().poll(card.id);
			const resumed = await client.usePoint.getState().start(input, { projectId: "project", sceneId: "scene" });
			releaseStale(Response.json({ ...card, state: "failed", error: "interrupted before resume" }));
			await oldRead;
			expect(reads).toBe(2);
			expect(resumed).toMatchObject({ state: "running", progress: 57 });
			expect(client.usePoint.getState().jobs[0]).toMatchObject({ state: "running", progress: 57, error: null });
		} finally {
			releaseStale(Response.json(card));
			net.mockRestore();
		}
	});

});

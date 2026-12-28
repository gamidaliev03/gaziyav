import { describe, expect, test } from "bun:test";
import { FAL_DEFAULTS } from "@/fal/models";
import { memoryPark } from "../../lipsync/park";
import type { Provider, QueuedRequest, QueueState } from "../../lipsync/provider";
import { createGenerateAdapter } from "../adapter";
import { createGenerator, resultName } from "../engine";

/** In-memory WaveSpeed provider stand-in for browser generation tests. */
function fakeProvider(o: { states?: QueueState[]; answer?: Record<string, unknown> } = {}) {
	const asked: Array<{ endpoint: string; input: Record<string, unknown>; resumeKey?: string }> = [];
	const uploads: string[] = [];
	const followed: string[] = [];
	const states = [...(o.states ?? [{ state: "queued" } as QueueState, { state: "working" } as QueueState, { state: "done" } as QueueState])];
	let cancelled = 0;
	const provider = {
		hasKey: () => true,
		upload: async (_blob: Blob, name: string) => {
			uploads.push(name);
			return `https://cdn.wavespeed.ai/uploads/up-${uploads.length}-${name}`;
		},
		submit: async (endpoint: string, input: Record<string, unknown>, _signal?: AbortSignal, options?: { resumeKey?: string }): Promise<QueuedRequest> => {
			asked.push({ endpoint, input, ...(options?.resumeKey ? { resumeKey: options.resumeKey } : {}) });
			return {
				endpoint,
				requestId: `r${asked.length}`,
				statusUrl: `https://api.wavespeed.ai/api/v3/predictions/r${asked.length}/result`,
				responseUrl: `https://api.wavespeed.ai/api/v3/predictions/r${asked.length}/result`,
				cancelUrl: `https://api.wavespeed.ai/api/v3/predictions/r${asked.length}/cancel`,
			};
		},
		status: async (req: QueuedRequest): Promise<QueueState> => { followed.push(req.requestId); return states.length > 1 ? (states.shift() as QueueState) : states[0]; },
		answer: async () => o.answer ?? { images: [{ url: "https://cdn.wavespeed.ai/out/r1.png" }] },
		cancel: async () => void cancelled++,
		download: async (url: unknown, _signal?: AbortSignal, output?: "image" | "video" | "audio") =>
			new Blob([`bytes of ${String(url)}`], { type: output === "video" ? "video/mp4" : "image/png" }),
	} as unknown as Provider;
	return { provider, asked, uploads, followed, cancelled: () => cancelled };
}

const until = async (check: () => Promise<boolean>) => {
	for (let i = 0; i < 200; i++) {
		if (await check()) return;
		await new Promise((r) => setTimeout(r, 5));
	}
	throw new Error("it never happened");
};

describe("AI image and AI video via browser WaveSpeed BYOK", () => {
	test("the catalog is WaveSpeed, sorted by price, one model marked default", () => {
		const { provider } = fakeProvider();
		const g = createGenerator({ provider, park: memoryPark(), hasKey: () => true });
		const images = g.models("image").models;
		expect(images.length).toBeGreaterThan(1);
		expect(images.every((m) => m.api === "wavespeed" && m.kind === "image")).toBe(true);
		expect(images.filter((m) => m.default).length).toBe(1);
		const videos = g.models("video", "text").models;
		expect(videos.length).toBeGreaterThan(0);
		expect(videos.every((m) => m.api === "wavespeed" && m.mode === "text")).toBe(true);
		expect(g.models("audio").models).toEqual([]);
	});

	test("legacy saved ids migrate cleanly to WaveSpeed defaults; unknown ids are rejected before upload", async () => {
		const fake = fakeProvider();
		const g = createGenerator({ provider: fake.provider, park: memoryPark(), hasKey: () => true });
		expect(g.resolveVideoModel("own/minimax-h3-t2v-quick", "text")).toEqual({ id: FAL_DEFAULTS.video });
		const { jobId } = await g.generate({ kind: "image", prompt: "a kite", model: "own/h3-image-quick" });
		expect(fake.asked[0].endpoint).toBe(FAL_DEFAULTS.image);
		expect(fake.asked[0].resumeKey).toBe(jobId);
		await expect(g.estimate({ kind: "image", prompt: "x", model: "fal-ai/flux/schnell" })).rejects.toThrow(/not available/);
		expect(fake.asked).toHaveLength(1);
	});

	test("without a WaveSpeed key nothing is sent", async () => {
		const fake = fakeProvider();
		const g = createGenerator({ provider: fake.provider, park: memoryPark(), hasKey: () => false });
		expect((await g.status()).connected).toBe(false);
		const model = g.models("image").models[0].id;
		await expect(g.generate({ kind: "image", prompt: "a red kite", model })).rejects.toThrow(/WaveSpeed/i);
		expect(fake.asked.length).toBe(0);
	});

	test("a picture: priced before it runs, sent once, followed to its file, kept in this browser", async () => {
		const fake = fakeProvider();
		const park = memoryPark();
		const g = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		const model = g.models("image").models.find((m) => m.default)?.id as string;
		const { cost } = await g.estimate({ kind: "image", prompt: "a red kite over the sea", model, aspect_ratio: "9:16" });
		expect(cost).toBeGreaterThan(0);
		const started = await g.generate({ kind: "image", prompt: "a red kite over the sea", model, aspect_ratio: "9:16" });
		expect(started.cost).toBe(cost);
		expect(fake.asked.length).toBe(1);
		expect(JSON.stringify(fake.asked[0].input)).toContain("a red kite over the sea");
		await until(async () => (await g.job(started.jobId))?.state === "succeeded");
		const view = await g.job(started.jobId);
		expect(view?.files.length).toBe(1);
		expect(view?.files[0].name).toMatch(/^a red kite over the sea — .+\.png$/);
		const file = await g.file(started.jobId, 0);
		expect(await file?.blob.text()).toContain("cdn.wavespeed.ai/out/r1.png");
		const again = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		expect((await again.job(started.jobId))?.state).toBe("succeeded");
		expect(fake.asked.length).toBe(1);
	});

	test("a reload while WaveSpeed still works resumes the same prediction without paying twice", async () => {
		const park = memoryPark();
		const slow = fakeProvider({ states: [{ state: "working" }] });
		const first = createGenerator({ provider: slow.provider, park, hasKey: () => true, pollMs: 1 });
		const model = first.models("image").models.find((m) => m.default)?.id as string;
		const { jobId } = await first.generate({ kind: "image", prompt: "a kite", model });
		await until(async () => (await first.job(jobId))?.state === "running");
		const done = fakeProvider();
		const second = createGenerator({ provider: done.provider, park, hasKey: () => true, pollMs: 1 });
		await until(async () => (await second.job(jobId))?.state === "succeeded");
		expect(slow.asked.length).toBe(1);
		expect(done.asked.length).toBe(0);
	});

	const currentReceipt: QueuedRequest = {
		endpoint: FAL_DEFAULTS.image, requestId: "previous-paid",
		statusUrl: "https://api.wavespeed.ai/api/v3/predictions/previous-paid/result",
		responseUrl: "https://api.wavespeed.ai/api/v3/predictions/previous-paid/result",
		cancelUrl: "https://api.wavespeed.ai/api/v3/predictions/previous-paid/cancel",
	};
	const retiredReceipt: QueuedRequest = {
		endpoint: "modal/old-model", requestId: "old-paid",
		statusUrl: "/api/modal/jobs/old-paid/status", responseUrl: "/api/modal/jobs/old-paid", cancelUrl: "/api/modal/jobs/old-paid/cancel",
	};

	function parked(id: string, req?: QueuedRequest, state: "queued" | "failed" = "queued") {
		return { view: { id, kind: "image", model: "Previous model", state, progress: 0, cost: 0.25, error: state === "failed" ? "Fixture disconnect" : null, files: [] }, task: "image", endpoint: FAL_DEFAULTS.image, input: { prompt: "fixture" }, prompt: "fixture", expect: 1, at: 1, ...(req && { req }) };
	}

	test.each([
		["retired-provider", retiredReceipt],
		["unconfirmed-submission", undefined],
		["mixed-provider-receipt", { ...currentReceipt, cancelUrl: retiredReceipt.cancelUrl }],
	] as const)("opening a %s browser generation never creates a replacement order", async (id, req) => {
		const fake = fakeProvider({ states: [{ state: "done" }] });
		const park = memoryPark();
		const g = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		await park.putFact(`gen:${id}`, parked(id, req));
		const view = await g.job(id); // a GET on a partially recorded previous generation
		expect(fake.asked).toEqual([]);
		expect(fake.followed).toEqual([]);
		expect(view).toMatchObject({ id, state: "failed", files: [] });
		expect((await park.getFact<ReturnType<typeof parked>>(`gen:${id}`))?.req).toEqual(req);
		expect(await g.cancel(id)).toBe(false);
		expect(fake.cancelled()).toBe(0);
	});

	test("browser Retry follows the exact accepted receipt, not a new WaveSpeed purchase", async () => {
		const fake = fakeProvider({ states: [{ state: "done" }] });
		const park = memoryPark();
		const id = "saved-wavespeed-order";
		await park.putFact(`gen:${id}`, parked(id, currentReceipt, "failed"));
		const g = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		const adapter = createGenerateAdapter(g);
		const path = "/api/cloud/generate";
		const input = { kind: "image", model: FAL_DEFAULTS.image, prompt: "fixture", backend: "wavespeed", retry: true, resumeOnly: true, retryJobId: id };
		const response = await adapter.answer(path, { method: "POST", body: JSON.stringify(input) }, new URL(`https://fixture.test${path}`));
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ jobId: id, cost: 0.25 });
		await until(async () => (await g.job(id))?.state === "succeeded");
		expect((await g.file(id, 0))?.type).toBe("image/png");
		expect(fake.asked).toHaveLength(0);
		expect(fake.followed).toEqual([currentReceipt.requestId]);
	});

	test("a browser cannot silently reroute Retry from the previous provider or without a matching receipt", async () => {
		const fake = fakeProvider();
		const park = memoryPark();
		const id = "retired-retry";
		await park.putFact(`gen:${id}`, parked(id, retiredReceipt, "failed"));
		await park.putFact("gen:unknown-retry", parked("unknown-retry", undefined, "failed"));
		const g = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		const adapter = createGenerateAdapter(g);
		const path = "/api/cloud/generate";
		const base = { kind: "image", model: FAL_DEFAULTS.image, prompt: "fixture", retry: true };
		for (const input of [
			{ ...base, backend: "modal", retryJobId: id },
			{ ...base, backend: "local", retryJobId: id },
			{ ...base, backend: "wavespeed", retryJobId: id },
			{ ...base, backend: "wavespeed", retryJobId: "unknown-retry" },
			{ ...base, backend: "wavespeed" },
		]) {
			const result = await adapter.answer(path, { method: "POST", body: JSON.stringify(input) }, new URL(`https://fixture.test${path}`));
			expect(result.status).toBe(400);
		}
		expect(fake.asked).toHaveLength(0);
		expect(fake.followed).toHaveLength(0);
		expect((await park.getFact<ReturnType<typeof parked>>(`gen:${id}`))?.req).toEqual(retiredReceipt);
	});

	test("Stop retains the accepted browser receipt; Retry after reopening only follows that prediction", async () => {
		const slow = fakeProvider({ states: [{ state: "working" }] });
		const park = memoryPark();
		const id = "stopping-saved-wave";
		await park.putFact(`gen:${id}`, parked(id, currentReceipt));
		const g = createGenerator({ provider: slow.provider, park, hasKey: () => true, pollMs: 1 });
		await until(async () => (await g.job(id))?.state === "running");
		expect(await g.cancel(id)).toBe(true);
		await until(async () => (await g.job(id))?.state === "failed");
		expect((await g.job(id))?.canResume).toBe(true);
		expect((await park.getFact<ReturnType<typeof parked>>(`gen:${id}`))?.req).toEqual(currentReceipt);
		expect(slow.cancelled()).toBe(1);
		expect(slow.asked).toEqual([]);

		const done = fakeProvider({ states: [{ state: "done" }] });
		const reopened = createGenerator({ provider: done.provider, park, hasKey: () => true, pollMs: 1 });
		expect((await reopened.retry(id)).jobId).toBe(id);
		await until(async () => (await reopened.job(id))?.state === "succeeded");
		expect(done.asked).toEqual([]);
		expect(done.followed).toEqual([currentReceipt.requestId]);
	});

	test("a deliberate new variant after checking its price is separate from the rejected old receipt", async () => {
		const fake = fakeProvider({ states: [{ state: "done" }] });
		const park = memoryPark();
		const id = "retired-but-kept";
		await park.putFact(`gen:${id}`, parked(id, retiredReceipt, "failed"));
		const g = createGenerator({ provider: fake.provider, park, hasKey: () => true, pollMs: 1 });
		const adapter = createGenerateAdapter(g);
		const path = "/api/cloud/generate";
		const model = g.models("image").models.find((m) => m.default)!.id;
		const base = { kind: "image" as const, model, prompt: "explicit new fixture", backend: "wavespeed" };
		const quote = await g.estimate(base);
		expect(fake.asked).toEqual([]);
		// Mimic the explicitly approved new variant action, not a passive GET or Retry.
		const result = await adapter.answer(path, { method: "POST", body: JSON.stringify({ ...base, again: true, allowed: quote.cost }) }, new URL(`https://fixture.test${path}`));
		expect(result.status).toBe(200);
		const started = await result.json() as { jobId: string };
		expect(started.jobId).not.toBe(id);
		await until(async () => (await g.job(started.jobId))?.state === "succeeded");
		expect(fake.asked).toHaveLength(1);
		expect((await park.getFact<ReturnType<typeof parked>>(`gen:${id}`))?.req).toEqual(retiredReceipt);
	});

	test("a clip from a start picture uploads lazily and submits its WaveSpeed URL", async () => {
		const fake = fakeProvider({ answer: { video: { url: "https://cdn.wavespeed.ai/out/r1.mp4" } } });
		const g = createGenerator({ provider: fake.provider, park: memoryPark(), hasKey: () => true, pollMs: 1 });
		const model = g.models("video", "image").models[0];
		const ref = await g.reference(new Blob(["png"], { type: "image/png" }), "image", "start.png");
		expect(fake.uploads.length).toBe(0);
		const input = { kind: "video" as const, prompt: "the kite flies up", model: model.id, mode: "image" as const, image_asset_ids: [ref.assetId] };
		expect((await g.estimate(input)).cost).toBeGreaterThan(0);
		const { jobId } = await g.generate(input);
		expect(fake.uploads).toEqual(["start.png"]);
		expect(JSON.stringify(fake.asked[0].input)).toContain("up-1-start.png");
		await until(async () => (await g.job(jobId))?.state === "succeeded");
		expect((await g.file(jobId, 0))?.type).toBe("video/mp4");
	});

	test("safety refusal and Cancel end the job cleanly with no file", async () => {
		const refused = fakeProvider({ states: [{ state: "failed", error: "content_policy_violation", refused: true }] });
		const g = createGenerator({ provider: refused.provider, park: memoryPark(), hasKey: () => true, pollMs: 1 });
		const model = g.models("image").models.find((m) => m.default)?.id as string;
		const a = await g.generate({ kind: "image", prompt: "x", model });
		await until(async () => (await g.job(a.jobId))?.state === "failed");
		expect((await g.job(a.jobId))?.error).toMatch(/safety filter/);
		const slow = fakeProvider({ states: [{ state: "working" }] });
		const h = createGenerator({ provider: slow.provider, park: memoryPark(), hasKey: () => true, pollMs: 1 });
		const b = await h.generate({ kind: "image", prompt: "x", model });
		expect(await h.cancel(b.jobId)).toBe(true);
		await until(async () => (await h.job(b.jobId))?.state === "failed");
		expect((await h.job(b.jobId))?.error).toBe("Cancelled");
		expect(slow.cancelled()).toBe(1);
	});

	test("adapter answers /api/cloud/* cleanly with WaveSpeed status", async () => {
		const fake = fakeProvider();
		const g = createGenerator({ provider: fake.provider, park: memoryPark(), hasKey: () => true, pollMs: 1 });
		const adapter = createGenerateAdapter(g);
		const at = (path: string) => new URL(`https://page.test${path}`);
		const get = async (path: string) => (await adapter.answer(path, { method: "GET" }, at(path))).json();
		expect(adapter.handles("/api/cloud/status", "GET")).toBe(true);
		expect(adapter.handles("/api/cloud/stop-dispatch/abc", "POST")).toBe(true);
		expect(adapter.handles("/api/studio/upload", "POST")).toBe(false);
		expect(await get("/api/cloud/status")).toMatchObject({ connected: true, backend: "wavespeed", name: "WaveSpeed" });
		const list = (await get("/api/cloud/models/image")) as { models: Array<{ id: string; default?: boolean }> };
		const model = (list.models.find((m) => m.default) ?? list.models[0]).id;
		const post = async (path: string, body: unknown) => adapter.answer(path, { method: "POST", body: JSON.stringify(body) }, at(path));
		expect(((await (await post("/api/cloud/estimate", { kind: "image", prompt: "a kite", model })).json()) as { cost: number }).cost).toBeGreaterThan(0);
		const bad = await post("/api/cloud/estimate", { kind: "image", prompt: "", model });
		expect(bad.status).toBe(400);
		const { jobId } = (await (await post("/api/cloud/generate", { kind: "image", prompt: "a kite", model })).json()) as { jobId: string };
		await until(async () => ((await get(`/api/cloud/job/${jobId}`)) as { state: string }).state === "succeeded");
		const file = await adapter.answer(`/api/cloud/file/${jobId}/0`, { method: "GET" }, at(`/api/cloud/file/${jobId}/0`));
		expect(file.headers.get("Content-Type")).toBe("image/png");
	});

	test("a result is named by its first words and its model", () => {
		expect(resultName("a red kite over the sea at dawn, wide", "Seedream", 0, "png")).toBe("a red kite over the sea — Seedream.png");
		expect(resultName("", "Flux", 1, "png")).toBe("AI — Flux 2.png");
	});
});

// The cloud image/video path against a local Modal stand-in: bundled catalog, local estimates, schema-shaped jobs,
// measured job cost, saved results, cancellation and one-shot dedupe. No WaveSpeed/kie/Vast request is possible here.
const ENV_BEFORE = {
	STUDIO_TEST: process.env.STUDIO_TEST,
	LIPSYNC_HOME: process.env.LIPSYNC_HOME,
	MODAL_TEST_URL: process.env.MODAL_TEST_URL,
	MODAL_TEST_KEY: process.env.MODAL_TEST_KEY,
};
process.env.STUDIO_TEST = "1";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, setDefaultTimeout, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modalGenModels, modalGenModelsFor } from "@/modal/gen-catalog";
import { videoModelsFor } from "@/fal/video";
import { wsDefaults, wsFromGeneric, wsInput } from "@/wavespeed/schema";

setDefaultTimeout(15_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modal-cloud-"));
process.env.LIPSYNC_HOME = dir;
process.env.MODAL_TEST_URL = "https://modal.test";
process.env.MODAL_TEST_KEY = "test-key";

const VIDEO = "modal/h3-video-quick/image";
const TEXT_VIDEO = "modal/h3-video-quick/text";
const IMAGE = "modal/h3-image-edit-quick";
const TEXT_IMAGE = "modal/h3-image-quick";
const QWEN_IMAGE = "modal/qwen-image-2.1";
const REFERENCE_VIDEO = "modal/h3-video-ref-quick/reference";
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const MP4_BYTES = Buffer.alloc(32);
MP4_BYTES.write("ftyp", 4);
MP4_BYTES.write("isom", 8);
const WAV_BYTES = Buffer.alloc(44);
WAV_BYTES.write("RIFF", 0);
WAV_BYTES.write("WAVE", 8);

type Server = typeof import("../server");
let S: Server;
let catalog: typeof import("@/wavespeed/gen-catalog");

type Payload = {
	model_id?: string;
	approved_max_usd?: number;
	params?: Record<string, unknown>;
	inputs?: Record<string, Array<{ rel?: string }>>;
	meta?: { gaziyavEndpoint?: string; output?: string; idempotencyKey?: string };
};
type Log = { method: string; host: string; path: string; json?: Payload };
type Remote = { id: string; workspace: string; payload: Payload; output: "image" | "video" };

const log: Log[] = [];
const remote = new Map<string, Remote>();
const cancelled = new Set<string>();
const realFetch = globalThis.fetch;
const net = { hold: false, stage: "Generating", cost: 0.123456, quote: null as number | null, quoteFields: {} as Record<string, unknown>, quoteCapability: true };
let ids = 0;
let pictureIds = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function fake(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
	const workspace = url.pathname.startsWith("/second-workspace/") ? "second" : "first";
	if (workspace === "second") url.pathname = url.pathname.slice("/second-workspace".length);
	const method = init?.method ?? "GET";
	let parsed: Payload | undefined;
	try {
		parsed = typeof init?.body === "string" ? JSON.parse(init.body) as Payload : undefined;
	} catch {}
	log.push({ method, host: url.host, path: url.pathname, json: parsed });
	if (url.host !== "modal.test") return json({ error: `unexpected host ${url.host}` }, 500);
	if (url.pathname === "/api/connection") return json({ ok: true, version: "test" });
	if (url.pathname === "/api/health") return json({ ok: true, version: "test" });
	if (url.pathname === "/api/catalog") return json({ models: modalGenModels() });
	if (url.pathname === "/api/quote" && method === "POST" && net.quote !== null) return json({ cost_usd: net.quote, cost_limit_usd: net.quote * 1.5, capabilities: { approved_max_usd: net.quoteCapability }, ...net.quoteFields });
	if (url.pathname === "/api/upload" && method === "POST") return json({ rel: `uploads/input-${++ids}.png`, name: "input.png" });
	if (url.pathname === "/api/jobs" && method === "POST") {
		const id = `modal-${++ids}`;
		const output = parsed?.meta?.output === "image" ? "image" : "video";
		remote.set(id, { id, workspace, payload: parsed ?? {}, output });
		return json({ id, status: "queued" });
	}
	const cancel = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(url.pathname);
	if (cancel && method === "POST") {
		cancelled.add(cancel[1]);
		return json({ id: cancel[1], status: "canceled" });
	}
	const status = /^\/api\/jobs\/([^/]+)$/.exec(url.pathname);
	if (status && method === "GET") {
		const job = remote.get(status[1]);
		if (!job || job.workspace !== workspace) return json({ detail: "unknown job" }, 404);
		if (net.hold && !cancelled.has(job.id)) return json({ id: job.id, status: "running", stage: net.stage, progress: 0.4 });
		const ext = job.output === "image" ? "png" : "mp4";
		return json({ id: job.id, status: "done", progress: 1, cost_usd: net.cost, outputs: [{ rel: `results/${job.id}.${ext}`, kind: job.output }] });
	}
	if (url.pathname.startsWith("/api/files/")) return new Response(url.pathname.endsWith(".png") ? PNG_BYTES : MP4_BYTES, { status: 200 });
	return json({ detail: `no stand-in for ${method} ${url.pathname}` }, 404);
}

const posts = () => log.filter((line) => line.method === "POST" && line.path === "/api/jobs");
const cancels = () => log.filter((line) => line.method === "POST" && /\/cancel$/.test(line.path));

async function settled(id: string) {
	for (let i = 0; i < 300; i++) {
		const view = S.job(id);
		if (view.state === "succeeded" || view.state === "failed") return view;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("the Modal job never ended");
}

async function waitFor(test: () => boolean) {
	for (let i = 0; i < 300; i++) {
		if (test()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("the expected Modal request never arrived");
}

async function picture() {
	// Extra trailing bytes keep the PNG valid while giving every test a fresh reference and upload handle.
	const bytes = Buffer.concat([PNG_BYTES, Buffer.from(`test-${++pictureIds}`)]);
	return (await S.uploadReference("image", "image/png", bytes)).assetId;
}

beforeAll(async () => {
	mock.restore();
	globalThis.fetch = fake as unknown as typeof fetch;
	S = await import("../server");
	catalog = await import("@/wavespeed/gen-catalog");
});

beforeEach(() => {
	globalThis.fetch = fake as unknown as typeof fetch;
	log.length = 0;
	net.hold = false;
	net.stage = "Generating";
	net.cost = 0.123456;
	net.quote = null;
	net.quoteFields = {};
	net.quoteCapability = true;
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

afterAll(() => {
	globalThis.fetch = realFetch;
	fs.rmSync(dir, { recursive: true, force: true });
	for (const [key, value] of Object.entries(ENV_BEFORE)) value === undefined ? delete process.env[key] : (process.env[key] = value);
});

test("Modal preparation forwards measured file stages without showing the provider progress as a percentage", async () => {
	net.hold = true;
	net.stage = "Downloading the model · 1/4";
	const { jobId } = await S.generate({ kind: "image", model: TEXT_IMAGE, prompt: "Cold model progress" });
	const view = () => S.job(jobId);
	await waitFor(() => view().stage === "Downloading the model · 1/4");
	expect(view()).toMatchObject({ state: "queued", progress: 0 });
	for (const stage of ["Saving the model", "Starting the graphics card"]) {
		net.stage = stage;
		await waitFor(() => view().stage === stage);
		expect(view()).toMatchObject({ state: "queued", progress: 0 });
	}
	net.stage = "Generating";
	await waitFor(() => view().state === "running");
	expect(view()).toMatchObject({ stage: "Generating", progress: 40 });
	net.hold = false;
	expect((await settled(jobId)).state).toBe("succeeded");
});

describe("the Modal compatibility catalog", () => {
	test("lists only Modal models by kind and mode, with local metadata and no network refresh", async () => {
		const listed = await S.models("video", "image");
		const expected = modalGenModelsFor("video", "image");
		expect(listed.service).toBe("modal");
		expect(listed.catalog).toEqual({ source: "modal", at: 0, count: modalGenModels().length });
		expect(listed.models.map((model) => model.id).sort()).toEqual(expected.map((model) => model.id).sort());
		expect(listed.models.every((model) => model.api === "modal")).toBe(true);
		const loadingFallback = videoModelsFor("reference");
		expect(loadingFallback.length).toBeGreaterThan(0);
		expect(loadingFallback.every((model) => model.api === "modal" && model.id.startsWith("modal/"))).toBe(true);
		for (const model of modalGenModelsFor("video")) {
			for (const field of model.fields.filter((field) => field.role === "resolution")) {
				expect(field.options?.map(String) ?? []).not.toContain("1080p");
				expect(field.options?.map(String) ?? []).not.toContain("2k");
			}
		}
		await catalog.refreshWsCatalog(true);
		await catalog.wsCatalogReady(1);
		const model = catalog.wsGenModel(VIDEO);
		expect(model).toBeDefined();
		expect(await catalog.wsQuote(VIDEO, { prompt: "waves", duration: 10 })).toBeCloseTo((model?.usd ?? 0) * 10, 6);
		expect(await catalog.wsQuote("legacy/unknown-model", {})).toBeNull();
		expect(log).toHaveLength(0);
	});

	test("resolves only a Modal id of the requested video mode", () => {
		expect(S.resolveVideoModel(VIDEO, "image")).toEqual({ id: VIDEO });
		expect(S.resolveVideoModel(TEXT_VIDEO, "image")).toEqual({ error: expect.stringContaining(VIDEO) });
		expect(S.resolveVideoModel("legacy/unknown-model", "image")).toEqual({ error: expect.stringContaining("There is no video model") });
	});
});

describe("local prices and validation", () => {
	test("uses Modal's read-only quote when requested and prices locally in offline planning", async () => {
		const model = catalog.wsGenModel(VIDEO);
		const input = { kind: "video" as const, mode: "image" as const, model: VIDEO, prompt: "waves", fields: { duration: 10, resolution: "720p" }, media_counts: { first_frame: 1 } };
		net.quote = 0.38;
		expect(await S.estimate(input)).toEqual({ cost: 0.38, exact: false });
		expect(log).toHaveLength(1);
		expect(log[0]).toMatchObject({ method: "POST", path: "/api/quote", json: { params: { resolution: "720p" } } });
		expect(log[0].json?.params).not.toHaveProperty("prompt");
		expect(log[0].json).not.toHaveProperty("inputs");
		expect(await S.estimate({ ...input, live: false })).toEqual({ cost: (model?.usd ?? 0) * 10, exact: false });
		expect(log).toHaveLength(1);
	});

	test("reports missing inputs and refuses an excessive spend before upload or job creation", async () => {
		await expect(S.estimate({ kind: "video", mode: "image", model: VIDEO, prompt: "waves" })).rejects.toThrow("Pick the start frame.");
		await expect(S.estimate({ kind: "image", model: IMAGE, prompt: "a red hat" })).rejects.toThrow("Pick at least one reference picture.");
		await expect(S.estimate({ kind: "image", model: TEXT_IMAGE, prompt: "" })).rejects.toThrow("Describe what to generate.");
		await expect(S.generate({ kind: "video", mode: "text", model: TEXT_VIDEO, prompt: "too dear" }, 0.000001)).rejects.toThrow("This now costs");
		expect(posts()).toHaveLength(0);
		expect(log.some((line) => line.path === "/api/upload")).toBe(false);
	});

	test("status checks the Modal deployment, not legacy keys or balances", async () => {
		const savedKey = process.env.MODAL_TEST_KEY;
		try {
			process.env.MODAL_TEST_KEY = "fresh-status-credential";
			expect(await S.status()).toMatchObject({ connected: true, name: "Modal", balances: { wavespeed: null, kie: null } });
			expect(log.map((line) => line.path)).toEqual(["/api/connection"]);
		} finally {
			if (savedKey === undefined) delete process.env.MODAL_TEST_KEY;
			else process.env.MODAL_TEST_KEY = savedKey;
		}
	});
});

describe("Modal jobs and results", () => {
	test("a batch of eight long-queued Qwen images finishes every paid take once", async () => {
		let released = false;
		let heldReads = 0;
		const ready = new Set<string>();
		const fetchBatch = async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input.toString());
			const match = /^\/api\/jobs\/([^/]+)$/.exec(url.pathname);
			if (match && !released && remote.has(match[1])) {
				heldReads++;
				ready.add(match[1]);
				return json({ id: match[1], status: "queued", created_at: Date.now() / 1000 - 720, timeout_seconds: 900, stage: "Поднимаю GPU", progress: 0.01 });
			}
			return fake(input, init);
		};
		globalThis.fetch = fetchBatch as typeof fetch;
		const takes = await Promise.all(Array.from({ length: 8 }, (_, index) =>
			S.generate({ kind: "image", model: QWEN_IMAGE, prompt: `Qwen batch image ${index}` })));
		try {
			await waitFor(() => ready.size === takes.length);
			for (const take of takes) expect(S.job(take.jobId)).toMatchObject({ state: "queued", stage: "Queued on Modal" });
		} finally {
			released = true;
		}
		const completed = await Promise.all(takes.map((take) => settled(take.jobId)));
		expect(heldReads).toBeGreaterThanOrEqual(8);
		expect(posts()).toHaveLength(8);
		expect(cancels()).toHaveLength(0);
		expect(new Set(takes.map((take) => take.jobId)).size).toBe(8);
		for (const [index, take] of takes.entries()) {
			expect(completed[index].state).toBe("succeeded");
			expect(completed[index].files).toHaveLength(1);
			expect(fs.readFileSync(S.resultFile(take.jobId, 0))).toEqual(PNG_BYTES);
		}
	});

	test("uploads a start frame to Modal, sends the schema inputs and records the measured cost", async () => {
		const photo = await picture();
		const model = catalog.wsGenModel(VIDEO);
		const started = await S.generate({ kind: "video", mode: "image", model: VIDEO, prompt: "the photo comes alive", fields: { duration: 10, resolution: "720p", audio: false }, media: { first_frame: [photo] } });
		expect(started.cost).toBeCloseTo((model?.usd ?? 0) * 10, 6);
		const view = await settled(started.jobId);
		expect(view.state).toBe("succeeded");
		expect(view.cost).toBe(net.cost);
		expect(view.files).toHaveLength(1);
		expect(view.files[0].path).toMatch(/\.mp4$/);
		expect(fs.readFileSync(S.resultFile(started.jobId, 0))).toEqual(MP4_BYTES);
		expect(posts()).toHaveLength(1);
		const payload = posts()[0].json;
		expect(payload?.model_id).toBe("h3-video-quick");
		expect(payload?.meta).toMatchObject({ gaziyavEndpoint: VIDEO, output: "video" });
		expect(payload?.params).toMatchObject({ prompt: "the photo comes alive", duration: "10", resolution: "720p", audio: false });
		expect(payload?.inputs?.first_frame?.[0]?.rel).toMatch(/^uploads\//);
		expect(log.every((line) => line.host === "modal.test")).toBe(true);
	});

	test("saves an image result and uses the actual Modal cost", async () => {
		const photo = await picture();
		net.cost = 0.045678;
		const { jobId } = await S.generate({ kind: "image", model: IMAGE, prompt: "a warm sunset sky", image_asset_ids: [photo] });
		const view = await settled(jobId);
		expect(view.state).toBe("succeeded");
		expect(view.cost).toBe(net.cost);
		expect(view.files[0].path).toMatch(/\.png$/);
		expect(fs.readFileSync(S.resultFile(jobId, 0))).toEqual(PNG_BYTES);
		const payload = posts()[0].json;
		expect(payload?.model_id).toBe("h3-image-edit-quick");
		expect(payload?.params?.prompt).toBe("a warm sunset sky");
		expect(payload?.inputs?.images).toHaveLength(1);
	});

	test("Qwen Image keeps its native 2K setting through generation and result download", async () => {
		const { jobId } = await S.generate({ kind: "image", model: QWEN_IMAGE, prompt: "a detailed mountain observatory", fields: { size_hd: "2k", aspect: "16:9" } });
		expect((await settled(jobId)).state).toBe("succeeded");
		expect(fs.readFileSync(S.resultFile(jobId, 0))).toEqual(PNG_BYTES);
		const payload = posts()[0].json;
		expect(payload?.model_id).toBe("qwen-image-2.1");
		expect(payload?.params).toMatchObject({ prompt: "a detailed mountain observatory", size_hd: "2k", aspect: "16:9" });
		expect(log.every((line) => line.host === "modal.test")).toBe(true);
	});

	test("H3 Reference sends image, video and audio inputs and only 480p or 720p", async () => {
		const photo = await picture();
		const clip = (await S.uploadReference("video", "video/mp4", MP4_BYTES)).assetId;
		const sound = (await S.uploadReference("audio", "audio/wav", WAV_BYTES)).assetId;
		const { jobId } = await S.generate({
			kind: "video",
			mode: "reference",
			model: REFERENCE_VIDEO,
			prompt: "the presenter walks through the studio",
			fields: { duration: 5, resolution: "720p" },
			media: { ref_images: [photo], ref_videos: [clip], ref_audios: [sound] },
		});
		expect((await settled(jobId)).state).toBe("succeeded");
		expect(fs.readFileSync(S.resultFile(jobId, 0))).toEqual(MP4_BYTES);
		const payload = posts()[0].json;
		expect(payload?.model_id).toBe("h3-video-ref-quick");
		expect(payload?.params).toMatchObject({ duration: "5", resolution: "720p" });
		expect(payload?.inputs?.ref_images).toHaveLength(1);
		expect(payload?.inputs?.ref_videos).toHaveLength(1);
		expect(payload?.inputs?.ref_audios).toHaveLength(1);
		expect(log.every((line) => line.host === "modal.test")).toBe(true);
	});

	test("one-shot calls share the running and completed job without charging twice", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: `dedupe ${Date.now()}` };
		const first = await S.generate(input, undefined, { once: true });
		const second = await S.generate(input, undefined, { once: true });
		expect(second.jobId).toBe(first.jobId);
		expect(second.same).toBeDefined();
		expect((await settled(first.jobId)).state).toBe("succeeded");
		const third = await S.generate(input, undefined, { once: true });
		expect(third.jobId).toBe(first.jobId);
		expect(third.same?.state).toBe("succeeded");
		expect(posts()).toHaveLength(1);
	});

	test("a double click on Another buys one fresh take after the previous result", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: `fresh take ${Date.now()}` };
		const scope = "project A / scene A";
		const first = await S.generate(input, undefined, { once: true, scope });
		expect((await settled(first.jobId)).state).toBe("succeeded");
		net.hold = true;
		const [one, two] = await Promise.all([
			S.generate(input, undefined, { once: true, again: true, scope }),
			S.generate(input, undefined, { once: true, again: true, scope }),
		]);
		expect(one.jobId).not.toBe(first.jobId);
		expect(one.jobId).toBe(two.jobId);
		expect(one.take).toBeTruthy();
		expect(one.take).toBe(two.take);
		net.hold = false;
		expect((await settled(one.jobId)).state).toBe("succeeded");
		expect(posts()).toHaveLength(2);
		expect(posts()[0].json?.meta?.idempotencyKey).not.toBe(posts()[1].json?.meta?.idempotencyKey);
		expect(typeof posts()[0].json?.params?.seed).toBe("number");
		expect(posts()[0].json?.params?.seed).not.toBe(posts()[1].json?.params?.seed);
		const original = await S.generate(input, undefined, { scope });
		expect(original.jobId).toBe(first.jobId);
		expect(posts()).toHaveLength(2);
	});

	test("a completed generation survives a restart and time without buying another job", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "paid once with durable result" };
		const scope = JSON.stringify(["project-durable", "opening-scene"]);
		const first = await S.generate(input, undefined, { scope });
		expect((await settled(first.jobId)).state).toBe("succeeded");
		const jobs = (globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>;
		jobs.delete(first.jobId);
		const file = path.join(dir, "ai-results", `${first.jobId}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), at: Date.now() - 48 * 3600_000 }));
		const reopened = await S.generate(input, undefined, { scope: JSON.stringify(["project-durable", "other-scene"]) });
		expect(reopened).toMatchObject({ jobId: first.jobId, same: { state: "succeeded" } });
		expect(fs.readFileSync(S.resultFile(first.jobId, 0))).toEqual(PNG_BYTES);
		expect(posts()).toHaveLength(1);
	});

	test("a matching legacy result without account provenance cannot silently buy a duplicate", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "a previously paid result" };
		const model = modalGenModels().find((row) => row.id === input.model)!;
		const payload = wsInput(model, { ...wsDefaults(model), ...wsFromGeneric(model, input).values });
		const key = crypto.createHash("sha1").update(`${model.id}\n${JSON.stringify(payload)}`).digest("hex");
		const legacy = JSON.stringify([JSON.stringify(["project-legacy", "scene-one"]), key]);
		const local = path.join(dir, "ai-results");
		fs.mkdirSync(local, { recursive: true });
		fs.writeFileSync(path.join(local, "same.json"), JSON.stringify({ [legacy]: { jobId: "gen-earlier-result", at: Date.now() } }));
		await expect(S.generate(input, undefined, { scope: "project-legacy" })).rejects.toThrow("already has a generation from an earlier version");
		expect(posts()).toHaveLength(0);
		const variant = await S.generate(input, undefined, { scope: "project-legacy", again: true });
		expect((await settled(variant.jobId)).state).toBe("succeeded");
		expect(posts()).toHaveLength(1);
	});

	test("a restart follows an accepted ID with GET and never buys an unconfirmed pending Modal job again", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "accepted Modal generation during restart" };
		net.hold = true;
		const first = await S.generate(input, undefined, { scope: "project-resume" });
		const file = path.join(dir, "ai-results", `${first.jobId}.json`);
		await waitFor(() => !!JSON.parse(fs.readFileSync(file, "utf8")).job);
		const jobs = (globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>;
		jobs.delete(first.jobId);
		const held = JSON.parse(fs.readFileSync(file, "utf8"));
		fs.writeFileSync(file, JSON.stringify({ ...held, job: undefined }));
		await expect(S.generate(input, undefined, { scope: "project-resume" })).rejects.toThrow("did not confirm the previous submission");
		await expect(S.generate(input, undefined, { scope: "project-resume", retry: true, resumeOnly: true })).rejects.toThrow("Nothing new was submitted");
		expect(posts()).toHaveLength(1);
		fs.writeFileSync(file, JSON.stringify(held));
		expect(S.job(first.jobId).canResume).toBe(true);
		const resumed = await S.generate(input, undefined, { scope: "project-resume", retry: true, resumeOnly: true });
		net.hold = false;
		expect(resumed.jobId).toBe(first.jobId);
		expect((await settled(first.jobId)).state).toBe("succeeded");
		expect(posts()).toHaveLength(1);
	});

	test("identical input is not shared across project scopes or Modal workspaces", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "project and workspace scope" };
		const first = await S.generate(input, undefined, { scope: "scope-1" });
		const second = await S.generate(input, undefined, { scope: "scope-2" });
		try {
			process.env.MODAL_TEST_URL = "https://modal.test/second-workspace";
			const otherAccount = await S.generate(input, undefined, { scope: "scope-1" });
			for (const run of [first, second, otherAccount]) expect((await settled(run.jobId)).state).toBe("succeeded");
			expect(new Set([first.jobId, second.jobId, otherAccount.jobId]).size).toBe(3);
			expect(new Set(posts().map((call) => call.json?.meta?.idempotencyKey)).size).toBe(3);
		} finally {
			process.env.MODAL_TEST_URL = "https://modal.test";
		}
	});

	test("cancel aborts the local job and asks Modal to cancel the remote job", async () => {
		net.hold = true;
		const { jobId } = await S.generate({ kind: "video", mode: "text", model: TEXT_VIDEO, prompt: `cancel ${Date.now()}` });
		await waitFor(() => posts().length === 1);
		S.cancelGeneration(jobId);
		const view = await settled(jobId);
		expect(view.state).toBe("failed");
		expect(view.error).toBe("Cancelled");
		expect(view.files).toHaveLength(0);
		expect(cancels()).toHaveLength(1);
	});

	test("an accepted Modal result remains recoverable after delivery fails and a restart", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "Retry a blocked result download" };
		const scope = "delivery-failure";
		globalThis.fetch = (async (resource: string | URL | Request, init?: RequestInit) => {
			if (String(resource).includes("/api/files/")) return json({ error: "download is blocked" }, 403);
			return fake(resource, init);
		}) as unknown as typeof fetch;
		const { jobId } = await S.generate(input, undefined, { scope });
		expect(await settled(jobId)).toMatchObject({ state: "failed", canResume: true, terminal: false });
		((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>).delete(jobId);
		expect(S.job(jobId)).toMatchObject({ state: "failed", canResume: true });
		globalThis.fetch = fake as unknown as typeof fetch;
		expect((await S.generate(input, undefined, { scope, retry: true, resumeOnly: true })).jobId).toBe(jobId);
		expect((await settled(jobId)).state).toBe("succeeded");
		expect(posts()).toHaveLength(1);
	});

	test("a terminal Modal failure keeps its job while a new explicit Canvas press starts one replacement", async () => {
		const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "New run after a terminal job" };
		const scope = "terminal-failure";
		globalThis.fetch = (async (resource: string | URL | Request, init?: RequestInit) => {
			const matches = /\/api\/jobs\/([^/]+)$/.exec(String(resource));
			if (matches && (!init?.method || init.method === "GET")) return json({ id: matches[1], status: "failed", error: "Worker failed" });
			return fake(resource, init);
		}) as unknown as typeof fetch;
		const { jobId } = await S.generate(input, undefined, { scope });
		expect(await settled(jobId)).toMatchObject({ state: "failed", canResume: false, terminal: true, error: "Worker failed" });
		await expect(S.generate(input, undefined, { scope, retry: true })).rejects.toThrow("Choose New variant");
		expect(posts()).toHaveLength(1);
		globalThis.fetch = fake as unknown as typeof fetch;
		const replacement = await S.generate(input, undefined, { scope, retryStopped: true });
		expect(replacement.jobId).not.toBe(jobId);
		expect((await settled(replacement.jobId)).state).toBe("succeeded");
		expect((await S.generate(input, undefined, { scope, retryStopped: true })).jobId).toBe(replacement.jobId);
		expect(posts()).toHaveLength(2);
	});
});

describe("unchanged file helpers", () => {
	test("keeps task time limits and byte-based media detection", () => {
		expect([S.limitSeconds("image"), S.limitSeconds("video", "text"), S.limitSeconds("video", "avatar")]).toEqual([240, 900, 1200]);
		expect(S.sniff(PNG_BYTES.subarray(0, 16))).toBe("png");
		expect(S.sniff(MP4_BYTES.subarray(0, 16))).toBe("mp4");
	});
});

test("the Modal variant confirms the full reservation and sends that ceiling with its purchase", async () => {
	const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "one bounded paid variant" };
	net.quote = 0.04;
	try {
		const quote = await S.estimateVariant(input);
		expect(quote.cost).toBeCloseTo(0.06, 8);
		expect(log.map((call) => call.path)).toEqual(["/api/quote"]);
		const preview = log.filter((line) => line.path === "/api/quote").at(-1);
		expect(preview?.json?.params).not.toHaveProperty("prompt");
		const start = await S.generate(input, quote.cost, { again: true, take: crypto.randomUUID(), variantAccount: quote.account, scope: "variant-cap" });
		expect((await settled(start.jobId)).state).toBe("succeeded");
		expect(posts().at(-1)?.json?.approved_max_usd).toBe(quote.cost);
	} finally {
		net.quote = null;
	}
});

async function mediaGenerate(input: Parameters<Server["generate"]>[0], scope: string, approved?: { maxUsd: number; account: string }) {
	const { POST } = await import("@/app/api/cloud/[...path]/route");
	const request = new Request("http://localhost/api/cloud/generate", {
		method: "POST",
		headers: { "Content-Type": "application/json", Host: "localhost", "X-Studio": "1" },
		body: JSON.stringify({ ...input, once: true, confirmModal: true, scope, ...(approved && { allowed: approved.maxUsd, approvalAccount: approved.account }) }),
	});
	const response = await POST(request, { params: Promise.resolve({ path: ["generate"] }) });
	return { status: response.status, body: await response.json() };
}

async function stopDispatch(id: string) {
	const { POST } = await import("@/app/api/cloud/[...path]/route");
	const url = `http://localhost/api/cloud/stop-dispatch/${id}`;
	const response = await POST(new Request(url, { method: "POST", headers: { Host: "localhost", "X-Studio": "1" } }), { params: Promise.resolve({ path: ["stop-dispatch", id] }) });
	expect(response.status).toBe(200);
	return response.json();
}

test("Stop fences a late generation and wins while the server is still quoting", async () => {
	const id = crypto.randomUUID();
	const input = { kind: "image" as const, backend: "modal" as const, model: TEXT_IMAGE, prompt: "No purchase after an early stop" };
	expect(await stopDispatch(id)).toEqual({ prevented: true });
	expect(JSON.parse(fs.readFileSync(path.join(dir, "ai-results", `dispatch-${id}.json`), "utf8"))).toEqual({ stopped: true });
	await expect(S.generate(input, undefined, { dispatchId: id })).rejects.toThrow("Cancelled");
	const diskOnly = crypto.randomUUID();
	fs.copyFileSync(path.join(dir, "ai-results", `dispatch-${id}.json`), path.join(dir, "ai-results", `dispatch-${diskOnly}.json`));
	await expect(S.generate(input, undefined, { dispatchId: diskOnly })).rejects.toThrow("Cancelled");
	expect(log).toHaveLength(0);

	const pending = crypto.randomUUID();
	let startedQuote!: () => void;
	let releaseQuote!: () => void;
	const seen = new Promise<void>((resolve) => { startedQuote = resolve; });
	const held = new Promise<void>((resolve) => { releaseQuote = resolve; });
	net.quote = 0.04;
	globalThis.fetch = (async (resource: string | Request | URL, init?: RequestInit) => {
		if (String(resource).includes("/api/quote")) {
			startedQuote();
			await held;
		}
		return fake(resource, init);
	}) as unknown as typeof fetch;
	const purchase = S.generate(input, undefined, { dispatchId: pending });
	try {
		await seen;
		expect(await stopDispatch(pending)).toEqual({ prevented: true });
	} finally {
		releaseQuote();
	}
	await expect(purchase).rejects.toThrow("Cancelled");
	expect(posts()).toHaveLength(0);
});

test("stopping before the reply preserves the receipt and cancels only a dispatch it started", async () => {
	const input = { kind: "image" as const, model: TEXT_IMAGE, prompt: "Stop an accepted order before its reply" };
	net.hold = true;
	const owner = crypto.randomUUID();
	const original = await S.generate(input, undefined, { scope: "dispatch-ownership", dispatchId: owner });
	await waitFor(() => posts().length === 1 && S.job(original.jobId).state === "running");
	const joined = crypto.randomUUID();
	const same = await S.generate(input, undefined, { scope: "dispatch-ownership", dispatchId: joined });
	expect(same).toMatchObject({ jobId: original.jobId, same: { state: "running" } });
	expect(await stopDispatch(joined)).toMatchObject({ receipt: { jobId: original.jobId }, prevented: false });
	expect(cancels()).toHaveLength(0);
	expect(await stopDispatch(owner)).toMatchObject({ receipt: { jobId: original.jobId }, prevented: false });
	expect((await settled(original.jobId)).error).toBe("Cancelled");
	expect(cancels()).toHaveLength(1);
	expect(posts()).toHaveLength(1);
	const file = path.join(dir, "ai-results", `dispatch-${owner}.json`);
	expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ jobId: original.jobId });
	const diskOnly = crypto.randomUUID();
	fs.copyFileSync(file, path.join(dir, "ai-results", `dispatch-${diskOnly}.json`));
	expect(await stopDispatch(diskOnly)).toMatchObject({ receipt: { jobId: original.jobId }, prevented: false });
	const beforeRetry = await S.generate(input, undefined, { scope: "dispatch-ownership", retryStopped: true, resumeOnly: true });
	expect(beforeRetry.jobId).toBe(original.jobId);
	expect(posts()).toHaveLength(1);

	net.hold = false;
	const replacement = await S.generate(input, undefined, { scope: "dispatch-ownership", retryStopped: true });
	expect(replacement.jobId).not.toBe(original.jobId);
	expect((await settled(replacement.jobId)).state).toBe("succeeded");
	const afterLostReply = await S.generate(input, undefined, { scope: "dispatch-ownership", retryStopped: true });
	expect(afterLostReply).toMatchObject({ jobId: replacement.jobId, same: { state: "succeeded" } });
	expect(posts()).toHaveLength(2);
});

test("ordinary Media image asks for the reservation, submits its approved cap, and reopens without a price check", async () => {
	const input = { kind: "image" as const, backend: "modal" as const, model: TEXT_IMAGE, prompt: "ordinary Media image spend cap" };
	const scope = "approval-image-cache";
	const localForecast = (await S.estimate({ ...input, live: false })).cost;
	expect(log).toHaveLength(0);
	net.quote = 0.04;
	const first = await mediaGenerate(input, scope);
	expect(first.status).toBe(200);
	expect(first.body.approval.forecast).toBe(0.04);
	expect(first.body.approval.forecast).not.toBe(localForecast);
	expect(first.body.approval.maxUsd).toBe(0.06);
	expect(first.body.approval.account).toMatch(/^[a-f0-9]{64}$/);
	expect(posts()).toHaveLength(0);
	expect(log.map((call) => call.path)).toEqual(["/api/quote"]);
	const second = await mediaGenerate(input, scope, first.body.approval);
	expect(second.body).toMatchObject({ cost: 0.04 });
	expect((await settled(second.body.jobId)).cost).toBe(net.cost);
	expect(posts()).toHaveLength(1);
	expect(posts()[0]?.json?.approved_max_usd).toBe(0.06);
	net.quote = null;
	log.length = 0;
	const cached = await mediaGenerate(input, scope);
	expect(cached.body).toMatchObject({ jobId: second.body.jobId, same: { state: "succeeded" } });
	expect(log).toHaveLength(0);
});

test("ordinary Media video checks its price before uploading a reference and does not purchase after a price increase", async () => {
	const photo = await picture();
	const input = { kind: "video" as const, backend: "modal" as const, mode: "image" as const, model: VIDEO, prompt: "ordinary Media video spend cap", image_asset_ids: [photo] };
	const scope = "approval-video-start-frame";
	const localForecast = (await S.estimate({ ...input, live: false })).cost;
	net.quote = 0.111571;
	net.quoteFields = { cost_limit_usd: 0.1674 };
	const first = await mediaGenerate(input, scope);
	expect(first.body.approval).toMatchObject({ forecast: 0.111571, maxUsd: 0.1674 });
	expect(first.body.approval.forecast).not.toBe(localForecast);
	expect(log.map((call) => call.path)).toEqual(["/api/quote"]);
	net.quote = 0.4;
	net.quoteFields = {};
	const changed = await mediaGenerate(input, scope, first.body.approval);
	expect(changed.body.approval.forecast).toBe(0.4);
	expect(changed.body.approval.maxUsd).toBeCloseTo(0.6);
	expect(posts()).toHaveLength(0);
	expect(log.some((call) => call.path === "/api/upload")).toBe(false);
	const accepted = await mediaGenerate(input, scope, changed.body.approval);
	expect((await settled(accepted.body.jobId)).state).toBe("succeeded");
	expect(posts()).toHaveLength(1);
	expect(posts()[0]?.json?.approved_max_usd).toBe(changed.body.approval.maxUsd);
	expect(posts()[0]?.json?.inputs?.first_frame).toHaveLength(1);
});

test("a new ordinary generation fails closed without a live ceiling or support for enforcing it", async () => {
	const input = { kind: "image" as const, backend: "modal" as const, model: TEXT_IMAGE, prompt: "ordinary fail closed without quote" };
	const scope = "approval-fail-closed";
	expect((await mediaGenerate(input, scope)).status).toBe(400);
	net.quote = 0.04;
	const first = await mediaGenerate(input, scope);
	expect(first.body.approval.maxUsd).toBe(0.06);
	net.quote = null;
	expect((await mediaGenerate(input, scope, first.body.approval)).status).toBe(400);
	net.quote = 0.04;
	net.quoteCapability = false;
	expect((await mediaGenerate(input, scope, first.body.approval)).status).toBe(400);
	net.quoteCapability = true;
	// A current cap-capable workspace always returns cost_usd from the same plan as its limit.
	for (const quoteFields of [{ cost_usd: undefined }, { cost_usd: -1 }, { cost_usd: 0.1 }, { cost_limit_usd: 0 }]) {
		net.quoteFields = quoteFields;
		expect((await mediaGenerate(input, scope, first.body.approval)).status).toBe(400);
	}
	net.quoteFields = {};
	try {
		process.env.MODAL_TEST_URL = "https://modal.test/second-workspace";
		expect((await mediaGenerate(input, scope, first.body.approval)).status).toBe(400);
	} finally {
		process.env.MODAL_TEST_URL = "https://modal.test";
	}
	expect(posts()).toHaveLength(0);
	expect(log.some((call) => call.path === "/api/upload")).toBe(false);
});

test("a previously accepted ordinary Media job restores its remote ID without another quote, upload, or purchase", async () => {
	const input = { kind: "image" as const, backend: "modal" as const, model: TEXT_IMAGE, prompt: "ordinary accepted Modal Media restart" };
	const scope = "approval-resume";
	net.quote = 0.04;
	net.hold = true;
	const first = await mediaGenerate(input, scope);
	const started = await mediaGenerate(input, scope, first.body.approval);
	const file = path.join(dir, "ai-results", `${started.body.jobId}.json`);
	await waitFor(() => !!JSON.parse(fs.readFileSync(file, "utf8")).job);
	((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>).delete(started.body.jobId);
	log.length = 0;
	net.quote = null;
	const resumed = await mediaGenerate(input, scope);
	net.hold = false;
	expect(resumed.body.jobId).toBe(started.body.jobId);
	expect((await settled(resumed.body.jobId)).state).toBe("succeeded");
	expect(log.every((call) => call.method === "GET")).toBe(true);
});

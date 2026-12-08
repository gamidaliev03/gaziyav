import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "modal-provider-"));
const envKeys = ["STUDIO_TEST", "LIPSYNC_HOME", "MODAL_TEST_URL", "MODAL_TEST_KEY", "STUDIO_VOICE_DESIGN_DIR"] as const;
const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
process.env.STUDIO_TEST = "1";
process.env.LIPSYNC_HOME = directory;
process.env.MODAL_TEST_URL = "https://modal.test";
process.env.MODAL_TEST_KEY = "test";
const voiceDesignDir = path.join(directory, "bundled");
process.env.STUDIO_VOICE_DESIGN_DIR = voiceDesignDir;

const provider = await import("../provider");
const samples = await import("@/app/api/voice-sample/[id]/route");
const media = await import("@/studio/server/media");
let requests: Array<{ path: string; method: string; body?: Record<string, unknown> }>;
let polls: Array<Record<string, unknown>>;
let failPoll = false;
let fetchMock: ReturnType<typeof spyOn>;

type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON body of a request, or nothing when it is not a JSON object. */
const parseBody = (raw: unknown): Record<string, unknown> | undefined => {
	if (typeof raw !== "string") return undefined;
	const parsed: unknown = JSON.parse(raw);
	return isRecord(parsed) ? parsed : undefined;
};

/** `fetch` is declared with three overloads in bun-types; a stand-in has one signature, so it takes one cast. */
const setFetch = (impl: FetchImpl): void => {
	// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- one signature cannot meet the overloads of `fetch`
	fetchMock.mockImplementation(impl as unknown as typeof fetch);
};

beforeEach(() => {
	requests = [];
	polls = [{ status: "running", progress: 0.5 }, { status: "done", outputs: [{ rel: "out/result.png" }], usd: 0.012 }];
	failPoll = false;
	fetchMock = spyOn(globalThis, "fetch");
	setFetch(async (input, init) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		const body = parseBody(init?.body);
		requests.push({ path: url.pathname, method, ...(body ? { body } : {}) });
		if (url.pathname === "/api/jobs" && method === "POST") return Response.json({ id: "job-local", status: "queued" });
		if (url.pathname === "/api/jobs/job-local/cancel") return Response.json({ id: "job-local", status: "canceled" });
		if (url.pathname === "/api/jobs/job-local") {
			if (failPoll) return Response.json({ detail: "temporary" }, { status: 500 });
			const next = polls.length > 1 ? polls.shift() : polls[0];
			return Response.json(next);
		}
		if (url.pathname === "/api/files/out/result.png") return new Response("picture-bytes");
		return Response.json({ detail: `${method} ${url.pathname}` }, { status: 404 });
	});
});

afterEach(() => fetchMock.mockRestore());
afterAll(() => {
	for (const [key, value] of previousEnv) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	fs.rmSync(directory, { recursive: true, force: true });
});

describe("Modal provider", () => {
	test("keeps 480p, reports real cost and saves the result", async () => {
		const answer = await provider.runModal("modal/h3-video-quick/text", { prompt: "a cat", resolution: "480p" }, "video", { resumeKey: "video-480" });
		const submitted = requests.find((request) => request.path === "/api/jobs");
		expect(submitted?.body?.params).toMatchObject({ prompt: "a cat", resolution: "480p" });
		expect(answer.video?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-local\/0$/);
		expect(answer.usd).toBe(0.012);
		const destination = path.join(directory, "result.mp4");
		await provider.fetchModalResult(answer.video?.url, destination);
		expect(fs.readFileSync(destination, "utf8")).toBe("picture-bytes");
	});

	test("caps old 1080p and 2K requests at 720p and refuses an unknown model", async () => {
		await provider.runModal("modal/h3-video-quick/text", { prompt: "a cat", resolution: "1080p" }, "video", { resumeKey: "video-cap" });
		const submitted = requests.find((request) => request.path === "/api/jobs");
		expect(submitted?.body?.params).toMatchObject({ resolution: "720p" });
		await expect(provider.runModal("legacy/unknown-model", { prompt: "a cat" }, "image", { resumeKey: "unknown" })).rejects.toThrow(/not available/);
		expect(requests.filter((request) => request.path === "/api/jobs").length).toBe(1);
	});

	test("retry follows the accepted job instead of submitting another one", async () => {
		failPoll = true;
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "a cat" }, "image", { resumeKey: "resume-image" })).rejects.toThrow();
		expect(requests.filter((request) => request.path === "/api/jobs").length).toBe(1);
		failPoll = false;
		const answer = await provider.runModal("modal/h3-image-quick", { prompt: "a cat" }, "image", { resumeKey: "resume-image" });
		expect(requests.filter((request) => request.path === "/api/jobs").length).toBe(1);
		expect(answer.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-local\/0$/);
	});

	test("a result can be recovered from its job id without in-memory state", async () => {
		setFetch(async (input) => {
			const url = new URL(String(input));
			if (url.pathname === "/api/jobs/remote-job") return Response.json({ id: "remote-job", status: "done", outputs: [{ rel: "out/result.png" }] });
			if (url.pathname === "/api/files/out/result.png") return new Response("recovered");
			return Response.json({}, { status: 404 });
		});
		const destination = path.join(directory, "recovered.png");
		await provider.fetchModalResult("modal-result:remote-job/0", destination);
		expect(fs.readFileSync(destination, "utf8")).toBe("recovered");
	});

	test("abort cancels the remote job", async () => {
		polls = [{ status: "running", progress: 0.1 }];
		const abort = new AbortController();
		setTimeout(() => abort.abort(), 80);
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "a cat" }, "image", { signal: abort.signal, resumeKey: "cancel-image" })).rejects.toThrow("Cancelled");
		expect(requests.some((request) => request.path === "/api/jobs/job-local/cancel" && request.method === "POST")).toBe(true);
	});
});


test("Qwen VoiceDesign uses the full design mode without inventing a preset speaker", async () => {
	await provider.runModal("modal/qwen3-tts-design", { text: "Привет", language: "ru", instruct: "Warm mature narrator", tts_mode: "design" }, "audio", { resumeKey: "voice-design" });
	const submitted = requests.find((request) => request.path === "/api/jobs");
	expect(submitted?.body?.params).toMatchObject({ tts_mode: "design", tts_text: "Привет", tts_language: "Russian", tts_instruct: "Warm mature narrator" });
	expect(submitted?.body?.params).not.toHaveProperty("tts_speaker");
});


test("Extend sends the source clip to the adapter (it takes the last frame and stitches the audio back)", async () => {
	const clip = path.join(directory, "source.mp4");
	fs.writeFileSync(clip, "video");
	const last = spyOn(media, "lastFrame").mockImplementation(async (_source, destination) => {
		fs.writeFileSync(destination, "last-frame");
	});
	let uploadCount = 0;
	setFetch(async (input, init) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		if (url.pathname === "/api/upload" && method === "POST") {
			uploadCount++;
			return Response.json({ rel: "clips/source.mp4", kind: "video" });
		}
		if (url.pathname === "/api/jobs" && method === "POST") {
			const body = parseBody(init?.body);
			requests.push({ path: url.pathname, method, body });
			return Response.json({ id: "extend-job", status: "queued" });
		}
		if (url.pathname === "/api/jobs/extend-job") return Response.json({ id: "extend-job", status: "done", outputs: [{ rel: "out/result.mp4" }], cost_usd: 0.02 });
		if (url.pathname === "/api/files/out/result.mp4") return new Response("video");
		return Response.json({ detail: "missing" }, { status: 404 });
	});
	try {
		const handle = await provider.uploadToModal(clip);
		await provider.runModal("modal/h3-video-extend/extend", { video: handle, prompt: "continue" }, "video", { resumeKey: "extend-test" });
		const submitted = requests.find((request) => request.path === "/api/jobs");
		expect(submitted?.body?.model_id).toBe("h3-video-extend");
		// The SOURCE clip, not a frame: the adapter takes the clip's last frame itself and stitches the clip's
		// audio to the new part (studio/video_extend.py). A frame leaves it nothing to stitch.
		expect(submitted?.body?.inputs).toMatchObject({ video: [{ rel: "clips/source.mp4" }] });
		expect(submitted?.body?.inputs).not.toHaveProperty("first_frame");
		// the frame is taken on the backend: nothing but the clip goes up
		expect(uploadCount).toBe(1);
		expect(last).not.toHaveBeenCalled();
	} finally {
		last.mockRestore();
	}
});


test("result download waits for Volume replication without another generation", async () => {
	let reads = 0;
	setFetch(async (input) => {
		const url = new URL(String(input));
		if (url.pathname === "/api/jobs/delayed") return Response.json({ id: "delayed", status: "done", outputs: [{ rel: "out/result.png" }] });
		if (url.pathname === "/api/files/out/result.png") {
			reads++;
			return reads < 3 ? Response.json({ detail: "not yet" }, { status: 404 }) : new Response("ready");
		}
		return Response.json({}, { status: 404 });
	});
	const destination = path.join(directory, "delayed.png");
	await provider.fetchModalResult("modal-result:delayed/0", destination);
	expect(fs.readFileSync(destination, "utf8")).toBe("ready");
	expect(reads).toBe(3);
	expect(requests.filter((request) => request.path === "/api/jobs" && request.method === "POST")).toHaveLength(0);
});


test("synthetic voice presets list, deduplicate preview work and serve the cached WAV", async () => {
	const id = "vd-english-female-adult-warm-calm";
	setFetch(async (input, init) => {
		const url = new URL(String(input));
		if (url.pathname === "/api/voice-presets" && !init?.method) return Response.json({ total: 1, items: [{ id, language: "english", sample_ready: false }] });
		if (url.pathname === `/api/voice-presets/${id}` && !init?.method) return Response.json({ id, sample_ready: true });
		if (url.pathname === `/api/voice-presets/${id}/sample` && init?.method === "POST") return Response.json({ cached: false, job: { id: "voice-preview", status: "queued" } });
		if (url.pathname === "/api/jobs/voice-preview") return Response.json({ id: "voice-preview", status: "done" });
		if (url.pathname === `/api/files/voice-presets/${id}/sample.wav`) return new Response("wav");
		return Response.json({ detail: "missing" }, { status: 404 });
	});
	const list = await provider.listModalVoicePresets("english");
	expect(list.total).toBe(1);
	expect(list.items[0].id).toBe(id);
	const started = await provider.makeModalVoicePresetSample(id);
	expect(started.job?.id).toBe("voice-preview");
	expect((await provider.getModalVoiceJob("voice-preview")).status).toBe("done");
	const file = await provider.fetchModalVoicePreset(id);
	expect(file.headers.get("Content-Type")).toBe("audio/wav");
	expect(await file.text()).toBe("wav");
	await expect(provider.makeModalVoicePresetSample("vd-invalid")).rejects.toThrow("Unknown synthetic VoiceDesign preset");
});

test("the picker receives every preset, including the second page", async () => {
	const rows = Array.from({ length: 120 }, (_, index) => ({ id: `vd-english-female-adult-warm-${index}`, sample_ready: true }));
	setFetch(async (input) => {
		const url = new URL(String(input));
		const offset = Number(url.searchParams.get("offset") ?? 0);
		return Response.json({ total: rows.length, items: rows.slice(offset, offset + 100) });
	});
	const list = await provider.listModalVoicePresets("english");
	expect(list.items).toHaveLength(120);
	expect(list.items[100].id).toBe(rows[100].id);
});

test("connect caches an existing recording once and never starts a generation", async () => {
	const id = "vd-russian-male-senior-deep-calm";
	const key = `made:modal/qwen3-tts|${id}`;
	let downloads = 0;
	setFetch(async (input, init) => {
		const url = new URL(String(input));
		if (url.pathname === "/api/voice-presets") return Response.json({ total: 2, items: [{ id, sample_ready: true }, { id: "vd-russian-male-adult-soft-calm", sample_ready: false }] });
		if (url.pathname === `/api/voice-presets/${id}`) return Response.json({ id, sample_ready: true });
		if (url.pathname === `/api/files/voice-presets/${id}/sample.wav`) {
			downloads++;
			return new Response(new Uint8Array(600), { headers: { "Content-Type": "audio/wav" } });
		}
		expect(init?.method).not.toBe("POST");
		return Response.json({ detail: "missing" }, { status: 404 });
	});
	await provider.syncModalVoicePresetSamples();
	expect(samples.hasMadeSample(key)).toBe(true);
	expect(downloads).toBe(1);
	await provider.syncModalVoicePresetSamples();
	expect(downloads).toBe(1);
	expect(requests.some((request) => request.path.endsWith("/sample") && request.method === "POST")).toBe(false);
});

test("a bundled recording is served as audio without a network request", async () => {
	const id = "vd-english-female-adult-warm-calm";
	fs.mkdirSync(voiceDesignDir, { recursive: true });
	fs.writeFileSync(path.join(voiceDesignDir, `${id}.m4a`), new Uint8Array(600));
	const route = await import("@/app/api/voice-sample/[id]/route");
	const response = await route.GET(new Request(`http://localhost/api/voice-sample/${encodeURIComponent(`vd:${id}`)}`, { headers: { host: "localhost" } }), { params: Promise.resolve({ id: `vd:${id}` }) });
	expect(response.status).toBe(200);
	expect(response.headers.get("Content-Type")).toBe("audio/mp4");
	expect((await response.arrayBuffer()).byteLength).toBe(600);
	expect(samples.hasMadeSample(`made:modal/qwen3-tts|${id}`)).toBe(true);
});

describe("money safety: one paid job for one request", () => {
	test("a second caller with the same resume key follows the job instead of buying a duplicate", async () => {
		polls = [{ status: "running", progress: 0.4 }, { status: "done", outputs: [{ rel: "out/result.png" }], cost_usd: 0.02 }];
		const first = provider.runModal("modal/h3-image-quick", { prompt: "same words" }, "image", { resumeKey: "dedupe-same-key" });
		await new Promise((resolve) => setTimeout(resolve, 60));
		const second = provider.runModal("modal/h3-image-quick", { prompt: "same words" }, "image", { resumeKey: "dedupe-same-key" });
		const [a, b] = await Promise.all([first, second]);
		expect(requests.filter((request) => request.path === "/api/jobs" && request.method === "POST")).toHaveLength(1);
		expect(a.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-local\/0$/);
		expect(b.images?.[0]?.url).toBe(a.images?.[0]?.url);
		expect(a.usd).toBe(0.02);
		const submitted = requests.find((request) => request.path === "/api/jobs");
		expect(submitted?.body?.meta).toMatchObject({ idempotencyKey: "dedupe-same-key" });
	});

	test("two surfaces sending the identical request share one submission", async () => {
		let releaseSubmit: (() => void) | undefined;
		const held = new Promise<void>((resolve) => { releaseSubmit = resolve; });
		polls = [{ status: "running" }, { status: "done", outputs: [{ rel: "out/result.png" }] }];
		setFetch(async (input, init) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			const body = parseBody(init?.body);
			requests.push({ path: url.pathname, method, ...(body ? { body } : {}) });
			if (url.pathname === "/api/jobs" && method === "POST") {
				await held;
				return Response.json({ id: "job-shared", status: "queued" });
			}
			if (url.pathname === "/api/jobs/job-shared") return Response.json(polls.length > 1 ? polls.shift() : polls[0]);
			if (url.pathname === "/api/jobs/job-shared/cancel") return Response.json({ ok: true });
			return Response.json({ detail: "missing" }, { status: 404 });
		});
		const first = provider.runModal("modal/h3-image-quick", { prompt: "identical" }, "image", { resumeKey: "surface-left" });
		await new Promise((resolve) => setTimeout(resolve, 10));
		const second = provider.runModal("modal/h3-image-quick", { prompt: "identical" }, "image", { resumeKey: "surface-right" });
		await new Promise((resolve) => setTimeout(resolve, 10));
		releaseSubmit?.();
		const [a, b] = await Promise.all([first, second]);
		expect(requests.filter((request) => request.path === "/api/jobs" && request.method === "POST")).toHaveLength(1);
		expect(a.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-shared\/0$/);
		expect(b.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:job-shared\/0$/);
	});

	test("a finished take does not answer a different browser job: «another take» still runs", async () => {
		polls = [{ status: "done", outputs: [{ rel: "out/result.png" }] }];
		await provider.runModal("modal/h3-image-quick", { prompt: "another take" }, "image", { resumeKey: "take-one" });
		await provider.runModal("modal/h3-image-quick", { prompt: "another take" }, "image", { resumeKey: "take-two" });
		expect(requests.filter((request) => request.path === "/api/jobs" && request.method === "POST")).toHaveLength(2);
	});

	test("a cancel that arrives as the job finishes keeps its paid result", async () => {
		polls = [{ status: "running", progress: 0.2 }];
		setFetch(async (input, init) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			requests.push({ path: url.pathname, method });
			if (url.pathname === "/api/jobs" && method === "POST") return Response.json({ id: "race-job", status: "queued" });
			if (url.pathname === "/api/jobs/race-job/cancel") return Response.json({ id: "race-job", status: "done", outputs: [{ rel: "out/race.png" }], cost_usd: 0.03 });
			if (url.pathname === "/api/jobs/race-job") return Response.json(polls[0]);
			if (url.pathname === "/api/files/out/race.png") return new Response("race-bytes");
			return Response.json({ detail: "missing" }, { status: 404 });
		});
		const abort = new AbortController();
		setTimeout(() => abort.abort(), 60);
		const answer = await provider.runModal("modal/h3-image-quick", { prompt: "race" }, "image", { signal: abort.signal, resumeKey: "cancel-race" });
		expect(answer.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:race-job\/0$/);
		// Retry with the same key returns the same paid result and submits nothing new.
		const again = await provider.runModal("modal/h3-image-quick", { prompt: "race" }, "image", { resumeKey: "cancel-race" });
		expect(again.images?.[0]?.url).toBe(answer.images?.[0]?.url);
		expect(requests.filter((request) => request.path === "/api/jobs" && request.method === "POST")).toHaveLength(1);
	});

	test("a job canceled on the server lets the retry start a fresh run", async () => {
		let posts = 0;
		setFetch(async (input, init) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			requests.push({ path: url.pathname, method });
			if (url.pathname === "/api/jobs" && method === "POST") {
				posts++;
				return Response.json({ id: posts === 1 ? "canceled-job" : "fresh-job", status: "queued" });
			}
			if (url.pathname === "/api/jobs/canceled-job") return Response.json({ id: "canceled-job", status: "canceled" });
			if (url.pathname === "/api/jobs/fresh-job") return Response.json({ id: "fresh-job", status: "done", outputs: [{ rel: "out/fresh.png" }] });
			return Response.json({ detail: "missing" }, { status: 404 });
		});
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "canceled" }, "image", { resumeKey: "canceled-remote" })).rejects.toThrow("Cancelled");
		const answer = await provider.runModal("modal/h3-image-quick", { prompt: "canceled" }, "image", { resumeKey: "canceled-remote" });
		expect(answer.images?.[0]?.url).toMatch(/^modal-result:[0-9a-f]{20}:fresh-job\/0$/);
		expect(posts).toBe(2);
	});

	test("an accepted image can wait in the queue longer than its execution limit", async () => {
		const stages: string[] = [];
		polls = [
			...Array.from({ length: 6 }, () => ({ status: "queued", stage: "Поднимаю GPU", progress: 0.01 })),
			{ status: "running", stage: "Generating", progress: 0.6 },
			{ status: "done", outputs: [{ rel: "out/result.png" }] },
		];
		const progress: number[] = [];
		const result = await provider.runModal("modal/h3-image-quick", { prompt: "queued batch" }, "image", {
			resumeKey: "queued-batch", timeoutSeconds: 0.12, onStatus: (s) => stages.push(s), onProgress: (v) => progress.push(v),
		});
		expect(result.images).toHaveLength(1);
		expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
		expect(stages).toContain("Queued on Modal");
		expect(progress).not.toContain(0.01);
	});

	test("the wait after CPU preparation does not consume the GPU execution allowance", async () => {
		const started = Date.now() / 1000 - 650;
		const timings = { weight_prep_started_at: started, weight_prep_seconds: 12, timeout_seconds: 900 };
		polls = [
			{ status: "running", ...timings, started_at: started, stage: "Model ready · starting GPU" },
			{ status: "running", ...timings, gpu_started_at: Date.now() / 1000, progress: 0.7, stage: "Generating" },
			{ status: "done", outputs: [{ rel: "out/result.png" }] },
		];
		const stages: string[] = [];
		const result = await provider.runModal("modal/h3-image-quick", { prompt: "cpu then gpu" }, "image", {
			resumeKey: "cpu-handoff-wait", timeoutSeconds: 10, onStatus: (s) => stages.push(s),
		});
		expect(result.images).toHaveLength(1);
		expect(stages).toContain("Generating");
		expect(requests.some((r) => r.path.endsWith("/cancel"))).toBe(false);
	});

	test("a busy controller retries one unchanged request and a real spend refusal stops immediately", async () => {
		const bodies: Array<BodyInit | null | undefined> = [];
		let busy = true;
		setFetch(async (input, init) => {
			const route = new URL(String(input)).pathname;
			if (route === "/api/jobs" && init?.method === "POST") {
				bodies.push(init.body);
				if (!busy) return Response.json({ detail: "Daily budget reached" }, { status: 429 });
				if (bodies.length < 3) return Response.json({ detail: "Busy" }, { status: 429, headers: { "Retry-After": "0", "X-Gaziyav-Controller": "busy" } });
				return Response.json({ id: "burst-job", status: "queued" });
			}
			return Response.json({ status: "done", outputs: [{ rel: "out/result.png" }] });
		});
		const options = { resumeKey: "busy-controller" };
		const result = await provider.runModal("modal/h3-image-quick", { prompt: "burst" }, "image", options);
		expect(result.images).toHaveLength(1);
		expect(bodies).toHaveLength(3);
		expect(new Set(bodies).size).toBe(1);
		busy = false;
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "blocked" }, "image", { resumeKey: "budget-refusal" })).rejects.toThrow("Daily budget reached");
		expect(bodies).toHaveLength(4);
	});

	test("a long queue follows the advertised worker deadline and an expired queue is stopped once", async () => {
		const created_at = Date.now() / 1000 - 800;
		polls = [
			{ status: "queued", created_at, timeout_seconds: 900 },
			{ status: "done", outputs: [{ rel: "out/result.png" }] },
		];
		const ok = await provider.runModal("modal/h3-image-quick", { prompt: "old queued" }, "image", { resumeKey: "worker-deadline" });
		expect(ok.images).toHaveLength(1);
		polls = [{ status: "queued", created_at, timeout_seconds: 300 }];
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "expired queue" }, "image", { resumeKey: "expired-queue" })).rejects.toThrow("queue time limit");
		expect(requests.filter((r) => r.path.endsWith("/cancel"))).toHaveLength(1);
	});

	test("only a recent authenticated job read for the same deployment and key substitutes for a probe", async () => {
		const connection = { baseUrl: "https://modal.test", studioKey: "test", source: "test" as const };
		await provider.runModal("modal/h3-image-quick", { prompt: "connection proof" }, "image", { resumeKey: "authenticated-proof" });
		let probes = 0;
		setFetch(async () => {
			probes++;
			return Response.json({ detail: "unauthorized" }, { status: 401 });
		});
		expect(await provider.probeModalConnection(connection)).toBeNull();
		expect(probes).toBe(0);
		expect(await provider.probeModalConnection({ ...connection, studioKey: "new-key" })).toBe("auth");
		expect(await provider.probeModalConnection({ ...connection, baseUrl: "https://second.modal.test" })).toBe("auth");
		expect(probes).toBe(2);
	});

	test("the hard timeout cancels the remote job instead of leaving it running", async () => {
		polls = [{ status: "running", progress: 0.1 }];
		let cancelled = false;
		setFetch(async (input, init) => {
			const url = new URL(String(input));
			const method = init?.method ?? "GET";
			requests.push({ path: url.pathname, method });
			if (url.pathname === "/api/jobs" && method === "POST") return Response.json({ id: "slow-job", status: "queued" });
			if (url.pathname === "/api/jobs/slow-job/cancel") { cancelled = true; return Response.json({ id: "slow-job", status: "canceled" }); }
			if (url.pathname === "/api/jobs/slow-job") return Response.json(polls[0]);
			return Response.json({ detail: "missing" }, { status: 404 });
		});
		await expect(provider.runModal("modal/h3-image-quick", { prompt: "slow" }, "image", { resumeKey: "timeout-test", timeoutSeconds: 0.1 })).rejects.toThrow("time limit");
		expect(cancelled).toBe(true);
	});
});

test("a batch shares its reference upload when one of the callers stops", async () => {
	const clip = path.join(directory, "shared-reference.mp4");
	fs.writeFileSync(clip, "reference");
	const received = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let uploads = 0;
	setFetch(async (_input, init) => {
		uploads++;
		received.resolve();
		const signal = init?.signal;
		const stop = () => { throw new DOMException("Stopped", "AbortError"); };
		if (signal) {
			signal.throwIfAborted();
			const interrupted = Promise.withResolvers<void>();
			const onAbort = () => interrupted.resolve();
			signal.addEventListener("abort", onAbort, { once: true });
			try { await Promise.race([finish.promise, interrupted.promise.then(stop)]); }
			finally { signal.removeEventListener("abort", onAbort); }
		} else await finish.promise;
		return Response.json({ rel: "clips/shared-reference.mp4", kind: "video" });
	});
	const stop = new AbortController();
	const stopped = provider.uploadToModal(clip, stop.signal);
	const second = provider.uploadToModal(clip);
	await received.promise;
	stop.abort();
	await expect(stopped).rejects.toThrow("Cancelled");
	finish.resolve();
	expect(await second).toBe("modal-file:clips/shared-reference.mp4");
	expect(uploads).toBe(1);
});

test("the same local file keeps one Modal handle across uploads (a retry never sends it again)", async () => {
	const clip = path.join(directory, "stable-source.mp4");
	fs.writeFileSync(clip, "video-bytes");
	let uploads = 0;
	setFetch(async (input, init) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		requests.push({ path: url.pathname, method });
		if (url.pathname === "/api/upload" && method === "POST") {
			uploads++;
			return Response.json({ rel: `clips/stable-${uploads}.mp4`, kind: "video", name: "stable-source.mp4" });
		}
		return Response.json({ detail: "missing" }, { status: 404 });
	});
	const first = await provider.uploadToModal(clip);
	const second = await provider.uploadToModal(clip);
	expect(second).toBe(first);
	expect(first).toBe("modal-file:clips/stable-1.mp4");
	expect(uploads).toBe(1);
	// A changed file is a new handle: its bytes in the job must be the new ones.
	const later = new Date(Date.now() + 2000);
	fs.utimesSync(clip, later, later);
	const third = await provider.uploadToModal(clip);
	expect(third).toBe("modal-file:clips/stable-2.mp4");
	expect(uploads).toBe(2);
});

test("managed results ACK only a complete durable copy and stay readable after Modal expiry", async () => {
	const assets = [{ rel: "out/staged/first.png", bytes: 5 }, { rel: "out/staged/second.png", bytes: 6 }];
	let requestSecond!: () => void;
	let releaseSecond!: () => void;
	let recordReceipt!: (body: unknown) => void;
	let releaseReceipt!: () => void;
	const secondRequested = new Promise<void>((resolve) => { requestSecond = resolve; });
	const secondReady = new Promise<void>((resolve) => { releaseSecond = resolve; });
	const receipt = new Promise<unknown>((resolve) => { recordReceipt = resolve; });
	const receiptResponse = new Promise<void>((resolve) => { releaseReceipt = resolve; });
	const downloads: string[] = [];
	let resultRetries = 0;
	setFetch(async (input, init) => {
		const pathname = new URL(String(input)).pathname;
		if (pathname === "/api/jobs") return Response.json({ id: "staged", status: "queued" });
		if (pathname === "/api/jobs/staged") {
			return Response.json({ id: "staged", status: "done", result_retention_policy: 1, outputs: assets });
		}
		if (pathname === "/api/jobs/staged/result-receipt") {
			recordReceipt(parseBody(init?.body));
			await receiptResponse;
			return Response.json({ received_at: 1, expires_at: 2 });
		}
		downloads.push(pathname);
		if (pathname.endsWith("/first.png") && ++resultRetries <= 2) {
			if (resultRetries === 1) throw new TypeError("fetch failed");
			return Response.json({ detail: "Temporarily unavailable" }, { status: 503 });
		}
		if (pathname.endsWith("/second.png")) {
			requestSecond();
			await secondReady;
			return new Response("second");
		}
		return new Response("first");
	});
	try {
		const answer = await provider.runModal("modal/h3-image-quick", { prompt: "managed retention" }, "image", { resumeKey: "staged-test" });
		await secondRequested;
		let acknowledged = false;
		void receipt.then(() => { acknowledged = true; });
		await new Promise((resolve) => setTimeout(resolve, 15));
		expect(acknowledged).toBe(false);

		releaseSecond();
		const first = path.join(directory, "first-local.png");
		await provider.fetchModalResult(answer.images?.[0]?.url, first);
		expect(fs.readFileSync(first, "utf8")).toBe("first");
		expect(await receipt).toEqual({ outputs: assets });
		// The ACK response is still blocked. Both outputs are already recoverable locally.
		const second = path.join(directory, "second-local.png");
		await provider.fetchModalResult(answer.images?.[1]?.url, second);
		expect(fs.readFileSync(second, "utf8")).toBe("second");
		expect(downloads).toEqual(["/api/files/out/staged/first.png", "/api/files/out/staged/first.png", "/api/files/out/staged/first.png", "/api/files/out/staged/second.png"]);

		releaseReceipt();
		setFetch(async () => Response.json({ detail: "expired" }, { status: 410 }));
		const recovered = path.join(directory, "recovered-managed.png");
		await provider.fetchModalResult(answer.images?.[0]?.url, recovered);
		expect(fs.readFileSync(recovered, "utf8")).toBe("first");
	} finally {
		releaseSecond();
		releaseReceipt();
	}
});

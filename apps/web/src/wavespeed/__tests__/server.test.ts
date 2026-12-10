import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { provider } from "@/ai/provider";
import { GET as servicesGet, POST as servicesPost } from "@/app/api/services/[[...path]]/route";
import { POST as cloudPost } from "@/app/api/cloud/[...path]/route";
import { startCardVariant, type CardVariantPurchase } from "@/cloud/card-variant";
import { estimate, generate, job, models, status } from "@/cloud/server";
import { modalProvider } from "@/modal/provider";
import { pendingCanvasVariant, withCanvasVariant } from "@/nodes/run/cloud-variant";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import { checkWavespeedKey, runWavespeed, uploadToWavespeed, wavespeedAccountMark, wavespeedHasAttempt, wavespeedPrice } from "../server";

const secret = "isolated-test-key";
const model = "wavespeed-ai/z-image/turbo";
const output = "https://files.example/output.png";
const response = (data: unknown) => Response.json({ code: 200, data });

let home: string;
let fake: ReturnType<typeof Bun.serve>;
let handle: (request: Request) => Response | Promise<Response>;
let previous: Record<string, string | undefined>;
const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "STUDIO_FAKE_NET", "STUDIO_TEST_WS_LIMIT", "STUDIO_TEST_WS_QUEUE_LIMIT"];

beforeEach(() => {
	previous = Object.fromEntries(envKeys.map((name) => [name, process.env[name]]));
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-wavespeed-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	process.env.STUDIO_TEST_WS_LIMIT = "600";
	handle = () => new Response("unexpected network call", { status: 500 });
	fake = Bun.serve({ port: 0, fetch: (request) => handle(request) });
	process.env.STUDIO_FAKE_NET = fake.url.href;
	setServiceKeysForTests({ wavespeed: secret });
});

afterEach(() => {
	setServiceKeysForTests(null);
	fake.stop(true);
	fs.rmSync(home, { recursive: true, force: true });
	for (const name of envKeys) {
		if (previous[name] === undefined) delete process.env[name];
		else process.env[name] = previous[name];
	}
});

test("only an explicit WaveSpeed selection switches away from Modal", async () => {
	handle = () => response({ id: "image-1", status: "completed", outputs: [output] });
	expect(provider("modal")).toBe(modalProvider);
	expect(provider("own")).toBe(modalProvider);
	expect(provider("kie")).toBe(modalProvider);
	expect(provider(undefined)).toBe(modalProvider);
	expect(await provider("wavespeed").run(model, { prompt: "cloud" }, "image", { resumeKey: "image-job" }))
		.toEqual({ images: [{ url: output }], job: "image-1", account: wavespeedAccountMark()! });
});

test("valid credentials read credits without inventing a separate amount due", async () => {
	handle = (request) => {
		expect(request.method).toBe("GET");
		expect(new URL(request.url).pathname).toBe("/api.wavespeed.ai/api/v3/balance");
		expect(request.headers.get("authorization")).toBe(`Bearer ${secret}`);
		return response({ balance: 0 });
	};
	expect(await checkWavespeedKey()).toEqual({ ok: true, balance: 0, amountDue: null });
	handle = () => Response.json({ message: "Invalid key" }, { status: 401 });
	expect(await checkWavespeedKey(secret)).toMatchObject({ ok: false, status: 401 });
	handle = () => response({});
	expect(await checkWavespeedKey()).toMatchObject({ ok: false, error: expect.stringContaining("valid balance") });
});

test("WaveSpeed verifies replacement credentials without changing the saved account", async () => {
	const headers = { host: "127.0.0.1", "x-studio": "1", "content-type": "application/json" };
	const context = { params: Promise.resolve({ path: ["wavespeed-account"] }) };
	const url = "http://127.0.0.1/api/services/wavespeed-account";
	const seen: string[] = [];
	handle = (request) => {
		expect(request.method).toBe("GET");
		expect(new URL(request.url).pathname).toEndWith("/balance");
		const authorization = request.headers.get("authorization");
		seen.push(authorization ?? "");
		return authorization === `Bearer ${secret}` ? response({ balance: 7.125 }) : new Response(null, { status: 401 });
	};
	const previous = await servicesGet(new Request(url, { headers }), context);
	expect(await previous.json()).toEqual({ balance: 7.125 });
	const replacement = await servicesPost(new Request(url, { method: "POST", headers, body: JSON.stringify({ key: "invalid-test-candidate" }) }), context);
	expect(replacement.status).toBe(400);
	expect(await replacement.json()).toMatchObject({ error: expect.stringContaining("WaveSpeed (401)") });
	const current = await servicesGet(new Request(url, { headers }), context);
	expect(await current.json()).toEqual({ balance: 7.125 });
	expect(seen).toEqual([`Bearer ${secret}`, "Bearer invalid-test-candidate", `Bearer ${secret}`]);
});

test("same paid attempt submits once and retries only the documented result GET", async () => {
	const posts: string[] = [];
	const reads: string[] = [];
	handle = (request) => {
		const pathname = new URL(request.url).pathname;
		if (request.method === "POST") {
			posts.push(pathname);
			return response({ id: "paid", status: "created" });
		}
		reads.push(pathname);
		if (reads.length === 1) return new Response("rate limit", { status: 429, headers: { "Retry-After": "0" } });
		return response({ id: "paid", status: "completed", outputs: [output] });
	};
	const options = { resumeKey: "same-attempt" };
	const first = runWavespeed(model, { prompt: "cloud" }, options);
	const second = runWavespeed(model, { prompt: "cloud" }, options);
	const expected = { job: "paid", urls: [output], account: wavespeedAccountMark()! };
	expect(await first).toEqual(expected);
	expect(await second).toEqual(expected);
	expect(await runWavespeed(model, { prompt: "cloud" }, options)).toEqual(expected);
	expect(posts).toEqual([`/api.wavespeed.ai/api/v3/${model}`]);
	expect(reads).toHaveLength(2);
	expect(reads.every((pathname) => pathname.endsWith("/predictions/paid/result"))).toBe(true);
});

test("resume-only with no WaveSpeed journal is rejected inside the adapter before any network request", async () => {
	let requests = 0;
	handle = () => { requests++; return new Response(null, { status: 500 }); };
	await expect(runWavespeed(model, { prompt: "cloud" }, { resumeOnly: true, resumeKey: "missing" })).rejects.toThrow("Nothing new was submitted");
	expect(wavespeedHasAttempt(model, "missing")).toBe(false);
	expect(requests).toBe(0);
});

test("a server error at submission never creates a replacement on Retry", async () => {
	let posts = 0;
	handle = () => {
		posts++;
		return new Response("gateway", { status: 503 });
	};
	const options = { resumeKey: "lost" };
	await expect(runWavespeed(model, { prompt: "cloud" }, options)).rejects.toThrow("may have accepted");
	await expect(runWavespeed(model, { prompt: "cloud" }, options)).rejects.toThrow("unconfirmed");
	expect(posts).toBe(1);
	const directory = path.join(home, "wavespeed-attempts");
	const stored = fs.readFileSync(path.join(directory, fs.readdirSync(directory)[0]), "utf8");
	expect(stored).not.toContain(secret);
	expect(stored).not.toContain("cloud");
});

test("a lost result poll keeps the ID and never posts again", async () => {
	let posts = 0;
	const jobs: string[] = [];
	handle = (request) => {
		if (request.method === "POST") {
			posts++;
			return response({ id: "paid", status: "created" });
		}
		jobs.push(new URL(request.url).pathname);
		return new Response("rate limit", { status: 429, headers: { "Retry-After": "1" } });
	};
	const options = { resumeKey: "queued" };
	await expect(runWavespeed(model, { prompt: "cloud" }, options)).rejects.toThrow("same prediction");
	await expect(runWavespeed(model, { prompt: "cloud" }, options)).rejects.toThrow("same prediction");
	expect(jobs).toHaveLength(1);
	await Bun.sleep(1050);
	handle = (request) => {
		expect(request.method).toBe("GET");
		jobs.push(new URL(request.url).pathname);
		return response({ id: "paid", status: "completed", outputs: [output] });
	};
	expect(await runWavespeed(model, { prompt: "cloud" }, options)).toEqual({ job: "paid", urls: [output], account: wavespeedAccountMark()! });
	expect(posts).toBe(1);
	expect(jobs).toHaveLength(2);
});

test("a long queue does not use up the processing allowance and polls faster when processing begins", async () => {
	process.env.STUDIO_TEST_WS_LIMIT = "180";
	process.env.STUDIO_TEST_WS_QUEUE_LIMIT = "650";
	const stages: string[] = [];
	const reads: number[] = [];
	let submits = 0;
	handle = async (request) => {
		if (request.method === "POST") {
			submits++;
			return response({ id: "slow-queue", status: "created" });
		}
		reads.push(performance.now());
		expect(new URL(request.url).pathname).toEndWith("/predictions/slow-queue/result");
		if (reads.length === 1) {
			await Bun.sleep(220);
			return response({ status: "created" });
		}
		if (reads.length === 2) return response({ status: "processing" });
		return response({ status: "completed", outputs: [output] });
	};
	expect(await runWavespeed(model, { prompt: "wait in queue" }, { resumeKey: "slow-queue", onStatus: (stage) => stages.push(stage) })).toEqual({ job: "slow-queue", urls: [output], account: wavespeedAccountMark()! });
	expect(stages).toEqual(["Submitting to WaveSpeed", "Waiting in the WaveSpeed queue", "Generating on WaveSpeed"]);
	expect(submits).toBe(1);
	expect(reads).toHaveLength(3);
	expect(reads[1] - reads[0]).toBeGreaterThan(244);
	expect(reads[2] - reads[1]).toBeGreaterThanOrEqual(10);
});

test("queue wait stays bounded and a new watch resumes the same accepted prediction", async () => {
	process.env.STUDIO_TEST_WS_QUEUE_LIMIT = "130";
	let complete = false;
	let submits = 0;
	let reads = 0;
	handle = (request) => {
		if (request.method === "POST") {
			submits++;
			return response({ id: "still-queued", status: "created" });
		}
		reads++;
		expect(new URL(request.url).pathname).toEndWith("/predictions/still-queued/result");
		return response(complete ? { status: "completed", outputs: [output] } : { status: "created" });
	};
	const options = { resumeKey: "still-queued" };
	await expect(runWavespeed(model, { prompt: "queue" }, options)).rejects.toThrow("may still be in the queue");
	expect(reads).toBeGreaterThan(1);
	complete = true;
	expect(await runWavespeed(model, { prompt: "queue" }, { ...options, resumeOnly: true })).toEqual({ job: "still-queued", urls: [output], account: wavespeedAccountMark()! });
	expect(submits).toBe(1);
});

test("the accepted prediction and a dated Retry-After survive a server restart", async () => {
	let posts = 0;
	let reads = 0;
	const retryAfter = new Date(Date.now() + 20_000).toUTCString();
	handle = (request) => {
		if (request.method === "POST") {
			posts++;
			return response({ id: "restart-rate-limit", status: "created" });
		}
		reads++;
		expect(new URL(request.url).pathname).toEndWith("/predictions/restart-rate-limit/result");
		return reads === 1 ? new Response(null, { status: 429, headers: { "Retry-After": retryAfter } }) : response({ status: "completed", outputs: [output] });
	};
	await expect(runWavespeed(model, { prompt: "restart" }, { resumeKey: "restart-rate-limit" })).rejects.toThrow("same prediction");
	await expect(runWavespeed(model, { prompt: "another request" }, { resumeKey: "not-yet-submitted" })).rejects.toThrow("Nothing new was submitted");
	expect(wavespeedHasAttempt(model, "not-yet-submitted")).toBe(false);
	const worker = `
		import { setServiceKeysForTests } from '@/studio/server/providers/services';
		import { runWavespeed } from '@/wavespeed/server';
		setServiceKeysForTests({ wavespeed: ${JSON.stringify(secret)} });
		const check = () => runWavespeed(${JSON.stringify(model)}, { prompt: 'restart' }, { resumeKey: 'restart-rate-limit', resumeOnly: true });
		try { await check(); throw new Error('polled before Retry-After'); }
		catch (error) { if (!String(error).includes('same prediction')) throw error; }
		const clock = Date.now;
		Date.now = () => clock() + 23_000;
		console.log(JSON.stringify(await check()));
	`;
	const child = Bun.spawn([process.execPath, "-e", worker], {
		env: { ...process.env, LIPSYNC_HOME: home, STUDIO_TEST: "1", STUDIO_FAKE_NET: fake.url.href, STUDIO_TEST_WS_LIMIT: "600" },
		stdout: "pipe", stderr: "pipe",
	});
	const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect(stderr).toBe("");
	expect(status).toBe(0);
	expect(JSON.parse(stdout)).toEqual({ job: "restart-rate-limit", urls: [output], account: wavespeedAccountMark()! });
	expect({ posts, reads }).toEqual({ posts: 1, reads: 2 });
});

test("local abort during a paid POST preserves its eventual ID and never claims remote cancellation", async () => {
	const controller = new AbortController();
	let posts = 0;
	let release!: () => void;
	let requested!: () => void;
	const gate = new Promise<void>((resolve) => { release = resolve; });
	const sent = new Promise<void>((resolve) => { requested = resolve; });
	handle = async (request) => {
		if (request.method === "POST") {
			posts++;
			requested();
			await gate;
			return response({ id: "already-accepted", status: "created" });
		}
		expect(request.method).toBe("GET");
		return response({ id: "already-accepted", status: "completed", outputs: [output] });
	};
	const options = { resumeKey: "abort-after-send" };
	const waiting = runWavespeed(model, { prompt: "cloud" }, { ...options, signal: controller.signal });
	await sent;
	controller.abort();
	await expect(waiting).rejects.toThrow("may still run or be charged");
	release();
	const acceptances: string[] = [];
	expect(await runWavespeed(model, { prompt: "cloud" }, { ...options, onSubmitted: (job) => {
		acceptances.push(job.requestId);
		expect(job.cancelUrl).toBe("");
	} })).toEqual({ job: "already-accepted", urls: [output], account: wavespeedAccountMark()! });
	expect(posts).toBe(1);
	expect(acceptances).toEqual(["already-accepted"]);
});

test("upload tickets keep provider authorization off opaque storage URLs", async () => {
	const file = path.join(home, "example.png");
	fs.writeFileSync(file, "image-bytes");
	const calls: string[] = [];
	handle = async (request) => {
		const pathname = new URL(request.url).pathname;
		calls.push(pathname);
		if (request.method === "POST") {
			expect(request.headers.get("authorization")).toBe(`Bearer ${secret}`);
			expect(await request.json()).toMatchObject({ size: 11, filename: "gaziyav.png" });
			return response({ download_url: output, upload: { method: "PUT", url: "https://storage.example/signed", headers: { "x-ticket": "opaque" } } });
		}
		expect(request.method).toBe("PUT");
		expect(request.headers.get("authorization")).toBe(null);
		expect(request.headers.get("x-ticket")).toBe("opaque");
		expect(await request.text()).toBe("image-bytes");
		return new Response(null, { status: 204 });
	};
	expect(await uploadToWavespeed(file)).toBe(output);
	expect(calls).toEqual(["/api.wavespeed.ai/api/v3/media/uploads", "/storage.example/signed"]);
});

test("pricing sends the documented input field and preserves a zero discounted quote", async () => {
	handle = async (request) => {
		expect(request.method).toBe("POST");
		expect(new URL(request.url).pathname).toBe("/api.wavespeed.ai/api/v3/model/price");
		expect(await request.json()).toEqual({ model_id: model, input: { prompt: "cloud" } });
		return response({ price: 1, discounted_price: 0 });
	};
	expect(await wavespeedPrice(model, { prompt: "cloud" })).toEqual({ payable: 0, list: 1 });
});

test("a key change invalidates the quote and prevents a new paid submission", async () => {
	const expectedAccount = wavespeedAccountMark()!;
	const input = { prompt: "cloud" };
	const file = path.join(home, "reference.png");
	fs.writeFileSync(file, "image-bytes");
	const paths: string[] = [];
	handle = (request) => {
		paths.push(new URL(request.url).pathname);
		expect(request.headers.get("authorization")).toBe(`Bearer ${secret}`);
		return response({ price: 0.25 });
	};
	expect(await wavespeedPrice(model, input, undefined, expectedAccount)).toEqual({ payable: 0.25, list: 0.25 });
	setServiceKeysForTests({ wavespeed: "changed-test-key" });
	await expect(uploadToWavespeed(file, undefined, expectedAccount)).rejects.toThrow("API key changed");
	await expect(wavespeedPrice(model, input, undefined, expectedAccount)).rejects.toThrow("API key changed");
	await expect(runWavespeed(model, input, { expectedAccount, resumeKey: "new-paid-attempt" })).rejects.toThrow("API key changed");
	expect(wavespeedHasAttempt(model, "new-paid-attempt")).toBe(false);
	expect(paths).toEqual(["/api.wavespeed.ai/api/v3/model/price"]);
});

test("an existing paid prediction resumes with GET only after key rotation", async () => {
	const expectedAccount = wavespeedAccountMark()!;
	const options = { expectedAccount, resumeKey: "already-submitted" };
	const input = { prompt: "cloud" };
	let submits = 0;
	handle = (request) => {
		if (request.method === "POST") {
			submits++;
			return response({ id: "paid-before-rotation", status: "created" });
		}
		return new Response("temporarily unavailable", { status: 429, headers: { "Retry-After": "1" } });
	};
	await expect(runWavespeed(model, input, options)).rejects.toThrow("same prediction");
	setServiceKeysForTests({ wavespeed: "rotated-test-key" });
	await expect(runWavespeed(model, input, options)).rejects.toThrow("same prediction");
	await Bun.sleep(1050);
	handle = (request) => {
		expect(request.method).toBe("GET");
		expect(request.headers.get("authorization")).toBe("Bearer rotated-test-key");
		expect(new URL(request.url).pathname).toEndWith("/predictions/paid-before-rotation/result");
		return response({ id: "paid-before-rotation", status: "completed", outputs: [output] });
	};
	expect(await runWavespeed(model, input, options)).toEqual({ job: "paid-before-rotation", urls: [output], account: expectedAccount });
	expect(submits).toBe(1);
});

test("WaveSpeed cloud takes survive restart, separate accounts, and send a distinct seed only for a new result", async () => {
	const paid: Array<{ seed?: number }> = [];
	let completed = 0;
	handle = async (request) => {
		const pathname = new URL(request.url).pathname;
		if (pathname.endsWith("/models")) return response([{ model_id: model, name: "QA Z Image", type: "text-to-image", base_price: .05, unit: "image", api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" }, seed: { type: "integer", minimum: 0, maximum: 2147483647 } }, required: ["prompt"] } }] } }]);
		if (pathname.endsWith("/model/price")) return response({ price: .05 });
		if (request.method === "POST" && pathname.endsWith(`/${model}`)) {
			paid.push(await request.json() as { seed?: number });
			return response({ id: `paid-${paid.length}`, status: "created" });
		}
		if (/predictions\/paid-\d+\/result$/.test(pathname)) {
			completed++;
			return response({ status: "completed", outputs: [output] });
		}
		if (pathname.endsWith("/output.png")) return new Response("isolated mock image", { headers: { "Content-Type": "image/png" } });
		return new Response(null, { status: 404 });
	};
	const input = { backend: "wavespeed" as const, model, kind: "image" as const, prompt: "original and intentional new take" };
	const scope = 'scope-a';
	const untilComplete = async (id: string) => {
		for (let i = 0; i < 100 && job(id).state !== "succeeded"; i++) await Bun.sleep(15);
		expect(job(id).state).toBe("succeeded");
	};
	const first = await generate(input, .05, { scope });
	await untilComplete(first.jobId);
	const jobs = (globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>;
	jobs.delete(first.jobId);
	expect(await generate(input, undefined, { scope })).toMatchObject({ jobId: first.jobId, same: { state: "succeeded" } });
	const variant = await generate(input, .05, { scope, again: true });
	await untilComplete(variant.jobId);
	expect(variant.jobId).not.toBe(first.jobId);
	expect(paid).toHaveLength(2);
	expect(paid[0].seed).toBeNumber();
	expect(paid[1].seed).not.toBe(paid[0].seed);
	expect(completed).toBe(2);
	setServiceKeysForTests({ wavespeed: "scoped-no-retry-test" });
	await expect(generate(input, .05, { scope, retry: true, take: variant.take })).rejects.toThrow("Retry did not submit a new request");
	expect(paid).toHaveLength(2);
	const otherAccount = await generate(input, .05, { scope });
	await untilComplete(otherAccount.jobId);
	expect(otherAccount.jobId).not.toBe(first.jobId);
	expect(paid).toHaveLength(3);
});


test("card variant recovers a lost generate reply across reload, pinned to its source and account", async () => {
	const posts: string[] = [];
	const seeds: number[] = [];
	handle = async request => {
		const path = new URL(request.url).pathname;
		if (path.endsWith("/models")) return response([{ model_id: model, name: "Test", type: "text-to-image", base_price: .05, unit: "image", api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" }, seed: { type: "integer" } }, required: ["prompt"] } }] } }]);
		if (path.endsWith("/model/price")) return response({ price: .05 });
		if (request.method === "POST" && path.endsWith("/" + model)) {
			posts.push(path);
			seeds.push((await request.json()).seed);
			return response({ id: "paid-" + posts.length, status: "completed", outputs: [output] });
		}
		if (path.endsWith("/output.png")) return new Response("image");
		return new Response(null, { status: 404 });
	};
	const input = { backend: "wavespeed", model, kind: "image", prompt: "card variant" };
	const route = async (endpoint: string, body: unknown) => {
		const reply = await cloudPost(new Request("http://127.0.0.1/api/cloud/" + endpoint, {
			method: "POST", headers: { host: "127.0.0.1", "x-studio": "1", "Content-Type": "application/json" }, body: JSON.stringify(body),
		}), { params: Promise.resolve({ path: [endpoint] }) });
		const value = await reply.json();
		if (!reply.ok || value.error) throw Error(value.error);
		return value;
	};
	const source = { id: "source-a", projectId: "project-a", backend: "wavespeed" };
	let disk: Record<string, string> = {};
	const storage = () => ({
		getItem: (key: string) => disk[key] ?? null,
		setItem: (key: string, value: string) => { disk[key] = value; },
		removeItem: (key: string) => { delete disk[key]; },
	});
	let approvals = 0;
	const approve = async () => {
		const q = await route("estimate-variant", input);
		approvals++;
		return { allowed: q.cost, variantAccount: q.account };
	};
	const submit = (purchase: CardVariantPurchase) => route("generate", { ...input, ...purchase, again: true, scope: source.projectId });
	let accepted = "";
	await expect(startCardVariant(source, approve, async p => {
		accepted = (await submit(p)).jobId;
		throw Error("lost reply");
	}, storage())).rejects.toThrow("lost reply");
	for (let i = 0; i < 100 && job(accepted).state !== "succeeded"; i++) await Bun.sleep(15);
	expect(job(accepted).state).toBe("succeeded");
	disk = JSON.parse(JSON.stringify(disk));
	((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>).delete(accepted);
	setServiceKeysForTests({ wavespeed: "rotated" });
	await expect(startCardVariant(source, approve, submit, storage())).rejects.toThrow("different connection");
	expect(posts).toHaveLength(1);
	for (const other of [{ ...source, id: "other" }, { ...source, projectId: "other" }]) {
		const ask = async () => undefined;
		expect(await startCardVariant(other, ask, () => { throw Error("unexpected submit"); }, storage())).toBeUndefined();
	}
	setServiceKeysForTests({ wavespeed: secret });
	expect((await startCardVariant(source, approve, submit, storage())).jobId).toBe(accepted);
	expect(posts).toHaveLength(1);
	expect(approvals).toBe(1);
	expect(disk).toEqual({});
	const next = await startCardVariant(source, approve, submit, storage());
	expect(next.jobId).not.toBe(accepted);
	for (let i = 0; i < 100 && job(next.jobId).state !== "succeeded"; i++) await Bun.sleep(15);
	expect(posts).toHaveLength(2);
	expect(seeds[0]).not.toBe(seeds[1]);
});

test("editor prices actual reference media and blocks added charges before submitting", async () => {
	const video = "wavespeed-ai/test/reference-video";
	const clip = "https://files.example/reference.mp4";
	let submitted = 0;
	let pricedWithClip = 0;
	let rotateAtQuote = false;
	handle = async (request) => {
		const pathname = new URL(request.url).pathname;
		if (pathname.endsWith("/models")) return response([{ model_id: video, name: "Test reference video", type: "reference-to-video", base_price: 0.05, unit: "second", api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" }, duration: { type: "integer", default: 5 }, reference_videos: { type: "array", items: { type: "string" } } }, required: ["prompt", "reference_videos"] } }] } }]);
		if (pathname.endsWith("/model/price")) {
			const { input } = await request.json() as { input: Record<string, unknown> };
			const hasFile = Array.isArray(input.reference_videos) && input.reference_videos[0] === clip;
			if (hasFile) pricedWithClip++;
			if (rotateAtQuote) setServiceKeysForTests({ wavespeed: "another-fake-account" });
			const price = hasFile ? 0.45 : 0.25;
			return response({ price, discounted_price: price });
		}
		if (pathname.endsWith(`/${video}`)) {
			submitted++;
			const payload = await request.json();
			expect(payload).toMatchObject({ reference_videos: [clip] });
			return response({ id: "paid-video", status: "completed", outputs: ["https://files.example/result.mp4"], cost: 0.45 });
		}
		if (pathname.endsWith("/result.mp4")) return new Response("video", { headers: { "Content-Type": "video/mp4" } });
		return new Response("unexpected", { status: 500 });
	};
	const options = { once: true, scope: "our-project" };
	const input = { backend: "wavespeed" as const, kind: "video" as const, mode: "reference" as const, model: video, prompt: "A bird in flight", reference_video_duration_seconds: 4 };
	expect(await models("video", "all", undefined, "wavespeed", true)).toMatchObject({ service: "wavespeed", models: [{ id: video, default: true }] });
	expect(await estimate(input)).toEqual({ cost: 0.25, exact: false });
	const full = { ...input, video_asset_ids: [clip] };
	expect(await estimate(full)).toEqual({ cost: 0.45, exact: true });
	await expect(generate(full, 0.25, options)).rejects.toThrow("Nothing was submitted");
	await expect(generate(full, undefined, options)).rejects.toThrow("Confirm the WaveSpeed quote");
	expect(submitted).toBe(0);
	const confirmed = await generate(full, 0.45, options);
	expect(confirmed).toMatchObject({ backend: "wavespeed", cost: 0.45 });
	for (let retries = 0; retries < 50 && job(confirmed.jobId).state !== "succeeded"; retries++) await Bun.sleep(10);
	expect(job(confirmed.jobId)).toMatchObject({ backend: "wavespeed", state: "succeeded", cost: 0.45 });
	expect((await generate(full, 0.45, options)).jobId).toBe(confirmed.jobId);
	expect(submitted).toBe(1);
	expect(pricedWithClip).toBe(1);
	rotateAtQuote = true;
	await expect(generate({ ...full, prompt: "Another preview" }, 0.45, options)).rejects.toThrow("The WaveSpeed key changed");
	expect(submitted).toBe(1);
});

test("a WaveSpeed approval expires if the account changes before submitting", async () => {
	const input = { backend: "wavespeed", model, kind: "image", prompt: "awaiting user approval" };
	const request = (action: string, body: object) => cloudPost(new Request(`http://127.0.0.1/api/cloud/${action}`, {
		method: "POST",
		headers: { host: "127.0.0.1", "x-studio": "1", "Content-Type": "application/json" },
		body: JSON.stringify(body),
	}), { params: Promise.resolve({ path: [action] }) });
	let submissions = 0;
	handle = (req) => {
		const pathname = new URL(req.url).pathname;
		if (pathname.endsWith("/models")) return response([{
			model_id: model, name: "QA account-bound image", type: "text-to-image", base_price: 0.05, unit: "image",
			api_schema: { api_schemas: [{ request_schema: { properties: { prompt: { type: "string" } }, required: ["prompt"] } }] },
		}]);
		if (pathname.endsWith("/model/price")) return response({ price: 0.05 });
		if (req.method === "POST" && pathname.endsWith(`/${model}`)) submissions++;
		return new Response(null, { status: 500 });
	};
	await models("image", undefined, undefined, "wavespeed", true);
	const price = await request("estimate-variant", input);
	expect(price.ok).toBe(true);
	const quote = await price.json() as { account: string; cost: number };
	expect(quote).toMatchObject({ cost: 0.05, exact: true, account: wavespeedAccountMark() });
	setServiceKeysForTests({ wavespeed: "different-test-account" });
	const submitted = await request("generate", { ...input, allowed: quote.cost, approvalAccount: quote.account });
	expect(submitted.status).toBe(400);
	expect(await submitted.json()).toMatchObject({ error: "The WaveSpeed account changed. Check the price before submitting." });
	expect(submissions).toBe(0);
});

test("Canvas can resume an interrupted explicit WaveSpeed take across a restart with no quote or new inference", async () => {
	const input = { backend: "wavespeed" as const, model, kind: "image" as const, prompt: "interrupted explicit take" };
	const scope = "canvas-recovery";
	let paid = 0;
	let quotes = 0;
	let reachable = false;
	let pricingAvailable = true;
	handle = (request) => {
		const pathname = new URL(request.url).pathname;
		if (pathname.endsWith("/models")) return response([{
			model_id: model, name: "QA canvas image", type: "text-to-image", base_price: 0.05, unit: "image",
			api_schema: { api_schemas: [{ request_schema: {
				properties: { prompt: { type: "string" } }, required: ["prompt"],
			} }] },
		}]);
		if (pathname.endsWith("/model/price")) { quotes++; return pricingAvailable ? response({ price: 0.05 }) : new Response(null, { status: 503 }); }
		if (request.method === "POST" && pathname.endsWith(`/${model}`)) {
			paid++;
			return response({ id: "accepted-before-restart", status: "created" });
		}
		if (pathname.endsWith("/predictions/accepted-before-restart/result")) {
			if (!reachable) return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
			return response({ status: "completed", outputs: [output] });
		}
		if (pathname.endsWith("/output.png")) return new Response("mock png", { headers: { "Content-Type": "image/png" } });
		return new Response(null, { status: 404 });
	};
	await models("image", undefined, undefined, "wavespeed", true);
	const values = new Map<string, string>();
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => { values.set(key, value); },
		removeItem: (key: string) => { values.delete(key); },
	};
	const source = { projectId: scope, nodeId: "node-with-existing-image", previousOutput: "previous-output" };
	let first: Awaited<ReturnType<typeof generate>> | undefined;
	await expect(withCanvasVariant(source, async () => ({ input, allowed: 0.05 }), async (request, resuming, allowed) => {
		expect(resuming).toBe(false);
		expect(pendingCanvasVariant(source, storage)).toEqual(request);
		first = await generate(request.input, allowed, { scope, again: true, take: request.take });
		throw new Error("Lost the editor's generate response");
	}, storage)).rejects.toThrow("Lost the editor's generate response");
	const initial = first!;
	for (let i = 0; i < 60 && job(initial.jobId).state !== "failed"; i++) await Bun.sleep(20);
	expect(job(initial.jobId)).toMatchObject({ state: "failed", canResume: true });
	((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>).delete(initial.jobId);
	expect(job(initial.jobId)).toMatchObject({ state: "failed", canResume: true });
	await Bun.sleep(1050);
	reachable = true;
	pricingAvailable = false;
	expect(pendingCanvasVariant({ ...source, projectId: "different-project" }, storage)).toBeUndefined();
	await expect(generate(input, undefined, { scope: "different-project", retry: true, resumeOnly: true, take: initial.take })).rejects.toThrow("Nothing new was submitted");
	expect(await withCanvasVariant(source, async () => { throw new Error("Recovery must not re-upload inputs or re-quote"); }, (request, resuming) => {
		expect(resuming).toBe(true);
		return generate(request.input, undefined, { scope, retry: true, resumeOnly: true, take: request.take });
	}, storage)).toMatchObject({ jobId: initial.jobId });
	for (let i = 0; i < 60 && job(initial.jobId).state !== "succeeded"; i++) await Bun.sleep(20);
	expect(job(initial.jobId)).toMatchObject({ state: "succeeded" });
	expect({ paid, quotes }).toEqual({ paid: 1, quotes: 1 });
});

for (const missingJournal of [false, true]) test(`Retry refreshes an expired output for the accepted ID (missing journal: ${missingJournal})`, async () => {
	const input = { backend: "wavespeed" as const, model, kind: "image" as const, prompt: "expired download" };
	const scope = "expired-output";
	let paid = 0;
	let reads = 0;
	handle = (request) => {
		const pathname = new URL(request.url).pathname;
		if (pathname.endsWith("/balance")) return new Response(null, { status: 503 });
		if (pathname.endsWith("/models")) return response([{ model_id: model, name: "QA", type: "text-to-image", base_price: 0.05, unit: "image" }]);
		if (pathname.endsWith("/model/price")) return response({ price: 0.05 });
		if (request.method === "POST" && pathname.endsWith(`/${model}`)) {
			paid++;
			return response({ id: "paid-id", status: "completed", outputs: [output + "?expired"] });
		}
		if (request.method === "GET" && pathname.endsWith("/predictions/paid-id/result")) {
			reads++;
			return response({ status: "completed", outputs: [output + "?fresh"] });
		}
		if (pathname.endsWith("/output.png") && new URL(request.url).search === "?fresh") return new Response("media");
		return new Response("expired", { status: 403 });
	};
	await models("image", undefined, undefined, "wavespeed", true);
	const initial = await generate(input, .05, { scope });
	for (let i = 0; i < 80 && job(initial.jobId).state !== "failed"; i++) await Bun.sleep(10);
	expect(job(initial.jobId)).toMatchObject({ state: "failed", canResume: true });
	((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, unknown>).delete(initial.jobId);
	if (missingJournal) fs.rmSync(path.join(home, "wavespeed-attempts"), { recursive: true });
	expect(await status("wavespeed")).toMatchObject({ configured: true, connected: false, problem: "offline" });
	expect((await generate(input, .05, { scope, retry: true, resumeOnly: !missingJournal })).jobId).toBe(initial.jobId);
	for (let i = 0; i < 80 && job(initial.jobId).state !== "succeeded"; i++) await Bun.sleep(10);
	expect(paid).toBe(1);
	expect(reads).toBe(1);
	expect(job(initial.jobId).state).toBe("succeeded");
});

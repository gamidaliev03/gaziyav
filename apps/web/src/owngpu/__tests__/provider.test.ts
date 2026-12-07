// The provider «own» against a stand-in of package A's API (docs/OWN-GPU.md §8) and of the worker (§9): lazy uploads,
// the stages, the model's clock from «running», a lost machine started again once with its line, cancel, the hash check.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FIXTURE } from "./fixture";

process.env.STUDIO_TEST = "1";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-provider-"));
process.env.LIPSYNC_HOME = dir;

type Step = { status: string; progress?: number; stage?: string; outputs?: Array<{ n: number; sha256?: string }>; gpuSeconds?: number } | "gone";
const fake = {
	state: "off" as string,
	stages: [] as string[],
	ensures: 0,
	sent: [] as string[],
	calls: [] as string[],
	submitted: [] as Array<Record<string, unknown>>,
	steps: [] as Step[],
	started: [] as string[],
	ended: [] as string[],
	result: "picture-bytes",
	loseOnce: false,
};
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

mock.module("../catalog-bundled", () => ({ BUNDLED: FIXTURE }));
mock.module("@/owngpu", () => ({
	hasKey: () => true,
	machine: () => ({ state: fake.state, usdHour: 0.72, card: "RTX 5090" }),
	prefs: () => ({ card: "auto", hosts: "datacenter", idleMinutes: 5, dayCapUsd: 10 }),
	startEstimate: () => ({ seconds: 240, usd: 0.06, usdHour: 0.7 }),
	ensureMachine: async (_need: unknown, o: { onStage?: (s: string) => void }) => {
		fake.ensures++;
		o.onStage?.("Renting a card");
		o.onStage?.("Loading models · 42 %");
		fake.state = "ready";
	},
	sendFile: async (file: string) => {
		fake.sent.push(file);
		return "sha";
	},
	own: async (p: string, init: RequestInit = {}) => {
		fake.calls.push(`${init.method ?? "GET"} ${p}`);
		if (p === "/v1/jobs" && init.method === "POST") {
			fake.submitted.push(JSON.parse(String(init.body)));
			return Response.json({ id: `j${fake.submitted.length}` });
		}
		if (init.method === "DELETE") return Response.json({});
		if (p.startsWith("/v1/jobs/")) {
			if (fake.loseOnce) {
				fake.loseOnce = false;
				fake.state = "off";
				throw new Error("connection refused");
			}
			const step = fake.steps.length > 1 ? fake.steps.shift() : fake.steps[0];
			if (step === "gone") throw new Error("gone");
			return Response.json(step);
		}
		return new Response("{}", { status: 404 });
	},
	fetchResult: async (_job: string, _n: number, dest: string) => {
		fs.writeFileSync(dest, fake.result);
	},
	jobStarted: (id: string) => fake.started.push(id),
	jobEnded: (id: string) => fake.ended.push(id),
	release: async () => {},
}));

const catalog = await import("../catalog");
const p = await import("../provider");

const picture = path.join(dir, "ref.png");
fs.writeFileSync(picture, "a picture");

beforeEach(() => {
	catalog.setOwnRowsForTest(FIXTURE);
	Object.assign(fake, {
		state: "off",
		stages: [],
		ensures: 0,
		sent: [],
		calls: [],
		submitted: [],
		started: [],
		ended: [],
		result: "picture-bytes",
		loseOnce: false,
	});
	fake.steps = [
		{ status: "loading", stage: "Loading models · 80 %" },
		{ status: "running", progress: 0.5 },
		{ status: "done", outputs: [{ n: 0, sha256: sha("picture-bytes") }], gpuSeconds: 10 },
	];
	delete process.env.STUDIO_TEST_OWN_LIMIT;
});

describe("the provider «own»", () => {
	test("upload is a content-hash handle at once: nothing is sent until the job runs on a ready machine", async () => {
		const h = await p.ownProvider.upload(picture);
		expect(h).toBe(`file:${sha("a picture")}`);
		expect(fake.sent).toEqual([]);
		expect(fake.ensures).toBe(0);
		const stages: string[] = [];
		const progress: number[] = [];
		const r = await p.ownProvider.run("own/z-image-turbo", { prompt: "a cat", image: h }, "image", {
			resumeKey: "k1",
			onStatus: (s) => stages.push(s),
			onProgress: (x) => progress.push(x),
		});
		expect(fake.ensures).toBe(1);
		expect(fake.sent).toEqual([picture]);
		expect(fake.submitted[0]).toEqual({ model: "own/z-image-turbo", input: { prompt: "a cat", image: h }, key: "k1" });
		// (once the model runs, one line ends the start ring of the windows that show their run by stage lines)
		expect(stages).toEqual(["Renting a card", "Loading models · 42 %", p.SENDING_LINE, "Loading models · 80 %", p.MAKING_LINE]);
		expect(progress).toEqual([0.5, 1]);
		expect(r.images?.[0]?.url).toBe("own-result:j1/0");
		// the job's own card time: 10 s at $0.72/h
		expect(r.usd).toBeCloseTo(0.002, 6);
		expect(fake.started).toEqual(["j1"]);
		expect(fake.ended).toEqual(["j1"]);
		const dest = path.join(dir, "out.png");
		await p.ownProvider.save(r.images?.[0]?.url, dest);
		expect(fs.readFileSync(dest, "utf8")).toBe("picture-bytes");
	});

	test("the model's time limit starts at «running», never while the card is rented or the models load", async () => {
		process.env.STUDIO_TEST_OWN_LIMIT = "400";
		fake.steps = [...Array(8).fill({ status: "loading" }), { status: "running", progress: 0.1 }, { status: "done", outputs: [{ n: 0 }], gpuSeconds: 1 }];
		const r = await p.ownProvider.run("own/z-image-turbo", { prompt: "a cat" }, "image", {});
		expect(r.images?.length).toBe(1);
		fake.steps = [{ status: "running", progress: 0.1 }];
		await expect(p.ownProvider.run("own/z-image-turbo", { prompt: "a dog" }, "image", {})).rejects.toThrow(/did not finish within/);
		expect(fake.calls.some((c) => c.startsWith("DELETE /v1/jobs/"))).toBe(true);
	});

	test("a machine lost mid-job starts the job again on the next one, once, with its line", async () => {
		fake.loseOnce = true;
		const stages: string[] = [];
		const r = await p.ownProvider.run("own/z-image-turbo", { prompt: "a cat" }, "image", { onStatus: (s) => stages.push(s) });
		expect(r.images?.length).toBe(1);
		expect(fake.ensures).toBe(2);
		expect(stages).toContain(p.LOST_LINE);
		expect(fake.submitted.length).toBe(2);
	});

	test("cancel stops the job on the card", async () => {
		fake.steps = [{ status: "running", progress: 0.2 }];
		const abort = new AbortController();
		setTimeout(() => abort.abort(), 300);
		await expect(p.ownProvider.run("own/z-image-turbo", { prompt: "a cat" }, "image", { signal: abort.signal })).rejects.toThrow();
		expect(fake.calls.some((c) => c.startsWith("DELETE /v1/jobs/"))).toBe(true);
	});

	test("a result whose hash is not the job's is not kept", async () => {
		fake.result = "damaged";
		const r = await p.ownProvider.run("own/z-image-turbo", { prompt: "a cat" }, "image", {});
		const dest = path.join(dir, "bad.png");
		await expect(p.ownProvider.save(r.images?.[0]?.url, dest)).rejects.toThrow(/damaged/);
		expect(fs.existsSync(dest)).toBe(false);
	});

	test("the request in the worker's names: a speech line's voice, a sample voice, the old lipsync names", () => {
		expect(p.workerRequest("own/qwen3-tts", { text: "hi", voice_id: "Ryan" })).toEqual({ model: "own/qwen3-tts", input: { text: "hi", voice: "Ryan" } });
		const h = `file:${"a".repeat(64)}`;
		expect(p.workerRequest("own/qwen3-tts", { text: "hi", voice: h, language: "Russian" })).toEqual({
			model: "own/qwen3-tts-clone",
			input: { text: "hi", language: "Russian", audio: h },
		});
		expect(p.workerRequest("own/infinitetalk", { video_url: "file:v", audio_url: "file:a" })).toEqual({
			model: "own/infinitetalk",
			input: { video: "file:v", audio: "file:a" },
		});
	});

	test("the price now: the start and the idle tail while the machine is off, the card's time alone once it is on", () => {
		const z = p.ownGen("own/z-image-turbo");
		if (!z) throw new Error("no Z-Image");
		fake.state = "off";
		const cold = p.ownQuote(z, {});
		expect(cold.cold).toBe(true);
		// (no machine: the rate of the offer the host layer would take)
		expect(cold.cost).toBeCloseTo((6 * 0.7) / 3600 + 0.06 + (5 * 0.7) / 60, 6);
		fake.state = "idle";
		const warm = p.ownQuote(z, {});
		expect(warm.cold).toBe(false);
		expect(warm.cost).toBeCloseTo((6 * 0.72) / 3600, 6);
	});
});

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as media from "@/studio/server/media";
import { preflight } from "@/studio/server/pipeline";
import { setServiceKeysForTests } from "@/studio/server/providers/services";
import { PAID_QWEN_CLONE, PAID_QWEN_TTS, PAID_SYNC_2 } from "@/wavespeed/paid-speech";
import { falLipsync } from "../lipsync";
import { quoteVoiceOver, speak } from "../voice";
import { falModel } from "../models";

const quoteEndpoint = "/api.wavespeed.ai/api/v3/model/price";
const modelEndpoint = (id: string) => `/api.wavespeed.ai/api/v3/${id}`;
const uploadEndpoint = modelEndpoint("media/uploads");
const firstKey = "local-test-wave-key";
const output = "https://assets.test/speech-output.mp4";
const voiceModel = falModel(PAID_QWEN_TTS)!;
const reply = (data: unknown) => Response.json({ code: 200, data });

let fixture: ReturnType<typeof Bun.serve>;
let home: string;
let video: string;
let audio: string;
let price: number | null;
let rotateAfterQuote: boolean;
let calls: string[];
let bodies: Record<string, unknown>[];
let probe: ReturnType<typeof spyOn>;
let previous: Record<string, string | undefined>;
const envKeys = ["LIPSYNC_HOME", "STUDIO_TEST", "STUDIO_FAKE_NET"];

beforeEach(() => {
	previous = Object.fromEntries(envKeys.map((name) => [name, process.env[name]]));
	home = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-wave-speech-price-"));
	process.env.LIPSYNC_HOME = home;
	process.env.STUDIO_TEST = "1";
	setServiceKeysForTests({ wavespeed: firstKey });
	video = path.join(home, "qa-video.mp4");
	audio = path.join(home, "qa-audio.wav");
	fs.writeFileSync(video, "local synthetic video fixture bytes");
	fs.writeFileSync(audio, "local synthetic audio fixture bytes");
	probe = spyOn(media, "probe").mockImplementation(async (file: string) => ({
		format: "mp4", duration: file === video ? 4.25 : 5.2, width: 1920, height: 1080, hasVideo: file === video, hasAudio: true,
	}));
	price = 0;
	rotateAfterQuote = false;
	calls = [];
	bodies = [];
	fixture = Bun.serve({ port: 0, async fetch(request) {
		const pathname = new URL(request.url).pathname;
		calls.push(`${request.method} ${pathname}`);
		if (pathname === quoteEndpoint || pathname === uploadEndpoint || pathname === modelEndpoint(PAID_SYNC_2)) {
			expect(request.headers.get("authorization")).toBe(`Bearer ${firstKey}`);
			const body = await request.json() as Record<string, unknown>;
			if (pathname === quoteEndpoint) {
				bodies.push(body);
				if (rotateAfterQuote) setServiceKeysForTests({ wavespeed: "changed-local-test-key" });
				return price == null ? new Response(null, { status: 503 }) : reply({ price: 0.9, discounted_price: price });
			}
			if (pathname === uploadEndpoint) {
				return reply({ download_url: `https://assets.test/${body.filename}`, upload: { url: `https://assets.test/put-${body.filename}`, method: "PUT" } });
			}
			bodies.push(body);
			return reply({ id: "job-1", status: "queued" });
		}
		if (pathname === modelEndpoint("predictions/job-1/result")) return reply({ id: "job-1", status: "completed", outputs: [output] });
		if (pathname.startsWith("/assets.test/put-")) return new Response(null, { status: 200 });
		if (pathname === "/assets.test/speech-output.mp4") return new Response("first result");
		return new Response(null, { status: 500 });
	} });
	process.env.STUDIO_FAKE_NET = fixture.url.href;
});

afterEach(() => {
	setServiceKeysForTests(null);
	probe.mockRestore();
	fixture.stop(true);
	fs.rmSync(home, { recursive: true, force: true });
	for (const [name, value] of Object.entries(previous)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});

test("WaveSpeed voice preview uses the pricing API result and fresh execution checks its exact payload", async () => {
	price = 0.006;
	const text = "The camera follows the light.";
	const request = { model: PAID_QWEN_TTS, text, voiceId: "Ryan", cloned: false, language: "en", style: "Calm" };
	expect(await quoteVoiceOver(request)).toMatchObject({ usd: 0.006, estimated: false });
	price = 0.014;
	await expect(speak({ ...request, model: voiceModel, out: path.join(home, "out.wav") }, { approvedMaxUsd: 0.006 })).rejects.toThrow("$0.0140");
	const body = { model_id: PAID_QWEN_TTS, input: { text, voice: "Ryan", language: "English", style_instruction: "Calm" } };
	expect(bodies).toEqual([body, body]);
	expect(calls).toEqual([`POST ${quoteEndpoint}`, `POST ${quoteEndpoint}`]);
});

test("WaveSpeed clone preview keeps the donor local, then quotes the actual uploaded donor before purchase", async () => {
	price = 0.012;
	const text = "The camera follows the light.";
	const request = { model: PAID_QWEN_TTS, text, voiceId: "", cloned: true, language: "en" };
	expect(await quoteVoiceOver(request)).toMatchObject({ usd: 0.012, estimated: false });
	expect(calls).toEqual([`POST ${quoteEndpoint}`]);
	price = 0.04;
	await expect(speak({ ...request, model: voiceModel, sample: { path: audio, text: "Mock sample" }, out: path.join(home, "out.wav") }, { approvedMaxUsd: 0.012 })).rejects.toThrow("$0.0400");
	expect(bodies).toEqual([
		{ model_id: PAID_QWEN_CLONE, input: { text, language: "English" } },
		{ model_id: PAID_QWEN_CLONE, input: { text, language: "English", audio: "https://assets.test/gaziyav.wav" } },
	]);
	expect(calls).toEqual([`POST ${quoteEndpoint}`, `POST ${uploadEndpoint}`, "PUT /assets.test/put-gaziyav.wav", `POST ${quoteEndpoint}`]);
});

test("WaveSpeed lip sync refuses when its final input costs more than the locally approved duration", async () => {
	price = 0.3;
	const clip = { video, audio, model: PAID_SYNC_2, out: path.join(home, "out.mp4"), options: { syncMode: "cut_off" } } as const;
	await expect(falLipsync({ ...clip, approvedMaxUsd: 0.25 })).rejects.toThrow("$0.3000");
	expect(bodies).toEqual([{ model_id: PAID_SYNC_2, input: { video: "https://assets.test/gaziyav.mp4", audio: "https://assets.test/gaziyav.wav", sync_mode: "cut_off" } }]);
	expect(calls).toEqual([`POST ${uploadEndpoint}`, "PUT /assets.test/put-gaziyav.mp4", `POST ${uploadEndpoint}`, "PUT /assets.test/put-gaziyav.wav", `POST ${quoteEndpoint}`]);
	price = 0.05;
	const refreshed = await preflight({ model: PAID_SYNC_2, estimate: { seconds: 4.2, length: 4.2, fps: 25, side: 1080 } });
	expect(refreshed.estimated).toBe(true);
	expect(refreshed.usd).toBeCloseTo(0.3);
	expect(bodies.at(-1)).toEqual({ model_id: PAID_SYNC_2 });
	price = 0.3;
	expect((await falLipsync({ ...clip, approvedMaxUsd: refreshed.usd })).cost).toBe(0.3);
	expect(calls.filter((event) => event === `POST ${modelEndpoint(PAID_SYNC_2)}`)).toHaveLength(1);
});

test("WaveSpeed blocks an unavailable quote and catches key rotation before inference", async () => {
	price = null;
	const args = { text: "Run once", voiceId: "Ryan", model: voiceModel, out: path.join(home, "out.wav") };
	await expect(speak(args, { approvedMaxUsd: 0.01 })).rejects.toThrow("could not verify the price");
	price = 0.005;
	rotateAfterQuote = true;
	await expect(speak(args, { approvedMaxUsd: 0.01 })).rejects.toThrow("API key changed");
	expect(calls).toEqual([`POST ${quoteEndpoint}`, `POST ${quoteEndpoint}`]);
});

test("WaveSpeed submits only the quoted lip payload and resumes it without media or a fresh price", async () => {
	price = 0.2;
	const clip = { video, audio, model: PAID_SYNC_2, out: path.join(home, "out.mp4"), resumeKey: "saved-lip", billSeconds: 4 };
	expect((await falLipsync({ ...clip, approvedMaxUsd: 0.2 })).cost).toBe(0.2);
	expect(bodies[0].input).toEqual(bodies[1]);
	expect(calls.filter((event) => event === `POST ${modelEndpoint(PAID_SYNC_2)}`)).toHaveLength(1);
	calls = [];
	price = null;
	probe.mockImplementation(async () => { throw new Error("source removed"); });
	await falLipsync({ ...clip, approvedMaxUsd: 0, recoverOnly: true });
	expect(calls).toEqual([`GET ${modelEndpoint("predictions/job-1/result")}`, "GET /assets.test/speech-output.mp4"]);
	expect(fs.readFileSync(clip.out, "utf8")).toBe("first result");
});

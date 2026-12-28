import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as media from "@/studio/server/media";
import { check, estimate } from "@/cloud/server";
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
const voiceOutput = "https://assets.test/speech-output.wav";
const voiceModel = falModel(PAID_QWEN_TTS)!;
const reply = (data: unknown) => Response.json({ code: 200, data });
const voiceBytes = Buffer.alloc(44 + 1600);
voiceBytes.write("RIFF", 0);
voiceBytes.writeUInt32LE(voiceBytes.length - 8, 4);
voiceBytes.write("WAVEfmt ", 8);
voiceBytes.writeUInt32LE(16, 16);
voiceBytes.writeUInt16LE(1, 20);
voiceBytes.writeUInt16LE(1, 22);
voiceBytes.writeUInt32LE(8000, 24);
voiceBytes.writeUInt32LE(16000, 28);
voiceBytes.writeUInt16LE(2, 32);
voiceBytes.writeUInt16LE(16, 34);
voiceBytes.write("data", 36);
voiceBytes.writeUInt32LE(1600, 40);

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
		const voiceRequest = [modelEndpoint(PAID_QWEN_TTS), modelEndpoint(PAID_QWEN_CLONE)].includes(pathname);
		if (pathname === quoteEndpoint || pathname === uploadEndpoint || pathname === modelEndpoint(PAID_SYNC_2) || voiceRequest) {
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
			return reply({ id: voiceRequest ? "voice-job-1" : "job-1", status: "queued" });
		}
		if (pathname === modelEndpoint("predictions/job-1/result")) return reply({ id: "job-1", status: "completed", outputs: [output] });
		if (pathname === modelEndpoint("predictions/voice-job-1/result")) return reply({ id: "voice-job-1", status: "completed", outputs: [voiceOutput] });
		if (pathname.startsWith("/assets.test/put-")) return new Response(null, { status: 200 });
		if (pathname === "/assets.test/speech-output.mp4") return new Response("first result");
		if (pathname === "/assets.test/speech-output.wav") return new Response(new Uint8Array(voiceBytes), { headers: { "Content-Type": "audio/wav" } });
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

test("WaveSpeed speech asks for its key before quoting, uploading, or submitting", async () => {
	setServiceKeysForTests({});
	const request = { text: "Only on this provider", voiceId: "Eric", cloned: false };
	await expect(quoteVoiceOver({ ...request, model: PAID_QWEN_TTS })).rejects.toThrow("Connect WaveSpeed first");
	await expect(speak({ ...request, model: voiceModel, out: path.join(home, "missing-key.wav") }, { approvedMaxUsd: 0.02 })).rejects.toThrow("Connect WaveSpeed first");
	expect(calls).toEqual([]);
});

test("the selected Qwen speaker is quoted, submitted once, and saved using the owning key", async () => {
	price = 0.006;
	const out = path.join(home, "eric.wav");
	const text = "The camera follows the light.";
	const request = { text, voiceId: "own:eric", language: "en", style: "Calm", cloned: false };
	const quoted = await quoteVoiceOver({ ...request, model: PAID_QWEN_TTS });
	expect(quoted.usd).toBe(0.006);
	await expect(speak({ ...request, out, model: voiceModel }, { approvedMaxUsd: quoted.usd, expectedAccount: quoted.account })).resolves.toMatchObject({ cost: 0.006 });
	const input = { text, voice: "Eric", language: "English", style_instruction: "Calm" };
	expect(bodies).toEqual([{ model_id: PAID_QWEN_TTS, input }, { model_id: PAID_QWEN_TTS, input }, input]);
	expect(calls.filter((call) => call === `POST ${modelEndpoint(PAID_QWEN_TTS)}`)).toHaveLength(1);
	expect(fs.readFileSync(out).toString("ascii", 0, 4)).toBe("RIFF");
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

test("a WaveSpeed Qwen sample is sent to the clone endpoint with its uploaded audio and reference text", async () => {
	price = 0.012;
	const out = path.join(home, "clone.wav");
	const text = "Говорит выбранный голос.";
	const referenceText = "Слова из сохранённого образца.";
	const quoted = await quoteVoiceOver({ model: PAID_QWEN_TTS, text, cloned: true, sample: audio, language: "ru" });
	expect(calls).toEqual([`POST ${quoteEndpoint}`]);
	await expect(speak({ text, referenceText, voiceId: "", cloned: true, language: "ru", sample: { path: audio, text: referenceText }, out, model: voiceModel }, {
		approvedMaxUsd: quoted.usd, expectedAccount: quoted.account,
	})).resolves.toMatchObject({ cost: 0.012 });
	const input = { text, language: "Russian", audio: "https://assets.test/gaziyav.wav", reference_text: referenceText };
	expect(bodies).toEqual([{ model_id: PAID_QWEN_CLONE, input: { text, language: "Russian" } }, { model_id: PAID_QWEN_CLONE, input }, input]);
	expect(calls.filter((call) => call === `POST ${modelEndpoint(PAID_QWEN_CLONE)}`)).toHaveLength(1);
	expect(calls).not.toContain(`POST ${modelEndpoint(PAID_QWEN_TTS)}`);
	expect(fs.readFileSync(out).toString("ascii", 0, 4)).toBe("RIFF");
});

test("a translated dub preflight prices both steps on the same WaveSpeed account without submitting", async () => {
	price = 0.006;
	const text = "Hola, esto es una prueba.";
	const priced = await preflight({
		model: PAID_SYNC_2,
		estimate: { seconds: 4.2, length: 4.2, fps: 25, side: 1080 },
		voice: { chars: text.length, model: PAID_QWEN_TTS, text, voiceId: "own:vivian", language: "es" },
	});
	expect(priced).toMatchObject({ voiceUsd: 0.006, estimated: true });
	expect(priced.voiceAccount).toMatch(/^[a-f0-9]{64}$/);
	expect(priced.lipsyncAccount).toBe(priced.voiceAccount);
	expect(priced.usd).toBeGreaterThan(0);
	expect(priced.total).toBeCloseTo((priced.voiceUsd ?? 0) + (priced.usd ?? 0));
	expect(calls).toEqual([`POST ${quoteEndpoint}`, `POST ${quoteEndpoint}`]);
	expect(bodies).toEqual([
		expect.objectContaining({ model_id: PAID_QWEN_TTS, input: expect.objectContaining({ text, voice: "Vivian", language: "Spanish" }) }),
		{ model_id: PAID_SYNC_2 },
	]);
});

test("structured WaveSpeed references are approximate before upload and exact with the canonical nested payload", async () => {
	price = 0.02;
	const model = "wavespeed-ai/krea-v2-large/text-to-image";
	const form = { kind: "image", backend: "wavespeed", model, prompt: "A paper sculpture", fields: { reference: [{ strength: "-0.5" }] } } as const;
	const planned = await estimate({ ...form, media_counts: { "reference.0.image": 1 } });
	expect(planned).toEqual({ cost: 0.02, exact: false });
	const linked = "https://assets.test/paper.png";
	const exact = await estimate({ ...form, media: { "reference.0.image": [linked] } });
	expect(exact).toEqual({ cost: 0.02, exact: true });
	expect(bodies[0]?.input).not.toHaveProperty("reference");
	expect(bodies[1]).toMatchObject({ model_id: model, input: { reference: [{ image: linked, strength: -0.5 }] } });
	expect(Object.keys(bodies[1]?.input as object)).not.toContain("reference.0.image");
	await expect(check({ ...form, media: { "reference.1.image": [linked] } })).rejects.toThrow("reference no longer matches a row");
	expect(calls.filter(call => call.startsWith("POST"))).toEqual([`POST ${quoteEndpoint}`, `POST ${quoteEndpoint}`]);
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

test("zero remaining dub ceiling refuses a positive lipsync quote without submitting an inference", async () => {
	price = 0.2;
	const clip = { video, audio, model: PAID_SYNC_2, out: path.join(home, "zero.mp4") };
	await expect(falLipsync({ ...clip, approvedMaxUsd: 0 })).rejects.toThrow("Lipsync needs a budget of $");
	expect(calls).toContain(`POST ${quoteEndpoint}`);
	expect(calls.filter((event) => event === `POST ${modelEndpoint(PAID_SYNC_2)}`)).toHaveLength(0);
	expect(fs.existsSync(clip.out)).toBe(false);
});

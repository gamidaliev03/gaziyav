import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODAL_TTS } from "@/modal/models";
import { falModel } from "../models";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "voice-modal-"));
const oldSample = path.join(directory, "old-qwen-sample.wav");
fs.writeFileSync(oldSample, "sample");
process.env.STUDIO_TEST = "1";
process.env.LIPSYNC_HOME = directory;
process.env.MODAL_TEST_URL = "https://modal.test";
process.env.MODAL_TEST_KEY = "test";

const state = {
	usd: undefined as number | undefined,
	run: undefined as { model: string; params: Record<string, unknown>; inputs?: Record<string, unknown> } | undefined,
	uploads: [] as string[],
	spend: undefined as { task: string; usd: number } | undefined,
	quoteUsd: undefined as number | undefined,
	submittedCaps: [] as Array<number | undefined>,
	quotes: 0,
	fileAvailable: true,
};

const resetRun = () => {
	state.run = undefined;
};

const media = await import("@/studio/server/media");
spyOn(media, "probe").mockImplementation(async () => ({ format: "mov,mp4", duration: 3.25, width: 1920, height: 1080, hasVideo: false, hasAudio: true }));
spyOn(media, "lastFrame").mockImplementation(async (_source, destination) => { fs.writeFileSync(destination, "last-frame"); });
spyOn(media, "voiceSample").mockImplementation(async () => 3.25);
const tools = await import("@/studio/server/tools");

const { myVoiceFor, speak, voiceQuote } = await import("../voice");
const { preflight } = await import("@/studio/server/pipeline");
const { quoteGenerateVoice, startGenerateVoice } = await import("@/studio/server/generate");
const { getJob } = await import("@/studio/server/jobs");
const { modalProvider } = await import("@/modal/provider");
const qwen = falModel(MODAL_TTS)!;
let fetchMock: ReturnType<typeof spyOn>;
let spendMock: ReturnType<typeof spyOn>;
let toolMocks: Array<ReturnType<typeof spyOn>> = [];

beforeEach(() => {
	toolMocks = [
		spyOn(tools, "findTool").mockReturnValue("ffmpeg"),
		spyOn(tools, "reason").mockReturnValue(""),
		spyOn(tools, "run").mockImplementation(async () => ({ status: 0, stdout: "", stderr: "" })),
	];
	state.usd = undefined;
	state.run = undefined;
	state.uploads = [];
	state.spend = undefined;
	state.quoteUsd = undefined;
	state.submittedCaps = [];
	state.quotes = 0;
	state.fileAvailable = true;
	spendMock = spyOn(modalProvider, "spend").mockImplementation((task, usd) => { state.spend = { task, usd }; });
	fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		if (url.pathname === "/api/quote" && method === "POST") {
			state.quotes++;
			if (state.quoteUsd == null) return Response.json({ detail: "Quote temporarily offline" }, { status: 503 });
			return Response.json({ cost_usd: 0.008, cost_limit_usd: state.quoteUsd, capabilities: { approved_max_usd: true } });
		}
		if (url.pathname === "/api/upload" && method === "POST") {
			state.uploads.push("upload");
			return Response.json({ rel: "voices/sample.wav", kind: "audio", name: "sample.wav" });
		}
		if (url.pathname === "/api/jobs" && method === "POST") {
			const payload = JSON.parse(String(init?.body)) as { model_id: string; params: Record<string, unknown>; inputs?: Record<string, unknown>; approved_max_usd?: number };
			state.submittedCaps.push(payload.approved_max_usd);
			state.run = { model: payload.model_id, params: payload.params, inputs: payload.inputs };
			return Response.json({ id: "voice-job", status: "queued" });
		}
		if (url.pathname === "/api/jobs/voice-job") return Response.json({ id: "voice-job", status: "done", outputs: [{ rel: "out/speech.wav", kind: "audio" }], ...(state.usd !== undefined ? { cost_usd: state.usd } : {}) });
		if (url.pathname === "/api/files/out/speech.wav" && state.fileAvailable) return new Response(new Uint8Array([1, 2, 3]));
		return Response.json({ detail: `${method} ${url.pathname}` }, { status: 404 });
	}) as unknown as typeof fetch);
});

afterEach(() => {
	fetchMock.mockRestore();
	spendMock.mockRestore();
	for (const item of toolMocks) item.mockRestore();
	toolMocks = [];
});
afterAll(() => {
	mock.restore();
	fs.rmSync(directory, { recursive: true, force: true });
});

describe("Modal voice execution", () => {
	test("the standalone voice job uses the real reservation instead of a one-cent guess and reuses it when pricing goes offline", async () => {
		const body = { text: "The Modal safe ceiling has been confirmed.", speaker: "own:ryan", model: qwen.id };
		const waitFor = async (id: string) => {
			for (let i = 0; i < 150 && getJob(id)?.status === "running"; i++) await Bun.sleep(10);
			return getJob(id);
		};
		state.quoteUsd = 0.019;
		expect(() => startGenerateVoice(body)).toThrow("Check and confirm the price before generating a voice.");
		expect(state.submittedCaps).toEqual([]);
		const approval = await quoteGenerateVoice(body);
		expect(approval.account).toMatch(/^[0-9a-f]{64}$/);
		expect(approval).toMatchObject({ usd: 0.019, forecast: 0.008 });
		expect((await waitFor(startGenerateVoice({ ...body, maxUsd: 0.01, expectedAccount: approval.account }).id))?.status).toBe("failed");
		expect(state.submittedCaps).toEqual([]);
		state.fileAvailable = false;
		expect((await waitFor(startGenerateVoice({ ...body, maxUsd: approval.usd, expectedAccount: approval.account }).id))?.status).toBe("failed");
		expect(state.submittedCaps).toEqual([0.019]);
		state.quoteUsd = undefined;
		state.fileAvailable = true;
		const previousQuotes = state.quotes;
		const cached = await quoteGenerateVoice(body);
		expect(cached).toMatchObject({ usd: 0, cached: true, account: approval.account });
		expect((await waitFor(startGenerateVoice({ ...body, maxUsd: 0, expectedAccount: cached.account }).id))?.status).toBe("done");
		expect(state.quotes).toBe(previousQuotes);
		expect(state.submittedCaps).toEqual([0.019]);
	});

	test("a completed run spends its real usd, not the GPU estimate", async () => {
		state.usd = 0.087;
		const result = await speak({ text: "Hi one", voiceId: "Ryan", out: path.join(directory, "one.m4a"), model: qwen });
		expect(state.run?.model).toBe("qwen3-tts");
		expect(state.run?.params).toMatchObject({ tts_text: "Hi one", tts_mode: "preset", tts_speaker: "Ryan" });
		expect(result).toEqual({ seconds: 3.25, cost: 0.087 });
		expect(state.spend).toEqual({ task: "tts", usd: 0.087 });
	});

	test("without actual usd it uses the local GPU estimate only as fallback", async () => {
		const result = await speak({ text: "Hi two", voiceId: "Ryan", out: path.join(directory, "two.m4a"), model: qwen });
		expect(result.cost).toBeCloseTo(qwen.usd, 10);
		expect(state.spend?.usd).toBe(result.cost);
		expect(voiceQuote(2, qwen.id)).toEqual({ usd: qwen.usd, estimated: true });
	});

	test("Lipsync voice-only pre-flight estimates a Modal job locally without a provider request", async () => {
		const result = await preflight({ model: "modal/tbdub-teacher", voiceOnly: true, voice: { chars: 86, model: qwen.id } });
		expect(result.voiceUsd).toBeCloseTo(0.010925, 6);
		expect(result.total).toBe(result.voiceUsd);
		expect(result.voiceEstimated).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	test("an old qwen «My voice» record uploads its sample to Modal and needs no training call", async () => {
		const handle = await myVoiceFor({ path: oldSample, text: "words", name: "Mine", platform: "qwen" }, qwen);
		expect(handle).toBe("modal-file:voices/sample.wav");
		expect(state.uploads).toEqual(["upload"]);
		expect(state.run).toBeUndefined();
		expect(state.spend).toBeUndefined();
	});
});

describe("TTS request construction: the text's language, not the donor's", () => {
	test("a cloned voice is told the text's language and its sample's transcript", async () => {
		const handle = await myVoiceFor({ path: oldSample, text: "Hello there", name: "Mine", platform: "qwen" }, qwen);
		expect(handle).toBe("modal-file:voices/sample.wav");
		resetRun();
		await speak({ text: "Привет, как дела", voiceId: handle, cloned: true, referenceText: "Hello there", language: "ru", out: path.join(directory, "clone.m4a"), model: qwen });
		expect(state.run?.model).toBe("qwen3-tts");
		expect(state.run?.params).toMatchObject({ tts_mode: "clone", tts_language: "Russian", tts_text: "Привет, как дела", tts_ref_text: "Hello there" });
		expect("tts_speaker" in (state.run?.params ?? {})).toBe(false);
		expect(state.run?.inputs).toMatchObject({ audio: [{ rel: "voices/sample.wav", kind: "audio" }] });
	});

	test("a ready preset voice is sent the language and the style words", async () => {
		await speak({ text: "Привет", voiceId: "Ryan", language: "ru", style: "Speak natural Russian with clear pronunciation, excited", out: path.join(directory, "preset.m4a"), model: qwen });
		expect(state.run?.params).toMatchObject({
			tts_mode: "preset",
			tts_speaker: "Ryan",
			tts_language: "Russian",
			tts_text: "Привет",
			tts_instruct: "Speak natural Russian with clear pronunciation, excited",
		});
	});

	test("a VoiceDesign voice is sent design mode, its instruct and the text language, with no preset speaker", async () => {
		const id = "vd-russian-female-adult-warm-calm";
		const instruct = "A warm and rounded adult female voice, calm, measured delivery. Speak natural Russian with clear pronunciation";
		await speak({ text: "Привет", voiceId: id, language: "ru", style: instruct, out: path.join(directory, "design.m4a"), model: qwen });
		expect(state.run?.params).toMatchObject({ tts_mode: "design", tts_language: "Russian", tts_instruct: instruct, tts_text: "Привет" });
		expect("tts_speaker" in (state.run?.params ?? {})).toBe(false);
		expect(state.run?.inputs?.audio).toBeUndefined();
	});

	test("Auto language follows the text: Russian words are sent as Russian", async () => {
		await speak({ text: "Привет, мир", voiceId: "Ryan", out: path.join(directory, "auto.m4a"), model: qwen });
		expect(state.run?.params).toMatchObject({ tts_language: "Russian" });
	});
});

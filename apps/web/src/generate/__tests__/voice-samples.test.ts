import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { MODAL_TTS } from "@/modal/models";
import { madeSampleUrl, makeSample, sampleKey, sampleUrlFor, useKeptSamples } from "../voice-samples";

const VOICE = "vd-english-female-adult-warm-calm";
let fetchMock: ReturnType<typeof spyOn>;

beforeEach(() => {
	useKeptSamples.setState({ ids: new Set(), making: new Set(), loaded: true });
});

afterEach(() => fetchMock?.mockRestore());

describe("prerecorded synthetic voice samples", () => {
	test("Play only downloads the bundled recording and never submits a generation job", async () => {
		let generations = 0;
		let keeps = 0;
		fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === "/api/fal/voice-presets" && init?.method === "POST") {
				generations++;
				return Response.json({ error: "Play must never generate a sample" }, { status: 500 });
			}
			if (url === `/api/voice-sample/${encodeURIComponent(`vd:${VOICE}`)}`) return new Response(new Uint8Array(600), { headers: { "Content-Type": "audio/wav" } });
			if (url === madeSampleUrl(VOICE, MODAL_TTS) && init?.method === "POST") {
				keeps++;
				return Response.json({ ok: true });
			}
			throw new Error(`Unexpected fetch: ${init?.method ?? "GET"} ${url}`);
		}) as unknown as typeof fetch);

		const [first, second] = await Promise.all([makeSample(VOICE, MODAL_TTS, "en"), makeSample(VOICE, MODAL_TTS, "en")]);
		const expected = madeSampleUrl(VOICE, MODAL_TTS);
		expect(first).toBe(expected);
		expect(second).toBe(expected);
		expect(generations).toBe(0);
		expect(keeps).toBe(1);
		expect(useKeptSamples.getState().making.size).toBe(0);
		expect(await makeSample(VOICE, MODAL_TTS, "en")).toBe(expected);
		expect(generations).toBe(0);
		expect(keeps).toBe(1);
	});

	test("a missing recording clears the spinner without starting a generation", async () => {
		fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (_input: RequestInfo | URL, init?: RequestInit) => {
			expect(init?.method).not.toBe("POST");
			return Response.json({ error: "No sample" }, { status: 404 });
		}) as unknown as typeof fetch);
		const key = sampleKey(VOICE, MODAL_TTS);
		await expect(makeSample(VOICE, MODAL_TTS, "en")).rejects.toThrow("The prerecorded voice sample couldn't be read");
		expect(useKeptSamples.getState().making.has(key)).toBe(false);
	});

	test("the ordinary picker plays its bundled URL directly, even before the kept list loads", () => {
		const sample = `/api/voice-sample/${encodeURIComponent(`vd:${VOICE}`)}`;
		expect(sampleUrlFor({ id: VOICE, sample })).toBe(sample);
	});
});

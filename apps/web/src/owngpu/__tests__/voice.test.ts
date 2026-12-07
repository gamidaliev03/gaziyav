// Legacy own/Qwen voice ids share one Modal platform; cloning still requires the explicit sample-consent check.
import { describe, expect, mock, test } from "bun:test";
import { FIXTURE } from "./fixture";

mock.module("../catalog-bundled", () => ({ BUNDLED: FIXTURE }));
const vp = await import("../../wavespeed/voice-platforms");

describe("the own voice platform", () => {
	test("Qwen3 TTS's nine ready voices and sample cloning use the single Modal platform", async () => {
		const qwen = vp.platformById("qwen");
		expect(qwen?.models).toEqual([vp.WS_QWEN_TTS, vp.OWN_TTS]);
		expect(qwen?.voices.length).toBe(9);
		expect(qwen?.voices[0]).toMatchObject({ id: "own:ryan", voice: "Ryan" });
		expect(qwen?.clone).toEqual({ kind: "sample", endpoint: vp.WS_QWEN_CLONE, usd: 0 });
		expect(vp.platformOf(vp.OWN_TTS)?.id).toBe("own");
		expect(vp.platformOfVoice("own:ryan")?.id).toBe("own");
	});
	test("legacy own and Qwen sample platforms share voices on Modal; other platforms stay separate", () => {
		expect(vp.sharesVoices("own", "qwen")).toBe(true);
		expect(vp.sharesVoices("qwen", "own")).toBe(true);
		expect(vp.sharesVoices("own", "own-fish")).toBe(false);
		expect(vp.sharesVoices("own", "minimax")).toBe(false);
		expect(vp.sharesVoices("eleven", "eleven")).toBe(true);
	});
	test("the legacy own model id resolves to the same Modal Qwen model", async () => {
		const { speechModel } = await import("../../fal/voice");
		expect(speechModel(vp.OWN_TTS).api).toBe("modal");
	});
});

describe("the consent of a voice from a real person's sample, on the server", () => {
	test("startVoiceClone refuses before anything runs when the tick is not sent", async () => {
		const { CONSENT_LINE, startVoiceClone } = await import("../../studio/server/my-voices");
		expect(() => startVoiceClone({ fileId: "x", platform: "qwen" })).toThrow(CONSENT_LINE);
		expect(() => startVoiceClone({ fileId: "x", platform: "qwen", consent: false })).toThrow(CONSENT_LINE);
		// with the tick it goes on to its own checks (here: the file id is unknown)
		expect(() => startVoiceClone({ fileId: "x", platform: "qwen", consent: true })).toThrow();
		try {
			startVoiceClone({ fileId: "x", platform: "qwen", consent: true });
		} catch (e) {
			expect((e as Error).message).not.toBe(CONSENT_LINE);
		}
	});
});

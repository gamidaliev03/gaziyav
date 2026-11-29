// Voice on the own card (docs/OWN-GPU.md §10): a fourth platform with Qwen3 TTS's ready voices under ids of its own, a voice
// from a sample, and the voices added for WaveSpeed's Qwen are of the same kind; and the server's consent check of a clone.
import { describe, expect, mock, test } from "bun:test";
import { FIXTURE } from "./fixture";

mock.module("../catalog-bundled", () => ({ BUNDLED: FIXTURE }));
const vp = await import("../../wavespeed/voice-platforms");

describe("the own voice platform", () => {
	test("Qwen3 TTS's nine ready voices under own ids, a voice from a sample, no fee", async () => {
		const own = vp.platformById("own");
		expect(own?.models).toEqual([vp.OWN_TTS]);
		// Qwen's nine ready voices, then the voice library (wish 161: made once on the card, shipped with the app)
		const { VOICE_LIBRARY } = await import("../voice-library");
		expect(own?.voices.length).toBe(9 + VOICE_LIBRARY.length);
		expect(own?.voices[0]).toMatchObject({ id: "own:ryan", voice: "Ryan" });
		expect(own?.clone).toEqual({ kind: "sample", endpoint: vp.OWN_CLONE, usd: 0 });
		expect(vp.platformOf(vp.OWN_TTS)?.id).toBe("own");
		// a ready voice belongs to exactly one platform
		expect(vp.platformOfVoice("ryan")?.id).toBe("qwen");
		expect(vp.platformOfVoice("own:ryan")?.id).toBe("own");
	});
	test("the voices added for Qwen speak on the own card too, never MiniMax's", () => {
		// a clone stays in the model it was made in (29.11): Qwen on WaveSpeed and Qwen on the own card are apart
		expect(vp.sharesVoices("own", "qwen")).toBe(false);
		expect(vp.sharesVoices("qwen", "own")).toBe(false);
		expect(vp.sharesVoices("own", "own-fish")).toBe(false);
		expect(vp.sharesVoices("own", "minimax")).toBe(false);
		expect(vp.sharesVoices("eleven", "eleven")).toBe(true);
	});
	test("a voice added on the own card goes to it as its sample's hash; one added for WaveSpeed's Qwen does not (29.11: clones apart)", async () => {
		const fs = await import("node:fs");
		const os = await import("node:os");
		const path = await import("node:path");
		const crypto = await import("node:crypto");
		const { myVoiceFor } = await import("../../fal/voice");
		const { falModel } = await import("../../fal/models");
		const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "own-voice-")), "sample.wav");
		fs.writeFileSync(file, "a sample");
		const model = falModel(vp.OWN_TTS);
		expect(model).toBeTruthy();
		const sent = await myVoiceFor({ path: file, text: "", name: "Mine", platform: "own" }, model!);
		expect(sent).toBe(`file:${crypto.createHash("sha256").update("a sample").digest("hex")}`);
		await expect(myVoiceFor({ path: file, text: "", name: "Mine", platform: "qwen" }, model!)).rejects.toThrow();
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

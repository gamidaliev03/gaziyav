import { describe, expect, test } from "bun:test";
import { isLegacyVoice, judgeVoice, voiceForModel } from "../voice-rules";

const QWEN = { id: "wavespeed-ai/qwen3-tts/text-to-speech", title: "Qwen3 TTS" };
const MM = { id: "minimax/speech-2.6-turbo", title: "MiniMax Speech 2.6 Turbo" };
const MM28 = { id: "minimax/speech-2.8-hd", title: "MiniMax Speech 2.8 HD" };
const EL = { id: "elevenlabs/eleven-v4-turbo", title: "ElevenLabs v4 Turbo" };
const message = (v: ReturnType<typeof judgeVoice>) => (v.ok ? "" : v.message);

describe("which voice a speech model may speak with", () => {
	test("a ready voice of the model's own platform: its own voice name goes out", () => {
		expect(judgeVoice("ryan", QWEN)).toMatchObject({ ok: true, kind: "ready", id: "ryan", voice: "Ryan", migrated: false });
		expect(judgeVoice("mm:Calm_Woman", MM)).toMatchObject({ ok: true, id: "mm:Calm_Woman", voice: "Calm_Woman" });
		expect(judgeVoice("mm:Calm_Woman", MM28)).toMatchObject({ ok: true, voice: "Calm_Woman" });
		expect(judgeVoice("el:Roger", EL)).toMatchObject({ ok: true, voice: "Roger" });
	});

	test("a voice of another platform is refused in one sentence that names both platforms and what to do", () => {
		expect(message(judgeVoice("mm:Calm_Woman", QWEN))).toBe("«Calm Woman» is a MiniMax voice. Switch the voice model to MiniMax, or choose a Qwen3 TTS voice.");
		expect(message(judgeVoice("el:Roger", MM))).toBe("«Roger» is a ElevenLabs voice. Switch the voice model to ElevenLabs, or choose a MiniMax voice.");
		expect(message(judgeVoice("ryan", MM))).toBe("«Ryan» is a Qwen3 TTS voice. Switch the voice model to Qwen3 TTS, or choose a MiniMax voice.");
		expect(message(judgeVoice("vivian", EL))).toContain("is a Qwen3 TTS voice");
		for (const v of [judgeVoice("mm:Calm_Woman", QWEN), judgeVoice("el:Roger", MM), judgeVoice("ryan", EL)]) expect(v.ok === false && v.why).toBe("other-platform");
	});

	test("an id no list has is refused; nothing stands in for it", () => {
		expect(message(judgeVoice("nonsense", QWEN))).toBe("Qwen3 TTS has no voice «nonsense». Choose a voice from its list.");
		expect(message(judgeVoice("mm:Vietnamese_kindhearted_girl", MM))).toBe("MiniMax has no voice «Vietnamese_kindhearted_girl». Choose a voice from its list.");
		expect(message(judgeVoice("Ryan", QWEN))).toContain("has no voice «Ryan»");
		expect(message(judgeVoice("trend:not-a-look", QWEN))).toContain("has no voice");
	});

	test("what older builds saved (clone, svc:…, fal-el:…, nothing) is the model's first ready voice, with no error", () => {
		for (const old of ["clone", "svc:elevenlabs:21m00", "fal-el:Rachel", "", undefined, null]) {
			expect(isLegacyVoice(old)).toBe(true);
			expect(judgeVoice(old, QWEN)).toMatchObject({ ok: true, id: "ryan", voice: "Ryan", migrated: true });
			expect(judgeVoice(old, MM)).toMatchObject({ ok: true, id: "mm:Determined_Man", voice: "Determined_Man", migrated: true });
			expect(judgeVoice(old, EL)).toMatchObject({ ok: true, id: "el:Alicia", voice: "Alicia", migrated: true });
		}
		expect(isLegacyVoice("ryan")).toBe(false);
		expect(isLegacyVoice("local:abc")).toBe(false);
	});

	test("one of My voices speaks only on its own platform; one that is gone says so", () => {
		expect(judgeVoice("local:a1", MM, { own: { name: "Иван", platform: "minimax" } })).toMatchObject({ ok: true, kind: "mine", id: "local:a1" });
		expect(judgeVoice("local:a1", MM28, { own: { name: "Иван", platform: "minimax" } }).ok).toBe(true);
		expect(message(judgeVoice("local:a1", QWEN, { own: { name: "Иван", platform: "minimax" } }))).toBe("«Иван» is a MiniMax voice. Switch the voice model to MiniMax, or add the voice again for Qwen3 TTS.");
		// ElevenLabs can't clone: the sentence doesn't send him to add a voice there
		expect(message(judgeVoice("local:a1", EL, { own: { name: "Иван", platform: "qwen" } }))).toBe("«Иван» is a Qwen3 TTS voice. Switch the voice model to Qwen3 TTS, or choose a ElevenLabs voice.");
		expect(message(judgeVoice("local:gone", QWEN, { own: null }))).toBe("This voice is no longer on this Mac. Choose another voice.");
	});

	test("the looks are Qwen's: offered with it, refused elsewhere", () => {
		expect(judgeVoice("trend:narrator", QWEN, { look: true })).toMatchObject({ ok: true, kind: "look", id: "trend:narrator" });
		const v = judgeVoice("trend:narrator", MM, { look: true });
		expect(v.ok === false && v.why).toBe("other-platform");
		expect(message(v)).toContain("Switch the voice model to Qwen3 TTS");
	});

	test("a model that makes no voices (kie.ai, an old fal id) is refused with the platforms to choose from", () => {
		expect(message(judgeVoice("ryan", { id: "elevenlabs/tts/turbo-v2.5", title: "ElevenLabs Turbo" }))).toBe("ElevenLabs Turbo makes no voices. Choose a voice model: Qwen3 TTS, MiniMax, ElevenLabs, Qwen3 TTS · own card, Chatterbox Multilingual · own card.");
	});

	test("no refusal names another API or apologises", () => {
		const all = [judgeVoice("mm:Calm_Woman", QWEN), judgeVoice("nonsense", MM), judgeVoice("local:x", EL, { own: null }), judgeVoice("ryan", { id: "x", title: "X" })].map(message).join(" ");
		expect(all).not.toMatch(/fal\.ai|kie\.ai|ArgoLink|OpenFilm|sorry|try again|unfortunately/i);
	});
});

describe("the voice a draft holds when the voice model changes", () => {
	const saved = [
		{ id: "local:q", platform: "qwen" as const },
		{ id: "local:m", platform: "minimax" as const },
	];
	test("a voice of the new model's platform survives; any other goes to the model's first ready voice", () => {
		expect(voiceForModel("mm:Calm_Woman", MM.id, saved)).toBe("mm:Calm_Woman");
		expect(voiceForModel("mm:Calm_Woman", MM28.id, saved)).toBe("mm:Calm_Woman");
		expect(voiceForModel("mm:Calm_Woman", QWEN.id, saved)).toBe("ryan");
		expect(voiceForModel("ryan", MM.id, saved)).toBe("mm:Determined_Man");
		expect(voiceForModel("serena", EL.id, saved)).toBe("el:Alicia");
		expect(voiceForModel("el:Roger", EL.id, saved)).toBe("el:Roger");
		expect(voiceForModel("trend:narrator", QWEN.id, saved)).toBe("trend:narrator");
		expect(voiceForModel("trend:narrator", MM.id, saved)).toBe("mm:Determined_Man");
	});
	test("My voices follow their platform; before the list is read nothing is judged", () => {
		expect(voiceForModel("local:m", MM.id, saved)).toBe("local:m");
		expect(voiceForModel("local:m", QWEN.id, saved)).toBe("ryan");
		expect(voiceForModel("local:q", EL.id, saved)).toBe("el:Alicia");
		expect(voiceForModel("local:gone", QWEN.id, saved)).toBe("ryan");
		expect(voiceForModel("local:m", QWEN.id, undefined)).toBe("local:m");
	});
	test("a new draft and what older builds saved start on the first ready voice; the user's own sound is left alone", () => {
		for (const old of ["", undefined, "clone", "svc:openai:alloy", "fal-el:Rachel"]) {
			expect(voiceForModel(old, QWEN.id, saved)).toBe("ryan");
			expect(voiceForModel(old, MM.id, saved)).toBe("mm:Determined_Man");
		}
		for (const own of ["file", "timeline", "media:abc"]) expect(voiceForModel(own, MM.id, saved)).toBe(own);
	});
});

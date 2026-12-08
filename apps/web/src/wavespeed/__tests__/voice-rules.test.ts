import { describe, expect, test } from "bun:test";
import { MODAL_TTS } from "@/modal/models";
import { OWN_TTS } from "../voice-platforms";
import { isLegacyVoice, judgeVoice, voiceForModel } from "../voice-rules";

const QWEN = { id: MODAL_TTS, title: "Qwen3 TTS" };
const OWN = { id: OWN_TTS, title: "Qwen3 TTS" };
const message = (v: ReturnType<typeof judgeVoice>) => (v.ok ? "" : v.message);

describe("which voice Modal Qwen may speak with", () => {
	test("an established ready voice works with both the Modal and legacy own model ids", () => {
		for (const model of [QWEN, OWN]) expect(judgeVoice("own:ryan", model)).toMatchObject({ ok: true, kind: "ready", id: "own:ryan", voice: "Ryan", migrated: false });
	});

	test("older non-voice ids migrate to the first established Qwen voice", () => {
		for (const old of ["clone", "svc:elevenlabs:21m00", "fal-el:Rachel", "", undefined, null]) {
			expect(isLegacyVoice(old)).toBe(true);
			expect(judgeVoice(old, QWEN)).toMatchObject({ ok: true, id: "own:ryan", voice: "Ryan", migrated: true });
		}
		expect(isLegacyVoice("own:ryan")).toBe(false);
		expect(isLegacyVoice("local:abc")).toBe(false);
		for (const old of ["George", "Alicia", "Calm_Woman"]) expect(judgeVoice(old, QWEN)).toMatchObject({ ok: true, id: "own:ryan", voice: "Ryan", migrated: true });
		expect(message(judgeVoice("Calm_Womn", QWEN))).toContain("has no voice");
	});

	test("retired service ids and unknown names are never mistaken for a Qwen speaker", () => {
		for (const id of ["mm:Calm_Woman", "el:Roger", "nonsense"]) expect(message(judgeVoice(id, QWEN))).toContain("Qwen3 TTS has no voice");
		expect(judgeVoice("ryan", QWEN)).toMatchObject({ ok: true, id: "own:ryan", voice: "Ryan", migrated: true });
		expect(message(judgeVoice("trend:not-a-look", QWEN))).toContain("has no voice");
	});

	test("Qwen samples saved under qwen or own are compatible; MiniMax samples stay separate", () => {
		for (const platform of ["qwen", "own"] as const)
			expect(judgeVoice("local:a1", QWEN, { own: { name: "Иван", platform } })).toMatchObject({ ok: true, kind: "mine", id: "local:a1" });
		const verdict = judgeVoice("local:m1", QWEN, { own: { name: "Диктор", platform: "minimax" } });
		expect(verdict.ok === false && verdict.why).toBe("other-platform");
		expect(message(verdict)).toContain("is a minimax voice");
		expect(message(judgeVoice("local:gone", QWEN, { own: null }))).toBe("This voice is no longer on this Mac. Choose another voice.");
	});

	test("looks remain Qwen looks, and unsupported models name only the real offer", () => {
		expect(judgeVoice("trend:narrator", QWEN, { look: true })).toMatchObject({ ok: true, kind: "look", id: "trend:narrator" });
		expect(message(judgeVoice("own:ryan", { id: "modal/chatterbox-mtl", title: "Chatterbox" }))).toBe("Chatterbox makes no voices. Choose a voice model: Qwen3 TTS, Qwen3 TTS · WaveSpeed.");
	});

	test("a validated synthetic VoiceDesign id survives as itself; malformed ids do not", () => {
		const id = "vd-russian-female-senior-warm-calm";
		expect(judgeVoice(id, QWEN)).toMatchObject({ ok: true, kind: "ready", id, voice: id, name: "Warm female · calm" });
		expect(voiceForModel(id, QWEN.id, [])).toBe(id);
		expect(message(judgeVoice("vd-russian-female-senior-warm-calm/../../x", QWEN))).toContain("has no voice");
	});
});

describe("the voice a draft holds when its model changes", () => {
	const saved = [
		{ id: "local:q", platform: "qwen" as const },
		{ id: "local:o", platform: "own" as const },
		{ id: "local:m", platform: "minimax" as const },
	];

	test("both old Qwen sample platform ids survive; a retired service sample falls back", () => {
		for (const model of [QWEN.id, OWN.id]) {
			expect(voiceForModel("local:q", model, saved)).toBe("local:q");
			expect(voiceForModel("local:o", model, saved)).toBe("local:o");
			expect(voiceForModel("local:m", model, saved)).toBe("own:ryan");
			expect(voiceForModel("own:ryan", model, saved)).toBe("own:ryan");
			expect(voiceForModel("trend:narrator", model, saved)).toBe("trend:narrator");
		}
	});

	test("before saved voices are read a local id is left alone; legacy and user's own sound keep their rules", () => {
		expect(voiceForModel("local:q", QWEN.id, undefined)).toBe("local:q");
		for (const old of ["", undefined, "clone", "svc:openai:alloy", "fal-el:Rachel"]) expect(voiceForModel(old, QWEN.id, saved)).toBe("own:ryan");
		for (const own of ["file", "timeline", "media:abc"]) expect(voiceForModel(own, QWEN.id, saved)).toBe(own);
	});
});

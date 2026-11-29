import { beforeAll, describe, expect, test } from "bun:test";
import { falModel } from "@/fal/models";
import { useStudioStore } from "@/studio/client/studio-store";
import { chooseVoice, findVoice, speaks, voiceChoices, voiceListing, langOf } from "../voice-choice";

// Claude's connector lists and accepts exactly the voices the pickers offer under a speech model, and refuses the rest in
// the server's own sentence (wavespeed/voice-rules.ts) with what to pass instead.
const QWEN = falModel("wavespeed-ai/qwen3-tts/text-to-speech") as NonNullable<ReturnType<typeof falModel>>;
const MM = falModel("minimax/speech-2.6-turbo") as NonNullable<ReturnType<typeof falModel>>;
const EL = falModel("elevenlabs/eleven-v4-turbo") as NonNullable<ReturnType<typeof falModel>>;

beforeAll(() => {
	useStudioStore.setState({
		server: {
			voices: [
				{ id: "local:q1", name: "Мой голос", createdAt: 1, seconds: 12, platform: "qwen" },
				{ id: "local:m1", name: "Диктор", createdAt: 2, seconds: 14, platform: "minimax" },
			],
		} as never,
	});
});

describe("the connector's voices", () => {
	test("the list under a model is its platform's ready voices and the voices added for it — nothing else (no invented looks, WISHES 165)", () => {
		const q = voiceChoices(QWEN).map((v) => v.id);
		const m = voiceChoices(MM).map((v) => v.id);
		const e = voiceChoices(EL).map((v) => v.id);
		expect(q).toContain("ryan");
		expect(q).toContain("local:q1");
		expect(q.some((id) => id.startsWith("trend:"))).toBe(false);
		expect(q.some((id) => /^(mm|el|svc|fal-el):/.test(id) || id === "local:m1")).toBe(false);
		expect(m.filter((id) => id.startsWith("mm:")).length).toBe(17);
		expect(m).toContain("local:m1");
		expect(m.some((id) => id === "ryan" || id === "local:q1" || /^(el|trend|svc|fal-el):/.test(id))).toBe(false);
		expect(e.length).toBe(41);
		expect(e.every((id) => id.startsWith("el:"))).toBe(true);
		expect(voiceChoices({ id: "kie/any" })).toEqual([]);
	});

	test("a voice is found by its id, its model name or its list name — in the model's own list only", () => {
		expect(findVoice(voiceChoices(MM), "Calm_Woman")?.id).toBe("mm:Calm_Woman");
		expect(findVoice(voiceChoices(MM), "calm woman")?.id).toBe("mm:Calm_Woman");
		expect(findVoice(voiceChoices(EL), "Roger")?.id).toBe("el:Roger");
		expect(findVoice(voiceChoices(QWEN), "Диктор")).toBeUndefined();
		expect(findVoice(voiceChoices(MM), "Диктор")?.id).toBe("local:m1");
	});

	test("no speaker is the model's first ready voice; a voice of the model is accepted", () => {
		expect(chooseVoice("", QWEN)).toMatchObject({ choice: { id: "ryan" } });
		expect(chooseVoice("", MM)).toMatchObject({ choice: { id: "mm:Determined_Man" } });
		expect(chooseVoice("clone", EL)).toMatchObject({ choice: { id: "el:Alicia" } });
		expect(chooseVoice("mm:Calm_Woman", MM)).toMatchObject({ choice: { id: "mm:Calm_Woman", kind: "ready" } });
		expect(chooseVoice("Диктор", MM)).toMatchObject({ choice: { id: "local:m1", kind: "mine" } });
	});

	test("another platform's voice: the server's sentence, and the model to pass for this call", () => {
		const a = chooseVoice("mm:Calm_Woman", QWEN) as { error: string };
		expect(a.error).toBe('«Calm Woman» is a MiniMax voice. Switch the voice model to MiniMax, or choose a Qwen3 TTS voice. For this call only: model:"minimax/speech-2.5-turbo-preview".');
		const b = chooseVoice("vivian", MM) as { error: string };
		expect(b.error).toContain("«Vivian» is a Qwen3 TTS voice");
		expect(b.error).toContain('model:"wavespeed-ai/qwen3-tts/text-to-speech"');
		const c = chooseVoice("Roger", QWEN) as { error: string };
		expect(c.error).toContain("is a ElevenLabs voice");
		// one of My voices made for MiniMax, named under Qwen
		const d = chooseVoice("Диктор", QWEN) as { error: string };
		expect(d.error).toContain("«Диктор» is a MiniMax voice");
		expect(d.error).toContain('model:"minimax/');
	});

	test("an unknown name is an error with the nearest real ones, never a default", () => {
		const r = chooseVoice("Calm_Womn", MM) as { error: string };
		expect(r.error).toContain("MiniMax has no voice «Calm_Womn»");
		expect(r.error).toContain("mm:Calm_Woman");
		expect((chooseVoice("svc-something", QWEN) as { error: string }).error).toContain("Qwen3 TTS has no voice");
	});

	test("languages follow the model: Qwen has no Turkish, MiniMax has, ElevenLabs reads any from the text", () => {
		const tr = langOf("tr");
		expect(tr?.en).toBe("Turkish");
		if (!tr) return;
		expect(speaks(tr, QWEN)).toBe(false);
		expect(speaks(tr, MM)).toBe(true);
		expect(speaks(tr, EL)).toBe(true);
	});

	test("the listing names the model, only its voices, and the other platforms as models for one call", async () => {
		const q = await voiceListing("", QWEN, []);
		expect(q).toContain("Qwen3 TTS");
		expect(q).toContain("ryan");
		expect(q).not.toMatch(/\bmm:|\bel:|svc:|fal-el:|fal\.ai/);
		expect(q).toContain("minimax/speech-2.5-turbo-preview");
		const m = await voiceListing("woman", MM, []);
		expect(m).toContain("mm:Calm_Woman");
		expect(m).not.toContain("mm:Determined_Man");
		expect(m).not.toMatch(/\bryan\b|\bel:/);
		const e = await voiceListing("", EL, []);
		expect(e).toContain("el:Roger");
		expect(e).toContain("no language field");
		expect(await voiceListing("turkish", QWEN, [])).toContain("Qwen3 TTS has no Turkish language");
	});
});

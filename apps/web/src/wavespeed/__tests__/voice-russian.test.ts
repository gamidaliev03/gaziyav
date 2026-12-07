import { describe, expect, test } from "bun:test";
import { RU, RU_PATTERNS } from "@/i18n/ru";
import { MODAL_TTS } from "@/modal/models";
import { VOICE_PLATFORMS } from "../voice-platforms";
import { judgeVoice, VOICE_REFUSALS } from "../voice-rules";

function ru(text: string): string {
	if (RU[text] !== undefined) return RU[text];
	for (const [re, to] of RU_PATTERNS as Array<[RegExp, string | ((...a: string[]) => string)]>) {
		if (!re.test(text)) continue;
		const out = typeof to === "string" ? text.replace(re, to) : text.replace(re, to as never);
		if (out !== text) return out;
	}
	return text;
}
const russian = (text: string) => /[а-яё]/i.test(ru(text)) && ru(text) !== text;

describe("the Modal voices and lipsync area in Russian", () => {
	test("active page and execution strings have Russian lines", () => {
		for (const s of [
			"Add voice",
			"For {platform} voice models",
			"From a file…",
			"From the timeline",
			"10–30 s of one person talking",
			"Name of the voice",
			"This is my voice, or the person agreed to have it cloned",
			"On {platform} adding a voice is free.",
			"Select the clip on the timeline first",
			"This clip has no sound of its own.",
			"The voice wasn't added.",
			"Sending the recording",
			"Taking the voice sample",
			"Hearing what it says",
			"Connect Modal first: Settings → Services.",
			"voicing on Modal",
			"sending the piece to Modal",
			"needs a {api} key",
			"new voice {p}",
			"Voice model",
			"My voices",
			"Ready voices",
		])
			expect([s, russian(s)]).toEqual([s, true]);
	});

	test("every offered Qwen voice's tone has Russian", () => {
		for (const tone of new Set(VOICE_PLATFORMS.flatMap((p) => p.voices.flatMap((v) => (v.tone ? [v.tone] : []))))) expect([tone, russian(tone)]).toEqual([tone, true]);
	});

	test("the active sample-clone line says free, with no paid MiniMax price requirement", () => {
		expect(RU["On {platform} adding a voice is free."]).toContain("бесплатно");
	});

	test("voice and lipsync refusals come out in Russian with their model names intact", () => {
		const QWEN = { id: MODAL_TTS, title: "Qwen3 TTS" };
		const said = (v: ReturnType<typeof judgeVoice>) => (v.ok ? "" : v.message);
		const lines = [
			said(judgeVoice("mm:Calm_Woman", QWEN)),
			said(judgeVoice("local:x", QWEN, { own: null })),
			said(judgeVoice("local:x", QWEN, { own: { name: "Диктор", platform: "minimax" } })),
			said(judgeVoice("own:ryan", { id: "modal/chatterbox-mtl", title: "Chatterbox" })),
			VOICE_REFUSALS.untrained("Иван"),
			VOICE_REFUSALS.language("Qwen3 TTS", "Turkish"),
			VOICE_REFUSALS.language("Qwen3 TTS", "klingon"),
			VOICE_REFUSALS.noModel("x/y"),
			VOICE_REFUSALS.noCloning("Chatterbox"),
			"Qwen3 TTS on Modal reads a saved voice sample for each speech job; standalone voice training is not available.",
			"There is no Modal lipsync model «old/model». Choose a model from the Modal catalog.",
			"Modal has no lipsync model for old/model.",
			"LatentSync 1.6 on Modal does not support a seed. Run another take without a seed.",
			"TBDub Teacher on Modal does not support lip guidance.",
			"LatentSync 1.6 on Modal does not support Sync length modes. Choose the length in the editor.",
			"Only 4 s of speech here — use 10–30 s of one person talking, so the voice sounds like them.",
			"No speech found in this recording — use 10–30 s of one person talking.",
		];
		for (const line of lines) expect([line, russian(line)]).toEqual([line, true]);
		expect(ru(said(judgeVoice("mm:Calm_Woman", QWEN)))).toBe("У Qwen3 TTS нет голоса «Calm_Woman». Выберите голос из списка.");
		expect(ru(VOICE_REFUSALS.language("Qwen3 TTS", "Turkish"))).toBe("У модели Qwen3 TTS нет языка: турецкий. Выберите другой язык или другую модель голоса.");
	});

	test("no line of the area names a retired API or asks to try again", () => {
		const mine = Object.entries(RU).filter(([en]) => /voice|clone/i.test(en) && /WaveSpeed|platform|Clone for|adding a voice/.test(en));
		for (const [en, text] of mine) expect(`${en} ${text}`).not.toMatch(/fal\.ai|ArgoLink|OpenFilm|Open Motion|ещё раз попроб|try again/i);
	});
});

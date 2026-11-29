import { describe, expect, test } from "bun:test";
import { RU, RU_PATTERNS } from "@/i18n/ru";
import { VOICE_PLATFORMS } from "../voice-platforms";
import { judgeVoice, VOICE_REFUSALS } from "../voice-rules";

// Every sentence of the voices area reaches the Russian interface in Russian: the page's strings by their exact line,
// the server's refusals (they carry names and prices) by their pattern (src/i18n/ru-1127-voices.ts).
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

describe("the voices area in Russian", () => {
	test("the page's strings have their lines", () => {
		for (const s of [
			"Add voice",
			"For {platform} voice models",
			"From a file…",
			"From the timeline",
			"10–30 s of one person talking",
			"Name of the voice",
			"This is my voice, or the person agreed to have it cloned",
			"On {platform} adding a voice is free.",
			"A clone on {platform} costs {price}, more than a dollar, once per voice.",
			"A clone on {platform} costs {price}, once per voice.",
			"Clone for {price}",
			"Select the clip on the timeline first",
			"This clip has no sound of its own.",
			"The voice wasn't added.",
			"Sending the recording",
			"Taking the voice sample",
			"Hearing what it says",
			"Training the voice on WaveSpeed",
			"Add your WaveSpeed key to voice text.",
			"Voicing the text on WaveSpeed",
			"needs a {api} key",
			"new voice {p}",
			"Voice model",
			"My voices",
			"Ready voices",
		])
			expect([s, russian(s)]).toEqual([s, true]);
	});

	test("every ready voice's line under its name has Russian", () => {
		for (const tone of new Set(VOICE_PLATFORMS.flatMap((p) => p.voices.flatMap((v) => (v.tone ? [v.tone] : []))))) expect([tone, russian(tone)]).toEqual([tone, true]);
	});

	test("the price line says «more than a dollar» in words beside the digits", () => {
		expect(RU["A clone on {platform} costs {price}, more than a dollar, once per voice."]).toContain("больше доллара");
		expect(RU["A clone on {platform} costs {price}, more than a dollar, once per voice."]).toContain("{price}");
		expect(RU["On {platform} adding a voice is free."]).toContain("бесплатно");
	});

	test("the server's refusals come out in Russian, with their names and prices in place", () => {
		const QWEN = { id: "wavespeed-ai/qwen3-tts/text-to-speech", title: "Qwen3 TTS" };
		const MM = { id: "minimax/speech-2.6-turbo", title: "MiniMax Speech 2.6 Turbo" };
		const said = (v: ReturnType<typeof judgeVoice>) => (v.ok ? "" : v.message);
		const lines = [
			said(judgeVoice("mm:Calm_Woman", QWEN)),
			said(judgeVoice("ryan", MM)),
			said(judgeVoice("nonsense", MM)),
			said(judgeVoice("local:x", QWEN, { own: null })),
			said(judgeVoice("local:x", QWEN, { own: { name: "Иван", platform: "minimax" } })),
			said(judgeVoice("ryan", { id: "kie/x", title: "Some model" })),
			VOICE_REFUSALS.untrained("Иван"),
			VOICE_REFUSALS.language("Qwen3 TTS", "Turkish"),
			VOICE_REFUSALS.language("Qwen3 TTS", "klingon"),
			VOICE_REFUSALS.noModel("x/y"),
			VOICE_REFUSALS.noCloning("ElevenLabs"),
			VOICE_REFUSALS.confirmPrice("MiniMax", "$1.60"),
			VOICE_REFUSALS.priceChanged("MiniMax", "$1.60"),
			"Only 4 s of speech here — use 10–30 s of one person talking, so the voice sounds like them.",
			"No speech found in this recording — use 10–30 s of one person talking.",
		];
		for (const line of lines) expect([line, russian(line)]).toEqual([line, true]);
		expect(ru(said(judgeVoice("mm:Calm_Woman", QWEN)))).toBe("«Calm Woman» — голос MiniMax. Переключите модель голоса на MiniMax или выберите голос Qwen3 TTS.");
		expect(ru(VOICE_REFUSALS.confirmPrice("MiniMax", "$1.60"))).toBe("Клон голоса на MiniMax стоит $1.60, один раз за голос. Подтвердите цену, чтобы продолжить.");
		expect(ru(VOICE_REFUSALS.language("Qwen3 TTS", "Turkish"))).toBe("У модели Qwen3 TTS нет языка: турецкий. Выберите другой язык или другую модель голоса.");
		expect(ru(said(judgeVoice("local:x", QWEN, { own: { name: "Иван", platform: "minimax" } })))).toBe("«Иван» — голос MiniMax. Переключите модель голоса на MiniMax или добавьте голос заново для Qwen3 TTS.");
	});

	test("no line of the area names a service that is never shown, or asks to try again", () => {
		const mine = Object.entries(RU).filter(([en]) => /voice|clone/i.test(en) && /WaveSpeed|platform|Clone for|adding a voice/.test(en));
		for (const [en, text] of mine) expect(`${en} ${text}`).not.toMatch(/fal\.ai|ArgoLink|OpenFilm|Open Motion|ещё раз попроб|try again/i);
	});
});

import { describe, expect, test } from "bun:test";
import { speakLocal, TTS_MAX_CHARS, TTS_MODEL_BYTES } from "./tts";
import { ACCENT, VOICE } from "./tts-models";
import { phrases, phonemes } from "./tts-russian";
import { speechWav } from "./tts-wav";

describe("Russian speech on demand", () => {
	test("checks input and cancellation before attempting a worker or a download", async () => {
		const controller = new AbortController();
		const reports: number[] = [];
		const options = { signal: controller.signal, progress: (p: number) => reports.push(p) };
		for (const text of ["", "…", "Hello", "Привет, world", "23 дня", "т+ест+", "м+олок+о", "ю".repeat(TTS_MAX_CHARS + 1)]) {
			await expect(speakLocal(text, options)).rejects.toThrow(/русском|числа|ударной|знаков/);
		}
		controller.abort();
		await expect(speakLocal("Добрый день.", options)).rejects.toHaveProperty("name", "AbortError");
		expect(reports).toEqual([]);
		expect(TTS_MODEL_BYTES).toBe(ACCENT.bytes + VOICE.bytes);
	});

	test("explicit stress and ё override prediction, consonants keep their softness", async () => {
		const unused = async () => { throw new Error("unexpected prediction"); };
		const castle = await phonemes({ text: "з+амок.", predict: unused });
		const lock = await phonemes({ text: "зам+ок.", predict: unused });
		expect(castle.stress).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
		expect(lock.stress).toEqual([0, 0, 0, 0, 1, 0, 0, 0]);
		expect(castle.tokens).not.toEqual(lock.tokens);
		expect((await phonemes({ text: "лёд!", predict: unused })).tokens).toEqual([1, 49, 54, 21, 8, 2]);
	});

	test("keeps every word, punctuation and the last fragment within the model's input limit", async () => {
		const text = "утро! как дела? " + "яичная ".repeat(100) + "конец";
		const lines = phrases(text);
		expect(lines.slice(0, 2)).toEqual(["утро!", "как дела?"]);
		expect(lines.join(" ").match(/[а-яё]+/g)).toEqual(text.match(/[а-яё]+/g));
		expect(lines.at(-1)).toEndWith("конец.");
		for (const line of lines) {
			const { tokens, stress } = await phonemes({ text: line, predict: async (word) => word.search(/[аеёиоуюяыэ]/) });
			expect(tokens.length).toBeLessThan(512);
			expect(tokens.length).toBe(stress.length);
			expect(tokens).not.toContain(4);
		}
	});

	test("writes real mono PCM16 and inserts a pause only between sentences", async () => {
		const wav = speechWav([new Float32Array([-2, 2]), new Float32Array([0.5])]);
		const view = new DataView(await wav.arrayBuffer());
		expect(wav.type).toBe("audio/wav");
		expect(view.getUint32(0)).toBe(0x52494646);
		expect(view.getUint32(4, true)).toBe(wav.size - 8);
		expect(view.getUint32(8)).toBe(0x57415645);
		expect(view.getUint16(20, true)).toBe(1);
		expect(view.getUint16(22, true)).toBe(1);
		expect(view.getUint32(24, true)).toBe(24000);
		expect(view.getUint16(34, true)).toBe(16);
		expect(view.getUint32(40, true)).toBe((3 + 3840) * 2);
		expect(view.getInt16(44, true)).toBe(-32767);
		expect(view.getInt16(46, true)).toBe(32767);
		expect(view.getInt16(48, true)).toBe(0);
		expect(view.getInt16(wav.size - 2, true)).toBe(16384);
	});

	test("rejects empty, silent and non-finite output", () => {
		expect(() => speechWav([])).toThrow();
		for (const sample of [0, Number.NaN, Infinity]) expect(() => speechWav([new Float32Array([sample])])).toThrow();
	});
});

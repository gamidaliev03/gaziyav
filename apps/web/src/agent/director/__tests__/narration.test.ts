import { expect, test } from "bun:test";
import { narrationLines, splitVoiceBrief, narrationTiming, voiceTakes } from "../narration";
import { readCutBrief } from "../plan";
import { speechWav } from "@/web/local/tts-wav";

test("spoken requests never override the cut", () => {
	const { edit, script } = splitVoiceBrief("Рилс 9:16 под музыку. Озвучь: «Без музыки. Всё наоборот!»");
	expect(script).toBe("Без музыки. Всё наоборот!");
	expect(readCutBrief(edit)).toMatchObject({ music: true, aspect: "9:16" });
	expect(splitVoiceBrief("Озвучь: Утро.")).toEqual({ edit: "", script: "Утро." });
	expect(splitVoiceBrief("Титр «Голос»").script).toBeNull();
	expect(splitVoiceBrief("Reel 4:5. Voice-over: «Это мой дом»").script).toBe("Это мой дом");
});

test("captions match the original words and fit the complete audio even at fractional fps", () => {
	const lines = narrationLines("Однаж+ды.\n Два! Три?");
	expect(lines).toHaveLength(3);
	const take = speechWav([new Float32Array(24731).fill(0.1)]);
	const takes = voiceTakes(lines, [take, take, take]);
	expect(takes[0].line).toBe("Однажды.");
	for (const fps of [24, 24000 / 1001, 30000 / 1001, 60]) {
		const { cues, frames } = narrationTiming(takes, fps);
		for (const [index, cue] of cues.entries()) {
			expect(cue.frames).toBeGreaterThanOrEqual(cue.seconds * fps);
			expect(cue.start + cue.frames).toBeLessThan(cues[index + 1]?.start ?? frames);
		}
	}
	expect(() => narrationLines("Фраза. ".repeat(9))).toThrow("lines");
	expect(() => narrationLines("а".repeat(73))).toThrow("length");
	expect(() => voiceTakes(lines, [take])).toThrow("audio");
});

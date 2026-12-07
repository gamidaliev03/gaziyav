import { describe, expect, test } from "bun:test";
import { speechStyle } from "../generate";

describe("the Style field reaches the speech model", () => {
	test("the language instruction and the typed style are both kept", () => {
		expect(
			speechStyle({
				voiceInstruction: "Speak natural Russian with clear pronunciation and its native accent.",
				typed: "excited, whisper",
			}),
		).toBe("Speak natural Russian with clear pronunciation and its native accent. excited, whisper");
	});

	test("a VoiceDesign description with the text's language keeps the typed style after it", () => {
		expect(
			speechStyle({
				voiceInstruction: "A warm and rounded adult female voice, calm, measured delivery. Speak natural Russian with clear pronunciation.",
				typed: "like a documentary narrator",
			}),
		).toBe("A warm and rounded adult female voice, calm, measured delivery. Speak natural Russian with clear pronunciation. like a documentary narrator");
	});

	test("no instruction and no style is no instruction (never an empty field)", () => {
		expect(speechStyle({})).toBeUndefined();
		expect(speechStyle({ typed: "   " })).toBeUndefined();
		expect(speechStyle({ typed: "calm" })).toBe("calm");
	});
});

import { expect, test } from "bun:test";
import { soundStepHome, soundStepPreset } from "@/neural/sound-steps";

test("baked sound steps route to the selected media type's real inspector section", () => {
	expect(soundStepHome("ai.voiceEnhance", "audio")).toBe("audio.enhanceVoice@basic");
	expect(soundStepHome("ai.separate", "audio")).toBe("audio.separate@basic");
	expect(soundStepHome("ai.voiceChange", "video")).toBe("audio.voiceChanger@audio");
	expect(soundStepHome("ai.voiceChange", "image")).toBeUndefined();
	expect(soundStepHome("ai.deflicker", "video")).toBeUndefined();
	expect(soundStepPreset("ai.voiceChange", { voice: "robot" })).toBe("Robot");
});

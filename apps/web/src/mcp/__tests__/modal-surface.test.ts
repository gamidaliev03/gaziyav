import { describe, expect, test } from "bun:test";
import { GENERATE_TOOL, SURFACE } from "../surface";

const tool = (name: string) => SURFACE.find((item) => item.name === name);

describe("the MCP media surface", () => {
	test("generate and price_plan explain both services and how to check model capabilities", () => {
		const text = JSON.stringify([tool("generate"), tool("price_plan")]);
		expect(text).toContain("Modal");
		expect(text).toContain("WaveSpeed");
		expect(text).toContain("text | image | frames | reference");
		expect(text).toContain("480p | 720p");
		expect(text).not.toMatch(/kie\.ai|Vast|fal\.ai/);
	});

	test("image, video, TTS, sample-based voices and lipsync keep their connector contracts", () => {
		expect(GENERATE_TOOL).toMatchObject({ image: "ai_generate", video: "ai_generate", voice: "generate_voice", lipsync: "lipsync" });
		const generate = tool("generate");
		const properties = (generate?.parameters as { properties: Record<string, unknown> }).properties;
		for (const key of ["kind", "model", "mode", "from", "end", "refs", "speaker", "sound", "service"]) expect(properties).toHaveProperty(key);
		expect(JSON.stringify(generate)).toContain("sample-based voice");
		expect(JSON.stringify(properties.service)).toContain("Settings → Services controls the service");
	});
});

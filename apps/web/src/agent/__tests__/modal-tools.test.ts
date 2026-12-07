import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let tools: typeof import("@/agent/tools");
beforeAll(async () => {
	await installOpenCutWasm();
	tools = await import("@/agent/tools");
}, 60_000);

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("the agent's Modal generation surface", () => {
	test("ai_models and ai_generate advertise Modal and only implemented video modes", () => {
		const models = tools.TOOL_SPECS.find((tool) => tool.function.name === "ai_models");
		const generate = tools.TOOL_SPECS.find((tool) => tool.function.name === "ai_generate");
		const voice = tools.TOOL_SPECS.find((tool) => tool.function.name === "generate_voice");
		expect(models?.function.description).toContain("Modal");
		expect(generate?.function.description).toContain("Modal");
		expect(JSON.stringify(generate?.function.parameters)).toContain("text | image | frames | reference");
		expect(JSON.stringify(generate?.function.parameters)).toContain("480p or 720p");
		expect(JSON.stringify(generate)).toContain("extend");
		expect(JSON.stringify(generate)).not.toMatch(/WaveSpeed|kie\.ai|Vast|1080p|motion \| edit \| avatar/);
		expect(voice?.function.description).toContain("sample-based voices");
	});

	test.each(["motion", "edit", "avatar"])("%s is refused before catalog, upload or generation", async (mode: string) => {
		const fetched: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			fetched.push(url);
			if (url === "/api/cloud/status") return Response.json({ connected: true, name: "Modal" });
			throw new Error(`unexpected request before refusal: ${url}`);
		}) as typeof fetch;
		const answer = await tools.runTool("ai_generate", JSON.stringify({ kind: "video", mode, prompt: "test" }), new AbortController().signal);
		expect(answer.ok).toBe(false);
		expect(answer.content).toContain(`video mode "${mode}" is not available on Modal yet`);
		expect(answer.content).toContain("Nothing was spent");
		expect(fetched).toEqual(["/api/cloud/status"]);
	});
});


test("Extend is allowed and asks for the source clip instead of a provider refusal", async () => {
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		if (url === "/api/cloud/status") return Response.json({ connected: true, name: "Modal" });
		return Response.json({ models: [] });
	}) as typeof fetch;
	const answer = await tools.runTool("ai_generate", JSON.stringify({ kind: "video", mode: "extend", prompt: "continue" }), new AbortController().signal);
	expect(answer.content).not.toContain("not available on Modal yet");
	expect(answer.content).toContain("clip");
});

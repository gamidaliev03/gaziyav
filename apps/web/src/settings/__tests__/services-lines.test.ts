import { describe, expect, test } from "bun:test";
import type { JobId, JobRow } from "../jobs";
import { servicesBlock, servicesLines } from "../services-lines";

function row(id: JobId, service: string, app: string, project: string | null = null): JobRow {
	const name = service === "modal" ? "Modal" : service === "anthropic" ? "Claude" : service;
	const options = [app, ...(project ? [project] : [])].map((id) => ({ id, title: `Model ${id}`, api: service, needs: null, usable: true }));
	return {
		id,
		title: id,
		services: [{ id: service, name, needs: null, usable: true, start: app }],
		service,
		projectService: null,
		options,
		app,
		project,
	};
}

describe("Claude's service status", () => {
	test("keeps project model overrides and the separately configured text agent", () => {
		const rows = [
			row("image", "modal", "modal/h3-image-quick"),
			row("tts", "modal", "modal/qwen3-tts", "modal/qwen3-tts-clone"),
			row("llm", "anthropic", "claude-sonnet-5-5"),
			row("video-search", "pexels", "pexels"),
		];
		const lines = servicesLines(rows);
		expect(lines).toContain("Pictures: Modal · Model modal/h3-image-quick [modal/h3-image-quick]");
		expect(lines).toContain("Voice: Modal · Model modal/qwen3-tts-clone [modal/qwen3-tts-clone] (this project)");
		expect(lines).toContain("Text (translation, scripts): Claude · Model claude-sonnet-5-5 [claude-sonnet-5-5]");
		expect(lines).toContain("Stock video: pexels · Model pexels [pexels]");
		const block = servicesBlock(rows);
		expect(block).toContain("media runs on Modal");
		expect(block).not.toMatch(/WaveSpeed|kie\.ai|Vast|fal\.ai/);
	});
});

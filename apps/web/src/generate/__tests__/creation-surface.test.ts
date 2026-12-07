import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { STAGE_AT, toolModeFor, WIDE_AT } from "../components/tool-layout";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("shared AI creation surface", () => {
	test("narrow, wide and large-preview layouts change only at their documented breakpoints", () => {
		expect(toolModeFor(320)).toBe("narrow");
		expect(toolModeFor(WIDE_AT - 1)).toBe("narrow");
		expect(toolModeFor(WIDE_AT)).toBe("wide");
		expect(toolModeFor(STAGE_AT - 1)).toBe("wide");
		expect(toolModeFor(STAGE_AT)).toBe("stage");
	});

	test("result grids cannot force horizontal overflow in a narrow Media panel", () => {
		const cards = source("components/gen-card.tsx");
		expect(cards).toContain("minmax(min(100%,10.5rem),1fr)");
		expect(cards).toContain("minmax(min(100%,8.5rem),1fr)");
		expect(source("components/tool-layout.tsx")).toContain("clamp(19rem,34%,26rem)");
	});

	test("Image and Video expose one Modal model path, not provider or own-GPU queue switches", () => {
		for (const file of ["../cloud/components/point-view.tsx", "../cloud/components/video-composer.tsx"]) {
			const text = source(file);
			expect(text).not.toContain("ServiceSwitch");
			expect(text).not.toContain("QueueAction");
			expect(text).not.toContain("MachineLine");
			expect(text).toContain("data-point-generate");
		}
	});

	test("a Modal catalog refresh failure is visible instead of being swallowed", () => {
		const video = source("../cloud/components/video-composer.tsx");
		expect(video).toContain("if (!off) toast.error(e instanceof Error ? e.message : String(e));");
	});

	test("timeline Lipsync enters the main selected-clip flow, not the duplicate mini-window", () => {
		const tools = source("../extend/clip-tools.tsx");
		expect(tools).toContain('if (kind === "lipsync")');
		expect(tools).toContain("openLipsync({ trackId, elementId })");
		expect(tools).not.toContain("function LipsyncTool");
	});
});

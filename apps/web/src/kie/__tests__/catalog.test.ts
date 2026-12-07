import { describe, expect, test } from "bun:test";
import { videoDefaults, videoDefaultsOf, videoInput, videoModel, videoModelsFor, videoModes, videoProblem } from "../../fal/video";
import { KIE_VIDEO_DEFAULTS } from "../catalog";

const LEGACY_IDS = [
	"kling-3.0-omni/text-to-video#text",
	"kling-3.0-omni/reference-to-video#reference",
	"happyhorse-1-1/reference-to-video#reference",
	"wan/2-7-r2v#reference",
	"pixverse-v6/extend#extend",
];

describe("the retired kie catalog and the active Modal video catalog", () => {
	test("no hosted kie model or default resolves through the active catalog", () => {
		for (const id of LEGACY_IDS) expect(videoModel(id)).toBeUndefined();
		for (const id of Object.values(KIE_VIDEO_DEFAULTS)) expect(videoModel(id)).toBeUndefined();
		expect(videoModelsFor("reference", { fal: false, kie: true }).map((model) => model.id)).toEqual(["modal/h3-video-ref-quick/reference"]);
	});

	test("legacy key flags expose only real Modal modes and models", () => {
		expect(videoModes({ kie: true }).map((mode) => mode.id)).toEqual(["text", "image", "frames", "reference", "extend"]);
		for (const mode of videoModes({ wavespeed: true, kie: true })) {
			const models = videoModelsFor(mode.id, { wavespeed: true, kie: true });
			expect(models.length).toBeGreaterThan(0);
			for (const model of models) {
				expect(model.api).toBe("modal");
				expect(model.id.startsWith("modal/")).toBe(true);
				expect(model.resolutions ?? []).toEqual(expect.arrayContaining(["480p"]));
				expect(model.resolutions ?? []).not.toContain("1080p");
				expect(model.resolutions ?? []).not.toContain("2k");
			}
		}
	});

	test("every bundled Modal video mode resolves a default before the connected catalog loads", () => {
		const keys = { kie: false, backend: "modal" } as const;
		const defaults = videoDefaultsOf(keys);
		for (const { id } of videoModes(keys)) {
			expect(videoModel(defaults[id])?.mode).toBe(id);
		}
		const extend = videoModel(defaults.extend);
		expect(extend?.id).toBe("modal/h3-video-extend/extend");
		expect(extend && videoDefaults(extend).resolution).toBe("480p");
	});

	test("Extend uses its validated Modal adapter and carries the selected clip", () => {
		const model = videoModel("modal/h3-video-extend/extend");
		expect(model).toBeDefined();
		if (!model) return;
		expect(videoModelsFor("extend", { kie: false }).map((item) => item.id)).toEqual([model.id]);
		const options = { ...videoDefaults(model), prompt: "goes on" };
		expect(videoProblem(model, options, {})?.text).toBe("Pick the clip to continue.");
		expect(videoProblem(model, { ...options, prompt: "" }, { video: true })?.text).toBe("Describe what happens next.");
		expect(videoProblem(model, options, { video: true })).toBeNull();
		const input = videoInput(model, options, { video: "https://files.example/clip.mp4" });
		expect(input.video).toBe("https://files.example/clip.mp4");
		expect(input.prompt).toBe("goes on");
		expect(input.resolution).toBe("480p");
	});
});

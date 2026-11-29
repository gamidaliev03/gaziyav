// kie.ai as the fallback of an empty WaveSpeed: the same model when kie.ai has it, else kie.ai's starting model of the
// mode; never for an uncensored model. Every twin must be a real kie.ai id of that mode, for every WaveSpeed model.
import { describe, expect, test } from "bun:test";
import { KIE_IMAGES, KIE_VIDEO_MODELS } from "../../kie/catalog";
import { wsBuild, wsSnapshot } from "../../wavespeed/gen-catalog";
import { kieTwin, twinKey } from "../fallback";

const all = wsBuild(wsSnapshot().models);
const of = (id: string) => all.find((m) => m.id === id) ?? (() => { throw new Error(`no ${id} in the snapshot`); })();

describe("the kie.ai twin of a WaveSpeed model", () => {
	test("the same model by its name, whatever the spelling of its version", () => {
		expect(twinKey("Kling V3.0 Std")).toBe(twinKey("Kling 3.0"));
		expect(kieTwin(of("bytedance/seedance-2.0-mini/image-to-video"))).toEqual({ id: "bytedance/seedance-2-mini#image", title: "Seedance 2.0 Mini", same: true });
		expect(kieTwin(of("bytedance/seedance-2.0-mini/text-to-video"))).toMatchObject({ id: "bytedance/seedance-2-mini#text", same: true });
		expect(kieTwin(of("alibaba/wan-2.7/video-edit"))?.id).toMatch(/#edit$/);
		expect(kieTwin(of("kwaivgi/kling-v2-ai-avatar-standard"))?.id).toMatch(/#avatar$/);
	});

	test("an uncensored model has none; a model kie.ai doesn't have gets the mode's starting model, marked as not the same", () => {
		const spicy = all.filter((m) => m.spicy);
		expect(spicy.length).toBe(18);
		expect(spicy.every((m) => kieTwin(m) === undefined)).toBe(true);
		const other = kieTwin(of("wavespeed-ai/z-image/turbo-lora"));
		expect(other).toMatchObject({ id: "bytedance/seedream-v4-text-to-image", same: false });
	});

	test("every twin is a kie.ai model of the same kind and mode", () => {
		const video = new Map(KIE_VIDEO_MODELS.map((m) => [m.id, m.mode]));
		const pictures = new Set(KIE_IMAGES.map((m) => m.id));
		const wrong = all.filter((m) => {
			const twin = kieTwin(m);
			if (!twin) return !m.spicy;
			return m.kind === "image" ? !pictures.has(twin.id) : video.get(twin.id) !== m.mode;
		});
		expect(wrong.map((m) => m.id)).toEqual([]);
	});
});

import { expect, test } from "bun:test";
import { falModel } from "@/fal/models";
import { videoModel } from "@/fal/video";
import { modalGenModels } from "@/modal/gen-catalog";
import type { TProject } from "@/project/types";
import { prepareSavedModels, wsCatalog } from "../media-catalog";

const settings: TProject["settings"] = {
	fps: { numerator: 30, denominator: 1 },
	canvasSize: { width: 1080, height: 1920 },
	background: { type: "color", color: "#000" },
};

function board(model: string): TProject["boards"] {
	return {
		v: 1, shown: "b", list: [{
			id: "b", name: "Board", updatedAt: 0, view: { x: 0, y: 0, zoom: 1 }, edges: [],
			nodes: [{ id: "n", kind: "video", x: 0, y: 0, params: { model } }],
		}],
	};
}

test("an ordinary edit needs only Modal, a recovered board resolves the original model and price", async () => {
	expect(wsCatalog()).toBe(modalGenModels());
	await prepareSavedModels({ settings });
	await prepareSavedModels({ settings, boards: board("modal/h3-video-quick/text") });
	expect(wsCatalog("wavespeed")).toHaveLength(0);
	// A lookup before restoration must not leave the video picker with an empty cache.
	expect(videoModel("unlisted/older-model")).toBeUndefined();

	const id = "alibaba/wan-2.6/image-to-video";
	const recovery = { settings, boards: board(id) };
	const original = JSON.stringify(recovery);
	await prepareSavedModels({ settings }, recovery);
	const desktop = (await import("@/wavespeed/gen-catalog")).wsCatalog("wavespeed");
	const saved = wsCatalog("wavespeed").find((model) => model.id === id);
	expect(saved?.usd).toBeGreaterThan(0);
	expect(saved).toEqual(desktop.find((model) => model.id === id));
	expect(falModel(id)?.usd).toBe(saved?.usd);
	expect(videoModel(id)?.title).toBe(saved?.title);
	expect(wsCatalog("wavespeed")).toBe(desktop);
	expect(JSON.stringify(recovery)).toBe(original);
	expect(wsCatalog()).toBe(modalGenModels());
});

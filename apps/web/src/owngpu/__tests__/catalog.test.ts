// The own card's catalog (docs/OWN-GPU.md §9, §10): the manifest's rows normalised like WaveSpeed's, only runnable own rows,
// the class and the seconds of a run, the table rows of voice and lipsync, nothing listed without a Vast key.
import { describe, expect, mock, test } from "bun:test";
import { FIXTURE } from "./fixture";

mock.module("../catalog-bundled", () => ({ BUNDLED: FIXTURE }));
const cat = await import("../catalog");
const models = await import("../../fal/models");

describe("the own catalog", () => {
	test("only own rows of a generator type with a class, seconds and a licence; the same schema fields as a paid row", () => {
		const all = cat.ownCatalog();
		// (InfiniteTalk is a window row too: a talking picture, the video window's avatar mode)
		// (an image-to-video row brings its «extend» row: the next clip from the last frame)
		expect(all.map((m) => m.ws.id)).toEqual(["own/z-image-turbo", "own/wan22-quick-t2v", "own/minimax-h3", "own/minimax-h3#extend", "own/infinitetalk"]);
		const z = cat.ownGenModel("own/z-image-turbo");
		expect(z?.ws.kind).toBe("image");
		expect(z?.ws.fields.map((f) => f.role)).toEqual(["prompt", "size", "seed"]);
		expect(cat.ownModelsFor("video", "text").map((m) => m.ws.id)).toEqual(["own/wan22-quick-t2v"]);
		expect(cat.ownModelsFor("video", "image").map((m) => m.ws.id)).toEqual(["own/minimax-h3"]);
		// a licence is information (its name and limits ride on the row), never a gate
		expect(cat.ownGenModel("own/minimax-h3")?.meta.licence).toMatchObject({
			name: "MiniMax Community",
			limits: "Free under its revenue limit; its use policy applies.",
		});
		expect(cat.ownGenModel("own/minimax-h3")?.ws.maker).toBe("MiniMax");
		expect(cat.ownGenModel("own/z-image-turbo")?.meta.proven).toBe(false);
	});
	test("the class: the row settings' card when the row runs on it, else fast; the seconds of a run", () => {
		const h3 = cat.ownGenModel("own/minimax-h3");
		if (!h3) throw new Error("no H3");
		// «Auto»: the cheapest class that runs it in a sensible time (wish 163) — the full H3 is slow on a 32 GB card, so big
		expect(cat.classFor(h3.meta)).toBe(cat.classOrder(h3.meta)[0]);
		expect(cat.classFor(h3.meta, "big")).toBe("big");
		expect(cat.classFor(h3.meta, "light")).toBe(cat.classOrder(h3.meta)[0]);
		const wan = cat.ownGenModel("own/wan22-quick-t2v");
		if (!wan) throw new Error("no Wan");
		expect(cat.ownSeconds(wan, "fast", { duration: 5 })).toBe(27);
		expect(cat.ownSeconds(wan, "fast", { duration: 8 })).toBeCloseTo(27 * 1.6, 6);
		expect(cat.ownSeconds(wan, "fast", { duration: 5 }, undefined, 20)).toBe(20);
	});
	test("the machine's own list refines the bundled one; an answer with nothing runnable keeps it", () => {
		cat.setLiveOwnRows([]);
		expect(cat.ownCatalog().length).toBe(5);
		cat.setLiveOwnRows([FIXTURE[0]]);
		expect(cat.ownCatalog().map((m) => m.ws.id)).toEqual(["own/z-image-turbo"]);
		cat.setOwnRowsForTest(FIXTURE);
	});
	test("voice and lipsync rows come from the same manifest (ids, packs, seconds), listed only with a Vast key", () => {
		cat.setOwnOnOffer(false);
		expect(models.modelsFor("tts").some((m) => m.api === "own")).toBe(false);
		expect(models.modelsFor("lipsync").some((m) => m.api === "own")).toBe(false);
		cat.setOwnOnOffer(true);
		expect(
			models
				.modelsFor("tts")
				.filter((m) => m.api === "own")
				.map((m) => m.id),
		).toEqual(["own/qwen3-tts"]);
		expect(
			models
				.modelsFor("clone")
				.filter((m) => m.api === "own")
				.map((m) => m.id),
		).toEqual(["own/qwen3-tts-clone"]);
		// only what the worker serves: InfiniteTalk, no LatentSync (its weights exist only as pickles)
		expect(
			models
				.modelsFor("lipsync")
				.filter((m) => m.api === "own")
				.map((m) => m.id),
		).toEqual(["own/infinitetalk"]);
		expect(models.falModel("own/latentsync-1.6")).toBeUndefined();
		expect(models.falModel("own/infinitetalk")?.title).toBe("InfiniteTalk · own card");
		expect(cat.OWN_TABLE_SECONDS["own/infinitetalk"]).toEqual({ cls: "fast", perUnit: 15, packs: ["infinitetalk"], downloadGb: 29.4, loadSeconds: 48 });
		// a speech row whose files are the same on the light card rents the cheapest card (its light figure)
		expect(cat.OWN_TABLE_SECONDS["own/qwen3-tts"]).toMatchObject({ cls: "light", perUnit: 30, packs: ["qwen3-tts"], loadSeconds: 12 });
		cat.setOwnOnOffer(false);
	});
	test("one service per job: a list keeps the own rows only when the job's chosen model is an own one", () => {
		const list = [{ id: "a", api: "wavespeed" }, { id: "b", api: "own" }, { id: "c", api: "kie" }, { id: "d" }];
		expect(cat.sameService(list, "own").map((m) => m.id)).toEqual(["b"]);
		expect(cat.sameService(list, "wavespeed").map((m) => m.id)).toEqual(["a", "c", "d"]);
		expect(cat.sameService(list, undefined).map((m) => m.id)).toEqual(["a", "c", "d"]);
	});
});

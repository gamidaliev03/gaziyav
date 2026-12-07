// Legacy own-card manifest normalization stays readable for old saved data, but none of its rows enter the active Modal catalog.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { FIXTURE } from "./fixture";

mock.module("../catalog-bundled", () => ({ BUNDLED: FIXTURE }));
const cat = await import("../catalog");
const models = await import("../../fal/models");

beforeEach(() => cat.setOwnRowsForTest(FIXTURE));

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
	test("legacy own voice and lipsync rows never enter the active catalog, with or without an old key", () => {
		for (const offered of [false, true]) {
			cat.setOwnOnOffer(offered);
			for (const kind of ["tts", "clone", "lipsync"] as const) expect(models.modelsFor(kind).some((m) => m.api === "own")).toBe(false);
			expect(models.modelsFor("tts").some((m) => m.id === "modal/qwen3-tts")).toBe(true);
			expect(models.modelsFor("clone").some((m) => m.id === "modal/qwen3-tts-clone")).toBe(true);
			expect(models.modelsFor("lipsync").some((m) => m.id === "modal/tbdub-teacher")).toBe(true);
			expect(models.falModel("own/latentsync-1.6")).toBeUndefined();
			expect(models.falModel("own/infinitetalk")).toBeUndefined();
		}
		cat.setOwnOnOffer(false);
	});
	test("one service per job: a list keeps the own rows only when the job's chosen model is an own one", () => {
		const list = [{ id: "a", api: "wavespeed" }, { id: "b", api: "own" }, { id: "c", api: "kie" }, { id: "d" }];
		expect(cat.sameService(list, "own").map((m) => m.id)).toEqual(["b"]);
		expect(cat.sameService(list, "wavespeed").map((m) => m.id)).toEqual(["a", "c", "d"]);
		expect(cat.sameService(list, undefined).map((m) => m.id)).toEqual(["a", "c", "d"]);
	});
});

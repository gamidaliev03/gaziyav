import { describe, expect, test } from "bun:test";
import type { FalStatus } from "../client";
import { keysOf } from "../client";
import { apiOf, chosenModel, comparable, FAL_DEFAULTS, FAL_TASKS, falModel, modelsFor } from "../models";
import { KIE_ONLY_MODES, manyKeys, onOffer, VIDEO_MODES, videoInput, videoModel, videoModelsFor, videoModes } from "../video";
import { modalGenModel } from "@/modal/gen-catalog";

const status = (ws: boolean, kie: boolean) => ({ key: ws, kie: { key: kie }, argo: { key: false } }) as unknown as FalStatus;

describe("Modal is the only generative-media provider", () => {
	test("legacy key flags cannot select another provider", () => {
		expect(keysOf(status(true, false))).toEqual({ wavespeed: true, fal: true, kie: false });
		for (const keys of [keysOf(status(true, true)), keysOf(status(false, true)), keysOf(status(false, false)), undefined]) {
			expect(onOffer(keys)).toEqual(["modal"]);
			expect(manyKeys(keys)).toBe(false);
			expect(videoModelsFor("text", keys).every((model) => model.api === "modal")).toBe(true);
		}
	});

	test("only modes backed by Modal inputs are offered", () => {
		expect(videoModes().map((mode) => mode.id)).toEqual(["text", "image", "frames", "reference", "extend"]);
		expect(VIDEO_MODES.map((mode) => mode.id)).toContain("avatar");
		expect(KIE_ONLY_MODES.map((mode) => mode.id)).toEqual(["extend"]);
		for (const mode of ["avatar", "motion", "edit"] as const) expect(videoModelsFor(mode)).toEqual([]);
		expect(videoModelsFor("reference").map((model) => model.id)).toContain("modal/h3-video-ref-quick/reference");
		for (const mode of ["text", "image", "frames", "extend"] as const) {
			const rows = videoModelsFor(mode);
			expect(rows.length).toBeGreaterThan(0);
			expect(rows.every((model) => model.api === "modal" && model.id.startsWith("modal/"))).toBe(true);
		}
		expect(videoModel("modal/wan22-a14b/frames")).toBeUndefined();
	});

	test("Qwen Image offers native 2K and the real reference adapter", () => {
		const qwen = modalGenModel("modal/qwen-image-2.1");
		expect(qwen).toBeDefined();
		expect(qwen?.fields.find((field) => field.name === "size_hd")?.default).toBe("2k");
		expect(qwen?.fields.find((field) => field.name === "size_hd")?.options).toEqual(["1k", "2k"]);
		const reference = modalGenModel("modal/h3-video-ref-quick/reference");
		expect(reference?.mode).toBe("reference");
		expect(reference?.fields.some((field) => field.name === "ref_images")).toBe(true);
	});

	test("MiniMax video exposes no 1080p, 2K or 4K option", () => {
		const model = videoModel("modal/h3-video-quick/text");
		expect(model?.resolutions).toEqual(["480p", "720p"]);
		expect(videoInput(model!, { prompt: "a cat", resolution: "1080p" }, {}).resolution).toBe("480p");
		for (const row of videoModelsFor("text").filter((model) => model.maker === "MiniMax")) {
			expect(row.resolutions?.every((resolution) => resolution === "480p" || resolution === "720p")).toBe(true);
			expect(row.title).not.toMatch(/1080p|2k|4k/i);
		}
	});
});

describe("one Modal model table per task", () => {
	test("media is Modal-only and sorted by its local estimate; the text-agent table remains separate", () => {
		for (const task of ["tts", "lipsync", "image", "video"] as const) {
			const list = modelsFor(task);
			expect(list.length).toBeGreaterThan(0);
			expect(list.every((model) => apiOf(model) === "modal")).toBe(true);
			const prices = list.map((model) => comparable(model));
			expect(prices).toEqual([...prices].sort((a, b) => a - b));
		}
		expect(modelsFor("llm").every((model) => apiOf(model) === "wavespeed")).toBe(true);
		expect(apiOf(undefined)).toBe("modal");
		expect(falModel("fal-ai/flux/schnell")).toBeUndefined();
	});

	test("a real model pick remains; an old hosted id falls back to the Modal default", () => {
		expect(chosenModel("image", {}).id).toBe(FAL_DEFAULTS.image);
		expect(chosenModel("video", undefined).id).toBe(FAL_DEFAULTS.video);
		expect(chosenModel("image", { image: "modal/h3-image" }).id).toBe(FAL_DEFAULTS.image);
		expect(chosenModel("image", { image: "nano-banana-2" }).id).toBe(FAL_DEFAULTS.image);
		expect(chosenModel("image", { image: "fal-ai/nano-banana" }).id).toBe(FAL_DEFAULTS.image);
	});

	test("every task has a visible working default, including lipsync", () => {
		for (const task of FAL_TASKS) expect(chosenModel(task.id, {})).toBeDefined();
		expect(chosenModel("lipsync", {}).id).toBe("modal/tbdub-teacher");
	});
});

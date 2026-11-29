// Which API runs what, and what the page knows about the keys (27.11): WaveSpeed is the base (voices, clones, lipsync,
// text — and every picture and video model of its own list, cloud/server.ts), kie.ai the cheap alternative for
// pictures and video. The page learns that WaveSpeed's key is in by name.
import { describe, expect, test } from "bun:test";
import type { FalStatus } from "../client";
import { keysOf } from "../client";
import { apiOf, chosenModel, comparable, FAL_DEFAULTS, falModel, modelsFor } from "../models";
import { KIE_ONLY_MODES, manyKeys, onOffer, VIDEO_MODES, videoModelsFor, videoModes } from "../video";

const status = (ws: boolean, kie: boolean) => ({ key: ws, kie: { key: kie }, argo: { key: false } }) as unknown as FalStatus;

describe("the page knows which keys are in", () => {
	test("WaveSpeed's key by its own name (it was undefined everywhere); the old flag stays the same answer", () => {
		expect(keysOf(status(true, false))).toEqual({ wavespeed: true, fal: true, kie: false });
		expect(keysOf(status(false, true))).toEqual({ wavespeed: false, fal: false, kie: true });
		expect(keysOf(null)).toBeUndefined();
	});

	test("two keys: the rows say which API; the lists are the APIs with a key, or all of them before any key", () => {
		expect(manyKeys(keysOf(status(true, true)))).toBe(true);
		expect(manyKeys(keysOf(status(true, false)))).toBe(false);
		expect(onOffer({ wavespeed: true, kie: false })).toEqual(["wavespeed"]);
		expect(onOffer({ wavespeed: false, kie: true })).toEqual(["kie"]);
		expect(onOffer({ wavespeed: false, kie: false })).toEqual(["wavespeed", "kie"]);
		expect(onOffer(undefined)).toEqual(["wavespeed", "kie"]);
	});

	test("the video tabs: every mode with a WaveSpeed key (Extend too); kie.ai alone shows what kie.ai has", () => {
		const all = [...VIDEO_MODES, ...KIE_ONLY_MODES].map((m) => m.id);
		expect(videoModes({ wavespeed: true, kie: false }).map((m) => m.id)).toEqual(all);
		expect(videoModes({ wavespeed: true, kie: true }).map((m) => m.id)).toEqual(all);
		expect(videoModes({ wavespeed: false, kie: true }).map((m) => m.id)).toEqual(all);
		expect(videoModes(undefined).map((m) => m.id)).toEqual(VIDEO_MODES.map((m) => m.id));
		// kie.ai's written models are listed with kie.ai's key only (WaveSpeed's come from its own list on the server)
		expect(videoModelsFor("text", { wavespeed: true, kie: false })).toEqual([]);
		expect(videoModelsFor("text", { wavespeed: false, kie: true }).every((m) => m.api === "kie")).toBe(true);
	});
});

describe("one task, one table", () => {
	test("voices, clones, lipsync and text are WaveSpeed's; the written pictures and video are kie.ai's; cheapest first", () => {
		for (const task of ["tts", "lipsync", "llm"] as const) expect(modelsFor(task).every((m) => apiOf(m) === "wavespeed")).toBe(true);
		for (const task of ["image", "video"] as const) {
			const list = modelsFor(task);
			expect(list.length).toBeGreaterThan(0);
			expect(list.every((m) => apiOf(m) === "kie")).toBe(true);
			const prices = list.map((m) => comparable(m));
			expect(prices).toEqual([...prices].sort((a, b) => a - b));
		}
		expect(apiOf(undefined)).toBe("wavespeed");
		expect(falModel("fal-ai/flux/schnell")).toBeUndefined();
	});

	test("the pick decides; without one a task starts on its default", () => {
		expect(chosenModel("image", {}).id).toBe(FAL_DEFAULTS.image);
		expect(chosenModel("video", undefined).id).toBe(FAL_DEFAULTS.video);
		expect(chosenModel("image", { image: "nano-banana-2" }).id).toBe("nano-banana-2");
		expect(chosenModel("image", { image: "fal-ai/nano-banana" }).id).toBe(FAL_DEFAULTS.image);
	});
});

// The bundled copy of the worker's catalog (models.bundled.json, §10: written by gaziyav-gpu-worker/pack.mjs from
// manifests/models.json, every row): the window rows are runnable and drawn, the voice and lipsync tables come from the
// same rows, and nothing is listed that the worker does not serve.
import { afterAll, describe, expect, test } from "bun:test";
import rows from "../models.bundled.json";
import { OWN_TABLE_SECONDS, ownRowsFrom, setOwnRowsForTest } from "../catalog";
import { WS_GEN_TYPES } from "../../wavespeed/schema";
import { FIXTURE } from "./fixture";

afterAll(() => setOwnRowsForTest(FIXTURE));

const list = rows as Array<{ model_id: string; type: string }>;

describe("the bundled catalog", () => {
	test("every window row is runnable, unproven, and a generator of the windows", () => {
		const gens = ownRowsFrom(rows);
		// every generator row, plus one «extend» row per image-to-video row that continues a clip from its last frame
		const extend = gens.filter((m) => m.ws.id.endsWith("#extend")).length;
		expect(extend).toBeGreaterThan(0);
		expect(gens.length).toBe(list.filter((r) => WS_GEN_TYPES[r.type]).length + extend);
		for (const m of gens) {
			expect(m.ws.id.startsWith("own/")).toBe(true);
			expect(m.meta.proven).toBe(false);
			expect(m.meta.licence.name.length).toBeGreaterThan(0);
			expect(m.meta.classes.length).toBeGreaterThan(0);
			expect(["image", "video"]).toContain(m.ws.kind);
		}
		expect(gens.some((m) => m.ws.kind === "image")).toBe(true);
	});
	test("the voice and lipsync tables are the manifest's own rows", () => {
		// the bundled rows themselves (another file of the run may have set a fixture)
		setOwnRowsForTest(rows);
		// the speech, voice, lipsync and text rows of the manifest (not the picture / video windows)
		expect(Object.keys(OWN_TABLE_SECONDS).sort()).toEqual([
			"own/chatterbox-mtl",
			"own/chatterbox-mtl-clone",
			"own/chatterbox-vc",
			"own/cosyvoice3-clone",
			"own/gemma4-text",
			"own/humo",
			"own/infinitetalk",
			"own/latentsync16",
			"own/qwen3-tts",
			"own/qwen3-tts-clone",
			"own/qwen3-tts-design",
			"own/wan-s2v",
		]);
		// LatentSync 1.6 (28.11, the owner's conditions): listed, its weights only on first use, never in the preload
		const ls = list.find((r) => r.model_id === "own/latentsync16") as { own?: { onDemand?: boolean } } | undefined;
		expect(ls?.own?.onDemand).toBe(true);
		expect(OWN_TABLE_SECONDS["own/infinitetalk"].packs).toEqual(["infinitetalk"]);
	});
});

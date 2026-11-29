// The Lipsync window's model pick is the model that runs (the owner, 28.11: «почему всё равно выбран LatentSync, что бы я
// другое ни выбрал»): an own-card model is found by its id (its table is offered after this module loaded), never
// swapped for the paid default.
import { describe, expect, test } from "bun:test";
import { ownTableModels } from "@/owngpu/catalog";
import { getModel } from "../models";

describe("the lipsync pick", () => {
	test("every own-card lipsync model is itself, not LatentSync", () => {
		const own = ownTableModels(true).filter((m) => m.task === "lipsync");
		expect(own.length).toBeGreaterThan(0);
		for (const m of own) expect(getModel(m.id).id).toBe(m.id);
	});
	test("an unknown id falls back to the default", () => {
		expect(getModel("nobody/none").id).not.toBe("nobody/none");
	});
});

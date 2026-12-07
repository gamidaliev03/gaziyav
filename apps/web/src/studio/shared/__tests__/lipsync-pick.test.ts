import { describe, expect, test } from "bun:test";
import { modelsFor } from "@/fal/models";
import { getModel } from "../models";

describe("the lipsync pick on Modal", () => {
	test("every visible Modal lipsync model resolves to itself", () => {
		const models = modelsFor("lipsync");
		expect(models.length).toBeGreaterThan(0);
		for (const model of models) expect(getModel(model.id).id).toBe(model.id);
	});
	test("an unknown or retired id falls back to the working default", () => {
		expect(getModel("nobody/none").id).toBe("modal/tbdub-teacher");
		expect(getModel("own/infinitetalk").id).toBe("modal/tbdub-teacher");
	});
});

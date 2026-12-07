import { describe, expect, test } from "bun:test";
import { falModel, modelsFor } from "@/fal/models";
import { installOpenCutWasm } from "../../../commands/__tests__/wasm-setup";

await installOpenCutWasm();
const { chosenModel } = await import("../actions");
const { useStudioStore } = await import("../studio-store");

describe("Lipsync model preference", () => {
	test("TBDub Teacher is the fallback exactly when its visible Modal row exists", () => {
		const teacher = falModel("modal/tbdub-teacher");
		const picked = chosenModel("test-lipsync-default");
		if (teacher?.task === "lipsync") expect(picked.id).toBe("modal/tbdub-teacher");
		else expect(picked.id).not.toBe("modal/tbdub-teacher");
	});

	test("an explicit compatible model choice is preserved", () => {
		const project = "test-lipsync-explicit";
		const explicit = modelsFor("lipsync")[0]?.id;
		expect(explicit).toBeDefined();
		if (!explicit) return;
		useStudioStore.getState().patch(project, { model: explicit });
		expect(useStudioStore.getState().draft(project).model).toBe(explicit);
		expect(falModel(explicit)?.task).toBe("lipsync");
		expect(chosenModel(project).id).toBe(explicit);
	});
});

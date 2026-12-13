import { afterEach, describe, expect, test } from "bun:test";
import { getTranslatorFile, registerTranslatorFile, retainTranslatorFileSource, useTranslatorResults } from "../translator-session";

afterEach(() => useTranslatorResults.setState({ byProject: {} }));

describe("Translator project and file ownership", () => {
	test("completed take references survive consumers and remain isolated by project", () => {
		useTranslatorResults.getState().add("A", { assetId: "a-video", meta: ["video"] });
		useTranslatorResults.getState().add("B", { assetId: "b-audio", meta: ["audio"] });
		expect(useTranslatorResults.getState().byProject.A).toEqual([{ assetId: "a-video", meta: ["video"] }]);
		expect(useTranslatorResults.getState().byProject.B).toEqual([{ assetId: "b-audio", meta: ["audio"] }]);
		useTranslatorResults.getState().add("A", { assetId: "a-video", meta: ["updated"] });
		expect(useTranslatorResults.getState().byProject.A).toHaveLength(1);
		useTranslatorResults.getState().remove("A", "a-video");
		expect(useTranslatorResults.getState().byProject.A).toHaveLength(0);
		expect(useTranslatorResults.getState().byProject.B).toHaveLength(1);
		expect(JSON.stringify(useTranslatorResults.getState().byProject)).not.toContain("File");
	});
	test("replacing and removing a computer source releases superseded files", () => {
		let previous: string | undefined;
		for (let i = 0; i < 100; i++) {
			const file = new File([String(i)], `source-${i}.mp4`, { type: "video/mp4" });
			const uid = registerTranslatorFile(file);
			retainTranslatorFileSource("file-project", uid);
			expect(getTranslatorFile(uid)).toBe(file);
			if (previous) expect(getTranslatorFile(previous)).toBeUndefined();
			previous = uid;
		}
		retainTranslatorFileSource("file-project", null);
		expect(getTranslatorFile(previous!)).toBeUndefined();
	});
	test("a remount or another project does not discard a retained computer source", () => {
		const original = new File(["source"], "original.mp4");
		const uid = registerTranslatorFile(original);
		retainTranslatorFileSource("original", uid);
		retainTranslatorFileSource("copy", uid);
		retainTranslatorFileSource("original", null);
		expect(getTranslatorFile(uid)).toBe(original);
		retainTranslatorFileSource("copy", uid);
		expect(getTranslatorFile(uid)).toBe(original);
		retainTranslatorFileSource("copy", null);
		expect(getTranslatorFile(uid)).toBeUndefined();
	});
});

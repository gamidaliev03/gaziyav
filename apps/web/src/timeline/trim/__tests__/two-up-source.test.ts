import { describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

await installOpenCutWasm();
const { sourceIdentity } = await import("@/timeline/trim/two-up-player");

describe("what a media is now (the panes' cache)", () => {
	test("the same file: the same identity", () => {
		const file = new File(["abc"], "clip.mp4", { type: "video/mp4" });
		expect(sourceIdentity({ file })).toBe(sourceIdentity({ file }));
	});

	test("a file replaced under the same id: another identity (the pane must not show the old frame)", () => {
		const before = new File(["abc"], "clip.mp4", { type: "video/mp4" });
		const after = new File(["abcdef"], "clip.mp4", { type: "video/mp4" });
		expect(sourceIdentity({ file: before })).not.toBe(sourceIdentity({ file: after }));
	});

	test("a picture without a file: its url is the identity", () => {
		expect(sourceIdentity({ url: "blob:a" })).not.toBe(sourceIdentity({ url: "blob:b" }));
		expect(sourceIdentity({ url: "blob:a" })).toBe(sourceIdentity({ url: "blob:a" }));
	});
});

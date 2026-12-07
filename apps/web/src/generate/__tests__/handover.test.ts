import { describe, expect, test } from "bun:test";
import { videoModelsFor } from "@/fal/video";
import { installOpenCutWasm } from "../../commands/__tests__/wasm-setup";

await installOpenCutWasm();
const { HAND_MODE, handOptions, handOver, handRange } = await import("../handover");
const S = 120000;

describe("AI clip hand-over capabilities", () => {
	test("every visible Animate / Reference / Extend choice has a real Modal model", () => {
		const selections = [[{ type: "image" }], [{ type: "video" }], [{ type: "image" }, { type: "image" }]] as const;
		for (const selection of selections) {
			for (const option of handOptions(selection)) expect(videoModelsFor(HAND_MODE[option.action]).length).toBeGreaterThan(0);
		}
	});

	test("unsupported modes stay out of the menu and refuse direct invocation before any upload", async () => {
		for (const action of ["motion", "talk", "extend"] as const) {
			if (videoModelsFor(HAND_MODE[action]).length) continue;
			expect(handOptions([{ type: action === "talk" ? "image" : "video" }]).some((option) => option.action === action)).toBe(false);
			await expect(handOver(action, [])).rejects.toThrow("not available in the connected Modal catalog");
		}
	});
});

describe("the piece of the file a clip hands over", () => {
	const clip = (id: string, mediaId: string) => ({
		id,
		type: "video",
		name: "Clip",
		startTime: 0,
		duration: 5 * S,
		trimStart: 0,
		trimEnd: 5 * S,
		mediaId,
		retime: { rate: 2 },
	});
	const editorWith = (elements: unknown[], picked: string[]) =>
		({
			scenes: {
				getActiveSceneOrNull: () => ({ tracks: { main: { id: "t-main", elements }, overlay: [], audio: [] } }),
			},
			selection: { getSelectedElements: () => picked.map((elementId) => ({ trackId: "t-main", elementId })) },
		}) as unknown as import("@/core").EditorCore;

	test("the selected clip's own piece (its trim × its speed), not the whole file", () => {
		const editor = editorWith([clip("c1", "m1")], ["c1"]);
		expect(handRange({ mediaId: "m1", editor })).toEqual({ from: 0, to: 10 });
	});

	test("what the caller said wins", () => {
		const editor = editorWith([clip("c1", "m1")], ["c1"]);
		expect(handRange({ mediaId: "m1", given: { m1: { from: 3, to: 7 } }, editor })).toEqual({ from: 3, to: 7 });
	});

	test("a Media menu does not inherit a trim from the same source selected on the timeline", () => {
		const editor = editorWith([clip("c1", "m1")], ["c1"]);
		expect(handRange({ mediaId: "m1", given: {}, editor })).toBeUndefined();
	});

	test("nothing selected: the whole file", () => {
		const editor = editorWith([clip("c1", "m1")], []);
		expect(handRange({ mediaId: "m1", editor })).toBeUndefined();
	});

	test("another clip's file: no range of its own", () => {
		const editor = editorWith([clip("c1", "m1")], ["c1"]);
		expect(handRange({ mediaId: "other", editor })).toBeUndefined();
	});
});

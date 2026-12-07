// The clip's menu hands the canvas the clip's own piece of its file: a trimmed or sped-up clip must not be handed
// over whole (the node then runs on the whole source instead of the fragment the user pointed at).
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline";

let canvasPickFor: typeof import("../canvas-pick").canvasPickFor;
let mediaTimeFromSeconds: typeof import("@/wasm").mediaTimeFromSeconds;

beforeAll(async () => {
	await installOpenCutWasm();
	({ canvasPickFor } = await import("../canvas-pick"));
	({ mediaTimeFromSeconds } = await import("@/wasm"));
});

const clip = (extra: Record<string, unknown> = {}) =>
	({
		id: "e",
		type: "video",
		name: "clip",
		mediaId: "m",
		startTime: 0,
		duration: mediaTimeFromSeconds({ seconds: 2 }),
		trimStart: mediaTimeFromSeconds({ seconds: 1 }),
		trimEnd: 0,
		params: {},
		...extra,
	}) as unknown as TimelineElement;

const asset = { id: "m", name: "clip.mp4", type: "video" };

describe("what the clip's menu gives the canvas", () => {
	test("a trimmed clip keeps its piece of the file", () => {
		const pick = canvasPickFor(clip(), "t", asset);
		expect(pick.mediaId).toBe("m");
		expect(pick.clip).toMatchObject({ elementId: "e", trackId: "t", trim: { from: 1, length: 2 } });
	});

	test("a clip at double speed is its own length of the file", () => {
		const pick = canvasPickFor(clip({ retime: { rate: 2 } }), "t", asset);
		expect(pick.clip?.trim).toEqual({ from: 1, length: 4 });
	});

	test("a picture has no piece of a file: it is the picture", () => {
		const picture = clip({ type: "image", mediaId: "p", duration: mediaTimeFromSeconds({ seconds: 4 }) });
		const pick = canvasPickFor(picture, "t", { id: "p", name: "p.png", type: "image" });
		expect(pick.type).toBe("image");
		expect(pick.clip?.trim).toBeUndefined();
	});
});

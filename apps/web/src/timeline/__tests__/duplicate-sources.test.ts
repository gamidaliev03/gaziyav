// The reuse line (WISHES 17.11 and 113): a thin same-colour line under clips that repeat the same piece — for video and
// sound over the repeated source range only, for a photo and an adjustment layer over the whole clip; a split alone
// marks nothing; every source has its own colour, whatever its kind.
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement, TimelineTrack } from "@/timeline/types";

let duplicateMarks: typeof import("@/timeline/duplicate-sources").duplicateMarks;
let COLORS: typeof import("@/timeline/duplicate-sources").DUPLICATE_LINE_COLORS;

beforeAll(async () => {
	await installOpenCutWasm();
	({ duplicateMarks, DUPLICATE_LINE_COLORS: COLORS } = await import("@/timeline/duplicate-sources"));
});

const S = 120_000;
const base = (id: string, start: number, duration: number, trimStart = 0) => ({ id, name: id, startTime: start * S, duration: duration * S, trimStart: trimStart * S, trimEnd: 0, params: {} });
const video = (id: string, mediaId: string, start: number, duration: number, trimStart = 0, extra: object = {}) => ({ ...base(id, start, duration, trimStart), type: "video", mediaId, ...extra }) as unknown as TimelineElement;
const sound = (id: string, mediaId: string, start: number, duration: number, trimStart = 0, extra: object = {}) =>
	({ ...base(id, start, duration, trimStart), type: "audio", sourceType: "upload", mediaId, ...extra }) as unknown as TimelineElement;
const librarySound = (id: string, url: string, start: number, duration: number, trimStart = 0) => ({ ...base(id, start, duration, trimStart), type: "audio", sourceType: "library", sourceUrl: url }) as unknown as TimelineElement;
const photo = (id: string, mediaId: string, start: number, duration: number, trimStart = 0) => ({ ...base(id, start, duration, trimStart), type: "image", mediaId }) as unknown as TimelineElement;
const layer = (id: string, effectType: string, params: object, start: number, duration: number, trimStart = 0, extra: object = {}) =>
	({ ...base(id, start, duration, trimStart), type: "effect", effectType, params, ...extra }) as unknown as TimelineElement;
const title = (id: string, start: number, duration: number) => ({ ...base(id, start, duration), type: "text", params: { content: "same words" } }) as unknown as TimelineElement;

const track = (id: string, type: TimelineTrack["type"], elements: TimelineElement[]) => ({ id, name: id, type, elements, muted: false, hidden: false }) as unknown as TimelineTrack;
const round = (segments: Array<{ from: number; to: number }>) => segments.map((s) => [Number(s.from.toFixed(3)), Number(s.to.toFixed(3))]);

describe("video", () => {
	test("only the source range another clip plays too is marked, on both clips", () => {
		const marks = duplicateMarks([track("main", "video", [video("a", "m1", 0, 4), video("b", "m1", 10, 2, 1)])]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0.25, 0.75]]);
		expect(round(marks.get("b")?.segments ?? [])).toEqual([[0, 1]]);
		expect(marks.get("a")?.color).toBe(marks.get("b")?.color as string);
		expect([marks.get("a")?.kind, marks.get("a")?.uses]).toEqual(["video", 2]);
	});
	test("the two halves of a split are not a repeat, and a media used once wears nothing", () => {
		const marks = duplicateMarks([track("main", "video", [video("a", "m1", 0, 2), video("b", "m1", 2, 3, 2), video("c", "m2", 5, 3)])]);
		expect(marks.size).toBe(0);
	});
	test("a clip with another speed is marked over the same piece of the source", () => {
		// «b» plays 0–2 s of the file at half speed (4 s on the timeline); «a» plays 1–5 s
		const marks = duplicateMarks([track("main", "video", [video("a", "m1", 0, 4, 1), video("b", "m1", 10, 4, 0, { retime: { rate: 0.5 } })])]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0, 0.25]]);
		expect(round(marks.get("b")?.segments ?? [])).toEqual([[0.5, 1]]);
	});
	test("three uses: the stretches of a clip that meet are one", () => {
		const marks = duplicateMarks([track("main", "video", [video("a", "m1", 0, 6), video("b", "m1", 10, 3), video("c", "m1", 20, 3, 3)])]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0, 1]]);
		expect(marks.get("a")?.uses).toBe(3);
	});
});

describe("audio", () => {
	test("the same rule as video: the repeated range only", () => {
		const marks = duplicateMarks([track("a1", "audio", [sound("a", "song", 0, 10), sound("b", "song", 12, 5, 5)])]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0.5, 1]]);
		expect(round(marks.get("b")?.segments ?? [])).toEqual([[0, 1]]);
		expect(marks.get("a")?.kind).toBe("audio");
	});
	test("a library sound is its address; a split sound is not a repeat", () => {
		const twice = duplicateMarks([track("a1", "audio", [librarySound("a", "https://x/1.mp3", 0, 4), librarySound("b", "https://x/1.mp3", 6, 4), librarySound("c", "https://x/2.mp3", 12, 4)])]);
		expect([...twice.keys()].sort()).toEqual(["a", "b"]);
		const split = duplicateMarks([track("a1", "audio", [sound("a", "song", 0, 4), sound("b", "song", 4, 6, 4)])]);
		expect(split.size).toBe(0);
	});
	test("a clip and the sound of the same file are different sources: neither is marked", () => {
		const marks = duplicateMarks([track("main", "video", [video("v", "m1", 0, 5)]), track("a1", "audio", [sound("s", "m1", 0, 5, 0, { detachedFrom: "v" })])]);
		expect(marks.size).toBe(0);
	});
});

describe("photos", () => {
	test("the same picture twice: both clips are marked whole, whatever their lengths and trims", () => {
		const marks = duplicateMarks([track("main", "video", [photo("a", "p1", 0, 5), photo("b", "p1", 9, 2, 7), photo("c", "p2", 12, 5)])]);
		expect([...marks.keys()].sort()).toEqual(["a", "b"]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0, 1]]);
		expect(round(marks.get("b")?.segments ?? [])).toEqual([[0, 1]]);
		expect(marks.get("a")?.kind).toBe("image");
	});
	test("a photo used once wears nothing; one photo cut in two is not a repeat", () => {
		expect(duplicateMarks([track("main", "video", [photo("a", "p1", 0, 5)])]).size).toBe(0);
		expect(duplicateMarks([track("main", "video", [photo("a", "p1", 0, 2), photo("b", "p1", 2, 3, 2)])]).size).toBe(0);
	});
	test("a cut photo and the same picture placed again: every clip of it is marked", () => {
		const marks = duplicateMarks([track("main", "video", [photo("a", "p1", 0, 2), photo("b", "p1", 2, 3, 2), photo("c", "p1", 8, 5)])]);
		expect([...marks.keys()].sort()).toEqual(["a", "b", "c"]);
		expect(marks.get("c")?.uses).toBe(3);
	});
});

describe("adjustment layers", () => {
	test("the same effect with the same settings is marked whole; other settings or another effect are not", () => {
		const marks = duplicateMarks([
			track("fx", "effect", [
				layer("a", "color", { exposure: 0.2, look: "none" }, 0, 4),
				layer("b", "color", { look: "none", exposure: 0.2 }, 6, 2),
				layer("c", "color", { exposure: 0.3, look: "none" }, 9, 2),
				layer("d", "blur", { exposure: 0.2, look: "none" }, 12, 2),
			]),
		]);
		expect([...marks.keys()].sort()).toEqual(["a", "b"]);
		expect(round(marks.get("a")?.segments ?? [])).toEqual([[0, 1]]);
		expect(marks.get("a")?.kind).toBe("effect");
	});
	test("keyframes and a transition are settings; ids and the layer's name are not", () => {
		const keys = (id: string, value: number) => ({ animations: { "params.exposure": { keyframes: [{ id, time: 0, value }] } } });
		const same = duplicateMarks([track("fx", "effect", [layer("a", "color", { exposure: 0.2 }, 0, 4, 0, keys("k1", 1)), { ...layer("b", "color", { exposure: 0.2 }, 6, 4, 0, keys("k2", 1)), name: "Mine" }])]);
		expect(same.size).toBe(2);
		const other = duplicateMarks([track("fx", "effect", [layer("a", "color", { exposure: 0.2 }, 0, 4, 0, keys("k1", 1)), layer("b", "color", { exposure: 0.2 }, 6, 4, 0, keys("k2", 0.5))])]);
		expect(other.size).toBe(0);
		const withTransition = duplicateMarks([track("fx", "effect", [layer("a", "color", { exposure: 0.2 }, 0, 4), layer("b", "color", { exposure: 0.2 }, 6, 4, 0, { transition: { type: "fade" } })])]);
		expect(withTransition.size).toBe(0);
	});
	test("one layer cut in two is not a repeat", () => {
		expect(duplicateMarks([track("fx", "effect", [layer("a", "color", { exposure: 0.2 }, 0, 2), layer("b", "color", { exposure: 0.2 }, 2, 3, 2)])]).size).toBe(0);
	});
	test("titles and the rest are never marked", () => {
		expect(duplicateMarks([track("t", "text", [title("a", 0, 2), title("b", 4, 2)])]).size).toBe(0);
	});
});

describe("colours", () => {
	test("one colour per source; a video, its sound, a photo and a layer never share one", () => {
		const marks = duplicateMarks([
			track("fx", "effect", [layer("l1", "color", { exposure: 0.2 }, 0, 2), layer("l2", "color", { exposure: 0.2 }, 30, 2)]),
			track("main", "video", [video("v1", "m1", 1, 4), video("v2", "m1", 10, 4), photo("p1", "m9", 2, 3), photo("p2", "m9", 20, 3)]),
			track("a1", "audio", [sound("s1", "m1", 3, 4), sound("s2", "m1", 12, 4)]),
		]);
		const colour = (id: string) => marks.get(id)?.color;
		expect([colour("l1"), colour("v1"), colour("p1"), colour("s1")]).toEqual([COLORS[0], COLORS[1], COLORS[2], COLORS[3]]);
		expect([colour("l2"), colour("v2"), colour("p2"), colour("s2")]).toEqual([colour("l1"), colour("v1"), colour("p1"), colour("s1")]);
	});
	test("a source used once takes no colour from the repeated ones", () => {
		const once = Array.from({ length: 20 }, (_, i) => video(`o${i}`, `single${i}`, i, 1));
		const marks = duplicateMarks([track("main", "video", [...once, video("a", "m1", 30, 4), video("b", "m1", 40, 4), video("c", "m2", 50, 4), video("d", "m2", 60, 4)])]);
		expect([marks.get("a")?.color, marks.get("c")?.color]).toEqual([COLORS[0], COLORS[1]]);
	});
	test("a clip whose mark did not change keeps the same object", () => {
		const tracks = [track("main", "video", [video("a", "m1", 0, 4), video("b", "m1", 10, 4)])];
		const first = duplicateMarks(tracks).get("a");
		const again = duplicateMarks([track("main", "video", [video("a", "m1", 0, 4), video("b", "m1", 10, 4), video("c", "m5", 20, 4)])]).get("a");
		expect(again).toBe(first as NonNullable<typeof first>);
	});
	test("nothing to read: no marks", () => {
		expect(duplicateMarks(null).size).toBe(0);
		expect(duplicateMarks([]).size).toBe(0);
	});
});

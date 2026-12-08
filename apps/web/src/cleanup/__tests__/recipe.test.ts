import { describe, expect, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import { cleanupCacheKey, cleanupSourceTime, encodeCleanupMarks, readCleanupMarks } from "../recipe";

const file = (id: string, fields: Partial<MediaAsset> = {}): MediaAsset => ({
	id, name: id, type: "video", file: new File(["x"], id), duration: 20, ...fields,
});
const base = file("original");
const segment = file("segment", { neural: { effect: "ai.quality", key: "k", label: "", params: {}, sourceId: base.id, originalId: base.id, offset: 3 } });
const reverse = file("reversed", { motionProxy: { of: segment.id, a: 2, b: 9, m: 1, fps: 30, reverse: true } });
const all = [base, segment, reverse];

describe("CleanUp replays the original mark", () => {
	test("a brush and both types of point survive save, reopen and removal of a preceding effect", async () => {
		const points: [number, number, 0 | 1][] = [[0.29, 0.65, 1], [0.1, 0.5, 0]];
		const marks = { at: 1.5, points, brush: new Blob([new Uint8Array([0, 255, 7, 18])], { type: "image/png" }) };
		const anchor = cleanupSourceTime(all, reverse, marks.at);
		expect(anchor).toEqual({ id: "original", at: 10.5 });
		const params = JSON.parse(JSON.stringify(await encodeCleanupMarks(marks, anchor)));
		expect(readCleanupMarks(params, all, base).at).toBe(10.5);
		const replay = readCleanupMarks(params, all, segment);
		expect(replay.at).toBe(7.5);
		expect(replay.points).toEqual(points);
		expect(new Uint8Array(await replay.brush!.arrayBuffer())).toEqual(new Uint8Array([0,255,7,18]));
		expect(readCleanupMarks(params, all, reverse).at).toBe(1.5);
	});
	test("keeps the existing stack if the marked frame cannot be located", async () => {
		const params = await encodeCleanupMarks({ at: 10.5, points: [[.5,.5,1]], brush: null }, { id: base.id, at: 10.5 });
		expect(() => readCleanupMarks(params, all, file("different"))).toThrow();
		expect(() => readCleanupMarks(params, all, { ...base, duration: 2 })).toThrow();
		expect(() => cleanupSourceTime([segment], segment, 1)).toThrow();
		expect(() => cleanupSourceTime([{ ...segment, id: "original" }], { ...segment, id: "original" }, 1)).toThrow();
		expect(readCleanupMarks(params, all, base).brush).toBeNull();
		expect(() => readCleanupMarks({ ...params, points: "[[2,3,4]]" }, all, base)).toThrow();
	});
	test("reuses the same result only for the same source, marks and source span", async () => {
		const params = { at: 0, source: "original", points: "[[0.1,0.2,1]]", brush: "" };
		const key = await cleanupCacheKey("a",0,1,params);
		expect(await cleanupCacheKey("a",0,1,{...params})).toBe(key);
		expect(await cleanupCacheKey("a",0,2,params)).not.toBe(key);
		expect(await cleanupCacheKey("b",0,1,params)).not.toBe(key);
		expect(await cleanupCacheKey("a",0,1,{ ...params, brush: "AA==" })).not.toBe(key);
	});
});

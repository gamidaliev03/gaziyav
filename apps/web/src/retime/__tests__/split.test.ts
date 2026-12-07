import { describe, expect, test } from "bun:test";
import {
	getSourceSpanAtClipTime,
	splitRetimeAtClipTime,
} from "@/retime";
import { buildCurve, getCurveTable } from "@/retime/curve";
import type { RetimeConfig } from "@/timeline";

describe("retime split", () => {
	test("measures source span at a clip time", () => {
		const retime: RetimeConfig = { rate: 2 };
		expect(getSourceSpanAtClipTime({ clipTime: 5, retime })).toBe(10);
	});

	test("returns zero for non-positive clip time", () => {
		expect(getSourceSpanAtClipTime({ clipTime: 0 })).toBe(0);
		expect(getSourceSpanAtClipTime({ clipTime: -1 })).toBe(0);
	});

	test("passes the same retime to both halves when splitting", () => {
		const retime: RetimeConfig = { rate: 1.5 };
		const result = splitRetimeAtClipTime({ retime, splitClipTime: 3 });
		expect(result.left).toBe(retime);
		expect(result.right).toBe(retime);
	});

	test("a split near the start: the two halves cover the source exactly (the right one does not ask past the end)", () => {
		const curve = buildCurve("bullet");
		const retime: RetimeConfig = { mode: "curve", curve, rate: getCurveTable(curve).rate };
		const D = 12_000_000; // 100 s
		const cut = 4000;
		const { left, right } = splitRetimeAtClipTime({ retime, splitClipTime: cut, duration: D });
		const total = getSourceSpanAtClipTime({ clipTime: D, retime, duration: D });
		const leftSource = getSourceSpanAtClipTime({ clipTime: cut, retime: left, duration: cut });
		const rightSource = getSourceSpanAtClipTime({ clipTime: D - cut, retime: right, duration: D - cut });
		// the whole clip covers its source, and the cut falls on the source it says
		expect(total).toBeCloseTo(16_238_049.4, 1);
		expect(leftSource).toBeCloseTo(16_000, 3);
		// the halves cover the source between them: the right one does not run past the end of the file
		expect(leftSource + rightSource).toBeCloseTo(total, 3);
		expect(rightSource).toBeLessThanOrEqual(total - leftSource + 1e-6);
		expect(rightSource).toBeCloseTo(16_222_049.4, 1);
	});

	test("a split in the middle: the halves cover the source exactly too", () => {
		const curve = buildCurve("hero");
		const retime: RetimeConfig = { mode: "curve", curve, rate: getCurveTable(curve).rate };
		const D = 9000;
		for (const cut of [1, 1000, 4000, 8999]) {
			const { left, right } = splitRetimeAtClipTime({ retime, splitClipTime: cut, duration: D });
			const total = getSourceSpanAtClipTime({ clipTime: D, retime, duration: D });
			const leftSource = getSourceSpanAtClipTime({ clipTime: cut, retime: left, duration: cut });
			const rightSource = getSourceSpanAtClipTime({ clipTime: D - cut, retime: right, duration: D - cut });
			expect(leftSource + rightSource).toBeCloseTo(total, 6);
		}
	});

	test("returns undefined on both sides when no retime", () => {
		const result = splitRetimeAtClipTime({ splitClipTime: 3 });
		expect(result.left).toBeUndefined();
		expect(result.right).toBeUndefined();
	});
});

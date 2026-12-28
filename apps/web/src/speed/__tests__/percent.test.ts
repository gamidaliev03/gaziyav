// The speed as the bar on a clip writes and reads it (WISH 114), and the one step that sets it from the bar and from
// the inspector alike.
import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import { buildCurve, getCurveTable } from "@/retime/curve";
import { commitConstantSpeed } from "@/speed/commit";
import { averageSpeed, formatSpeedPercent, hasSpeedCurve, isRetimed, parseSpeedPercent, speedPercent } from "@/speed/percent";
import type { RetimeConfig } from "@/timeline/types";

describe("which clips wear the bar", () => {
	test("a clip at 100 % does not; any other speed and any ramp does", () => {
		expect(isRetimed(undefined)).toBe(false);
		expect(isRetimed({ rate: 1 })).toBe(false);
		expect(isRetimed({ rate: 1, maintainPitch: true, smooth: true })).toBe(false);
		expect(isRetimed({ rate: 0.5 })).toBe(true);
		expect(isRetimed({ rate: 2 })).toBe(true);
		expect(isRetimed({ rate: 1.0004 })).toBe(false);
		expect(isRetimed({ rate: 0.999 })).toBe(true);
	});
	test("a ramp is a ramp even when its average is 100 %", () => {
		const curve = buildCurve("custom");
		const ramp: RetimeConfig = { mode: "curve", curve, rate: getCurveTable(curve).rate };
		expect([hasSpeedCurve(ramp), isRetimed(ramp)]).toEqual([true, true]);
		expect(hasSpeedCurve({ rate: 2 })).toBe(false);
		expect(averageSpeed(ramp)).toBeCloseTo(1, 6);
	});
});

describe("what the bar says", () => {
	test("whole percents, a no-break space before the sign", () => {
		expect(formatSpeedPercent(0.5)).toBe("50 %");
		expect(formatSpeedPercent(2)).toBe("200 %");
		expect(formatSpeedPercent(0.1)).toBe("10 %");
		expect(formatSpeedPercent(10)).toBe("1000 %");
	});
	test("a stretched clip's speed keeps one decimal, and is never «100» while it is changed", () => {
		expect(speedPercent(0.7342)).toBe(73.4);
		expect(speedPercent(4 / 3)).toBe(133.3);
		expect(speedPercent(0.9991)).toBe(99.9);
		expect(speedPercent(0.99962)).toBe(100);
		expect(speedPercent(0.9994)).toBe(99.9);
		expect(speedPercent(1.0006)).toBe(100.1);
		expect(speedPercent(0.25)).toBe(25);
	});
});

describe("a number typed on the bar", () => {
	test("is a percent", () => {
		expect(parseSpeedPercent("200")).toBe(2);
		expect(parseSpeedPercent("50")).toBe(0.5);
		expect(parseSpeedPercent(" 75 % ")).toBe(0.75);
		expect(parseSpeedPercent("50 %")).toBe(0.5);
		expect(parseSpeedPercent("12,5")).toBe(0.13);
		expect(parseSpeedPercent("133.3")).toBe(1.33);
	});
	test("or a multiplier when it says so", () => {
		expect(parseSpeedPercent("2x")).toBe(2);
		expect(parseSpeedPercent("0.5×")).toBe(0.5);
		expect(parseSpeedPercent("x4")).toBe(4);
	});
	test("stays inside 10 % … 1000 %; text is nothing", () => {
		expect(parseSpeedPercent("1")).toBe(0.1);
		expect(parseSpeedPercent("0")).toBe(0.1);
		expect(parseSpeedPercent("5000")).toBe(10);
		expect(parseSpeedPercent("fast")).toBeNull();
		expect(parseSpeedPercent("")).toBeNull();
		expect(parseSpeedPercent("-50")).toBeNull();
		expect(parseSpeedPercent("1e3")).toBeNull();
	});
});

describe("the one step that sets a speed", () => {
	const fake = (retime: RetimeConfig | undefined) => {
		const calls: Array<{ trackId: string; elementId: string; retime?: RetimeConfig }> = [];
		const editor = {
			timeline: {
				getElementsWithTracks: () => [{ track: { id: "t" }, element: { id: "a", type: "video", retime } }],
				updateElementRetime: (call: { trackId: string; elementId: string; retime?: RetimeConfig }) => calls.push(call),
			},
		} as unknown as EditorCore;
		return { editor, calls };
	};
	test("a new speed is one update; the clip's pitch setting and optical flow stay", () => {
		const { editor, calls } = fake({ rate: 0.5, maintainPitch: true, smooth: true });
		expect(commitConstantSpeed({ editor, trackId: "t", elementId: "a", rate: 2 })).toBe(true);
		expect(calls).toEqual([{ trackId: "t", elementId: "a", retime: { smooth: true, rate: 2, maintainPitch: true } }]);
	});
	test("the same speed is no step", () => {
		const { editor, calls } = fake({ rate: 2 });
		expect(commitConstantSpeed({ editor, trackId: "t", elementId: "a", rate: 2 })).toBe(false);
		expect(calls.length).toBe(0);
	});
	test("100 % with nothing else kept takes the retime away", () => {
		const { editor, calls } = fake({ rate: 0.5 });
		commitConstantSpeed({ editor, trackId: "t", elementId: "a", rate: 1 });
		expect(calls).toEqual([{ trackId: "t", elementId: "a", retime: undefined }]);
	});
	test("the inspector's own steps (a reset, the pitch switch) always go through", () => {
		const { editor, calls } = fake({ rate: 2 });
		expect(commitConstantSpeed({ editor, trackId: "t", elementId: "a", rate: 2, maintainPitch: false, force: true })).toBe(true);
		expect(calls.length).toBe(1);
	});
});

describe("typing a multiplier into the Inspector percentage field", () => {
	test("matches a clip's speed bar for explicit units without breaking expressions or nudging", async () => {
		const { normalizeSpeedFieldText } = await import("@/speed/percent");
		const { evaluateNumberInput, nudgeNumberInput } = await import("@/components/editor/panels/properties/hooks/number-input");
		const rateFor = (raw: string) => {
			const value = evaluateNumberInput({ input: normalizeSpeedFieldText(raw) });
			return value === null ? null : parseSpeedPercent(String(value));
		};
		for (const text of ["2x", "x2", "0,5×", "50 %", "2×oops"]) {
			expect(rateFor(text)).toBe(parseSpeedPercent(text));
		}
		expect(rateFor("100+50")).toBe(1.5);
		expect(nudgeNumberInput({ input: normalizeSpeedFieldText("2x"), step: 1, direction: 1, shiftKey: false })).toBe(201);
	});
});

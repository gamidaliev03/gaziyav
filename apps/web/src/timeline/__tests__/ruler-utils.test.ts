import { describe, expect, test } from "bun:test";
import type { FrameRate } from "opencut-wasm";
import { formatRulerLabel, getRulerConfig, getRulerTickKind } from "../ruler-utils";

const NTSC_2997: FrameRate = { numerator: 30_000, denominator: 1_001 };
const NTSC_23976: FrameRate = { numerator: 24_000, denominator: 1_001 };

describe("timeline ruler frame labels", () => {
	test("fractional frame intervals keep their labels and only mark exact halfway ticks", () => {
		const frame = NTSC_2997.denominator / NTSC_2997.numerator;
		const kind = ({ tick, interval }: { tick: number; interval: number }) =>
			getRulerTickKind({ time: tick * frame, labelIntervalSeconds: interval * frame });
		expect(kind({ tick: 0, interval: 10 })).toBe("label");
		expect(kind({ tick: 300_000, interval: 10 })).toBe("label");
		expect(kind({ tick: 300_005, interval: 10 })).toBe("midpoint");
		expect(kind({ tick: 300_006, interval: 10 })).toBe("minor");
		expect(kind({ tick: 2, interval: 5 })).toBe("minor");
		expect(kind({ tick: 3, interval: 5 })).toBe("minor");
	});

	test("a frame label never reaches the frame rate (no «30f» at 29.97, no «24f» at 23.976)", () => {
		for (const fps of [NTSC_2997, NTSC_23976, { numerator: 25, denominator: 1 }]) {
			const fpsFloat = fps.numerator / fps.denominator;
			const maxFrame = Math.ceil(fpsFloat) - 1;
			for (const zoomLevel of [0.2, 1, 10, 100]) {
				const config = getRulerConfig({ zoomLevel, fps });
				for (let index = 0; index < 3000; index++) {
					const time = index * config.labelIntervalSeconds;
					const label = formatRulerLabel({ timeInSeconds: time, fps });
					if (!label.endsWith("f")) continue;
					const frame = Number(label.slice(0, -1));
					expect(Number.isInteger(frame)).toBe(true);
					expect(frame).toBeGreaterThanOrEqual(0);
					expect(frame).toBeLessThanOrEqual(maxFrame);
				}
			}
		}
	});

	test("30 frames of 29.97 are 1.001 s: that frame is labelled as the second, not as «0f»", () => {
		expect(formatRulerLabel({ timeInSeconds: 1.001, fps: NTSC_2997 })).toBe("00:01");
		expect(formatRulerLabel({ timeInSeconds: 0.9843, fps: NTSC_2997 })).toBe("29f");
	});

	test("a broken frame rate or zoom falls back instead of dividing by zero", () => {
		const broken: FrameRate = { numerator: 0, denominator: 1 };
		expect(formatRulerLabel({ timeInSeconds: 1, fps: broken })).toBe("00:01");
		const config = getRulerConfig({ zoomLevel: 0, fps: broken });
		expect(Number.isFinite(config.labelIntervalSeconds)).toBe(true);
		expect(Number.isFinite(config.tickIntervalSeconds)).toBe(true);
		expect(config.labelIntervalSeconds).toBeGreaterThan(0);
		expect(config.tickIntervalSeconds).toBeGreaterThan(0);
	});
});

describe("ruler labels after scrolling", () => {
	test("whole-second labels survive a frame-based subdivision at 29.97 fps", () => {
		const config = getRulerConfig({ zoomLevel: 1, fps: NTSC_2997 });
		expect(config.labelIntervalSeconds).toBe(3);
		expect(config.tickIntervalSeconds).toBe(0.5);
		expect(getRulerTickKind({ time: 7200 * config.tickIntervalSeconds, labelIntervalSeconds: 3 })).toBe("label");
	});

	test("tick spacing stays readable on a two-hour phone overview and labels still land on ticks at fine zoom", () => {
		for (const fps of [NTSC_23976, NTSC_2997, { numerator: 60_000, denominator: 1001 }, { numerator: 25, denominator: 1 }]) {
			for (const zoomLevel of [320 / (4 * 7200 * 50), 0.003, 0.1, 0.4, 1, 1.7, 2.5, 4, 6, 10, 40, 100]) {
				const { labelIntervalSeconds, tickIntervalSeconds } = getRulerConfig({ zoomLevel, fps });
				expect(labelIntervalSeconds * zoomLevel * 50).toBeGreaterThanOrEqual(120 - 1e-6);
				expect(tickIntervalSeconds * zoomLevel * 50).toBeGreaterThanOrEqual(18 - 1e-6);
				const perLabel = Math.round(labelIntervalSeconds / tickIntervalSeconds);
				const tick = Math.ceil(3600 / labelIntervalSeconds) * perLabel;
				expect(getRulerTickKind({ time: tick * tickIntervalSeconds, labelIntervalSeconds })).toBe("label");
			}
		}
	});

	test("at fine zoom the smallest tick is still one real NTSC frame", () => {
		const config = getRulerConfig({ zoomLevel: 100, fps: NTSC_2997 });
		expect(config.tickIntervalSeconds).toBeCloseTo(1001 / 30_000, 12);
	});
});

// The words heard in a clip's file → where they are on the timeline (transcribe/timeline.ts clipMapper). A speed ramp
// is not its average speed: with the average, the words of its slow end land seconds away from where they are spoken.

import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline/types";

type VideoElement = Extract<TimelineElement, { type: "video" }>;

let clipMapper: typeof import("../timeline").clipMapper;
let getSourceTimeAtClipTime: typeof import("@/retime").getSourceTimeAtClipTime;
let mediaTime: typeof import("@/wasm").mediaTime;
let TICKS: number;

beforeAll(async () => {
	await installOpenCutWasm();
	const wasm = await import("@/wasm");
	mediaTime = wasm.mediaTime;
	TICKS = wasm.TICKS_PER_SECOND;
	({ getSourceTimeAtClipTime } = await import("@/retime"));
	({ clipMapper } = await import("../timeline"));
});

const ticks = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS) });

const START = 10;
const LENGTH = 8;
const TRIM = 2;

const clip = (retime?: VideoElement["retime"]): VideoElement => ({
	id: "c",
	type: "video",
	name: "c",
	mediaId: "m",
	startTime: ticks(START),
	duration: ticks(LENGTH),
	trimStart: ticks(TRIM),
	trimEnd: ticks(0),
	params: {},
	...(retime ? { retime } : {}),
});

describe("where a clip's words are on the timeline", () => {
	test("a clip at normal speed: the file's seconds, shifted by its place", () => {
		const m = clipMapper(clip());
		expect(m.from).toBeCloseTo(START, 6);
		expect(m.to).toBeCloseTo(START + LENGTH, 6);
		expect(m.map(TRIM)).toBeCloseTo(START, 6);
		expect(m.map(TRIM + LENGTH)).toBeCloseTo(START + LENGTH, 6);
		expect(m.map(TRIM + 4)).toBeCloseTo(START + 4, 6);
	});

	test("a clip at 2×: half the file's span per second", () => {
		const m = clipMapper(clip({ rate: 2 }));
		expect(m.map(TRIM)).toBeCloseTo(START, 6);
		expect(m.map(TRIM + 4)).toBeCloseTo(START + 2, 6);
		expect(m.map(TRIM + 16)).toBeCloseTo(START + LENGTH, 6);
	});

	test("a speed ramp: the inverse of the ramp's own table, not of its average", () => {
		const retime = { rate: 2.5, mode: "curve" as const, curve: { preset: "custom" as const, points: [{ x: 0, y: 4 }, { x: 1, y: 1 }] } };
		const m = clipMapper(clip(retime));
		for (const f of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
			const clipTime = f * LENGTH;
			const source = TRIM + getSourceTimeAtClipTime({ clipTime, retime, duration: LENGTH });
			expect(m.map(source)).toBeCloseTo(START + clipTime, 2);
		}
		// fast at first, slow at the end: half of what it plays is heard before the middle of the clip
		const span = getSourceTimeAtClipTime({ clipTime: LENGTH, retime, duration: LENGTH });
		expect(m.map(TRIM + span / 2)).toBeLessThan(START + 0.45 * LENGTH);
	});
});

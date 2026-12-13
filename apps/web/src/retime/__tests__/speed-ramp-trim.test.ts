import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import {
	buildCurve,
	getCurveTable,
	getSourceSpanAtClipTime,
	getSourceTimeAtClipTime,
	splitRetimeAtClipTime,
} from "@/retime";
import type { RetimeConfig, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import type { GroupResizeMember } from "@/timeline/group-resize";
import type { SpeedRampResizePatch } from "@/timeline/group-resize/compute-resize";
import type { MediaTime } from "@/wasm";

let computeGroupResize: typeof import("@/timeline/group-resize/compute-resize").computeGroupResize;
let getFeasibleGroupResizeDeltaRange: typeof import("@/timeline/group-resize/compute-resize").getFeasibleGroupResizeDeltaRange;
let applyElementUpdate: typeof import("@/timeline/update-pipeline").applyElementUpdate;

beforeAll(async () => {
	await installOpenCutWasm();
	({ computeGroupResize, getFeasibleGroupResizeDeltaRange } = await import(
		"@/timeline/group-resize/compute-resize"
	));
	({ applyElementUpdate } = await import("@/timeline/update-pipeline"));
});

const TICKS_PER_SECOND = 120_000;
const FPS = { numerator: 30, denominator: 1 };
const sec = (s: number) => Math.round(s * TICKS_PER_SECOND) as MediaTime;

function makeCurveRetime(preset: "flashIn" | "flashOut" | "velocity"): RetimeConfig {
	const curve = buildCurve(preset);
	return { mode: "curve", rate: getCurveTable(curve).rate, curve, maintainPitch: true };
}

function makeVideo(overrides: Partial<VideoElement> = {}): VideoElement {
	const retime = overrides.retime ?? makeCurveRetime("flashIn");
	const duration = overrides.duration ?? sec(10);
	const trimStart = overrides.trimStart ?? sec(0);
	const trimEnd = overrides.trimEnd ?? sec(0);
	const visibleSource = Math.round(
		getSourceSpanAtClipTime({ clipTime: duration, retime, duration }),
	);
	const sourceDuration =
		overrides.sourceDuration ?? ((trimStart + visibleSource + trimEnd) as MediaTime);
	return {
		id: "clip-1",
		type: "video",
		name: "Clip 1",
		mediaId: "media-1",
		startTime: sec(0),
		duration,
		trimStart,
		trimEnd,
		sourceDuration,
		retime,
		params: {
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			opacity: 1,
		},
		...overrides,
	};
}

function memberFromVideo(video: VideoElement, overrides: Partial<GroupResizeMember> = {}): GroupResizeMember {
	return {
		trackId: "main",
		elementId: video.id,
		startTime: video.startTime,
		duration: video.duration,
		trimStart: video.trimStart,
		trimEnd: video.trimEnd,
		sourceDuration: video.sourceDuration,
		retime: video.retime,
		beats: video.beats,
		leftNeighborBound: null,
		rightNeighborBound: null,
		...overrides,
	};
}

function tracksOf(element: VideoElement): SceneTracks {
	return {
		overlay: [],
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [element] },
		audio: [],
	};
}

describe("EDIT-05: preserve frame under speed-ramp trim", () => {
	test("Flash In 10s clip trimmed 2s at head advances trimStart by 789,763 ticks and matches split right half", () => {
		const retime = makeCurveRetime("flashIn");
		const video = makeVideo({ duration: sec(10), retime });
		const cut = sec(2);

		const result = computeGroupResize({
			members: [memberFromVideo(video)],
			side: "left",
			deltaTime: cut,
			fps: FPS,
			exact: true,
		});

		const patch = result.updates[0].patch as SpeedRampResizePatch;
		// Duration-aware integral is 789,762.598 ticks -> 789,763 (NOT average-rate 353,569).
		expect(Math.abs((patch.trimStart as number) - 789_763)).toBeLessThanOrEqual(1);
		expect(patch.duration).toBe(sec(8));
		expect(patch.startTime).toBe(sec(2));
		expect(patch.trimEnd).toBe(sec(0));
		expect(patch.retime?.mode).toBe("curve");

		// Compare against splitting at 2s and retaining the right half.
		const splitRef = splitRetimeAtClipTime({
			retime,
			splitClipTime: cut,
			duration: video.duration,
		}).right;
		const splitRightTrimStart = Math.round(
			getSourceSpanAtClipTime({ clipTime: cut, retime, duration: video.duration }),
		);
		expect(patch.trimStart).toBe(splitRightTrimStart as MediaTime);
		expect(patch.retime).toEqual(splitRef);

		// Apply through update-pipeline (used by both live preview and commit).
		const committed = applyElementUpdate({
			element: video,
			patch: patch as Partial<TimelineElement>,
			context: { tracks: tracksOf(video), trackId: "main" },
		}) as VideoElement;

		expect(committed.duration).toBe(sec(8));
		expect(committed.trimStart).toBe(patch.trimStart);
		expect(committed.trimEnd).toBe(sec(0));
		expect(committed.retime).toEqual(splitRef);

		// First, middle, and last retained frames agree identically with the split reference.
		for (const localTime of [0, sec(4), sec(8)]) {
			const trimmedSource =
				committed.trimStart +
				getSourceTimeAtClipTime({
					clipTime: localTime,
					retime: committed.retime,
					duration: committed.duration,
				});
			const splitSource =
				splitRightTrimStart +
				getSourceTimeAtClipTime({
					clipTime: localTime,
					retime: splitRef,
					duration: sec(8),
				});
			expect(Math.abs(trimmedSource - splitSource)).toBeLessThanOrEqual(1);
		}

		// No overshoot past sourceDuration.
		const visibleEnd =
			committed.trimStart +
			getSourceSpanAtClipTime({
				clipTime: committed.duration,
				retime: committed.retime,
				duration: committed.duration,
			});
		expect(visibleEnd).toBeLessThanOrEqual((video.sourceDuration as number) + 1);
	});

	test("Flash In and Flash Out tail trims match splitting and retaining the left half", () => {
		for (const preset of ["flashIn", "flashOut"] as const) {
			const retime = makeCurveRetime(preset);
			const video = makeVideo({ duration: sec(10), retime });
			const keep = sec(8);

			const result = computeGroupResize({
				members: [memberFromVideo(video)],
				side: "right",
				deltaTime: sec(-2),
				fps: FPS,
				exact: true,
			});
			const patch = result.updates[0].patch as SpeedRampResizePatch;

			const totalSource = Math.round(
				getSourceSpanAtClipTime({ clipTime: sec(10), retime, duration: sec(10) }),
			);
			const keptSource = Math.round(
				getSourceSpanAtClipTime({ clipTime: keep, retime, duration: sec(10) }),
			);
			const splitLeft = splitRetimeAtClipTime({
				retime,
				splitClipTime: keep,
				duration: sec(10),
			}).left;

			expect(patch.trimStart).toBe(sec(0));
			expect(patch.trimEnd).toBe((totalSource - keptSource) as MediaTime);
			expect(patch.duration).toBe(keep);
			expect(patch.retime).toEqual(splitLeft);

			const committed = applyElementUpdate({
				element: video,
				patch: patch as Partial<TimelineElement>,
				context: { tracks: tracksOf(video), trackId: "main" },
			}) as VideoElement;

			for (const localTime of [0, sec(4), keep]) {
				const trimmedSource =
					committed.trimStart +
					getSourceTimeAtClipTime({
						clipTime: localTime,
						retime: committed.retime,
						duration: committed.duration,
					});
				const splitSource =
					getSourceTimeAtClipTime({
						clipTime: localTime,
						retime: splitLeft,
						duration: keep,
					});
				expect(Math.abs(trimmedSource - splitSource)).toBeLessThanOrEqual(1);
			}
		}
	});

	test("speed-ramp trim preserves keyframes and beat marks on their exact clip-local frames", () => {
		const retime = makeCurveRetime("flashIn");
		const video = makeVideo({
			duration: sec(10),
			retime,
			beats: [sec(1), sec(3), sec(7)],
			animations: {
				opacity: {
					keys: [
						{ id: "k0", time: sec(0), value: 0.2, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "k5", time: sec(5), value: 0.9, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "k9", time: sec(9), value: 0.4, segmentToNext: "linear", tangentMode: "auto" },
					],
				},
			},
		});

		// Tail trim by 2s: retained keys in [0, 8s] MUST NOT stretch even though average curve rate changed.
		const tailPatch = computeGroupResize({
			members: [memberFromVideo(video)],
			side: "right",
			deltaTime: sec(-2),
			fps: FPS,
			exact: true,
		}).updates[0].patch;
		const tailCommitted = applyElementUpdate({
			element: video,
			patch: tailPatch as Partial<TimelineElement>,
			context: { tracks: tracksOf(video), trackId: "main" },
		}) as VideoElement;
		const tailKeys = (tailCommitted.animations?.opacity as { keys: Array<{ time: number; value: number }> }).keys;
		expect(tailKeys[0].time).toBe(sec(0));
		expect(tailKeys[1].time).toBe(sec(5));
		expect(tailKeys[tailKeys.length - 1].time).toBe(sec(8));
		expect(tailCommitted.beats).toEqual([sec(1), sec(3), sec(7)]);

		// Head trim by 2s: key at 5s moves to 3s (1:1 clip-time shift, NOT scaled by average speed!).
		const headPatch = computeGroupResize({
			members: [memberFromVideo(video)],
			side: "left",
			deltaTime: sec(2),
			fps: FPS,
			exact: true,
		}).updates[0].patch;
		const headCommitted = applyElementUpdate({
			element: video,
			patch: headPatch as Partial<TimelineElement>,
			context: { tracks: tracksOf(video), trackId: "main" },
		}) as VideoElement;
		const headKeys = (headCommitted.animations?.opacity as { keys: Array<{ time: number; value: number }> }).keys;
		expect(headKeys.some((k) => k.time === sec(3) && k.value === 0.9)).toBe(true);
		expect(headKeys.some((k) => k.time === sec(7) && k.value === 0.4)).toBe(true);
		expect(headCommitted.beats).toEqual([sec(1), sec(5)]);
	});

	test("outward head/tail trim bounds never produce negative trim or overshoot sourceDuration", () => {
		const retime = makeCurveRetime("flashIn");
		const original = makeVideo({ duration: sec(10), retime });

		// First trim 2s from head and 2s from tail.
		const headTrimmed = applyElementUpdate({
			element: original,
			patch: computeGroupResize({
				members: [memberFromVideo(original)],
				side: "left",
				deltaTime: sec(2),
				fps: FPS,
				exact: true,
			}).updates[0].patch as Partial<TimelineElement>,
			context: { tracks: tracksOf(original), trackId: "main" },
		}) as VideoElement;

		const bothTrimmed = applyElementUpdate({
			element: headTrimmed,
			patch: computeGroupResize({
				members: [memberFromVideo(headTrimmed)],
				side: "right",
				deltaTime: sec(-2),
				fps: FPS,
				exact: true,
			}).updates[0].patch as Partial<TimelineElement>,
			context: { tracks: tracksOf(headTrimmed), trackId: "main" },
		}) as VideoElement;

		// Try extending head wildly past start of media (-20s).
		const leftRange = getFeasibleGroupResizeDeltaRange({
			members: [memberFromVideo(bothTrimmed, { leftUnbounded: true })],
			side: "left",
			fps: FPS,
		});
		const leftOutward = computeGroupResize({
			members: [memberFromVideo(bothTrimmed, { leftUnbounded: true })],
			side: "left",
			deltaTime: sec(-20),
			fps: FPS,
			exact: true,
		}).updates[0].patch as SpeedRampResizePatch;
		expect(leftOutward.trimStart).toBeGreaterThanOrEqual(0);
		expect(leftRange.minDeltaTime).toBeLessThan(0);

		// Try extending tail wildly past end of media (+20s).
		const rightOutward = computeGroupResize({
			members: [memberFromVideo(bothTrimmed)],
			side: "right",
			deltaTime: sec(20),
			fps: FPS,
			exact: true,
		}).updates[0].patch as SpeedRampResizePatch;
		expect(rightOutward.trimEnd).toBeGreaterThanOrEqual(0);
		const rightEndSource =
			(rightOutward.trimStart as number) +
			getSourceSpanAtClipTime({
				clipTime: rightOutward.duration,
				retime: rightOutward.retime,
				duration: rightOutward.duration,
			});
		expect(rightEndSource).toBeLessThanOrEqual((original.sourceDuration as number) + 2);
	});

	test("constant 1x and 2x speed controls remain completely unchanged", () => {
		for (const rate of [1, 2]) {
			const retime: RetimeConfig = { mode: "constant", rate, maintainPitch: true };
			const video = makeVideo({
				duration: sec(10),
				retime,
				sourceDuration: sec(10 * rate),
			});
			const headRes = computeGroupResize({
				members: [memberFromVideo(video)],
				side: "left",
				deltaTime: sec(2),
				fps: FPS,
				exact: true,
			});
			const headPatch = headRes.updates[0].patch as SpeedRampResizePatch;
			expect(headPatch.trimStart).toBe(sec(2 * rate));
			expect(headPatch.duration).toBe(sec(8));
			expect("retime" in headPatch).toBe(false);

			const tailRes = computeGroupResize({
				members: [memberFromVideo(video)],
				side: "right",
				deltaTime: sec(-2),
				fps: FPS,
				exact: true,
			});
			const tailPatch = tailRes.updates[0].patch as SpeedRampResizePatch;
			expect(tailPatch.trimEnd).toBe(sec(2 * rate));
			expect(tailPatch.duration).toBe(sec(8));
			expect("retime" in tailPatch).toBe(false);
		}
	});

	test("repeated trim and snapshot undo cycles accumulate zero drift", () => {
		const retime = makeCurveRetime("flashIn");
		const initial = makeVideo({ duration: sec(10), retime });
		const snapshot = structuredClone(initial);

		let current = initial;
		for (let i = 0; i < 5; i++) {
			const patch = computeGroupResize({
				members: [memberFromVideo(current)],
				side: "left",
				deltaTime: sec(2),
				fps: FPS,
				exact: true,
			}).updates[0].patch;
			const trimmed = applyElementUpdate({
				element: current,
				patch: patch as Partial<TimelineElement>,
				context: { tracks: tracksOf(current), trackId: "main" },
			}) as VideoElement;
			expect(trimmed.trimStart).toBe(789_763 as MediaTime);
			// Undo restores exact prior snapshot
			current = structuredClone(snapshot);
		}
		expect(current).toEqual(snapshot);
	});
});

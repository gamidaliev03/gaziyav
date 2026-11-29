import { describe, expect, test } from "bun:test";
import {
	checkArgs,
	bytesFor,
	checkScore,
	checkWindows,
	COMPACT_BAR,
	ceilingOf,
	compactAudio,
	compactEncodeArgs,
	type CompactEncode,
	keyframeTimes,
	monoFromLevels,
	PREDICTOR,
	planCompact,
	predictVmaf,
	qualityWord,
	retryBytes,
	underBar,
	videoBpsFor,
	withPlainAac,
} from "../compact";
import { FITTED_ROWS, fitPredictor } from "../compact/calibration";
import {
	detailOf,
	motionOf,
	probeSize,
	probeTimes,
	summarize,
} from "../compact/features";

const HOUR = 3600;
const MB = 1_000_000;
// what the page measured on the calibration clips (compact/calibration.ts rows)
const HEAD = { motion: 0.559, detail: 2.787, still: 0.5, samples: 6 };
const PAN = { motion: 24.1, detail: 5.58, still: 0, samples: 6 };
const SLIDES = { motion: 0, detail: 2.612, still: 1, samples: 6 };
const req = (features: typeof HEAD | null, bytes: number, seconds = HOUR) => ({
	seconds,
	canvas: { width: 1920, height: 1080 },
	resolution: 1080,
	fps: 30,
	features,
	bytes,
	audio: true,
});

describe("the predictor", () => {
	test("its constants are the fit of the measured rows", () => {
		const fit = fitPredictor(FITTED_ROWS, ceilingOf);
		expect(fit.n).toBeGreaterThan(15);
		for (const key of ["a0", "a1", "a2", "a3", "a4", "a5"] as const)
			expect(Math.abs(fit[key] - PREDICTOR[key])).toBeLessThan(0.001);
		// the model explains the rows within a few VMAF points
		expect(fit.rmse).toBeLessThan(6);
	});
	test("more bits never predict a worse picture; motion needs more of them", () => {
		const frame = { width: 1920, height: 1080, fps: 30 };
		expect(predictVmaf(HEAD, frame, 400_000)).toBeGreaterThanOrEqual(
			predictVmaf(HEAD, frame, 190_000),
		);
		expect(predictVmaf(PAN, frame, 400_000)).toBeLessThan(
			predictVmaf(HEAD, frame, 400_000),
		);
	});
});

describe("planCompact", () => {
	test("an interview at 100 MB an hour: held, at the asked size, a good word, 1080p", () => {
		const plan = planCompact(req(HEAD, 100 * MB));
		expect(plan.tooSmall).toBe(false);
		expect(plan.bytes).toBeLessThanOrEqual(100 * MB);
		expect(plan.bytes).toBeGreaterThan(30 * MB);
		expect(plan.word === "good" || plan.word === "excellent").toBe(true);
		expect(plan.height).toBe(1080);
		expect(plan.waitSeconds).toBeGreaterThan(HOUR * 0.5);
	});
	test("fast motion at 100 MB an hour: too small, the least it holds is named and planned", () => {
		const plan = planCompact(req(PAN, 100 * MB));
		expect(plan.tooSmall).toBe(true);
		expect(plan.minBytes).toBeGreaterThan(100 * MB);
		expect(plan.bytes).toBe(plan.minBytes);
		expect(plan.vmaf).toBeGreaterThanOrEqual(COMPACT_BAR);
	});
	test("slides at 1 GB an hour: the smaller file that looks the same", () => {
		const plan = planCompact(req(SLIDES, 1000 * MB));
		expect(plan.tooSmall).toBe(false);
		expect(plan.bytes).toBeLessThan(1000 * MB);
	});
	test("the plan never goes above the window's resolution or the canvas", () => {
		const plan = planCompact({ ...req(HEAD, 400 * MB), resolution: 720 });
		expect(plan.height).toBeLessThanOrEqual(720);
		const vertical = planCompact({
			...req(HEAD, 400 * MB),
			canvas: { width: 1080, height: 1920 },
		});
		expect(vertical.width).toBeLessThanOrEqual(1080);
		expect(vertical.height).toBeGreaterThan(vertical.width);
	});
	test("while it measures: counted as a talking head", () => {
		expect(planCompact(req(null, 100 * MB)).tooSmall).toBe(false);
	});
});

describe("sizes and sound", () => {
	test("bytes ↔ bits per second round trip", () => {
		const v = videoBpsFor(100 * MB, HOUR, 32_000);
		expect(Math.abs(bytesFor(v, HOUR, 32_000) - 100 * MB)).toBeLessThan(1000);
		expect(v).toBeGreaterThan(150_000);
		expect(v).toBeLessThan(200_000);
	});
	test("HE-AAC: mono 32k, stereo 48k, a tiny stereo file v2 32k", () => {
		expect(compactAudio({ mono: true, totalBps: 222_000 })).toEqual({
			bps: 32_000,
			channels: 1,
			profile: 4,
		});
		expect(compactAudio({ mono: false, totalBps: 400_000 })).toEqual({
			bps: 48_000,
			channels: 2,
			profile: 4,
		});
		expect(compactAudio({ mono: false, totalBps: 150_000 }).profile).toBe(28);
	});
	test("mono: one channel, or the side 40 dB under the mid", () => {
		expect(monoFromLevels({ channels: 1, midDb: null, sideDb: null })).toBe(
			true,
		);
		expect(monoFromLevels({ channels: 2, midDb: -20, sideDb: null })).toBe(
			true,
		);
		expect(monoFromLevels({ channels: 2, midDb: -20, sideDb: -70 })).toBe(true);
		expect(monoFromLevels({ channels: 2, midDb: -20, sideDb: -30 })).toBe(
			false,
		);
	});
});

describe("the encode's arguments", () => {
	const job: CompactEncode = {
		input: "master.mp4",
		output: "out.mp4",
		width: 1920,
		height: 1080,
		rate: "30",
		videoBps: 180_000,
		cuts: [20, 31.5],
		frames: 1200,
		stats: "x265-pass.log",
		audio: { bps: 32_000, channels: 1, profile: 4 },
		encoder: "x265",
	};
	test("pass 1 writes only the stats", () => {
		const a = compactEncodeArgs(job, 1);
		expect(a).toContain("-an");
		expect(a.slice(-3)).toEqual(["-f", "null", "-"]);
		expect(a[a.indexOf("-x265-params") + 1]).toContain(
			"pass=1:stats=x265-pass.log",
		);
	});
	test("pass 2: HEVC Main10 hvc1, keyframes on the cuts, HE-AAC mono, Rec.709, exact frames", () => {
		const a = compactEncodeArgs(job, 2);
		const s = a.join(" ");
		expect(s).toContain("-c:v libx265");
		expect(s).toContain("-profile:v main10");
		expect(s).toContain("format=yuv420p10le");
		expect(s).toContain("-tag:v hvc1");
		expect(s).toContain("-force_key_frames 20.000000,31.500000");
		expect(s).toContain("-forced-idr 1");
		expect(s).toContain("-c:a aac_at -profile:a 4 -b:a 32000 -ac 1");
		expect(s).toContain(
			"-color_primaries bt709 -color_trc bt709 -colorspace bt709",
		);
		expect(s).toMatch(/fps=30,trim=end_frame=1200,scale=1920:1080/);
		expect(a[a.length - 1]).toBe("out.mp4");
	});
	test("the Mac's encoder: one pass, p010le", () => {
		const s = compactEncodeArgs({ ...job, encoder: "videotoolbox" }, 2).join(
			" ",
		);
		expect(s).toContain("hevc_videotoolbox");
		expect(s).toContain("format=p010le");
		expect(s).not.toContain("x265-params");
	});
	test("no AudioToolbox: plain AAC, a little more rate", () => {
		const s = withPlainAac(compactEncodeArgs(job, 2)).join(" ");
		expect(s).toContain("-c:a aac -b:a 48000");
		expect(s).not.toContain("profile:a");
	});
	test("keyframe times: inside the film, sorted, a frame apart", () => {
		expect(keyframeTimes([5, 0, 5.001, 2, 40, 39.99], 40, 30)).toEqual([2, 5]);
	});
});

describe("the check", () => {
	test("stretches spread over the film", () => {
		const w = checkWindows(3600);
		expect(w.length).toBe(12);
		expect(w[0].start).toBeGreaterThan(0);
		expect(w[w.length - 1].start + w[w.length - 1].length).toBeLessThanOrEqual(
			3600,
		);
		expect(checkWindows(1).every((x) => x.length === 1 && x.start === 0)).toBe(
			true,
		);
	});
	test("under the bar: the mean, or one stretch far under it", () => {
		expect(
			underBar(checkScore([85, 86, 84]) as { mean: number; worst: number }),
		).toBe(false);
		expect(
			underBar(checkScore([75, 78]) as { mean: number; worst: number }),
		).toBe(true);
		expect(
			underBar(checkScore([95, 95, 55]) as { mean: number; worst: number }),
		).toBe(true);
		expect(checkScore([])).toBeNull();
	});
	test("the second try is larger", () => {
		expect(retryBytes(100, 70)).toBeGreaterThanOrEqual(130);
		expect(retryBytes(100, 10)).toBeLessThanOrEqual(400);
	});
	test("quality words", () => {
		expect(qualityWord(92)).toBe("excellent");
		expect(qualityWord(85)).toBe("good");
		expect(qualityWord(60)).toBe("soft");
	});
});

describe("features", () => {
	test("motion and detail of tiny frames", () => {
		const flat = new Uint8Array(16).fill(100);
		const steps = Uint8Array.from({ length: 16 }, (_, i) =>
			i % 2 ? 110 : 100,
		);
		expect(motionOf(flat, flat)).toBe(0);
		expect(motionOf(flat, steps)).toBe(5);
		expect(detailOf(flat, 4, 4)).toBe(0);
		expect(detailOf(steps, 4, 4)).toBe(5);
		expect(summarize([]).samples).toBe(0);
	});
	test("probe size and times", () => {
		expect(probeSize({ width: 1920, height: 1080 })).toEqual({
			width: 192,
			height: 108,
		});
		const times = probeTimes(40, 30);
		expect(times.length).toBe(7);
		expect(Math.max(...times)).toBeLessThan(40);
	});
});

describe("the check's stretches (1.0.74)", () => {
	test("with the frame rate both files give the same frames by number, after a seek 2 s earlier", () => {
		const args = checkArgs({ file: "a.mp4", master: "m.mp4", start: 31.667, length: 2, width: 1920, height: 1080, fps: 30 });
		expect(args).toContain("-copyts");
		const graph = args[args.indexOf("-lavfi") + 1];
		expect(graph).toContain("between(round(t*30),950,1009)");
		expect(graph.match(/between/g)?.length).toBe(2);
		expect(args[args.indexOf("-ss") + 1]).toBe("29.667");
	});
});

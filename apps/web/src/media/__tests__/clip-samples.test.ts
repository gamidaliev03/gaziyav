// pro-heavy 09.11: a clip cut in two must tile the mix exactly — the old floor(start)/ceil(length) wrote the sample at
// every other cut twice (a click), at 30 fps as at 29.97.
import { describe, expect, test } from "bun:test";
import { clipSampleSpan, clipTimeAtSample, smoothSpeechCut } from "../clip-samples";

const TPS = 120000;

/** Clips back to back from frame-aligned cut points, as the timeline makes them. */
function pieces(cutsTicks: number[]) {
	const out: Array<{ startTime: number; duration: number }> = [];
	for (let i = 0; i + 1 < cutsTicks.length; i++) out.push({ startTime: cutsTicks[i] / TPS, duration: (cutsTicks[i + 1] - cutsTicks[i]) / TPS });
	return out;
}

describe("clipSampleSpan", () => {
	for (const [label, ticksPerFrame] of [["30 fps", 4000], ["29.97 fps", 4004], ["59.94 fps", 2002], ["23.976 fps", 5005], ["25 fps", 4800]] as const) {
		for (const rate of [48000, 44100]) {
			test(`pieces cut at ${label} frames tile a ${rate} Hz mix: no sample twice, none missing`, () => {
				const cuts = [0];
				for (let k = 1; k <= 400; k++) cuts.push(cuts[k - 1] + ((k * 37) % 61 + 1) * ticksPerFrame);
				const spans = pieces(cuts).map((p) => clipSampleSpan(p, rate));
				for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBe(spans[i - 1].start + spans[i - 1].length);
				const whole = clipSampleSpan({ startTime: 0, duration: cuts[cuts.length - 1] / TPS }, rate);
				const last = spans[spans.length - 1];
				expect(last.start + last.length).toBe(whole.length);
			});
		}
	}

	test("the case that clicked: 772000 ticks (6.4333 s) is 308800 samples at 48 kHz, on both sides of the cut", () => {
		const a = clipSampleSpan({ startTime: 0, duration: 772000 / TPS }, 48000);
		const b = clipSampleSpan({ startTime: 772000 / TPS, duration: 2 }, 48000);
		expect(a).toEqual({ start: 0, length: 308800 });
		expect(b.start).toBe(308800);
	});

	test("the second half of a split goes on reading the source where the first stopped", () => {
		// a 29.97 cut at 1601.6 samples: the first output sample of the second half is source time 1602 / 48000
		const startTime = 4004 / TPS;
		const span = clipSampleSpan({ startTime, duration: 1 }, 48000);
		expect(span.start).toBe(1602);
		const t = clipTimeAtSample(span, startTime, 0, 48000);
		expect((startTime + t) * 48000).toBeCloseTo(1602, 6);
		expect(clipTimeAtSample({ start: 0 }, 0.00001, 0, 48000)).toBe(0);
	});
});

describe("hard speech cuts", () => {
	test("a step is spread across the retained samples without fading the music", () => {
		const bed = Float32Array.from({ length: 48 }, (_, i) => 0.12 * Math.sin(i * 0.8));
		const voice = bed.map((_, i) => i < 24 ? 0.5 : -0.25);
		const mix = voice.map((v, i) => v + bed[i]);
		const before = mix.slice();
		const corrected = smoothSpeechCut(mix, bed);
		if (!corrected) throw new Error("the discontinuity was missed");
		expect(mix).toEqual(before);
		expect(corrected.length).toBe(48);
		const speech = corrected.map((v, i) => v - bed[i]);
		const dry = smoothSpeechCut(voice, new Float32Array(48))!;
		let maxStep = 0;
		for (let i = 0; i < speech.length; i++) {
			expect(speech[i]).toBeCloseTo(dry[i], 6);
			expect(speech[i] + speech[47 - i]).toBeCloseTo(0.25, 6);
			if (i) maxStep = Math.max(maxStep, Math.abs(speech[i] - speech[i - 1]));
		}
		expect(maxStep).toBeLessThan(0.06);
	});

	test("silence, a continuous tone and a natural transient are left intact", () => {
		const quiet = new Float32Array(48);
		expect(smoothSpeechCut(quiet, quiet)).toBeNull();
		expect(smoothSpeechCut(quiet.map((_, i) => 0.6 * Math.sin(i * 0.1)), quiet)).toBeNull();
		const impulse = quiet.slice();
		impulse[24] = 0.8;
		expect(smoothSpeechCut(impulse, quiet)).toBeNull();
	});

	test("skip a correction that would overload an existing track", () => {
		const bed = new Float32Array(48).fill(0.91, 0, 24);
		expect(smoothSpeechCut(bed.slice().fill(0.5, 24), bed)).toBeNull();
	});
});

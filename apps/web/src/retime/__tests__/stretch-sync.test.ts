// pro-heavy 09.11: 2× with the pitch kept left the sound 160–200 ms behind the picture (SoundTouch's latency); the
// stretch must put each moment of the source where the clip shows it, at its own pitch.
import { describe, expect, test } from "bun:test";
import { renderRetimedBuffer } from "@/retime";
import { buildCurve, getCurveTable } from "@/retime/curve";
import { getSourceSpanAtClipTime, sliceRetime } from "@/retime/split";
import { fadeGainAt } from "@/sounds/mix/fades";

class FakeBuffer {
	readonly data: Float32Array[];
	constructor(
		readonly numberOfChannels: number,
		readonly length: number,
		readonly sampleRate: number,
	) {
		this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
	}
	getChannelData(c: number) {
		return this.data[c];
	}
}
const context = { sampleRate: 48000, createBuffer: (ch: number, len: number, rate: number) => new FakeBuffer(ch, len, rate) } as unknown as BaseAudioContext;

/** 4 s of a 1 kHz beep (60 ms) at every whole second of the source, silence between. */
function beeps(rate = 48000) {
	const b = new FakeBuffer(2, 4 * rate, rate);
	for (const d of b.data) for (let i = 0; i < d.length; i++) d[i] = (i / rate) % 1 < 0.06 ? 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate) : 0;
	return b as unknown as AudioBuffer;
}

const onsets = (d: Float32Array, rate: number) => {
	const out: number[] = [];
	let last = -1e9;
	for (let i = 0; i < d.length; i++) {
		if (Math.abs(d[i]) > 0.2) {
			if (i - last > 0.2 * rate) out.push(i / rate);
			last = i;
		}
	}
	return out;
};

describe("pitch-kept speed is in step with the picture", () => {
	for (const rate of [2, 1.5, 0.5]) {
		test(`${rate}×: each beep lands at source time ÷ ${rate}, still 1 kHz`, async () => {
			const out = await renderRetimedBuffer({ audioContext: context, sourceBuffer: beeps(), trimStart: 0, clipDuration: 3.9 / rate, retime: { rate, maintainPitch: true }, maintainPitch: true });
			const d = out.getChannelData(0);
			const got = onsets(d, out.sampleRate);
			const want = [0, 1, 2, 3].map((s) => s / rate).filter((t) => t < 3.9 / rate - 0.05);
			expect(got.length).toBe(want.length);
			for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(0.015);
			// the pitch inside the second beep: zero crossings
			const from = Math.round((got[1] + 0.005) * out.sampleRate);
			let z = 0;
			const n = Math.round(0.02 * out.sampleRate);
			for (let i = from + 1; i < from + n; i++) if (d[i - 1] < 0 && d[i] >= 0) z++;
			expect(Math.abs(z / 0.02 - 1000)).toBeLessThan(80);
		});
	}
});

describe("pitch-kept cuts", () => {
	const trimStart = 0.08;
	const curve = buildCurve("custom", [{ x: 0, y: 0.3 }, { x: 0.5, y: 2 }, { x: 1, y: 0.3 }]);
	const ramp = sliceRetime({
		retime: { mode: "curve", curve, rate: getCurveTable(curve).rate },
		duration: 0.3, start: 0.04, end: 0.26,
	});
	for (const { name, retime, clipDuration, sr } of [
		{ name: "slow", retime: { rate: 0.3 }, clipDuration: 0.22, sr: 48000 },
		{ name: "ramp", retime: ramp, clipDuration: 0.22, sr: 48000 },
		{ name: "shorter than a grain", retime: { rate: 0.5 }, clipDuration: 0.016, sr: 24000 },
	]) {
		test(`${name}: neither cut edge leaks noise or adds a second fade`, async () => {
			const first = Math.round(trimStart * sr);
			const span = getSourceSpanAtClipTime({ retime, clipTime: clipDuration, duration: clipDuration });
			const end = Math.round((trimStart + span) * sr);
			const source = new FakeBuffer(2, end + first, sr);
			// Left: seeded noise only outside the cut. Right: a level reference only inside.
			let seed = 193;
			for (let i = 0; i < source.length; i++) {
				if (i >= first && i < end) source.data[1][i] = 0.75;
				else {
					seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
					source.data[0][i] = 0.95 * (seed / 2 ** 31 - 1);
				}
			}
			const out = await renderRetimedBuffer({
				audioContext: context, sourceBuffer: source as unknown as AudioBuffer,
				trimStart, clipDuration, retime, maintainPitch: true,
			});
			expect(out.length).toBe(Math.round(clipDuration * context.sampleRate));
			expect(out.getChannelData(0).every((v) => v === 0)).toBe(true);
			const level = out.getChannelData(1);
			const fades = { fadeIn: 0.01, fadeOut: 0.01, duck: false };
			const edge = Math.min(0.01, clipDuration / 2);
			let error = 0;
			for (let i = 0; i < level.length; i++) {
				const t = i / out.sampleRate;
				const expected = 0.75 * Math.sin(Math.PI / 2 * Math.min(1, t / edge, (clipDuration - t) / edge));
				const actual = level[i] * fadeGainAt(fades, t, clipDuration);
				error = Math.max(error, Math.abs(actual - expected), Math.abs(level[i] - 0.75));
			}
			expect(error).toBeLessThan(1e-6);
		});
	}

	for (const [before, after] of [[0.5, 2], [2, 0.5]]) {
		test(`440 Hz across ${before}× → ${after}× keeps adjacent source samples at the cut`, async () => {
			const sr = context.sampleRate;
			const source = new FakeBuffer(1, sr, sr);
			const tone = source.data[0];
			for (let i = 0; i < sr; i++) tone[i] = 0.8 * Math.sin(2 * Math.PI * 440 * i / sr + 0.91);
			const clipDuration = 0.16;
			const cut = trimStart + clipDuration * before;
			const render = (start: number, rate: number) => renderRetimedBuffer({
				audioContext: context, sourceBuffer: source as unknown as AudioBuffer,
				trimStart: start, clipDuration, retime: { rate }, maintainPitch: true,
			});
			const left = (await render(trimStart, before)).getChannelData(0);
			const right = (await render(cut, after)).getChannelData(0);
			expect(left[left.length - 1]).toBeCloseTo(tone[Math.round(cut * sr) - 1], 6);
			expect(right[0]).toBeCloseTo(tone[Math.round(cut * sr)], 6);
			for (const samples of [left, right]) expect(samples.every((v) => Math.abs(v) <= 0.800001)).toBe(true);
		});
	}
});

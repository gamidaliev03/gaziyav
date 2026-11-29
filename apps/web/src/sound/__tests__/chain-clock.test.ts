// The kernel's clock (dsp/chain.ts Chain.clock): a time-varying insert (the plate's modulation) follows the timeline's
// sample index, not the moment its chain was made. The player's strip node is made — and runs on silence — long before
// Play; the export's chain starts at sample 0. 1.0.74 measured the difference on the built app: the player's reverb
// send was the kernel's own output with 21 366 … 49 938 samples of silence run first (−46 … −50 dB once that pre-roll
// was put in), −23 dB off the export without it. With the clock both are the same samples.
import { describe, expect, test } from "bun:test";
import { type ChainSpec, chainCore } from "../dsp/chain";
import { soundCore } from "../dsp/core";

const kernel = chainCore(soundCore());

function noise(n: number, seed: number): Float32Array {
	const x = new Float32Array(n);
	let s = seed >>> 0;
	for (let i = 0; i < n; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		x[i] = (s / 0x80000000 - 1) * 0.25 * (Math.sin(i / 2500) > 0 ? 1 : 0);
	}
	return x;
}

/** `input` through a chain after `preRoll` samples of silence, in blocks of `block`; the clock set like the player sets it. */
function run(spec: ChainSpec, rate: number, input: Float32Array, preRoll: number, block: number, clocked: boolean): Float32Array[] {
	const chain = kernel.makeChain(rate, spec);
	const n = preRoll + input.length;
	const L = new Float32Array(n);
	const R = new Float32Array(n);
	L.set(input, preRoll);
	R.set(input, preRoll);
	for (let f = 0; f < n; f += block) {
		// the worklet: chain.clock(currentFrame − origin), origin = the frame where timeline sample 0 plays
		if (clocked) chain.clock(f - preRoll);
		chain.process(L, R, f, Math.min(n, f + block));
	}
	return [L.subarray(preRoll), R.subarray(preRoll)];
}

function residualDb(a: Float32Array[], b: Float32Array[]): number {
	let e = 0;
	let d = 0;
	for (let c = 0; c < 2; c++)
		for (let i = 0; i < a[c].length; i++) {
			e += a[c][i] * a[c][i];
			d += (a[c][i] - b[c][i]) ** 2;
		}
	return 10 * Math.log10((d + 1e-30) / e);
}

const REVERB: ChainSpec = { inserts: [{ id: "bus-reverb-1", type: "reverb", on: true, params: { mix: 100 } }] };
const VOICE_AND_REVERB: ChainSpec = {
	inserts: [
		{ id: "c", type: "compressor", on: true, params: { threshold: -28, ratio: 4, attack: 10, release: 120, makeup: 4, lookahead: 5 } },
		{ id: "r", type: "reverb", on: true, params: { mix: 40, decay: 2.5, size: 80 } },
	],
};

describe("the kernel's clock", () => {
	for (const rate of [44100, 48000]) {
		const input = noise(rate * 3, 7);
		test(`a chain made earlier and run on silence (the player) is the export's chain once clocked (${rate} Hz)`, () => {
			const exportRun = run(REVERB, rate, input, 0, 30 * rate, false);
			for (const preRoll of [128, 21366, 49938, 7 * rate + 33]) {
				expect(residualDb(exportRun, run(REVERB, rate, input, preRoll, 128, true))).toBeLessThan(-120);
			}
			// and without the clock it is the 1.0.74 difference
			expect(residualDb(exportRun, run(REVERB, rate, input, 21366, 128, false))).toBeGreaterThan(-30);
		});
		test(`the clock holds behind a look-ahead insert and across block sizes (${rate} Hz)`, () => {
			const exportRun = run(VOICE_AND_REVERB, rate, input, 0, 30 * rate, false);
			expect(residualDb(exportRun, run(VOICE_AND_REVERB, rate, input, 9999, 128, true))).toBeLessThan(-120);
			expect(residualDb(exportRun, run(VOICE_AND_REVERB, rate, input, 9999, 512, true))).toBeLessThan(-120);
		});
	}
	test("the modulation's clock wraps without drift: an hour in, the same samples as at the start", () => {
		const rate = 48000;
		const input = noise(rate, 3);
		const start = run(REVERB, rate, input, 0, 128, true);
		const chain = kernel.makeChain(rate, REVERB);
		const L = input.slice();
		const R = input.slice();
		for (let f = 0; f < L.length; f += 128) {
			chain.clock(3600 * rate + f);
			chain.process(L, R, f, Math.min(L.length, f + 128));
		}
		expect(residualDb(start, [L, R])).toBeLessThan(-120);
	});
});

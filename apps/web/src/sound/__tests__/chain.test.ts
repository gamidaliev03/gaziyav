// What the kernel's processors do to the sound (dsp/chain.ts): measured on samples, at the rates the player and the
// export run at. The contract's shapes are proven in chain-contract.test.ts.
import { describe, expect, test } from "bun:test";
import { resolveParams } from "../console/registry";
import { type ChainSpec, chainCore } from "../dsp/chain";
import { soundCore } from "../dsp/core";

const core = soundCore();
const kernel = chainCore(core);
const RATES = [44100, 48000, 96000];
const db = (x: number) => 20 * Math.log10(x);

function sine(freq: number, seconds: number, rate: number, amp = 0.25): Float32Array {
	const x = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
	return x;
}

function noise(seconds: number, seed: number, rate: number, amp = 0.25): Float32Array {
	const x = new Float32Array(Math.round(seconds * rate));
	let s = seed >>> 0;
	for (let i = 0; i < x.length; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		x[i] = (s / 0x80000000 - 1) * amp;
	}
	return x;
}

function rms(x: Float32Array, from = 0, to = x.length): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += x[i] * x[i];
	return Math.sqrt(sum / Math.max(1, to - from));
}

/** One processor over a stereo copy of `x`, in blocks. */
function through(type: string, params: Record<string, number>, rate: number, left: Float32Array, right = left, block = 128) {
	const p = kernel.makeProcessor(type, rate, { ...resolveParams(type), ...params })!;
	const l = left.slice(0);
	const r = right.slice(0);
	for (let i = 0; i < l.length; i += block) p.process(l, r, i, Math.min(l.length, i + block));
	return { l, r, p };
}

describe("equalizer", () => {
	test("a bell's measured gain at its centre is the asked gain, and the drawn curve is the measured one", () => {
		for (const rate of RATES) {
			for (const gain of [-12, -3, 6, 12]) {
				const params = { "b3.on": 1, "b3.type": 0, "b3.freq": 1000, "b3.gain": gain, "b3.q": 1.4 };
				const x = sine(1000, 1, rate);
				const { l } = through("eq", params, rate, x);
				const measured = db(rms(l, rate / 2) / rms(x, rate / 2));
				expect(Math.abs(measured - gain), `bell ${gain} dB @ ${rate}`).toBeLessThan(0.05);
			}
			// every band type: response() against sines at several frequencies
			const shapes: Array<Record<string, number>> = [
				{ "b1.on": 1, "b1.type": 1, "b1.freq": 150, "b1.gain": 6, "b1.q": 0.71 },
				{ "b7.on": 1, "b7.type": 2, "b7.freq": 6000, "b7.gain": -8, "b7.q": 0.71 },
				{ "b1.on": 1, "b1.type": 3, "b1.freq": 200, "b1.q": 0.71, "b1.slope": 24 },
				{ "b8.on": 1, "b8.type": 4, "b8.freq": 3000, "b8.q": 0.71, "b8.slope": 12 },
				{ "b4.on": 1, "b4.type": 5, "b4.freq": 1000, "b4.q": 4 },
			];
			const freqs = [60, 250, 900, 2500, 8000];
			for (const shape of shapes) {
				const params = { ...resolveParams("eq"), "b2.on": 0, "b3.on": 0, "b5.on": 0, "b7.on": 0, ...shape };
				const drawn = kernel.response("eq", params, rate, freqs, new Float32Array(freqs.length));
				freqs.forEach((f, k) => {
					const x = sine(f, 0.6, rate);
					const { l } = through("eq", params, rate, x);
					const measured = db(rms(l, Math.round(rate * 0.3)) / rms(x, Math.round(rate * 0.3)));
					if (drawn[k] > -60) expect(Math.abs(measured - drawn[k]), `${JSON.stringify(shape)} at ${f} Hz @ ${rate}`).toBeLessThan(0.05);
				});
			}
		}
	});

	test("a moved band glides: no sample jumps", () => {
		const rate = 48000;
		const x = sine(1000, 0.4, rate);
		const p = kernel.makeProcessor("eq", rate, resolveParams("eq"))!;
		const l = x.slice(0);
		const r = x.slice(0);
		for (let i = 0; i < l.length; i += 128) {
			if (i === 128 * 40) p.set({ "b3.gain": 18, "b3.freq": 1000 });
			p.process(l, r, i, Math.min(l.length, i + 128));
		}
		let jump = 0;
		for (let i = 1; i < l.length; i++) jump = Math.max(jump, Math.abs(l[i] - l[i - 1]));
		// a 1 kHz sine at 0.25 × 8 (18 dB) moves at most 2π · 1000 / 48000 · 2 a sample
		expect(jump).toBeLessThan(0.27);
	});
});

describe("compressor", () => {
	test("its static curve: a steady sound lands where threshold, ratio, knee and makeup say", () => {
		for (const rate of [44100, 48000]) {
			const params = { threshold: -20, ratio: 4, knee: 6, attack: 1, release: 50, makeup: 3, detector: 0 };
			for (const level of [-40, -26, -21, -20, -18, -10, -3]) {
				// a square wave: |x| is the level all the time, so the peak detector reads it exactly
				const a = 10 ** (level / 20);
				const x = new Float32Array(rate);
				for (let i = 0; i < x.length; i++) x[i] = Math.floor((i * 200) / rate) % 2 ? a : -a;
				const { l } = through("compressor", params, rate, x);
				const out = db(rms(l, rate / 2));
				const want = kernel.curve("compressor", { ...resolveParams("compressor"), ...params }, level);
				expect(Math.abs(out - want), `in ${level} dB @ ${rate}`).toBeLessThan(0.1);
			}
			// over the knee: −10 dB in, 10 dB over a −20 threshold at 4:1 → −20 + 2.5 + 3 makeup
			expect(kernel.curve("compressor", { ...resolveParams("compressor"), ...params }, -10)).toBeCloseTo(-14.5, 6);
		}
	});

	test("the RMS detector reads a sine's RMS", () => {
		const rate = 48000;
		const params = { threshold: -30, ratio: 3, knee: 0, attack: 5, release: 100, makeup: 0, detector: 1 };
		const x = sine(1000, 1, rate, 0.5);
		const { l } = through("compressor", params, rate, x);
		const level = db(rms(x));
		const want = kernel.curve("compressor", { ...resolveParams("compressor"), ...params }, level);
		expect(Math.abs(db(rms(l, rate / 2)) - want)).toBeLessThan(0.1);
	});

	test("attack and release: 63 % of the change in the set times (within 10 %)", () => {
		const rate = 48000;
		const attack = 20;
		const release = 200;
		const params = { threshold: -30, ratio: RATIO_TEST, knee: 0, attack, release, makeup: 0, detector: 0 };
		const loud = 10 ** (-10 / 20);
		const quiet = 10 ** (-40 / 20);
		const x = new Float32Array(rate * 2);
		for (let i = 0; i < x.length; i++) x[i] = (i < rate * 0.5 || i >= rate ? quiet : loud) * (i % 2 ? 1 : -1);
		const { l } = through("compressor", params, rate, x);
		const gainDb = (i: number) => db(Math.abs(l[i] / x[i]));
		const full = gainDb(rate - 1);
		// attack: from 0 dB to `full`; 63 % of it at `attack` ms after the step
		const crossedAttack = firstIndex(rate * 0.5, rate, (i) => gainDb(i) <= full * 0.632);
		expect(Math.abs((crossedAttack - rate * 0.5) / ((attack * rate) / 1000) - 1)).toBeLessThan(0.1);
		// release: back from `full` towards 0 dB
		const crossedRelease = firstIndex(rate, rate * 2, (i) => gainDb(i) >= full * 0.368);
		expect(Math.abs((crossedRelease - rate) / ((release * rate) / 1000) - 1)).toBeLessThan(0.1);
	});

	test("look-ahead delays the sound by exactly its reported latency", () => {
		const rate = 48000;
		const p = kernel.makeProcessor("compressor", rate, { ...resolveParams("compressor"), lookahead: 5, threshold: 0, ratio: 1 })!;
		expect(p.latency).toBe(240);
		const x = new Float32Array(2000);
		x[100] = 0.5;
		const l = x.slice(0);
		const r = x.slice(0);
		p.process(l, r, 0, x.length);
		expect(l[100 + 240]).toBe(0.5);
		expect(l[100]).toBe(0);
	});
});

const RATIO_TEST = 20;

function firstIndex(from: number, to: number, test: (i: number) => boolean): number {
	for (let i = from; i < to; i++) if (test(i)) return i;
	return to;
}

describe("gate / expander", () => {
	test("the gate closes under its threshold by its range, and opens above it", () => {
		const rate = 48000;
		const params = { threshold: -45, range: -40, ratio: 20, attack: 1, hold: 20, release: 50, hysteresis: 3 };
		const quiet = sine(1000, 1, rate, 10 ** (-60 / 20));
		const shut = through("gate", params, rate, quiet).l;
		expect(Math.abs(db(rms(shut, rate / 2) / rms(quiet, rate / 2)) - -40)).toBeLessThan(0.2);
		const loud = sine(1000, 1, rate, 10 ** (-20 / 20));
		const open = through("gate", params, rate, loud).l;
		expect(Math.abs(db(rms(open, rate / 2) / rms(loud, rate / 2)))).toBeLessThan(0.01);
		expect(kernel.curve("gate", { ...resolveParams("gate"), ...params }, -60)).toBeCloseTo(-100, 6);
		// an expander at 2:1: 10 dB under the threshold comes out 20 dB under
		expect(kernel.curve("gate", { ...resolveParams("gate"), ...params, ratio: 2 }, -55)).toBeCloseTo(-65, 6);
	});
});

describe("de-esser", () => {
	test("turns a loud band above its frequency down, never by more than its range, and leaves the lows", () => {
		const rate = 48000;
		const params = { freq: 5000, threshold: -30, range: 8, mode: 0 };
		const ess = sine(8000, 1, rate, 0.5);
		// wide band: exactly the range
		const wide = through("deesser", { ...params, mode: 1 }, rate, ess).l;
		expect(Math.abs(db(rms(wide, rate / 2) / rms(ess, rate / 2)) - -8)).toBeLessThan(0.1);
		// split band: the sound above the frequency, by about the range (the crossover's phase near it gives a little more)
		const out = through("deesser", params, rate, ess).l;
		const taken = db(rms(out, rate / 2) / rms(ess, rate / 2));
		expect(taken).toBeLessThan(-6);
		expect(taken).toBeGreaterThan(-10);
		const air = sine(14000, 1, rate, 0.5);
		const high = db(rms(through("deesser", params, rate, air).l, rate / 2) / rms(air, rate / 2));
		expect(Math.abs(high - -8)).toBeLessThan(1);
		const low = sine(200, 1, rate, 0.5);
		const kept = through("deesser", params, rate, low).l;
		expect(Math.abs(db(rms(kept, rate / 2) / rms(low, rate / 2)))).toBeLessThan(0.1);
	});
});

describe("limiter", () => {
	test("never over its ceiling by the core's true-peak meter, at any rate, after a new ceiling too", () => {
		for (const rate of RATES) {
			for (const ceiling of [-1, -3]) {
				const x = noise(2, 5, rate, 1);
				const y = noise(2, 6, rate, 1);
				const p = kernel.makeProcessor("limiter", rate, { ...resolveParams("limiter"), gain: 12, ceiling: -6 })!;
				const l = x.slice(0);
				const r = y.slice(0);
				for (let i = 0; i < l.length; i += 128) {
					if (i === 128 * 100) p.set({ ceiling });
					p.process(l, r, i, Math.min(l.length, i + 128));
				}
				const meter = core.makeMeter(rate, 2);
				let tp = 0;
				// measured after the new ceiling has come through the delay
				const from = 128 * 100 + p.latency;
				meter.push([l.subarray(from), r.subarray(from)], 0, l.length - from, (_e, t) => {
					tp = Math.max(tp, t);
				});
				tp = Math.max(tp, meter.finish().truePeak);
				expect(db(tp), `ceiling ${ceiling} @ ${rate}`).toBeLessThanOrEqual(ceiling + 0.02);
				expect(p.reduction()).toBeLessThan(-3);
			}
		}
	});
});

describe("reverb", () => {
	test("its tail falls 60 dB in the asked decay time (within 15 %), and fully wet has no dry sound", () => {
		const rate = 48000;
		for (const decay of [1, 2.5]) {
			const params = { preDelay: 0, decay, size: 60, damping: 0, lowCut: 20, highCut: 20000, mix: 100 };
			const n = Math.round(rate * (decay * 1.6 + 0.5));
			const x = new Float32Array(n);
			x[0] = 1;
			const { l, r } = through("reverb", params, rate, x, x, 1000);
			// fully wet: the impulse itself is not in the output
			expect(Math.abs(l[0])).toBeLessThan(1e-6);
			// Schroeder backward integration of the energy; the slope from −5 to −35 dB, extrapolated to −60
			const energy = new Float64Array(n);
			let sum = 0;
			for (let i = n - 1; i >= 0; i--) {
				sum += l[i] * l[i] + r[i] * r[i];
				energy[i] = sum;
			}
			const level = (i: number) => 10 * Math.log10(energy[i] / energy[0]);
			const t5 = firstIndex(0, n, (i) => level(i) <= -5);
			const t35 = firstIndex(0, n, (i) => level(i) <= -35);
			const rt60 = ((t35 - t5) / rate) * 2;
			expect(Math.abs(rt60 / decay - 1), `decay ${decay}: measured ${rt60.toFixed(2)} s`).toBeLessThan(0.15);
		}
	});
});

describe("width", () => {
	test("0 % is mono, 100 % is the sound, mono below takes the lows of the side", () => {
		const rate = 48000;
		const left = noise(0.5, 1, rate);
		const right = noise(0.5, 2, rate);
		const mono = through("width", { width: 0 }, rate, left, right);
		for (let i = 0; i < left.length; i += 101) expect(mono.l[i]).toBeCloseTo(mono.r[i], 7);
		const same = through("width", { width: 100 }, rate, left, right);
		expect(same.l).toEqual(left.slice(0));
		// a 50 Hz difference between the sides goes, a 2 kHz one stays
		const s50 = sine(50, 1, rate);
		const bass = through("width", { monoBelow: 200 }, rate, s50, s50.map((v) => -v));
		expect(rms(bass.l, rate / 2) / rms(s50, rate / 2)).toBeLessThan(0.1);
		const s2k = sine(2000, 1, rate);
		const air = through("width", { monoBelow: 200 }, rate, s2k, s2k.map((v) => -v));
		expect(Math.abs(db(rms(air.l, rate / 2) / rms(s2k, rate / 2)))).toBeLessThan(0.1);
	});
});

describe("delay", () => {
	test("echoes at its time, each repeat lower by the feedback", () => {
		const rate = 48000;
		const params = { time: 100, feedback: 50, pingPong: 0, lowCut: 1, highCut: 20000, mix: 100 };
		const x = new Float32Array(rate);
		x[0] = 1;
		const { l } = through("delay", params, rate, x);
		const peakNear = (at: number) => {
			let m = 0;
			for (let i = at - 3; i <= at + 3; i++) m = Math.max(m, Math.abs(l[i]));
			return m;
		};
		const first = peakNear(4800);
		const second = peakNear(9600);
		expect(first).toBeGreaterThan(0.9);
		expect(Math.abs(second / first - 0.5)).toBeLessThan(0.05);
	});
});

describe("every processor at neutral settings is transparent", () => {
	const NEUTRAL: Record<string, Record<string, number>> = {
		eq: {},
		compressor: { threshold: 0, ratio: 1 },
		gate: { threshold: -80, range: 0 },
		deesser: { range: 0 },
		limiter: { gain: 0, ceiling: -1 },
		saturation: { mix: 0 },
		width: {},
		delay: { mix: 0 },
		reverb: { mix: 0 },
	};
	test("null test under −90 dB against the input delayed by the latency, at every rate", () => {
		for (const rate of RATES) {
			for (const [type, params] of Object.entries(NEUTRAL)) {
				const left = noise(0.5, 3, rate, 0.1);
				const right = noise(0.5, 4, rate, 0.1);
				const { l, r, p } = through(type, params, rate, left, right);
				const d = p.latency;
				let err = 0;
				let sig = 0;
				for (let i = d; i < l.length; i++) {
					err += (l[i] - left[i - d]) ** 2 + (r[i] - right[i - d]) ** 2;
					sig += left[i - d] ** 2 + right[i - d] ** 2;
				}
				const nul = err > 0 ? 10 * Math.log10(err / sig) : Number.NEGATIVE_INFINITY;
				expect(nul, `${type} @ ${rate}`).toBeLessThan(-90);
			}
		}
	});
});

describe("the chain", () => {
	const voice = (): ChainSpec => ({
		inserts: [
			{ id: "eq-1", type: "eq", on: true, params: { ...resolveParams("eq"), "b1.on": 1, "b3.gain": -4 } },
			{ id: "compressor-1", type: "compressor", on: true, params: { ...resolveParams("compressor"), lookahead: 3, threshold: -24 } },
			{ id: "reverb-1", type: "reverb", on: true, params: resolveParams("reverb") },
		],
	});

	test("block-size invariant with settings moved on the way", () => {
		const rate = 48000;
		const left = noise(0.4, 9, rate);
		const right = noise(0.4, 10, rate);
		const run = (block: number) => {
			const chain = kernel.makeChain(rate, voice());
			const l = left.slice(0);
			const r = right.slice(0);
			for (let i = 0; i < l.length; i += block) {
				if (i === 4800) chain.set("compressor-1", { threshold: -40, makeup: 6 });
				if (i === 9600) chain.set("eq-1", { "b3.gain": 9 });
				chain.process(l, r, i, Math.min(l.length, i + block));
			}
			return l;
		};
		const whole = run(4800);
		expect(run(96)).toEqual(whole);
		expect(run(1600)).toEqual(whole);
	});

	test("switching, adding, removing and reordering under a steady tone never clicks", () => {
		const rate = 48000;
		const x = sine(110, 2, rate, 0.4);
		const chain = kernel.makeChain(rate, { inserts: [] });
		const l = x.slice(0);
		const r = x.slice(0);
		const eq = { id: "eq-1", type: "eq", on: true, params: { ...resolveParams("eq"), "b2.gain": 9 } };
		const sat = { id: "saturation-1", type: "saturation", on: true, params: { ...resolveParams("saturation"), drive: 3 } };
		const lim = { id: "limiter-1", type: "limiter", on: true, params: resolveParams("limiter") };
		const steps: Array<[number, ChainSpec]> = [
			[20, { inserts: [eq] }],
			[60, { inserts: [eq, sat] }],
			[100, { inserts: [{ ...eq, on: false }, sat] }],
			[140, { inserts: [{ ...eq, on: true }, sat, lim] }],
			[200, { inserts: [sat, eq, lim] }],
			[260, { inserts: [sat] }],
		];
		for (let i = 0, block = 0; i < l.length; i += 128, block++) {
			for (const [at, spec] of steps) if (at === block) chain.replace(spec);
			chain.process(l, r, i, Math.min(l.length, i + 128));
		}
		let jump = 0;
		for (let i = 1; i < l.length; i++) jump = Math.max(jump, Math.abs(l[i] - l[i - 1]));
		// the tone itself moves 2π · 110 / 48000 · 0.4 · (up to +9 dB) ≈ 0.016 a sample at most
		expect(jump).toBeLessThan(0.03);
	});

	test("its spectrum probe reads a full-scale sine at 0 dB in its bin", () => {
		const rate = 48000;
		const chain = kernel.makeChain(rate, { inserts: [] });
		chain.probe("", true);
		const bins = kernel.spectrumBins;
		// exactly on bin 100
		const f = (100 * rate) / (2 * bins);
		const x = sine(f, 0.2, rate, 1);
		chain.process(x, x.slice(0), 0, x.length);
		const out = new Float32Array(bins);
		expect(chain.spectrum(out)).toBe(true);
		expect(Math.abs(out[100])).toBeLessThan(0.05);
		expect(out[300]).toBeLessThan(-80);
		expect(chain.spectrum(out)).toBe(false);
	});
});

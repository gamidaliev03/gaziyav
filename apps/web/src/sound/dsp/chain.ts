// The mixer's processing kernel: the processors of a strip (equalizer, compressor, gate / expander, de-esser, limiter,
// saturation, stereo width, delay, reverb) and the chain that runs them in order — as ONE self-contained function,
// like dsp/core.ts. It runs as it is on the page (the export's mix) and, turned into text with toString(), inside the
// audio worklet (the player's strips): the same arithmetic in both places.
//
// RULES for this file (the worklet gets the function's text, nothing else) — the same as core.ts:
//   · nothing outside the function's own body may be referenced — no imports, no module constants, only globals
//     every JS realm has (Math, Number, Float32Array, Float64Array, Int32Array). The one thing handed in is `core`
//     (the result of soundCore(): its limiter and its interpolation filters);
//   · plain functions and loops only: no classes, no spread, no destructuring, no optional chaining, nothing a
//     compiler would turn into a call to a helper that lives outside;
//   · every processor is BLOCK-SIZE INVARIANT: its state and the glide of its settings advance per sample, so the
//     worklet's 128-frame quanta and the export's long windows give the same samples;
//   · it must be right at ANY sample rate: the player runs at the device's rate, the export at 48 kHz;
//   · process() allocates nothing; recursive states are kept out of the denormal range («+ DN − DN»).
//
// THE CONTRACT (what the model, the player, the export and the panels are written against):
//   · a chain is described by a ChainSpec: the inserts in order, each with its id, its type, its switch and EVERY
//     setting of its type as a number (sound/console/model.ts chainSpec() makes it from the project, with the
//     defaults of sound/console/registry.ts filled in; a choice arrives as the place of its option there);
//   · sound is always two channels, worked in place;
//   · an insert that is switched off still delays the sound by its latency, so a switch never moves the strip in time;
//   · the pictures are computed here too (response, curve), so what a panel draws is what is heard.
//
// SOURCES (formulas and published designs; no code was copied):
//   · equalizer and every filter: R. Bristow-Johnson, «Cookbook formulae for audio EQ biquad filter coefficients»
//     (W3C Note «Audio EQ Cookbook»). Coefficients glide linearly over 10 ms; the stability triangle of a biquad's
//     denominator is convex, so every coefficient set on the way is stable;
//   · compressor: the feed-forward log-domain design with a soft knee and a smoothed («branching») gain of
//     D. Giannoulis, M. Massberg, J. D. Reiss, «Digital Dynamic Range Compressor Design — A Tutorial and Analysis»,
//     JAES 60(6), 2012;
//   · gate / expander, de-esser, width, delay: textbook designs written here;
//   · limiter: the core's own look-ahead true-peak limiter (dsp/core.ts makeLimiter);
//   · saturation: 4× oversampled through the core's Kaiser-sinc interpolation filter (the same filter decimates);
//   · reverb: J. Dattorro, «Effect Design, Part 1: Reverberator and Other Filters», JAES 45(9), 1997 — the plate's
//     published topology, delay lengths and output taps (written from the paper; khoin/DattorroReverbNode, public
//     domain, was the map's reference for the same paper).
import type { SoundCore } from "./core";

/** One insert as the kernel takes it. */
export interface ChainInsertSpec {
	id: string;
	/** "eq" | "compressor" | "gate" | "deesser" | "limiter" | "saturation" | "width" | "delay" | "reverb". */
	type: string;
	on: boolean;
	/** Every key of the type (registry.ts), as numbers. */
	params: Record<string, number>;
}

export interface ChainSpec {
	inserts: ChainInsertSpec[];
}

/** One processor: the state of one insert at one sample rate. */
export interface ChainProcessor {
	type: string;
	/** Its output is its input delayed by this many samples (look-ahead, oversampling); 0 for most. */
	latency: number;
	/** How many samples it can still sound after its input stopped (delay, reverb); 0 for the others. */
	tail: number;
	/** New settings (only the keys given). They are glided to inside, per sample: never a click. */
	set(params: Record<string, number>): void;
	/** Works frames [from, to) of the two channels in place. */
	process(left: Float32Array, right: Float32Array, from: number, to: number): void;
	/** The deepest gain reduction since this was last asked, dB: 0 = none, −6 = six dB taken away. */
	reduction(): number;
	/** The highest level its detector saw since this was last asked, dB (−Infinity: silence, or no detector). */
	level(): number;
	reset(): void;
	/**
	 * Where on the timeline's sample clock the next sample it works is (a processor that changes with time — the
	 * plate's modulation — follows this clock, not its own history, so the player and the export, which start it at
	 * different moments, run it in the same phase). Optional: only time-varying processors have it.
	 */
	clock?(index: number): void;
}

/** What a chain says about the sound that left it since the last reading. */
export interface ChainMeters {
	/** The highest sample, linear, left and right. */
	peakL: number;
	peakR: number;
	/** Root mean square, linear, left and right. */
	rmsL: number;
	rmsR: number;
	/** Phase correlation of left and right, −1 … +1 (0 for silence). */
	corr: number;
	/** By insert id: the deepest gain reduction, dB (0 = none, negative = taken away). */
	gr: Record<string, number>;
	/** By insert id: the highest level its detector saw, dB (−Infinity when it has none). */
	level: Record<string, number>;
}

/** A chain built for one sample rate. */
export interface Chain {
	/** Samples by which the output is behind the input (every insert counts, on or off). */
	latency(): number;
	/** Samples the chain can ring on after its input stops. */
	tail(): number;
	/** Works frames [from, to) of the two channels in place, through every insert that is on, in order. */
	process(left: Float32Array, right: Float32Array, from: number, to: number): void;
	/** New settings for one insert (only the keys given), heard at once. False when the chain has no such insert. */
	set(insertId: string, params: Record<string, number>): boolean;
	/** Another chain in this one's place (add, remove, reorder, switch): an insert whose id and type stay keeps its state; the change is cross-faded. */
	replace(spec: ChainSpec): void;
	/** The meters since the last reading (reading starts them again). */
	meters(): ChainMeters;
	/** Which point's spectrum is watched: before (`post` false) or after an insert; "" as the id = the whole chain's input / output; null = none. */
	probe(insertId: string | null, post: boolean): void;
	/** The watched point's latest spectrum, dB per bin, into `out` (ChainCore.spectrumBins long; bin k is k · rate / (2 · bins) Hz). False when there is nothing new. */
	spectrum(out: Float32Array): boolean;
	reset(): void;
	/**
	 * The index on the timeline's sample clock of the next sample `process` gets (the export: its own sample index,
	 * from 0; the player: the context frame less the frame where timeline sample 0 plays). Without a call the chain
	 * counts the samples it worked, from 0.
	 */
	clock(index: number): void;
}

export interface ChainCore {
	/** The processor types this kernel builds. */
	types: string[];
	/** Bins of a probe's spectrum. */
	spectrumBins: number;
	/** One processor by itself; null for a type the kernel does not know. */
	makeProcessor(type: string, rate: number, params: Record<string, number>): ChainProcessor | null;
	makeChain(rate: number, spec: ChainSpec): Chain;
	/**
	 * The magnitude response of one insert at `freqs` (Hz), dB, into `out`: the equalizer's summed curve (`band` 1 … 8
	 * = that band alone), the de-esser's band; 0 dB everywhere for the others. Pure.
	 */
	response(type: string, params: Record<string, number>, rate: number, freqs: ArrayLike<number>, out: Float32Array, band?: number): Float32Array;
	/** The level (dB) a steady sound of `inDb` comes out at: the compressor's and the gate's static curve (makeup included); `inDb` for the others. Pure. */
	curve(type: string, params: Record<string, number>, inDb: number): number;
	/** The latency of a spec at a rate, samples, without keeping a chain. */
	latency(spec: ChainSpec, rate: number): number;
	/** The tail of a spec at a rate, samples. */
	tail(spec: ChainSpec, rate: number): number;
}

export function chainCore(core: SoundCore): ChainCore {
	var TYPES = ["eq", "compressor", "gate", "deesser", "limiter", "saturation", "width", "delay", "reverb"];
	var SPECTRUM_BINS = 1024;
	/** registry.ts RATIO_INFINITE: a ratio at the top of its range is ∞:1. */
	var RATIO_INF = 20;
	var EQ_BANDS = 8;
	/** registry.ts LIMITER_INSERT_LOOKAHEAD_MS. */
	var LIMITER_LOOKAHEAD_MS = 5;
	/** The most look-ahead a compressor or gate may have (registry.ts). */
	var MAX_LOOKAHEAD_MS = 10;
	/** Settings glide to a new value over this long; inserts fade in and out over the same. */
	var GLIDE_S = 0.01;
	/** The core's interpolation filter (dsp/core.ts): 4 phases, 24 taps a phase. */
	var PHASES = 4;
	var TAPS = 24;
	var HALF = TAPS / 2;
	/** Saturation's latency: half the up-sampler (12) and half the decimator (48 at 4× = 12). */
	var SAT_LATENCY = TAPS;
	/** Keeps recursive states out of the denormal range: x + DN − DN is x for any audible x and 0 for a tiny one. */
	var DN = 1e-20;
	var LOG10_20 = 20 / Math.LN10;
	var DB_TO_LN = Math.LN10 / 20;

	function known(type: string): boolean {
		for (var i = 0; i < TYPES.length; i++) if (TYPES[i] === type) return true;
		return false;
	}

	function num(params: Record<string, number> | null | undefined, key: string, fallback: number): number {
		if (!params) return fallback;
		var v = params[key];
		return typeof v === "number" && v === v && v !== Number.POSITIVE_INFINITY && v !== Number.NEGATIVE_INFINITY ? v : fallback;
	}

	function clamp(v: number, lo: number, hi: number): number {
		return v < lo ? lo : v > hi ? hi : v;
	}

	function toDb(x: number): number {
		return x > 1e-10 ? Math.log(x) * LOG10_20 : -200;
	}

	function fromDb(db: number): number {
		return Math.exp(db * DB_TO_LN);
	}

	/** The one-pole coefficient that reaches 63 % in `ms` milliseconds. */
	function poleOf(ms: number, rate: number): number {
		var n = (ms * rate) / 1000;
		return n > 0 ? Math.exp(-1 / n) : 0;
	}

	function glideLength(rate: number): number {
		return Math.max(1, Math.round(rate * GLIDE_S));
	}

	// ── scalar glides ──
	// A setting that changes is reached by a straight ramp of exactly `n` samples: per sample, so any block size gives
	// the same values. r = [value, target, step, samples left].

	function ramp(value: number): Float64Array {
		var r = new Float64Array(4);
		r[0] = value;
		r[1] = value;
		return r;
	}

	function aim(r: Float64Array, target: number, n: number): void {
		r[1] = target;
		if (r[0] === target) {
			r[3] = 0;
			return;
		}
		r[2] = (target - r[0]) / n;
		r[3] = n;
	}

	function jump(r: Float64Array, value: number): void {
		r[0] = value;
		r[1] = value;
		r[3] = 0;
	}

	// ── biquads (RBJ cookbook) ──
	// Kinds: 0 bell, 1 low shelf, 2 high shelf, 3 high-pass (low cut), 4 low-pass (high cut), 5 notch, −1 identity.

	function design(kind: number, freq: number, gainDb: number, q: number, rate: number, out: Float64Array, o: number): void {
		if (kind < 0) {
			out[o] = 1;
			out[o + 1] = 0;
			out[o + 2] = 0;
			out[o + 3] = 0;
			out[o + 4] = 0;
			return;
		}
		var f = clamp(freq, 1, rate * 0.49);
		var w0 = (2 * Math.PI * f) / rate;
		var c = Math.cos(w0);
		var s = Math.sin(w0);
		var Q = q > 0.01 ? q : 0.01;
		var alpha = s / (2 * Q);
		var A = Math.pow(10, gainDb / 40);
		var b0 = 1;
		var b1 = 0;
		var b2 = 0;
		var a0 = 1;
		var a1 = 0;
		var a2 = 0;
		var sq: number;
		if (kind === 0) {
			b0 = 1 + alpha * A;
			b1 = -2 * c;
			b2 = 1 - alpha * A;
			a0 = 1 + alpha / A;
			a1 = -2 * c;
			a2 = 1 - alpha / A;
		} else if (kind === 1) {
			sq = 2 * Math.sqrt(A) * alpha;
			b0 = A * (A + 1 - (A - 1) * c + sq);
			b1 = 2 * A * (A - 1 - (A + 1) * c);
			b2 = A * (A + 1 - (A - 1) * c - sq);
			a0 = A + 1 + (A - 1) * c + sq;
			a1 = -2 * (A - 1 + (A + 1) * c);
			a2 = A + 1 + (A - 1) * c - sq;
		} else if (kind === 2) {
			sq = 2 * Math.sqrt(A) * alpha;
			b0 = A * (A + 1 + (A - 1) * c + sq);
			b1 = -2 * A * (A - 1 + (A + 1) * c);
			b2 = A * (A + 1 + (A - 1) * c - sq);
			a0 = A + 1 - (A - 1) * c + sq;
			a1 = 2 * (A - 1 - (A + 1) * c);
			a2 = A + 1 - (A - 1) * c - sq;
		} else if (kind === 3) {
			b0 = (1 + c) / 2;
			b1 = -(1 + c);
			b2 = (1 + c) / 2;
			a0 = 1 + alpha;
			a1 = -2 * c;
			a2 = 1 - alpha;
		} else if (kind === 4) {
			b0 = (1 - c) / 2;
			b1 = 1 - c;
			b2 = (1 - c) / 2;
			a0 = 1 + alpha;
			a1 = -2 * c;
			a2 = 1 - alpha;
		} else {
			b0 = 1;
			b1 = -2 * c;
			b2 = 1;
			a0 = 1 + alpha;
			a1 = -2 * c;
			a2 = 1 - alpha;
		}
		out[o] = b0 / a0;
		out[o + 1] = b1 / a0;
		out[o + 2] = b2 / a0;
		out[o + 3] = a1 / a0;
		out[o + 4] = a2 / a0;
	}

	/** |H(e^jw)| of a biquad, dB. */
	function magnitudeDb(cf: Float64Array, o: number, freq: number, rate: number): number {
		var w = (2 * Math.PI * freq) / rate;
		var c1 = Math.cos(w);
		var s1 = Math.sin(w);
		var c2 = Math.cos(2 * w);
		var s2 = Math.sin(2 * w);
		var nr = cf[o] + cf[o + 1] * c1 + cf[o + 2] * c2;
		var ni = -(cf[o + 1] * s1 + cf[o + 2] * s2);
		var dr = 1 + cf[o + 3] * c1 + cf[o + 4] * c2;
		var di = -(cf[o + 3] * s1 + cf[o + 4] * s2);
		var num2 = nr * nr + ni * ni;
		var den2 = dr * dr + di * di;
		if (!(num2 > 1e-30)) return -300;
		return 10 * Math.log10(num2 / den2);
	}

	function isIdentity(cf: Float64Array, o: number): boolean {
		return cf[o] === 1 && cf[o + 1] === 0 && cf[o + 2] === 0 && cf[o + 3] === 0 && cf[o + 4] === 0;
	}

	/**
	 * A biquad whose coefficients glide: cur, target, step (5 each) and samples left, for two channels' states.
	 * g = { c: Float64Array(16) [cur 0-4, target 5-9, step 10-14, left 15], s: Float64Array(4) [l1 l2 r1 r2] }.
	 */
	function glidedBiquad(): { c: Float64Array; s: Float64Array } {
		var c = new Float64Array(16);
		c[0] = 1;
		c[5] = 1;
		return { c: c, s: new Float64Array(4) };
	}

	var designScratch = new Float64Array(5);

	function aimBiquad(g: { c: Float64Array; s: Float64Array }, kind: number, freq: number, gainDb: number, q: number, rate: number, n: number, now: boolean): void {
		design(kind, freq, gainDb, q, rate, designScratch, 0);
		var c = g.c;
		var moving = false;
		for (var k = 0; k < 5; k++) {
			c[5 + k] = designScratch[k];
			if (c[k] !== designScratch[k]) moving = true;
		}
		if (now || !moving) {
			for (var j = 0; j < 5; j++) {
				c[j] = c[5 + j];
				c[10 + j] = 0;
			}
			c[15] = 0;
			return;
		}
		for (var m = 0; m < 5; m++) c[10 + m] = (c[5 + m] - c[m]) / n;
		c[15] = n;
	}

	/** Is it a straight wire, and not moving? */
	function biquadIdle(g: { c: Float64Array; s: Float64Array }): boolean {
		return g.c[15] === 0 && isIdentity(g.c, 0);
	}

	/** Runs the biquad over frames [from, to) of two channels (transposed direct form II), its glide advancing per sample. */
	function runBiquad(g: { c: Float64Array; s: Float64Array }, left: Float32Array, right: Float32Array, from: number, to: number): void {
		var c = g.c;
		var s = g.s;
		var b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
		var left0 = c[15];
		var l1 = s[0], l2 = s[1], r1 = s[2], r2 = s[3];
		var x: number;
		var y: number;
		for (var i = from; i < to; i++) {
			if (left0 > 0) {
				left0--;
				if (left0 === 0) {
					b0 = c[5];
					b1 = c[6];
					b2 = c[7];
					a1 = c[8];
					a2 = c[9];
				} else {
					b0 += c[10];
					b1 += c[11];
					b2 += c[12];
					a1 += c[13];
					a2 += c[14];
				}
			}
			x = left[i];
			y = b0 * x + l1;
			l1 = b1 * x - a1 * y + l2 + DN - DN;
			l2 = b2 * x - a2 * y;
			left[i] = y;
			x = right[i];
			y = b0 * x + r1;
			r1 = b1 * x - a1 * y + r2 + DN - DN;
			r2 = b2 * x - a2 * y;
			right[i] = y;
		}
		c[0] = b0;
		c[1] = b1;
		c[2] = b2;
		c[3] = a1;
		c[4] = a2;
		c[15] = left0;
		s[0] = l1;
		s[1] = l2;
		s[2] = r1;
		s[3] = r2;
	}

	/** One sample of a fixed biquad on one state pair (detectors: no glide). st[o], st[o+1]. */
	function biquadStep(cf: Float64Array, st: Float64Array, o: number, x: number): number {
		var y = cf[0] * x + st[o];
		st[o] = cf[1] * x - cf[3] * y + st[o + 1] + DN - DN;
		st[o + 1] = cf[2] * x - cf[4] * y;
		return y;
	}

	// ── the equalizer ──

	/** Butterworth Q of the two sections of a 4th-order cut, for a bend of 0.7071 (`q` scales the second). */
	var Q4A = 0.541196100146197;
	var Q4B = 1.3065629648763766;

	/** The sections of band `b` (1-based) for these settings: kind, freq, gain, q of section 1 and 2 (kind −1 = none). */
	function eqBand(params: Record<string, number>, b: number, out: Float64Array): void {
		var on = num(params, "b" + b + ".on", 0) > 0.5;
		var type = Math.round(num(params, "b" + b + ".type", 0));
		var freq = num(params, "b" + b + ".freq", 1000);
		var gain = num(params, "b" + b + ".gain", 0);
		var q = num(params, "b" + b + ".q", 0.71);
		var slope = num(params, "b" + b + ".slope", 12) >= 18 ? 24 : 12;
		out[0] = -1;
		out[4] = -1;
		if (!on) return;
		if (type === 0 || type === 1 || type === 2) {
			// a bell or a shelf at 0 dB is a straight wire
			if (gain === 0) return;
			out[0] = type;
			out[1] = freq;
			out[2] = gain;
			out[3] = q;
			return;
		}
		if (type === 5) {
			out[0] = 5;
			out[1] = freq;
			out[2] = 0;
			out[3] = q;
			return;
		}
		if (type === 3 || type === 4) {
			out[0] = type;
			out[1] = freq;
			out[2] = 0;
			if (slope === 24) {
				out[3] = Q4A;
				out[4] = type;
				out[5] = freq;
				out[6] = 0;
				out[7] = Q4B * (q / 0.7071067811865476);
			} else out[3] = q;
		}
	}

	function makeEq(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var sections: Array<{ c: Float64Array; s: Float64Array }> = [];
		for (var i = 0; i < EQ_BANDS * 2; i++) sections.push(glidedBiquad());
		var output = ramp(fromDb(num(params, "output", 0)));
		var bandSpec = new Float64Array(8);
		var now: Record<string, number> = {};

		function apply(first: boolean): void {
			for (var b = 1; b <= EQ_BANDS; b++) {
				eqBand(now, b, bandSpec);
				for (var k = 0; k < 2; k++) {
					var o = k * 4;
					aimBiquad(sections[(b - 1) * 2 + k], bandSpec[o], bandSpec[o + 1], bandSpec[o + 2], bandSpec[o + 3], rate, n, first);
				}
			}
			var g = fromDb(num(now, "output", 0));
			if (first) jump(output, g);
			else aim(output, g, n);
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}
		for (var key in params) now[key] = params[key];
		apply(true);

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			for (var i = 0; i < sections.length; i++) if (!biquadIdle(sections[i])) runBiquad(sections[i], left, right, from, to);
			var r = output;
			if (r[3] === 0 && r[0] === 1) return;
			var v = r[0];
			var left0 = r[3];
			for (var j = from; j < to; j++) {
				if (left0 > 0) {
					left0--;
					v = left0 === 0 ? r[1] : v + r[2];
				}
				left[j] *= v;
				right[j] *= v;
			}
			r[0] = v;
			r[3] = left0;
		}

		function reset(): void {
			for (var i = 0; i < sections.length; i++) {
				var s = sections[i].s;
				s[0] = s[1] = s[2] = s[3] = 0;
			}
		}

		return {
			type: "eq",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				return 0;
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: reset,
		};
	}

	function eqResponse(params: Record<string, number>, rate: number, freqs: ArrayLike<number>, out: Float32Array, band?: number): Float32Array {
		var spec = new Float64Array(8);
		var cf = new Float64Array(5);
		var count = freqs.length < out.length ? freqs.length : out.length;
		var base = band ? 0 : num(params, "output", 0);
		for (var i = 0; i < count; i++) out[i] = base;
		for (var b = 1; b <= EQ_BANDS; b++) {
			if (band && b !== band) continue;
			eqBand(params, b, spec);
			for (var k = 0; k < 2; k++) {
				var o = k * 4;
				if (spec[o] < 0) continue;
				design(spec[o], spec[o + 1], spec[o + 2], spec[o + 3], rate, cf, 0);
				for (var j = 0; j < count; j++) out[j] += magnitudeDb(cf, 0, freqs[j], rate);
			}
		}
		return out;
	}

	// ── the compressor ──

	/** The gain computer: the gain (dB ≤ 0) a level `x` dB gets — threshold T, 1/ratio, knee width W (Giannoulis et al., eq. 4). */
	function compGain(x: number, T: number, invR: number, W: number): number {
		var over = x - T;
		if (W > 0 && 2 * over > -W && 2 * over < W) {
			var k = over + W / 2;
			return ((invR - 1) * k * k) / (2 * W);
		}
		return over > 0 ? (invR - 1) * over : 0;
	}

	function invRatio(ratio: number): number {
		return ratio >= RATIO_INF ? 0 : 1 / (ratio > 1 ? ratio : 1);
	}

	/** Auto makeup: half of what the curve takes from a full-scale sound (0 dBFS), given back. */
	function compMakeup(params: Record<string, number>): number {
		var manual = num(params, "makeup", 0);
		if (num(params, "autoMakeup", 0) < 0.5) return manual;
		return manual - 0.5 * compGain(0, num(params, "threshold", -18), invRatio(num(params, "ratio", 3)), num(params, "knee", 6));
	}

	function lookaheadOf(params: Record<string, number>, rate: number): number {
		return Math.round((clamp(num(params, "lookahead", 0), 0, MAX_LOOKAHEAD_MS) * rate) / 1000);
	}

	function makeCompressor(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var size = Math.round((MAX_LOOKAHEAD_MS * rate) / 1000) + 1;
		var lineL = new Float32Array(size);
		var lineR = new Float32Array(size);
		var at = 0;
		var now: Record<string, number> = {};
		var T = -18;
		var invR = 1;
		var W = 6;
		var aA = 0;
		var aR = 0;
		var rmsMode = false;
		// the detector's mean square: 25 ms
		var kRms = 1 - Math.exp(-1 / (0.025 * rate));
		var link = 1;
		var scOn = false;
		var sc = new Float64Array(5);
		var scState = new Float64Array(4);
		var msL = 0;
		var msR = 0;
		var gsL = 0;
		var gsR = 0;
		var makeup = ramp(0);
		var mix = ramp(1);
		var deepest = 0;
		var loudest = Number.NEGATIVE_INFINITY;
		var self: ChainProcessor;

		function apply(first: boolean): void {
			T = num(now, "threshold", -18);
			invR = invRatio(num(now, "ratio", 3));
			W = Math.max(0, num(now, "knee", 6));
			aA = poleOf(Math.max(0.01, num(now, "attack", 10)), rate);
			aR = poleOf(Math.max(1, num(now, "release", 120)), rate);
			rmsMode = Math.round(num(now, "detector", 0)) === 1;
			link = clamp(num(now, "link", 100), 0, 100) / 100;
			var cut = num(now, "scLowCut", 20);
			scOn = cut > 20.5;
			if (scOn) design(3, cut, 0, 0.7071067811865476, rate, sc, 0);
			var mk = fromDb(compMakeup(now));
			var m = clamp(num(now, "mix", 100), 0, 100) / 100;
			if (first) {
				jump(makeup, mk);
				jump(mix, m);
			} else {
				aim(makeup, mk, n);
				aim(mix, m, n);
			}
			if (self) self.latency = lookaheadOf(now, rate);
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var la = self.latency;
			var mkV = makeup[0], mkLeft = makeup[3];
			var mxV = mix[0], mxLeft = mix[3];
			var linked = link >= 0.999;
			for (var i = from; i < to; i++) {
				var xl = left[i];
				var xr = right[i];
				var dl = xl;
				var dr = xr;
				if (scOn) {
					dl = biquadStep(sc, scState, 0, dl);
					dr = biquadStep(sc, scState, 2, dr);
				}
				var vl: number;
				var vr: number;
				if (rmsMode) {
					msL += (dl * dl - msL) * kRms + DN - DN;
					msR += (dr * dr - msR) * kRms + DN - DN;
					vl = Math.sqrt(msL);
					vr = Math.sqrt(msR);
				} else {
					vl = dl < 0 ? -dl : dl;
					vr = dr < 0 ? -dr : dr;
				}
				var gl: number;
				var gr: number;
				if (linked) {
					var m = vl > vr ? vl : vr;
					var db = toDb(m);
					if (db > loudest) loudest = db;
					var gc = compGain(db, T, invR, W);
					gsL = gc < gsL ? aA * gsL + (1 - aA) * gc : aR * gsL + (1 - aR) * gc;
					if (gsL > -1e-9) gsL = 0;
					gsR = gsL;
					gl = gsL === 0 ? 1 : fromDb(gsL);
					gr = gl;
				} else {
					var mm = vl > vr ? vl : vr;
					var el = vl + (mm - vl) * link;
					var er = vr + (mm - vr) * link;
					var dbl = toDb(el);
					var dbr = toDb(er);
					if (dbl > loudest) loudest = dbl;
					if (dbr > loudest) loudest = dbr;
					var gcl = compGain(dbl, T, invR, W);
					var gcr = compGain(dbr, T, invR, W);
					gsL = gcl < gsL ? aA * gsL + (1 - aA) * gcl : aR * gsL + (1 - aR) * gcl;
					gsR = gcr < gsR ? aA * gsR + (1 - aA) * gcr : aR * gsR + (1 - aR) * gcr;
					if (gsL > -1e-9) gsL = 0;
					if (gsR > -1e-9) gsR = 0;
					gl = gsL === 0 ? 1 : fromDb(gsL);
					gr = gsR === 0 ? 1 : fromDb(gsR);
				}
				if (gsL < deepest) deepest = gsL;
				if (gsR < deepest) deepest = gsR;
				if (mkLeft > 0) {
					mkLeft--;
					mkV = mkLeft === 0 ? makeup[1] : mkV + makeup[2];
				}
				if (mxLeft > 0) {
					mxLeft--;
					mxV = mxLeft === 0 ? mix[1] : mxV + mix[2];
				}
				// the sound the gain lands on: `la` samples behind the detector
				var ol = xl;
				var or = xr;
				if (la > 0) {
					var back = at - la;
					if (back < 0) back += size;
					lineL[at] = xl;
					lineR[at] = xr;
					ol = lineL[back];
					or = lineR[back];
					at++;
					if (at === size) at = 0;
				}
				// dry · (1 − mix) + compressed · mix; at rest (gain 1, mix 1, makeup 1) the sample itself
				var wl = mxV === 1 ? gl * mkV : 1 - mxV + mxV * gl * mkV;
				var wr = mxV === 1 ? gr * mkV : 1 - mxV + mxV * gr * mkV;
				left[i] = wl === 1 ? ol : ol * wl;
				right[i] = wr === 1 ? or : or * wr;
			}
			makeup[0] = mkV;
			makeup[3] = mkLeft;
			mix[0] = mxV;
			mix[3] = mxLeft;
		}

		function reset(): void {
			lineL.fill(0);
			lineR.fill(0);
			at = 0;
			scState.fill(0);
			msL = msR = 0;
			gsL = gsR = 0;
			deepest = 0;
			loudest = Number.NEGATIVE_INFINITY;
		}

		self = {
			type: "compressor",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				var d = deepest;
				deepest = 0;
				return d;
			},
			level: function (): number {
				var l = loudest;
				loudest = Number.NEGATIVE_INFINITY;
				return l <= -200 ? Number.NEGATIVE_INFINITY : l;
			},
			reset: reset,
		};
		for (var key in params) now[key] = params[key];
		apply(true);
		return self;
	}

	// ── the gate / expander ──

	/** The gate's static gain (dB ≤ 0) for a level: open above the threshold; under it the range (∞:1) or a ratio's downward slope. */
	function gateGain(x: number, T: number, range: number, ratio: number): number {
		if (x >= T) return 0;
		if (ratio >= RATIO_INF) return range;
		var g = (x - T) * (ratio - 1);
		return g > range ? g : range;
	}

	function makeGate(rate: number, params: Record<string, number>): ChainProcessor {
		var size = Math.round((MAX_LOOKAHEAD_MS * rate) / 1000) + 1;
		var lineL = new Float32Array(size);
		var lineR = new Float32Array(size);
		var at = 0;
		var now: Record<string, number> = {};
		var T = -45;
		var range = -40;
		var ratio = RATIO_INF;
		var hyst = 3;
		var aA = 0;
		var aR = 0;
		var holdN = 0;
		var hpOn = false;
		var lpOn = false;
		var hp = new Float64Array(5);
		var lp = new Float64Array(5);
		var st = new Float64Array(8);
		// the detector's envelope: instant rise, 5 ms fall
		var kFall = Math.exp(-1 / (0.005 * rate));
		var env = 0;
		var open = false;
		var holding = 0;
		var g = 0;
		var deepest = 0;
		var loudest = Number.NEGATIVE_INFINITY;
		var self: ChainProcessor;

		function apply(): void {
			T = num(now, "threshold", -45);
			range = Math.min(0, num(now, "range", -40));
			ratio = Math.max(1, num(now, "ratio", RATIO_INF));
			hyst = Math.max(0, num(now, "hysteresis", 3));
			aA = poleOf(Math.max(0.01, num(now, "attack", 1)), rate);
			aR = poleOf(Math.max(1, num(now, "release", 150)), rate);
			holdN = Math.round((Math.max(0, num(now, "hold", 50)) * rate) / 1000);
			var low = num(now, "scLowCut", 20);
			var high = num(now, "scHighCut", 20000);
			hpOn = low > 20.5;
			lpOn = high < 19999.5 && high < rate * 0.49;
			if (hpOn) design(3, low, 0, 0.7071067811865476, rate, hp, 0);
			if (lpOn) design(4, high, 0, 0.7071067811865476, rate, lp, 0);
			if (self) self.latency = lookaheadOf(now, rate);
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply();
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var la = self.latency;
			for (var i = from; i < to; i++) {
				var xl = left[i];
				var xr = right[i];
				var dl = xl;
				var dr = xr;
				if (hpOn) {
					dl = biquadStep(hp, st, 0, dl);
					dr = biquadStep(hp, st, 2, dr);
				}
				if (lpOn) {
					dl = biquadStep(lp, st, 4, dl);
					dr = biquadStep(lp, st, 6, dr);
				}
				var a = dl < 0 ? -dl : dl;
				var b = dr < 0 ? -dr : dr;
				if (b > a) a = b;
				env = a > env ? a : env * kFall + DN - DN;
				var db = toDb(env);
				if (db > loudest) loudest = db;
				if (db >= T) {
					open = true;
					holding = holdN;
				} else if (open && db < T - hyst) {
					if (holding > 0) holding--;
					else open = false;
				}
				var target = open ? 0 : ratio >= RATIO_INF ? range : gateGain(db, T, range, ratio);
				g = target > g ? aA * g + (1 - aA) * target : aR * g + (1 - aR) * target;
				if (g > -1e-9) g = 0;
				if (g < deepest) deepest = g;
				var ol = xl;
				var or = xr;
				if (la > 0) {
					var back = at - la;
					if (back < 0) back += size;
					lineL[at] = xl;
					lineR[at] = xr;
					ol = lineL[back];
					or = lineR[back];
					at++;
					if (at === size) at = 0;
				}
				if (g === 0) {
					left[i] = ol;
					right[i] = or;
				} else {
					var lin = fromDb(g);
					left[i] = ol * lin;
					right[i] = or * lin;
				}
			}
		}

		function reset(): void {
			lineL.fill(0);
			lineR.fill(0);
			at = 0;
			st.fill(0);
			env = 0;
			open = false;
			holding = 0;
			g = 0;
			deepest = 0;
			loudest = Number.NEGATIVE_INFINITY;
		}

		self = {
			type: "gate",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				var d = deepest;
				deepest = g;
				return d;
			},
			level: function (): number {
				var l = loudest;
				loudest = Number.NEGATIVE_INFINITY;
				return l <= -200 ? Number.NEGATIVE_INFINITY : l;
			},
			reset: reset,
		};
		for (var key in params) now[key] = params[key];
		apply();
		return self;
	}

	// ── the de-esser ──
	// The detector hears the sound above `freq` (a 12 dB/oct high-pass). Split band: only the sound above `freq` is
	// turned down — the band is the sound minus its 12 dB/oct low-pass, so the two add up to the sound itself at rest
	// and well above `freq` the band is the sound, in phase; wide band: the whole sound.

	function makeDeesser(rate: number, params: Record<string, number>): ChainProcessor {
		var now: Record<string, number> = {};
		var hp = new Float64Array(5);
		var lp = new Float64Array(5);
		var st = new Float64Array(8);
		var T = -30;
		var range = 8;
		var wide = false;
		var listen = false;
		var kUp = Math.exp(-1 / (0.0005 * rate));
		var kDown = Math.exp(-1 / (0.04 * rate));
		var env = 0;
		var deepest = 0;
		var loudest = Number.NEGATIVE_INFINITY;

		function apply(): void {
			var f = clamp(num(now, "freq", 6500), 1000, rate * 0.45);
			design(3, f, 0, 0.7071067811865476, rate, hp, 0);
			design(4, f, 0, 0.7071067811865476, rate, lp, 0);
			T = num(now, "threshold", -30);
			range = Math.max(0, num(now, "range", 8));
			wide = Math.round(num(now, "mode", 0)) === 1;
			listen = num(now, "listen", 0) > 0.5;
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply();
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			for (var i = from; i < to; i++) {
				var xl = left[i];
				var xr = right[i];
				var hl = biquadStep(hp, st, 0, xl);
				var hr = biquadStep(hp, st, 2, xr);
				var a = hl < 0 ? -hl : hl;
				var b = hr < 0 ? -hr : hr;
				if (b > a) a = b;
				env = a > env ? kUp * env + (1 - kUp) * a : kDown * env + (1 - kDown) * a + DN - DN;
				var db = toDb(env);
				if (db > loudest) loudest = db;
				var gr = T - db;
				if (gr > 0) gr = 0;
				if (gr < -range) gr = -range;
				if (gr < deepest) deepest = gr;
				if (listen) {
					left[i] = hl;
					right[i] = hr;
					continue;
				}
				var ll = biquadStep(lp, st, 4, xl);
				var lr = biquadStep(lp, st, 6, xr);
				if (gr === 0) continue;
				var g = fromDb(gr);
				if (wide) {
					left[i] = xl * g;
					right[i] = xr * g;
				} else {
					left[i] = ll + (xl - ll) * g;
					right[i] = lr + (xr - lr) * g;
				}
			}
		}

		for (var key in params) now[key] = params[key];
		apply();
		return {
			type: "deesser",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				var d = deepest;
				deepest = 0;
				return d;
			},
			level: function (): number {
				var l = loudest;
				loudest = Number.NEGATIVE_INFINITY;
				return l <= -200 ? Number.NEGATIVE_INFINITY : l;
			},
			reset: function (): void {
				st.fill(0);
				env = 0;
				deepest = 0;
				loudest = Number.NEGATIVE_INFINITY;
			},
		};
	}

	// ── the limiter ──
	// The core's limiter (the master's own) on the strip, after a gain. A new ceiling or release builds a new limiter
	// that is first fed the last `latency` samples the old one had, so it carries on from where the old one was.

	function limiterLatency(rate: number): number {
		return Math.max(1, Math.round((rate * LIMITER_LOOKAHEAD_MS) / 1000)) + HALF;
	}

	function makeLimiterInsert(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var lat = limiterLatency(rate);
		var now: Record<string, number> = {};
		var ceiling = -1;
		var release = 60;
		var limiter = core.makeLimiter(rate, 2, ceiling, LIMITER_LOOKAHEAD_MS, release);
		var gain = ramp(1);
		// the last `lat` samples that went in (oldest at `at`), and what came out of them when primed
		var ringL = new Float32Array(lat);
		var ringR = new Float32Array(lat);
		var at = 0;
		var backL = new Float32Array(lat);
		var backR = new Float32Array(lat);
		var io: Float32Array[] = [new Float32Array(0), new Float32Array(0)];
		var deepest = 1;

		function rebuild(): void {
			limiter = core.makeLimiter(rate, 2, ceiling, LIMITER_LOOKAHEAD_MS, release);
			for (var k = 0; k < lat; k++) {
				var j = at + k;
				if (j >= lat) j -= lat;
				backL[k] = ringL[j];
				backR[k] = ringR[j];
			}
			var prime = [backL, backR];
			limiter.process(prime, prime, 0, lat, 0);
		}

		function apply(first: boolean): void {
			var c = clamp(num(now, "ceiling", -1), -24, 0);
			var r = clamp(num(now, "release", 60), 1, 5000);
			var g = fromDb(num(now, "gain", 0));
			if (first) jump(gain, g);
			else aim(gain, g, n);
			if (c !== ceiling || r !== release) {
				ceiling = c;
				release = r;
				rebuild();
			}
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			io[0] = left;
			io[1] = right;
			var start = from;
			while (start < to) {
				var end = to - start < lat ? to : start + lat;
				var v = gain[0];
				var leftN = gain[3];
				var k = 0;
				for (var i = start; i < end; i++) {
					if (leftN > 0) {
						leftN--;
						v = leftN === 0 ? gain[1] : v + gain[2];
					}
					var xl = v === 1 ? left[i] : left[i] * v;
					var xr = v === 1 ? right[i] : right[i] * v;
					left[i] = xl;
					right[i] = xr;
					// the sample that comes out now went in `lat` samples ago: kept to read the gain the limiter gave it
					backL[k] = ringL[at];
					backR[k] = ringR[at];
					ringL[at] = xl;
					ringR[at] = xr;
					at++;
					if (at === lat) at = 0;
					k++;
				}
				gain[0] = v;
				gain[3] = leftN;
				limiter.process(io, io, start, end, start);
				for (var m = 0; m < k; m++) {
					var a = backL[m] < 0 ? -backL[m] : backL[m];
					var b = backR[m] < 0 ? -backR[m] : backR[m];
					if (a > 1e-4 && a >= b) {
						var q = left[start + m] / backL[m];
						if (q < deepest) deepest = q;
					} else if (b > 1e-4) {
						var p = right[start + m] / backR[m];
						if (p < deepest) deepest = p;
					}
				}
				start = end;
			}
		}

		for (var key in params) now[key] = params[key];
		ceiling = Number.NaN;
		apply(true);
		return {
			type: "limiter",
			latency: lat,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				var d = deepest;
				deepest = 1;
				return d >= 1 ? 0 : toDb(d > 0 ? d : 1e-10);
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: function (): void {
				limiter.reset();
				ringL.fill(0);
				ringR.fill(0);
				at = 0;
				deepest = 1;
			},
		};
	}

	// ── saturation ──
	// drive → 4× up (the core's Kaiser sinc) → the curve → 4× down (the same filter as a decimator) → tone → mix, output.

	/** The full 4× low-pass of the interpolator, h[k] for k = 0 … 95 (phase 0 is a single 1 at k = 48). */
	function decimator(filters: Float64Array[]): Float64Array {
		var h = new Float64Array(PHASES * TAPS);
		h[PHASES * HALF] = 1;
		for (var p = 1; p < PHASES; p++) {
			var f = filters[p - 1];
			for (var i = 0; i < TAPS; i++) h[PHASES * i + p] = f[TAPS - 1 - i];
		}
		return h;
	}

	function makeSaturation(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var filters = core.interpolator(PHASES, TAPS);
		var down = decimator(filters);
		var f1 = filters[0];
		var f2 = filters[1];
		var f3 = filters[2];
		var now: Record<string, number> = {};
		var kind = 0;
		var drive = ramp(1);
		var comp = ramp(1);
		var tone = ramp(0);
		var mix = ramp(1);
		var out = ramp(1);
		// up-sampler rings (twice over, read straight), 4× rings, the dry delay, and the filters' states, per channel
		var upL = new Float64Array(TAPS * 2);
		var upR = new Float64Array(TAPS * 2);
		var up = 0;
		var R4 = 128;
		var vL = new Float64Array(R4 * 2);
		var vR = new Float64Array(R4 * 2);
		var v4 = 0;
		var dryL = new Float32Array(SAT_LATENCY);
		var dryR = new Float32Array(SAT_LATENCY);
		var dryAt = 0;
		// tone: a one-pole split at 1 kHz; tube: a 10 Hz DC blocker
		var kTone = Math.exp((-2 * Math.PI * 1000) / rate);
		var kDc = Math.exp((-2 * Math.PI * 10) / rate);
		var tlL = 0;
		var tlR = 0;
		var dcxL = 0;
		var dcyL = 0;
		var dcxR = 0;
		var dcyR = 0;

		function apply(first: boolean): void {
			kind = Math.round(num(now, "type", 0));
			var d = fromDb(clamp(num(now, "drive", 6), 0, 48));
			// half of the drive comes back: a harder push is louder, but not by all of it
			var c = 1 / Math.sqrt(d);
			var t = clamp(num(now, "tone", 0), -100, 100) / 100;
			var m = clamp(num(now, "mix", 100), 0, 100) / 100;
			var o = fromDb(num(now, "output", 0));
			if (first) {
				jump(drive, d);
				jump(comp, c);
				jump(tone, t);
				jump(mix, m);
				jump(out, o);
			} else {
				aim(drive, d, n);
				aim(comp, c, n);
				aim(tone, t, n);
				aim(mix, m, n);
				aim(out, o, n);
			}
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		function shape(u: number): number {
			if (kind === 1) {
				// tube: the positive side bends sooner than the negative (even harmonics)
				return u >= 0 ? Math.tanh(u * 1.25) / 1.25 : Math.tanh(u * 0.8) / 0.8;
			}
			if (kind === 2) return u / Math.sqrt(1 + u * u);
			return Math.tanh(u);
		}

		/** Up 4×, shape, down: one channel's sample (x already driven); returns the down-sampled shaped sample, SAT_LATENCY behind. */
		function oversample(ring: Float64Array, v: Float64Array, x: number): number {
			ring[up] = x;
			ring[up + TAPS] = x;
			// (`up` is advanced by the caller after both channels)
			var w = up + 1;
			if (w === TAPS) w = 0;
			var p1 = 0;
			var p2 = 0;
			var p3 = 0;
			for (var j = 0; j < TAPS; j++) {
				var s = ring[w + j];
				p1 += s * f1[j];
				p2 += s * f2[j];
				p3 += s * f3[j];
			}
			var a = v4;
			v[a] = shape(ring[w + HALF - 1]);
			v[a + R4] = v[a];
			v[a + 1] = shape(p1);
			v[a + 1 + R4] = v[a + 1];
			v[a + 2] = shape(p2);
			v[a + 2 + R4] = v[a + 2];
			v[a + 3] = shape(p3);
			v[a + 3 + R4] = v[a + 3];
			// the decimator, centred on the phase-0 sample just written: Σ h[k] · v[a − k] (index a + R4 − k)
			var base = a + R4;
			var y = v[base - PHASES * HALF];
			for (var i = 0; i < TAPS; i++) {
				var o = base - PHASES * i;
				y += down[PHASES * i + 1] * v[o - 1] + down[PHASES * i + 2] * v[o - 2] + down[PHASES * i + 3] * v[o - 3];
			}
			return y / PHASES;
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			for (var i = from; i < to; i++) {
				if (drive[3] > 0) {
					drive[3]--;
					drive[0] = drive[3] === 0 ? drive[1] : drive[0] + drive[2];
				}
				if (comp[3] > 0) {
					comp[3]--;
					comp[0] = comp[3] === 0 ? comp[1] : comp[0] + comp[2];
				}
				if (tone[3] > 0) {
					tone[3]--;
					tone[0] = tone[3] === 0 ? tone[1] : tone[0] + tone[2];
				}
				if (mix[3] > 0) {
					mix[3]--;
					mix[0] = mix[3] === 0 ? mix[1] : mix[0] + mix[2];
				}
				if (out[3] > 0) {
					out[3]--;
					out[0] = out[3] === 0 ? out[1] : out[0] + out[2];
				}
				var xl = left[i];
				var xr = right[i];
				var d = drive[0];
				var yl = oversample(upL, vL, xl * d);
				var yr = oversample(upR, vR, xr * d);
				up++;
				if (up === TAPS) up = 0;
				v4 += PHASES;
				if (v4 >= R4) v4 = 0;
				yl *= comp[0];
				yr *= comp[0];
				if (kind === 1) {
					var nl = yl - dcxL + kDc * dcyL;
					dcxL = yl;
					dcyL = nl + DN - DN;
					yl = nl;
					var nr = yr - dcxR + kDc * dcyR;
					dcxR = yr;
					dcyR = nr + DN - DN;
					yr = nr;
				}
				var t = tone[0];
				tlL = yl + kTone * (tlL - yl) + DN - DN;
				tlR = yr + kTone * (tlR - yr) + DN - DN;
				if (t !== 0) {
					// a tilt of ±6 dB about 1 kHz: lows down while highs go up
					var gh = Math.exp(t * 6 * DB_TO_LN);
					var gl = 1 / gh;
					yl = tlL * gl + (yl - tlL) * gh;
					yr = tlR * gl + (yr - tlR) * gh;
				}
				var dl = dryL[dryAt];
				var dr = dryR[dryAt];
				dryL[dryAt] = xl;
				dryR[dryAt] = xr;
				dryAt++;
				if (dryAt === SAT_LATENCY) dryAt = 0;
				var m = mix[0];
				var o = out[0];
				left[i] = m === 0 ? dl : (dl + (yl - dl) * m) * o;
				right[i] = m === 0 ? dr : (dr + (yr - dr) * m) * o;
			}
		}

		for (var key in params) now[key] = params[key];
		apply(true);
		return {
			type: "saturation",
			latency: SAT_LATENCY,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				return 0;
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: function (): void {
				upL.fill(0);
				upR.fill(0);
				vL.fill(0);
				vR.fill(0);
				dryL.fill(0);
				dryR.fill(0);
				up = 0;
				v4 = 0;
				dryAt = 0;
				tlL = tlR = dcxL = dcyL = dcxR = dcyR = 0;
			},
		};
	}

	// ── stereo width ──
	// mid = (L + R) / 2, side = (L − R) / 2; side × width, its lows taken away under `monoBelow`; then balance.

	function makeWidth(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var now: Record<string, number> = {};
		var width = ramp(1);
		var bal = ramp(0);
		var hp = glidedBiquad();

		function apply(first: boolean): void {
			var w = clamp(num(now, "width", 100), 0, 200) / 100;
			var b = clamp(num(now, "balance", 0), -100, 100) / 100;
			var f = num(now, "monoBelow", 0);
			aimBiquad(hp, f > 0 ? 3 : -1, f > 0 ? f : 100, 0, 0.7071067811865476, rate, n, first);
			if (first) {
				jump(width, w);
				jump(bal, b);
			} else {
				aim(width, w, n);
				aim(bal, b, n);
			}
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var hpBusy = !biquadIdle(hp);
			if (!hpBusy && width[3] === 0 && width[0] === 1 && bal[3] === 0 && bal[0] === 0) return;
			// the side's high-pass, inline (one channel; its glide advances per sample)
			var c = hp.c;
			var st = hp.s;
			var b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
			var glideLeft = c[15];
			var s1 = st[0], s2 = st[1];
			for (var i = from; i < to; i++) {
				if (width[3] > 0) {
					width[3]--;
					width[0] = width[3] === 0 ? width[1] : width[0] + width[2];
				}
				if (bal[3] > 0) {
					bal[3]--;
					bal[0] = bal[3] === 0 ? bal[1] : bal[0] + bal[2];
				}
				var l = left[i];
				var r = right[i];
				var mid = (l + r) * 0.5;
				var side = (l - r) * 0.5;
				if (hpBusy) {
					if (glideLeft > 0) {
						glideLeft--;
						if (glideLeft === 0) {
							b0 = c[5];
							b1 = c[6];
							b2 = c[7];
							a1 = c[8];
							a2 = c[9];
						} else {
							b0 += c[10];
							b1 += c[11];
							b2 += c[12];
							a1 += c[13];
							a2 += c[14];
						}
					}
					var y = b0 * side + s1;
					s1 = b1 * side - a1 * y + s2 + DN - DN;
					s2 = b2 * side - a2 * y;
					side = y;
				}
				side *= width[0];
				var b = bal[0];
				var gl = b > 0 ? 1 - b : 1;
				var gr = b < 0 ? 1 + b : 1;
				left[i] = (mid + side) * gl;
				right[i] = (mid - side) * gr;
			}
			if (hpBusy) {
				c[0] = b0;
				c[1] = b1;
				c[2] = b2;
				c[3] = a1;
				c[4] = a2;
				c[15] = glideLeft;
				st[0] = s1;
				st[1] = s2;
			}
		}

		for (var key in params) now[key] = params[key];
		apply(true);
		return {
			type: "width",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				return 0;
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: function (): void {
				hp.s.fill(0);
			},
		};
	}

	// ── delay ──
	// A tape-free digital delay: the time glides (50 ms) and is read between samples, low and high cut inside the
	// loop, ping-pong sends the sound left first and lets it cross over on every repeat.

	function delayTail(params: Record<string, number>, rate: number): number {
		var t = clamp(num(params, "time", 250), 1, 2000) / 1000;
		var fb = clamp(num(params, "feedback", 30), 0, 95) / 100;
		var repeats = fb > 0.001 ? Math.ceil(Math.log(0.001) / Math.log(fb)) : 1;
		var seconds = t * (repeats + 1);
		return Math.round(Math.min(seconds, 60) * rate);
	}

	function makeDelay(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var timeGlide = Math.max(1, Math.round(rate * 0.05));
		var size = Math.ceil(rate * 2.05) + 4;
		var bufL = new Float32Array(size);
		var bufR = new Float32Array(size);
		var at = 0;
		var now: Record<string, number> = {};
		var time = ramp(1);
		var feedback = ramp(0.3);
		var mix = ramp(0.25);
		var ping = false;
		var kLow = 0;
		var kHigh = 0;
		var hpxL = 0;
		var hpyL = 0;
		var hpxR = 0;
		var hpyR = 0;
		var lpL = 0;
		var lpR = 0;
		var self: ChainProcessor;

		function apply(first: boolean): void {
			var t = (clamp(num(now, "time", 250), 1, 2000) * rate) / 1000;
			var fb = clamp(num(now, "feedback", 30), 0, 95) / 100;
			var m = clamp(num(now, "mix", 25), 0, 100) / 100;
			ping = num(now, "pingPong", 0) > 0.5;
			kLow = Math.exp((-2 * Math.PI * clamp(num(now, "lowCut", 100), 1, rate * 0.45)) / rate);
			kHigh = Math.exp((-2 * Math.PI * clamp(num(now, "highCut", 6000), 20, rate * 0.45)) / rate);
			if (first) {
				jump(time, t);
				jump(feedback, fb);
				jump(mix, m);
			} else {
				aim(time, t, timeGlide);
				aim(feedback, fb, n);
				aim(mix, m, n);
			}
			if (self) self.tail = delayTail(now, rate);
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		function read(buf: Float32Array, d: number): number {
			var pos = at - d;
			while (pos < 0) pos += size;
			var i0 = Math.floor(pos);
			var frac = pos - i0;
			var i1 = i0 + 1;
			if (i1 === size) i1 = 0;
			// between i0 and the sample after it (newer): a straight line
			return buf[i0] + (buf[i1] - buf[i0]) * frac;
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			for (var i = from; i < to; i++) {
				if (time[3] > 0) {
					time[3]--;
					time[0] = time[3] === 0 ? time[1] : time[0] + time[2];
				}
				if (feedback[3] > 0) {
					feedback[3]--;
					feedback[0] = feedback[3] === 0 ? feedback[1] : feedback[0] + feedback[2];
				}
				if (mix[3] > 0) {
					mix[3]--;
					mix[0] = mix[3] === 0 ? mix[1] : mix[0] + mix[2];
				}
				var d = time[0];
				var rl = read(bufL, d);
				var rr = read(bufR, d);
				// low cut (one-pole high-pass), then high cut (one-pole low-pass), in the loop
				var hl = kLow * (hpyL + rl - hpxL);
				hpxL = rl;
				hpyL = hl + DN - DN;
				var hr = kLow * (hpyR + rr - hpxR);
				hpxR = rr;
				hpyR = hr + DN - DN;
				lpL = hl + kHigh * (lpL - hl) + DN - DN;
				lpR = hr + kHigh * (lpR - hr) + DN - DN;
				var wl = lpL;
				var wr = lpR;
				var fb = feedback[0];
				var xl = left[i];
				var xr = right[i];
				if (ping) {
					bufL[at] = (xl + xr) * 0.5 + fb * wr;
					bufR[at] = fb * wl;
				} else {
					bufL[at] = xl + fb * wl;
					bufR[at] = xr + fb * wr;
				}
				at++;
				if (at === size) at = 0;
				var m = mix[0];
				if (m !== 0) {
					left[i] = xl + (wl - xl) * m;
					right[i] = xr + (wr - xr) * m;
				}
			}
		}

		self = {
			type: "delay",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				return 0;
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: function (): void {
				bufL.fill(0);
				bufR.fill(0);
				at = 0;
				hpxL = hpyL = hpxR = hpyR = lpL = lpR = 0;
			},
		};
		for (var key in params) now[key] = params[key];
		apply(true);
		self.tail = delayTail(now, rate);
		return self;
	}

	// ── reverb: Dattorro's plate ──
	// The paper's lengths are at 29761 Hz; they are scaled by the rate and by `size` (0.5 … 1.5).

	var PLATE_RATE = 29761;
	var DIFFUSERS = [142, 107, 379, 277];
	var DIFFUSION = [0.75, 0.75, 0.625, 0.625];
	// the tank: left modulated allpass, delay, allpass, delay; then the right's
	var TANK = [672, 4453, 1800, 3720, 908, 4217, 2656, 3163];
	var TANK_SUM = 21589;
	var EXCURSION = 16;
	var DECAY_DIFFUSION_1 = 0.7;
	var DECAY_DIFFUSION_2 = 0.5;

	function plateScale(params: Record<string, number>): number {
		return 0.5 + clamp(num(params, "size", 60), 0, 100) / 100;
	}

	function reverbTail(params: Record<string, number>, rate: number): number {
		var decay = clamp(num(params, "decay", 1.8), 0.1, 30);
		var pre = clamp(num(params, "preDelay", 20), 0, 250) / 1000;
		return Math.round((decay + pre) * rate);
	}

	function makeReverb(rate: number, params: Record<string, number>): ChainProcessor {
		var n = glideLength(rate);
		var unit = rate / PLATE_RATE;
		var MAX_SCALE = 1.5;
		function line(len: number): Float32Array {
			return new Float32Array(Math.ceil(len * unit * MAX_SCALE) + Math.ceil(EXCURSION * unit) * 2 + 4);
		}
		var pre = new Float32Array(Math.ceil(rate * 0.25) + 2);
		var preAt = 0;
		var preN = 0;
		var diff: Float32Array[] = [];
		var diffN = new Int32Array(4);
		var diffAt = new Int32Array(4);
		for (var d = 0; d < 4; d++) diff.push(line(DIFFUSERS[d]));
		var tank: Float32Array[] = [];
		var tankN = new Int32Array(8);
		var tankAt = new Int32Array(8);
		for (var t = 0; t < 8; t++) tank.push(line(TANK[t]));
		// output taps (Dattorro, table 2), scaled like the lines they read
		var TAPS_L = [266, 2974, 1913, 1996, 1990, 187, 1066];
		var TAPS_R = [353, 3627, 1228, 2673, 2111, 335, 121];
		var tapL = new Int32Array(7);
		var tapR = new Int32Array(7);
		var now: Record<string, number> = {};
		var decay = 0.5;
		var damp = 0.3;
		var exc = EXCURSION * unit;
		var phase = 0;
		var dPhase = (2 * Math.PI * 0.9) / rate;
		// the modulation's clock, samples: 0.9 Hz is whole cycles every 10 s, so the clock wraps there (exact, no drift)
		var wrap = Math.max(1, Math.round(rate * 10));
		var clk = 0;
		var kLow = 0;
		var kHigh = 0;
		var hpx = 0;
		var hpy = 0;
		var lp = 0;
		var dampL = 0;
		var dampR = 0;
		var mix = ramp(0.2);
		var self: ChainProcessor;

		function apply(first: boolean): void {
			var scale = plateScale(now);
			for (var i = 0; i < 4; i++) diffN[i] = Math.max(1, Math.round(DIFFUSERS[i] * unit * scale));
			for (var j = 0; j < 8; j++) tankN[j] = Math.max(1, Math.round(TANK[j] * unit * scale));
			for (var k = 0; k < 7; k++) {
				tapL[k] = Math.max(0, Math.round(TAPS_L[k] * unit * scale));
				tapR[k] = Math.max(0, Math.round(TAPS_R[k] * unit * scale));
			}
			preN = Math.round((clamp(num(now, "preDelay", 20), 0, 250) * rate) / 1000);
			// RT60: the loop is all eight lines long and takes four × decay on the way round
			var seconds = clamp(num(now, "decay", 1.8), 0.1, 30);
			var loop = (TANK_SUM * scale) / PLATE_RATE;
			decay = Math.min(0.9995, Math.pow(10, (-3 * loop) / (4 * seconds)));
			damp = (clamp(num(now, "damping", 40), 0, 100) / 100) * 0.9;
			kLow = Math.exp((-2 * Math.PI * clamp(num(now, "lowCut", 120), 1, rate * 0.45)) / rate);
			kHigh = Math.exp((-2 * Math.PI * clamp(num(now, "highCut", 9000), 20, rate * 0.45)) / rate);
			var m = clamp(num(now, "mix", 20), 0, 100) / 100;
			if (first) jump(mix, m);
			else aim(mix, m, n);
			if (self) self.tail = reverbTail(now, rate);
		}

		function set(next: Record<string, number>): void {
			for (var key in next) if (typeof next[key] === "number") now[key] = next[key];
			apply(false);
		}

		/** A sample `back` samples before the newest of tank line `j` (0 = the newest). */
		function tap(j: number, back: number): number {
			var buf = tank[j];
			var pos = tankAt[j] - 1 - back;
			while (pos < 0) pos += buf.length;
			return buf[pos];
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			for (var i = from; i < to; i++) {
				if (mix[3] > 0) {
					mix[3]--;
					mix[0] = mix[3] === 0 ? mix[1] : mix[0] + mix[2];
				}
				var xl = left[i];
				var xr = right[i];
				// input: mono, pre-delay, low cut, high cut
				var x = (xl + xr) * 0.5;
				pre[preAt] = x;
				var pr = preAt - preN;
				if (pr < 0) pr += pre.length;
				var p = pre[pr];
				preAt++;
				if (preAt === pre.length) preAt = 0;
				var h = kLow * (hpy + p - hpx);
				hpx = p;
				hpy = h + DN - DN;
				lp = h + kHigh * (lp - h) + DN - DN;
				var s = lp;
				// four input diffusers (allpasses)
				for (var a = 0; a < 4; a++) {
					var buf = diff[a];
					var len = buf.length;
					var rd = diffAt[a] - diffN[a];
					if (rd < 0) rd += len;
					var dl = buf[rd];
					var g = DIFFUSION[a];
					var w = s + g * dl;
					buf[diffAt[a]] = w;
					s = dl - g * w;
					diffAt[a]++;
					if (diffAt[a] === len) diffAt[a] = 0;
				}
				// the two tails of the tank, from the last sample
				var tailL = tap(3, tankN[3] - 1);
				var tailR = tap(7, tankN[7] - 1);
				clk++;
				if (clk >= wrap) clk -= wrap;
				phase = dPhase * clk;
				var modL = exc * Math.sin(phase);
				var modR = exc * Math.cos(phase);
				// each half: modulated allpass → delay → damping → × decay → allpass → delay
				for (var half = 0; half < 2; half++) {
					var o = half * 4;
					var input = s + decay * (half === 0 ? tailR : tailL);
					// modulated allpass (decay diffusion 1, read between samples)
					var mb = tank[o];
					var mlen = mb.length;
					var md = tankN[o] + (half === 0 ? modL : modR);
					var pos = tankAt[o] - md;
					while (pos < 0) pos += mlen;
					var i0 = Math.floor(pos);
					var fr = pos - i0;
					var i1 = i0 + 1;
					if (i1 === mlen) i1 = 0;
					var dv = mb[i0] + (mb[i1] - mb[i0]) * fr;
					var w1 = input - DECAY_DIFFUSION_1 * dv;
					mb[tankAt[o]] = w1 + DN - DN;
					var y1 = dv + DECAY_DIFFUSION_1 * w1;
					tankAt[o]++;
					if (tankAt[o] === mlen) tankAt[o] = 0;
					// delay
					var db = tank[o + 1];
					var dlen = db.length;
					var dr = tankAt[o + 1] - tankN[o + 1];
					if (dr < 0) dr += dlen;
					var y2 = db[dr];
					db[tankAt[o + 1]] = y1;
					tankAt[o + 1]++;
					if (tankAt[o + 1] === dlen) tankAt[o + 1] = 0;
					// damping
					var dm: number;
					if (half === 0) {
						dampL = y2 + damp * (dampL - y2) + DN - DN;
						dm = dampL;
					} else {
						dampR = y2 + damp * (dampR - y2) + DN - DN;
						dm = dampR;
					}
					var y3 = dm * decay;
					// allpass (decay diffusion 2)
					var ab = tank[o + 2];
					var alen = ab.length;
					var ar = tankAt[o + 2] - tankN[o + 2];
					if (ar < 0) ar += alen;
					var av = ab[ar];
					var w2 = y3 + DECAY_DIFFUSION_2 * av;
					ab[tankAt[o + 2]] = w2 + DN - DN;
					var y4 = av - DECAY_DIFFUSION_2 * w2;
					tankAt[o + 2]++;
					if (tankAt[o + 2] === alen) tankAt[o + 2] = 0;
					// the last delay (read as the tail next sample)
					var eb = tank[o + 3];
					eb[tankAt[o + 3]] = y4;
					tankAt[o + 3]++;
					if (tankAt[o + 3] === eb.length) tankAt[o + 3] = 0;
				}
				// the outputs: Dattorro's seven taps a side
				var wetL = 0.6 * (tap(5, tapL[0]) + tap(5, tapL[1]) - tap(6, tapL[2]) + tap(7, tapL[3]) - tap(1, tapL[4]) - tap(2, tapL[5]) - tap(3, tapL[6]));
				var wetR = 0.6 * (tap(1, tapR[0]) + tap(1, tapR[1]) - tap(2, tapR[2]) + tap(3, tapR[3]) - tap(5, tapR[4]) - tap(6, tapR[5]) - tap(7, tapR[6]));
				var m = mix[0];
				if (m !== 0) {
					left[i] = xl + (wetL - xl) * m;
					right[i] = xr + (wetR - xr) * m;
				}
			}
		}

		self = {
			type: "reverb",
			latency: 0,
			tail: 0,
			set: set,
			process: process,
			reduction: function (): number {
				return 0;
			},
			level: function (): number {
				return Number.NEGATIVE_INFINITY;
			},
			reset: function (): void {
				pre.fill(0);
				for (var i = 0; i < 4; i++) diff[i].fill(0);
				for (var j = 0; j < 8; j++) tank[j].fill(0);
				preAt = 0;
				diffAt.fill(0);
				tankAt.fill(0);
				hpx = hpy = lp = dampL = dampR = 0;
				phase = 0;
				clk = 0;
			},
			clock: function (index: number): void {
				var at = Math.round(index) % wrap;
				clk = at < 0 ? at + wrap : at;
			},
		};
		for (var key in params) now[key] = params[key];
		apply(true);
		self.tail = reverbTail(now, rate);
		return self;
	}

	// ── the processors by type ──

	function makeProcessor(type: string, rate: number, params: Record<string, number>): ChainProcessor | null {
		if (!known(type) || !(rate > 0)) return null;
		var p = params || {};
		if (type === "eq") return makeEq(rate, p);
		if (type === "compressor") return makeCompressor(rate, p);
		if (type === "gate") return makeGate(rate, p);
		if (type === "deesser") return makeDeesser(rate, p);
		if (type === "limiter") return makeLimiterInsert(rate, p);
		if (type === "saturation") return makeSaturation(rate, p);
		if (type === "width") return makeWidth(rate, p);
		if (type === "delay") return makeDelay(rate, p);
		return makeReverb(rate, p);
	}

	/** A processor's latency at a rate, without building it. */
	function latencyFor(type: string, params: Record<string, number>, rate: number): number {
		if (type === "compressor" || type === "gate") return lookaheadOf(params || {}, rate);
		if (type === "limiter") return limiterLatency(rate);
		if (type === "saturation") return SAT_LATENCY;
		return 0;
	}

	/** The most latency a type can ever have at a rate (an insert that is off keeps this much of its input). */
	function maxLatencyFor(type: string, rate: number): number {
		if (type === "compressor" || type === "gate") return Math.round((MAX_LOOKAHEAD_MS * rate) / 1000);
		if (type === "limiter") return limiterLatency(rate);
		if (type === "saturation") return SAT_LATENCY;
		return 0;
	}

	function tailFor(type: string, params: Record<string, number>, rate: number): number {
		if (type === "delay") return delayTail(params || {}, rate);
		if (type === "reverb") return reverbTail(params || {}, rate);
		return 0;
	}

	function response(type: string, params: Record<string, number>, rate: number, freqs: ArrayLike<number>, out: Float32Array, band?: number): Float32Array {
		var count = freqs.length < out.length ? freqs.length : out.length;
		if (type === "eq") return eqResponse(params || {}, rate, freqs, out, band);
		if (type === "deesser") {
			var cf = new Float64Array(5);
			design(3, clamp(num(params, "freq", 6500), 1000, rate * 0.45), 0, 0.7071067811865476, rate, cf, 0);
			for (var i = 0; i < count; i++) out[i] = magnitudeDb(cf, 0, freqs[i], rate);
			return out;
		}
		for (var j = 0; j < count; j++) out[j] = 0;
		return out;
	}

	function curve(type: string, params: Record<string, number>, inDb: number): number {
		if (type === "compressor") {
			var p = params || {};
			return inDb + compGain(inDb, num(p, "threshold", -18), invRatio(num(p, "ratio", 3)), Math.max(0, num(p, "knee", 6))) + compMakeup(p);
		}
		if (type === "gate") {
			var q = params || {};
			return inDb + gateGain(inDb, num(q, "threshold", -45), Math.min(0, num(q, "range", -40)), Math.max(1, num(q, "ratio", RATIO_INF)));
		}
		return inDb;
	}

	// ── the spectrum probe ──

	/** In-place radix-2 FFT of length re.length (a power of two). */
	function fft(re: Float64Array, im: Float64Array): void {
		var n = re.length;
		for (var i = 1, j = 0; i < n; i++) {
			var bit = n >> 1;
			for (; j & bit; bit >>= 1) j ^= bit;
			j ^= bit;
			if (i < j) {
				var tr = re[i];
				re[i] = re[j];
				re[j] = tr;
				var ti = im[i];
				im[i] = im[j];
				im[j] = ti;
			}
		}
		for (var len = 2; len <= n; len <<= 1) {
			var ang = (-2 * Math.PI) / len;
			var wr = Math.cos(ang);
			var wi = Math.sin(ang);
			for (var s = 0; s < n; s += len) {
				var cr = 1;
				var ci = 0;
				for (var k = 0; k < len / 2; k++) {
					var a = s + k;
					var b = a + len / 2;
					var xr = re[b] * cr - im[b] * ci;
					var xi = re[b] * ci + im[b] * cr;
					re[b] = re[a] - xr;
					im[b] = im[a] - xi;
					re[a] += xr;
					im[a] += xi;
					var nr = cr * wr - ci * wi;
					ci = cr * wi + ci * wr;
					cr = nr;
				}
			}
		}
	}

	// ── the chain ──
	// Each insert sits in a slot that keeps the last of its input (as much as its type can ever delay): an insert that
	// is off plays that input back delayed by its latency, and one that is switched on is first fed it, so it starts
	// where the sound is. Switching, adding and removing fade over 10 ms between the insert and its bypass; a new order,
	// or an insert with a latency that comes or goes (the strip moves in time), fades the strip out for 5 ms and in
	// again (an insert cannot run twice at once).

	type Slot = {
		id: string;
		type: string;
		/** What it is to be (the spec's switch). */
		on: boolean;
		/** Does its processor run (on, or fading)? */
		running: boolean;
		processor: ChainProcessor;
		ringL: Float32Array;
		ringR: Float32Array;
		ringAt: number;
		/** 1 = all insert, 0 = all bypass; moving by `dir` / fade length a sample. */
		amount: number;
		dir: number;
		/** Fading out to go. */
		leaving: boolean;
	};

	function makeChain(rate: number, spec: ChainSpec): Chain {
		var FADE = glideLength(rate);
		var DUCK = Math.max(1, Math.round(FADE / 2));
		var CHUNK = 256;
		// the timeline's sample index of the next input sample (clock())
		var clockAt = 0;
		var slots: Slot[] = [];
		// a new order waiting for the strip to fade out (the slots, already built)
		var pending: Slot[] | null = null;
		// the strip's own fade: [gain, direction (−1 out, +1 in, 0 none)]
		var duckGain = 1;
		var duckDir = 0;
		// after the swap: samples of silence while the new order's delays fill with the sound they now get
		var duckHold = 0;
		var bypassL = new Float32Array(CHUNK);
		var bypassR = new Float32Array(CHUNK);
		var peakL = 0;
		var peakR = 0;
		var sumL = 0;
		var sumR = 0;
		var sumLR = 0;
		var count = 0;
		// the point whose spectrum is watched (null = none)
		var probeId: string | null = null;
		var probePost = false;
		var PROBE_N = SPECTRUM_BINS * 2;
		var probeRing = new Float32Array(PROBE_N);
		var probeAt = 0;
		var probeFresh = 0;
		var fftRe = new Float64Array(PROBE_N);
		var fftIm = new Float64Array(PROBE_N);
		var hann = new Float64Array(PROBE_N);
		for (var h = 0; h < PROBE_N; h++) hann[h] = 0.5 - 0.5 * Math.cos((2 * Math.PI * h) / PROBE_N);

		function newSlot(insert: ChainInsertSpec, processor: ChainProcessor): Slot {
			var size = maxLatencyFor(insert.type, rate) + 1;
			var on = insert.on !== false;
			return { id: insert.id, type: insert.type, on: on, running: on, processor: processor, ringL: new Float32Array(size), ringR: new Float32Array(size), ringAt: 0, amount: on ? 1 : 0, dir: 0, leaving: false };
		}

		function find(list: Slot[], id: string, type: string): Slot | null {
			for (var i = 0; i < list.length; i++) if (list[i].id === id && list[i].type === type && !list[i].leaving) return list[i];
			return null;
		}

		/** The slots of a spec: kept ones (same id and type) with their state and new settings, new ones made. */
		function slotsOf(next: ChainSpec, from: Slot[]): Slot[] {
			var out: Slot[] = [];
			var inserts = next && next.inserts ? next.inserts : [];
			for (var i = 0; i < inserts.length; i++) {
				var insert = inserts[i];
				var kept = find(from, insert.id, insert.type);
				if (kept) {
					kept.processor.set(insert.params);
					out.push(kept);
					continue;
				}
				var processor = makeProcessor(insert.type, rate, insert.params);
				if (processor) out.push(newSlot(insert, processor));
			}
			return out;
		}

		/** Feeds a processor that is about to run again the input its slot kept (oldest first). */
		function prime(slot: Slot): void {
			slot.processor.reset();
			var n = slot.processor.latency;
			if (n <= 0) return;
			var size = slot.ringL.length;
			var bl = new Float32Array(n);
			var br = new Float32Array(n);
			for (var k = 0; k < n; k++) {
				var j = slot.ringAt - n + k;
				if (j < 0) j += size;
				bl[k] = slot.ringL[j];
				br[k] = slot.ringR[j];
			}
			slot.processor.process(bl, br, 0, n);
		}

		function switchTo(slot: Slot, on: boolean): void {
			if (slot.on === on && slot.dir === 0) return;
			slot.on = on;
			if (on) {
				if (!slot.running) {
					prime(slot);
					slot.running = true;
				}
				slot.dir = 1;
			} else slot.dir = -1;
		}

		function orderKept(a: Slot[], b: Slot[]): boolean {
			// do the inserts present in both keep their order?
			var j = 0;
			for (var i = 0; i < b.length; i++) {
				var at = -1;
				for (var k = 0; k < a.length; k++) if (a[k] === b[i]) at = k;
				if (at < 0) continue;
				if (at < j) return false;
				j = at;
			}
			return true;
		}

		function build(next: ChainSpec, initial: boolean): void {
			var inserts = next && next.inserts ? next.inserts : [];
			var made = slotsOf(next, slots.concat(pending || []));
			// the switches as asked
			for (var i = 0; i < made.length; i++) {
				var want = true;
				for (var k = 0; k < inserts.length; k++) if (inserts[k].id === made[i].id) want = inserts[k].on !== false;
				if (initial) {
					made[i].on = want;
					made[i].running = want;
					made[i].amount = want ? 1 : 0;
					made[i].dir = 0;
				} else switchTo(made[i], want);
			}
			if (initial) {
				slots = made;
				return;
			}
			var visible: Slot[] = [];
			for (var v = 0; v < slots.length; v++) if (!slots[v].leaving) visible.push(slots[v]);
			// an insert that comes or goes with a latency moves the whole strip in time: that is faded through silence too
			var moves = false;
			for (var a = 0; a < made.length; a++) if (!contains(visible, made[a]) && made[a].processor.latency > 0) moves = true;
			for (var b = 0; b < visible.length; b++) if (!contains(made, visible[b]) && visible[b].processor.latency > 0) moves = true;
			if (pending === null && !moves && orderKept(visible, made)) {
				// the same order: new ones fade in from their bypass, gone ones fade out to theirs, then go
				var out: Slot[] = [];
				var mi = 0;
				for (var s = 0; s < slots.length; s++) {
					var slot = slots[s];
					var stays = false;
					for (var m = 0; m < made.length; m++) if (made[m] === slot) stays = true;
					if (stays) {
						// the new ones that come before it
						while (mi < made.length && made[mi] !== slot) {
							if (!contains(slots, made[mi])) enter(made[mi], out);
							mi++;
						}
						out.push(slot);
						mi++;
					} else {
						if (!slot.leaving) {
							slot.leaving = true;
							if (slot.running) slot.dir = -1;
						}
						if (slot.running) out.push(slot);
					}
				}
				while (mi < made.length) {
					if (!contains(slots, made[mi])) enter(made[mi], out);
					mi++;
				}
				slots = out;
				return;
			}
			// a new order: fade the strip out, then take it
			pending = made;
			duckDir = -1;
		}

		function contains(list: Slot[], slot: Slot): boolean {
			for (var i = 0; i < list.length; i++) if (list[i] === slot) return true;
			return false;
		}

		function enter(slot: Slot, out: Slot[]): void {
			if (slot.on) {
				slot.amount = 0;
				slot.dir = 1;
				slot.running = true;
			}
			out.push(slot);
		}

		build(spec, true);

		function visibleSlots(): Slot[] {
			var list = pending || slots;
			var out: Slot[] = [];
			for (var i = 0; i < list.length; i++) if (!list[i].leaving) out.push(list[i]);
			return out;
		}

		function latency(): number {
			var list = visibleSlots();
			var n = 0;
			for (var i = 0; i < list.length; i++) n += list[i].processor.latency;
			return n;
		}

		function tail(): number {
			var list = visibleSlots();
			var n = 0;
			for (var i = 0; i < list.length; i++) if (list[i].on) n += list[i].processor.tail;
			return n;
		}

		/** The bypass of a slot over [from, to): its input delayed by the processor's latency, into `outL/outR` at `o` (null = in place). Keeps the input. */
		function bypass(slot: Slot, left: Float32Array, right: Float32Array, from: number, to: number, outL: Float32Array | null, outR: Float32Array | null, o: number): void {
			var lat = slot.processor.latency;
			var rl = slot.ringL;
			var rr = slot.ringR;
			var size = rl.length;
			var at = slot.ringAt;
			for (var i = from; i < to; i++) {
				rl[at] = left[i];
				rr[at] = right[i];
				var back = at - lat;
				if (back < 0) back += size;
				var dl = rl[back];
				var dr = rr[back];
				at++;
				if (at === size) at = 0;
				if (outL !== null && outR !== null) {
					outL[o + i - from] = dl;
					outR[o + i - from] = dr;
				} else {
					left[i] = dl;
					right[i] = dr;
				}
			}
			slot.ringAt = at;
		}

		function runSlot(slot: Slot, left: Float32Array, right: Float32Array, from: number, to: number): void {
			if (slot.dir === 0) {
				if (slot.running) {
					// keep its input (for a later switch), then let it work
					var rl = slot.ringL;
					var rr = slot.ringR;
					var size = rl.length;
					if (size > 1) {
						var at = slot.ringAt;
						for (var i = from; i < to; i++) {
							rl[at] = left[i];
							rr[at] = right[i];
							at++;
							if (at === size) at = 0;
						}
						slot.ringAt = at;
					}
					slot.processor.process(left, right, from, to);
				} else bypass(slot, left, right, from, to, null, null, 0);
				return;
			}
			// fading between the insert and its bypass, a chunk at a time
			var step = 1 / FADE;
			var start = from;
			while (start < to && slot.dir !== 0) {
				var end = to - start < CHUNK ? to : start + CHUNK;
				bypass(slot, left, right, start, end, bypassL, bypassR, 0);
				slot.processor.process(left, right, start, end);
				var a = slot.amount;
				var dir = slot.dir;
				for (var j = start; j < end; j++) {
					if (dir !== 0) {
						a += dir * step;
						if (a >= 1) {
							a = 1;
							dir = 0;
						} else if (a <= 0) {
							a = 0;
							dir = 0;
						}
					}
					var bl = bypassL[j - start];
					var br = bypassR[j - start];
					left[j] = bl + (left[j] - bl) * a;
					right[j] = br + (right[j] - br) * a;
				}
				slot.amount = a;
				slot.dir = dir;
				start = end;
				if (dir === 0 && a === 0) slot.running = false;
			}
			if (start < to) runSlot(slot, left, right, start, to);
		}

		function capture(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var at = probeAt;
			for (var i = from; i < to; i++) {
				probeRing[at] = (left[i] + right[i]) * 0.5;
				at++;
				if (at === PROBE_N) at = 0;
			}
			probeAt = at;
			probeFresh += to - from;
		}

		function runSlots(list: Slot[], left: Float32Array, right: Float32Array, from: number, to: number): void {
			var watching = probeId !== null;
			if (watching && probeId === "" && !probePost) capture(left, right, from, to);
			for (var i = 0; i < list.length; i++) {
				var slot = list[i];
				if (watching && !probePost && probeId === slot.id) capture(left, right, from, to);
				runSlot(slot, left, right, from, to);
				if (watching && probePost && probeId === slot.id) capture(left, right, from, to);
			}
			if (watching && probeId === "" && probePost) capture(left, right, from, to);
			// fully faded out and gone
			var gone = false;
			for (var k = 0; k < list.length; k++) if (list[k].leaving && !list[k].running) gone = true;
			if (gone && list === slots) {
				var keep: Slot[] = [];
				for (var m = 0; m < slots.length; m++) if (!(slots[m].leaving && !slots[m].running)) keep.push(slots[m]);
				slots = keep;
			}
		}

		/** The strip's own fade over [from, to), per sample (a gain held at 0 once it gets there). */
		function duck(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var step = 1 / DUCK;
			var g = duckGain;
			var dir = duckDir;
			for (var i = from; i < to; i++) {
				if (dir > 0 && duckHold > 0) {
					duckHold--;
					left[i] = 0;
					right[i] = 0;
					continue;
				}
				if (dir !== 0) {
					g += dir * step;
					if (g <= 1e-12) {
						g = 0;
						if (dir < 0 && pending === null) dir = 0;
					} else if (g >= 1) {
						g = 1;
						dir = 0;
					}
				}
				if (g !== 1) {
					left[i] *= g;
					right[i] *= g;
				}
			}
			duckGain = g;
			duckDir = dir;
		}

		/** The time-varying processors of `list` to the clock of frame `at` of this call. */
		function tick(list: Slot[], at: number): void {
			var index = clockAt + at;
			for (var i = 0; i < list.length; i++) {
				var p = list[i].processor;
				if (p.clock) p.clock(index);
			}
		}

		function process(left: Float32Array, right: Float32Array, from: number, to: number): void {
			var start = from;
			while (start < to) {
				if (pending !== null) {
					// out with the old order, as far as the fade reaches 0; then the new order fades in
					var steps = Math.ceil(duckGain * DUCK - 1e-9);
					var end = steps > 0 && to - start > steps ? start + steps : to;
					if (duckGain > 0) {
						if (duckDir === 0) duckDir = -1;
						tick(slots, start - from);
						runSlots(slots, left, right, start, end);
						duck(left, right, start, end);
					} else {
						for (var z = start; z < end; z++) {
							left[z] = 0;
							right[z] = 0;
						}
					}
					if (duckGain === 0) {
						for (var k = 0; k < slots.length; k++) if (!contains(pending, slots[k])) slots[k].running = false;
						slots = pending;
						pending = null;
						for (var j = 0; j < slots.length; j++) {
							slots[j].amount = slots[j].on ? 1 : 0;
							slots[j].dir = 0;
							slots[j].running = slots[j].on;
						}
						duckDir = 1;
						duckHold = latency();
					}
					start = end;
					continue;
				}
				tick(slots, start - from);
				runSlots(slots, left, right, start, to);
				if (duckDir !== 0 || duckGain !== 1) duck(left, right, start, to);
				start = to;
			}
			var pl = peakL;
			var pr = peakR;
			var sl = 0;
			var sr = 0;
			var slr = 0;
			for (var n = from; n < to; n++) {
				var l = left[n];
				var r = right[n];
				var al = l < 0 ? -l : l;
				var ar = r < 0 ? -r : r;
				if (al > pl) pl = al;
				if (ar > pr) pr = ar;
				sl += l * l;
				sr += r * r;
				slr += l * r;
			}
			peakL = pl;
			peakR = pr;
			sumL += sl;
			sumR += sr;
			sumLR += slr;
			count += to - from;
			clockAt += to - from;
		}

		function clock(index: number): void {
			clockAt = Math.round(index);
		}

		function set(insertId: string, params: Record<string, number>): boolean {
			var list = visibleSlots();
			for (var i = 0; i < list.length; i++) {
				if (list[i].id !== insertId) continue;
				list[i].processor.set(params);
				return true;
			}
			return false;
		}

		function replace(next: ChainSpec): void {
			build(next, false);
		}

		function meters(): ChainMeters {
			var gr: Record<string, number> = {};
			var level: Record<string, number> = {};
			var list = visibleSlots();
			for (var i = 0; i < list.length; i++) {
				var running = list[i].running;
				gr[list[i].id] = running && list[i].on ? list[i].processor.reduction() : 0;
				level[list[i].id] = running && list[i].on ? list[i].processor.level() : Number.NEGATIVE_INFINITY;
			}
			var energy = Math.sqrt(sumL * sumR);
			var out: ChainMeters = {
				peakL: peakL,
				peakR: peakR,
				rmsL: count > 0 ? Math.sqrt(sumL / count) : 0,
				rmsR: count > 0 ? Math.sqrt(sumR / count) : 0,
				corr: energy > 0 ? sumLR / energy : 0,
				gr: gr,
				level: level,
			};
			peakL = 0;
			peakR = 0;
			sumL = 0;
			sumR = 0;
			sumLR = 0;
			count = 0;
			return out;
		}

		function probe(insertId: string | null, post: boolean): void {
			if (insertId !== probeId || post !== probePost) {
				probeRing.fill(0);
				probeFresh = 0;
			}
			probeId = insertId;
			probePost = post;
		}

		function spectrum(out: Float32Array): boolean {
			if (probeId === null || probeFresh === 0) return false;
			probeFresh = 0;
			for (var i = 0; i < PROBE_N; i++) {
				var j = probeAt + i;
				if (j >= PROBE_N) j -= PROBE_N;
				fftRe[i] = probeRing[j] * hann[i];
				fftIm[i] = 0;
			}
			fft(fftRe, fftIm);
			// a full-scale sine reads 0 dB: |X| · 2 / Σ window (Σ Hann = N / 2)
			var scale = 4 / PROBE_N;
			var bins = out.length < SPECTRUM_BINS ? out.length : SPECTRUM_BINS;
			for (var k = 0; k < bins; k++) {
				var m = Math.sqrt(fftRe[k] * fftRe[k] + fftIm[k] * fftIm[k]) * scale;
				out[k] = m > 1e-10 ? 20 * Math.log10(m) : -200;
			}
			return true;
		}

		function reset(): void {
			clockAt = 0;
			var all = slots.concat(pending || []);
			for (var i = 0; i < all.length; i++) {
				all[i].processor.reset();
				all[i].ringL.fill(0);
				all[i].ringR.fill(0);
				all[i].ringAt = 0;
			}
			peakL = 0;
			peakR = 0;
			sumL = 0;
			sumR = 0;
			sumLR = 0;
			count = 0;
			probeRing.fill(0);
			probeFresh = 0;
		}

		return { latency: latency, tail: tail, process: process, set: set, replace: replace, meters: meters, probe: probe, spectrum: spectrum, reset: reset, clock: clock };
	}

	function latencyOf(spec: ChainSpec, rate: number): number {
		var n = 0;
		var inserts = spec && spec.inserts ? spec.inserts : [];
		for (var i = 0; i < inserts.length; i++) if (known(inserts[i].type)) n += latencyFor(inserts[i].type, inserts[i].params, rate);
		return n;
	}

	function tailOf(spec: ChainSpec, rate: number): number {
		var n = 0;
		var inserts = spec && spec.inserts ? spec.inserts : [];
		for (var i = 0; i < inserts.length; i++) {
			if (inserts[i].on === false || !known(inserts[i].type)) continue;
			n += tailFor(inserts[i].type, inserts[i].params, rate);
		}
		return n;
	}

	// (the limiter insert and the saturation's oversampling are built from `core`: core.makeLimiter, core.interpolator)
	if (!core) TYPES = [];

	return {
		types: TYPES,
		spectrumBins: SPECTRUM_BINS,
		makeProcessor: makeProcessor,
		makeChain: makeChain,
		response: response,
		curve: curve,
		latency: latencyOf,
		tail: tailOf,
	};
}

// The kernel's CONTRACT (dsp/chain.ts): its shapes, the chain's own mechanics and that its text runs alone.
// These hold for the first filling (every processor a bypass) and must keep holding when the processors are real;
// what each processor does to the sound is proven in the kernel's own tests.
import { describe, expect, test } from "bun:test";
import { chainSpec, insertsOf, newInsert, withInsert, withInsertOn } from "../console/model";
import { PROCESSOR_IDS, resolveParams } from "../console/registry";
import { type ChainCore, type ChainSpec, chainCore } from "../dsp/chain";
import { soundCore } from "../dsp/core";
import type { SceneTracks } from "@/timeline/types";

const RATE = 48000;

function noise(seconds: number, seed: number, rate = RATE): Float32Array {
	const x = new Float32Array(Math.round(seconds * rate));
	let s = seed >>> 0;
	for (let i = 0; i < x.length; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		x[i] = (s / 0x80000000 - 1) * 0.5;
	}
	return x;
}

const everything = (): ChainSpec => ({ inserts: PROCESSOR_IDS.map((type, index) => ({ id: `${type}-${index}`, type, on: true, params: resolveParams(type) })) });

function run(core: ChainCore, spec: ChainSpec, left: Float32Array, right: Float32Array, block: number, rate = RATE) {
	const chain = core.makeChain(rate, spec);
	const l = left.slice(0);
	const r = right.slice(0);
	for (let i = 0; i < l.length; i += block) chain.process(l, r, i, Math.min(l.length, i + block));
	return { l, r, chain };
}

describe("the kernel's contract", () => {
	const core = chainCore(soundCore());

	test("it builds every processor of the registry, at any rate, and refuses what it does not know", () => {
		expect([...core.types].sort()).toEqual([...PROCESSOR_IDS].sort());
		for (const rate of [44100, 48000, 96000]) {
			for (const type of PROCESSOR_IDS) {
				const processor = core.makeProcessor(type, rate, resolveParams(type));
				expect(processor?.type, `${type} @ ${rate}`).toBe(type);
				expect(Number.isInteger(processor?.latency) && (processor?.latency ?? -1) >= 0, `${type} latency`).toBe(true);
				expect((processor?.tail ?? -1) >= 0, `${type} tail`).toBe(true);
				expect(processor?.reduction(), `${type} reduction`).toBeLessThanOrEqual(0);
			}
		}
		expect(core.makeProcessor("vst3", RATE, {})).toBeNull();
		expect(core.spectrumBins).toBeGreaterThan(0);
	});

	test("a chain reports what it is: latency, tail, one reduction and one level per insert", () => {
		const spec = everything();
		const chain = core.makeChain(RATE, spec);
		expect(chain.latency()).toBe(core.latency(spec, RATE));
		expect(chain.tail()).toBe(core.tail(spec, RATE));
		const meters = chain.meters();
		expect(Object.keys(meters.gr)).toEqual(spec.inserts.map((i) => i.id));
		expect(Object.keys(meters.level)).toEqual(spec.inserts.map((i) => i.id));
		expect(chain.set(spec.inserts[1].id, { threshold: -30 })).toBe(true);
		expect(chain.set("nobody", { threshold: -30 })).toBe(false);
		// an empty chain is nothing at all
		const none = core.makeChain(RATE, { inserts: [] });
		expect([none.latency(), none.tail()]).toEqual([0, 0]);
	});

	test("block-size invariant: 128 frames at a time, 1000, or all at once give the same samples", () => {
		const left = noise(0.5, 1);
		const right = noise(0.5, 2);
		const whole = run(core, everything(), left, right, left.length);
		for (const block of [128, 1000]) {
			const pieces = run(core, everything(), left, right, block);
			expect(pieces.l).toEqual(whole.l);
			expect(pieces.r).toEqual(whole.r);
		}
	});

	test("a chain whose inserts are all off is the input delayed by its latency", () => {
		const spec = everything();
		for (const insert of spec.inserts) insert.on = false;
		const left = noise(0.25, 3);
		const right = noise(0.25, 4);
		const { l, r, chain } = run(core, spec, left, right, 128);
		const d = chain.latency();
		for (let i = d; i < l.length; i += 97) {
			expect(l[i]).toBe(left[i - d]);
			expect(r[i]).toBe(right[i - d]);
		}
	});

	test("the output meters are those of what left the chain, and reading starts them again", () => {
		const n = 4800;
		const l = new Float32Array(n).fill(0.5);
		const r = new Float32Array(n).fill(-0.25);
		const chain = core.makeChain(RATE, { inserts: [] });
		chain.process(l, r, 0, n);
		const m = chain.meters();
		expect(m.peakL).toBeCloseTo(0.5, 6);
		expect(m.peakR).toBeCloseTo(0.25, 6);
		expect(m.rmsL).toBeCloseTo(0.5, 6);
		expect(m.rmsR).toBeCloseTo(0.25, 6);
		expect(m.corr).toBeCloseTo(-1, 6);
		const again = chain.meters();
		expect([again.peakL, again.peakR, again.rmsL, again.rmsR, again.corr]).toEqual([0, 0, 0, 0, 0]);
		const same = new Float32Array(n).fill(0.3);
		chain.process(same, same.slice(0), 0, n);
		expect(chain.meters().corr).toBeCloseTo(1, 6);
	});

	test("replace follows the model: add, remove, reorder, switch", () => {
		let t = { overlay: [], main: { id: "main", name: "main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] } as unknown as SceneTracks;
		t = withInsert(t, "main", newInsert(t, "eq")!);
		const chain = core.makeChain(RATE, chainSpec(insertsOf(t, "main")));
		expect(Object.keys(chain.meters().gr)).toEqual(["eq-1"]);
		t = withInsert(t, "main", newInsert(t, "compressor")!, 0);
		t = withInsertOn(t, "main", "eq-1", false);
		chain.replace(chainSpec(insertsOf(t, "main")));
		expect(Object.keys(chain.meters().gr)).toEqual(["compressor-1", "eq-1"]);
		chain.replace({ inserts: [] });
		expect(Object.keys(chain.meters().gr)).toEqual([]);
		chain.probe("eq-1", true);
		chain.probe(null, false);
		chain.reset();
	});

	test("the pictures have the contract's shape: one dB value a frequency, one level out for a level in", () => {
		const freqs = Float32Array.from([20, 100, 1000, 10000, 20000]);
		for (const type of PROCESSOR_IDS) {
			const out = core.response(type, resolveParams(type), RATE, freqs, new Float32Array(freqs.length));
			expect(out.length).toBe(freqs.length);
			for (const db of out) expect(Number.isFinite(db)).toBe(true);
			expect(Number.isFinite(core.curve(type, resolveParams(type), -20))).toBe(true);
		}
		// a new equalizer is flat, band by band too
		const flat = core.response("eq", resolveParams("eq"), RATE, freqs, new Float32Array(freqs.length), 3);
		for (const db of flat) expect(Math.abs(db)).toBeLessThan(1e-6);
	});

	test("its text is self-contained: evaluated in a bare scope it gives the same samples and the same meters", () => {
		// only what a worklet scope has: the two functions' own text, nothing of this module
		const bare = new Function(`return (${chainCore.toString()})((${soundCore.toString()})());`)() as ChainCore;
		expect([...bare.types]).toEqual([...core.types]);
		const left = noise(0.25, 7);
		const right = noise(0.25, 8);
		const here = run(core, everything(), left, right, 128, 44100);
		const there = run(bare, everything(), left, right, 128, 44100);
		expect(there.l).toEqual(here.l);
		expect(there.r).toEqual(here.r);
		expect(there.chain.latency()).toBe(here.chain.latency());
		expect(JSON.stringify(there.chain.meters())).toBe(JSON.stringify(here.chain.meters()));
		const freqs = Float32Array.from([50, 500, 5000]);
		expect(bare.response("eq", resolveParams("eq"), 44100, freqs, new Float32Array(3))).toEqual(core.response("eq", resolveParams("eq"), 44100, freqs, new Float32Array(3)));
		expect(bare.curve("compressor", resolveParams("compressor"), -10)).toBe(core.curve("compressor", resolveParams("compressor"), -10));
	});
});

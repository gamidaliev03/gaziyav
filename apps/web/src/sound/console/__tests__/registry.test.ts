import { describe, expect, test } from "bun:test";
import { soundCore } from "../../dsp/core";
import { chainCore } from "../../dsp/chain";
import {
	cleanParams,
	defaultParams,
	EQ_BAND_TYPES,
	EQ_BANDS,
	eqBandParams,
	eqKey,
	isProcessor,
	kernelValue,
	paramAt,
	paramOf,
	paramPosition,
	PROCESSOR_IDS,
	PROCESSORS,
	processorOf,
	RATIO_INFINITE,
	resolveParams,
	storedValue,
} from "../registry";

describe("the processors' registry", () => {
	test("the professional set, each with a name and settings", () => {
		expect([...PROCESSOR_IDS]).toEqual(["eq", "compressor", "gate", "deesser", "limiter", "saturation", "width", "delay", "reverb"]);
		for (const def of PROCESSORS) {
			expect(def.name.length).toBeGreaterThan(0);
			expect(def.short.length).toBeGreaterThan(0);
			expect(def.params.length).toBeGreaterThan(0);
			expect(isProcessor(def.id)).toBe(true);
			expect(processorOf(def.id)).toBe(def);
		}
		expect(isProcessor("denoise")).toBe(false);
		expect(processorOf("vst")).toBeNull();
		// the kernel builds exactly these types
		expect([...chainCore(soundCore()).types].sort()).toEqual([...PROCESSOR_IDS].sort());
	});

	test("every setting is usable as written: a default inside its range, a step, a scale that works", () => {
		for (const def of PROCESSORS) {
			const keys = new Set<string>();
			for (const spec of def.params) {
				const where = `${def.id}.${spec.key}`;
				expect(keys.has(spec.key), where).toBe(false);
				keys.add(spec.key);
				expect(spec.label.length, where).toBeGreaterThan(0);
				expect(spec.max, where).toBeGreaterThan(spec.min);
				expect(spec.default, where).toBeGreaterThanOrEqual(spec.min);
				expect(spec.default, where).toBeLessThanOrEqual(spec.max);
				expect(spec.step, where).toBeGreaterThan(0);
				if (spec.scale === "log") expect(spec.min, where).toBeGreaterThan(0);
				if (spec.scale === "db") expect(spec.unit, where).toBe("dB");
				if (spec.kind === "choice") {
					expect(spec.options?.length, where).toBe(spec.max + 1);
					expect(new Set(spec.options?.map((o) => o.value)).size, where).toBe(spec.options?.length ?? 0);
				}
				if (spec.kind === "toggle") expect([spec.min, spec.max], where).toEqual([0, 1]);
				// the default is a value the cleaning keeps as it is
				expect(kernelValue(spec, spec.default), where).toBe(spec.default);
				// a control's travel: ends at the ends, back to where it was
				expect(paramPosition(spec, spec.min), where).toBe(0);
				expect(paramPosition(spec, spec.max), where).toBeCloseTo(1, 9);
				expect(paramAt(spec, 0), where).toBe(spec.min);
				expect(paramAt(spec, 1), where).toBe(spec.max);
				const middle = paramAt(spec, 0.5);
				expect(Math.abs(paramAt(spec, paramPosition(spec, middle)) - middle), where).toBeLessThanOrEqual(spec.step / 2 + 1e-9);
			}
		}
	});

	test("the order of every choice is the kernel's numbering: it is fixed here", () => {
		expect(EQ_BAND_TYPES.map((o) => o.value)).toEqual(["bell", "lowshelf", "highshelf", "highpass", "lowpass", "notch"]);
		expect(paramOf("compressor", "detector")?.options?.map((o) => o.value)).toEqual(["peak", "rms"]);
		expect(paramOf("deesser", "mode")?.options?.map((o) => o.value)).toEqual(["split", "wide"]);
		expect(paramOf("saturation", "type")?.options?.map((o) => o.value)).toEqual(["soft", "tube", "tape"]);
		expect(paramOf("compressor", "ratio")?.max).toBe(RATIO_INFINITE);
		expect(paramOf("gate", "ratio")?.default).toBe(RATIO_INFINITE);
	});

	test("the equalizer has eight bands of six settings and starts flat", () => {
		expect(EQ_BANDS).toBe(8);
		for (let band = 1; band <= EQ_BANDS; band++) {
			expect(eqBandParams(band).map((spec) => spec.key)).toEqual([eqKey(band, "on"), eqKey(band, "type"), eqKey(band, "freq"), eqKey(band, "gain"), eqKey(band, "q"), eqKey(band, "slope")]);
			expect(paramOf("eq", eqKey(band, "gain"))?.default).toBe(0);
		}
		expect(eqKey(3, "gain")).toBe("b3.gain");
		const start = defaultParams("eq");
		expect(start["b1.type"]).toBe("highpass");
		expect(start["b1.on"]).toBe(0);
		expect(start["b8.type"]).toBe("lowpass");
		expect(start["b3.type"]).toBe("bell");
		expect(start.output).toBe(0);
	});

	test("stored settings: choices by name, the kernel's as numbers with every key filled in", () => {
		const stored = defaultParams("compressor");
		expect(stored.detector).toBe("peak");
		expect(stored.threshold).toBe(-18);
		expect(cleanParams("compressor", stored)).toEqual(stored);
		const kernel = resolveParams("compressor", { detector: "rms", ratio: 4 });
		expect(kernel.detector).toBe(1);
		expect(kernel.ratio).toBe(4);
		expect(kernel.threshold).toBe(-18);
		expect(Object.keys(kernel).sort()).toEqual((processorOf("compressor")?.params ?? []).map((spec) => spec.key).sort());
		for (const def of PROCESSORS) for (const value of Object.values(resolveParams(def.id, defaultParams(def.id)))) expect(typeof value).toBe("number");
		// nothing stored = the defaults
		expect(resolveParams("reverb")).toEqual(resolveParams("reverb", defaultParams("reverb")));
	});

	test("cleaning keeps what is listed, inside its range, and drops the rest", () => {
		expect(cleanParams("compressor", { threshold: -200, ratio: 999, knee: "7", junk: 1, detector: "loud", autoMakeup: true })).toEqual({ threshold: -60, ratio: 20, knee: 7, autoMakeup: 1 });
		expect(cleanParams("eq", { "b2.type": "notch", "b2.freq": 5, "b2.slope": 20, "b9.gain": 3 })).toEqual({ "b2.type": "notch", "b2.freq": 20, "b2.slope": 24 });
		expect(cleanParams("eq", { "b1.slope": 13 })).toEqual({ "b1.slope": 12 });
		expect(cleanParams("gate", { threshold: Number.NaN, hold: Number.POSITIVE_INFINITY })).toEqual({});
		expect(cleanParams("unknown", { a: 1 })).toEqual({});
		expect(cleanParams("delay", null)).toEqual({});
		// a choice may come as its number (the connector, an old save)
		expect(storedValue(paramOf("saturation", "type")!, 2)).toBe("tape");
		expect(storedValue(paramOf("saturation", "type")!, 7)).toBeUndefined();
	});

	test("Listen is never stored and never in the export's chain", () => {
		const listen = paramOf("deesser", "listen");
		expect(listen?.transient).toBe(true);
		expect("listen" in defaultParams("deesser")).toBe(false);
		expect(cleanParams("deesser", { listen: 1, freq: 7000 })).toEqual({ freq: 7000 });
		expect(resolveParams("deesser", { listen: 1 }).listen).toBe(0);
	});
});

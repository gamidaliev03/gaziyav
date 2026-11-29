// The mixer's processors: what each is called and every setting it has — its unit, range, default, scale and step.
// ONE list for three readers: the kernel (sound/dsp/chain.ts gets every key as a number, defaults filled in here),
// the panels (their controls are built from these lines) and the project model (console/model.ts keeps only what is
// listed here, inside its range). Pure: no editor, no audio.
//
// How a setting is stored in the project and how the kernel gets it:
//   number — stored as the number;                    the kernel gets the number;
//   toggle — stored as 1 or 0;                        the kernel gets 1 or 0;
//   choice — stored as the option's name ("bell");    the kernel gets the option's PLACE in `options` (0, 1, 2 …).
// The order of a choice's options is therefore part of the kernel's contract: add at the end, never reorder.
// Labels are English; the interface shows them through t() (Russian: i18n/ru-1127-mixer.ts). A label whose plain
// English word already means something else in the app is worded apart («Compression ratio», not the frame's
// «Ratio»; «Saturator», not the colour's «Saturation»).

export type ProcessorId = "eq" | "compressor" | "gate" | "deesser" | "limiter" | "saturation" | "width" | "delay" | "reverb";

/** How a control travels between min and max: evenly, by ratio (frequencies, times), or evenly in dB (the value is dB). */
export type ParamScale = "linear" | "log" | "db";
export type ParamUnit = "dB" | "Hz" | "ms" | "s" | "%" | ":1" | "dB/oct" | "";
export type ParamKind = "number" | "toggle" | "choice";

export interface ParamOption {
	/** As stored in the project. */
	value: string;
	label: string;
}

export interface ParamSpec {
	key: string;
	label: string;
	kind: ParamKind;
	unit: ParamUnit;
	/** In the kernel's numbers (a toggle: 0 … 1; a choice: 0 … options.length − 1). */
	min: number;
	max: number;
	default: number;
	step: number;
	scale: ParamScale;
	/** A choice's options, in the kernel's order. */
	options?: readonly ParamOption[];
	/** Only whole steps from `min` are values (a slope of 12 or 24). */
	snap?: boolean;
	/** The equalizer: the band (1 … EQ_BANDS) the setting belongs to. */
	band?: number;
	/** Heard only while a panel asks for it (the de-esser's Listen): never stored, never in the export. */
	transient?: boolean;
}

export interface ProcessorDef {
	id: ProcessorId;
	name: string;
	/** The name that fits a slot of a narrow strip. */
	short: string;
	/** It takes level away: its slot shows a gain-reduction bar (chain meters `gr`). */
	reduces: boolean;
	/** What the kernel draws for it: "response" = dB over frequency (chain.response), "curve" = output level for an input level (chain.curve). */
	graph: "response" | "curve" | null;
	/** It rings on after its input stops. */
	tail: boolean;
	params: readonly ParamSpec[];
}

/** A compressor's or gate's ratio at the top of its range means ∞:1 (the kernel limits, the panel shows «∞»). */
export const RATIO_INFINITE = 20;
export const EQ_BANDS = 8;
/** The look-ahead of the limiter insert, ms (the master's limiter uses the same: dsp/offline.ts LIMITER_LOOKAHEAD_MS). */
export const LIMITER_INSERT_LOOKAHEAD_MS = 5;

const number = (key: string, label: string, unit: ParamUnit, min: number, max: number, initial: number, step: number, scale: ParamScale = "linear", more: Partial<ParamSpec> = {}): ParamSpec => ({
	key,
	label,
	kind: "number",
	unit,
	min,
	max,
	default: initial,
	step,
	scale,
	...more,
});
const level = (key: string, label: string, min: number, max: number, initial: number, step = 0.1, more: Partial<ParamSpec> = {}) => number(key, label, "dB", min, max, initial, step, "db", more);
const hertz = (key: string, label: string, min: number, max: number, initial: number, more: Partial<ParamSpec> = {}) => number(key, label, "Hz", min, max, initial, 1, "log", more);
const percent = (key: string, label: string, initial: number, min = 0, max = 100) => number(key, label, "%", min, max, initial, 1);
const toggle = (key: string, label: string, initial: 0 | 1 = 0, more: Partial<ParamSpec> = {}): ParamSpec => ({ key, label, kind: "toggle", unit: "", min: 0, max: 1, default: initial, step: 1, scale: "linear", snap: true, ...more });
const choice = (key: string, label: string, options: readonly ParamOption[], initial = 0, more: Partial<ParamSpec> = {}): ParamSpec => ({
	key,
	label,
	kind: "choice",
	unit: "",
	min: 0,
	max: options.length - 1,
	default: initial,
	step: 1,
	scale: "linear",
	snap: true,
	options,
	...more,
});

// ── the equalizer's bands ──

/** A band's shape. The kernel's numbers: 0 bell, 1 low shelf, 2 high shelf, 3 low cut (high-pass), 4 high cut (low-pass), 5 notch. */
export const EQ_BAND_TYPES: readonly ParamOption[] = [
	{ value: "bell", label: "Bell" },
	{ value: "lowshelf", label: "Low shelf" },
	{ value: "highshelf", label: "High shelf" },
	{ value: "highpass", label: "Low cut" },
	{ value: "lowpass", label: "High cut" },
	{ value: "notch", label: "Notch" },
];
export type EqBandField = "on" | "type" | "freq" | "gain" | "q" | "slope";
/** The key of a band's setting: eqKey(3, "gain") = "b3.gain". */
export const eqKey = (band: number, field: EqBandField) => `b${band}.${field}`;

/** A new equalizer: four bands ready to be dragged (flat until they are), the cuts and two more bells switched off. */
const EQ_START: ReadonlyArray<{ on: 0 | 1; type: number; freq: number; q: number }> = [
	{ on: 0, type: 3, freq: 80, q: 0.71 },
	{ on: 1, type: 1, freq: 120, q: 0.71 },
	{ on: 1, type: 0, freq: 400, q: 1 },
	{ on: 0, type: 0, freq: 1000, q: 1 },
	{ on: 1, type: 0, freq: 2500, q: 1 },
	{ on: 0, type: 0, freq: 6000, q: 1 },
	{ on: 1, type: 2, freq: 8000, q: 0.71 },
	{ on: 0, type: 4, freq: 16000, q: 0.71 },
];

const eqParams = (): ParamSpec[] => {
	const out: ParamSpec[] = [level("output", "Output", -24, 24, 0)];
	EQ_START.forEach((start, index) => {
		const band = index + 1;
		out.push(
			toggle(eqKey(band, "on"), "On", start.on, { band }),
			choice(eqKey(band, "type"), "Type", EQ_BAND_TYPES, start.type, { band }),
			hertz(eqKey(band, "freq"), "Frequency", 20, 20000, start.freq, { band }),
			// bells and shelves
			level(eqKey(band, "gain"), "Gain", -24, 24, 0, 0.1, { band }),
			// bells and notches: the width; shelves and 12 dB cuts: the bend (0.71 = no bump)
			number(eqKey(band, "q"), "Q", "", 0.1, 18, start.q, 0.01, "log", { band }),
			// cuts only
			number(eqKey(band, "slope"), "Slope", "dB/oct", 12, 24, 12, 12, "linear", { band, snap: true }),
		);
	});
	return out;
};

// ── the processors ──

const DETECTORS: readonly ParamOption[] = [
	{ value: "peak", label: "Peak" },
	{ value: "rms", label: "RMS" },
];
const DEESSER_MODES: readonly ParamOption[] = [
	{ value: "split", label: "Split band" },
	{ value: "wide", label: "Wide band" },
];
const SATURATION_TYPES: readonly ParamOption[] = [
	{ value: "soft", label: "Soft" },
	{ value: "tube", label: "Tube" },
	{ value: "tape", label: "Tape" },
];

const LIST: readonly ProcessorDef[] = [
	{ id: "eq", name: "Equalizer", short: "EQ", reduces: false, graph: "response", tail: false, params: eqParams() },
	{
		id: "compressor",
		name: "Compressor",
		short: "Comp",
		reduces: true,
		graph: "curve",
		tail: false,
		params: [
			level("threshold", "Threshold", -60, 0, -18),
			number("ratio", "Compression ratio", ":1", 1, RATIO_INFINITE, 3, 0.1, "log"),
			level("knee", "Knee", 0, 24, 6, 0.5),
			number("attack", "Attack", "ms", 0.1, 300, 10, 0.1, "log"),
			number("release", "Release", "ms", 5, 3000, 120, 1, "log"),
			level("makeup", "Makeup", -12, 24, 0),
			toggle("autoMakeup", "Auto makeup"),
			number("lookahead", "Lookahead", "ms", 0, 10, 0, 0.1),
			choice("detector", "Detector", DETECTORS),
			// 20 Hz = the detector hears everything
			hertz("scLowCut", "Sidechain low cut", 20, 500, 20),
			percent("link", "Stereo link", 100),
			percent("mix", "Mix", 100),
		],
	},
	{
		id: "gate",
		name: "Gate / Expander",
		short: "Gate",
		reduces: true,
		graph: "curve",
		tail: false,
		params: [
			level("threshold", "Threshold", -80, 0, -45),
			// how far down it takes the sound when closed
			level("range", "Range", -80, 0, -40),
			// under ∞ it is an expander
			number("ratio", "Expansion ratio", ":1", 1, RATIO_INFINITE, RATIO_INFINITE, 0.1, "log"),
			number("attack", "Attack", "ms", 0.05, 100, 1, 0.05, "log"),
			number("hold", "Hold", "ms", 0, 2000, 50, 1),
			number("release", "Release", "ms", 5, 4000, 150, 1, "log"),
			level("hysteresis", "Hysteresis", 0, 12, 3, 0.5),
			hertz("scLowCut", "Sidechain low cut", 20, 2000, 20),
			hertz("scHighCut", "Sidechain high cut", 200, 20000, 20000),
			number("lookahead", "Lookahead", "ms", 0, 10, 0, 0.1),
		],
	},
	{
		id: "deesser",
		name: "De-esser",
		short: "De-ess",
		reduces: true,
		graph: "response",
		tail: false,
		params: [
			hertz("freq", "Frequency", 3000, 12000, 6500),
			level("threshold", "Threshold", -60, 0, -30),
			// the most it may take away
			level("range", "Range", 0, 24, 8, 0.5),
			choice("mode", "Mode", DEESSER_MODES),
			toggle("listen", "Listen", 0, { transient: true }),
		],
	},
	{
		id: "limiter",
		name: "Limiter",
		short: "Lim",
		reduces: true,
		graph: null,
		tail: false,
		params: [level("gain", "Gain", -12, 24, 0), level("ceiling", "Ceiling", -12, 0, -1), number("release", "Release", "ms", 10, 1000, 60, 1, "log")],
	},
	{
		id: "saturation",
		name: "Saturator",
		short: "Sat",
		reduces: false,
		graph: null,
		tail: false,
		params: [level("drive", "Drive", 0, 36, 6), choice("type", "Type", SATURATION_TYPES), percent("tone", "Tone", 0, -100, 100), percent("mix", "Mix", 100), level("output", "Output", -24, 12, 0)],
	},
	{
		id: "width",
		name: "Stereo width",
		short: "Width",
		reduces: false,
		graph: null,
		tail: false,
		params: [
			percent("width", "Width", 100, 0, 200),
			// 0 = off
			number("monoBelow", "Mono below", "Hz", 0, 500, 0, 5),
			number("balance", "Balance", "", -100, 100, 0, 1),
		],
	},
	{
		id: "delay",
		name: "Delay",
		short: "Delay",
		reduces: false,
		graph: null,
		tail: true,
		params: [
			number("time", "Time", "ms", 1, 2000, 250, 1, "log"),
			percent("feedback", "Feedback", 30, 0, 95),
			toggle("pingPong", "Ping-pong"),
			hertz("lowCut", "Low cut", 20, 2000, 100),
			hertz("highCut", "High cut", 500, 20000, 6000),
			percent("mix", "Mix", 25),
		],
	},
	{
		id: "reverb",
		name: "Reverb",
		short: "Rev",
		reduces: false,
		graph: null,
		tail: true,
		params: [
			number("preDelay", "Pre-delay", "ms", 0, 250, 20, 1),
			number("decay", "Decay", "s", 0.2, 20, 1.8, 0.1, "log"),
			percent("size", "Size", 60),
			percent("damping", "Damping", 40),
			hertz("lowCut", "Low cut", 20, 1000, 120),
			hertz("highCut", "High cut", 1000, 20000, 9000),
			percent("mix", "Mix", 20),
		],
	},
];

/** Every processor, in the order of the «Add processor» menu. */
export const PROCESSORS: readonly ProcessorDef[] = LIST;
export const PROCESSOR_IDS: readonly ProcessorId[] = LIST.map((def) => def.id);

const BY_ID = new Map<string, ProcessorDef>(LIST.map((def) => [def.id, def]));
const PARAMS = new Map<string, Map<string, ParamSpec>>(LIST.map((def) => [def.id, new Map(def.params.map((spec) => [spec.key, spec]))]));

export const isProcessor = (type: unknown): type is ProcessorId => typeof type === "string" && BY_ID.has(type);
export const processorOf = (type: string): ProcessorDef | null => BY_ID.get(type) ?? null;
export const paramOf = (type: string, key: string): ParamSpec | null => PARAMS.get(type)?.get(key) ?? null;
/** The settings of one band of the equalizer, in the order on / type / freq / gain / q / slope. */
export const eqBandParams = (band: number): ParamSpec[] => (BY_ID.get("eq")?.params ?? []).filter((spec) => spec.band === band);

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const thousandth = (value: number) => Math.round(value * 1000) / 1000;

/** A value as the kernel takes it (a choice's name → its place), inside the range; undefined when it says nothing usable. */
export function kernelValue(spec: ParamSpec, value: unknown): number | undefined {
	let n: number;
	if (spec.kind === "choice") {
		const options = spec.options ?? [];
		n = typeof value === "string" ? options.findIndex((option) => option.value === value) : typeof value === "number" ? Math.round(value) : -1;
		return n >= 0 && n < options.length ? n : undefined;
	}
	if (typeof value === "boolean") n = value ? 1 : 0;
	else if (typeof value === "number") n = value;
	else if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) n = Number(value);
	else return undefined;
	if (!Number.isFinite(n)) return undefined;
	if (spec.kind === "toggle") return n > 0.5 ? 1 : 0;
	n = clamp(n, spec.min, spec.max);
	return spec.snap ? clamp(spec.min + Math.round((n - spec.min) / spec.step) * spec.step, spec.min, spec.max) : thousandth(n);
}

/** A value as the project stores it (a choice by its name); undefined when unusable. */
export function storedValue(spec: ParamSpec, value: unknown): number | string | undefined {
	const n = kernelValue(spec, value);
	if (n === undefined) return undefined;
	return spec.kind === "choice" ? spec.options?.[n]?.value : n;
}

/** Every setting of a processor at its default, as stored (what a new insert is written with). */
export function defaultParams(type: string): Record<string, number | string> {
	const out: Record<string, number | string> = {};
	for (const spec of BY_ID.get(type)?.params ?? []) {
		if (spec.transient) continue;
		out[spec.key] = spec.kind === "choice" ? (spec.options?.[spec.default]?.value ?? "") : spec.default;
	}
	return out;
}

/**
 * Stored settings made safe: only this processor's keys, in the registry's order, inside their ranges, choices by
 * name. A key that is absent stays absent (it is at its default); anything unknown or unusable is dropped.
 */
export function cleanParams(type: string, raw: unknown): Record<string, number | string> {
	const out: Record<string, number | string> = {};
	if (!raw || typeof raw !== "object") return out;
	const bag = raw as Record<string, unknown>;
	for (const spec of BY_ID.get(type)?.params ?? []) {
		if (spec.transient || !(spec.key in bag)) continue;
		const value = storedValue(spec, bag[spec.key]);
		if (value !== undefined) out[spec.key] = value;
	}
	return out;
}

/** What the kernel gets: EVERY key of the processor as a number (defaults where nothing is stored, transient ones off). */
export function resolveParams(type: string, stored?: Record<string, unknown> | null): Record<string, number> {
	const out: Record<string, number> = {};
	for (const spec of BY_ID.get(type)?.params ?? []) {
		const value = spec.transient || !stored || !(spec.key in stored) ? undefined : kernelValue(spec, stored[spec.key]);
		out[spec.key] = value ?? spec.default;
	}
	return out;
}

/** Where a control stands for a value: 0 (min) … 1 (max) along the setting's scale. */
export function paramPosition(spec: ParamSpec, value: number): number {
	const v = clamp(value, spec.min, spec.max);
	if (spec.max === spec.min) return 0;
	if (spec.scale === "log" && spec.min > 0) return Math.log(v / spec.min) / Math.log(spec.max / spec.min);
	return (v - spec.min) / (spec.max - spec.min);
}

/** The value at a control's position (0 … 1), on the setting's step. */
export function paramAt(spec: ParamSpec, position: number): number {
	const p = clamp(position, 0, 1);
	const raw = spec.scale === "log" && spec.min > 0 ? spec.min * (spec.max / spec.min) ** p : spec.min + p * (spec.max - spec.min);
	const stepped = spec.min + Math.round((raw - spec.min) / spec.step) * spec.step;
	return thousandth(clamp(stepped, spec.min, spec.max));
}

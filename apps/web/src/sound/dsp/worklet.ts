// The audio-thread side of the sound department: the live loudness meter, the player's limiter and the mixer's
// strips, all built from the same arithmetic the export runs (dsp/core.ts, dsp/chain.ts). The worklet is loaded from
// the TEXT of three functions — the core, the chain kernel and `soundWorklet` below — so the same rules hold here as
// in core.ts: nothing outside a function's own body.
import { type ChainCore, type ChainMeters, type ChainSpec, chainCore } from "./chain";
import { type SoundCore, soundCore } from "./core";

export const METER_PROCESSOR = "gz-loudness";
export const LIMITER_PROCESSOR = "gz-limiter";
/** One strip of the mixer: its inserts, in order (sound/player.ts names it too). */
export const STRIP_PROCESSOR = "gz-strip";
/** The strip posts its meters this many times a second. */
export const STRIP_METER_HZ = 30;

/**
 * The strip processor's messages.
 *   in:  { chain: ChainSpec } — the whole chain (add, remove, reorder, switch: cross-faded inside);
 *        { set: { id, params } } — settings of one insert, kernel numbers (heard at once);
 *        { origin: frame | null } — the context frame where timeline sample 0 plays: the chain's clock is the
 *        frame less this (so a time-varying insert runs in the export's phase); null = its own count;
 *        { probe: { id, post?, side? } | null } — which point posts its spectrum ("" = the chain's input / output;
 *        `post: true` or `side: "post"` = after the insert); null = none;
 *        "stop" — the node ends.
 *   out: StripMeterMessage, about STRIP_METER_HZ times a second.
 */
export type StripInMessage = { chain: ChainSpec } | { origin: number | null } | { set: { id: string; params: Record<string, number> } } | { probe: { id: string; post?: boolean; side?: "pre" | "post" } | null } | "stop";
export interface StripMeterMessage {
	/** The highest sample since the last message, linear, left and right. */
	peak: [number, number];
	/** RMS since the last message, linear. */
	rms: [number, number];
	/** By insert id: the deepest gain reduction, dB ≤ 0. */
	gr: Record<string, number>;
	/** By insert id: the highest detector level, dB (−Infinity: none). */
	level: Record<string, number>;
	/** Phase correlation −1 … +1. */
	corr: number;
	/** The chain's latency now, samples. */
	latency: number;
	/** dB per bin of the probed point (ChainCore.spectrumBins), when there is a new one. */
	spectrum?: Float32Array;
}

/** What the meter's processor posts for every 100 ms of sound: [energy, truePeak, samplePeak, …the same per channel]. */
export type MeterMessage = { blocks: Float64Array } | { capture: Float32Array[]; frames: number };

// The worklet scope's own names (not in the DOM typings).
declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare const AudioWorkletProcessor: { new (): { port: MessagePort }; prototype: object };

/** Runs inside the worklet. `core` is the result of soundCore() evaluated there, `chain` that of chainCore(core). */
export function soundWorklet(core: SoundCore, meterName: string, limiterName: string, chain?: ChainCore | null, stripName?: string): void {
	// Processors are plain constructor functions over AudioWorkletProcessor (no `class` for a compiler to rewrite), with
	// `process` on the prototype, where every Chromium looks for it.
	type MeterState = { meter: ReturnType<SoundCore["makeMeter"]>; silence: Float32Array[]; pending: number[]; on: boolean; capturing: number; onBlock: (e: number, t: number, s: number) => void };
	type LimiterState = { limiter: ReturnType<SoundCore["makeLimiter"]>; silence: Float32Array[]; alive: boolean; since: number };
	type Node<S> = { port: MessagePort; gz: S };

	function meterProcessor(this: unknown) {
		var self = Reflect.construct(AudioWorkletProcessor, [], new.target as never) as unknown as Node<MeterState>;
		var pending: number[] = [];
		var state: MeterState = {
			meter: core.makeMeter(sampleRate, 2),
			silence: [new Float32Array(128), new Float32Array(128)],
			pending: pending,
			on: true,
			capturing: 0,
			onBlock: function (energy: number, truePeak: number, samplePeak: number) {
				pending.push(energy, truePeak, samplePeak);
			},
		};
		self.gz = state;
		self.port.onmessage = function (event: MessageEvent) {
			var data = event.data;
			if (data === "reset") {
				state.meter.reset();
				pending.length = 0;
				// answered: blocks posted before this are of the measure that was reset
				self.port.postMessage({ reset: true });
			} else if (data === "on") state.on = true;
			else if (data === "off") state.on = false;
			else if (data && typeof data.capture === "number") state.capturing = data.capture;
		};
		return self;
	}
	meterProcessor.prototype = Object.create(AudioWorkletProcessor.prototype);
	meterProcessor.prototype.constructor = meterProcessor;
	meterProcessor.prototype.process = function (this: Node<MeterState>, inputs: Float32Array[][]) {
		var state = this.gz;
		if (!state.on) return true;
		var input = inputs[0];
		// a bus nothing plays into gives no channels: the meter's time still runs (silence between clips)
		var live = !!input && input.length > 0 && input[0].length > 0;
		var frames = live ? input[0].length : 128;
		if (!live && state.silence[0].length !== frames) state.silence = [new Float32Array(frames), new Float32Array(frames)];
		var channels = live ? input : state.silence;
		state.meter.push(channels, 0, frames, state.onBlock);
		if (state.pending.length > 0) {
			this.port.postMessage({ blocks: Float64Array.from(state.pending) });
			state.pending.length = 0;
		}
		if (state.capturing > 0) {
			// the proofs' ear: the samples themselves, a block at a time
			var left = channels[0].slice(0);
			var right = (channels.length > 1 ? channels[1] : channels[0]).slice(0);
			this.port.postMessage({ capture: [left, right], frames: frames }, [left.buffer, right.buffer]);
			state.capturing -= frames;
		}
		return true;
	};
	registerProcessor(meterName, meterProcessor);

	function limiterProcessor(this: unknown, options: { processorOptions?: { ceilingDb?: number; lookaheadMs?: number; releaseMs?: number } }) {
		var self = Reflect.construct(AudioWorkletProcessor, [], new.target as never) as unknown as Node<LimiterState>;
		var o = (options && options.processorOptions) || {};
		var ceilingDb = typeof o.ceilingDb === "number" ? o.ceilingDb : -1;
		var lookaheadMs = typeof o.lookaheadMs === "number" ? o.lookaheadMs : 5;
		var releaseMs = typeof o.releaseMs === "number" ? o.releaseMs : 60;
		var state: LimiterState = {
			limiter: core.makeLimiter(sampleRate, 2, ceilingDb, lookaheadMs, releaseMs),
			silence: [new Float32Array(128), new Float32Array(128)],
			alive: true,
			since: 0,
		};
		self.gz = state;
		self.port.onmessage = function (event: MessageEvent) {
			var data = event.data;
			if (data === "stop") state.alive = false;
			else if (data && typeof data.ceilingDb === "number" && data.ceilingDb !== ceilingDb) {
				ceilingDb = data.ceilingDb;
				state.limiter = core.makeLimiter(sampleRate, 2, ceilingDb, lookaheadMs, releaseMs);
			}
		};
		return self;
	}
	limiterProcessor.prototype = Object.create(AudioWorkletProcessor.prototype);
	limiterProcessor.prototype.constructor = limiterProcessor;
	limiterProcessor.prototype.process = function (this: Node<LimiterState>, inputs: Float32Array[][], outputs: Float32Array[][]) {
		var state = this.gz;
		var output = outputs[0];
		if (!output || output.length === 0) return state.alive;
		var input = inputs[0];
		var frames = output[0].length;
		var live = !!input && input.length > 0 && input[0].length > 0;
		if (!live && state.silence[0].length !== frames) state.silence = [new Float32Array(frames), new Float32Array(frames)];
		state.limiter.process(live ? input : state.silence, output, 0, frames, 0);
		state.since += frames;
		if (state.since >= sampleRate / 10) {
			state.since = 0;
			this.port.postMessage({ minGain: state.limiter.stats().minGain });
		}
		return state.alive;
	};
	registerProcessor(limiterName, limiterProcessor);

	if (!chain || !stripName) return;
	var kernel = chain;
	// about 30 meter messages a second (STRIP_METER_HZ)
	var meterHz = 30;

	type StripState = { chain: ReturnType<ChainCore["makeChain"]>; origin: number | null; silenceL: Float32Array; silenceR: Float32Array; alive: boolean; since: number; every: number; probing: boolean; bins: number };

	function stripProcessor(this: unknown, options: { processorOptions?: { chain?: ChainSpec } }) {
		var self = Reflect.construct(AudioWorkletProcessor, [], new.target as never) as unknown as Node<StripState>;
		var o = (options && options.processorOptions) || {};
		var state: StripState = {
			chain: kernel.makeChain(sampleRate, o.chain && o.chain.inserts ? o.chain : { inserts: [] }),
			origin: null,
			silenceL: new Float32Array(128),
			silenceR: new Float32Array(128),
			alive: true,
			since: 0,
			every: Math.max(1, Math.round(sampleRate / meterHz)),
			probing: false,
			bins: kernel.spectrumBins,
		};
		self.gz = state;
		self.port.onmessage = function (event: MessageEvent) {
			var data = event.data;
			if (data === "stop") {
				state.alive = false;
				return;
			}
			if (!data || typeof data !== "object") return;
			if (data.chain && data.chain.inserts) state.chain.replace(data.chain);
			if ("origin" in data) state.origin = typeof data.origin === "number" && isFinite(data.origin) ? data.origin : null;
			if (data.set && typeof data.set.id === "string" && data.set.params) state.chain.set(data.set.id, data.set.params);
			if ("probe" in data) {
				var p = data.probe;
				if (p && typeof p.id === "string") {
					state.chain.probe(p.id, p.post === true || p.side === "post");
					state.probing = true;
				} else {
					state.chain.probe(null, false);
					state.probing = false;
				}
			}
		};
		return self;
	}
	stripProcessor.prototype = Object.create(AudioWorkletProcessor.prototype);
	stripProcessor.prototype.constructor = stripProcessor;
	stripProcessor.prototype.process = function (this: Node<StripState>, inputs: Float32Array[][], outputs: Float32Array[][]) {
		var state = this.gz;
		var output = outputs[0];
		if (!output || output.length === 0) return state.alive;
		var frames = output[0].length;
		var outL = output[0];
		var outR = output.length > 1 ? output[1] : output[0];
		var input = inputs[0];
		var live = !!input && input.length > 0 && input[0].length > 0;
		// the input is copied to the output and worked there (a mono input plays on both sides; none = silence, so tails ring on)
		if (live) {
			outL.set(input[0]);
			if (outR !== outL) outR.set(input.length > 1 ? input[1] : input[0]);
		} else {
			outL.fill(0);
			if (outR !== outL) outR.fill(0);
		}
		var right = outR;
		if (outR === outL) {
			// (an output of one channel: the chain still works two, the left is what is heard)
			if (state.silenceR.length !== frames) state.silenceR = new Float32Array(frames);
			state.silenceR.set(outL);
			right = state.silenceR;
		}
		if (state.origin !== null) state.chain.clock(currentFrame - state.origin);
		state.chain.process(outL, right, 0, frames);
		state.since += frames;
		if (state.since >= state.every) {
			state.since = 0;
			var m: ChainMeters = state.chain.meters();
			var message: StripMeterMessage = { peak: [m.peakL, m.peakR], rms: [m.rmsL, m.rmsR], gr: m.gr, level: m.level, corr: m.corr, latency: state.chain.latency() };
			if (state.probing) {
				var bins = new Float32Array(state.bins);
				if (state.chain.spectrum(bins)) {
					message.spectrum = bins;
					this.port.postMessage(message, [bins.buffer]);
					return state.alive;
				}
			}
			this.port.postMessage(message);
		}
		return state.alive;
	};
	registerProcessor(stripName, stripProcessor);
}

/** The module the audio thread loads: the three functions' own text, called once (one core for all of them). */
export function workletSource(): string {
	return `(function () {\n\tvar core = (${soundCore.toString()})();\n\t(${soundWorklet.toString()})(core, ${JSON.stringify(METER_PROCESSOR)}, ${JSON.stringify(LIMITER_PROCESSOR)}, (${chainCore.toString()})(core), ${JSON.stringify(STRIP_PROCESSOR)});\n})();\n`;
}

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();

/**
 * Loads the processors into a context, once. False when this device cannot (no worklets, the module refused): the
 * callers then go without — the bars keep working, the loudness numbers say they are not available.
 */
export function loadSoundWorklet(context: BaseAudioContext): Promise<boolean> {
	let pending = loaded.get(context);
	if (!pending) {
		pending = (async () => {
			if (!context.audioWorklet || typeof Blob === "undefined") return false;
			const url = URL.createObjectURL(new Blob([workletSource()], { type: "text/javascript" }));
			try {
				await context.audioWorklet.addModule(url);
				return true;
			} catch (error) {
				console.warn("Sound worklet failed to load:", error);
				return false;
			} finally {
				URL.revokeObjectURL(url);
			}
		})();
		loaded.set(context, pending);
	}
	return pending;
}

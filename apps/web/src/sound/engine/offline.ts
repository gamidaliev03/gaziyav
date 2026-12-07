// The export's mixer: the timeline's strips, buses and master inserts on the page, by the kernel the player's
// strips run (dsp/chain.ts) — so what is heard is what is exported. media/audio.ts calls it only when the timeline
// has mixer state (console/model.ts hasMixState); a timeline without it is mixed exactly as before.
//
// The signal follows console/model.ts: clips → inserts → (compensation) → fader → balance → master or a bus; sends
// after the inserts (pre) or after fader and balance (post); bus → inserts → (compensation) → fader → balance →
// master; master sum → master inserts. The master's fader and limiter come after this (sound/master.ts).
//
// DELAY COMPENSATION — the same rule as the player (core/managers/audio-manager.ts compensate): every track strip is
// lined up with the slowest track chain, every bus with the slowest bus chain, and the strips that play straight into
// the master wait as long as the buses do; the whole programme is then late by tracks + buses + master inserts, and
// is written back that much earlier: sample n of the export is sample n of the timeline.
//
// MEMORY — the timeline is worked a WINDOW at a time (30 s by default), outer loop over windows, inner over strips:
// a strip's clips are mixed into one scratch window, worked through its chain (whose state carries on into the next
// window) and added into the master's and the buses' windows. What is held is the output buffer, a scratch, the
// master's window and one per bus in use — whatever the length of the film. (05.11: an export that held a whole
// hour of every track at once ran the Mac out of memory; media/audio.ts records it.)
import { panMatrix } from "@/sounds/mix/pan";
import type { SceneTracks } from "@/timeline/types";
import { MASTER_STRIP, type ResolvedMix, type ResolvedStrip, resolveMix } from "../console/model";
import type { Chain, ChainCore } from "../dsp/chain";
import { kernel as pageKernel, pacer } from "../dsp/offline";

/** One clip's sound for the engine. */
export interface ConsoleSource {
	/** The strip it plays through: the open timeline's own track (sound/solo.ts ownTrackOf). */
	stripId: string;
	/** The output samples [start, end) it can sound in. */
	start: number;
	end: number;
	/** Adds its sound for output samples [from, to) into `left` / `right` at index n − from. */
	mix(left: Float32Array, right: Float32Array, from: number, to: number): void | Promise<void>;
	/** Its last window is mixed: let go of what it holds. */
	release?(): void;
}

export const CONSOLE_WINDOW_SECONDS = 30;

/** The delays of a mix at a rate, samples. */
export interface ConsolePlan {
	/** Each strip's own chain latency. */
	strips: Map<string, number>;
	buses: Map<string, number>;
	tracksMax: number;
	busesMax: number;
	master: number;
	/** tracksMax + busesMax + master. */
	total: number;
}

/** The compensation of a mix for the strips that sound (`stripIds`) and the buses they reach. */
export function planConsole(mix: ResolvedMix, stripIds: Iterable<string>, rate: number, kernel: ChainCore = pageKernel()): ConsolePlan {
	const strips = new Map<string, number>();
	const reached = new Set<string>();
	let tracksMax = 0;
	for (const id of stripIds) {
		const strip = mix.strips.get(id);
		const latency = strip && strip.chain.inserts.length ? kernel.latency(strip.chain, rate) : 0;
		strips.set(id, latency);
		if (latency > tracksMax) tracksMax = latency;
		if (strip) {
			if (strip.out !== MASTER_STRIP) reached.add(strip.out);
			for (const send of strip.sends) reached.add(send.bus);
		}
	}
	const buses = new Map<string, number>();
	let busesMax = 0;
	for (const bus of mix.buses) {
		if (!reached.has(bus.id)) continue;
		const latency = bus.chain.inserts.length ? kernel.latency(bus.chain, rate) : 0;
		buses.set(bus.id, latency);
		if (latency > busesMax) busesMax = latency;
	}
	const master = mix.master.inserts.length ? kernel.latency(mix.master, rate) : 0;
	return { strips, buses, tracksMax, busesMax, master, total: tracksMax + busesMax + master };
}

/** A stereo delay line of a fixed length that carries over from window to window. */
function stereoDelay(length: number) {
	const n = Math.max(0, Math.round(length));
	const l = new Float32Array(Math.max(1, n));
	const r = new Float32Array(Math.max(1, n));
	let at = 0;
	return {
		length: n,
		process(left: Float32Array, right: Float32Array, count: number) {
			if (n === 0) return;
			for (let i = 0; i < count; i++) {
				const dl = l[at];
				const dr = r[at];
				l[at] = left[i];
				r[at] = right[i];
				left[i] = dl;
				right[i] = dr;
				at++;
				if (at === n) at = 0;
			}
		},
	};
}

/** × gain, then the balance's 2×2 matrix (sounds/mix/pan.ts, as the player's pan stage), in place. */
function faderAndBalance(left: Float32Array, right: Float32Array, count: number, gain: number, pan: number) {
	if (gain === 1 && pan === 0) return;
	const m = panMatrix(pan);
	for (let i = 0; i < count; i++) {
		const l = left[i];
		const r = right[i];
		left[i] = (m.ll * l + m.lr * r) * gain;
		right[i] = (m.rl * l + m.rr * r) * gain;
	}
}

function addInto(targetL: Float32Array, targetR: Float32Array, left: Float32Array, right: Float32Array, count: number, gain = 1) {
	if (gain === 0) return;
	if (gain === 1) {
		for (let i = 0; i < count; i++) {
			targetL[i] += left[i];
			targetR[i] += right[i];
		}
		return;
	}
	for (let i = 0; i < count; i++) {
		targetL[i] += left[i] * gain;
		targetR[i] += right[i] * gain;
	}
}

interface StripRun {
	id: string;
	/** null = the plain strips (no mix of their own), summed as one. */
	strip: ResolvedStrip | null;
	sources: ConsoleSource[];
	chain: Chain | null;
	align: ReturnType<typeof stereoDelay>;
}

/**
 * The console's mix of `sources` into `output` (two channels of the export's length, written — not added — from
 * sample 0), before the master's fader and limiter. Returns the programme's delay that was taken out.
 */
export async function renderConsoleMix({
	tracks,
	sources,
	output,
	sampleRate,
	windowSeconds = CONSOLE_WINDOW_SECONDS,
	signal,
	kernel = pageKernel(),
}: {
	tracks: SceneTracks;
	sources: readonly ConsoleSource[];
	output: [Float32Array, Float32Array];
	sampleRate: number;
	windowSeconds?: number;
	signal?: AbortSignal;
	kernel?: ChainCore;
}): Promise<{ latency: number }> {
	const length = output[0].length;
	const mix = resolveMix(tracks);
	// the strips that sound, in the order their first clip came
	const byStrip = new Map<string, ConsoleSource[]>();
	for (const source of sources) {
		const list = byStrip.get(source.stripId);
		if (list) list.push(source);
		else byStrip.set(source.stripId, [source]);
	}
	const plan = planConsole(mix, byStrip.keys(), sampleRate, kernel);
	const runs: StripRun[] = [];
	const plain: ConsoleSource[] = [];
	for (const [id, list] of byStrip) {
		const strip = mix.strips.get(id) ?? null;
		if (!strip) {
			plain.push(...list);
			continue;
		}
		const chain = strip.chain.inserts.length ? kernel.makeChain(sampleRate, strip.chain) : null;
		const own = chain ? chain.latency() : 0;
		runs.push({ id, strip, sources: list, chain, align: stereoDelay(plan.tracksMax - own) });
	}
	if (plain.length) runs.push({ id: "", strip: null, sources: plain, chain: null, align: stereoDelay(plan.tracksMax) });

	const windowLength = Math.max(1, Math.round(windowSeconds * sampleRate));
	const scratchL = new Float32Array(windowLength);
	const scratchR = new Float32Array(windowLength);
	const dryL = new Float32Array(windowLength);
	const dryR = new Float32Array(windowLength);
	const direct = stereoDelay(plan.busesMax);
	const buses = mix.buses
		.filter((bus) => plan.buses.has(bus.id))
		.map((bus) => {
			const chain = bus.chain.inserts.length ? kernel.makeChain(sampleRate, bus.chain) : null;
			return { bus, chain, align: stereoDelay(plan.busesMax - (chain ? chain.latency() : 0)), left: new Float32Array(windowLength), right: new Float32Array(windowLength) };
		});
	const busById = new Map(buses.map((entry) => [entry.bus.id, entry]));
	const master = mix.master.inserts.length ? kernel.makeChain(sampleRate, mix.master) : null;
	const total = plan.total;
	const pace = pacer(signal);
	const released = new Set<ConsoleSource>();

	try {
		for (let w0 = 0; w0 < length + total; w0 += windowLength) {
			const w1 = Math.min(length + total, w0 + windowLength);
			const n = w1 - w0;
			const heardTo = Math.min(w1, length);
			dryL.fill(0, 0, n);
			dryR.fill(0, 0, n);
			for (const entry of buses) {
				entry.left.fill(0, 0, n);
				entry.right.fill(0, 0, n);
			}
			for (const run of runs) {
				scratchL.fill(0, 0, n);
				scratchR.fill(0, 0, n);
				if (w0 < length) {
					for (const source of run.sources) {
						if (source.start >= heardTo || source.end <= w0) continue;
						await source.mix(scratchL, scratchR, w0, heardTo);
					}
				}
				run.chain?.process(scratchL, scratchR, 0, n);
				run.align.process(scratchL, scratchR, n);
				const strip = run.strip;
				if (!strip) {
					addInto(dryL, dryR, scratchL, scratchR, n);
				} else {
					for (const send of strip.sends) {
						const target = send.pre ? busById.get(send.bus) : undefined;
						if (target) addInto(target.left, target.right, scratchL, scratchR, n, send.gain);
					}
					faderAndBalance(scratchL, scratchR, n, strip.gain, strip.pan);
					for (const send of strip.sends) {
						const target = send.pre ? undefined : busById.get(send.bus);
						if (target) addInto(target.left, target.right, scratchL, scratchR, n, send.gain);
					}
					const out = strip.out === MASTER_STRIP ? null : busById.get(strip.out);
					if (out) addInto(out.left, out.right, scratchL, scratchR, n);
					else addInto(dryL, dryR, scratchL, scratchR, n);
				}
				for (const source of run.sources) {
					if (source.end <= w1 && !released.has(source)) {
						released.add(source);
						source.release?.();
					}
				}
				await pace();
			}
			// the strips that play straight into the master wait as long as the slowest bus
			direct.process(dryL, dryR, n);
			for (const entry of buses) {
				entry.chain?.process(entry.left, entry.right, 0, n);
				entry.align.process(entry.left, entry.right, n);
				faderAndBalance(entry.left, entry.right, n, entry.bus.gain, entry.bus.pan);
				addInto(dryL, dryR, entry.left, entry.right, n, entry.bus.muted ? 0 : 1);
			}
			master?.process(dryL, dryR, 0, n);
			// written back by the programme's delay
			const [outL, outR] = output;
			for (let i = 0; i < n; i++) {
				const at = w0 + i - total;
				if (at < 0 || at >= length) continue;
				outL[at] = dryL[i];
				outR[at] = dryR[i];
			}
			await pace();
		}
	} finally {
		for (const source of sources) if (!released.has(source)) source.release?.();
	}
	return { latency: total };
}

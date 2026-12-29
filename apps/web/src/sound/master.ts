// The master of a timeline: one fader and one true-peak limiter that the whole mix goes through last — in the
// player (core/managers/audio-manager.ts) and in the export (media/audio.ts) alike, by the same arithmetic
// (dsp/core.ts). It is kept on the timeline's main track (`tracks.main.master`): saved with the project, copied with
// the timeline, and changed like any other edit — one ⌘Z. No master = the mix as it is, exactly as before.
//
// The mixer (sound/console/model.ts) keeps two more things on the master: its own processors (`inserts`, worked
// BEFORE the fader and the limiter) and the timeline's buses (`buses`). They ride along here untouched: setting the
// fader or the limiter (withMaster: «Bring to target», «Balance the mix», Reset) never takes them away.
import type { MasterMix, SceneTracks } from "@/timeline";
import { cleanBuses, cleanInserts } from "./console/model";
import { applyMasterInPlace } from "./dsp/offline";

export type { MasterMix };

export const MASTER_DB_MIN = -60;
export const MASTER_DB_MAX = 24;
/** Where a limiter holds the peaks unless a target says otherwise: −1 dBTP (Spotify, Apple Podcasts, EBU R 128). */
export const TRUE_PEAK_CEILING_DB = -1;

export const NO_MASTER: MasterMix = Object.freeze({ gainDb: 0 });

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * A stored master made safe to use (old or hand-edited projects): numbers in range (hundredths of a dB for the
 * fader, tenths for the ceiling), the mixer's inserts and buses cleaned by their own rules and kept only when there
 * are any.
 */
export function cleanMaster(raw: unknown): MasterMix {
	const m = (raw ?? {}) as Partial<MasterMix>;
	const gainDb = typeof m.gainDb === "number" && Number.isFinite(m.gainDb) ? clamp(Math.round(m.gainDb * 100) / 100, MASTER_DB_MIN, MASTER_DB_MAX) : 0;
	const ceilingDb = typeof m.ceilingDb === "number" && Number.isFinite(m.ceilingDb) ? clamp(tenth(m.ceilingDb), -12, 0) : undefined;
	const out: MasterMix = ceilingDb === undefined ? { gainDb } : { gainDb, ceilingDb };
	const inserts = cleanInserts(m.inserts);
	if (inserts.length) out.inserts = inserts;
	const buses = cleanBuses(m.buses);
	if (buses.length) out.buses = buses;
	return out;
}

const cleaned = new WeakMap<object, { of: MasterMix; master: MasterMix }>();

/** The master of these tracks (the mix as it is when none was set). The same stored master gives the same object. */
export function masterOf(tracks: SceneTracks | null | undefined): MasterMix {
	const stored = tracks?.main?.master;
	if (!stored || typeof stored !== "object") return NO_MASTER;
	const hit = cleaned.get(stored);
	// (a stored master is never written in place; should one be, its fields no longer match and it is cleaned again)
	if (hit && hit.of.gainDb === stored.gainDb && hit.of.ceilingDb === stored.ceilingDb && hit.of.inserts === stored.inserts && hit.of.buses === stored.buses) return hit.master;
	const master = cleanMaster(stored);
	cleaned.set(stored, { of: { ...stored }, master });
	return master;
}

const sameList = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** Nothing is stored: no fader, no limiter, no inserts, no buses. */
export const isNoMaster = (m: MasterMix) => m.gainDb === 0 && m.ceilingDb === undefined && !m.inserts?.length && !m.buses?.length;
/** The master's last stage does nothing: the fader is at 0 and there is no limiter (its inserts and buses apart). */
export const isPlainMaster = (m: MasterMix) => m.gainDb === 0 && m.ceilingDb === undefined;
export const sameMaster = (a: MasterMix, b: MasterMix) => a.gainDb === b.gainDb && a.ceilingDb === b.ceilingDb && sameList(a.inserts, b.inserts) && sameList(a.buses, b.buses);

/**
 * The tracks with this master (the field is taken away again when it says nothing). The fader and the limiter are
 * as asked; the mixer's inserts and buses stay as they are unless `master` names them (an empty list takes them away).
 */
export function withMaster(tracks: SceneTracks, master: MasterMix): SceneTracks {
	const stored = masterOf(tracks);
	const next = cleanMaster({ ...master, inserts: master.inserts ?? stored.inserts, buses: master.buses ?? stored.buses });
	if (sameMaster(next, stored)) return tracks;
	const { master: _old, ...main } = tracks.main;
	return { ...tracks, main: isNoMaster(next) ? (main as SceneTracks["main"]) : { ...main, master: next } };
}

/** The export's side: the master's fader and limiter on the finished mix, in place. Nothing to do without them. */
export async function applyMasterToBuffer({ buffer, tracks, signal }: { buffer: AudioBuffer; tracks: SceneTracks; signal?: AbortSignal }): Promise<void> {
	const checkAbort = () => {
		if (!signal?.aborted) return;
		if (signal.reason instanceof Error && signal.reason.name === "AbortError") throw signal.reason;
		throw new DOMException("Audio mix cancelled", "AbortError");
	};
	checkAbort();
	const master = masterOf(tracks);
	if (isPlainMaster(master)) return;
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
	try {
		// Offline DSP already cooperatively checks cancellation between its processing blocks.
		await applyMasterInPlace({ channels, sampleRate: buffer.sampleRate, gainDb: master.gainDb, limiterCeilingDb: master.ceilingDb ?? null, signal });
	} catch (error) {
		// Translate the measurement layer's cancellation to the export audio contract.
		checkAbort();
		throw error;
	}
	checkAbort();
}

// The mixer as project data. A track's strip is `track.mix` (fader, balance, inserts, sends, output); the master's
// processors and the buses are `tracks.main.master.inserts` / `.buses`. Everything lives inside the timeline's tracks,
// so it is saved, copied with the timeline and undone like any other edit (sound/actions.ts commitTracks: one ⌘Z).
// Absent = as mixed: a project that never opened the mixer stores nothing and sounds exactly as before.
//
// RULES both sound paths (the player's graph and the export's mix) follow — `resolveMix` gives them resolved:
//   · a strip: the track's clips (their own level, pan, fades as before) → inserts in order → fader → balance →
//     its output: the master, or a bus (`out`). The bottom of the fader (STRIP_DB_MIN) is silence;
//   · a send takes the strip's sound after its inserts — before the fader («pre») or after fader and balance — into
//     a bus at the send's level;
//   · a bus: everything sent or routed to it → its inserts → fader → balance → the master. Buses do not feed buses.
//     The Reverb and Delay buses always exist (not stored until changed); more buses are added by hand;
//   · the master: tracks and buses summed → the master's inserts → its fader → its limiter (sound/master.ts);
//   · the strips are the OPEN timeline's own tracks: a track a compound clip expands into plays through the strip of
//     the track that clip sits on (sound/solo.ts ownTrackOf).
//
// Pure: no editor, no audio. Every `with…` returns the SAME tracks when nothing would change (no empty undo step).
import type { AudioTrack, MasterMix, MixBus, MixInsert, MixSend, SceneTracks, TimelineTrack, TrackMix, VideoTrack } from "@/timeline/types";
import type { ChainInsertSpec, ChainSpec } from "../dsp/chain";
import { cleanParams, defaultParams, isProcessor, kernelValue, paramOf, resolveParams } from "./registry";

export type { MixBus, MixInsert, MixSend, TrackMix };

/** The master's strip id (track strips go by the track's id, bus strips by the bus's). */
export const MASTER_STRIP = "master";
export const REVERB_BUS = "bus-reverb";
export const DELAY_BUS = "bus-delay";
export const MAX_INSERTS = 8;
/** Buses in all, the Reverb and Delay ones included. */
export const MAX_BUSES = 8;
export const STRIP_DB_MIN = -60;
export const STRIP_DB_MAX = 12;
export const SEND_DB_MIN = -60;
export const SEND_DB_MAX = 12;
/** A send that was just added. */
export const SEND_DEFAULT_DB = -12;

export const NO_MIX: TrackMix = Object.freeze({});
export const NO_CHAIN: ChainSpec = Object.freeze({ inserts: Object.freeze([]) as unknown as ChainInsertSpec[] });

type SoundTrack = VideoTrack | AudioTrack;
export type StripKind = "track" | "bus" | "master";

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const hundredth = (value: number) => Math.round(value * 100) / 100;
const tenth = (value: number) => Math.round(value * 10) / 10;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const list = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const hasSound = (track: TimelineTrack | null | undefined): track is SoundTrack => !!track && (track.type === "audio" || track.type === "video");

/** A fader's or a send's level as a plain gain: the bottom of the range is silence. */
export const gainOf = (db: number) => (db <= STRIP_DB_MIN ? 0 : 10 ** (db / 20));

// ── cleaning what is stored ──

const freshId = (type: string, taken: ReadonlySet<string>): string => {
	for (let n = 1; ; n++) if (!taken.has(`${type}-${n}`)) return `${type}-${n}`;
};

/**
 * Stored inserts made safe: known processors only, each with an id of its own, settings inside their ranges
 * (registry.ts), at most MAX_INSERTS. A switched-on insert has no `on` field.
 */
export function cleanInserts(raw: unknown): MixInsert[] {
	if (!Array.isArray(raw)) return [];
	const out: MixInsert[] = [];
	const taken = new Set<string>();
	for (const item of raw) {
		if (out.length >= MAX_INSERTS) break;
		if (!item || typeof item !== "object") continue;
		const { id, type, on, params } = item as Partial<MixInsert>;
		if (!isProcessor(type)) continue;
		let name = typeof id === "string" ? id.trim().slice(0, 64) : "";
		if (!name || taken.has(name)) name = freshId(type, taken);
		taken.add(name);
		const settings = cleanParams(type, params);
		out.push(on === false ? { id: name, type, on: false, params: settings } : { id: name, type, params: settings });
	}
	return out;
}

function cleanSends(raw: unknown): MixSend[] {
	if (!Array.isArray(raw)) return [];
	const out: MixSend[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const { bus, db, pre } = item as Partial<MixSend>;
		if (typeof bus !== "string" || !bus || bus === MASTER_STRIP) continue;
		const send: MixSend = { bus, db: finite(db) ? clamp(tenth(db), SEND_DB_MIN, SEND_DB_MAX) : SEND_DEFAULT_DB };
		if (pre === true) send.pre = true;
		// one send a bus: the later line wins, in the first one's place
		const at = out.findIndex((other) => other.bus === bus);
		if (at >= 0) out[at] = send;
		else if (out.length < MAX_BUSES) out.push(send);
	}
	return out;
}

export const isEmptyMix = (mix: TrackMix | null | undefined) => !mix || (mix.gainDb === undefined && mix.pan === undefined && !mix.inserts?.length && !mix.sends?.length && mix.out === undefined);

/** A stored strip made safe (old or hand-edited projects). Only what says something is kept; nothing = NO_MIX. */
export function cleanMix(raw: unknown): TrackMix {
	if (!raw || typeof raw !== "object") return NO_MIX;
	const m = raw as Partial<TrackMix>;
	const out: TrackMix = {};
	const gainDb = finite(m.gainDb) ? clamp(hundredth(m.gainDb), STRIP_DB_MIN, STRIP_DB_MAX) : 0;
	if (gainDb !== 0) out.gainDb = gainDb;
	const pan = finite(m.pan) ? clamp(Math.round(m.pan), -100, 100) : 0;
	if (pan !== 0) out.pan = pan;
	const inserts = cleanInserts(m.inserts);
	if (inserts.length) out.inserts = inserts;
	const sends = cleanSends(m.sends);
	if (sends.length) out.sends = sends;
	if (typeof m.out === "string" && m.out && m.out !== MASTER_STRIP) out.out = m.out;
	return isEmptyMix(out) ? NO_MIX : out;
}

const BUS_KINDS: ReadonlyArray<MixBus["kind"]> = ["reverb", "delay", "group"];
/** English, shown through t(); a bus added by hand is «Bus 1», «Reverb 2» … until it is renamed. */
const BUS_NAMES: Record<MixBus["kind"], string> = { reverb: "Reverb", delay: "Delay", group: "Bus" };

const auxBus = (id: string, kind: "reverb" | "delay"): MixBus =>
	Object.freeze({
		id,
		name: BUS_NAMES[kind],
		kind,
		gainDb: 0,
		// on a bus the processor is all effect: the dry sound is on the strips that send to it
		inserts: [{ id: `${id}-1`, type: kind, params: { ...defaultParams(kind), mix: 100 } }],
	});
/** The buses every timeline has without storing them. */
export const DEFAULT_BUSES: readonly MixBus[] = Object.freeze([auxBus(REVERB_BUS, "reverb"), auxBus(DELAY_BUS, "delay")]);
const defaultBus = (id: string) => DEFAULT_BUSES.find((bus) => bus.id === id) ?? null;
export const isDefaultBus = (id: string) => defaultBus(id) !== null;

function cleanBus(raw: unknown): MixBus | null {
	if (!raw || typeof raw !== "object") return null;
	const b = raw as Partial<MixBus>;
	if (typeof b.id !== "string" || !b.id.trim() || b.id === MASTER_STRIP) return null;
	const id = b.id.trim().slice(0, 64);
	const fixed = defaultBus(id);
	const kind = fixed ? fixed.kind : BUS_KINDS.includes(b.kind as MixBus["kind"]) ? (b.kind as MixBus["kind"]) : "group";
	const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 40) : (fixed?.name ?? BUS_NAMES[kind]);
	// (always built in this order, so equal buses are equal text)
	const bus: MixBus = { id, name, kind, gainDb: finite(b.gainDb) ? clamp(hundredth(b.gainDb), STRIP_DB_MIN, STRIP_DB_MAX) : 0, inserts: cleanInserts(b.inserts) };
	const pan = finite(b.pan) ? clamp(Math.round(b.pan), -100, 100) : 0;
	if (pan !== 0) bus.pan = pan;
	if (b.muted === true) bus.muted = true;
	return bus;
}

/**
 * Stored buses made safe: one of each id, at most MAX_BUSES with the two that always exist, and a Reverb or Delay
 * bus that is exactly its default is not kept (it says nothing).
 */
export function cleanBuses(raw: unknown): MixBus[] {
	if (!Array.isArray(raw)) return [];
	const out: MixBus[] = [];
	let own = 0;
	for (const item of raw) {
		const bus = cleanBus(item);
		if (!bus || out.some((other) => other.id === bus.id)) continue;
		const fixed = defaultBus(bus.id);
		if (fixed) {
			if (!same(bus, fixed)) out.push(bus);
			continue;
		}
		if (own >= MAX_BUSES - DEFAULT_BUSES.length) continue;
		own++;
		out.push(bus);
	}
	return out;
}

// ── reading ──

const mixCache = new WeakMap<object, TrackMix>();

/** A track's strip, safe to use (NO_MIX for a track without one, and for tracks that make no sound). */
export function mixOf(track: TimelineTrack | null | undefined): TrackMix {
	if (!hasSound(track)) return NO_MIX;
	const stored = track.mix;
	if (!stored || typeof stored !== "object") return NO_MIX;
	let clean = mixCache.get(stored);
	if (!clean) {
		clean = cleanMix(stored);
		mixCache.set(stored, clean);
	}
	return clean;
}

export const findTrack = (tracks: SceneTracks | null | undefined, trackId: string): TimelineTrack | null => (tracks ? (list(tracks).find((track) => track.id === trackId) ?? null) : null);
/** The strip of a track by its id. */
export const trackMixOf = (tracks: SceneTracks | null | undefined, trackId: string): TrackMix => mixOf(findTrack(tracks, trackId));

const insertCache = new WeakMap<object, MixInsert[]>();
const NO_INSERTS: readonly MixInsert[] = Object.freeze([]);

/** The master's own processors (before its fader and limiter). */
export function masterInsertsOf(tracks: SceneTracks | null | undefined): readonly MixInsert[] {
	const stored = tracks?.main?.master?.inserts;
	if (!stored || !Array.isArray(stored) || stored.length === 0) return NO_INSERTS;
	let clean = insertCache.get(stored);
	if (!clean) {
		clean = cleanInserts(stored);
		insertCache.set(stored, clean);
	}
	return clean;
}

const busCache = new WeakMap<object, readonly MixBus[]>();

/** Every bus of the timeline, in strip order: Reverb, Delay (as stored, or their defaults), then the added ones. */
export function busesOf(tracks: SceneTracks | null | undefined): readonly MixBus[] {
	const stored = tracks?.main?.master?.buses;
	if (!stored || !Array.isArray(stored) || stored.length === 0) return DEFAULT_BUSES;
	let all = busCache.get(stored);
	if (!all) {
		const clean = cleanBuses(stored);
		all = [...DEFAULT_BUSES.map((fixed) => clean.find((bus) => bus.id === fixed.id) ?? fixed), ...clean.filter((bus) => !isDefaultBus(bus.id))];
		busCache.set(stored, all);
	}
	return all;
}

export const busOf = (tracks: SceneTracks | null | undefined, busId: string): MixBus | null => busesOf(tracks).find((bus) => bus.id === busId) ?? null;

/** What a strip id names in these tracks. */
export function stripKind(tracks: SceneTracks | null | undefined, stripId: string): StripKind | null {
	if (stripId === MASTER_STRIP) return "master";
	if (busOf(tracks, stripId)) return "bus";
	return hasSound(findTrack(tracks, stripId)) ? "track" : null;
}

/** The inserts of any strip: a track's, a bus's, the master's. */
export function insertsOf(tracks: SceneTracks | null | undefined, stripId: string): readonly MixInsert[] {
	if (stripId === MASTER_STRIP) return masterInsertsOf(tracks);
	const bus = busOf(tracks, stripId);
	if (bus) return bus.inserts;
	return trackMixOf(tracks, stripId).inserts ?? NO_INSERTS;
}

export const insertOf = (tracks: SceneTracks | null | undefined, stripId: string, insertId: string): MixInsert | null => insertsOf(tracks, stripId).find((insert) => insert.id === insertId) ?? null;

/** Is anything of the mixer heard in these tracks? False = the sound paths run exactly as they did before the mixer. */
export function hasMixState(tracks: SceneTracks | null | undefined): boolean {
	if (!tracks) return false;
	if (masterInsertsOf(tracks).length > 0) return true;
	// (a bus is heard only through a strip that sends or plays into it: that strip then has a mix)
	for (const track of list(tracks)) if (!isEmptyMix(mixOf(track))) return true;
	return false;
}

// ── writing ──

function mapTrack(tracks: SceneTracks, trackId: string, change: (track: SoundTrack) => SoundTrack): SceneTracks {
	if (tracks.main.id === trackId) {
		const next = change(tracks.main);
		return next === tracks.main ? tracks : { ...tracks, main: next as VideoTrack };
	}
	const overlayAt = tracks.overlay.findIndex((track) => track.id === trackId);
	if (overlayAt >= 0) {
		const track = tracks.overlay[overlayAt];
		if (!hasSound(track)) return tracks;
		const next = change(track);
		if (next === track) return tracks;
		const overlay = [...tracks.overlay];
		overlay[overlayAt] = next as VideoTrack;
		return { ...tracks, overlay };
	}
	const audioAt = tracks.audio.findIndex((track) => track.id === trackId);
	if (audioAt < 0) return tracks;
	const next = change(tracks.audio[audioAt]);
	if (next === tracks.audio[audioAt]) return tracks;
	const audio = [...tracks.audio];
	audio[audioAt] = next as AudioTrack;
	return { ...tracks, audio };
}

/**
 * The tracks with a track's strip changed: a patch laid over what it has (a field given as undefined goes back to
 * its default), or a function of the present strip. The `mix` field is taken away again when it says nothing.
 */
export function withTrackMix(tracks: SceneTracks, trackId: string, patch: Partial<TrackMix> | ((mix: TrackMix) => TrackMix)): SceneTracks {
	return mapTrack(tracks, trackId, (track) => {
		const now = mixOf(track);
		const next = cleanMix(typeof patch === "function" ? patch(now) : { ...now, ...patch });
		if (same(now, next)) return track;
		const { mix: _old, ...rest } = track;
		return (isEmptyMix(next) ? rest : { ...rest, mix: next }) as SoundTrack;
	});
}

/** The master's chain and buses written beside its fader and limiter (which are left exactly as stored). */
function withMasterFields(tracks: SceneTracks, fields: { inserts?: readonly MixInsert[]; buses?: readonly MixBus[] }): SceneTracks {
	const stored = tracks.main.master as Partial<MasterMix> | undefined;
	const wasInserts = cleanInserts(stored?.inserts);
	const wasBuses = cleanBuses(stored?.buses);
	const inserts = fields.inserts !== undefined ? cleanInserts(fields.inserts) : wasInserts;
	const buses = fields.buses !== undefined ? cleanBuses(fields.buses) : wasBuses;
	if (same(inserts, wasInserts) && same(buses, wasBuses)) return tracks;
	const gainDb = stored?.gainDb;
	const ceilingDb = stored?.ceilingDb;
	const next: MasterMix = { gainDb: finite(gainDb) ? gainDb : 0 };
	if (finite(ceilingDb)) next.ceilingDb = ceilingDb;
	if (inserts.length) next.inserts = inserts;
	if (buses.length) next.buses = buses;
	const { master: _old, ...main } = tracks.main;
	const nothing = next.gainDb === 0 && next.ceilingDb === undefined && !inserts.length && !buses.length;
	return { ...tracks, main: (nothing ? main : { ...main, master: next }) as VideoTrack };
}

/** The tracks with a strip's whole chain replaced (a track's, a bus's or the master's). */
export function withInserts(tracks: SceneTracks, stripId: string, inserts: readonly MixInsert[]): SceneTracks {
	const next = cleanInserts(inserts);
	if (same(next, insertsOf(tracks, stripId))) return tracks;
	if (stripId === MASTER_STRIP) return withMasterFields(tracks, { inserts: next });
	const bus = busOf(tracks, stripId);
	if (bus) return withBus(tracks, { ...bus, inserts: next });
	return withTrackMix(tracks, stripId, { inserts: next });
}

/** Every insert id in use anywhere in the timeline. */
function insertIds(tracks: SceneTracks | null | undefined): Set<string> {
	const taken = new Set<string>();
	if (!tracks) return taken;
	for (const track of list(tracks)) for (const insert of mixOf(track).inserts ?? []) taken.add(insert.id);
	for (const insert of masterInsertsOf(tracks)) taken.add(insert.id);
	for (const bus of busesOf(tracks)) for (const insert of bus.inserts) taken.add(insert.id);
	return taken;
}

/**
 * A new insert of a processor, every setting written out at its default (so a later change of the defaults never
 * changes a saved project), with `params` laid over them and an id no other insert of the timeline has («eq-1»).
 * Null for a processor that does not exist.
 */
export function newInsert(tracks: SceneTracks | null | undefined, type: string, params?: Record<string, unknown>): MixInsert | null {
	if (!isProcessor(type)) return null;
	return { id: freshId(type, insertIds(tracks)), type, params: { ...defaultParams(type), ...cleanParams(type, params) } };
}

/** Copies of inserts under ids of their own (a chain pasted onto another strip). */
export function copiedInserts(tracks: SceneTracks | null | undefined, inserts: readonly MixInsert[]): MixInsert[] {
	const taken = insertIds(tracks);
	return cleanInserts(inserts).map((insert) => {
		const id = freshId(insert.type, taken);
		taken.add(id);
		return { ...insert, id, params: { ...insert.params } };
	});
}

/** The tracks with an insert put on a strip at `at` (the end when left out). Refused (same tracks) on a full strip. */
export function withInsert(tracks: SceneTracks, stripId: string, insert: MixInsert, at?: number): SceneTracks {
	if (!isProcessor(insert?.type) || !stripKind(tracks, stripId)) return tracks;
	const now = insertsOf(tracks, stripId);
	if (now.length >= MAX_INSERTS) return tracks;
	const taken = insertIds(tracks);
	const added: MixInsert = { ...insert, id: insert.id && !taken.has(insert.id) ? insert.id : freshId(insert.type, taken) };
	const index = at === undefined || !Number.isFinite(at) ? now.length : clamp(Math.round(at), 0, now.length);
	return withInserts(tracks, stripId, [...now.slice(0, index), added, ...now.slice(index)]);
}

export function withoutInsert(tracks: SceneTracks, stripId: string, insertId: string): SceneTracks {
	const now = insertsOf(tracks, stripId);
	return now.some((insert) => insert.id === insertId) ? withInserts(tracks, stripId, now.filter((insert) => insert.id !== insertId)) : tracks;
}

/** The tracks with an insert moved to place `to` of its strip's chain (0 = first). */
export function movedInsert(tracks: SceneTracks, stripId: string, insertId: string, to: number): SceneTracks {
	const now = insertsOf(tracks, stripId);
	const from = now.findIndex((insert) => insert.id === insertId);
	if (from < 0 || !Number.isFinite(to)) return tracks;
	const index = clamp(Math.round(to), 0, now.length - 1);
	if (index === from) return tracks;
	const next = now.filter((insert) => insert.id !== insertId);
	next.splice(index, 0, now[from]);
	return withInserts(tracks, stripId, next);
}

/** The tracks with some settings of an insert changed (unknown keys and unusable values are left out). */
export function withInsertParams(tracks: SceneTracks, stripId: string, insertId: string, patch: Record<string, unknown>): SceneTracks {
	const now = insertsOf(tracks, stripId);
	if (!now.some((insert) => insert.id === insertId)) return tracks;
	return withInserts(
		tracks,
		stripId,
		now.map((insert) => (insert.id === insertId ? { ...insert, params: { ...insert.params, ...cleanParams(insert.type, patch) } } : insert)),
	);
}

/** The tracks with an insert switched on or off (bypass). */
export function withInsertOn(tracks: SceneTracks, stripId: string, insertId: string, on: boolean): SceneTracks {
	const now = insertsOf(tracks, stripId);
	if (!now.some((insert) => insert.id === insertId)) return tracks;
	return withInserts(
		tracks,
		stripId,
		now.map((insert) => {
			if (insert.id !== insertId) return insert;
			const { on: _was, ...rest } = insert;
			return on ? rest : { ...rest, on: false };
		}),
	);
}

/**
 * The tracks with a track's send to a bus set: its level and / or where it is taken (a new send starts at
 * SEND_DEFAULT_DB, after the fader); `null` takes the send away. A bus that does not exist is refused.
 */
export function withSend(tracks: SceneTracks, trackId: string, busId: string, send: { db?: number; pre?: boolean } | null): SceneTracks {
	if (send !== null && !busOf(tracks, busId)) return tracks;
	return withTrackMix(tracks, trackId, (mix) => {
		const sends = mix.sends ?? [];
		const now = sends.find((other) => other.bus === busId);
		if (send === null) return { ...mix, sends: sends.filter((other) => other.bus !== busId) };
		const next: MixSend = { bus: busId, db: send.db ?? now?.db ?? SEND_DEFAULT_DB, pre: send.pre ?? now?.pre };
		return { ...mix, sends: now ? sends.map((other) => (other.bus === busId ? next : other)) : [...sends, next] };
	});
}

/** The tracks with a bus added, or replaced when its id is there already. Refused when the buses are full. */
export function withBus(tracks: SceneTracks, bus: MixBus): SceneTracks {
	const clean = cleanBus(bus);
	if (!clean) return tracks;
	const all = busesOf(tracks);
	const at = all.findIndex((other) => other.id === clean.id);
	if (at < 0 && all.length >= MAX_BUSES) return tracks;
	if (at >= 0 && same(all[at], clean)) return tracks;
	return withMasterFields(tracks, { buses: at >= 0 ? all.map((other, index) => (index === at ? clean : other)) : [...all, clean] });
}

/**
 * The tracks without a bus: an added bus goes, with every send to it, and the tracks that played into it play into
 * the master again. The Reverb and Delay buses cannot go: they return to their defaults (the sends to them stay).
 */
export function withoutBus(tracks: SceneTracks, busId: string): SceneTracks {
	const all = busesOf(tracks);
	if (!all.some((bus) => bus.id === busId)) return tracks;
	let next = withMasterFields(tracks, { buses: all.filter((bus) => bus.id !== busId) });
	if (isDefaultBus(busId)) return next;
	for (const track of list(next)) {
		const mix = mixOf(track);
		if (mix.out !== busId && !mix.sends?.some((send) => send.bus === busId)) continue;
		next = withTrackMix(next, track.id, { out: mix.out === busId ? undefined : mix.out, sends: (mix.sends ?? []).filter((send) => send.bus !== busId) });
	}
	return next;
}

/**
 * A bus to add with `withBus`: a "group" starts empty, a "reverb" or "delay" with that processor all effect. Its id
 * is free in these tracks («bus-1»), its name «Bus 1», «Reverb 2» … unless given. Null when the buses are full.
 */
export function newBus(tracks: SceneTracks | null | undefined, kind: MixBus["kind"] = "group", name?: string): MixBus | null {
	const all = busesOf(tracks);
	if (all.length >= MAX_BUSES || !BUS_KINDS.includes(kind)) return null;
	const ids = new Set(all.map((bus) => bus.id));
	for (const track of tracks ? list(tracks) : []) ids.add(track.id);
	let n = 1;
	while (ids.has(`bus-${n}`)) n++;
	const id = `bus-${n}`;
	// «Bus 1» is the first group; «Reverb 2» the one after the Reverb that always exists
	const number = all.filter((bus) => bus.kind === kind).length + 1;
	const insert = kind === "group" ? null : newInsert(tracks, kind, { mix: 100 });
	return { id, name: name?.trim() || `${BUS_NAMES[kind]} ${number}`, kind, gainDb: 0, inserts: insert ? [insert] : [] };
}

// ── for the kernel and the two sound paths ──

const chainCache = new WeakMap<object, ChainSpec>();

/**
 * A strip's chain as the kernel takes it (dsp/chain.ts): the inserts in order, each with every setting of its type
 * as a number. The same list of inserts gives the same object, so «did the chain change» is one comparison.
 */
export function chainSpec(inserts: readonly MixInsert[] | null | undefined): ChainSpec {
	if (!inserts || inserts.length === 0) return NO_CHAIN;
	let spec = chainCache.get(inserts);
	if (!spec) {
		spec = { inserts: cleanInserts(inserts).map((insert) => ({ id: insert.id, type: insert.type, on: insert.on !== false, params: resolveParams(insert.type, insert.params) })) };
		chainCache.set(inserts, spec);
	}
	return spec;
}

/**
 * A setting change as the kernel takes it (Chain.set, the worklet's {set}): the given keys of an insert's type as
 * numbers. For a control being dragged before the project is written, and for transient switches (Listen).
 */
export function kernelPatch(type: string, patch: Record<string, unknown>): Record<string, number> {
	const out: Record<string, number> = {};
	for (const [key, value] of Object.entries(patch)) {
		const spec = paramOf(type, key);
		const n = spec ? kernelValue(spec, value) : undefined;
		if (n !== undefined) out[key] = n;
	}
	return out;
}

export interface ResolvedSend {
	bus: string;
	db: number;
	/** The send's level as a plain gain. */
	gain: number;
	/** Taken before the fader (after the inserts); false = after fader and balance. */
	pre: boolean;
}

export interface ResolvedStrip {
	/** The track's id. */
	id: string;
	gainDb: number;
	/** The fader as a plain gain (0 at the bottom). */
	gain: number;
	/** −100 … 100. */
	pan: number;
	chain: ChainSpec;
	/** Only sends to buses that exist. */
	sends: ResolvedSend[];
	/** A bus's id, or MASTER_STRIP. */
	out: string;
}

export interface ResolvedBus {
	id: string;
	name: string;
	kind: MixBus["kind"];
	gainDb: number;
	gain: number;
	pan: number;
	muted: boolean;
	chain: ChainSpec;
	/** Some strip sends or plays into it (an unused bus needs no node and no buffer). */
	used: boolean;
}

export interface ResolvedMix {
	/** hasMixState: false = nothing of the mixer is heard. */
	active: boolean;
	/** By track id — only tracks that have a strip of their own; ask with `stripOf`. */
	strips: ReadonlyMap<string, ResolvedStrip>;
	/** Every bus, in order. */
	buses: readonly ResolvedBus[];
	/** The master's inserts (its fader and limiter are sound/master.ts masterOf). */
	master: ChainSpec;
}

const resolved = new WeakMap<SceneTracks, ResolvedMix>();

/**
 * The whole mixer of these tracks, resolved for the two sound paths: faders as gains, chains as kernel specs, sends
 * and outputs only to buses that exist. The same tracks give the same object.
 */
export function resolveMix(tracks: SceneTracks): ResolvedMix {
	const hit = resolved.get(tracks);
	if (hit) return hit;
	const all = busesOf(tracks);
	const ids = new Set(all.map((bus) => bus.id));
	const used = new Set<string>();
	const strips = new Map<string, ResolvedStrip>();
	for (const track of list(tracks)) {
		const mix = mixOf(track);
		if (isEmptyMix(mix)) continue;
		const gainDb = mix.gainDb ?? 0;
		const sends = (mix.sends ?? []).filter((send) => ids.has(send.bus)).map((send) => ({ bus: send.bus, db: send.db, gain: gainOf(send.db), pre: send.pre === true }));
		const out = mix.out && ids.has(mix.out) ? mix.out : MASTER_STRIP;
		if (out !== MASTER_STRIP) used.add(out);
		for (const send of sends) used.add(send.bus);
		strips.set(track.id, { id: track.id, gainDb, gain: gainOf(gainDb), pan: mix.pan ?? 0, chain: chainSpec(mix.inserts), sends, out });
	}
	const buses = all.map((bus) => ({ id: bus.id, name: bus.name, kind: bus.kind, gainDb: bus.gainDb, gain: gainOf(bus.gainDb), pan: bus.pan ?? 0, muted: bus.muted === true, chain: chainSpec(bus.inserts), used: used.has(bus.id) }));
	const mix: ResolvedMix = { active: hasMixState(tracks), strips, buses, master: chainSpec(masterInsertsOf(tracks)) };
	resolved.set(tracks, mix);
	return mix;
}

/** A track that has no strip of its own: 0 dB, centre, no chain, into the master. */
export const plainStrip = (id: string): ResolvedStrip => ({ id, gainDb: 0, gain: 1, pan: 0, chain: NO_CHAIN, sends: [], out: MASTER_STRIP });
/** The resolved strip of a track (a plain one when it has none). */
export const stripOf = (mix: ResolvedMix, trackId: string): ResolvedStrip => mix.strips.get(trackId) ?? plainStrip(trackId);

/**
 * Everything of the mixer that can be heard in these tracks, as text — "" when there is nothing (so keys made
 * before the mixer stay what they were). The master's fader and limiter are NOT in it (sound/master.ts): the strips
 * of the tracks that are not `silent`, the buses they reach, and the master's inserts.
 */
export function mixStateKey(tracks: SceneTracks, silent: (track: TimelineTrack) => boolean = (track) => (track as { muted?: boolean }).muted === true): string {
	const strips: unknown[] = [];
	const reached = new Set<string>();
	for (const track of list(tracks)) {
		if (!hasSound(track) || silent(track)) continue;
		const mix = mixOf(track);
		if (isEmptyMix(mix)) continue;
		strips.push([track.id, mix]);
		if (mix.out) reached.add(mix.out);
		for (const send of mix.sends ?? []) reached.add(send.bus);
	}
	const master = masterInsertsOf(tracks);
	if (strips.length === 0 && master.length === 0) return "";
	const buses = busesOf(tracks)
		.filter((bus) => reached.has(bus.id))
		.map((bus) => (bus.muted ? [bus.id, "muted"] : bus));
	return JSON.stringify({ strips, buses, master });
}

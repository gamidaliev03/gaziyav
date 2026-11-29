// Mixer presets (WISHES 105, 1.0.75): a strip's chain — its inserts and its sends — or a whole console saved under a
// name and put back in one press (one ⌘Z: the callers commit the result as one step, sound/actions.ts commitTracks).
//
// Two kinds:
//   · a STRIP preset: inserts (EQ, compressor, gate … with every setting) and sends; a built-in one may also set the
//     fader (the music bed sits under the voice). On a bus or the master only the inserts (and the fader) apply.
//   · a CONSOLE preset: what each strip gets — by ROLE (the voice strips, the music strips: a creator's timeline has
//     no fixed order) or by POSITION (a console saved from a timeline: its strips in the mixer's order) — and the
//     buses and the master's inserts.
// Pure: tracks in, tracks out, through console/model.ts (the same cleaning as every other mixer edit).
import type { MixBus, MixInsert, MixSend, SceneTracks, TimelineTrack } from "@/timeline/types";
import { MASTER_STRIP, busOf, busesOf, cleanBuses, cleanInserts, copiedInserts, findTrack, masterInsertsOf, mixOf, stripKind, withBus, withInserts, withTrackMix } from "../console/model";

/** What a strip preset puts on a strip. */
export interface StripPresetBody {
	/** The processors in order (ids are made fresh on the strip). */
	inserts: Array<Pick<MixInsert, "type" | "params" | "on">>;
	/** Its sends (only to buses that exist; absent = the strip's sends are left as they are). */
	sends?: MixSend[];
	/** The fader, dB (absent = left as it is). */
	gainDb?: number;
	/** The balance (absent = left as it is). */
	pan?: number;
}

export type StripRole = "voice" | "music";

/** What a console preset puts on a timeline. */
export interface ConsolePresetBody {
	/** By role: every voice strip gets `voice`, every music strip `music` (a role left out leaves those strips). */
	roles?: Partial<Record<StripRole, StripPresetBody>>;
	/** By position: the n-th strip of the mixer gets the n-th (before the roles; strips past the list are left). */
	order?: StripPresetBody[];
	/** The buses: each replaces the bus of its id (or is added); buses not named are left. */
	buses?: MixBus[];
	/** The master's inserts (absent = left). */
	master?: Array<Pick<MixInsert, "type" | "params" | "on">>;
	/** At least this many strips are voices (a podcast's two): when fewer were found, the first others are taken. */
	voices?: number;
}

export interface MixPreset {
	/** «builtin:…» for the shipped ones, «user:…» for the saved ones. */
	id: string;
	/** English for a built-in one (shown through t()), the person's own words for a saved one. */
	name: string;
	kind: "strip" | "console";
	builtIn?: boolean;
	/** One line under the name in the menu (built-in ones; English, through t()). */
	hint?: string;
	strip?: StripPresetBody;
	console?: ConsolePresetBody;
	/** When it was saved (ms), newest first in the menus. */
	at?: number;
}

/** A strip as the console sees it: its track id and whether it carries a voice (sound/presets/actions.ts asks). */
export interface StripRef {
	id: string;
	voice: boolean;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const list = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

function bodyInserts(raw: unknown): Array<Pick<MixInsert, "type" | "params" | "on">> {
	// cleanInserts wants ids: lend each one, take them off again
	const withIds = Array.isArray(raw) ? raw.map((insert, i) => ({ ...(insert as object), id: `p-${i}` })) : [];
	return cleanInserts(withIds).map(({ id: _id, ...rest }) => rest);
}

function cleanSends(raw: unknown): MixSend[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: MixSend[] = [];
	for (const s of raw) {
		const send = s as Partial<MixSend>;
		if (!send || typeof send.bus !== "string" || !finite(send.db)) continue;
		if (out.some((o) => o.bus === send.bus)) continue;
		out.push(send.pre === true ? { bus: send.bus, db: send.db, pre: true } : { bus: send.bus, db: send.db });
	}
	return out;
}

/** A stored or received strip body made safe. */
export function cleanStripBody(raw: unknown): StripPresetBody | null {
	if (!raw || typeof raw !== "object") return null;
	const b = raw as Partial<StripPresetBody>;
	const out: StripPresetBody = { inserts: bodyInserts(b.inserts) };
	const sends = cleanSends(b.sends);
	if (sends) out.sends = sends;
	if (finite(b.gainDb)) out.gainDb = b.gainDb;
	if (finite(b.pan)) out.pan = b.pan;
	return out;
}

function cleanConsoleBody(raw: unknown): ConsolePresetBody | null {
	if (!raw || typeof raw !== "object") return null;
	const b = raw as Partial<ConsolePresetBody>;
	const out: ConsolePresetBody = {};
	if (b.roles && typeof b.roles === "object") {
		const roles: ConsolePresetBody["roles"] = {};
		for (const role of ["voice", "music"] as const) {
			const body = cleanStripBody(b.roles[role]);
			if (body) roles[role] = body;
		}
		out.roles = roles;
	}
	if (Array.isArray(b.order)) out.order = b.order.map(cleanStripBody).filter((x): x is StripPresetBody => x !== null);
	if (Array.isArray(b.buses)) out.buses = cleanBuses(b.buses);
	if (Array.isArray(b.master)) out.master = bodyInserts(b.master);
	if (finite(b.voices)) out.voices = Math.max(1, Math.min(8, Math.round(b.voices)));
	return out;
}

/** A stored preset made safe (null: not one). */
export function cleanPreset(raw: unknown): MixPreset | null {
	if (!raw || typeof raw !== "object") return null;
	const p = raw as Partial<MixPreset>;
	if (typeof p.id !== "string" || !p.id || typeof p.name !== "string" || !p.name.trim()) return null;
	const name = p.name.trim().slice(0, 60);
	if (p.kind === "strip") {
		const strip = cleanStripBody(p.strip);
		return strip ? { id: p.id, name, kind: "strip", strip, ...(finite(p.at) ? { at: p.at } : {}) } : null;
	}
	if (p.kind === "console") {
		const body = cleanConsoleBody(p.console);
		return body ? { id: p.id, name, kind: "console", console: body, ...(finite(p.at) ? { at: p.at } : {}) } : null;
	}
	return null;
}

// ── saving ──

/** A strip's chain and sends as a preset body (the fader is not part of a chain). */
export function captureStrip(tracks: SceneTracks, stripId: string): StripPresetBody | null {
	const kind = stripKind(tracks, stripId);
	if (!kind) return null;
	if (kind === "master") return { inserts: bodyInserts(masterInsertsOf(tracks)) };
	const bus = busOf(tracks, stripId);
	if (bus) return { inserts: bodyInserts(bus.inserts) };
	const mix = mixOf(findTrack(tracks, stripId));
	return { inserts: bodyInserts(mix.inserts ?? []), sends: (mix.sends ?? []).map((s) => ({ ...s })) };
}

/** The whole console: every strip in the mixer's order (`order`: their ids) with its fader and balance, the buses, the master. */
export function captureConsole(tracks: SceneTracks, order: readonly string[]): ConsolePresetBody {
	const strips = order.map((id) => {
		const mix = mixOf(findTrack(tracks, id));
		return { inserts: bodyInserts(mix.inserts ?? []), sends: (mix.sends ?? []).map((s) => ({ ...s })), gainDb: mix.gainDb ?? 0, pan: mix.pan ?? 0 };
	});
	return { order: strips, buses: cleanBuses(tracks.main.master?.buses), master: bodyInserts(masterInsertsOf(tracks)) };
}

// ── applying ──

const asInserts = (body: StripPresetBody["inserts"]): MixInsert[] => body.map((insert, i) => ({ id: `${insert.type}-p${i}`, type: insert.type, params: { ...insert.params }, ...(insert.on === false ? { on: false } : {}) }));

/** The tracks with a strip preset on one strip (unchanged when it has nothing to change). */
export function applyStripPreset(tracks: SceneTracks, stripId: string, body: StripPresetBody): SceneTracks {
	const kind = stripKind(tracks, stripId);
	if (!kind) return tracks;
	let next = withInserts(tracks, stripId, copiedInserts(tracks, asInserts(body.inserts)));
	if (kind === "master") return next;
	const bus = busOf(next, stripId);
	if (bus) return finite(body.gainDb) ? withBus(next, { ...bus, gainDb: body.gainDb }) : next;
	const ids = new Set(busesOf(next).map((b) => b.id));
	next = withTrackMix(next, stripId, (mix) => {
		const out = { ...mix };
		if (body.sends) out.sends = body.sends.filter((s) => ids.has(s.bus)).map((s) => ({ ...s }));
		if (finite(body.gainDb)) out.gainDb = body.gainDb;
		if (finite(body.pan)) out.pan = body.pan;
		return out;
	});
	return next;
}

/**
 * The roles of the strips: what `voice` says; when fewer than `voices` (at least one) were found, the first other
 * strips in the mixer's order are voices too (two uploaded recordings: nobody named them).
 */
export function rolesOf(strips: readonly StripRef[], voices = 1): Map<string, StripRole> {
	const out = new Map<string, StripRole>();
	let missing = Math.max(0, voices - strips.filter((s) => s.voice).length);
	for (const s of strips) {
		const voice = s.voice || missing-- > 0;
		out.set(s.id, voice ? "voice" : "music");
	}
	return out;
}

/** The tracks with a console preset on them. `strips`: the mixer's track strips in order, with their voice guess. */
export function applyConsolePreset(tracks: SceneTracks, strips: readonly StripRef[], body: ConsolePresetBody): SceneTracks {
	let next = tracks;
	// the buses first: the strips' sends and outputs reach them
	for (const bus of body.buses ?? []) next = withBus(next, bus);
	if (body.master) next = withInserts(next, MASTER_STRIP, copiedInserts(next, asInserts(body.master)));
	const placed = new Set<string>();
	(body.order ?? []).forEach((strip, i) => {
		const id = strips[i]?.id;
		if (!id) return;
		placed.add(id);
		next = applyStripPreset(next, id, strip);
	});
	if (body.roles) {
		const roles = rolesOf(strips, body.voices ?? 1);
		for (const s of strips) {
			if (placed.has(s.id)) continue;
			const role = roles.get(s.id);
			const strip = role ? body.roles[role] : undefined;
			if (strip) next = applyStripPreset(next, s.id, strip);
		}
	}
	return next;
}

/** The tracks of a timeline that carry sound, as strips (for a caller without the mixer's own list). */
export const soundTrackIds = (tracks: SceneTracks): string[] => list(tracks).filter((t) => t.type === "audio" || t.type === "video").map((t) => t.id);

// ── kept with the project ──
// The presets saved while a project was open travel with it: on its main track, beside the master (`mixPresets`).
// Not a mixer setting: the sound never reads them.

export function projectPresetsOf(tracks: SceneTracks | null | undefined): MixPreset[] {
	const raw = (tracks?.main as { mixPresets?: unknown } | undefined)?.mixPresets;
	if (!Array.isArray(raw)) return [];
	return raw.map(cleanPreset).filter((p): p is MixPreset => p !== null);
}

/** The tracks with `preset` kept in the project (one of a name replaces the older one). */
export function withProjectPreset(tracks: SceneTracks, preset: MixPreset): SceneTracks {
	const clean = cleanPreset(preset);
	if (!clean) return tracks;
	const now = projectPresetsOf(tracks).filter((p) => p.id !== clean.id && !(p.kind === clean.kind && p.name === clean.name));
	return { ...tracks, main: { ...tracks.main, mixPresets: [clean, ...now].slice(0, 100) } as SceneTracks["main"] };
}

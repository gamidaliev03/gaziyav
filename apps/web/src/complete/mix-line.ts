// What Claude reads of the mixer and of the grade (WISHES 138, one truth: the final gate on v75f1 — a fader dragged in
// the mixer and a colour wheel dragged in the grading workspace did not reach Claude's project view). The same values
// the strips and the nodes hold, in a few words: get_project's track lines and header (agent/tools.ts getProject →
// mcp/compact.ts), get_project {id, detail} (getElement → compactElement) and the «since» change list (mcp/run.ts).
// Pure: the timeline's types and plain numbers only.
import type { MasterMix, MixInsert, SceneTracks, TimelineTrack, TrackMix } from "@/timeline/types";

const r1 = (v: number) => Math.round(v * 10) / 10;
const db = (v: number) => `${v > 0 ? "+" : ""}${r1(v)} dB`;
const pan = (v: number) => (v < 0 ? `L${Math.round(-v)}` : `R${Math.round(v)}`);
const insertWord = (i: MixInsert) => `${i.type}${i.on === false ? " (off)" : ""}`;

/** A track's strip as the mixer shows it: fader, balance, solo, processors, sends, where it plays into. "" = as mixed. */
export function trackMixLine(track: TimelineTrack): string {
	const mix = (track as { mix?: TrackMix }).mix;
	const parts: string[] = [];
	if (mix?.gainDb !== undefined && Math.abs(mix.gainDb) >= 0.05) parts.push(`fader ${db(mix.gainDb)}`);
	if (mix?.pan !== undefined && Math.round(mix.pan) !== 0) parts.push(`pan ${pan(mix.pan)}`);
	if ((track as { solo?: boolean }).solo === true) parts.push("solo");
	if (mix?.inserts?.length) parts.push(`inserts ${mix.inserts.map(insertWord).join(", ")}`);
	for (const s of mix?.sends ?? []) parts.push(`send ${s.bus} ${db(s.db)}${s.pre ? " pre" : ""}`);
	if (mix?.out) parts.push(`→ bus ${mix.out}`);
	return parts.join(" · ");
}

/** The timeline's master and the buses changed by hand. "" = as mixed. */
export function masterMixLine(tracks: SceneTracks): string {
	const master = (tracks.main as { master?: MasterMix }).master;
	if (!master) return "";
	const parts: string[] = [];
	if (Math.abs(master.gainDb) >= 0.05) parts.push(`fader ${db(master.gainDb)}`);
	if (master.ceilingDb !== undefined) parts.push(`limiter ${r1(master.ceilingDb)} dBTP`);
	if (master.inserts?.length) parts.push(`inserts ${master.inserts.map(insertWord).join(", ")}`);
	for (const b of master.buses ?? []) {
		const bits = [`${b.name || b.id} (${b.kind})`, Math.abs(b.gainDb) >= 0.05 ? db(b.gainDb) : "", b.pan ? pan(b.pan) : "", b.muted ? "muted" : "", b.inserts.length ? b.inserts.map(insertWord).join("+") : ""].filter(Boolean);
		parts.push(`bus ${bits.join(" ")}`);
	}
	return parts.join(" · ");
}

/** A short, stable fingerprint of a value (the change list sees any change of an effect's settings, not only of its length). */
export function fingerprint(value: unknown): string {
	const text = JSON.stringify(value ?? null);
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

/**
 * A grade's nodes in order, each with what differs from a neutral node (wheels, numbers, curves, LUT, qualifier and
 * windows by name): `defaults` are the grade effect's own param defaults.
 */
export function gradeNodeLines(effects: ReadonlyArray<{ type: string; enabled: boolean; params: Record<string, unknown> }>, gradeType: string, defaults: Record<string, unknown>): string[] {
	const nodes = effects.filter((f) => f.type === gradeType);
	return nodes.map((node, i) => {
		const changed: string[] = [];
		for (const [key, value] of Object.entries(node.params ?? {})) {
			if (key === "lutData") continue;
			const was = defaults[key];
			if (typeof value === "number") {
				if (typeof was === "number" && Math.abs(value - was) < 1e-4) continue;
				changed.push(`${key}=${Math.round(value * 1000) / 1000}`);
			} else if (typeof value === "string") {
				if (value === was || value === "" || value === "none") continue;
				changed.push(value.length > 24 ? `${key} edited` : `${key}=${value}`);
			} else if (typeof value === "boolean") {
				if (value === was) continue;
				changed.push(`${key}=${value}`);
			}
		}
		return `${i + 1}${node.enabled ? "" : " (off)"}: ${changed.length ? changed.join(" ") : "neutral"}`;
	});
}

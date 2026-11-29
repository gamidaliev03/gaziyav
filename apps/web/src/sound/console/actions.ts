// What the Mixer window does to the project: every change is ONE step (sound/actions.ts commitTracks → one ⌘Z).
// A drag is heard live through editor.audio.previewStrip / previewInsert and stored here on release.
import type { EditorCore } from "@/core";
import type { MixBus, MixInsert } from "@/timeline/types";
import { commitMaster, commitTracks } from "../actions";
import { masterOf } from "../master";
import {
	MASTER_STRIP,
	busOf,
	copiedInserts,
	insertOf,
	insertsOf,
	movedInsert,
	newBus,
	newInsert,
	stripKind,
	withBus,
	withInsert,
	withInsertOn,
	withInsertParams,
	withInserts,
	withSend,
	withTrackMix,
	withoutBus,
	withoutInsert,
} from "./model";

const tracksOf = (editor: EditorCore) => editor.scenes.getActiveSceneOrNull()?.tracks ?? null;

/** A strip's fader stored (a track's, a bus's or the master's). */
export function commitStripGain(editor: EditorCore, stripId: string, gainDb: number): boolean {
	const tracks = tracksOf(editor);
	if (!tracks) return false;
	if (stripId === MASTER_STRIP) return commitMaster(editor, { ...masterOf(tracks), gainDb });
	const bus = busOf(tracks, stripId);
	if (bus) return commitTracks(editor, (t) => withBus(t, { ...bus, gainDb }));
	return commitTracks(editor, (t) => withTrackMix(t, stripId, { gainDb }));
}

/** A strip's balance stored (a track's or a bus's). */
export function commitStripPan(editor: EditorCore, stripId: string, pan: number): boolean {
	const tracks = tracksOf(editor);
	if (!tracks) return false;
	const bus = busOf(tracks, stripId);
	if (bus) return commitTracks(editor, (t) => withBus(t, { ...bus, pan }));
	return commitTracks(editor, (t) => withTrackMix(t, stripId, { pan }));
}

/** A processor added to a strip (at the end, or at `at`); its id, or null when the strip is full. */
export function addInsert(editor: EditorCore, stripId: string, type: string, at?: number, params?: Record<string, unknown>): string | null {
	const tracks = tracksOf(editor);
	const insert = newInsert(tracks, type, params);
	if (!tracks || !insert || !stripKind(tracks, stripId)) return null;
	let id: string | null = null;
	commitTracks(editor, (t) => {
		const next = withInsert(t, stripId, insert, at);
		if (next !== t) {
			const before = new Set(insertsOf(t, stripId).map((i) => i.id));
			id = insertsOf(next, stripId).find((i) => !before.has(i.id))?.id ?? null;
		}
		return next;
	});
	return id;
}

export const removeInsert = (editor: EditorCore, stripId: string, insertId: string) => commitTracks(editor, (t) => withoutInsert(t, stripId, insertId));

export function toggleBypass(editor: EditorCore, stripId: string, insertId: string): boolean {
	const insert = insertOf(tracksOf(editor), stripId, insertId);
	if (!insert) return false;
	return commitTracks(editor, (t) => withInsertOn(t, stripId, insertId, insert.on === false));
}

export const moveInsert = (editor: EditorCore, stripId: string, insertId: string, to: number) => commitTracks(editor, (t) => movedInsert(t, stripId, insertId, to));

/** Settings of an insert stored (registry values: numbers, 1 / 0, a choice's name). */
export const commitInsertParams = (editor: EditorCore, stripId: string, insertId: string, patch: Record<string, unknown>) => commitTracks(editor, (t) => withInsertParams(t, stripId, insertId, patch));

/** The strip's chain, for ⌘C. */
export const chainOf = (editor: EditorCore, stripId: string): MixInsert[] => insertsOf(tracksOf(editor), stripId).map((insert) => ({ ...insert, params: { ...insert.params } }));

/** A copied chain put on a strip in place of its own (ids of their own). */
export function pasteChain(editor: EditorCore, stripId: string, chain: readonly MixInsert[]): boolean {
	const tracks = tracksOf(editor);
	if (!tracks || !stripKind(tracks, stripId)) return false;
	return commitTracks(editor, (t) => withInserts(t, stripId, copiedInserts(t, chain)));
}

/** A track's send to a bus: its level (dB), where it is taken; null takes it away. */
export const commitSend = (editor: EditorCore, trackId: string, busId: string, send: { db?: number; pre?: boolean } | null) => commitTracks(editor, (t) => withSend(t, trackId, busId, send));

/** Where a track's strip plays: a bus, or the master (undefined). */
export const commitOut = (editor: EditorCore, trackId: string, busId: string | undefined) => commitTracks(editor, (t) => withTrackMix(t, trackId, { out: busId === MASTER_STRIP ? undefined : busId }));

/** A strip back to as mixed: fader 0, centre, no inserts, no sends, into the master. */
export function resetStrip(editor: EditorCore, stripId: string): boolean {
	const tracks = tracksOf(editor);
	if (!tracks) return false;
	if (stripId === MASTER_STRIP) return commitTracks(editor, (t) => withInserts(t, MASTER_STRIP, []));
	const bus = busOf(tracks, stripId);
	if (bus) return commitTracks(editor, (t) => withBus(t, { ...bus, gainDb: 0, pan: 0, muted: false }));
	return commitTracks(editor, (t) => withTrackMix(t, stripId, () => ({})));
}

export function addBus(editor: EditorCore, kind: MixBus["kind"] = "group"): string | null {
	const bus = newBus(tracksOf(editor), kind);
	if (!bus) return null;
	return commitTracks(editor, (t) => withBus(t, bus)) ? bus.id : null;
}

export const removeBus = (editor: EditorCore, busId: string) => commitTracks(editor, (t) => withoutBus(t, busId));

export function toggleBusMute(editor: EditorCore, busId: string): boolean {
	const bus = busOf(tracksOf(editor), busId);
	if (!bus) return false;
	return commitTracks(editor, (t) => withBus(t, { ...bus, muted: !bus.muted }));
}

export function renameBus(editor: EditorCore, busId: string, name: string): boolean {
	const bus = busOf(tracksOf(editor), busId);
	if (!bus || !name.trim()) return false;
	return commitTracks(editor, (t) => withBus(t, { ...bus, name: name.trim() }));
}

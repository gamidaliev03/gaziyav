// A track header's own edits (WISHES 150, the w150 walk: «no rename / delete / add / solo» on the header), each one
// undo step, as DaVinci's and Premiere's headers do them:
//   rename  — the name the person gives the track (`label`; the header shows it, «Video 2» is the default)
//   add     — a new empty track of the same kind next to it: above an overlay or the main track, below a sound track;
//             it stays while empty (`pinned`), as a track added by hand does in DaVinci
//   delete  — the track and everything on it (never the main track); its clips leave the selection first
//   solo    — the mixer's own Solo (sound/solo.ts): while any track is soloed only soloed tracks are heard
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { toggleSolo } from "@/sound/actions";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { DEFAULT_TRACK_NAMES } from "@/timeline/tracks";
import { generateUUID } from "@/utils/id";
import type { SceneTracks, TimelineTrack } from "@/timeline/types";

const allTracks = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const LABEL_MAX = 60;

export function trackById(editor: EditorCore, trackId: string): TimelineTrack | null {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	return tracks ? (allTracks(tracks).find((track) => track.id === trackId) ?? null) : null;
}

export const isMainTrack = (editor: EditorCore, trackId: string): boolean => editor.scenes.getActiveSceneOrNull()?.tracks.main.id === trackId;

/** The name the person gave it, else null (the header then says «Video 2», «Audio»…). */
export function trackLabel(track: Pick<TimelineTrack, "label" | "name" | "type">): string | null {
	const own = track.label?.trim();
	return own ? own : null;
}

/** Renames the track (one ⌘Z); an empty name gives the default back. False when nothing changed. */
export function renameTrack(editor: EditorCore, trackId: string, name: string): boolean {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return false;
	const next = name.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);
	const before = scene.tracks;
	const current = allTracks(before).find((track) => track.id === trackId);
	if (!current || (current.label ?? "") === next || (!current.label && next === DEFAULT_TRACK_NAMES[current.type])) return false;
	const rename = <T extends TimelineTrack>(track: T): T => {
		if (track.id !== trackId) return track;
		if (!next) {
			const { label: _gone, ...rest } = track;
			return rest as T;
		}
		return { ...track, label: next };
	};
	const after: SceneTracks = { overlay: before.overlay.map(rename), main: rename(before.main), audio: before.audio.map(rename) };
	editor.command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	return true;
}

/**
 * A new empty track of the same kind next to this one (one ⌘Z): above an overlay track or the main track (a video
 * track over the main one), below a sound track. Returns the new track's id.
 */
export function addTrackBeside(editor: EditorCore, trackId: string): string | null {
	const before = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!before) return null;
	const list = allTracks(before);
	const index = list.findIndex((track) => track.id === trackId);
	if (index < 0) return null;
	const track = list[index];
	// born pinned: an empty track is dropped after every step (core/index.ts) unless it was added by hand (the v75h1
	// walk: «Добавить дорожку» made a track that vanished at once)
	const id = generateUUID();
	const fresh = { ...buildEmptyTrack({ id, type: track.type }), pinned: true } as TimelineTrack;
	let after: SceneTracks;
	if (track.type === "audio") {
		const at = before.audio.findIndex((t) => t.id === trackId) + 1;
		after = { ...before, audio: [...before.audio.slice(0, at), fresh as SceneTracks["audio"][number], ...before.audio.slice(at)] };
	} else {
		// above an overlay track (its place in the list), or right above the main track
		const at = track.id === before.main.id ? before.overlay.length : before.overlay.findIndex((t) => t.id === trackId);
		after = { ...before, overlay: [...before.overlay.slice(0, at), fresh as SceneTracks["overlay"][number], ...before.overlay.slice(at)] };
	}
	editor.command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	return id;
}

/** Deletes the track with what is on it (one ⌘Z); the main track stays. False when it can't go. */
export function deleteTrack(editor: EditorCore, trackId: string): boolean {
	if (isMainTrack(editor, trackId) || !trackById(editor, trackId)) return false;
	const selected = editor.selection.getSelectedElements();
	if (selected.some((ref) => ref.trackId === trackId)) {
		editor.selection.setSelectedElements({ elements: selected.filter((ref) => ref.trackId !== trackId) });
	}
	editor.timeline.removeTrack({ trackId });
	return !trackById(editor, trackId);
}

/** S: the track's solo (one ⌘Z), the mixer's own switch. */
export const soloTrack = (editor: EditorCore, trackId: string, only = false): boolean => toggleSolo(editor, trackId, only);

export const isTrackSoloed = (track: TimelineTrack): boolean => (track as { solo?: boolean }).solo === true;

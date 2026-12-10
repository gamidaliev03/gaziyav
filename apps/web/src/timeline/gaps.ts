// CapCut's menu on an empty part of a track: «Close gap» (the gap under the pointer) and «Close all gaps» (every gap
// of that track). The clips after a gap move left by its length; one undo step.
import { TracksEditCommand } from "@/actions/tracks-edit-command";
import type { EditorCore } from "@/core";
import type { ImageElement, SceneTracks, TimelineTrack } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { generateUUID } from "@/utils/id";
import { removeRange } from "@/in-out/keep-range";
import { isTrackLocked } from "@/timeline/track-lock";
import { splitActiveSceneAt } from "@/in-out/slice";

type Element = TimelineTrack["elements"][number];

function sorted(track: TimelineTrack): Element[] {
	return [...track.elements].sort((a, b) => a.startTime - b.startTime);
}

/**
 * The track's clips with the gap at `time` closed (null when `time` is not in a gap before a clip — or when the track
 * is locked: its clips stay where they are, the gap stays open).
 */
export function closeGapAt(track: TimelineTrack, time: number): Element[] | null {
	if (isTrackLocked(track)) return null;
	const clips = sorted(track);
	let end = 0;
	for (let i = 0; i < clips.length; i++) {
		const clip = clips[i];
		if (time < clip.startTime) {
			if (time < end || clip.startTime <= end) return null;
			const shift = clip.startTime - end;
			return clips.map((c, k) => (k >= i ? { ...c, startTime: (c.startTime - shift) as MediaTime } : c));
		}
		end = Math.max(end, clip.startTime + clip.duration);
	}
	return null;
}

/** The track's clips back to back from the first one (null when there is no gap, or the track is locked). */
export function closeAllGaps(track: TimelineTrack): Element[] | null {
	if (isTrackLocked(track)) return null;
	const clips = sorted(track);
	if (clips.length < 2) return null;
	let end = clips[0].startTime + clips[0].duration;
	let moved = false;
	const out = clips.map((clip, i) => {
		if (i === 0) return clip;
		if (clip.startTime > end) {
			moved = true;
			const next = { ...clip, startTime: end as MediaTime };
			end = end + clip.duration;
			return next;
		}
		end = Math.max(end, clip.startTime + clip.duration);
		return clip;
	});
	return moved ? out : null;
}

const allOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

function withTrack(tracks: SceneTracks, trackId: string, elements: Element[]): SceneTracks {
	const put = <T extends TimelineTrack>(track: T): T => (track.id === trackId ? ({ ...track, elements } as T) : track);
	return { overlay: tracks.overlay.map(put), main: put(tracks.main), audio: tracks.audio.map(put) };
}

function apply(editor: EditorCore, trackId: string, change: (track: TimelineTrack) => Element[] | null): boolean {
	const before = editor.scenes.getActiveScene().tracks;
	const track = [before.main, ...before.overlay, ...before.audio].find((t) => t.id === trackId);
	if (!track) return false;
	const elements = change(track);
	if (!elements) return false;
	const after = withTrack(before, trackId, elements);
	editor.command.execute({ command: new TracksEditCommand({ before, after, noEngineRipple: true }) });
	return true;
}

export function closeTrackGapAt(editor: EditorCore, trackId: string, time: number): boolean {
	return apply(editor, trackId, (track) => closeGapAt(track, time));
}

export function closeTrackGaps(editor: EditorCore, trackId: string): boolean {
	return apply(editor, trackId, closeAllGaps);
}

// --- The gap clip (blind3 F6, 14.11) -----------------------------------------------------------------------------------
// Lift on the magnetic main row leaves a GAP CLIP where the clip was (Final Cut's «Replace with Gap»): a thing in the row
// that holds the time and shows nothing (the canvas, as a hole would) — never a refusal, and the magnet keeps no hole.
// It is a hidden picture of no file, marked `params.gap`: a picture belongs on the main row (moves, drops and placement
// take it there), it renders nothing (scene-builder skips hidden), has no sound, is never «offline» (no file named), and
// is selected, moved, trimmed to any length and ripple-deleted like any clip.

/** The name a gap clip carries (Russian: ru-polish3.ts). */
export const GAP_CLIP_NAME = "Gap";

/** Shared, versioned discriminator for intentional magnetic gaps across storage and portable archives (DATA-05). */
export const GAP_DISCRIMINATOR_VERSION = 1;

export type GapTrackRole = "main" | "overlay" | "audio";

export function isGapClip(element: {
	type: string;
	hidden?: boolean;
	mediaId?: string;
	params?: Record<string, unknown>;
}): boolean {
	return (
		element.type === "image" &&
		element.hidden === true &&
		(element.mediaId === "" || element.mediaId === undefined) &&
		element.params?.gap === true
	);
}

/**
 * Strict archive/storage validator for intentional magnetic gaps (DATA-05).
 * Enforces main-track eligibility, hidden state, empty media reference, versioned discriminator,
 * and positive safe-integer tick interval. Rejects ordinary visible or media-backed assets
 * attempting to bypass media validation by adding `params.gap`.
 */
export function isValidIntentionalGapClip(element: unknown, trackRole: GapTrackRole): boolean {
	if (trackRole !== "main" || !element || typeof element !== "object" || Array.isArray(element)) {
		return false;
	}
	const el = element as Record<string, unknown>;
	if (el.type !== "image" || el.hidden !== true || el.mediaId !== "") return false;
	if (el.aiOff !== undefined) return false;
	const params = el.params;
	if (!params || typeof params !== "object" || Array.isArray(params)) return false;
	const p = params as Record<string, unknown>;
	if (p.gap !== true) return false;
	if (p.gapVersion !== undefined && p.gapVersion !== GAP_DISCRIMINATOR_VERSION) return false;
	if (typeof el.startTime !== "number" || !Number.isSafeInteger(el.startTime) || el.startTime < 0) {
		return false;
	}
	if (typeof el.duration !== "number" || !Number.isSafeInteger(el.duration) || el.duration <= 0) {
		return false;
	}
	return true;
}

/** A gap clip over [start, start + duration). */
export function makeGapClip({ start, duration }: { start: number; duration: number }): ImageElement {
	const base = buildElementFromMedia({ mediaId: "", mediaType: "image", name: GAP_CLIP_NAME, duration: duration as MediaTime, startTime: start as MediaTime }) as Omit<ImageElement, "id">;
	return {
		...base,
		id: generateUUID(),
		hidden: true,
		params: { ...base.params, gap: true, gapVersion: GAP_DISCRIMINATOR_VERSION },
	} as ImageElement;
}

/** The holes of the main track (from 0, between clips, and up to `minEnd` if provided), in time order. */
export function mainHoles(track: TimelineTrack, minEnd = 0): Array<{ start: number; end: number }> {
	const holes: Array<{ start: number; end: number }> = [];
	let end = 0;
	for (const clip of sorted(track)) {
		if (clip.startTime > end) holes.push({ start: end, end: clip.startTime });
		end = Math.max(end, clip.startTime + clip.duration);
	}
	if (minEnd > end) {
		holes.push({ start: end, end: minEnd });
	}
	return holes;
}

/** The tracks with a gap clip in every hole of the main track (the same object when it has none). */
export function fillMainHoles(tracks: SceneTracks, options?: { minEnd?: number }): SceneTracks {
	const holes = mainHoles(tracks.main, options?.minEnd ?? 0);
	if (holes.length === 0) return tracks;
	const gaps = holes.map((hole) => makeGapClip({ start: hole.start, duration: hole.end - hole.start }));
	const elements = [...tracks.main.elements, ...gaps].sort((a, b) => a.startTime - b.startTime);
	return { ...tracks, main: { ...tracks.main, elements } };
}

/**
 * Lift (`;`, closeGap false) and Extract (`'`, closeGap true) of the In→Out range: one step. Lift on the magnetic main
 * row leaves a gap clip of the range's length on it (including a trailing Lift up to the prior main-track extent, EDIT-06);
 * Extract closes the row. False when nothing was there.
 */
export function liftOrExtractRange({
	editor,
	range,
	closeGap,
}: {
	editor: EditorCore;
	range: { start: number; end: number };
	closeGap: boolean;
}): boolean {
	if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start) {
		return false;
	}
	const start = Math.max(0, Math.round(range.start));
	const end = Math.round(range.end);
	if (end <= start) {
		return false;
	}
	const before = editor.scenes.getActiveScene().tracks;
	if (allOf(before).every((track) => track.locked === true)) {
		return false;
	}
	const originalMainExtent = before.main.elements.reduce(
		(max, element) => Math.max(max, element.startTime + element.duration),
		0,
	);
	const cut = splitActiveSceneAt({ editor, times: [start, end], skipLocked: true });
	let after = removeRange({
		tracks: cut,
		range: { start: start as MediaTime, end: end as MediaTime },
		closeGap,
	});
	// a locked track keeps its clips as they were: not cut, not lifted, not moved
	const keep = <T extends TimelineTrack>(track: T): T =>
		track.locked === true ? ((allOf(before).find((t) => t.id === track.id) as T | undefined) ?? track) : track;
	after = { overlay: after.overlay.map(keep), main: keep(after.main), audio: after.audio.map(keep) };
	if (!closeGap && editor.command.isRippleEnabled && after.main.locked !== true) {
		const preservedMainEnd = originalMainExtent > start ? Math.min(originalMainExtent, end) : 0;
		after = fillMainHoles(after, { minEnd: preservedMainEnd });
	}
	if (tracksEqual(before, after)) return false;
	editor.command.execute({ command: new TracksEditCommand({ before, after, selection: [], noEngineRipple: true }) });
	return true;
}

function normalizeElementForEquality(element: Element): unknown {
	if (isGapClip(element)) {
		return { __intentionalGap: true, startTime: element.startTime, duration: element.duration };
	}
	return element;
}

function tracksEqual(a: SceneTracks, b: SceneTracks): boolean {
	const listA = allOf(a);
	const listB = allOf(b);
	if (listA.length !== listB.length) return false;
	for (let i = 0; i < listA.length; i++) {
		if (listA[i] === listB[i]) continue;
		if (listA[i].id !== listB[i].id || listA[i].elements.length !== listB[i].elements.length) return false;
		const normA = listA[i].elements.map(normalizeElementForEquality);
		const normB = listB[i].elements.map(normalizeElementForEquality);
		if (JSON.stringify(normA) !== JSON.stringify(normB)) return false;
	}
	return true;
}

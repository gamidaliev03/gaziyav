import type { EditorCore } from "@/core";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import { holdLockedTracks } from "@/ripple/locked";
import { findElementById, findElementOnTrack } from "@/timeline/element-index";
import { planElementUpdates } from "@/timeline/element-update-plan";
import { applyLinkage } from "@/timeline/linkage";
import { packMainTrack, separateMovedOverlaps } from "@/timeline/placement/main-track";
import { isTrackLocked } from "@/timeline/track-lock";
import type { RetimeConfig, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";
import { isRetimableClip } from "./stretch";

const allTracks = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
type PreviewUpdate = { trackId: string; elementId: string; updates: Partial<TimelineElement> };

function previewFields(element: TimelineElement): Partial<TimelineElement> {
	return {
		startTime: element.startTime,
		duration: element.duration,
		trimStart: element.trimStart,
		trimEnd: element.trimEnd,
		params: element.params,
		animations: element.animations,
		beats: element.beats,
		...(isRetimableClip(element) ? { retime: element.retime } : {}),
	};
}

/** The normal field preview is enough unless linkage removes a clip or colliding clips change rows. */
export function showRetimePreview({ editor, before, made, after, previous }: {
	editor: EditorCore;
	before: SceneTracks;
	made: SceneTracks;
	after: SceneTracks;
	previous: ReadonlySet<string>;
}): Set<string> {
	const secondary = [...after.overlay, ...after.audio];
	const previousSecondary = new Map([...before.overlay, ...before.audio].map((track) => [track.id, track]));
	let removed = false;
	let collided = false;
	for (const track of secondary) {
		const old = previousSecondary.get(track.id);
		if (!old || old === track) continue;
		if (old.elements.length > track.elements.length) removed = true;
		if (track.elements.length < 2) continue;
		let end = Number.NEGATIVE_INFINITY;
		for (const element of [...track.elements].sort((a, b) => a.startTime - b.startTime)) {
			if (element.startTime < end) {
				collided = true;
				break;
			}
			end = Math.max(end, element.startTime + element.duration);
		}
	}
	const separated = collided ? separateMovedOverlaps({ before, tracks: after }) : after;
	if (removed || separated !== after) {
		const { tracks } = holdLockedTracks({ before, made, after: separated });
		editor.timeline.previewTrackLayout({ before, tracks });
		return new Set();
	}

	const updates: PreviewUpdate[] = [];
	const shown = new Set<string>();
	const previousTracks = new Map(allTracks(before).map((track) => [track.id, track]));
	for (const track of allTracks(after)) {
		const committedTrack = previousTracks.get(track.id);
		if (!committedTrack || committedTrack === track || isTrackLocked(committedTrack)) continue;
		const old = new Map(committedTrack.elements.map((element) => [element.id, element]));
		for (const element of track.elements) {
			const committed = old.get(element.id);
			if (!committed || element === committed) continue;
			shown.add(element.id);
			updates.push({ trackId: track.id, elementId: element.id, updates: previewFields(element) });
		}
	}
	for (const id of previous) {
		if (shown.has(id)) continue;
		const committed = findElementById({ tracks: before, elementId: id });
		if (committed) updates.push({ trackId: committed.track.id, elementId: id, updates: previewFields(committed.element) });
	}
	editor.timeline.previewElements({ updates });
	return shown;
}

/** The inspector's temporary retime follows the command's frame rounding, collision limit, ripple and linkage. */
export function previewRetimeUpdate({ editor, trackId, elementId, retime, previous }: {
	editor: EditorCore;
	trackId: string;
	elementId: string;
	retime: RetimeConfig | undefined;
	previous: ReadonlySet<string>;
}): Set<string> {
	const before = editor.scenes.getActiveSceneOrNull()?.tracks;
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	if (!before || !fps) return new Set();
	const target = findElementOnTrack({ tracks: before, trackId, elementId });
	if (!target || !isRetimableClip(target.element) || isTrackLocked(target.track)) return new Set();

	const magnetic = editor.command.isRippleEnabled;
	const made = planElementUpdates({ before, updates: [{ trackId, elementId, patch: { retime } }], fps, magnetic });
	let after = made;
	if (magnetic && (trackId === before.main.id || !editor.command.rippleMainTrackOnly)) {
		const adjustments = computeRippleAdjustments({ beforeTracks: before, afterTracks: after })
			.filter((adjustment) => !editor.command.rippleMainTrackOnly || adjustment.trackId === before.main.id);
		after = applyRippleAdjustments({ tracks: after, adjustments, followText: false });
		if (after.main !== before.main) after = packMainTrack({ tracks: after });
	}
	const { enabled, kinds } = editor.command.linkage;
	if (before.overlay.length > 0 || before.audio.length > 0) {
		after = applyLinkage({ before, after, kinds: new Set(enabled ? kinds : []) });
	}
	return showRetimePreview({ editor, before, made, after, previous });
}

import { MoveElementCommand } from "@/commands/timeline/element/move-elements";
import type { EditorCore } from "@/core";
import type { GroupMoveResult } from "@/timeline/group-move";
import { generateUUID } from "@/utils/id";
import { TracksEditCommand } from "./tracks-edit-command";
import { placeDragCopies } from "./timeline-edits";
import { copyElementWithFreshKeyframes } from "@/timeline/element-copy";
import { groupRemapper } from "@/timeline/groups";
import { lockstepSounds } from "@/timeline/linkage";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline/types";

/**
 * ⌥-drag (Kadr, CapCut, FCP, Premiere): the dragged clips stay where they were and copies land at the drop point.
 * One undo step. A copy that would overlap its own original (a short drag) makes room — inserted at the next cut on
 * the magnetic main track, on a new track elsewhere — instead of the drag silently becoming a move.
 */
export function moveOrDuplicateOnAltDrag({
	editor,
	moves,
	createTracks,
	duplicate,
}: Pick<GroupMoveResult, "moves" | "createTracks"> & {
	editor: EditorCore;
	duplicate: boolean;
}): void {
	if (!duplicate) {
		editor.timeline.moveElements({ moves, createTracks });
		return;
	}
	const before = editor.scenes.getActiveScene().tracks;
	const move = new MoveElementCommand({ moves, createTracks });
	move.execute();
	const moved = editor.scenes.getActiveScene().tracks;
	move.undo();

	const copyIds = new Map<string, string>();
	const { tracks, copies } = placeDragCopies({
		before,
		moved,
		moves,
		newId: generateUUID,
		magnetTrackId: editor.command.isRippleEnabled ? before.main.id : null,
		// Copies of a group make a new group (⌘G), not more members of the original one.
		copyElement: (() => {
			const regroup = groupRemapper();
			return (element: Parameters<typeof copyElementWithFreshKeyframes>[0], id: string) => {
				copyIds.set(element.id, id);
				return regroup(copyElementWithFreshKeyframes(element, id));
			};
		})(),
	});
	const carried = carryDetachedCopies({ before, after: tracks, selection: copies, copyIds });
	if (!carried) return;
	editor.command.execute({
		// Final as computed: the magnet must not close the gaps a copy left or shift the clips it pushed again.
		command: new TracksEditCommand({ before, after: carried.tracks, selection: carried.selection, noEngineRipple: true }),
	});
}

/** The exact magnetic drop is separate from general dragging. Copy-only companion audio is
 * placed in the same transaction, so the preview's picture clone cannot land silently.
 * Existing sounds stay subject to the normal Linkage setting for the original clips. */
export function commitMagneticMainDrop({
	editor, trackId, elements, selection, copyIds,
}: {
	editor: EditorCore;
	trackId: string;
	elements: TimelineElement[];
	selection: ElementRef[];
	copyIds?: ReadonlyMap<string, string>;
}): void {
	const before = editor.scenes.getActiveScene().tracks;
	if (before.main.id !== trackId) return;
	// A clip brought down from a layer track leaves it; an Alt copy leaves its original on the layer.
	const onMain = new Set(elements.map(element => element.id));
	const leave = <T extends { elements: readonly { id: string }[] }>(tracks: T[]): T[] =>
		tracks.flatMap(track => {
			if (!track.elements.some(element => onMain.has(element.id))) return [track];
			const rest = track.elements.filter(element => !onMain.has(element.id));
			return rest.length ? [{ ...track, elements: rest } as T] : [];
		});
	const after = { ...before, main: { ...before.main, elements } as typeof before.main, overlay: leave(before.overlay), audio: leave(before.audio) };
	const carried = carryDetachedCopies({ before, after, selection, copyIds });
	if (!carried) return;
	editor.command.execute({
		command: new TracksEditCommand({ before, after: carried.tracks, selection: carried.selection, noEngineRipple: true }),
	});
}

/** Every Alt-copy route makes the same independent copy of a detached picture/sound pair.
 * Only exact lockstep companions are carried; explicit copied sounds are never duplicated.
 * The layout is planned fully before a command can mutate the original timeline. */
function carryDetachedCopies({
	before, after, selection, copyIds,
}: {
	before: SceneTracks;
	after: SceneTracks;
	selection: ElementRef[];
	copyIds?: ReadonlyMap<string, string>;
}): { tracks: SceneTracks; selection: ElementRef[] } | null {
	if (!copyIds?.size) return { tracks: after, selection };
	const originals = new Map([before.main, ...before.overlay, ...before.audio]
		.flatMap(track => track.elements.map(e => [e.id, e] as const)));
	const selectedIds = new Set(selection.map(ref => ref.elementId));
	const inserted = new Map([after.main, ...after.overlay, ...after.audio]
		.flatMap(track => track.elements.filter(e => selectedIds.has(e.id)).map(e => [e.id, e] as const)));
	const selected = [...selection];
	const copiedSounds = new Set<string>();
	const implicitSoundIds = new Map<string, string>();
	const explicitSoundOwners = new Map<string, string>();
	const groupIds = new Map<string, string>();
	const pictures = [...copyIds].flatMap(([oldId, newId]) => {
		const source = originals.get(oldId), copy = inserted.get(newId);
		if (!source || !copy) return [];
		if (source.groupId && copy.groupId) groupIds.set(source.groupId, copy.groupId);
		return source.type === "video" && copy.type === "video" ? [{ source, picture: copy }] : [];
	});
	if (!pictures.length) return { tracks: after, selection };
	// Reuse a newly created lane for nonoverlapping copies from the same source lane.
	const newLanes = new Map<string, string>();
	for (const { source, picture } of pictures) {
		for (const { trackId: soundTrack, element: sound } of lockstepSounds(before, source)) {
			if (sound.type !== "audio" || sound.sourceType !== "upload" || copiedSounds.has(sound.id)) continue;
			copiedSounds.add(sound.id);
			const explicitId = copyIds.get(sound.id);
			const explicit = explicitId ? inserted.get(explicitId) : undefined;
			if (explicit?.type === "audio" && explicit.sourceType === "upload") {
				if (explicit.detachedFrom !== picture.id) explicitSoundOwners.set(explicit.id, picture.id);
				continue;
			}
			const copied = copyElementWithFreshKeyframes(sound, generateUUID());
			if (copied.type !== "audio" || copied.sourceType !== "upload") return null;
			if (sound.groupId && !groupIds.has(sound.groupId)) groupIds.set(sound.groupId, generateUUID());
			const audio = {
				...copied, detachedFrom: picture.id, startTime: picture.startTime,
				...(sound.groupId ? { groupId: groupIds.get(sound.groupId) } : {}),
			};
			const timeSpans = [{ startTime: audio.startTime, duration: audio.duration }];
			const sourceLane = after.audio.find(track => track.id === soundTrack && !track.locked && canPlaceTimeSpansOnTrack({ track, timeSpans }));
			const alternate = after.audio.find(track => track.id === newLanes.get(soundTrack) && !track.locked && canPlaceTimeSpansOnTrack({ track, timeSpans }));
			const free = sourceLane ?? alternate;
			const placement = resolveTrackPlacement({
				tracks: after, trackType: "audio", timeSpans,
				strategy: free ? { type: "explicit", trackId: free.id } : { type: "alwaysNew", position: "highest" },
			});
			if (!placement) return null;
			const applied = applyPlacement({ tracks: after, placementResult: placement, elements: [audio] });
			if (!applied) return null;
			if (!free) newLanes.set(soundTrack, applied.targetTrackId);
			after = {
				...applied.updatedTracks,
				audio: applied.updatedTracks.audio.map(track => track.id === applied.targetTrackId
					? { ...track, elements: [...track.elements].sort((a, b) => a.startTime - b.startTime) }
					: track),
			};
			selected.push({ trackId: applied.targetTrackId, elementId: audio.id });
			implicitSoundIds.set(sound.id, audio.id);
		}
	}
	if (explicitSoundOwners.size) {
		after = { ...after, audio: after.audio.map(track => {
			if (!track.elements.some(sound => explicitSoundOwners.has(sound.id))) return track;
			return {
				...track, elements: track.elements.map(sound => sound.sourceType === "upload" && explicitSoundOwners.has(sound.id)
					? { ...sound, detachedFrom: explicitSoundOwners.get(sound.id) } : sound),
			};
		}) };
	}
	if (implicitSoundIds.size) {
		// A deliberately selected caption can refer to the sound carried implicitly by the picture.
		// Remap only the new caption and only when its actual audio counterpart was copied.
		after = { ...after, overlay: after.overlay.map(track => {
			if (track.type !== "text") return track;
			let changed = false;
			const elements = track.elements.map(caption => {
				if (!selectedIds.has(caption.id)) return caption;
				const oldOwner = caption.params["caption.source"];
				const owner = typeof oldOwner === "string" ? implicitSoundIds.get(oldOwner) : undefined;
				if (!owner) return caption;
				changed = true;
				return { ...caption, params: { ...caption.params, "caption.source": owner } };
			});
			return changed ? { ...track, elements } : track;
		}) };
	}
	return { tracks: after, selection: selected };
}

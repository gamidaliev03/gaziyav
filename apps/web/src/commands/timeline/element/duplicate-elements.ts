import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import type { SceneTracks, TimelineElement, TimelineTrack, UploadAudioElement, TextElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { EditorCore } from "@/core";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import { copyElementWithFreshKeyframes } from "@/timeline/element-copy";
import type { MediaTime } from "@/wasm";
import { regroupCopies } from "@/timeline/groups";
import { lockstepSounds } from "@/timeline/linkage";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";

interface DuplicateElementsParams {
	elements: { trackId: string; elementId: string }[];
}

export class DuplicateElementsCommand extends Command {
	private duplicatedElements: { trackId: string; elementId: string }[] = [];
	private savedState: SceneTracks | null = null;
	private elements: DuplicateElementsParams["elements"];

	constructor({ elements }: DuplicateElementsParams) {
		super();
		this.elements = elements;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		this.duplicatedElements = [];

		let updatedTracks = this.savedState;
		const records: CopyRecord[] = [];
		// Like Copy, a detached picture carries its own lockstep sound. If that sound
		// was explicitly selected too, place it exactly once with the copied picture.
		const attached = new Map<string, { trackId: string; sound: UploadAudioElement; ownerId: string }>();
		const pickedElements = editor.timeline.getElementsWithTracks({ elements: this.elements });
		for (const { element } of pickedElements) {
			for (const { trackId, element: sound } of lockstepSounds(this.savedState, element)) {
				if (sound.type === "audio" && sound.sourceType === "upload" && !attached.has(sound.id)) {
					attached.set(sound.id, { trackId, sound, ownerId: element.id });
				}
			}
		}

		// A selected transcript belongs to its copied speech, not to the old clip or the
		// next free spot after the short caption itself. Only explicitly selected captions
		// are copied here; the source may also be the detached sound carried by Copy.
		const copiedSources = new Map(pickedElements.map(({element}) => [element.id, element]));
		for (const {sound} of attached.values()) copiedSources.set(sound.id, sound);
		const captions = new Map<string, {trackId: string; caption: TextElement; ownerId: string; offset: number}>();
		for (const {track, element} of pickedElements) {
			if (element.type !== "text") continue;
			const ownerId = element.params?.["caption.source"];
			const owner = typeof ownerId === "string" ? copiedSources.get(ownerId) : undefined;
			if (!owner || (owner.type !== "video" && owner.type !== "audio")) continue;
			captions.set(element.id, {trackId:track.id, caption:element, ownerId:owner.id, offset:element.startTime-owner.startTime});
		}

		for (const track of [
			...this.savedState.overlay,
			this.savedState.main,
			...this.savedState.audio,
		]) {
			const elementsToDuplicate = this.elements.filter(
				(elementEntry) => elementEntry.trackId === track.id && !attached.has(elementEntry.elementId) && !captions.has(elementEntry.elementId),
			);

			if (elementsToDuplicate.length === 0) {
				continue;
			}

			const elementIdsToDuplicate = new Set(
				elementsToDuplicate.map((element) => element.elementId),
			);
			const picked = (track.elements as TimelineElement[]).filter((element) => elementIdsToDuplicate.has(element.id));
			if (picked.length === 0) continue;

			// CapCut: the copy of a main-track clip follows it on the main track (the clips after it move on); a layer's
			// copy follows it on its own track when that spot is free, else it goes to a new track above.
			if (track.id === this.savedState.main.id) {
				updatedTracks = { ...updatedTracks, main: duplicateOnMain({ track: updatedTracks.main, picked, ids: elementIdsToDuplicate, out: records }) };
				continue;
			}
			const onOwnTrack = duplicateAfterOnTrack({ track: findTrack(updatedTracks, track.id) ?? track, picked, out: records });
			if (onOwnTrack) {
				updatedTracks = replaceTrack(updatedTracks, onOwnTrack);
				continue;
			}

			const newTrackElements: TimelineElement[] = picked.map((element) =>
				buildDuplicateElement({ element, id: generateUUID(), startTime: element.startTime }),
			);

			const placementResult = resolveTrackPlacement({
				tracks: updatedTracks,
				trackType: track.type,
				timeSpans: [],
				strategy: { type: "alwaysNew", position: "highest" },
			});
			if (!placementResult || placementResult.kind !== "newTrack") {
				continue;
			}

			const applied = applyPlacement({
				tracks: updatedTracks,
				placementResult,
				elements: newTrackElements,
			});
			if (!applied) {
				continue;
			}

			updatedTracks = applied.updatedTracks;

			for (const [i, element] of newTrackElements.entries()) {
				records.push({
					sourceId: picked[i].id,
					trackId: applied.targetTrackId,
					elementId: element.id,
				});
			}
		}

		const copiedBySource = new Map(records.map(record => [record.sourceId, record]));
		for (const { trackId, sound, ownerId } of attached.values()) {
			const owner = copiedBySource.get(ownerId);
			const picture = owner && findTrack(updatedTracks, owner.trackId)?.elements.find(element => element.id === owner.elementId);
			if (!picture || picture.type !== "video") return { status: "rejected" };
			const audio = {
				...buildDuplicateElement({ element: sound, id: generateUUID(), startTime: picture.startTime }),
				detachedFrom: picture.id,
			} as UploadAudioElement;
			const timeSpans = [{ startTime: audio.startTime, duration: audio.duration }];
			const free = updatedTracks.audio.find(track => track.id === trackId && !track.locked && canPlaceTimeSpansOnTrack({ track, timeSpans }));
			// A locked source may be read/copied, never changed. If the exact sync
			// slot is unavailable on its row, create an independent destination.
			const placementResult = resolveTrackPlacement({
				tracks: updatedTracks,
				trackType: "audio",
				timeSpans,
				strategy: free ? { type: "explicit", trackId: free.id } : { type: "alwaysNew", position: "highest" },
			});
			if (!placementResult) return { status: "rejected" };
			const applied = applyPlacement({ tracks: updatedTracks, placementResult, elements: [audio] });
			if (!applied) return { status: "rejected" };
			// The ordinary Duplicate path keeps the destination row ordered, too.
			updatedTracks = {
				...applied.updatedTracks,
				audio: applied.updatedTracks.audio.map(track => track.id === applied.targetTrackId
					? { ...track, elements: [...track.elements].sort((a, b) => a.startTime - b.startTime) }
					: track),
			};
			const record = { sourceId: sound.id, trackId: applied.targetTrackId, elementId: audio.id };
			records.push(record);
			copiedBySource.set(sound.id, record);
		}
		const captionLanes = new Map<string, Set<string>>();
		for (const {trackId, caption, ownerId, offset} of captions.values()) {
			const record = copiedBySource.get(ownerId);
			const owner = record && findTrack(updatedTracks, record.trackId)?.elements.find(element => element.id === record.elementId);
			if (!owner || (owner.type !== "video" && owner.type !== "audio")) return { status: "rejected" };
			const cloned = buildDuplicateElement({element:caption, id:generateUUID(), startTime:(owner.startTime + offset) as MediaTime}) as TextElement;
			const text = {...cloned, params:{...cloned.params, "caption.source":owner.id}};
			const timeSpans = [{startTime:text.startTime, duration:text.duration}];
			let lanes = captionLanes.get(trackId);
			if (!lanes) captionLanes.set(trackId, lanes = new Set([trackId]));
			const free = updatedTracks.overlay.find(track => lanes.has(track.id) && track.type === "text" && !track.locked && canPlaceTimeSpansOnTrack({track,timeSpans}));
			const placementResult = resolveTrackPlacement({
				tracks:updatedTracks,
				trackType:"text",
				timeSpans,
				strategy:free ? {type:"explicit",trackId:free.id} : {type:"alwaysNew",position:"highest"},
			});
			if (!placementResult) return { status: "rejected" };
			const applied = applyPlacement({tracks:updatedTracks, placementResult, elements:[text]});
			if (!applied) return { status: "rejected" };
			updatedTracks = {
				...applied.updatedTracks,
				overlay:applied.updatedTracks.overlay.map(track => track.id === applied.targetTrackId
					? {...track,elements:[...track.elements].sort((a,b)=>a.startTime-b.startTime)} as typeof track
					: track),
			};
			lanes.add(applied.targetTrackId);
			records.push({sourceId:caption.id,trackId:applied.targetTrackId,elementId:text.id});
		}
		this.duplicatedElements = records.map(({ trackId, elementId }) => ({ trackId, elementId }));

		// A Duplicate may have landed on several existing or newly created tracks.
		// Remap groups once across all of its copies, never attach them to the originals.
		const copyIds = new Set(this.duplicatedElements.map(ref => ref.elementId));
		const copies = [...updatedTracks.overlay, updatedTracks.main, ...updatedTracks.audio]
			.flatMap(track => (track.elements as TimelineElement[]).filter(element => copyIds.has(element.id)));
		if (copies.some(copy => copy.groupId)) {
			const byId = new Map(regroupCopies(copies).map(copy => [copy.id, copy]));
			const regroupTrack = <T extends TimelineTrack>(track: T): T => {
				const elements = (track.elements as TimelineElement[]).map(element => byId.get(element.id) ?? element);
				return elements.some((element, i) => element !== track.elements[i])
					? { ...track, elements } as T
					: track;
			};
			updatedTracks = {
				...updatedTracks,
				main: regroupTrack(updatedTracks.main),
				overlay: updatedTracks.overlay.map(regroupTrack),
				audio: updatedTracks.audio.map(regroupTrack),
			};
		}
		editor.timeline.updateTracks(updatedTracks);

		if (this.duplicatedElements.length > 0) {
			return createElementSelectionResult(this.duplicatedElements);
		}
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}

	getDuplicatedElements(): { trackId: string; elementId: string }[] {
		return this.duplicatedElements;
	}
}

function buildDuplicateElement({
	element,
	id,
	startTime,
}: {
	element: TimelineElement;
	id: string;
	startTime: MediaTime;
}): TimelineElement {
	return {
		...copyElementWithFreshKeyframes(element, id),
		...(element.type === "audio" && element.sourceType === "upload" ? { separatedMusic: undefined } : {}),
		name: `${element.name} (copy)`,
		startTime,
	};
}

type Ref = { trackId: string; elementId: string };
type CopyRecord = Ref & { sourceId: string };

function findTrack(tracks: SceneTracks, trackId: string): TimelineTrack | undefined {
	return [...tracks.overlay, tracks.main, ...tracks.audio].find((track) => track.id === trackId);
}

function replaceTrack(tracks: SceneTracks, track: TimelineTrack): SceneTracks {
	return {
		overlay: tracks.overlay.map((t) => (t.id === track.id ? (track as SceneTracks["overlay"][number]) : t)),
		main: tracks.main.id === track.id ? (track as SceneTracks["main"]) : tracks.main,
		audio: tracks.audio.map((t) => (t.id === track.id ? (track as SceneTracks["audio"][number]) : t)),
	};
}

/** Each picked main-track clip gets its copy right after it; everything after moves on by the copy's length. */
function duplicateOnMain({ track, picked, ids, out }: { track: SceneTracks["main"]; picked: TimelineElement[]; ids: Set<string>; out: CopyRecord[] }): SceneTracks["main"] {
	const sorted = [...(track.elements as TimelineElement[])].sort((a, b) => a.startTime - b.startTime);
	const elements: TimelineElement[] = [];
	let shift = 0 as MediaTime;
	for (const element of sorted) {
		const moved = { ...element, startTime: (element.startTime + shift) as MediaTime };
		elements.push(moved);
		if (!ids.has(element.id)) continue;
		const copy = buildDuplicateElement({ element, id: generateUUID(), startTime: (moved.startTime + element.duration) as MediaTime });
		elements.push(copy);
		out.push({ sourceId: element.id, trackId: track.id, elementId: copy.id });
		shift = (shift + element.duration) as MediaTime;
	}
	void picked;
	return { ...track, elements: elements as SceneTracks["main"]["elements"] };
}

/** The copies right after their originals on the same track, or null when any of those spots is taken. */
function duplicateAfterOnTrack({ track, picked, out }: { track: TimelineTrack; picked: TimelineElement[]; out: CopyRecord[] }): TimelineTrack | null {
	const others = track.elements as TimelineElement[];
	const copies: TimelineElement[] = [];
	for (const element of picked) {
		const start = (element.startTime + element.duration) as MediaTime;
		const end = start + element.duration;
		const taken = [...others, ...copies].some((other) => other.startTime < end && other.startTime + other.duration > start);
		if (taken) return null;
		copies.push(buildDuplicateElement({ element, id: generateUUID(), startTime: start }));
	}
	for (const [i, copy] of copies.entries()) out.push({ sourceId: picked[i].id, trackId: track.id, elementId: copy.id });
	return { ...track, elements: [...others, ...copies].sort((a, b) => a.startTime - b.startTime) } as TimelineTrack;
}

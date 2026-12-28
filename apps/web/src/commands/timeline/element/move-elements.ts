import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import {
	buildEmptyTrack,
	validateElementTrackCompatibility,
} from "@/timeline/placement";
import type {
	PlannedElementMove,
	PlannedTrackCreation,
} from "@/timeline/group-move";
import { findTrackInSceneTracks } from "@/timeline/track-element-update";

export class MoveElementCommand extends Command {
	private savedState: SceneTracks | null = null;

	constructor({
		moves,
		createTracks = [],
	}: {
		moves: PlannedElementMove[];
		createTracks?: PlannedTrackCreation[];
	}) {
		super();
		this.moves = moves;
		this.createTracks = createTracks;
	}

	private readonly moves: PlannedElementMove[];
	private readonly createTracks: PlannedTrackCreation[];

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		let tracksToUpdate = this.savedState;
		for (const createTrack of [...this.createTracks].sort(
			(firstTrack, secondTrack) => firstTrack.index - secondTrack.index,
		)) {
			tracksToUpdate = insertTrackAtDisplayIndex({
				tracks: tracksToUpdate,
				track: buildEmptyTrack({
					id: createTrack.id,
					type: createTrack.type,
				}),
				insertIndex: createTrack.index,
			});
		}

		// A multi-clip drag used to scan the source row from its beginning for every
		// selected clip. Build an index only on the second lookup of that row:
		// moving one clip keeps the cheap single lookup, even in a huge project.
		const sourceRows = new Map<string, TimelineTrack>();
		const sourceIndexes = new Map<string, Map<string, TimelineElement>>();
		const targetRows = new Map<string, TimelineTrack>();
		const movedElementsById = new Map<string, TimelineElement>();
		for (const move of this.moves) {
			let sourceElement: TimelineElement | undefined;
			const row = sourceRows.get(move.sourceTrackId);
			if (row) {
				let index = sourceIndexes.get(row.id);
				if (!index) {
					index = new Map();
					for (const element of row.elements) {
						if (!index.has(element.id)) index.set(element.id, element);
					}
					sourceIndexes.set(row.id, index);
				}
				sourceElement = index.get(move.elementId);
			} else {
				const track = findTrackInSceneTracks({ tracks: this.savedState, trackId: move.sourceTrackId });
				if (track) {
					sourceRows.set(track.id, track);
					sourceElement = track.elements.find((element) => element.id === move.elementId);
				}
			}
			if (!sourceElement) throw new Error("Source track or element not found");

			let targetTrack = targetRows.get(move.targetTrackId);
			if (!targetTrack) {
				const track = findTrackInSceneTracks({ tracks: tracksToUpdate, trackId: move.targetTrackId });
				if (!track) throw new Error("Target track not found");
				targetTrack = track;
				targetRows.set(track.id, track);
			}

			const validation = validateElementTrackCompatibility({
				element: sourceElement,
				track: targetTrack,
			});
			if (!validation.isValid) {
				throw new Error(validation.errorMessage);
			}

			movedElementsById.set(move.elementId, {
				...sourceElement,
				startTime: move.newStartTime,
			});
		}

		const movedElementIds = new Set(this.moves.map((move) => move.elementId));
		const movedElementsByTargetTrackId = new Map<string, TimelineElement[]>();
		for (const move of this.moves) {
			const movedElement = movedElementsById.get(move.elementId);
			if (!movedElement) {
				continue;
			}

			const nextTargetElements =
				movedElementsByTargetTrackId.get(move.targetTrackId) ?? [];
			nextTargetElements.push(movedElement);
			movedElementsByTargetTrackId.set(move.targetTrackId, nextTargetElements);
		}

		const updatedTracks = mapSceneTracks({
			tracks: tracksToUpdate,
			update: (track) => {
				const incoming = movedElementsByTargetTrackId.get(track.id);
				if (!incoming && !track.elements.some((element) => movedElementIds.has(element.id))) return track;
				return {
					...track,
					elements: [...track.elements.filter((element) => !movedElementIds.has(element.id)), ...(incoming ?? [])],
				};
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return createElementSelectionResult(
			this.moves.map(({ elementId, targetTrackId }) => ({
				trackId: targetTrackId,
				elementId,
			})),
		);
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}
}

function mapSceneTracks({
	tracks,
	update,
}: {
	tracks: SceneTracks;
	update: <TTrack extends TimelineTrack>(track: TTrack) => TTrack;
}): SceneTracks {
	return {
		overlay: tracks.overlay.map((track) => update(track)),
		main: update(tracks.main),
		audio: tracks.audio.map((track) => update(track)),
	};
}

function insertTrackAtDisplayIndex({
	tracks,
	track,
	insertIndex,
}: {
	tracks: SceneTracks;
	track: TimelineTrack;
	insertIndex: number;
}): SceneTracks {
	if (track.type === "audio") {
		const audioInsertIndex = Math.max(
			0,
			Math.min(insertIndex - tracks.overlay.length - 1, tracks.audio.length),
		);
		return {
			...tracks,
			audio: [
				...tracks.audio.slice(0, audioInsertIndex),
				track,
				...tracks.audio.slice(audioInsertIndex),
			],
		};
	}

	const overlayInsertIndex = Math.max(
		0,
		Math.min(insertIndex, tracks.overlay.length),
	);
	return {
		...tracks,
		overlay: [
			...tracks.overlay.slice(0, overlayInsertIndex),
			track,
			...tracks.overlay.slice(overlayInsertIndex),
		],
	};
}

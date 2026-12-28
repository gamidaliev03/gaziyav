import { PasteCommand, type CopiedElementsExtras } from "@/commands/timeline/clipboard/paste";
import { regroupCopies } from "@/timeline/groups";
import { lockstepSounds } from "@/timeline/linkage";
import type { TimelineTrack } from "@/timeline/types";
import type { TimelineTransition } from "@/transitions/types";
import type { ClipboardHandler, ElementsClipboardEntry } from "../types";

const copiedExtrasMap = new WeakMap<object, CopiedElementsExtras>();

export function getCopiedElementsExtras(entry: unknown): CopiedElementsExtras | undefined {
	if (!entry || typeof entry !== "object") return undefined;
	return copiedExtrasMap.get(entry);
}

export function propagateCopiedElementsExtras(fromEntry: unknown, toEntry: unknown): void {
	if (!fromEntry || typeof fromEntry !== "object" || !toEntry || typeof toEntry !== "object") {
		return;
	}
	const existing = copiedExtrasMap.get(fromEntry);
	if (existing) {
		copiedExtrasMap.set(toEntry, existing);
	}
}

export const ElementsClipboardHandler = {
	type: "elements",

	canCopy({ selectedElements }) {
		return selectedElements.length > 0;
	},

	copy({ editor, selectedElements }) {
		if (selectedElements.length === 0) {
			return null;
		}

		const picked = editor.timeline.getElementsWithTracks({
			elements: selectedElements,
		});
		// A clip's detached sound in lockstep with it (timeline/linkage.ts isLockstepPair) is copied with it: the copy of a
		// clip whose sound was detached pasted silent (pro-core, 09.11).
		const tracks = editor.scenes.getActiveScene().tracks;
		const have = new Set(picked.map(({ element }) => element.id));
		const sounds = picked.flatMap(({ element }) =>
			lockstepSounds(tracks, element).flatMap(({ trackId, element: sound }) => {
				const track = tracks.audio.find((t) => t.id === trackId);
				if (!track || have.has(sound.id)) return [];
				have.add(sound.id);
				return [{ track, element: sound }];
			}),
		);
		const results = [...picked, ...sounds];
		const sourceElementIds = results.map(({ element }) => element.id);
		const copiedIdSet = new Set(sourceElementIds);

		const transitionsByTrackId = new Map<string, TimelineTransition[]>();
		for (const track of [tracks.main, ...tracks.overlay] as TimelineTrack[]) {
			const rawTransitions = (track as TimelineTrack & { transitions?: TimelineTransition[] })
				.transitions;
			if (!rawTransitions?.length) continue;
			const matching = rawTransitions
				.filter((tr) => copiedIdSet.has(tr.fromElementId) && copiedIdSet.has(tr.toElementId))
				.map((tr) => ({ ...tr, params: structuredClone(tr.params ?? {}) }));
			if (matching.length > 0) {
				transitionsByTrackId.set(track.id, matching);
			}
		}

		const items = results.map(({ track, element }) => {
			const { id: _elementId, ...elementWithoutId } = element;
			return {
				trackId: track.id,
				trackType: track.type,
				element: elementWithoutId,
			};
		});

		if (items.length === 0) {
			return null;
		}

		const entry: ElementsClipboardEntry = {
			type: "elements",
			items,
		};
		copiedExtrasMap.set(entry, {
			sourceElementIds,
			transitionsByTrackId,
		});
		return entry;
	},

	paste({ entry, context }) {
		if (entry.items.length === 0) {
			return null;
		}

		// The track of the selected clip (after ⌘C the copied clips are still selected: their own track), else the
		// track the first copied clip came from.
		const targetTrackId = context.mode ? (context.targetTrackId ?? context.selectedElements[0]?.trackId ?? entry.items[0].trackId) : undefined;
		// Pasted clips of a group (⌘G) are a new group of their own, never more members of the copied one.
		const regrouped = regroupCopies(entry.items.map((item) => item.element as Parameters<typeof regroupCopies>[0][number]));
		return new PasteCommand({
			time: context.time,
			clipboardItems: entry.items.map((item, index) => ({ ...item, element: regrouped[index] as typeof item.element })),
			targetTrackId,
			mode: context.mode,
			explicitInsert: context.mode === "insert" && context.targetTrackId !== undefined,
			copiedExtras: getCopiedElementsExtras(entry),
		});
	},
} satisfies ClipboardHandler<"elements">;

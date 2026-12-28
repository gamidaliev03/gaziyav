import { PasteCommand, type CopiedElementsExtras } from "@/commands/timeline/clipboard/paste";
import { regroupCopies } from "@/timeline/groups";
import { lockstepSounds } from "@/timeline/linkage";
import { findElementOnTrack } from "@/timeline/element-index";
import type { ElementRef, SceneTracks, TimelineTrack } from "@/timeline/types";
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

/** Build from a committed tracks snapshot, including a snapshot taken before a Cut. */
export function buildElementsEntry({tracks, selectedElements, includeLockstep = true}: {
	tracks: SceneTracks;
	selectedElements: readonly ElementRef[];
	includeLockstep?: boolean;
}): ElementsClipboardEntry | null {
	const picked = selectedElements.flatMap(ref => {
		const found = findElementOnTrack({tracks, ...ref});
		return found ? [found] : [];
	});
	// A clip's detached sound in lockstep with it (timeline/linkage.ts isLockstepPair) is copied with it: the copy of a
	// clip whose sound was detached pasted silent (pro-core, 09.11).
	const have = new Set(picked.map(({ element }) => element.id));
	const sounds = includeLockstep ? picked.flatMap(({ element }) =>
		lockstepSounds(tracks, element).flatMap(({ trackId, element: sound }) => {
			const track = tracks.audio.find((t) => t.id === trackId);
			if (!track || have.has(sound.id)) return [];
			have.add(sound.id);
			return [{ track, element: sound }];
		}),
	) : [];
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
}

/** Stage the complete immutable payload before editing. The committed delete's actual missing IDs
 * choose the subset afterwards, so Linkage (including captions with Linkage off) cannot discard
 * a clip absent from the clipboard. No OS clipboard mutation occurs until a successful Cut. */
export function prepareElementsCut(tracks: SceneTracks, selectedElements: readonly ElementRef[]): ((after: SceneTracks) => ElementsClipboardEntry | null) | null {
	const selection = buildElementsEntry({tracks, selectedElements});
	if (!selection) return null;
	const refs = [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap(track =>
		track.elements.map(element => ({trackId:track.id, elementId:element.id})));
	const full = buildElementsEntry({tracks, selectedElements:refs, includeLockstep:false});
	if (!full) return null;
	const selectedIds = getCopiedElementsExtras(selection)!.sourceElementIds;
	const fullExtras = getCopiedElementsExtras(full)!;
	const index = new Map(fullExtras.sourceElementIds.map((id, i) => [id, i]));
	return (after) => {
		const retained = new Set([after.main, ...after.overlay, ...after.audio].flatMap(track => track.elements.map(element => element.id)));
		const removed = fullExtras.sourceElementIds.filter(id => !retained.has(id));
		if (!removed.length) return null;
		// Preserve the clicked anchor and prior read-only lockstep Copy semantics; then add every collateral removal.
		const sourceElementIds = [...new Set([...selectedIds, ...removed])];
		const wanted = new Set(sourceElementIds);
		const items = sourceElementIds.map(id => full.items[index.get(id)!]);
		const transitionsByTrackId = new Map<string, TimelineTransition[]>();
		for (const [trackId, transitions] of fullExtras.transitionsByTrackId ?? []) {
			const matching = transitions.filter(tr => wanted.has(tr.fromElementId) && wanted.has(tr.toElementId));
			if (matching.length) transitionsByTrackId.set(trackId, matching);
		}
		const entry: ElementsClipboardEntry = {type:"elements", items};
		copiedExtrasMap.set(entry, {sourceElementIds, transitionsByTrackId});
		return entry;
	};
}

export const ElementsClipboardHandler = {
	type: "elements",

	canCopy({ selectedElements }) {
		return selectedElements.length > 0;
	},

	copy({ editor, selectedElements }) {
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		return tracks ? buildElementsEntry({tracks, selectedElements}) : null;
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

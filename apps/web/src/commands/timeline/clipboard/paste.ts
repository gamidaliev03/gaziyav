import {
	Command,
	createElementSelectionResult,
	type CommandResult,
} from "@/commands/base-command";
import { EditorCore } from "@/core";
import { toast } from "sonner";
import { t as translate } from "@/i18n";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack, TrackType } from "@/timeline";
import type { ElementClipboardItem } from "@/clipboard";
import { generateUUID } from "@/utils/id";
import {
	applyPlacement,
	buildEmptyTrack,
	resolveTrackPlacement,
	enforceMainTrackStart,
} from "@/timeline/placement";
import { cloneAnimations } from "@/animation";
import { remapEffectParamAnimationOwner } from "@/animation/param-paths";
import { canElementGoOnTrack } from "@/timeline/placement/compatibility";
import { mainTrackCutAt } from "@/timeline/placement/main-track";
import { planSplitTracksAt } from "@/in-out/slice";
import { lockstepSounds } from "@/timeline/linkage";
import { dropOrphanTransitions, remapTrackTransitions } from "@/timeline/orphan-transitions";
import type { TimelineTransition } from "@/transitions/types";
import type { FrameRate } from "opencut-wasm";
import {
	addMediaTime,
	type MediaTime,
	maxMediaTime,
	mediaTime,
	minMediaTime,
	subMediaTime,
	ZERO_MEDIA_TIME,
} from "@/wasm";

/**
 * How a paste meets the clips already on its track:
 * - "insert": splits the clip under the paste point and moves everything after it right by the pasted length;
 * - "over": sparse overwrite — replaces ONLY the merged occupied intervals per destination lane (EDIT-20);
 * - "replace-range": explicit whole-range replacement across the full clipboard envelope on affected lanes.
 */
export type PasteMode = "insert" | "over" | "replace-range";

export interface CopiedElementsExtras {
	sourceElementIds: string[];
	transitionsByTrackId?: ReadonlyMap<string, readonly TimelineTransition[]>;
}

export interface TimeInterval {
	start: MediaTime;
	end: MediaTime;
}

export interface DestructiveTrackRange {
	trackId: string;
	start: MediaTime;
	end: MediaTime;
	hatched: true;
	mode: "over" | "replace-range";
}

export interface PasteOverwritePreviewMeta {
	time: MediaTime;
	mode: "over" | "replace-range";
	sceneId: string | null;
	clipboardRevision: number | null;
	owner: { explicitTarget?: string; session: number; tracks: SceneTracks; selectedTrackId: string | null } | null;
}

let activeDestructivePastePreview: DestructiveTrackRange[] | null = null;
let activePasteOverwriteMeta: PasteOverwritePreviewMeta | null = null;
const destructivePreviewListeners = new Set<() => void>();

export function getActivePasteOverwritePreview(): ReadonlyArray<DestructiveTrackRange> | null {
	return activeDestructivePastePreview;
}

export function getActivePasteOverwriteMeta(): PasteOverwritePreviewMeta | null {
	return activePasteOverwriteMeta;
}

export function setActivePasteOverwritePreview(
	ranges: DestructiveTrackRange[] | null,
	meta?: Partial<PasteOverwritePreviewMeta> | null,
): void {
	if (ranges && ranges.length > 0) {
		activeDestructivePastePreview = [...ranges];
		activePasteOverwriteMeta = {
			time: meta?.time ?? ranges[0].start,
			mode: meta?.mode ?? ranges[0].mode,
			sceneId: meta?.sceneId ?? null,
			clipboardRevision: meta?.clipboardRevision ?? null,
			owner: meta?.owner ?? null,
		};
	} else {
		activeDestructivePastePreview = null;
		activePasteOverwriteMeta = null;
	}
	for (const listener of destructivePreviewListeners) {
		listener();
	}
}

export function subscribePasteOverwritePreview(listener: () => void): () => void {
	destructivePreviewListeners.add(listener);
	return () => {
		destructivePreviewListeners.delete(listener);
	};
}

export function mergeTimeIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
	const valid = intervals
		.filter((iv) => iv.end > iv.start)
		.slice()
		.sort((a, b) => a.start - b.start || a.end - b.end);
	if (valid.length === 0) return [];

	const merged: TimeInterval[] = [{ ...valid[0] }];
	for (let i = 1; i < valid.length; i++) {
		const next = valid[i];
		const last = merged[merged.length - 1];
		if (next.start <= last.end) {
			last.end = maxMediaTime({ a: last.end, b: next.end });
		} else {
			merged.push({ ...next });
		}
	}
	return merged;
}

function findTrackById(tracks: SceneTracks, trackId: string | null | undefined): TimelineTrack | undefined {
	if (!trackId) return undefined;
	return [tracks.main, ...tracks.overlay, ...tracks.audio].find((track) => track.id === trackId);
}

/** If the clicked track belongs to the copied stack, anchor its own layer there. Redirecting the
 * first item onto a different copied layer would put two simultaneous pictures on one track. */
export function overwriteAnchorSource(items: readonly ElementClipboardItem[], target?: string | null): string | undefined {
	return target && items.some(({ trackId }) => trackId === target) ? target : items[0]?.trackId;
}

function insertItemsForTarget(items: readonly ElementClipboardItem[], target: TimelineTrack, explicit: boolean): ElementClipboardItem[] {
	const fromSeveral = new Set(items.map((item) => item.trackId)).size > 1;
	const source = explicit ? overwriteAnchorSource(items, target.id) : target.id;
	return items.filter((item) =>
		canElementGoOnTrack({ elementType: item.element.type, trackType: target.type }) &&
		(!fromSeveral || item.trackId === source),
	);
}

/**
 * Preflights destination tracks and lock state BEFORE cloning persistent nested composition scenes
 * or mutating the timeline (EDIT-17).
 */
export function preflightElementsPaste({
	tracks,
	clipboardItems,
	targetTrackId,
	mode,
	magnet,
	explicitInsert = false,
	time,
}: {
	tracks: SceneTracks;
	clipboardItems: readonly ElementClipboardItem[];
	targetTrackId?: string | null;
	mode?: PasteMode | null;
	magnet: boolean;
	/** Right-click Paste has a concrete destination; unlike keyboard Paste it must not fall back elsewhere. */
	explicitInsert?: boolean;
	time?: MediaTime;
}): { allowed: true } | { allowed: false; reason: "empty" | "locked-track" | "target-unavailable" } {
	if (clipboardItems.length === 0) {
		return { allowed: false, reason: "empty" };
	}

	const fromSeveral = new Set(clipboardItems.map((item) => item.trackId)).size > 1;

	if (mode === "over" || mode === "replace-range") {
		if (!fromSeveral && targetTrackId) {
			const target = findTrackById(tracks, targetTrackId);
			if (
				target &&
				clipboardItems.every((item) =>
					canElementGoOnTrack({ elementType: item.element.type, trackType: target.type }),
				)
			) {
				if (target.locked === true) {
					return { allowed: false, reason: "locked-track" };
				}
				return { allowed: true };
			}
		}

		const bySourceTrack = groupClipboardItemsByTrackId({
			clipboardItems: [...clipboardItems],
		});
		const anchorSourceTrackId = overwriteAnchorSource(clipboardItems, targetTrackId);
		for (const [sourceTrackId, group] of bySourceTrack) {
			const preferredId =
				sourceTrackId === anchorSourceTrackId && targetTrackId ? targetTrackId : sourceTrackId;
			const dest = findTrackById(tracks, preferredId) ?? findTrackById(tracks, sourceTrackId);
			if (
				dest &&
				group.every((item) =>
					canElementGoOnTrack({ elementType: item.element.type, trackType: dest.type }),
				) &&
				dest.locked === true
			) {
				return { allowed: false, reason: "locked-track" };
			}
		}
		return { allowed: true };
	}

	if (mode === "insert" && targetTrackId) {
		const target = findTrackById(tracks, targetTrackId);
		const fits = target ? insertItemsForTarget(clipboardItems, target, explicitInsert) : [];
		if (target && fits.length > 0 && target.locked === true) return { allowed: false, reason: "locked-track" };
		if (explicitInsert) {
			if (!target || !fits.length || time === undefined || !Number.isFinite(time) || time < 0) {
				return { allowed: false, reason: "target-unavailable" };
			}
			// Overlay/audio insert keeps their existing timing. A context paste must fit the selected gap,
			// otherwise use the ordinary Paste shortcut or explicit Paste Over instead of editing another lane.
			if (target.id !== tracks.main.id) {
				const minStart = clipboardItems.reduce((min, item) => Math.min(min, item.element.startTime), Number.POSITIVE_INFINITY);
				const end = fits.reduce((max, item) => Math.max(max, time + item.element.startTime - minStart + item.element.duration), Number.NEGATIVE_INFINITY);
				if (target.elements.some((element) => element.startTime < end && element.startTime + element.duration > time)) {
					return { allowed: false, reason: "target-unavailable" };
				}
				// The main-track magnet may independently shift/pack the remaining copied picture lane.
				// Keep an explicitly anchored audio/overlay lane with its own picture: refuse only where
				// the magnetic plan would move that picture to another time or close its internal gaps.
				if (magnet) {
					const mainCopies = clipboardItems.filter(item => item.trackId === tracks.main.id && !fits.includes(item)).sort((a, b) => a.element.startTime - b.element.startTime);
					if (mainCopies.length) {
						const first = mainCopies[0].element.startTime;
						const cut = mainTrackCutAt({ elements: tracks.main.elements, time });
						let next: number = first;
						for (const { element } of mainCopies) {
							if (element.startTime !== next) return { allowed: false, reason: "target-unavailable" };
							next += element.duration;
						}
						if (cut !== time + first - minStart) return { allowed: false, reason: "target-unavailable" };
					}
				}
			}
		}
	}

	if (
		magnet &&
		tracks.main.locked === true &&
		clipboardItems.some((item) => item.trackId === tracks.main.id)
	) {
		return { allowed: false, reason: "locked-track" };
	}

	return { allowed: true };
}

export function computePasteDestructiveRanges({
	tracks,
	clipboardItems,
	time,
	targetTrackId,
	replaceRange = false,
}: {
	tracks: SceneTracks;
	clipboardItems: readonly ElementClipboardItem[];
	time: MediaTime;
	targetTrackId?: string | null;
	replaceRange?: boolean;
}): DestructiveTrackRange[] {
	const planned = planPasteOverwrite({
		tracks,
		clipboardItems,
		time,
		targetTrackId,
		replaceRange,
	});
	return planned.status === "committed" ? planned.destructiveRanges : [];
}

/**
 * Pure overwrite planner for sparse multi-track selections ("over") and explicit whole-range
 * replacement ("replace-range") (EDIT-20).
 */
export function planPasteOverwrite({
	tracks,
	clipboardItems,
	time,
	targetTrackId,
	replaceRange = false,
	fps = null,
	newId = generateUUID,
	copiedExtras,
}: {
	tracks: SceneTracks;
	clipboardItems: readonly ElementClipboardItem[];
	time: MediaTime;
	targetTrackId?: string | null;
	replaceRange?: boolean;
	fps?: FrameRate | null;
	newId?: () => string;
	copiedExtras?: CopiedElementsExtras;
}):
	| {
			status: "committed";
			tracks: SceneTracks;
			pastedElements: ElementRef[];
			destructiveRanges: DestructiveTrackRange[];
	  }
	| { status: "rejected"; reason: "locked-track" }
	| { status: "unchanged" } {
	if (clipboardItems.length === 0) {
		return { status: "unchanged" };
	}

	const preflight = preflightElementsPaste({
		tracks,
		clipboardItems,
		targetTrackId,
		mode: replaceRange ? "replace-range" : "over",
		magnet: false,
	});
	if (!preflight.allowed) {
		return preflight.reason === "locked-track"
			? { status: "rejected", reason: "locked-track" }
			: { status: "unchanged" };
	}

	const minStart = clipboardItems.reduce(
		(earliest, item) => (item.element.startTime < earliest ? item.element.startTime : earliest),
		clipboardItems[0].element.startTime,
	);

	let workingTracks: SceneTracks = {
		overlay: [...tracks.overlay],
		main: tracks.main,
		audio: [...tracks.audio],
	};

	const ensureTrackForGroup = (
		sourceTrackId: string,
		trackType: TrackType,
		groupItems: readonly ElementClipboardItem[],
		allowTargetOverride: boolean,
	): { trackId: string } | { locked: true } => {
		if (allowTargetOverride && targetTrackId) {
			const target = findTrackById(workingTracks, targetTrackId);
			if (
				target &&
				groupItems.every((item) =>
					canElementGoOnTrack({ elementType: item.element.type, trackType: target.type }),
				)
			) {
				if (target.locked === true) return { locked: true };
				return { trackId: target.id };
			}
		}

		const sourceMatch = findTrackById(workingTracks, sourceTrackId);
		if (
			sourceMatch &&
			groupItems.every((item) =>
				canElementGoOnTrack({ elementType: item.element.type, trackType: sourceMatch.type }),
			)
		) {
			if (sourceMatch.locked === true) return { locked: true };
			return { trackId: sourceMatch.id };
		}

		// Source track came from another scene/project: create a new unlocked track of matching type
		const newTrackId = newId();
		const createdTrack = buildEmptyTrack({ id: newTrackId, type: trackType });
		if (createdTrack.type === "audio") {
			workingTracks = { ...workingTracks, audio: [...workingTracks.audio, createdTrack] };
		} else {
			workingTracks = { ...workingTracks, overlay: [createdTrack, ...workingTracks.overlay] };
		}
		return { trackId: newTrackId };
	};

	const fromSeveral = new Set(clipboardItems.map((item) => item.trackId)).size > 1;
	const anchorSourceTrackId = overwriteAnchorSource(clipboardItems, targetTrackId);

	interface IndexedClipboardItem {
		index: number;
		item: ElementClipboardItem;
	}
	const groupsBySource = new Map<string, IndexedClipboardItem[]>();
	clipboardItems.forEach((item, index) => {
		const list = groupsBySource.get(item.trackId) ?? [];
		list.push({ index, item });
		groupsBySource.set(item.trackId, list);
	});

	const oldToNewElementIds = new Map<string, string>();
	const builtByDestTrack = new Map<
		string,
		{
			elements: TimelineElement[];
			sourceTrackIds: Set<string>;
			localOldToNewIds: Map<string, string>;
		}
	>();

	for (const [sourceTrackId, indexedGroup] of groupsBySource) {
		const resolved = ensureTrackForGroup(
			sourceTrackId,
			indexedGroup[0].item.trackType,
			indexedGroup.map((entry) => entry.item),
			!fromSeveral || sourceTrackId === anchorSourceTrackId,
		);
		if ("locked" in resolved) {
			return { status: "rejected", reason: "locked-track" };
		}

		const destEntry = builtByDestTrack.get(resolved.trackId) ?? {
			elements: [],
			sourceTrackIds: new Set<string>(),
			localOldToNewIds: new Map<string, string>(),
		};
		destEntry.sourceTrackIds.add(sourceTrackId);

		for (const { index, item } of indexedGroup) {
			const oldId = copiedExtras?.sourceElementIds[index];
			const built = buildSinglePastedElement({ item, minStart, time, newId, sourceElementId: oldId });
			if (oldId) {
				oldToNewElementIds.set(oldId, built.id);
				destEntry.localOldToNewIds.set(oldId, built.id);
			}
			destEntry.elements.push(built);
		}
		builtByDestTrack.set(resolved.trackId, destEntry);
	}

	// Both detached audio and transcripts belong to a copied source clip when it is pasted too.
	if (oldToNewElementIds.size > 0) {
		for (const destEntry of builtByDestTrack.values()) {
			destEntry.elements = destEntry.elements.map(element => remapPastedOwner(element, oldToNewElementIds));
		}
	}

	const allBuiltElements = [...builtByDestTrack.values()].flatMap((entry) => entry.elements);
	if (allBuiltElements.length === 0) {
		return { status: "unchanged" };
	}

	const envelopeStart = allBuiltElements.reduce(
		(minVal, el) => minMediaTime({ a: minVal, b: el.startTime }),
		allBuiltElements[0].startTime,
	);
	const envelopeEnd = allBuiltElements.reduce(
		(maxVal, el) => maxMediaTime({ a: maxVal, b: addMediaTime({ a: el.startTime, b: el.duration }) }),
		addMediaTime({ a: allBuiltElements[0].startTime, b: allBuiltElements[0].duration }),
	);

	const intervalsByTrack = new Map<string, TimeInterval[]>();
	const destructiveRanges: DestructiveTrackRange[] = [];
	const modeLabel: "over" | "replace-range" = replaceRange ? "replace-range" : "over";

	for (const [destTrackId, destEntry] of builtByDestTrack) {
		const merged = replaceRange
			? mergeTimeIntervals([{ start: envelopeStart, end: envelopeEnd }])
			: mergeTimeIntervals(
					destEntry.elements.map((el) => ({
						start: el.startTime,
						end: addMediaTime({ a: el.startTime, b: el.duration }),
					})),
				);
		intervalsByTrack.set(destTrackId, merged);
		for (const iv of merged) {
			destructiveRanges.push({
				trackId: destTrackId,
				start: iv.start,
				end: iv.end,
				hatched: true,
				mode: modeLabel,
			});
		}
	}

	// Split once per unique boundary on each affected destination track (leaving untouched tracks completely unsplit!)
	for (const [destTrackId, intervals] of intervalsByTrack) {
		if (intervals.length === 0) continue;
		const boundaries = [...new Set(intervals.flatMap((iv) => [iv.start, iv.end]))].sort(
			(a, b) => a - b,
		);
		workingTracks = planSplitTracksAt({
			tracks: workingTracks,
			times: boundaries,
			fps,
			newId,
			skipLocked: true,
			trackIds: new Set([destTrackId]),
			includeLockstepSounds: true,
		});
	}

	// Collect covered pieces on each affected track + their lockstep detached sounds on unlocked audio tracks
	const coveredByTrack = new Map<string, Set<string>>();
	const soundsGone = new Set<string>();

	for (const [destTrackId, intervals] of intervalsByTrack) {
		const trackNow = findTrackById(workingTracks, destTrackId);
		if (!trackNow || intervals.length === 0) continue;
		const coveredIds = new Set<string>();
		for (const el of trackNow.elements as TimelineElement[]) {
			const elEnd = el.startTime + el.duration;
			const isCovered = intervals.some((iv) => el.startTime >= iv.start && elEnd <= iv.end);
			if (isCovered) {
				coveredIds.add(el.id);
				for (const sound of lockstepSounds(workingTracks, el)) {
					const audioTrack = workingTracks.audio.find((t) => t.id === sound.trackId);
					if (audioTrack?.locked !== true) {
						soundsGone.add(sound.element.id);
					}
				}
			}
		}
		coveredByTrack.set(destTrackId, coveredIds);
	}

	const pastedElements: ElementRef[] = [];

	const updateTrack = <T extends TimelineTrack>(track: T): T => {
		const destEntry = builtByDestTrack.get(track.id);
		const coveredIds = coveredByTrack.get(track.id);
		const hasRemovedSound = (track.elements as TimelineElement[]).some((el) =>
			soundsGone.has(el.id),
		);

		if (!destEntry && !coveredIds?.size && !hasRemovedSound) {
			return track;
		}

		const kept = (track.elements as TimelineElement[]).filter(
			(el) => !coveredIds?.has(el.id) && !soundsGone.has(el.id),
		);
		const incoming = destEntry?.elements ?? [];
		const nextElements = [...kept, ...incoming].sort((a, b) => a.startTime - b.startTime);

		for (const el of incoming) {
			pastedElements.push({ trackId: track.id, elementId: el.id });
		}

		let nextTransitions = (track as TimelineTrack & { transitions?: TimelineTransition[] })
			.transitions;
		if (destEntry && copiedExtras?.transitionsByTrackId) {
			const copiedTransitionsForTrack: TimelineTransition[] = [];
			for (const srcTrackId of destEntry.sourceTrackIds) {
				const found = copiedExtras.transitionsByTrackId.get(srcTrackId);
				if (found?.length) copiedTransitionsForTrack.push(...found);
			}
			const remapped = remapTrackTransitions({
				transitions: copiedTransitionsForTrack,
				elements: nextElements,
				idMap: destEntry.localOldToNewIds,
				newId,
			});
			if (remapped?.length) {
				nextTransitions = [...(nextTransitions ?? []), ...remapped];
			}
		}

		return {
			...track,
			elements: nextElements,
			...(nextTransitions !== undefined ? { transitions: nextTransitions } : {}),
		} as T;
	};

	const finalTracks = dropOrphanTransitions({
		overlay: workingTracks.overlay.map(updateTrack),
		main: updateTrack(workingTracks.main),
		audio: workingTracks.audio.map(updateTrack),
	});

	return {
		status: "committed",
		tracks: finalTracks,
		pastedElements,
		destructiveRanges,
	};
}

export class PasteCommand extends Command {
	private savedState: SceneTracks | null = null;
	/** Redo repeats the first placement, not the current toolbar magnet. */
	private magnetAtPaste?: boolean;
	private pastedElements: { trackId: string; elementId: string }[] = [];
	private readonly time: MediaTime;
	private readonly clipboardItems: ElementClipboardItem[];
	private readonly targetTrackId: string | null;
	private readonly mode: PasteMode | null;
	private readonly replaceRange: boolean;
	private readonly explicitInsert: boolean;
	private readonly copiedExtras?: CopiedElementsExtras;

	constructor({
		time,
		clipboardItems,
		targetTrackId,
		mode,
		replaceRange = false,
		explicitInsert = false,
		copiedExtras,
	}: {
		time: MediaTime;
		clipboardItems: ElementClipboardItem[];
		/** With `mode`: the clips that fit this track go on it at `time`; the rest are placed as before. */
		targetTrackId?: string;
		mode?: PasteMode;
		replaceRange?: boolean;
		explicitInsert?: boolean;
		copiedExtras?: CopiedElementsExtras;
	}) {
		super();
		this.time = time;
		this.clipboardItems = clipboardItems;
		this.targetTrackId = targetTrackId ?? null;
		this.mode = mode ?? null;
		this.replaceRange = replaceRange || mode === "replace-range";
		this.explicitInsert = explicitInsert;
		this.copiedExtras = copiedExtras;
	}

	execute(): CommandResult | undefined {
		if (this.clipboardItems.length === 0) return { status: "unchanged" };

		const editor = EditorCore.getInstance();
		const initialTracks = editor.scenes.getActiveScene().tracks;
		this.savedState = initialTracks;
		this.pastedElements = [];

		const magnet = this.magnetAtPaste ??= editor.command.isRippleEnabled;
		const preflight = preflightElementsPaste({
			tracks: initialTracks,
			clipboardItems: this.clipboardItems,
			targetTrackId: this.targetTrackId,
			mode: this.mode,
			magnet,
			explicitInsert: this.explicitInsert,
			time: this.time,
		});
		if (!preflight.allowed) {
			if (preflight.reason === "locked-track") {
				toast.info(translate("The track is locked: unlock it to edit its clips"), {
					id: "locked-track",
				});
				return { status: "rejected" };
			}
			return { status: "unchanged" };
		}

		// Sparse per-lane overwrite ("over") or explicit whole-range replacement ("replace-range")
		if (this.mode === "over" || this.mode === "replace-range") {
			const fps = editor.project.getActiveOrNull()?.settings.fps ?? null;
			const overwritePlan = planPasteOverwrite({
				tracks: initialTracks,
				clipboardItems: this.clipboardItems,
				time: this.time,
				targetTrackId: this.targetTrackId,
				replaceRange: this.replaceRange,
				fps,
				copiedExtras: this.copiedExtras,
			});
			if (overwritePlan.status === "rejected") {
				toast.info(translate("The track is locked: unlock it to edit its clips"), {
					id: "locked-track",
				});
				return { status: "rejected" };
			}
			if (overwritePlan.status === "unchanged") {
				return { status: "unchanged" };
			}
			setActivePasteOverwritePreview(null);
			this.pastedElements = overwritePlan.pastedElements;
			editor.timeline.updateTracks(overwritePlan.tracks);
			return this.pastedElements.length > 0
				? createElementSelectionResult(this.pastedElements)
				: undefined;
		}

		const globalOldToNew = new Map<string, string>();
		const remaining =
			this.mode === "insert" && this.targetTrackId
				? this.pasteInsertOnTargetTrack(globalOldToNew)
				: this.clipboardItems;
		if (remaining.length === 0) {
			return this.pastedElements.length > 0
				? createElementSelectionResult(this.pastedElements)
				: { status: "unchanged" };
		}

		const minStart = this.clipboardItems.reduce(
			(earliestStartTime, item) =>
				item.element.startTime < earliestStartTime
					? item.element.startTime
					: earliestStartTime,
			this.clipboardItems[0].element.startTime,
		);

		let updatedTracks = editor.scenes.getActiveScene().tracks;
		const itemsByTrackId = groupClipboardItemsByTrackId({
			clipboardItems: remaining,
		});

		// The main track with its magnet (CapCut): its clips go in at the cut nearest the paste time, back to back, and
		// the clips after that cut make room — never over a clip, never a gap. What was copied with them (a title over a
		// clip, its sound) moves as far, so it stays with its clip.
		const mainId = updatedTracks.main.id;
		const mainItems = magnet ? itemsByTrackId.get(mainId) : undefined;
		const mainBuilt = mainItems
			? buildPastedElements({
					items: mainItems,
					minStart,
					time: this.time,
					allItems: this.clipboardItems,
					copiedExtras: this.copiedExtras,
				})
			: null;
		const mainElements = mainBuilt?.elements ?? [];
		const cut = mainElements.length
			? mainTrackCutAt({ elements: updatedTracks.main.elements, time: this.time })
			: null;
		const shift =
			cut === null ? 0 : cut - Math.min(...mainElements.map((element) => element.startTime));


		for (const [trackId, items] of itemsByTrackId) {
			const builtInfo =
				trackId === mainId && mainBuilt
					? mainBuilt
					: buildPastedElements({
							items,
							minStart,
							time: this.time,
							allItems: this.clipboardItems,
							copiedExtras: this.copiedExtras,
						});
			for (const [oldId, nextId] of builtInfo.oldToNew) {
				globalOldToNew.set(oldId, nextId);
			}
			const built = builtInfo.elements;

			const elementsToAdd = shift
				? built.map((element) => ({
						...element,
						startTime: mediaTime({ ticks: Math.max(0, element.startTime + shift) }),
					}))
				: built;

			if (elementsToAdd.length === 0) {
				continue;
			}

			if (cut !== null && trackId === mainId) {
				let end: number = cut;
				const placed = [...elementsToAdd]
					.sort((a, b) => a.startTime - b.startTime)
					.map((element) => {
						const at = end;
						end += element.duration;
						return { ...element, startTime: mediaTime({ ticks: at }) };
					});
				const room = end - cut;
				const main = updatedTracks.main;
				const moved = main.elements.map((element) =>
					element.startTime >= cut
						? { ...element, startTime: mediaTime({ ticks: element.startTime + room }) }
						: element,
				);
				const combinedMainElements = [...moved, ...placed];
				const remappedMainTransitions = remapTrackTransitions({
					transitions: this.copiedExtras?.transitionsByTrackId?.get(trackId),
					elements: combinedMainElements,
					idMap: builtInfo.oldToNew,
				});
				const prevMainTransitions = (
					main as TimelineTrack & { transitions?: TimelineTransition[] }
				).transitions;
				updatedTracks = {
					...updatedTracks,
					main: {
						...main,
						elements: combinedMainElements,
						...(remappedMainTransitions?.length
							? {
									transitions: [
										...(prevMainTransitions ?? []),
										...remappedMainTransitions,
									],
								}
							: {}),
					} as typeof main,
				};
				for (const element of placed) {
					this.pastedElements.push({ trackId: main.id, elementId: element.id });
				}
				continue;
			}

			const trackType = items[0].trackType;
			const sourceTrackIndex = [
				...updatedTracks.overlay,
				updatedTracks.main,
				...updatedTracks.audio,
			].findIndex((track) => track.id === trackId);
			let placementResult = resolveTrackPlacement({
				tracks: updatedTracks,
				trackType,
				timeSpans: elementsToAdd.map((element) => ({
					startTime: element.startTime,
					duration: element.duration,
				})),
				strategy: { type: "aboveSource", sourceTrackIndex },
			});
			// Never place onto a locked existing track during fallback placement: open a new unlocked track above instead.
			if (placementResult?.kind === "existingTrack") {
				const candidateTrack = findTrackById(updatedTracks, placementResult.trackId);
				if (candidateTrack?.locked === true) {
					placementResult = resolveTrackPlacement({
						tracks: updatedTracks,
						trackType,
						timeSpans: elementsToAdd.map((element) => ({
							startTime: element.startTime,
							duration: element.duration,
						})),
						strategy: { type: "alwaysNew", position: "highest" },
					});
				}
			}
			if (!placementResult) {
				continue;
			}

			let elementsForPlacement = elementsToAdd;
			if (placementResult.kind === "existingTrack") {
				const targetTrack =
					placementResult.trackIndex < updatedTracks.overlay.length
						? updatedTracks.overlay[placementResult.trackIndex]
						: placementResult.trackIndex === updatedTracks.overlay.length
							? updatedTracks.main
							: updatedTracks.audio[
									placementResult.trackIndex - updatedTracks.overlay.length - 1
								];
				if (targetTrack?.id === updatedTracks.main.id) {
					const earliestElement = elementsToAdd.reduce((earliest, element) =>
						element.startTime < earliest.startTime ? element : earliest,
					);
					const adjustedEarliestStartTime = enforceMainTrackStart({
						tracks: updatedTracks,
						targetTrackId: targetTrack.id,
						requestedStartTime: earliestElement.startTime,
					});
					const delta = subMediaTime({
						a: adjustedEarliestStartTime,
						b: earliestElement.startTime,
					});

					if (delta !== ZERO_MEDIA_TIME) {
						elementsForPlacement = elementsToAdd.map((element) => ({
							...element,
							startTime: maxMediaTime({
								a: ZERO_MEDIA_TIME,
								b: addMediaTime({ a: element.startTime, b: delta }),
							}),
						}));
					}
				}
			}

			const applied = applyPlacement({
				tracks: updatedTracks,
				placementResult,
				elements: elementsForPlacement,
			});
			if (!applied) {
				continue;
			}

			updatedTracks = applied.updatedTracks;

			const remappedTransitions = remapTrackTransitions({
				transitions: this.copiedExtras?.transitionsByTrackId?.get(trackId),
				elements:
					findTrackById(updatedTracks, applied.targetTrackId)?.elements ??
					elementsForPlacement,
				idMap: builtInfo.oldToNew,
			});
			if (remappedTransitions?.length) {
				const attachTransitions = <T extends TimelineTrack>(t: T): T => {
					if (t.id !== applied.targetTrackId) return t;
					const prev = (t as TimelineTrack & { transitions?: TimelineTransition[] })
						.transitions;
					return {
						...t,
						transitions: [...(prev ?? []), ...remappedTransitions],
					} as T;
				};
				updatedTracks = {
					overlay: updatedTracks.overlay.map(attachTransitions),
					main: attachTransitions(updatedTracks.main),
					audio: updatedTracks.audio.map(attachTransitions),
				};
			}

			for (const element of elementsForPlacement) {
				this.pastedElements.push({
					trackId: applied.targetTrackId,
					elementId: element.id,
				});
			}
		}

		if (this.pastedElements.length === 0) {
			return { status: "unchanged" };
		}

		editor.timeline.updateTracks(relinkInsertedOwners(updatedTracks, this.pastedElements, globalOldToNew));
		return createElementSelectionResult(this.pastedElements);
	}

	/**
	 * The clips that fit the target track go on it at the paste time as an insert; returns
	 * the ones that don't fit (placed the usual way). Uses pure track-scoped splitting.
	 */
	private pasteInsertOnTargetTrack(idMap: Map<string, string>): ElementClipboardItem[] {
		const editor = EditorCore.getInstance();
		const initialTracks = editor.scenes.getActiveScene().tracks;
		const target = findTrackById(initialTracks, this.targetTrackId);
		if (!target || target.locked === true) return this.clipboardItems;

		const fits = insertItemsForTarget(this.clipboardItems, target, this.explicitInsert);
		if (fits.length === 0) return this.clipboardItems;

		const minStart = this.clipboardItems.reduce(
			(min, item) => (item.element.startTime < min ? item.element.startTime : min),
			this.clipboardItems[0].element.startTime,
		);
		const builtInfo = buildPastedElements({
			items: fits,
			minStart,
			time: this.time,
			allItems: this.clipboardItems,
			copiedExtras: this.copiedExtras,
		});
		const pasted = builtInfo.elements;
		const from = this.time;
		const to = mediaTime({
			ticks: pasted.reduce(
				(end, element) => Math.max(end, element.startTime + element.duration),
				from as number,
			),
		});
		const length = to - from;
		// Off the main track a paste never moves what is placed (CapCut): on the track when it is free there, else on a free
		// track (the usual placement).
		const lane = target.id !== initialTracks.main.id;
		if (
			lane &&
			target.elements.some(
				(element) => element.startTime < to && element.startTime + element.duration > from,
			)
		) {
			return this.clipboardItems;
		}

		const fps = editor.project.getActiveOrNull()?.settings.fps ?? null;
		const tracks = lane
			? initialTracks
			: planSplitTracksAt({
					tracks: initialTracks,
					times: [from],
					fps,
					skipLocked: true,
					trackIds: new Set([target.id]),
					includeLockstepSounds: true,
				});

		const targetNow = findTrackById(tracks, target.id);
		const pushedRight = !lane
			? (targetNow?.elements.filter((element) => element.startTime >= from) ?? [])
			: [];
		const soundsPushed = new Set(
			pushedRight.flatMap((clip) =>
				lockstepSounds(tracks, clip)
					.filter(
						(sound) =>
							tracks.audio.find((t) => t.id === sound.trackId)?.locked !== true,
					)
					.map((sound) => sound.element.id),
			),
		);

		const update = <T extends TimelineTrack>(track: T): T => {
			if (track.id !== target.id) {
				if (!track.elements.some((element) => soundsPushed.has(element.id))) return track;
				const elements = (track.elements as TimelineElement[]).map((element) =>
					soundsPushed.has(element.id)
						? ({
								...element,
								startTime: mediaTime({ ticks: element.startTime + length }),
							} as typeof element)
						: element,
				);
				return { ...track, elements } as T;
			}
			const kept = lane
				? (track.elements as TimelineElement[])
				: (track.elements as TimelineElement[]).map((element) =>
						element.startTime >= from
							? ({
									...element,
									startTime: mediaTime({ ticks: element.startTime + length }),
								} as typeof element)
							: element,
					);
			const elements = [...kept, ...pasted].sort((a, b) => a.startTime - b.startTime);
			const remappedTransitions = remapTrackTransitions({
				transitions: this.copiedExtras?.transitionsByTrackId?.get(fits[0].trackId),
				elements,
				idMap: builtInfo.oldToNew,
			});
			const prevTransitions = (
				track as TimelineTrack & { transitions?: TimelineTransition[] }
			).transitions;
			return {
				...track,
				elements,
				...(remappedTransitions?.length
					? { transitions: [...(prevTransitions ?? []), ...remappedTransitions] }
					: {}),
			} as T;
		};

		editor.timeline.updateTracks({
			...tracks,
			main: update(tracks.main),
			overlay: tracks.overlay.map(update),
			audio: tracks.audio.map(update),
		});
		for (const [oldId, newId] of builtInfo.oldToNew) idMap.set(oldId, newId);
		for (const element of pasted) {
			this.pastedElements.push({ trackId: target.id, elementId: element.id });
		}
		return this.clipboardItems.filter((item) => !fits.includes(item));
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}

	getPastedElements(): { trackId: string; elementId: string }[] {
		return this.pastedElements;
	}
}

/** Remap the ownership of a pasted companion, not of originals that share its source. */
function remapPastedOwner(element: TimelineElement, oldToNew: ReadonlyMap<string, string>): TimelineElement {
	if (element.type === "audio" && element.sourceType === "upload" && element.detachedFrom) {
		const source = oldToNew.get(element.detachedFrom);
		if (source) return {...element, detachedFrom: source};
	}
	const oldSource = element.type === "text" ? element.params?.["caption.source"] : undefined;
	if (typeof oldSource === "string") {
		const source = oldToNew.get(oldSource);
		if (source) return {...element, params: {...element.params, "caption.source": source}};
	}
	return element;
}

/** The targeted insert and remaining lanes can be placed in either order. Resolve ownership only
 * after their IDs are known, and only for new elements actually placed (never an original). */
function relinkInsertedOwners(tracks: SceneTracks, refs: readonly ElementRef[], oldToNew: ReadonlyMap<string, string>): SceneTracks {
	if (!oldToNew.size) return tracks;
	const pastedIds = new Set(refs.map(ref => ref.elementId));
	const pastedTracks = new Set(refs.map(ref => ref.trackId));
	const validOwners = new Map([...oldToNew].filter(([,id]) => pastedIds.has(id)));
	let changed = false;
	const remapTrack = <T extends TimelineTrack>(track: T): T => {
		if (!pastedTracks.has(track.id)) return track;
		const elements = (track.elements as TimelineElement[]).map(element => pastedIds.has(element.id) ? remapPastedOwner(element, validOwners) : element);
		if (elements.every((element, i) => element === track.elements[i])) return track;
		changed = true;
		return {...track, elements} as T;
	};
	const overlay = tracks.overlay.map(remapTrack);
	const audio = tracks.audio.map(remapTrack);
	return changed ? {...tracks, overlay, audio} : tracks;
}

function groupClipboardItemsByTrackId({
	clipboardItems,
}: {
	clipboardItems: ElementClipboardItem[];
}): Map<string, ElementClipboardItem[]> {
	const groupedItems = new Map<string, ElementClipboardItem[]>();

	for (const item of clipboardItems) {
		const existingItems = groupedItems.get(item.trackId) ?? [];
		groupedItems.set(item.trackId, [...existingItems, item]);
	}

	return groupedItems;
}

function buildSinglePastedElement({
	item,
	minStart,
	time,
	sourceElementId,
	newId = generateUUID,
}: {
	item: ElementClipboardItem;
	minStart: MediaTime;
	time: MediaTime;
	sourceElementId?: string;
	newId?: () => string;
}): TimelineElement {
	const relativeOffset = subMediaTime({
		a: item.element.startTime,
		b: minStart,
	});
	const startTime = maxMediaTime({
		a: ZERO_MEDIA_TIME,
		b: addMediaTime({ a: time, b: relativeOffset }),
	});
	const newElementId = newId();

	return {
		...item.element,
		id: newElementId,
		startTime,
		params: structuredClone(item.element.params ?? {}),
		animations: cloneAnimations({
			animations: item.element.type === "effect" && item.element.effectType && sourceElementId
				? remapEffectParamAnimationOwner({ animations: item.element.animations, fromEffectId: sourceElementId, toEffectId: newElementId })
				: item.element.animations,
			shouldRegenerateKeyframeIds: true,
		}),
	} as TimelineElement;
}

function buildPastedElements({
	items,
	minStart,
	time,
	allItems,
	copiedExtras,
}: {
	items: ElementClipboardItem[];
	minStart: MediaTime;
	time: MediaTime;
	allItems?: readonly ElementClipboardItem[];
	copiedExtras?: CopiedElementsExtras;
}): { elements: TimelineElement[]; oldToNew: Map<string, string> } {
	const elementsToAdd: TimelineElement[] = [];
	const oldToNew = new Map<string, string>();

	for (const item of items) {
		const index = allItems?.indexOf(item) ?? -1;
		const oldId = index >= 0 ? copiedExtras?.sourceElementIds[index] : undefined;
		const built = buildSinglePastedElement({ item, minStart, time, sourceElementId: oldId });
		if (oldId) oldToNew.set(oldId, built.id);
		elementsToAdd.push(built);
	}

	return { elements: elementsToAdd, oldToNew };
}

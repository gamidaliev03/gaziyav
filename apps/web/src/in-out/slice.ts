import { splitAnimationsAtTime } from "@/animation";
import { remapEffectParamAnimationOwner } from "@/animation/param-paths";
import type { EditorCore } from "@/core";
import { getSourceSpanAtClipTime, splitRetimeAtClipTime } from "@/retime";
import { isRetimableElement } from "@/timeline";
import { splitBeats } from "@/timeline/beats";
import { lockstepSounds, remapSplitAudioOwners } from "@/timeline/linkage";
import { dropOrphanTransitions } from "@/timeline/orphan-transitions";
import type { Bookmark, ElementRef, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { addMediaTime, type MediaTime, mediaTime, roundMediaTime, subMediaTime } from "@/wasm";
import type { FrameRate } from "opencut-wasm";
import { keepRange } from "./keep-range";
import { OUTER_MIX, readOuterMix } from "@/montage/compound-sound";
import { isComposition } from "@/montage/flatten";
import { readMixSettings } from "@/sounds/mix/fades";
import type { InOutRange } from "./store";

export { keepRange };

function withoutSplitEdge(
	element: TimelineElement,
	side: "in" | "out",
): { params?: TimelineElement["params"] } {
	const params = (element.params ?? null) as Record<string, unknown> | null;
	if (!params) return {};
	const fadeKey = side === "in" ? "fadeIn" : "fadeOut";
	const animKey = side === "in" ? "anim.in" : "anim.out";
	const fade = typeof params[fadeKey] === "number" && (params[fadeKey] as number) > 0;
	const anim = typeof params[animKey] === "string" && params[animKey] !== "none";
	if (!fade && !anim) return {};
	return {
		params: {
			...params,
			...(fade ? { [fadeKey]: 0 } : {}),
			...(anim ? { [animKey]: "none" } : {}),
		} as TimelineElement["params"],
	};
}

function expandWithLockstepSounds(tracks: SceneTracks, refs: readonly ElementRef[]): ElementRef[] {
	const out = [...refs];
	const have = new Set(refs.map((ref) => ref.elementId));
	for (const track of [tracks.main, ...tracks.overlay]) {
		for (const clip of track.elements) {
			if (!refs.some((ref) => ref.trackId === track.id && ref.elementId === clip.id)) continue;
			for (const sound of lockstepSounds(tracks, clip)) {
				if (
					have.has(sound.element.id) ||
					tracks.audio.find((t) => t.id === sound.trackId)?.locked === true
				) {
					continue;
				}
				have.add(sound.element.id);
				out.push({ trackId: sound.trackId, elementId: sound.element.id });
			}
		}
	}
	return out;
}

function elementsCrossing(
	tracks: SceneTracks,
	time: number,
	skipLocked: boolean,
	trackIds?: ReadonlySet<string>,
): ElementRef[] {
	const result: ElementRef[] = [];
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		if (skipLocked && track.locked === true) continue;
		if (trackIds && !trackIds.has(track.id)) continue;
		for (const element of track.elements) {
			if (time > element.startTime && time < element.startTime + element.duration) {
				result.push({ trackId: track.id, elementId: element.id });
			}
		}
	}
	return result;
}

function splitTracksOnceAt({
	tracks,
	splitTime,
	targets,
	newId,
}: {
	tracks: SceneTracks;
	splitTime: MediaTime;
	targets: readonly ElementRef[];
	newId: () => string;
}): SceneTracks {
	if (targets.length === 0) return tracks;

	let anyChanged = false;
	const splitRightIds = new Map<string, string>();

	const splitTrack = <TTrack extends { id: string; elements: TimelineElement[] }>(
		track: TTrack,
	): TTrack => {
		const elementsToSplit = targets.filter((target) => target.trackId === track.id);
		if (elementsToSplit.length === 0) return track;

		const rightIds = new Map<string, string>();
		let trackChanged = false;

		const elements = track.elements.flatMap((element) => {
			const shouldSplit = elementsToSplit.some((target) => target.elementId === element.id);
			if (!shouldSplit) return [element];

			const effectiveStart = element.startTime;
			const effectiveEnd = element.startTime + element.duration;
			if (splitTime <= effectiveStart || splitTime >= effectiveEnd) {
				return [element];
			}

			trackChanged = true;
			const relativeTime = subMediaTime({
				a: splitTime,
				b: element.startTime,
			});
			const leftVisibleDuration = relativeTime;
			const rightVisibleDuration = subMediaTime({
				a: element.duration,
				b: relativeTime,
			});
			const retimeRef = isRetimableElement(element) ? element.retime : undefined;
			const leftSourceSpan = roundMediaTime({
				time: getSourceSpanAtClipTime({
					clipTime: leftVisibleDuration,
					retime: retimeRef,
					duration: element.duration,
				}),
			});
			const totalSourceSpan = roundMediaTime({
				time: getSourceSpanAtClipTime({
					clipTime: element.duration,
					retime: retimeRef,
					duration: element.duration,
				}),
			});
			const splitRetime = splitRetimeAtClipTime({
				retime: retimeRef,
				splitClipTime: relativeTime,
				duration: element.duration,
			});
			const rightSourceSpan = subMediaTime({
				a: totalSourceSpan,
				b: leftSourceSpan,
			});
			const { leftAnimations, rightAnimations } = splitAnimationsAtTime({
				animations: element.animations,
				splitTime: relativeTime,
				shouldIncludeSplitBoundary: true,
			});
			const leftTrimEnd = addMediaTime({
				a: element.trimEnd,
				b: rightSourceSpan,
			});
			const rightTrimStart = addMediaTime({
				a: element.trimStart,
				b: leftSourceSpan,
			});
			const splitBeatMarks = splitBeats({
				beats: element.beats,
				at: relativeTime,
				duration: element.duration,
			});
			const secondElementId = newId();
			rightIds.set(element.id, secondElementId);
			splitRightIds.set(element.id, secondElementId);

			return [
				{
					...element,
					duration: leftVisibleDuration,
					trimEnd: leftTrimEnd,
					animations: leftAnimations,
					beats: splitBeatMarks.left,
					...(retimeRef !== undefined ? { retime: splitRetime.left } : {}),
					...withoutSplitEdge(element, "out"),
				},
				{
					...element,
					id: secondElementId,
					startTime: splitTime,
					duration: rightVisibleDuration,
					trimStart: rightTrimStart,
					// The new right layer owns its standalone primary effect; stacked effects keep their IDs.
					animations: element.type === "effect" && element.effectType
						? remapEffectParamAnimationOwner({ animations: rightAnimations, fromEffectId: element.id, toEffectId: secondElementId })
						: rightAnimations,
					beats: splitBeatMarks.right,
					...(retimeRef !== undefined ? { retime: splitRetime.right } : {}),
					...withoutSplitEdge(element, "in"),
				},
			];
		});

		if (!trackChanged) return track;
		anyChanged = true;

		const list = (track as { transitions?: Array<{ fromElementId: string; toElementId: string }> })
			.transitions;
		const transitions = list?.some((t) => rightIds.has(t.fromElementId))
			? list.map((t) =>
					rightIds.has(t.fromElementId)
						? { ...t, fromElementId: rightIds.get(t.fromElementId) as string }
						: t,
				)
			: list;
		return {
			...track,
			elements,
			...(transitions !== list ? { transitions } : {}),
		} as TTrack;
	};

	const nextTracks: SceneTracks = {
		overlay: tracks.overlay.map((track) => splitTrack(track)),
		main: splitTrack(tracks.main),
		audio: tracks.audio.map((track) => splitTrack(track)),
	};

	return anyChanged ? dropOrphanTransitions(remapSplitAudioOwners(tracks, nextTracks, splitRightIds)) : tracks;
}

/**
 * Pure, side-effect-free split planner accepting immutable tracks, optional rational FPS,
 * boundary ticks, and an ID factory (EDIT-15). Never mutates live editor state, scenes,
 * preview overlays, selection, undo history, or save dirty flags.
 */
export function planSplitTracksAt({
	tracks,
	times,
	fps: _fps,
	newId = generateUUID,
	skipLocked = false,
	trackIds,
	includeLockstepSounds = true,
}: {
	tracks: SceneTracks;
	times: readonly number[];
	fps?: FrameRate | null;
	newId?: () => string;
	skipLocked?: boolean;
	trackIds?: ReadonlySet<string>;
	includeLockstepSounds?: boolean;
}): SceneTracks {
	const uniqueSortedTimes = [
		...new Set(
			times
				.filter((t) => Number.isFinite(t))
				.map((t) => Math.round(t)),
		),
	].sort((a, b) => a - b);

	let current = tracks;
	for (const tick of uniqueSortedTimes) {
		const crossing = elementsCrossing(current, tick, skipLocked, trackIds);
		if (crossing.length === 0) continue;
		const targets = includeLockstepSounds
			? expandWithLockstepSounds(current, crossing)
			: crossing;
		current = splitTracksOnceAt({
			tracks: current,
			splitTime: mediaTime({ ticks: tick }),
			targets,
			newId,
		});
	}
	return current;
}

/**
 * An export range is a window of the authored sound, not a new edit. Ordinary Split clears
 * the cut edge's fades, and a shortened clip re-scales overlapping fades to its new duration.
 * For the temporary export snapshot only, use the existing outer gain envelope at its original
 * clip start/duration (in the marked timeline's new zero-origin coordinates). No new mixer
 * state or saved parameter is needed; the same equal-power fade math is used.
 */
function withRangeAudioFades(tracks: SceneTracks, range: InOutRange): SceneTracks {
	const map = <T extends TimelineTrack>(track: T): T => ({
		...track,
		elements: track.elements.map(element => {
			if (element.type !== "video" && element.type !== "audio" && !isComposition(element)) return element;
			const end = element.startTime + element.duration;
			if (end <= range.start || element.startTime >= range.end) return element;
			const outer = readOuterMix(element.params);
			const { fadeIn, fadeOut } = readMixSettings(element);
			const cut = element.startTime < range.start || end > range.end;
			const carryFade = cut && (fadeIn > 0 || fadeOut > 0);
			if (!carryFade && outer.length === 0) return element;
			const shifted = outer.map(layer => ({ ...layer, start: layer.start - range.start }));
			const layers = carryFade
				? [...shifted, { start: element.startTime - range.start, duration: element.duration, fadeIn, fadeOut }]
				: shifted;
			return {
				...element,
				params: {
					...element.params,
					...(carryFade ? { fadeIn: 0, fadeOut: 0 } : {}),
					[OUTER_MIX]: layers,
				} as unknown as TimelineElement["params"],
			};
		}),
	}) as T;
	return { ...tracks, main: map(tracks.main), overlay: tracks.overlay.map(map), audio: tracks.audio.map(map) };
}

/**
 * Pure slice planner cutting immutable tracks (and optional bookmarks) to `[range.start, range.end)`
 * shifted to start at 0, preserving linked audio, transitions, speed ramps, markers, and keyframes.
 */
export function planSliceSceneToRange({
	tracks,
	range,
	fps,
	bookmarks = [],
	newId = generateUUID,
}: {
	tracks: SceneTracks;
	range: InOutRange;
	fps?: FrameRate | null;
	bookmarks?: readonly Bookmark[];
	newId?: () => string;
}): { tracks: SceneTracks; bookmarks: Bookmark[] } {
	const cut = planSplitTracksAt({
		tracks: withRangeAudioFades(tracks, range),
		times: [range.start, range.end],
		fps,
		newId,
	});
	const slicedTracks = keepRange({
		tracks: cut,
		range,
	});
	const slicedBookmarks: Bookmark[] = bookmarks
		.filter((bm) => bm.time >= range.start && bm.time < range.end)
		.map((bm) => {
			const shiftedTime = mediaTime({ ticks: Math.round(bm.time - range.start) });
			const clampedDuration =
				bm.duration !== undefined
					? mediaTime({
							ticks: Math.max(0, Math.min(bm.duration, Math.round(range.end - bm.time))),
						})
					: undefined;
			return {
				...bm,
				time: shiftedTime,
				...(clampedDuration !== undefined ? { duration: clampedDuration } : {}),
			};
		});
	return { tracks: slicedTracks, bookmarks: slicedBookmarks };
}

export function planSliceTracksToRange({
	tracks,
	range,
	fps,
	newId = generateUUID,
}: {
	tracks: SceneTracks;
	range: InOutRange;
	fps?: FrameRate | null;
	newId?: () => string;
}): SceneTracks {
	return planSliceSceneToRange({ tracks, range, fps, newId }).tracks;
}

/**
 * Purely splits a snapshot of the active scene's tracks at `times` without mutating
 * the live scene, clearing previews, updating timestamps, or notifying SaveManager.
 */
export function splitActiveSceneAt({
	editor,
	times,
	newId = generateUUID,
	skipLocked = false,
}: {
	editor: EditorCore;
	times: number[];
	newId?: () => string;
	skipLocked?: boolean;
}): SceneTracks {
	const tracks = editor.scenes.getActiveScene().tracks;
	const fps = editor.project.getActiveOrNull()?.settings.fps ?? null;
	return planSplitTracksAt({
		tracks,
		times,
		fps,
		newId,
		skipLocked,
	});
}

/** Purely slices a snapshot of the active scene's tracks to the In→Out range and shifts it to 0. */
export function sliceActiveSceneToRange({
	editor,
	range,
	newId = generateUUID,
}: {
	editor: EditorCore;
	range: InOutRange;
	newId?: () => string;
}): SceneTracks {
	const tracks = editor.scenes.getActiveScene().tracks;
	const fps = editor.project.getActiveOrNull()?.settings.fps ?? null;
	return planSliceTracksToRange({
		tracks,
		range,
		fps,
		newId,
	});
}

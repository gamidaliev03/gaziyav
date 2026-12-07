// Where Auto color's result is written, and what it reads for an adjustment layer (pure: tracks in, tracks out).
//
// A clip keeps its colour correction as its Color effect (the one its Color tab edits; added when missing). An
// adjustment or filter layer IS a colour correction: the result goes into the layer's own parameters. A layer has no
// picture of its own, so it is balanced from the picture UNDER it: the composite of every track below the layer's
// track, without the layer and without anything above it.
import { withColorEffect } from "@/effects/effect-order";
import type { Effect } from "@/effects/types";
import type { ParamValues } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";

/** The id of the colour correction effect (effects/definitions/studio/color.ts COLOR_EFFECT_TYPE; kept here so the table stays light). */
export const COLOR_EFFECT = "studio.color";

export interface ColorChange {
	trackId: string;
	elementId: string;
	params: ParamValues;
}

const isLayer = (element: TimelineElement) => element.type === "effect";
const hasEffects = (element: TimelineElement): element is TimelineElement & { effects?: Effect[] } =>
	element.type === "video" || element.type === "image" || element.type === "text" || element.type === "sticker" || element.type === "graphic";

/**
 * The tracks with each change merged in: into a clip's Color effect (switched on; made by `newColorEffect` when the
 * clip has none), into a colour layer's own parameters. Anything else is left as it is. One snapshot = one ⌘Z.
 */
export function withColorParams(tracks: SceneTracks, changes: readonly ColorChange[], newColorEffect: () => Effect): SceneTracks {
	const byId = new Map(changes.map((change) => [change.elementId, change]));
	const patch = (element: TimelineElement): TimelineElement => {
		const change = byId.get(element.id);
		if (!change) return element;
		if (isLayer(element)) {
			if (element.type !== "effect" || element.effectType !== COLOR_EFFECT) return element;
			return { ...element, params: { ...element.params, ...change.params } };
		}
		if (!hasEffects(element)) return element;
		const effects = element.effects ?? [];
		const existing = effects.find((effect) => effect.type === COLOR_EFFECT);
		const next = existing
			? effects.map((effect) => (effect.id === existing.id ? { ...effect, enabled: true, params: { ...effect.params, ...change.params } } : effect))
			: withColorEffect(effects, (() => {
					const made = newColorEffect();
					return { ...made, params: { ...made.params, ...change.params } };
				})());
		return { ...element, effects: next } as TimelineElement;
	};
	const patchTrack = <T extends { elements: TimelineElement[] }>(track: T): T => {
		if (!track.elements.some((element) => byId.has(element.id))) return track;
		return { ...track, elements: track.elements.map(patch) } as T;
	};
	return {
		...tracks,
		overlay: tracks.overlay.map((track) => patchTrack(track as unknown as { elements: TimelineElement[] }) as unknown as (typeof tracks.overlay)[number]),
		main: patchTrack(tracks.main as unknown as { elements: TimelineElement[] }) as unknown as typeof tracks.main,
	};
}

/**
 * What a layer on overlay track `trackId` sees: every track under it (the overlay tracks below, the main track), the
 * layer's own track and everything above it left out. Null when the track is not an overlay track of these tracks.
 */
export function tracksUnderLayer(tracks: SceneTracks, trackId: string): SceneTracks | null {
	const index = tracks.overlay.findIndex((track) => track.id === trackId);
	if (index < 0) return null;
	return { ...tracks, overlay: tracks.overlay.slice(index + 1) };
}

/**
 * The element alone on the canvas, as it stands, without its own colour correction: what Auto color reads for a
 * compound clip, which has no file to decode. Null when not found.
 */
export function tracksOfElementAlone(tracks: SceneTracks, trackId: string, elementId: string): SceneTracks | null {
	const bare = (element: TimelineElement): TimelineElement =>
		hasEffects(element) && element.effects?.some((effect) => effect.type === COLOR_EFFECT)
			? ({ ...element, effects: element.effects.filter((effect) => effect.type !== COLOR_EFFECT) } as TimelineElement)
			: element;
	const only = <T extends { elements: unknown[] }>(track: T, element: TimelineElement | null): T =>
		({ ...track, elements: element ? [bare(element)] : [], transitions: [], hidden: false }) as unknown as T;
	const find = (track: { id: string; elements: unknown[] }) => (track.id === trackId ? ((track.elements as TimelineElement[]).find((element) => element.id === elementId) ?? null) : null);
	const onMain = find(tracks.main);
	if (onMain) return { ...tracks, overlay: [], main: only(tracks.main, onMain) };
	const track = tracks.overlay.find((candidate) => candidate.id === trackId);
	const element = track ? find(track) : null;
	if (!track || !element) return null;
	return { ...tracks, overlay: [only(track, element)], main: only(tracks.main, null) };
}

/** The moments (ticks) a span is looked at: 20 %, 50 % and 80 % in, never past the timeline's last frame. */
export function sampleTimes(start: number, duration: number, lastFrame: number): number[] {
	const times = [0.2, 0.5, 0.8].map((q) => Math.max(0, Math.min(Math.round(start + duration * q), lastFrame)));
	return times.filter((time, i) => times.indexOf(time) === i);
}

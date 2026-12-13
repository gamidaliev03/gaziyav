import type { AnimationPath, ElementAnimations } from "@/animation/types";
import type { EditorCore } from "@/core";
import type { ParamValue } from "@/params";
import { type ElementParamDefinition, getElementParams, writeElementParamValue } from "@/params/registry";
import type { TimelineElement } from "@/timeline";

export type ParamReset = { param: ElementParamDefinition; value: ParamValue; path?: AnimationPath };

/** The clip's animations without the given parameters' keys (undefined when nothing is left). */
export function removeAnimationPaths({
	animations,
	paths,
}: {
	animations: ElementAnimations | undefined;
	paths: Iterable<AnimationPath>;
}): ElementAnimations | undefined {
	if (!animations) return undefined;
	const remove = new Set(paths);
	const kept = Object.fromEntries(Object.entries(animations).filter(([path]) => !remove.has(path)));
	return Object.keys(kept).length > 0 ? kept : undefined;
}

/** The reset ↺: the parameters' keys go and their default values come back, as one patch. */
export function buildResetPatch({ element, entries }: { element: TimelineElement; entries: ParamReset[] }): Partial<TimelineElement> {
	let next = element;
	for (const { param, value } of entries) next = writeElementParamValue({ element: next, param, value });
	// Including unchanged timing fields would run the trim and speed rules on a parameter reset.
	const changed = Object.entries(next).filter(([key, value]) => value !== element[key as keyof TimelineElement]);
	const patch: Partial<TimelineElement> = Object.fromEntries(changed);
	const paths = entries.map((entry) => entry.path ?? entry.param.key);
	if (paths.some((path) => element.animations?.[path])) {
		patch.animations = removeAnimationPaths({ animations: element.animations, paths });
	}
	return patch;
}

/** Resets parameters of one clip (row ↺ or the section's ↺): keys removed, defaults back — one ⌘Z. */
export function resetParams({
	editor,
	trackId,
	element,
	entries,
}: {
	editor: EditorCore;
	trackId: string;
	element: TimelineElement;
	entries: ParamReset[];
}): void {
	if (entries.length === 0) return;
	editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch: buildResetPatch({ element, entries }) }] });
}

const TRANSFORM_PARAM_KEYS = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"];

/**
 * The reset ↺ of a row with several clips chosen: the same as for one clip — the parameters' keys go and their
 * default values come back — for every chosen clip in one step (one ⌘Z). Each clip's own parameters are looked up in
 * it, so a clip that does not have the parameter at all is left alone.
 */
export function resetParamsOfClips({
	editor,
	clips,
	entriesFor,
}: {
	editor: EditorCore;
	clips: Array<{ trackId: string; element: TimelineElement }>;
	/** The parameters to reset in this clip (their values: the defaults, or a flip kept as a flip). */
	entriesFor: (element: TimelineElement) => ParamReset[];
}): void {
	// Another edit can commit between rendering the selection and activating reset.
	const current = editor.timeline.getElementsWithTracks({
		elements: clips.map(({ trackId, element }) => ({ trackId, elementId: element.id })),
	});
	const updates = current.flatMap(({ track, element }) => {
		const params = getElementParams({ element });
		const entries = entriesFor(element).flatMap((entry) => {
			const own = params.find((candidate) => candidate.key === entry.param.key);
			return own ? [{ ...entry, param: own }] : [];
		});
		if (entries.length === 0) return [];
		return [{ trackId: track.id, elementId: element.id, patch: buildResetPatch({ element, entries }) }];
	});
	if (updates.length > 0) editor.timeline.updateElements({ updates });
}

/** ⌥⇧R: Transform of every given clip back to defaults with its keys gone (flips too), one ⌘Z for all. */
export function resetTransform({ editor, clips }: { editor: EditorCore; clips: Array<{ trackId: string; element: TimelineElement }> }): number {
	const updates = clips.flatMap(({ trackId, element }) => {
		const params = getElementParams({ element });
		const own = element as { params?: Record<string, unknown>; animations?: Record<string, unknown> };
		const entries = TRANSFORM_PARAM_KEYS.flatMap((key) => {
			const param = params.find((candidate) => candidate.key === key);
			if (!param) return [];
			// already at its default and not animated: nothing to reset (no empty undo step — register A5)
			const current = own.params?.[key];
			if (!own.animations?.[key] && (current === undefined || current === param.default)) return [];
			return [{ param, value: param.default }];
		});
		return entries.length > 0 ? [{ trackId, elementId: element.id, patch: buildResetPatch({ element, entries }) }] : [];
	});
	if (updates.length > 0) editor.timeline.updateElements({ updates });
	return updates.length;
}

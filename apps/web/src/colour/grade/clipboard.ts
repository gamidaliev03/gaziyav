// «Copy grade» / «Paste grade»: the whole grade of a clip or an adjustment layer — its Color effect's settings and its
// grade nodes in order — onto every selected clip and layer, replacing their grade, as one ⌘Z step.
// Each node carries its keyframes to the destination clip or adjustment layer.
import { buildEffectParamPath, parseEffectParamPath, filterSelectedKeyframesForRemovedPaths } from "@/animation/effect-param-channel";
import { cloneAnimations } from "@/animation/keyframes";
import type { ElementAnimations } from "@/animation/types";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { EditorCore } from "@/core";
import { buildDefaultEffectInstance } from "@/effects";
import { type Target, resolveElementColorTarget, tracksNow, withParams } from "@/effects/components/adjustment-view";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import type { Effect } from "@/effects/types";
import type { ParamValues } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { findElementOnTrack } from "@/timeline/element-index";
import { isTrackLocked } from "@/timeline/track-lock";
import { generateUUID } from "@/utils/id";
import { create } from "zustand";
import { findElement, replaceNodes, withEffects } from "./edit";
import { COLOR_MASK_TRACK_KEY, colorMaskTrack } from "./secondaries/tracked-mask";

export interface CopiedGrade {
	/** The Color effect's settings (null: the source had none). */
	color: ParamValues | null;
	nodes: Array<{ params: ParamValues; enabled: boolean; /** The node's keyframes by setting (a clip's). */ keys?: Record<string, unknown> }>;
}

const animationsOf = (element: TimelineElement | null): ElementAnimations | undefined =>
	element && "animations" in element ? (element.animations as ElementAnimations | undefined) : undefined;

/** The keyframes of one node, by its setting's key. */
function nodeKeys(animations: ElementAnimations | undefined, nodeId: string): Record<string, unknown> | undefined {
	if (!animations) return undefined;
	const out: Record<string, unknown> = {};
	for (const [path, data] of Object.entries(animations)) {
		const parsed = parseEffectParamPath({ propertyPath: path });
		if (parsed?.effectId === nodeId) out[parsed.paramKey] = data;
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

/** The copied grade (one per session, like the effect clipboard). */
export const useGradeClipboard = create<{ grade: CopiedGrade | null }>(() => ({ grade: null }));

export function gradeOf(target: Target, tracks: SceneTracks | null = tracksNow()): CopiedGrade {
	const element = findElement(tracks, target) ?? target.element;
	const effects = ("effects" in element ? element.effects : undefined) ?? [];
	const color =
		target.kind === "layer" ? (element.type === "effect" && element.effectType ? element.params : null) : (effects.find((e) => e.type === COLOR_EFFECT_TYPE)?.params ?? null);
	return {
		color: color ? { ...color } : null,
		nodes: effects.filter((e) => e.type === GRADE_EFFECT_TYPE).map((e) => {
			const keys = nodeKeys(animationsOf(element), e.id);
			return { params: { ...e.params }, enabled: e.enabled, ...(keys ? { keys: structuredClone(keys) } : {}) };
		}),
	};
}

export function copyGrade(target: Target): CopiedGrade {
	const grade = gradeOf(target);
	useGradeClipboard.setState({ grade });
	return grade;
}

/** Every selected element that can be graded, as a target. */
export function selectedTargets(): Target[] {
	const editor = EditorCore.getInstance();
	return editor.timeline
		.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.flatMap(({ track, element }): Target[] => {
			if (isTrackLocked(track)) return [];
			const target = resolveElementColorTarget(track.id, element);
			return target ? [target] : [];
		});
}

/** The tracks with `grade` put on `target` in place of its own. */
export function withGrade(tracks: SceneTracks, target: Target, grade: CopiedGrade): SceneTracks {
	const element = findElement(tracks, target);
	const nodes: Effect[] = grade.nodes.map((n) => {
		const params = { ...n.params };
		const track = colorMaskTrack(params);
		if (track && (element?.type !== "video" || element.mediaId !== track.mediaId)) delete params[COLOR_MASK_TRACK_KEY];
		return { id: generateUUID(), type: GRADE_EFFECT_TYPE, params, enabled: n.enabled };
	});
	let next = tracks;
	const neutral = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
	if (target.kind === "layer") {
		if (grade.color || (element?.type === "effect" && element.effectType)) {
			next = withParams(next, target, { ...(grade.color ?? neutral) });
		}
	} else if (grade.color) {
		next = withParams(next, target, { ...grade.color });
	} else {
		// the source had no Color effect: the target's goes too
		next = withEffects(next, target, (effects) => effects.filter((e) => e.type !== COLOR_EFFECT_TYPE));
	}
	const originalEffects = (element as { effects?: Effect[] } | null)?.effects ?? [];
	const oldIds = new Set(originalEffects.filter(e => e.type === GRADE_EFFECT_TYPE || (!grade.color && target.kind === "clip" && e.type === COLOR_EFFECT_TYPE)).map(e => e.id));
	// Resetting a primary adjustment to neutral must also clear its animation, otherwise the old settings
	// still render at keyed frames. On clips, removing Color must not leave dangling keyframe paths.
	if (!grade.color && target.kind === "layer" && element?.type === "effect" && element.effectType === COLOR_EFFECT_TYPE) oldIds.add(element.id);
	next = withEffects(next, target, (effects) => replaceNodes(effects, nodes));
	return withNodeKeys(next, target, oldIds, grade.nodes.map((n, i) => ({ id: nodes[i].id, keys: n.keys })));
}

/** The clip's animations without its old nodes' keys and with the pasted nodes' keys under their new ids. */
function withNodeKeys(tracks: SceneTracks, target: Target, oldIds: Set<string>, added: Array<{ id: string; keys?: Record<string, unknown> }>): SceneTracks {
	const element = findElement(tracks, target);
	const before = animationsOf(element);
	if (!element || (!before && added.every((a) => !a.keys))) return tracks;
	const animations: Record<string, unknown> = {};
	for (const [path, data] of Object.entries(before ?? {})) {
		const parsed = parseEffectParamPath({ propertyPath: path });
		if (!parsed || !oldIds.has(parsed.effectId)) animations[path] = data;
	}
	const pasted = Object.fromEntries(added.flatMap(({ id, keys }) =>
		Object.entries(keys ?? {}).map(([paramKey, data]) => [buildEffectParamPath({ effectId: id, paramKey }), data]),
	)) as ElementAnimations;
	Object.assign(animations, cloneAnimations({ animations: pasted, shouldRegenerateKeyframeIds: true }));
	const patched = { ...element, animations: (Object.keys(animations).length > 0 ? animations : undefined) as ElementAnimations | undefined } as TimelineElement;
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === target.trackId ? ({ ...track, elements: track.elements.map((e) => (e.id === element.id ? patched : e)) } as T) : track;
	return { ...tracks, main: patchTrack(tracks.main), overlay: tracks.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"] };
}

/** Puts the copied grade on every target; one ⌘Z. Returns how many were changed. */
export function pasteGrade(targets: Target[], grade: CopiedGrade | null = useGradeClipboard.getState().grade): number {
	if (!grade || targets.length === 0) return 0;
	const before = tracksNow();
	if (!before) return 0;
	let after = before;
	let changed = 0;
	const editor = EditorCore.getInstance();
	let selectedKeyframes = editor.selection.getSelectedKeyframes();
	let anchorKeyframe = editor.selection.getKeyframeSelectionAnchor();
	let selectionChanged = false;
	const seen = new Set<string>();
	for (const requested of targets) {
		const ref = { trackId: requested.trackId, elementId: requested.element.id };
		const key = JSON.stringify(ref);
		if (seen.has(key)) continue;
		seen.add(key);
		const found = findElementOnTrack({ tracks: after, ...ref });
		if (!found || isTrackLocked(found.track)) continue;
		const target = resolveElementColorTarget(ref.trackId, found.element);
		if (!target) continue;
		const next = withGrade(after, target, grade);
		if (next !== after) {
			const remaining = animationsOf(findElementOnTrack({ tracks: next, ...ref })?.element ?? null) ?? {};
			const removedPaths = Object.keys(animationsOf(found.element) ?? {}).filter(path => !(path in remaining));
			const pruned = filterSelectedKeyframesForRemovedPaths({ ...ref, selectedKeyframes, anchorKeyframe, removedPaths });
			selectedKeyframes = pruned.selectedKeyframes;
			anchorKeyframe = pruned.anchorKeyframe;
			selectionChanged ||= pruned.changed;
			after = next;
			changed++;
		}
	}
	if (!changed) return 0;
	const command = editor.command;
	command.execute({ command: new TracksSnapshotCommand({ before, after,
		selectionPatch: selectionChanged ? { selectedKeyframes, keyframeSelectionAnchor: anchorKeyframe } : undefined,
	}) });
	return command.getLastCommitStatus() === "committed" ? changed : 0;
}

// Editing the grade of the target (the selected clip or adjustment layer): its grade nodes, added, removed, moved,
// bypassed, and their settings — live while a control is dragged (no history), then one ⌘Z step per change, through
// the same TracksSnapshotCommand the Color section uses.
import { EFFECT_PARAM_PATH_PREFIX, EFFECT_PARAM_PATH_SUFFIX, buildEffectParamPath } from "@/animation/param-paths";
import { hasKeyframesForPath, resolveEffectParamsAtTime, upsertPathKeyframe } from "@/animation";
import { getElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { findElementOnTrack } from "@/timeline/element-index";
import { isTrackLocked } from "@/timeline/track-lock";
import type { ElementAnimations } from "@/animation/types";
import { TracksSnapshotCommand, UpdateElementsCommand } from "@/commands/timeline";
import { buildEffectEntry, effectPastePatches } from "@/clipboard/handlers/effect";
import { EditorCore } from "@/core";
import { buildDefaultEffectInstance } from "@/effects";
import type { ColorEdit } from "@/effects/components/color-controls";
import { commitFrom, holdColorPreview, resolveElementColorTarget, type Target, targetParams, tracksNow, withColorBypassed, withParams } from "@/effects/components/adjustment-view";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE, resetGrade } from "@/effects/definitions/studio/grade";
import type { Effect } from "@/effects/types";
import type { ParamValues } from "@/params";
import { updateElementInSceneTracks, type SceneTracks, type TimelineElement } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import { generateUUID } from "@/utils/id";

export type { Target as GradeTarget } from "@/effects/components/adjustment-view";

export const MAX_NODES = 16;

const isNode = (e: Effect) => e.type === GRADE_EFFECT_TYPE;

/** The effects list that holds the target's nodes (a clip's own effects; a layer's `effects`). */
function effectsOf(element: TimelineElement): Effect[] {
	return ("effects" in element ? element.effects : undefined) ?? [];
}

/** The element as it is in these tracks now (the target is a snapshot from the selection). */
export function findElement(tracks: SceneTracks | null, target: Target): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [tracks.main, ...tracks.overlay] as Array<{ id: string; elements: TimelineElement[] }>) {
		if (track.id !== target.trackId) continue;
		return track.elements.find((e) => e.id === target.element.id) ?? null;
	}
	return null;
}

/** The target's grade nodes in render order. */
export function gradeNodes(target: Target, tracks: SceneTracks | null = tracksNow()): Effect[] {
	const element = findElement(tracks, target) ?? target.element;
	return effectsOf(element).filter(isNode);
}

/** New tracks with the target's effects list replaced by `fn` of it. */
export function withEffects(tracks: SceneTracks, target: Target, fn: (effects: Effect[]) => Effect[]): SceneTracks {
	const patch = (element: TimelineElement): TimelineElement => {
		if (element.id !== target.element.id) return element;
		if (element.type !== "effect" && !isVisualElement(element)) return element;
		return { ...element, effects: fn(effectsOf(element)) } as TimelineElement;
	};
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === target.trackId ? ({ ...track, elements: track.elements.map(patch) } as T) : track;
	return {
		...tracks,
		main: patchTrack(tracks.main),
		overlay: tracks.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"],
	};
}

/** The node list put back into the effects in the nodes' own slots (other effects keep their places). */
export function replaceNodes(effects: Effect[], nodes: Effect[]): Effect[] {
	const slots = effects.map((e, i) => (isNode(e) ? i : -1)).filter((i) => i >= 0);
	const out = effects.filter((e, i) => !isNode(e) || slots.indexOf(i) < nodes.length);
	// fill the kept slots in order, then add the rest at the end of the nodes
	let k = 0;
	const filled = out.map((e) => (isNode(e) ? nodes[k++] : e));
	if (k < nodes.length) {
		const lastNode = filled.map((e) => isNode(e)).lastIndexOf(true);
		const colour = filled.findIndex((e) => e.type === COLOR_EFFECT_TYPE);
		const at = lastNode >= 0 ? lastNode + 1 : colour >= 0 ? colour + 1 : filled.length;
		filled.splice(at, 0, ...nodes.slice(k));
	}
	return filled;
}

function execute(before: SceneTracks, after: SceneTracks) {
	if (before === after) return;
	EditorCore.getInstance().command.execute({ command: new TracksSnapshotCommand({ before, after }) });
}

/** Changes the target's node list as one ⌘Z step. */
export function applyNodes(target: Target, fn: (nodes: Effect[]) => Effect[]) {
	const before = tracksNow();
	if (!before) return;
	const previous = gradeNodes(target, before);
	const next = fn(previous);
	if (next.length === previous.length && next.every((node, i) => node === previous[i])) return;
	let after = withEffects(before, target, (effects) => replaceNodes(effects, next));
	const remaining = new Set(next.map((node) => node.id));
	for (const node of previous) {
		if (!remaining.has(node.id)) after = withoutEffectParamKeys(after, target, node.id);
	}
	execute(before, after);
}

export function newNode(params: ParamValues = {}): Effect {
	const base = buildDefaultEffectInstance({ effectType: GRADE_EFFECT_TYPE });
	return { ...base, id: generateUUID(), params: { ...base.params, ...params }, enabled: true };
}

/** Adds a node after `afterId` (or at the end); returns its id. */
export function addNode(target: Target, afterId?: string | null): string | null {
	if (gradeNodes(target).length >= MAX_NODES) return null;
	const node = newNode();
	applyNodes(target, (nodes) => {
		const at = afterId ? nodes.findIndex((n) => n.id === afterId) : -1;
		return at >= 0 ? [...nodes.slice(0, at + 1), node, ...nodes.slice(at + 1)] : [...nodes, node];
	});
	return node.id;
}

export function removeNode(target: Target, id: string) {
	const before = tracksNow();
	if (!before || !gradeNodes(target, before).some((node) => node.id === id)) return;
	const after = withEffects(before, target, (effects) => effects.filter((effect) => effect.id !== id));
	execute(before, withoutEffectParamKeys(after, target, id));
}

export function duplicateNode(target: Target, id: string): string | null {
	const tracks = tracksNow();
	const element = findElement(tracks, target);
	if (!element || !("effects" in element) || !element.effects || gradeNodes(target, tracks).length >= MAX_NODES) return null;
	const source = element.effects.find((effect) => effect.id === id && isNode(effect));
	const entry = source && buildEffectEntry({ element, effectId: id });
	if (!entry) return null;
	const [update] = effectPastePatches(entry, [{ element, track: { id: target.trackId } }]);
	const copy = update && "effects" in update.patch ? update.patch.effects?.at(-1) : null;
	if (!copy) return null;
	const ordered = [...element.effects];
	ordered.splice(ordered.indexOf(source) + 1, 0, copy);
	update.patch = { ...update.patch, effects: ordered } as Partial<TimelineElement>;
	EditorCore.getInstance().command.execute({ command: new UpdateElementsCommand({ updates: [update] }) });
	return copy.id;
}

/** Moves a node to index `to` among the nodes. */
export function moveNode(target: Target, id: string, to: number) {
	applyNodes(target, (nodes) => {
		const from = nodes.findIndex((n) => n.id === id);
		if (from < 0) return nodes;
		const next = nodes.filter((n) => n.id !== id);
		next.splice(Math.max(0, Math.min(next.length, to)), 0, nodes[from]);
		return next.every((n, i) => n === nodes[i]) ? nodes : next;
	});
}

export function setNodeEnabled(target: Target, id: string, enabled: boolean) {
	applyNodes(target, (nodes) => nodes.map((n) => (n.id === id ? { ...n, enabled } : n)));
}

/**
 * The tracks with one effect's own keys gone. A reset takes the animation with it: the node's numbers are read
 * through its keys (colour/grade/gallery/keys.ts), so leaving the keys would keep the old values alive on the
 * timeline and the node would stay animated after a reset.
 */
function withoutEffectParamKeys(tracks: SceneTracks, target: Target, effectId: string): SceneTracks {
	const element = findElement(tracks, target);
	if (!element || !("animations" in element)) return tracks;
	const animations = (element.animations as ElementAnimations | undefined) ?? undefined;
	if (!animations) return tracks;
	const prefix = `${EFFECT_PARAM_PATH_PREFIX}${effectId}${EFFECT_PARAM_PATH_SUFFIX}`;
	const kept = Object.fromEntries(Object.entries(animations).filter(([path]) => !path.startsWith(prefix)));
	const next = Object.keys(kept).length > 0 ? kept : undefined;
	if (Object.keys(kept).length === Object.keys(animations).length) return tracks;
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === target.trackId
			? ({
					...track,
					elements: track.elements.map((e) => (e.id === element.id ? ({ ...e, animations: next } as TimelineElement) : e)),
				} as T)
			: track;
	return {
		...tracks,
		main: patchTrack(tracks.main),
		overlay: tracks.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"],
	};
}

export function resetNode(target: Target, id: string) {
	const before = tracksNow();
	if (!before) return;
	const after = withEffects(before, target, (effects) =>
		effects.map((n) => (n.id === id ? { ...n, params: resetGrade(n.params) } : n)),
	);
	execute(before, withoutEffectParamKeys(after, target, id));
}

/** New tracks with one node's params replaced. */
export function withNodeParams(tracks: SceneTracks, target: Target, nodeId: string, params: ParamValues): SceneTracks {
	return withEffects(tracks, target, (effects) => {
		// the clip's first corrector node, shown before it exists (as in DaVinci every clip has one): the first change makes it
		if (!effects.some((e) => e.id === nodeId) && pendingFirst.get(target.element.id) === nodeId) {
			return replaceNodes(effects, [...effects.filter(isNode), { ...newNode(params), id: nodeId }]);
		}
		return effects.map((e) => (e.id === nodeId ? { ...e, params } : e));
	});
}

/**
 * The first corrector node of a target that has none yet: its id, kept for the target, so the wheels and curves can be
 * shown and the first drag creates the node with it (one ⌘Z step: the snapshot before has no node).
 */
const pendingFirst = new Map<string, string>();
export function firstNodeId(target: Target): string {
	let id = pendingFirst.get(target.element.id);
	if (!id) {
		id = generateUUID();
		pendingFirst.set(target.element.id, id);
	}
	return id;
}

/** The row the palettes show: «Clip adjust» when chosen, a node of the target, else its first node (made on the first change). */
export function activeGradeRow(target: Target, row: string): string {
	if (row === "colour") return "colour";
	const nodes = gradeNodes(target);
	if (nodes.some((n) => n.id === row)) return row;
	return nodes[0]?.id ?? firstNodeId(target);
}

export function nodeParams(target: Target, nodeId: string): ParamValues | null {
	const node = gradeNodes(target).find((n) => n.id === nodeId);
	if (!node && pendingFirst.get(target.element.id) === nodeId) return { ...buildDefaultEffectInstance({ effectType: GRADE_EFFECT_TYPE }).params };
	if (!node) return null;
	return { ...buildDefaultEffectInstance({ effectType: GRADE_EFFECT_TYPE }).params, ...node.params };
}

/**
 * The ColorEdit of one node, so every control speaks the Color section's contract: start (the tracks before) →
 * preview (live, no history) → end (one ⌘Z step) — or apply (one step at once).
 */
export function nodeEdit(target: Target, nodeId: string, beforeRef: { current: SceneTracks | null }): ColorEdit {
	const latest = () => nodeParams(target, nodeId) ?? {};
	return {
		start: () => {
			beforeRef.current ??= tracksNow();
		},
		preview: (patch) => {
			const tracks = tracksNow();
			if (tracks) EditorCore.getInstance().timeline.updateTracks(withNodeParams(tracks, target, nodeId, { ...latest(), ...patch }));
		},
		end: () =>
			queueMicrotask(() => {
				commitFrom(beforeRef.current);
				beforeRef.current = null;
			}),
		apply: (patch) => {
			const before = tracksNow();
			if (before) execute(before, withNodeParams(before, target, nodeId, { ...latest(), ...patch }));
		},
	};
}

function colourEffectId(target: Target): string | undefined {
	return target.kind === "layer"
		? target.element.type === "effect" && target.element.effectType === COLOR_EFFECT_TYPE ? target.element.id : undefined
		: target.effect?.id;
}

function currentColourTarget(target: Target, tracks: SceneTracks | null): Target | null {
	const element = findElement(tracks, target);
	return element ? resolveElementColorTarget(target.trackId, element) : null;
}

export function isColourAnimated(target: Target): boolean {
	const fresh = currentColourTarget(target, tracksNow());
	const id = fresh && colourEffectId(fresh);
	return !!id && Object.keys(fresh?.element.animations ?? {}).some((path) =>
		path.startsWith(buildEffectParamPath({ effectId: id, paramKey: "" })) &&
		hasKeyframesForPath({ animations: fresh?.element.animations, propertyPath: path as never }));
}

/** The values the Color effect actually has at the playhead, including a pending slider preview. */
export function colourParamsAtPlayhead(target: Target): ParamValues {
	const editor = EditorCore.getInstance();
	const fresh = currentColourTarget(target, editor.timeline.getPreviewTracks()) ?? target;
	const id = colourEffectId(fresh);
	const params = targetParams(fresh);
	if (!id) return params;
	const { localTime } = getElementPlayhead({ playheadTime: editor.playback.getCurrentTime(), startTime: fresh.element.startTime, duration: fresh.element.duration });
	return resolveEffectParamsAtTime({ effectId: id, params, animations: fresh.element.animations, localTime });
}

/** Apply only the touched controls: existing animation goes to the current key, static controls to base settings. */
function withColourPatch(tracks: SceneTracks, target: Target, patch: ParamValues): SceneTracks {
	const editor = EditorCore.getInstance();
	const found = findElementOnTrack({ tracks, trackId: target.trackId, elementId: target.element.id });
	if (!found || isTrackLocked(found.track)) return tracks;
	const fresh = resolveElementColorTarget(target.trackId, found.element);
	if (!fresh) return tracks;
	const params = targetParams(fresh);
	const id = colourEffectId(fresh);
	const { localTime, isPlayheadWithinElementRange } = getElementPlayhead({
		playheadTime: editor.playback.getCurrentTime(), startTime: found.element.startTime, duration: found.element.duration,
	});
	const originalAnimations = found.element.animations;
	let animations = originalAnimations;
	const still: ParamValues = {};
	for (const [key, value] of Object.entries(patch)) {
		const path = id ? buildEffectParamPath({ effectId: id, paramKey: key }) : null;
		const animated = path && hasKeyframesForPath({ animations, propertyPath: path });
		if (animated && path) {
			// Outside the clip there is no frame on which to edit its animation. Never change a hidden base value.
			if (!isPlayheadWithinElementRange) continue;
			const desc = resolveAnimationTarget({ element: found.element, path });
			if (desc) animations = upsertPathKeyframe({
				animations, propertyPath: path, time: localTime, value,
				channelLayout: desc.channelLayout, coerceValue: desc.coerceValue,
			});
		} else if (params[key] !== value) {
			still[key] = value;
		}
	}
	const next = Object.keys(still).length ? withParams(tracks, fresh, { ...params, ...still }) : tracks;
	return animations === originalAnimations ? next : updateElementInSceneTracks({
		tracks: next, trackId: target.trackId, elementId: target.element.id,
		update: (element) => ({ ...element, animations }),
	});
}

// The preview is display-only and bound to the original tracks. It cannot cross a scene switch, resurrect
// a deleted clip, or restore unrelated edits that landed in the meantime.
const colourPreviews = new WeakMap<{ current: SceneTracks | null }, SceneTracks>();

export function discardColourPreview(beforeRef: { current: SceneTracks | null }): void {
	const timeline = EditorCore.getInstance().timeline;
	const draft = colourPreviews.get(beforeRef);
	colourPreviews.delete(beforeRef);
	beforeRef.current = null;
	if (draft && timeline.getPreviewTrackLayout() === draft) timeline.discardPreview();
}

/** The Color effect («Clip adjust» / «Layer adjust»), following its own keys. */
export function colourEdit(target: Target, beforeRef: { current: SceneTracks | null }): ColorEdit {
	return {
		start: () => {
			beforeRef.current ??= tracksNow();
		},
		preview: (patch) => {
			const timeline = EditorCore.getInstance().timeline;
			const before = beforeRef.current;
			const previous = colourPreviews.get(beforeRef);
			if (!before || tracksNow() !== before || (previous && timeline.getPreviewTrackLayout() !== previous)) return;
			const next = withColourPatch(previous ?? before, target, patch);
			if (next === (previous ?? before)) return;
			colourPreviews.set(beforeRef, next);
			timeline.previewTrackLayout({ before, tracks: next });
		},
		end: () => {
			const before = beforeRef.current;
			const draft = colourPreviews.get(beforeRef);
			const timeline = EditorCore.getInstance().timeline;
			if (before && draft && before === tracksNow() && timeline.getPreviewTrackLayout() === draft) {
				discardColourPreview(beforeRef);
				// A cancelled drag is never committed; a net-neutral drag is no history step.
				if (JSON.stringify(findElement(before, target)) !== JSON.stringify(findElement(draft, target))) execute(before, draft);
			} else {
				discardColourPreview(beforeRef);
			}
		},
		apply: (patch) => {
			discardColourPreview(beforeRef);
			const before = tracksNow();
			if (before) execute(before, withColourPatch(before, target, patch));
		},
	};
}

/** The target with its element (and its colour effect) as they are now. */
export function refreshed(target: Target): Target {
	const element = findElement(tracksNow(), target);
	if (!element) return target;
	return resolveElementColorTarget(target.trackId, element) ?? target;
}

/** Holds the picture without the target's whole grade (its Color effect and every node) — preview only. */
export function holdOriginal(target: Target): () => void {
	const saved = tracksNow();
	if (!saved) return () => {};
	const t = refreshed(target);
	const bypassed = withColorBypassed(saved, t);
	const off = withEffects(bypassed, t, (effects) => effects.map((effect) => isNode(effect) ? { ...effect, enabled: false } : effect));
	return holdColorPreview(saved, off);
}

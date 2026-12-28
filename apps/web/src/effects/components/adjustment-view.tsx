"use client";
import { materialGrid, TILE_LABEL, TileAddButton } from "@/components/editor/panels/assets/material-grid";
import type { MediaTime } from "@/wasm";
import { useEditor } from "@/editor/use-editor";
import { getElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { hasKeyframesForPath, resolveEffectParamsAtTime, upsertPathKeyframe } from "@/animation";
import { buildEffectParamPath } from "@/animation/param-paths";
import { resolveAnimationTarget } from "@/timeline/animation-targets";

import { stopTileDoubleClick, tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowTurnBackwardIcon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { registerCanceller } from "@/editor/cancel-interaction";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { replaceLookOnElement } from "@/commands/timeline/element/effects/add-effect";
import { buildDefaultEffectInstance } from "@/effects";
import {
	ALL_COLOR_PARAM_KEYS,
	buildLookDragParams,
	COLOR_EFFECT_TYPE,
	COLOR_GROUP_KEYS,
	colorComponentEnabled,
	type ColorGroup,
	isColorGroupAnimated,
	isColorGroupDirty,
	type LookSelection,
	replaceLookParams,
	resetAllColorParams,
	resetColorGroup,
	resolveLookSelection,
} from "@/effects/definitions/studio/color";
import {
	filterSelectedKeyframesForRemovedPaths,
	removeEffectParamAnimations,
} from "@/animation/effect-param-channel";
import { InspectorGroup } from "@/components/editor/panels/properties/components/inspector-ui";
import { t, useLang, useT, type Lang } from "@/i18n";
import { ChangedDot, type ColorEdit, ColorSlider, CurvesEditor, HslControls, WheelsControls } from "./color-controls";
import { readCubeFile } from "@/effects/luts/import-cube";
import { sampleCube } from "@/effects/luts/cube";
import { customLutTextureId, getCubeForTextureId, getLutStrip, LOOKS, lookTextureId } from "@/effects/luts/looks";
import type { ColorComponent, Effect } from "@/effects/types";
import type { ParamValues } from "@/params";
import { updateElementInSceneTracks, type ElementRef, type SceneTracks, type TimelineElement } from "@/timeline";
import { findElementOnTrack } from "@/timeline/element-index";
import { isTrackLocked } from "@/timeline/track-lock";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { isVisualElement } from "@/timeline/element-utils";
import { buildEffectElement } from "@/timeline/element-utils";
import { cn } from "@/utils/ui";
import { generateUUID } from "@/utils/id";
import { effectsRegistry, resolveEffectPasses } from "@/effects";
import { loadSavedLooks, parseKadrPreset, saveLook, type StudioLook } from "@/effects/luts/kadr-preset";
import { FxThumbnail } from "./fx-thumbnail";
import type { EffectPass, EffectTimeContext } from "@/effects/types";
import { whenScrollIdle } from "@/utils/scroll-idle-queue";
import { onMemoryPressure } from "@/platform/memory-pressure";
import { ScopesButton } from "@/colour/components/scopes-button";
import { GradingButton } from "@/colour/components/grading-button";
import { withColorEffect } from "@/effects/effect-order";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { hasColorAdjustment } from "@/effects/clip-effect-list";
import { EFFECT_STACK_TARGET_TYPES, isAdjustmentLayer, usesPrimaryColorSlot, isEffectTarget, type EffectTarget } from "@/effects/targets";
import { FxSwitch } from "./fx-switch";

export type Target =
	| { kind: "clip"; trackId: string; element: TimelineElement; effect: Effect | null }
	| { kind: "layer"; trackId: string; element: TimelineElement & { params: ParamValues } };

export interface AsyncTargetContext {
	projectId: string | null;
	sceneId: string | null;
	sessionRevision: number;
	editorInstanceId: number;
	targetRefs: ElementRef[];
	opSeq: number;
	opKey: string;
}

export interface LookApplyTransactionResult {
	status: "applied" | "stale" | "context-changed" | "empty";
	changed: number;
	skipped: number;
	rejected: number;
	appliedRefs: ElementRef[];
	skippedNames: string[];
	staleRefs?: ElementRef[];
}

const NEW_LAYER_TARGET_ID = "__new-layer__";
const editorInstanceIds = new WeakMap<EditorCore, number>();
let nextEditorInstanceId = 1;
let nextOperationSeq = 0;
const targetRevisions = new Map<string, number>();

function getEditorInstanceId(editor: EditorCore): number {
	let id = editorInstanceIds.get(editor);
	if (id === undefined) {
		id = nextEditorInstanceId++;
		editorInstanceIds.set(editor, id);
	}
	return id;
}

function sessionPrefix(editor: EditorCore): {
	projectId: string | null;
	sceneId: string | null;
	sessionRevision: number;
	editorInstanceId: number;
	key: string;
} {
	const projectId = editor.project.getActiveOrNull()?.metadata.id ?? null;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id ?? null;
	const sessionRevision = editor.project.getSessionRevision();
	const editorInstanceId = getEditorInstanceId(editor);
	return {
		projectId,
		sceneId,
		sessionRevision,
		editorInstanceId,
		key: `${editorInstanceId}|${sessionRevision}|${projectId ?? ""}|${sceneId ?? ""}`,
	};
}

function targetRevKey(sessionKey: string, targetId: string): string {
	return `${sessionKey}|${targetId}`;
}

/**
 * Advances per-target look revision for every affected element in the active project/scene session.
 * Called by both async operation starts and synchronous look/reset commits so an older pending
 * async import can never overwrite a target that received any newer edit (RF-08).
 */
export function markLookTargetsMutated(targetRefs: readonly ElementRef[]): number {
	const editor = EditorCore.getInstance();
	const session = sessionPrefix(editor);
	const seq = ++nextOperationSeq;
	if (targetRefs.length === 0) {
		targetRevisions.set(targetRevKey(session.key, NEW_LAYER_TARGET_ID), seq);
		return seq;
	}
	for (const ref of targetRefs) {
		targetRevisions.set(targetRevKey(session.key, ref.elementId), seq);
	}
	return seq;
}

export function beginAsyncLookOperation(targetRefs: readonly ElementRef[]): AsyncTargetContext {
	const editor = EditorCore.getInstance();
	const session = sessionPrefix(editor);
	const normalizedRefs = targetRefs.map((ref) => ({ trackId: ref.trackId, elementId: ref.elementId }));
	const opSeq = markLookTargetsMutated(normalizedRefs);
	const sortedTargets = [...normalizedRefs]
		.map((ref) => `${ref.trackId}:${ref.elementId}`)
		.sort()
		.join(",");
	const opKey = `${session.key}|${sortedTargets || NEW_LAYER_TARGET_ID}`;
	return {
		projectId: session.projectId,
		sceneId: session.sceneId,
		sessionRevision: session.sessionRevision,
		editorInstanceId: session.editorInstanceId,
		targetRefs: normalizedRefs,
		opSeq,
		opKey,
	};
}

function validateAsyncLookContext(
	ctx: AsyncTargetContext,
	extraRefs: readonly ElementRef[] = [],
): { status: "current" | "stale" | "context-changed"; staleRefs: ElementRef[] } {
	const editor = EditorCore.getInstance();
	const session = sessionPrefix(editor);
	if (
		session.editorInstanceId !== ctx.editorInstanceId ||
		session.sessionRevision !== ctx.sessionRevision ||
		session.projectId !== ctx.projectId ||
		session.sceneId !== ctx.sceneId
	) {
		return { status: "context-changed", staleRefs: [] };
	}

	const refsToCheck: ElementRef[] = [];
	const seenIds = new Set<string>();
	for (const ref of [...ctx.targetRefs, ...extraRefs]) {
		if (!seenIds.has(ref.elementId)) {
			seenIds.add(ref.elementId);
			refsToCheck.push(ref);
		}
	}

	if (refsToCheck.length === 0) {
		const currentSeq = targetRevisions.get(targetRevKey(session.key, NEW_LAYER_TARGET_ID));
		return currentSeq === ctx.opSeq
			? { status: "current", staleRefs: [] }
			: { status: "stale", staleRefs: [] };
	}

	const staleRefs: ElementRef[] = [];
	for (const ref of refsToCheck) {
		if (targetRevisions.get(targetRevKey(session.key, ref.elementId)) !== ctx.opSeq) {
			staleRefs.push(ref);
		}
	}
	return staleRefs.length > 0
		? { status: "stale", staleRefs }
		: { status: "current", staleRefs: [] };
}

export function isAsyncLookOperationCurrent(ctx: AsyncTargetContext): boolean {
	return validateAsyncLookContext(ctx).status === "current";
}

export function tracksNow(): SceneTracks | null {
	return EditorCore.getInstance().scenes.getActiveSceneOrNull()?.tracks ?? null;
}

export function resolveTarget(): Target | null {
	const editor = EditorCore.getInstance();
	const [first] = editor.timeline.getElementsWithTracks({
		elements: editor.selection.getSelectedElements(),
	});
	if (!first) return null;
	return resolveElementColorTarget(first.track.id, first.element);
}

/** Resolve the editable Color stage without substituting a blank primary slot for a surviving nested stage. */
export function resolveElementColorTarget(trackId: string, element: TimelineElement): Target | null {
	if (usesPrimaryColorSlot(element)) return { kind: "layer", trackId, element };
	if (!isEffectTarget(element)) return null;
	const effect = (element.effects ?? []).find((e) => e.type === COLOR_EFFECT_TYPE) ?? null;
	return effect || element.type !== "effect" ? { kind: "clip", trackId, element, effect } : null;
}

export function targetParams(target: Target): ParamValues {
	const defaults = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
	if (target.kind === "layer") return { ...defaults, ...target.element.params };
	return { ...defaults, ...(target.effect?.params ?? {}) };
}

function colorParamPatch(element: TimelineElement, target: Target, params: ParamValues, options?: { preserveEnabled?: boolean }): Partial<TimelineElement> {
	if (target.kind === "layer") return { effectType: COLOR_EFFECT_TYPE, params };
	if (!isEffectTarget(element)) return {};
	const effects = element.effects ?? [];
	const existing = effects.find((effect) => effect.type === COLOR_EFFECT_TYPE);
	return {
		effects: existing
			? effects.map((effect) =>
					effect.id === existing.id
						? { ...effect, params, enabled: options?.preserveEnabled ? effect.enabled : true }
						: effect,
				)
			: withColorEffect(effects, { ...buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }), params }),
	};
}

/** Returns new tracks with the target's color params replaced. */
export function withParams(tracks: SceneTracks, target: Target, params: ParamValues): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId: target.trackId,
		elementId: target.element.id,
		update: (element) => ({ ...element, ...colorParamPatch(element, target, params) }) as TimelineElement,
	});
}

function executeColourEdit(before: SceneTracks, after: SceneTracks): void {
	if (before !== after) EditorCore.getInstance().command.execute({ command: new TracksSnapshotCommand({ before, after }) });
}

function colourEffectId(target: Target): string | undefined {
	return target.kind === "layer"
		? target.element.type === "effect" && target.element.effectType === COLOR_EFFECT_TYPE ? target.element.id : undefined
		: target.effect?.id;
}

function colourElement(tracks: SceneTracks | null, target: Target): TimelineElement | null {
	return tracks ? findElementOnTrack({ tracks, trackId: target.trackId, elementId: target.element.id })?.element ?? null : null;
}

function currentColourTarget(target: Target, tracks: SceneTracks | null): Target | null {
	const element = colourElement(tracks, target);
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
type ColourPreviewRef = { current: SceneTracks | null };
const colourPreviews = new WeakMap<ColourPreviewRef, SceneTracks>();
const colourCancellers = new WeakMap<ColourPreviewRef, () => void>();
const cancelledColourDrags = new WeakSet<ColourPreviewRef>();

function releaseColourDraft(beforeRef: ColourPreviewRef): void {
	const timeline = EditorCore.getInstance().timeline;
	const draft = colourPreviews.get(beforeRef);
	colourPreviews.delete(beforeRef);
	colourCancellers.get(beforeRef)?.();
	colourCancellers.delete(beforeRef);
	if (draft && timeline.getPreviewTrackLayout() === draft) timeline.discardPreview();
}

export function discardColourPreview(beforeRef: ColourPreviewRef): void {
	releaseColourDraft(beforeRef);
	cancelledColourDrags.delete(beforeRef);
	beforeRef.current = null;
}

/** The Color effect («Clip adjust» / «Layer adjust»), following its own keys. */
export function colourEdit(target: Target, beforeRef: { current: SceneTracks | null }): ColorEdit {
	return {
		start: () => {
			if (beforeRef.current) return;
			beforeRef.current = tracksNow();
			if (!beforeRef.current) return;
			colourCancellers.set(beforeRef, registerCanceller({ fn: () => {
				cancelledColourDrags.add(beforeRef);
				releaseColourDraft(beforeRef);
			} }));
		},
		preview: (patch) => {
			const timeline = EditorCore.getInstance().timeline;
			const before = beforeRef.current;
			const previous = colourPreviews.get(beforeRef);
			if (cancelledColourDrags.has(beforeRef) || !before || tracksNow() !== before ||
				(previous ? timeline.getPreviewTrackLayout() !== previous : timeline.isPreviewActive())) return;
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
				if (JSON.stringify(colourElement(before, target)) !== JSON.stringify(colourElement(draft, target))) executeColourEdit(before, draft);
			} else {
				discardColourPreview(beforeRef);
			}
		},
		apply: (patch) => {
			discardColourPreview(beforeRef);
			const before = tracksNow();
			if (before) executeColourEdit(before, withColourPatch(before, target, patch));
		},
	};
}


/** Centralized look replacement transaction for clips, layers, or a new filter layer. */
export function applyLookTransaction({
	targetRefs,
	selection,
	layerName,
	asyncContext,
}: {
	targetRefs: readonly ElementRef[];
	selection: LookSelection;
	layerName?: string;
	asyncContext?: AsyncTargetContext;
}): LookApplyTransactionResult {
	const editor = EditorCore.getInstance();
	if (asyncContext) {
		const check = validateAsyncLookContext(asyncContext, targetRefs);
		if (check.status === "context-changed") {
			return { status: "context-changed", changed: 0, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [], staleRefs: [] };
		}
		if (check.status === "stale") {
			return { status: "stale", changed: 0, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [], staleRefs: check.staleRefs };
		}
	} else {
		markLookTargetsMutated(targetRefs);
	}

	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) {
		return { status: "empty", changed: 0, skipped: 0, rejected: targetRefs.length, appliedRefs: [], skippedNames: [] };
	}

	if (targetRefs.length === 0) {
		if (selection.kind === "none") {
			return { status: "empty", changed: 0, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [] };
		}
		const cleanParams = replaceLookParams({ existingParams: {}, enclosingEnabled: true, selection }).params;
		const element = buildEffectElement({ effectType: COLOR_EFFECT_TYPE, startTime: editor.playback.getCurrentTime() });
		const name = layerName ?? (selection.kind === "custom" ? selection.lutName : selection.lookId);
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: { ...element, name, params: { ...element.params, ...cleanParams } },
		});
		return { status: "applied", changed: 1, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [] };
	}

	const before = scene.tracks;
	let after = before;
	const appliedRefs: ElementRef[] = [];
	let rejected = 0;

	for (const ref of targetRefs) {
		const found = findElementOnTrack({ tracks: after, trackId: ref.trackId, elementId: ref.elementId });
		if (!found || isTrackLocked(found.track) || !isEffectTarget(found.element)) {
			rejected++;
			continue;
		}
		const nextTracks = updateElementInSceneTracks({
			tracks: after,
			trackId: ref.trackId,
			elementId: ref.elementId,
			elementPredicate: isEffectTarget,
			update: (element) => replaceLookOnElement({ element: element as EffectTarget, selection }).element,
		});
		if (nextTracks !== after) {
			after = nextTracks;
			appliedRefs.push({ trackId: ref.trackId, elementId: ref.elementId });
		}
	}

	if (appliedRefs.length === 0 || after === before) {
		return { status: "empty", changed: 0, skipped: 0, rejected, appliedRefs: [], skippedNames: [] };
	}

	editor.command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	return { status: "applied", changed: appliedRefs.length, skipped: 0, rejected, appliedRefs, skippedNames: [] };
}

/**
 * Animation-aware Color reset: resets base values for `scope` ("all" or a ColorGroup),
 * optionally removes only the scoped animation paths atomically in one undo step,
 * clears stale keyframe selections, and preserves unrelated animations and disabled components.
 */
export function resetColorTarget({
	trackId,
	elementId,
	scope,
	clearKeyframes = true,
}: {
	trackId: string;
	elementId: string;
	scope: "all" | ColorGroup;
	clearKeyframes?: boolean;
}): boolean {
	const editor = EditorCore.getInstance();
	const before = tracksNow();
	if (!before) return false;
	const found = findElementOnTrack({ tracks: before, trackId, elementId });
	if (!found || isTrackLocked(found.track)) return false;
	const current = found.element;
	if (!isEffectTarget(current)) return false;
	const isLayer = usesPrimaryColorSlot(current);

	const defaults = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
	const existingEffect = !isLayer && isEffectTarget(current)
		? (current.effects ?? []).find((effect) => effect.type === COLOR_EFFECT_TYPE) ?? null
		: null;
	const effectId = isLayer
		? (current.effectType ? current.id : undefined)
		: existingEffect?.id;
	const currentParams: ParamValues = isLayer
		? { ...defaults, ...current.params }
		: { ...defaults, ...(existingEffect?.params ?? {}) };
	const nextParams = scope === "all" ? resetAllColorParams(currentParams) : resetColorGroup(scope, currentParams);
	const paramKeys = scope === "all" ? ALL_COLOR_PARAM_KEYS : COLOR_GROUP_KEYS[scope];
	const animResult = clearKeyframes
		? removeEffectParamAnimations({ animations: current.animations, effectId, paramKeys })
		: { animations: current.animations, removedPaths: [] };

	const paramsChanged =
		Object.keys(currentParams).length !== Object.keys(nextParams).length ||
		Object.keys(currentParams).some((key) => currentParams[key] !== nextParams[key]) ||
		Object.keys(nextParams).some((key) => currentParams[key] !== nextParams[key]);
	const animationsChanged = animResult.removedPaths.length > 0;
	if (!paramsChanged && !animationsChanged) return false;

	const after = updateElementInSceneTracks({
		tracks: before,
		trackId,
		elementId,
		update: (element) => {
			if (usesPrimaryColorSlot(element)) {
				return {
					...element,
					effectType: element.effectType ?? COLOR_EFFECT_TYPE,
					params: nextParams,
					animations: animResult.animations,
				};
			}
			if (!isEffectTarget(element)) return element;
			const effects = element.effects ?? [];
			const existing = effects.find((effect) => effect.type === COLOR_EFFECT_TYPE);
			const nextEffects = existing
				? effects.map((effect) => (effect.id === existing.id ? { ...effect, params: nextParams } : effect))
				: effects;
			return {
				...element,
				effects: nextEffects,
				animations: animResult.animations,
			} as TimelineElement;
		},
	});

	if (after === before) return false;

	const pruned =
		animResult.removedPaths.length > 0
			? filterSelectedKeyframesForRemovedPaths({
					selectedKeyframes: editor.selection.getSelectedKeyframes(),
					anchorKeyframe: editor.selection.getKeyframeSelectionAnchor(),
					trackId,
					elementId,
					removedPaths: animResult.removedPaths,
				})
			: null;

	// RF-07: Include pruned keyframe selection & anchor inside the atomic command transaction
	// so CommandManager captures the pruned selectionAfter snapshot for Redo and Undo restores the original.
	editor.command.execute({
		command: new TracksSnapshotCommand({
			before,
			after,
			selectionPatch: pruned?.changed
				? {
						selectedKeyframes: pruned.selectedKeyframes,
						keyframeSelectionAnchor: pruned.anchorKeyframe,
					}
				: undefined,
		}),
	});
	markLookTargetsMutated([{ trackId, elementId }]);
	return true;
}

/** Live update without history (during a slider drag). */
export function previewParams(target: Target, params: ParamValues) {
	const tracks = tracksNow();
	if (!tracks) return;
	EditorCore.getInstance().timeline.updateTracks(withParams(tracks, target, params));
}

/** One undo step from `before` to the current tracks. */
export function commitFrom(before: SceneTracks | null) {
	const after = tracksNow();
	if (!before || !after || before === after) return;
	EditorCore.getInstance().command.push({ command: new TracksSnapshotCommand({ before, after }) });
}

export function applyParams(target: Target, params: ParamValues) {
	const before = tracksNow();
	if (!before) return;
	const found = findElementOnTrack({ tracks: before, trackId: target.trackId, elementId: target.element.id });
	if (!found || isTrackLocked(found.track)) return;
	const after = withParams(before, target, params);
	if (after === before) return;
	EditorCore.getInstance().command.execute({
		command: new TracksSnapshotCommand({ before, after }),
	});
}

/** Hold a comparison frame without writing the project or restoring a stale scene on release. */
export function holdColorPreview(before: SceneTracks, tracks: SceneTracks, onRelease?: () => void): () => void {
	const { timeline } = EditorCore.getInstance();
	timeline.previewTrackLayout({ before, tracks });
	let released = false;
	const release = () => {
		if (released) return;
		released = true;
		unregister();
		if (timeline.getPreviewTrackLayout() === tracks) timeline.discardPreview();
		onRelease?.();
	};
	const unregister = registerCanceller({ fn: release });
	return release;
}

export function withColorBypassed(tracks: SceneTracks, target: Target): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId: target.trackId,
		elementId: target.element.id,
		update: (element) => {
			if (element.type === "effect" && element.effectType === COLOR_EFFECT_TYPE) {
				return { ...element, primaryEffectEnabled: false };
			}
			if (!isEffectTarget(element) || !element.effects) return element;
			return { ...element, effects: element.effects.map((effect) => effect.type === COLOR_EFFECT_TYPE ? { ...effect, enabled: false } : effect) };
		},
	});
}

/** CapCut's «Custom adjustment»: a color layer at `at` (the playhead by default) that grades everything under it. */
export function addColorLayer(at?: MediaTime) {
	const editor = EditorCore.getInstance();
	if (!editor.project.getActiveOrNull()) return;
	const element = buildEffectElement({
		effectType: COLOR_EFFECT_TYPE,
		startTime: at ?? editor.playback.getCurrentTime(),
	});
	editor.timeline.insertElement({
		placement: { mode: "auto", trackType: "effect", newTrack: true },
		element: { ...element, name: "Adjustment" },
	});
}

type GroupSpec = { id: ColorGroup; title: string };
const GROUPS: GroupSpec[] = [
	{ id: "basic", title: "Basic" },
	{ id: "balance", title: "Balance" },
	{ id: "saturation", title: "Saturation and vibrance" },
	{ id: "curves", title: "Curves" },
	{ id: "hsl", title: "HSL" },
	{ id: "wheels", title: "Color wheels" },
	{ id: "look", title: "LUT and looks" },
];

const COLOR_ACTION_BUTTON = "text-muted-foreground hover:text-foreground hover:bg-[var(--gz-hover)] focus-visible:ring-[var(--ring)] inline-flex min-h-7 min-w-7 items-center rounded-sm px-2 text-left text-xs whitespace-normal outline-none transition-colors focus-visible:ring-2";

const NEUTRAL = (): ParamValues => buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;

export function ColorControls({ target }: { target: Target }) {
	const t = useT();
	const { renderElement, previewUpdates, commit } = useElementPreview({ trackId: target.trackId, elementId: target.element.id, fallback: target.element });
	const startingParams = useRef<ParamValues | null>(null);
	const animated = isColourAnimated(target);
	const keyedBefore = useRef<SceneTracks | null>(null);
	useEditor((editor) => animated ? editor.playback.getCurrentTime() : -1, ["playback"]);
	useEffect(() => () => discardColourPreview(keyedBefore), [target.trackId, target.element.id, animated]);
	const committedParams = targetParams(target);
	const staticParams = startingParams.current
		? target.kind === "layer"
			? { ...NEUTRAL(), ...renderElement.params }
			: { ...NEUTRAL(), ...(isEffectTarget(renderElement) ? renderElement.effects?.find((effect) => effect.type === COLOR_EFFECT_TYPE)?.params : undefined) }
		: committedParams;
	const params = animated ? colourParamsAtPlayhead(target) : staticParams;
	const latest = useRef(staticParams);
	latest.current = staticParams;
	const staticEdit: ColorEdit = {
		start: () => {
			startingParams.current ??= committedParams;
		},
		preview: (patch) => {
			latest.current = { ...latest.current, ...patch };
			previewUpdates(colorParamPatch(renderElement, target, latest.current));
		},
		end: () => {
			const initial = startingParams.current;
			startingParams.current = null;
			if (!initial) return;
			if (Object.keys(initial).every((key) => initial[key] === latest.current[key])) {
				EditorCore.getInstance().timeline.discardPreview();
			} else {
				commit();
			}
		},
		apply: (patch) => applyParams(target, { ...latest.current, ...patch }),
	};
	// Animated Color uses the exact same controls/transaction as the Grading workspace.
	const edit = animated ? colourEdit(target, keyedBefore) : staticEdit;
	const releaseHeld = useRef<(() => void) | null>(null);
	const mounted = useRef(true);
	const [holdingBefore, setHoldingBefore] = useState(false);
	const holdBefore = () => {
		if (releaseHeld.current) return;
		const before = tracksNow();
		if (!before) return;
		const onWindowBlur = () => releaseBefore();
		const onVisibilityChange = () => {
			if (document.visibilityState !== "visible") releaseBefore();
		};
		const detach = () => {
			window.removeEventListener("blur", onWindowBlur);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
		let release: (() => void) | null = null;
		release = holdColorPreview(before, withColorBypassed(before, target), () => {
			detach();
			if (releaseHeld.current === release) releaseHeld.current = null;
			if (mounted.current) setHoldingBefore(false);
		});
		releaseHeld.current = release;
		window.addEventListener("blur", onWindowBlur);
		document.addEventListener("visibilitychange", onVisibilityChange);
		setHoldingBefore(true);
	};
	const releaseBefore = () => {
		const release = releaseHeld.current;
		if (!release) return;
		releaseHeld.current = null;
		release();
	};
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			releaseHeld.current?.();
		};
	}, []);
	const fileRef = useRef<HTMLInputElement>(null);
	const look = String(params.look ?? "none");
	const adjustmentId = target.kind === "layer"
		? isAdjustmentLayer(target.element) && target.element.effectType ? target.element.id : undefined
		: target.effect?.id;
	const targetRef: ElementRef = { trackId: target.trackId, elementId: target.element.id };
	const animScope = { effectId: adjustmentId, animations: target.element.animations };
	const dirty = GROUPS.some((g) => isColorGroupDirty(g.id, params, animScope));
	const anyAnimated = GROUPS.some((g) => isColorGroupAnimated(g.id, animScope));
	const canRemoveAdjustment = adjustmentId && (look === "none" || hasColorAdjustment(params, adjustmentId, target.element.animations));
	const enabled = target.kind === "layer"
		? isAdjustmentLayer(target.element) && target.element.primaryEffectEnabled !== false
		: target.effect?.enabled !== false;
	const removeColor = (scope: ColorComponent) => {
		if (!adjustmentId) return;
		EditorCore.getInstance().timeline.removeClipEffect({ trackId: target.trackId, elementId: target.element.id, effectId: adjustmentId, scope });
	};
	const toggleColor = (scope: ColorComponent) => {
		if (!adjustmentId) return;
		EditorCore.getInstance().timeline.toggleClipEffect({ trackId: target.trackId, elementId: target.element.id, effectId: adjustmentId, scope });
	};
	const pickLook = (selection: LookSelection) => {
		const result = applyLookTransaction({ targetRefs: [targetRef], selection });
		if (result.status === "empty" && result.rejected > 0) {
			toast.info(t("Target clip is no longer available or is locked."));
		}
	};
	const presetRef = useRef<HTMLInputElement>(null);
	const [savedLooks, setSavedLooks] = useState<StudioLook[]>(() => loadSavedLooks());
	const onImportPreset = async (file: File) => {
		const asyncContext = beginAsyncLookOperation([targetRef]);
		try {
			const parsed = parseKadrPreset(await file.text(), file.name.replace(/\.kadrpreset$/i, ""));
			if (!isAsyncLookOperationCurrent(asyncContext)) return;
			const supportedCount = parsed.effects.filter((e) => effectsRegistry.has(e.type)).length;
			if (supportedCount === 0) {
				const allSkipped = [...parsed.skipped, ...parsed.effects.map((e) => e.type)];
				toast.error(t("“{name}” has no effects we support ({skipped}).", { name: parsed.name, skipped: allSkipped.join(", ") || "empty" }));
				return;
			}
			setSavedLooks(saveLook(parsed));
			applyLookStack(target, parsed, asyncContext);
		} catch (error) {
			if (!isAsyncLookOperationCurrent(asyncContext)) return;
			toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: error instanceof Error ? error.message : t("unknown format") }));
		}
	};
	const onImport = async (file: File) => {
		const asyncContext = beginAsyncLookOperation([targetRef]);
		try {
			const lutData = await readCubeFile(file);
			const lutName = file.name.replace(/\.cube$/i, "");
			const selection = resolveLookSelection({ look: "custom", lutData, lutName });
			if (!selection) {
				if (isAsyncLookOperationCurrent(asyncContext)) {
					toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: t("invalid LUT data") }));
				}
				return;
			}
			const result = applyLookTransaction({
				targetRefs: [targetRef],
				selection,
				asyncContext,
			});
			if (result.status === "applied" && result.changed > 0) {
				toast.success(t("LUT “{name}” applied", { name: file.name }));
			} else if (result.status === "empty" && result.rejected > 0) {
				toast.info(t("LUT import cancelled — target clip is locked or was removed."));
			}
		} catch (error) {
			if (!isAsyncLookOperationCurrent(asyncContext)) return;
			toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: error instanceof Error ? error.message : t("unknown format") }));
		}
	};

	const slider = (key: string, label: string, extra?: { min?: number; max?: number; step?: number }) => (
		<ColorSlider key={key} label={t(label)} paramKey={key} params={params} edit={edit} {...extra} />
	);
	const customLutData = typeof params.lutData === "string" ? params.lutData : "";
	const customLutName = String(params.lutName ?? t("Imported"));
	const body: Record<ColorGroup, React.ReactNode> = {
		basic: (
			<>
				{slider("exposure", "Exposure", { min: -3, max: 3, step: 0.05 })}
				{slider("contrast", "Contrast")}
				{slider("highlights", "Highlights")}
				{slider("shadows", "Shadows")}
				{slider("whites", "Whites")}
				{slider("blacks", "Blacks")}
			</>
		),
		balance: (
			<>
				{slider("temperature", "Temperature")}
				{slider("tint", "Tint")}
			</>
		),
		saturation: (
			<>
				{slider("saturation", "Saturation")}
				{slider("vibrance", "Vibrance")}
			</>
		),
		curves: <CurvesEditor params={params} edit={edit} />,
		hsl: <HslControls params={params} edit={edit} />,
		wheels: <WheelsControls params={params} edit={edit} />,
		look: (
			<div className="flex flex-col gap-2 px-4 pb-2">
				<div className="flex flex-wrap gap-1">
					<button type="button" className={cn(COLOR_ACTION_BUTTON, "text-primary")} onClick={() => fileRef.current?.click()}>
						{t("Import .cube")}
					</button>
					<button type="button" className={cn(COLOR_ACTION_BUTTON, "text-primary")} onClick={() => presetRef.current?.click()}>
						{t("Import look")}
					</button>
					<input
						ref={presetRef}
						type="file"
						accept=".kadrpreset,application/json"
						className="hidden"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) void onImportPreset(file);
						}}
					/>
					<input
						ref={fileRef}
						type="file"
						accept=".cube"
						className="hidden"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) void onImport(file);
						}}
					/>
				</div>
				<div style={materialGrid()} data-material-grid>
					<LookTile id="none" name={t("None")} active={look === "none"} onPick={() => pickLook({ kind: "none" })} />
					{LOOKS.map((item) => (
						<LookTile key={item.id} id={item.id} name={item.name} active={look === item.id} onPick={() => pickLook({ kind: "builtin", lookId: item.id })} />
					))}
					{customLutData && (
						<LookTile
							id="custom"
							name={customLutName}
							lutData={customLutData}
							active={look === "custom"}
							onPick={() => {
								const selection = resolveLookSelection({ look: "custom", lutData: customLutData, lutName: customLutName });
								if (selection) pickLook(selection);
								else toast.error(t("This imported LUT is unavailable."));
							}}
						/>
					)}
				</div>
				{savedLooks.length > 0 && (
					<>
						<h4 className="pt-1 text-xs font-medium">{t("My looks")}</h4>
						<div style={materialGrid()} data-material-grid>
							{savedLooks.map((item) => (
								<StackLookTile key={item.id} look={item} onPick={() => applyLookStack(target, item)} />
							))}
						</div>
					</>
				)}
				{/* (the applied filter's Intensity is at the top of the section, with its name — below) */}
				<div className="-mx-4">{slider("vignette", "Vignette", { min: 0, max: 100 })}</div>
			</div>
		),
	};

	const lookIntensityValue = Number(params.lookIntensity ?? 100);
	return (
		<div className="flex flex-col pb-4" data-color-section>
			<div className="flex min-w-0 items-center gap-1 px-4 pb-1" data-color-toolbar>
				<button
					type="button"
					data-color-before
					data-active={holdingBefore ? "true" : undefined}
					aria-pressed={holdingBefore}
					title={target.kind === "layer" ? t("Hold to see the picture without this layer's grading") : t("Hold to see the clip without its grading")}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						event.currentTarget.setPointerCapture(event.pointerId);
						holdBefore();
					}}
					onPointerUp={releaseBefore}
					onPointerCancel={releaseBefore}
					onLostPointerCapture={releaseBefore}
					onKeyDown={(event) => {
						if (event.key === " " || event.key === "Enter") {
							event.preventDefault();
							holdBefore();
						}
					}}
					onKeyUp={(event) => {
						if (event.key === " " || event.key === "Enter") releaseBefore();
					}}
					onBlur={releaseBefore}
					className={cn(
						"focus-visible:ring-[var(--ring)] flex min-h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2",
						holdingBefore
							? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground ring-1 ring-inset ring-[var(--gz-accent-border)]"
							: "border-[var(--gz-input-border)] bg-[var(--gz-s2)] text-foreground/90 hover:border-[var(--gz-input-border-hover)] hover:bg-[var(--gz-hover)] active:border-[var(--gz-accent-border)] active:bg-[var(--gz-accent-soft)]",
					)}
				>
					{holdingBefore && <span data-applied-badge="" aria-hidden="true" className="bg-primary size-1.5 shrink-0 rounded-full" />}
					<span className="truncate">{t("Before / after")}</span>
				</button>
				{canRemoveAdjustment && (
					<div className="flex shrink-0 items-center [&_button]:min-h-7" data-color-adjustment-controls="">
						<FxSwitch on={enabled && colorComponentEnabled(params, "adjustment")} name={t("Color adjustment")} onToggle={() => toggleColor("adjustment")} />
					</div>
				)}
				<Popover>
					<PopoverTrigger asChild>
						<button type="button" data-color-more aria-label={t("Color adjustment") + ": " + t("More")} title={t("More")} className="hover:bg-[var(--gz-hover)] focus-visible:ring-[var(--ring)] flex size-7 shrink-0 items-center justify-center rounded-sm outline-none transition-colors focus-visible:ring-2">
							<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
						</button>
					</PopoverTrigger>
					<PopoverContent align="end" aria-label={t("Color adjustment")} className="w-60 max-w-[calc(100vw-2rem)] p-1" data-color-actions>
						<div className="flex flex-col gap-1">
							<ScopesButton className="focus-visible:ring-[var(--ring)] h-auto min-h-7 justify-start rounded-sm px-2 text-left whitespace-normal outline-none focus-visible:ring-2" />
							<GradingButton className="focus-visible:ring-[var(--ring)] h-auto min-h-7 justify-start rounded-sm px-2 text-left whitespace-normal outline-none focus-visible:ring-2" />
							{(canRemoveAdjustment || dirty) && <div className="border-t border-[var(--gz-divider)]" />}
							{canRemoveAdjustment && (
								<PopoverClose asChild>
									<button type="button" data-color-remove className={COLOR_ACTION_BUTTON} onClick={() => removeColor("adjustment")}>
										{t("Remove adjustment")}
									</button>
								</PopoverClose>
							)}
							{dirty && (
								<PopoverClose asChild>
									<button
										type="button"
										data-color-reset-all
										data-color-reset-keys={anyAnimated ? "true" : undefined}
										title={anyAnimated ? t("Reset all color values and remove their keyframes") : t("Reset all color values")}
										className={COLOR_ACTION_BUTTON}
										onClick={() => resetColorTarget({ trackId: target.trackId, elementId: target.element.id, scope: "all", clearKeyframes: true })}
									>
										{anyAnimated ? t("Reset all & clear keys") : t("Reset all")}
									</button>
								</PopoverClose>
							)}
						</div>
					</PopoverContent>
				</Popover>
			</div>
			{/* The filter on this clip, where it is edited: its name, its strength, «Remove» (the owner, 14.11: «куда
			    фильтры применяются при перетаскивании и редачатся» — it sat in the closed last group of this section). */}
			{look !== "none" && (
				<div className="mb-1 border-y border-[var(--gz-accent-border)]/60 bg-[var(--gz-accent-soft)]/30 py-1.5" data-applied-filter={look}>
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-1 [&_button]:min-h-7">
						<FxSwitch on={enabled && colorComponentEnabled(params, "filter")} name={t("Filter")} onToggle={() => toggleColor("filter")} />
						<span className="min-w-0 flex-1 truncate text-xs font-medium">
							{t("Filter")} · {look === "custom" ? customLutName : t(LOOKS.find((item) => item.id === look)?.name ?? look)}
						</span>
						<button type="button" data-filter-remove className={COLOR_ACTION_BUTTON} onClick={() => removeColor("filter")}>
							{t("Remove")}
						</button>
					</div>
					{slider("lookIntensity", "Intensity", { min: 0, max: 100 })}
					{Number.isFinite(lookIntensityValue) && lookIntensityValue <= 0 && (
						<p className="text-muted-foreground px-4 pt-0.5 text-[11px]" data-filter-zero-intensity="">
							{t("Intensity is 0% — raise it to see this filter.")}
						</p>
					)}
				</div>
			)}
			{GROUPS.map((group) => {
				const groupAnimated = isColorGroupAnimated(group.id, animScope);
				const changed = isColorGroupDirty(group.id, params, animScope);
				const resetLabel = groupAnimated ? t("Reset values and remove keyframes in this section") : t("Reset values in this section");
				return (
					<InspectorGroup
						key={group.id}
						id={`color.${group.id}`}
						title={t(group.title)}
						// the everyday sliders (exposure, contrast, highlights…) are open; the rest unfold (the owner, 14.11:
						// «где обычная цветокоррекция» — it was a closed row under the fold)
						defaultOpen={group.id === "basic"}
						trailing={
							<span className="flex items-center gap-2" data-color-group={group.id}>
								<ChangedDot on={changed} />
								{changed && (
									<Hint label={resetLabel}>
										<button
											type="button"
											data-color-reset={group.id}
											data-color-reset-keys={groupAnimated ? "true" : undefined}
											aria-label={t(group.title) + ": " + resetLabel}
											className="text-muted-foreground hover:text-foreground hover:bg-[var(--gz-hover)] focus-visible:ring-[var(--ring)] relative flex size-7 shrink-0 items-center justify-center rounded-sm outline-none transition-colors focus-visible:ring-2"
											onClick={(event) => {
												event.stopPropagation();
												resetColorTarget({ trackId: target.trackId, elementId: target.element.id, scope: group.id, clearKeyframes: true });
											}}
										>
											<HugeiconsIcon icon={ArrowTurnBackwardIcon} className="size-3.5" />
											{groupAnimated && <span aria-hidden className="bg-primary absolute top-0.5 right-0.5 size-1.5 rotate-45 rounded-[1px]" />}
										</button>
									</Hint>
								)}
							</span>
						}
					>
						{body[group.id]}
					</InspectorGroup>
				);
			})}
		</div>
	);
}

export const LOOK_THUMB_PIPELINE_VERSION = "v1";
const MAX_LOOK_THUMB_CACHE = 256;
const lookThumbCache = new Map<string, string>();
const baseImages = new Map<string, Promise<ImageData | null>>();
const pendingThumbnails = new Map<string, Set<(result: LookThumbResult) => void>>();
onMemoryPressure(() => {
	lookThumbCache.clear();
	baseImages.clear();
});
let encodeCanvas: HTMLCanvasElement | null = null;
const LOOK_PREVIEW_PHOTO = "/effects/preview.jpg";

export type LookThumbResult =
	| { status: "loading"; url: null }
	| { status: "ready"; url: string }
	| { status: "unavailable"; url: null };

export interface LookThumbDescriptor {
	key: string;
	lutDigest: string | null;
	interpolation: "none" | "direct" | "trilinear";
	pipelineVersion: string;
	unavailable: boolean;
}

/**
 * Deterministic cache key for a look tile thumbnail.
 * Combines photo, full LUT content digest (for custom LUTs), interpolation mode and color pipeline version.
 */
export function buildLookThumbnailDescriptor({
	id,
	photo = LOOK_PREVIEW_PHOTO,
	lutData,
}: {
	id: string;
	photo?: string;
	lutData?: string;
}): LookThumbDescriptor {
	if (id === "none") {
		return {
			key: `${photo}|none|none|${LOOK_THUMB_PIPELINE_VERSION}`,
			lutDigest: null,
			interpolation: "none",
			pipelineVersion: LOOK_THUMB_PIPELINE_VERSION,
			unavailable: false,
		};
	}
	if (id === "custom") {
		const lutDigest = typeof lutData === "string" && lutData.length > 0 ? customLutTextureId(lutData) : null;
		if (!lutDigest) {
			return {
				key: `${photo}|custom:unavailable|trilinear|${LOOK_THUMB_PIPELINE_VERSION}`,
				lutDigest: null,
				interpolation: "trilinear",
				pipelineVersion: LOOK_THUMB_PIPELINE_VERSION,
				unavailable: true,
			};
		}
		return {
			key: `${photo}|${lutDigest}|trilinear|${LOOK_THUMB_PIPELINE_VERSION}`,
			lutDigest,
			interpolation: "trilinear",
			pipelineVersion: LOOK_THUMB_PIPELINE_VERSION,
			unavailable: false,
		};
	}
	return {
		key: `${photo}|look:${id}|direct|${LOOK_THUMB_PIPELINE_VERSION}`,
		lutDigest: null,
		interpolation: "direct",
		pipelineVersion: LOOK_THUMB_PIPELINE_VERSION,
		unavailable: false,
	};
}

/**
 * Evaluates a look or imported custom 3D LUT over RGBA pixel data using the same
 * 0..1 domain and trilinear sampling as the GPU look pass. Returns null when a custom LUT is unavailable.
 */
export function applyLookToRgbaPixels({
	id,
	source,
	lutData,
}: {
	id: string;
	source: Uint8ClampedArray;
	lutData?: string;
}): Uint8ClampedArray | null {
	const out = new Uint8ClampedArray(source);
	if (id === "none") return out;
	if (id === "custom") {
		const lutId = typeof lutData === "string" && lutData.length > 0 ? customLutTextureId(lutData) : null;
		const cube = lutId ? getCubeForTextureId(lutId) : null;
		if (!cube) return null;
		for (let i = 0; i < out.length; i += 4) {
			const [r, g, b] = sampleCube(cube, out[i] / 255, out[i + 1] / 255, out[i + 2] / 255);
			out[i] = Math.round(r * 255);
			out[i + 1] = Math.round(g * 255);
			out[i + 2] = Math.round(b * 255);
		}
		return out;
	}
	const look = LOOKS.find((item) => item.id === id);
	if (look) {
		for (let i = 0; i < out.length; i += 4) {
			const [r, g, b] = look.fn([out[i] / 255, out[i + 1] / 255, out[i + 2] / 255]);
			out[i] = Math.round(r * 255);
			out[i + 1] = Math.round(g * 255);
			out[i + 2] = Math.round(b * 255);
		}
	}
	return out;
}

function storeLookThumbCache(key: string, url: string): void {
	lookThumbCache.delete(key);
	lookThumbCache.set(key, url);
	while (lookThumbCache.size > MAX_LOOK_THUMB_CACHE) {
		const oldest = lookThumbCache.keys().next().value;
		if (oldest === undefined) break;
		lookThumbCache.delete(oldest);
	}
}

export function clearLookThumbCacheForTest(): void {
	lookThumbCache.clear();
	baseImages.clear();
	pendingThumbnails.clear();
}

function loadLookPhoto(photo: string): Promise<ImageData | null> {
	const cached = baseImages.get(photo);
	if (cached) return cached;
	const pending = new Promise<ImageData | null>((resolve) => {
		const image = new Image();
		image.onload = () => {
			try {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 80;
				const ctx = canvas.getContext("2d", { willReadFrequently: true });
				const side = Math.min(image.naturalWidth, image.naturalHeight);
				ctx?.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 80, 80);
				resolve(ctx?.getImageData(0, 0, 80, 80) ?? null);
			} catch {
				resolve(null);
			}
		};
		image.onerror = () => resolve(null);
		image.src = photo;
	});
	baseImages.set(photo, pending);
	void pending.then((data) => {
		if (!data && baseImages.get(photo) === pending) baseImages.delete(photo);
	});
	return pending;
}

function encodeLookThumbnail(id: string, base: ImageData, lutData?: string): string | null {
	const graded = applyLookToRgbaPixels({ id, source: base.data, lutData });
	if (!graded) return null;
	const out = new ImageData(graded as Uint8ClampedArray<ArrayBuffer>, base.width, base.height);
	encodeCanvas ??= document.createElement("canvas");
	encodeCanvas.width = out.width;
	encodeCanvas.height = out.height;
	encodeCanvas.getContext("2d", { willReadFrequently: true })?.putImageData(out, 0, 0);
	return encodeCanvas.toDataURL("image/jpeg", 0.85);
}

function useLookThumbnail(id: string, photo: string = LOOK_PREVIEW_PHOTO, lutData?: string): LookThumbResult {
	const descriptor = buildLookThumbnailDescriptor({ id, photo, lutData });
	const { key, unavailable } = descriptor;
	const [result, setResult] = useState<LookThumbResult>(() => {
		if (unavailable) return { status: "unavailable", url: null };
		const cached = lookThumbCache.get(key);
		return cached ? { status: "ready", url: cached } : { status: "loading", url: null };
	});
	useEffect(() => {
		if (unavailable) {
			setResult({ status: "unavailable", url: null });
			return;
		}
		const cached = lookThumbCache.get(key);
		if (cached) {
			storeLookThumbCache(key, cached);
			setResult({ status: "ready", url: cached });
			return;
		}
		setResult({ status: "loading", url: null });
		const subscribers = pendingThumbnails.get(key) ?? new Set<(res: LookThumbResult) => void>();
		subscribers.add(setResult);
		if (!pendingThumbnails.has(key)) {
			pendingThumbnails.set(key, subscribers);
			void loadLookPhoto(photo).then((base) => {
				if (!base || !subscribers.size) {
					pendingThumbnails.delete(key);
					return;
				}
				whenScrollIdle(() => {
					pendingThumbnails.delete(key);
					if (!subscribers.size) return;
					const thumbnail = encodeLookThumbnail(id, base, lutData);
					if (!thumbnail) {
						const failed: LookThumbResult = { status: "unavailable", url: null };
						for (const show of subscribers) show(failed);
						return;
					}
					storeLookThumbCache(key, thumbnail);
					const ready: LookThumbResult = { status: "ready", url: thumbnail };
					for (const show of subscribers) show(ready);
				});
			});
		}
		return () => {
			subscribers.delete(setResult);
		};
	}, [id, key, lutData, photo, unavailable]);
	return result;
}

function readReducedMotion(): boolean {
	if (typeof document !== "undefined" && document.documentElement.getAttribute("data-gz-motion") === "reduced") return true;
	if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
		return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	}
	return false;
}

const reducedMotionListeners = new Set<() => void>();
let reducedMotionTeardown: (() => void) | null = null;

function subscribeReducedMotion(listener: () => void): () => void {
	reducedMotionListeners.add(listener);
	if (!reducedMotionTeardown) {
		const notify = () => {
			for (const fn of reducedMotionListeners) fn();
		};
		const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(prefers-reduced-motion: reduce)")
			: null;
		mq?.addEventListener?.("change", notify);
		const obs = typeof MutationObserver !== "undefined" && typeof document !== "undefined"
			? new MutationObserver(notify)
			: null;
		if (obs && typeof document !== "undefined") {
			obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-gz-motion"] });
		}
		reducedMotionTeardown = () => {
			mq?.removeEventListener?.("change", notify);
			obs?.disconnect();
		};
	}
	return () => {
		reducedMotionListeners.delete(listener);
		if (reducedMotionListeners.size === 0 && reducedMotionTeardown) {
			reducedMotionTeardown();
			reducedMotionTeardown = null;
		}
	};
}

function useReducedMotion(): boolean {
	return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

/** The look's colour table made while the pointer rests on its tile, so applying it is only the upload. */
function warmLook(id: string, lutData?: string) {
	if (id === "none") return;
	const make = () => {
		const texId = id === "custom" ? (lutData ? customLutTextureId(lutData) : null) : lookTextureId(id);
		if (texId) getLutStrip(texId);
	};
	if (typeof requestIdleCallback === "function") requestIdleCallback(make, { timeout: 300 });
	else setTimeout(make, 0);
}

/** A look's name under its tile: up to two lines (the tiles are 80 px wide; «Tungsten 800 Night» was cut). */
const LOOK_LABEL = TILE_LABEL;

const WIPE_KEYFRAMES = `@keyframes studio-look-wipe { 0%, 10% { clip-path: inset(0 100% 0 0); } 45%, 60% { clip-path: inset(0 0 0 0); } 95%, 100% { clip-path: inset(0 100% 0 0); } }`;

export function buildLookTileDragData({
	id,
	name,
	lutData,
}: {
	id: string;
	name: string;
	lutData?: string;
}): {
	id: string;
	type: "effect";
	name: string;
	effectType: string;
	targetElementTypes: typeof EFFECT_STACK_TARGET_TYPES;
	params: ParamValues;
} | null {
	if (id === "none") return null;
	const selection = id === "custom"
		? (lutData ? resolveLookSelection({ look: "custom", lutData, lutName: name }) : null)
		: resolveLookSelection({ look: id });
	if (!selection) return null;
	const params = buildLookDragParams(selection);
	if (!params) return null;
	const dragId = selection.kind === "custom" ? `look:custom:${selection.lutDigest}` : `look:${id}`;
	return {
		id: dragId,
		type: "effect",
		name,
		effectType: COLOR_EFFECT_TYPE,
		targetElementTypes: EFFECT_STACK_TARGET_TYPES,
		params,
	};
}

export function LookTile({
	id,
	name,
	active,
	onPick,
	photo,
	lutData,
}: {
	id: string;
	name: string;
	active: boolean;
	onPick: () => void;
	/** The photo it is graded on (a theme's), else the default portrait. */
	photo?: string;
	/** Validated base64 LUT data when `id === "custom"`. */
	lutData?: string;
}) {
	const thumb = useLookThumbnail(id, photo, lutData);
	const original = useLookThumbnail("none", photo);
	const reducedMotion = useReducedMotion();
	const [hovered, setHovered] = useState(false);
	const [comparing, setComparing] = useState(false);
	const dragData = buildLookTileDragData({ id, name, lutData });
	const canCompare = id !== "none" && thumb.status === "ready" && original.status === "ready";
	const displayUrl = comparing && original.url ? original.url : thumb.url;
	return (
		<div className="group relative">
			<button
				type="button"
				{...tileActivation(onPick)}
				// which look (for tests and tools; its spoken name is the aria-label below)
				data-look-tile={id}
				data-look-thumb-state={thumb.status}
				data-active={active ? "true" : undefined}
				data-no-translate
				aria-pressed={active}
				// Dragged onto a clip it grades that clip with this look; onto empty space it becomes a filter layer.
				draggable={Boolean(dragData)}
				onDragStart={(event) => {
					if (!dragData) {
						event.preventDefault();
						return;
					}
					EditorCore.getInstance().timeline.dragSource.begin({
						dataTransfer: event.dataTransfer,
						dragData,
					});
				}}
				onDragEnd={() => EditorCore.getInstance().timeline.dragSource.end()}
				onMouseEnter={() => {
					setHovered(true);
					warmLook(id, lutData);
				}}
				onMouseLeave={() => setHovered(false)}
				onFocus={() => {
					setHovered(true);
					warmLook(id, lutData);
				}}
				onBlur={() => setHovered(false)}
				onKeyDown={(event) => {
					if (canCompare && (event.key === "b" || event.key === "B")) {
						event.preventDefault();
						setComparing((prev) => !prev);
					}
				}}
				className="focus-visible:ring-[var(--ring)] flex w-full min-w-0 flex-col gap-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
				aria-label={t("Apply {name}", { name })}
				title={t("{name} — double-click to apply", { name })}
			>
				<div
					className={cn(
						"bg-[var(--gz-s2)] relative aspect-square w-full overflow-hidden rounded-md border-2 transition-colors",
						active
							? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] ring-1 ring-inset ring-[var(--gz-accent-border)]"
							: "border-[var(--gz-line)] group-hover:border-[var(--gz-input-border-hover)]",
					)}
				>
					{thumb.status === "unavailable" ? (
						<div className="text-muted-foreground flex size-full items-center justify-center p-1 text-center text-[10px] leading-tight">
							{t("LUT unavailable")}
						</div>
					) : hovered && !reducedMotion && original.url && id !== "none" && !comparing ? (
						<>
							<style>{WIPE_KEYFRAMES}</style>
							<img src={original.url} alt="" className="absolute inset-0 size-full object-cover" />
							{thumb.url && (
								<img
									src={thumb.url}
									alt=""
									className="absolute inset-0 size-full object-cover"
									style={{ animation: "studio-look-wipe 1.6s ease-in-out infinite" }}
								/>
							)}
						</>
					) : (
						displayUrl && <img src={displayUrl} alt="" className="size-full object-cover" />
					)}
					{active && (
						<span
							data-applied-badge=""
							aria-hidden="true"
							className="bg-primary text-primary-foreground pointer-events-none absolute top-1 right-1 z-10 grid size-4 place-items-center rounded-full shadow-sm"
						>
							<svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
								<path d="M2.5 6.2 5 8.7 9.5 3.5" />
							</svg>
						</span>
					)}
				</div>
				<span className={cn("min-h-[2.4em]", LOOK_LABEL, active && "text-foreground font-medium")}>{name}</span>
			</button>
			{reducedMotion && canCompare && (
				<button
					type="button"
					data-look-compare={id}
					aria-pressed={comparing}
					aria-label={t("Compare original and {name}", { name })}
					onDoubleClick={stopTileDoubleClick}
					onClick={(event) => {
						event.stopPropagation();
						setComparing((prev) => !prev);
					}}
					className={cn(
						"focus-visible:ring-[var(--ring)] absolute top-1 left-1 z-10 rounded border px-1 py-0.5 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2",
						comparing
							? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
							: "border-[var(--gz-line)] bg-background/90 text-foreground hover:border-[var(--gz-input-border-hover)]",
					)}
				>
					{comparing ? t("Before") : t("After")}
				</button>
			)}
			<TileAddButton onAdd={onPick} label="Apply" />
		</div>
	);
}

/** Bilingual EN/RU summary stating exact applied and skipped counts for a look preset. */
export function formatLookStackApplyToast(
	name: string,
	appliedCount: number,
	skippedNames: readonly string[],
	lang: Lang = useLang.getState().lang,
): string {
	if (lang === "ru") {
		const base = `Образ «${name}» применён (применено: ${appliedCount})`;
		return skippedNames.length > 0
			? `${base} · пропущено: ${skippedNames.length} (${skippedNames.join(", ")})`
			: base;
	}
	const effectWord = appliedCount === 1 ? "effect" : "effects";
	const base = `Look "${name}" applied (${appliedCount} ${effectWord})`;
	return skippedNames.length > 0
		? `${base} · skipped ${skippedNames.length}: ${skippedNames.join(", ")}`
		: base;
}

/** Transactionally applies a saved look effect stack to a re-resolved target clip (one undo step). */
export function applyLookStackTransaction({
	targetRef,
	look,
	asyncContext,
}: {
	targetRef: ElementRef;
	look: StudioLook;
	asyncContext?: AsyncTargetContext;
}): LookApplyTransactionResult {
	const editor = EditorCore.getInstance();
	if (asyncContext) {
		const check = validateAsyncLookContext(asyncContext, [targetRef]);
		if (check.status === "context-changed") {
			return { status: "context-changed", changed: 0, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [], staleRefs: [] };
		}
		if (check.status === "stale") {
			return { status: "stale", changed: 0, skipped: 0, rejected: 0, appliedRefs: [], skippedNames: [], staleRefs: check.staleRefs };
		}
	} else {
		markLookTargetsMutated([targetRef]);
	}

	const supported = look.effects.filter((e) => effectsRegistry.has(e.type));
	const unsupportedNames = look.effects.filter((e) => !effectsRegistry.has(e.type)).map((e) => e.type);
	const skippedNames = [...look.skipped, ...unsupportedNames];

	if (supported.length === 0) {
		return { status: "empty", changed: 0, skipped: skippedNames.length, rejected: 0, appliedRefs: [], skippedNames };
	}

	const before = tracksNow();
	if (!before) {
		return { status: "empty", changed: 0, skipped: skippedNames.length, rejected: 1, appliedRefs: [], skippedNames };
	}

	const found = findElementOnTrack({ tracks: before, trackId: targetRef.trackId, elementId: targetRef.elementId });
	if (!found || isTrackLocked(found.track) || !isVisualElement(found.element)) {
		return { status: "empty", changed: 0, skipped: skippedNames.length, rejected: 1, appliedRefs: [], skippedNames };
	}

	const added = supported.map((e) => ({ id: generateUUID(), type: e.type, params: { ...e.params }, enabled: true }));
	const after = updateElementInSceneTracks({
		tracks: before,
		trackId: targetRef.trackId,
		elementId: targetRef.elementId,
		update: (element) => {
			if (!isVisualElement(element)) return element;
			return { ...element, effects: [...(element.effects ?? []), ...added] } as TimelineElement;
		},
	});
	if (after === before) {
		return { status: "empty", changed: 0, skipped: skippedNames.length, rejected: 1, appliedRefs: [], skippedNames };
	}

	editor.command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	return {
		status: "applied",
		changed: added.length,
		skipped: skippedNames.length,
		rejected: 0,
		appliedRefs: [targetRef],
		skippedNames,
	};
}

/** Adds a saved look (an effect stack or mixed Grade + effects preset) to the target — one ⌘Z. */
export function applyLookStack(
	target: Target,
	look: StudioLook,
	asyncContext?: AsyncTargetContext,
): Promise<LookApplyTransactionResult | null> {
	// a look saved from the grading window («Save as look») or a mixed preset with Grade replaces the grade
	// AND preserves all additional supported effects (e.g. Grain) with exact applied/skipped counts (RF-09).
	if (look.effects.some((e) => e.type === GRADE_EFFECT_TYPE)) {
		const ctx = asyncContext ?? beginAsyncLookOperation([{ trackId: target.trackId, elementId: target.element.id }]);
		return import("@/colour/grade/gallery/actions").then((m) =>
			m.applyGradeLook(target, look, { asyncContext: ctx }),
		);
	}
	if (target.kind !== "clip") {
		toast.info(t("Select a clip to apply a look stack."));
		return Promise.resolve(null);
	}
	const result = applyLookStackTransaction({
		targetRef: { trackId: target.trackId, elementId: target.element.id },
		look,
		asyncContext,
	});
	if (result.status === "applied" && result.changed > 0) {
		toast.success(formatLookStackApplyToast(look.name, result.changed, result.skippedNames));
	} else if (result.status === "empty") {
		if (result.rejected > 0) {
			toast.info(t("Target clip is no longer available or is locked."));
		} else {
			toast.error(t("“{name}” has no effects we support ({skipped}).", { name: look.name, skipped: result.skippedNames.join(", ") || "empty" }));
		}
	}
	return Promise.resolve(result);
}

export function StackLookTile({ look, onPick }: { look: StudioLook; onPick: () => void }) {
	const [hovered, setHovered] = useState(false);
	const reducedMotion = useReducedMotion();
	const buildPasses = (time: EffectTimeContext): EffectPass[] =>
		look.effects
			.filter((e) => effectsRegistry.has(e.type))
			.flatMap((e) =>
				resolveEffectPasses({ definition: effectsRegistry.get(e.type), effectParams: e.params, width: 160, height: 160, time }),
			);
	return (
		<div className="group relative">
			<button
				type="button"
				{...tileActivation(onPick)}
				data-no-translate
				onMouseEnter={() => setHovered(true)}
				onMouseLeave={() => setHovered(false)}
				onFocus={() => setHovered(true)}
				onBlur={() => setHovered(false)}
				className="focus-visible:ring-[var(--ring)] flex w-full min-w-0 flex-col gap-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
				aria-label={t("Apply {name}", { name: look.name })}
				title={look.skipped.length ? t("{name} — double-click to apply. Not supported: {list}", { name: look.name, list: look.skipped.join(", ") }) : t("{name} — double-click to apply", { name: look.name })}
			>
				<div className="bg-[var(--gz-s2)] border-[var(--gz-line)] group-hover:border-[var(--gz-input-border-hover)] aspect-square w-full overflow-hidden rounded-md border-2 transition-colors">
					<FxThumbnail cacheKey={`look:${look.id}`} buildPasses={buildPasses} restTime={0.3} loopSeconds={1.5} hovered={!reducedMotion && hovered} />
				</div>
				<span className={`min-h-[2.4em] ${LOOK_LABEL}`}>{look.name}</span>
			</button>
			<TileAddButton onAdd={onPick} label="Apply" />
		</div>
	);
}

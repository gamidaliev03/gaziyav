// Keyframes on a clip or adjustment layer's grade node. The ◆ of a palette keys its numbers as one ⌘Z, or takes those
// keys away when they are all there. Once a number is animated, a wheel or a slider edits its key at the playhead
// (as the inspector does), not the still value under the animation — otherwise the drag would show nothing.
// The keys live where every effect's keys live: the clip's `animations`, path "effects.<node>.params.<key>".
import { getKeyframeAtTime, hasKeyframesForPath, resolveEffectParamsAtTime, upsertPathKeyframe } from "@/animation";
import { buildEffectParamPath } from "@/animation/effect-param-channel";
import type { ElementAnimations } from "@/animation/types";
import { BatchCommand } from "@/commands";
import { TracksSnapshotCommand, UpsertKeyframeCommand } from "@/commands/timeline";
import { getElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import type { ColorEdit } from "@/effects/components/color-controls";
import { commitFrom, tracksNow } from "@/effects/components/adjustment-view";
import type { ParamValues } from "@/params";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import type { MediaTime } from "@/wasm";
import { findElement, type GradeTarget, nodeEdit, nodeParams, withNodeParams } from "../edit";

const animationsOf = (element: TimelineElement | null): ElementAnimations | undefined =>
	element && "animations" in element ? (element.animations as ElementAnimations | undefined) : undefined;

/** Where the playhead is in the target's element now. */
function playhead(element: TimelineElement): { localTime: MediaTime; inside: boolean } {
	const { localTime, isPlayheadWithinElementRange } = getElementPlayhead({
		playheadTime: EditorCore.getInstance().playback.getCurrentTime(),
		startTime: element.startTime,
		duration: element.duration,
	});
	return { localTime, inside: isPlayheadWithinElementRange };
}

const pathOf = (nodeId: string, key: string) => buildEffectParamPath({ effectId: nodeId, paramKey: key });

/** True when any of the node's settings has keys. */
export function isNodeAnimated(target: GradeTarget, nodeId: string, tracks: SceneTracks | null = tracksNow()): boolean {
	const animations = animationsOf(findElement(tracks, target));
	if (!animations) return false;
	const prefix = pathOf(nodeId, "");
	return Object.keys(animations).some((path) => path.startsWith(prefix) && hasKeyframesForPath({ animations, propertyPath: path as never }));
}

/** The node's settings as the picture has them at the playhead (keys resolved). */
export function keyedNodeParams(target: GradeTarget, nodeId: string): ParamValues | null {
	const params = nodeParams(target, nodeId);
	if (!params) return null;
	const element = findElement(tracksNow(), target);
	const animations = animationsOf(element);
	if (!element || !animations) return params;
	return resolveEffectParamsAtTime({ effectId: nodeId, params, animations, localTime: playhead(element).localTime });
}

/** The tracks with `patch` put on the node: animated keys at the playhead, the rest as still values. */
function withKeyedPatch(tracks: SceneTracks, target: GradeTarget, nodeId: string, patch: ParamValues): SceneTracks {
	const element = findElement(tracks, target);
	const base = nodeParams(target, nodeId) ?? {};
	let animations = animationsOf(element);
	const still: ParamValues = {};
	const where = element ? playhead(element) : null;
	for (const [key, value] of Object.entries(patch)) {
		const path = pathOf(nodeId, key);
		const describe = element && where?.inside && animations && hasKeyframesForPath({ animations, propertyPath: path }) ? resolveAnimationTarget({ element, path }) : null;
		if (describe && where) {
			animations = upsertPathKeyframe({ animations, propertyPath: path, time: where.localTime, value, channelLayout: describe.channelLayout, coerceValue: describe.coerceValue });
		} else {
			still[key] = value;
		}
	}
	const next = withNodeParams(tracks, target, nodeId, { ...base, ...still });
	if (!element || animations === animationsOf(element)) return next;
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === target.trackId ? ({ ...track, elements: track.elements.map((e) => (e.id === element.id ? ({ ...e, animations } as TimelineElement) : e)) } as T) : track;
	return { ...next, main: patchTrack(next.main), overlay: next.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"] };
}

/** `nodeEdit` that writes an animated number's key at the playhead instead of its still value. */
export function keyedNodeEdit(target: GradeTarget, nodeId: string, beforeRef: { current: SceneTracks | null }): ColorEdit {
	if (!isNodeAnimated(target, nodeId)) return nodeEdit(target, nodeId, beforeRef);
	return {
		start: () => {
			beforeRef.current ??= tracksNow();
		},
		preview: (patch) => {
			const tracks = tracksNow();
			if (tracks) EditorCore.getInstance().timeline.updateTracks(withKeyedPatch(tracks, target, nodeId, patch));
		},
		end: () =>
			queueMicrotask(() => {
				commitFrom(beforeRef.current);
				beforeRef.current = null;
			}),
		apply: (patch) => {
			const before = tracksNow();
			if (!before) return;
			const after = withKeyedPatch(before, target, nodeId, patch);
			if (after !== before) EditorCore.getInstance().command.execute({ command: new TracksSnapshotCommand({ before, after }) });
		},
	};
}

export interface PaletteKeyState {
	/** The playhead is over the clip (a key can be set). */
	enabled: boolean;
	/** Some of the palette's numbers are animated. */
	animated: boolean;
	/** Every one of them has a key right at the playhead. */
	keyed: boolean;
}

export function paletteKeyState(target: GradeTarget, nodeId: string, keys: readonly string[]): PaletteKeyState {
	const element = findElement(tracksNow(), target);
	if (!element) return { enabled: false, animated: false, keyed: false };
	const animations = animationsOf(element);
	const { localTime, inside } = playhead(element);
	const animated = keys.some((key) => hasKeyframesForPath({ animations, propertyPath: pathOf(nodeId, key) }));
	const keyed = inside && keys.every((key) => getKeyframeAtTime({ animations, propertyPath: pathOf(nodeId, key), time: localTime }) !== null);
	return { enabled: inside, animated, keyed };
}

/** ◆ of a palette: keys every number of it at the playhead with its value there, or removes them all (one ⌘Z). */
export function togglePaletteKey(target: GradeTarget, nodeId: string, keys: readonly string[]) {
	const editor = EditorCore.getInstance();
	const element = findElement(tracksNow(), target);
	if (!element) return;
	const { localTime, inside } = playhead(element);
	if (!inside) return;
	const animations = animationsOf(element);
	const state = paletteKeyState(target, nodeId, keys);
	if (state.keyed) {
		const keyframes = keys.flatMap((key) => {
			const propertyPath = pathOf(nodeId, key);
			const found = getKeyframeAtTime({ animations, propertyPath, time: localTime });
			return found ? [{ trackId: target.trackId, elementId: element.id, propertyPath, keyframeId: found.id }] : [];
		});
		editor.timeline.removeKeyframes({ keyframes });
		return;
	}
	const values = keyedNodeParams(target, nodeId);
	if (!values) return;
	const keyframes = keys.map((key) => ({ trackId: target.trackId, elementId: element.id, propertyPath: pathOf(nodeId, key), time: localTime, value: values[key] ?? 0 }));
	if ("effects" in element && element.effects?.some((effect) => effect.id === nodeId)) {
		editor.timeline.upsertKeyframes({ keyframes });
		return;
	}
	// The first corrector exists on screen before it has settings in the project. Its first key creates both in one edit.
	const before = tracksNow();
	if (!before) return;
	const after = withNodeParams(before, target, nodeId, values);
	editor.command.execute({ command: new BatchCommand([new TracksSnapshotCommand({ before, after }), ...keyframes.map((key) => new UpsertKeyframeCommand(key))]) });
}

/**
 * The node row's settings and its edit contract, following the playhead while the node is animated (a still node
 * does not re-render as the film plays).
 */
export function useKeyedNode(target: GradeTarget, nodeId: string, beforeRef: { current: SceneTracks | null }): { params: ParamValues; edit: ColorEdit } {
	useEditor((e) => (isNodeAnimated(target, nodeId) ? e.playback.getCurrentTime() : -1), ["playback", "timeline", "scenes"]);
	return { params: keyedNodeParams(target, nodeId) ?? {}, edit: keyedNodeEdit(target, nodeId, beforeRef) };
}

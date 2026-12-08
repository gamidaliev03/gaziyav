import { BatchCommand, type Command, InsertElementCommand } from "@/commands";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { isTrackLocked } from "@/timeline/track-lock";
import { EditorCore } from "@/core";
import { buildDefaultEffectInstance } from "@/effects";
import { getSelectedVisualClips } from "@/effects/components/apply-effect";
import { MOGRAPH_BY_KIND } from "@/montage/mograph";
import { mographElement } from "@/montage/mograph-insert";
import type { ParamValues } from "@/params";
import type { SceneTracks, TimelineElement, TimelineTrack, VisualElement } from "@/timeline";
import { updateElementInSceneTracks } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { type EffectSet, placeSetLayers, setEffectType } from "./catalog";

const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;

/**
 * The clip with the set's shader added as its own link. A set never rewrites the clip's own effect of that kind: a
 * look the user chose, a Light Leak they tuned — they stay as they were, and the set's shader goes on top of them as
 * a separate link (the chain is non-destructive: an effect never overwrites another).
 */
function withSetEffect({
	tracks,
	trackId,
	elementId,
	effectType,
	params,
}: {
	tracks: SceneTracks;
	trackId: string;
	elementId: string;
	effectType: string;
	params?: ParamValues;
}): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId,
		elementId,
		elementPredicate: isVisualElement,
		update: (element) => {
			const instance = buildDefaultEffectInstance({ effectType });
			const effects = (element as VisualElement).effects ?? [];
			return {
				...element,
				effects: [...effects, { ...instance, params: { ...instance.params, ...(params ?? {}) } }],
			} as VisualElement;
		},
	});
}

/**
 * The set's shaders on the clips: each its own link, one after the other. One step for all the clips, so a set on
 * several clips gives every one of them its links (the clips are read as they are when the set is applied).
 */
function setEffectCommands({
	set,
	targets,
}: {
	set: EffectSet;
	targets: ReadonlyArray<{ track: TimelineTrack; element: TimelineElement }>;
}): Command[] {
	const editor = EditorCore.getInstance();
	const before = editor.scenes.getActiveScene().tracks;
	let current = before;
	for (const { track, element } of targets) {
		for (const effect of set.effects) {
			current = withSetEffect({
				tracks: current,
				trackId: track.id,
				elementId: element.id,
				effectType: setEffectType(effect),
				params: typeof effect === "string" ? undefined : effect.params,
			});
		}
	}
	return [new TracksSnapshotCommand({ before, after: current })];
}

/** The set's graphics over the clip's time, each on a track above. */
function setLayerCommands({
	set,
	track,
	element,
}: {
	set: EffectSet;
	track: TimelineTrack;
	element: TimelineElement;
}): Command[] {
	const layers = placeSetLayers({
		set,
		clipSeconds: seconds(element.duration),
		graphicSeconds: (kind) => MOGRAPH_BY_KIND.get(kind)?.dur ?? seconds(element.duration),
	}).flatMap(({ layer, from, seconds: length }) => {
		const kind = MOGRAPH_BY_KIND.get(layer.kind);
		if (!kind) return [];
		const graphic = mographElement(kind, seconds(element.startTime) + from);
		return [
			new InsertElementCommand({
				element: {
					...graphic,
					duration: mediaTime({ ticks: Math.round(length * TICKS_PER_SECOND) }),
					params: { ...graphic.params, ...layer.params },
				},
				placement: { mode: "auto" },
			}),
		];
	});
	return layers;
}

/** What one clip gets from the set: its shaders on the clip, its graphics over the clip's time, each on a track above. */
export function setCommandsFor({
	set,
	track,
	element,
}: {
	set: EffectSet;
	track: TimelineTrack;
	element: TimelineElement;
}): Command[] {
	return [...setEffectCommands({ set, targets: [{ track, element }] }), ...setLayerCommands({ set, track, element })];
}

/** The clips a set goes on: the selected visual clips, else the main-track clip under the playhead. */
function setTargets(): Array<{ track: TimelineTrack; element: TimelineElement }> {
	const selected = getSelectedVisualClips();
	if (EditorCore.getInstance().selection.getSelectedElements().length > 0) return selected;
	const editor = EditorCore.getInstance();
	const main = editor.scenes.getActiveScene().tracks.main;
	if (isTrackLocked(main)) return [];
	const time = editor.playback.getCurrentTime();
	const under = main.elements.find((e) => e.startTime <= time && time < e.startTime + e.duration && isVisualElement(e));
	return under ? [{ track: main, element: under }] : [];
}

/** The set dropped on a clip: all of it on that clip, one undo step. */
export function applyEffectSetTo(set: EffectSet, clip: { trackId: string; elementId: string }): void {
	const editor = EditorCore.getInstance();
	const [target] = editor.timeline.getElementsWithTracks({ elements: [clip] });
	if (!target || isTrackLocked(target.track) || !isVisualElement(target.element)) return;
	editor.command.execute({ command: new BatchCommand(setCommandsFor({ set, ...target })) });
}

/** The set on its clips as ONE undo step. Returns how many clips got it (0: no clip to put it on). */
export function applyEffectSet(set: EffectSet): number {
	const targets = setTargets();
	if (targets.length === 0) return 0;
	// the shaders of all the clips in one step, then each clip's graphics
	const commands: Command[] = [...setEffectCommands({ set, targets })];
	for (const { track, element } of targets) commands.push(...setLayerCommands({ set, track, element }));
	EditorCore.getInstance().command.execute({ command: new BatchCommand(commands) });
	return targets.length;
}

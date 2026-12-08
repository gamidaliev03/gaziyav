import { isTrackLocked } from "@/timeline/track-lock";
import { EditorCore } from "@/core";
import { AddClipEffectCommand, BatchCommand } from "@/commands";
import { isEffectTarget } from "@/effects/targets";
import { isVisualElement } from "@/timeline/element-utils";
import type { TimelineElement, TimelineTrack } from "@/timeline";

/** Selected visual clips (video, image, text, sticker, graphic). */
export function getSelectedVisualClips(): Array<{ track: TimelineTrack; element: TimelineElement }> {
	const editor = EditorCore.getInstance();
	return editor.timeline
		.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.filter(({ track, element }) => !isTrackLocked(track) && isVisualElement(element));
}

/**
 * Adds an effect to the selected picture clips and effect layers as one undo step.
 * Returns how many eligible elements got the effect.
 */
export function applyEffectToSelection({ effectType }: { effectType: string }): number {
	const editor = EditorCore.getInstance();
	const targets = editor.timeline
		.getElementsWithTracks({ elements: editor.selection.getSelectedElements() })
		.filter(({ track, element }) => !isTrackLocked(track) && isEffectTarget(element));
	if (targets.length === 0) return 0;
	const commands = targets.map(
		({ track, element }) =>
			new AddClipEffectCommand({ trackId: track.id, elementId: element.id, effectType }),
	);
	const command = commands.length === 1 ? commands[0] : new BatchCommand(commands);
	editor.command.execute({ command });
	// A single target opens its Effects tab so the new effect can be edited immediately.
	if (targets.length === 1 && typeof window !== "undefined")
		window.dispatchEvent(new CustomEvent("gz-clip-effect-added", { detail: { trackId: targets[0].track.id, elementId: targets[0].element.id, effectType } }));
	return targets.length;
}

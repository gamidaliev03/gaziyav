import type { PasteMode } from "@/commands/timeline/clipboard/paste";
import type { Effect } from "@/effects/types";
import type { ElementAnimations } from "@/animation/types";
import type { TimelineTransition } from "@/transitions/types";
import type { EditorCore } from "@/core";
import type {
	AnimationInterpolation,
	AnimationPath,
	ScalarCurveKeyframePatch,
	SelectedKeyframeRef,
} from "@/animation/types";
import type { ParamValue } from "@/params";
import type { Command } from "@/commands/base-command";
import type {
	CreateTimelineElement,
	ElementRef,
	TrackType,
} from "@/timeline";
import type { MediaTime } from "@/wasm";

export interface ElementClipboardItem {
	trackId: string;
	trackType: TrackType;
	element: CreateTimelineElement;
}

export interface KeyframeClipboardCurvePatch {
	componentKey: string;
	patch: ScalarCurveKeyframePatch;
}

export interface KeyframeClipboardItem {
	propertyPath: AnimationPath;
	timeOffset: MediaTime;
	value: ParamValue;
	interpolation: AnimationInterpolation;
	curvePatches: KeyframeClipboardCurvePatch[];
}

export interface ElementsClipboardEntry {
	type: "elements";
	items: ElementClipboardItem[];
}

export interface KeyframesClipboardEntry {
	type: "keyframes";
	sourceElement: ElementRef;
	/** Only this live timeline may use the implicit source clip when nothing is selected. */
	sourceScope: { projectId: string; sceneId: string; sessionRevision: number };
	items: KeyframeClipboardItem[];
}

/** One effect of a clip (copied by its ⧉ button in the Adjust tab), with its keyframes. */
export interface EffectClipboardEntry {
	type: "effect";
	effect: Effect;
	animations: ElementAnimations;
	sourceName: string;
}

/** A transition copied from a selected cut: what it is, how long, its settings. */
export interface TransitionClipboardEntry {
	type: "transition";
	transition: Pick<TimelineTransition, "type" | "duration" | "params">;
}

export interface ClipboardEntryByType {
	elements: ElementsClipboardEntry;
	keyframes: KeyframesClipboardEntry;
	effect: EffectClipboardEntry;
	transition: TransitionClipboardEntry;
}

export type ClipboardEntry = ClipboardEntryByType[keyof ClipboardEntryByType];
export type ClipboardEntryType = keyof ClipboardEntryByType;

export interface CopyContext {
	editor: EditorCore;
	selectedElements: ElementRef[];
	selectedKeyframes: SelectedKeyframeRef[];
}

export interface PasteContext {
	editor: EditorCore;
	selectedElements: ElementRef[];
	selectedKeyframes: SelectedKeyframeRef[];
	time: MediaTime;
	/** ⌘V: "insert" into the selected clip's track (or the copied clips' own), ⌥V: "over"; none = beside them. */
	mode?: PasteMode;
	/** Invoked context-menu lane, independent of the current clip selection. */
	targetTrackId?: string;
}

export interface ClipboardHandler<TType extends ClipboardEntryType> {
	type: TType;
	canCopy(context: CopyContext): boolean;
	copy(context: CopyContext): ClipboardEntryByType[TType] | null;
	paste(args: {
		entry: ClipboardEntryByType[TType];
		context: PasteContext;
	}): Command | null;
}

export type ClipboardHandlerMap = {
	[TType in ClipboardEntryType]: ClipboardHandler<TType>;
};

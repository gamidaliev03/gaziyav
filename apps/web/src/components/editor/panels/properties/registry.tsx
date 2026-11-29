import { generatorOf } from "@/generators/document";
import { isAiDefinition } from "@/montage/catalog";
import { COMPOSITION_DEF } from "@/montage/compositions";
import type { TimelineElement } from "@/timeline";
import type { InspectorTabId } from "./slots";

/**
 * What the panel calls the selected thing. The tabs are the same five for every kind, in one order
 * (./layout-places.ts BLOCK_ORDER): the kind only decides how its own first tab is named and where a few rows lie.
 */
export type ElementKind = "video" | "image" | "sticker" | "shape" | "ai" | "text" | "audio" | "effect";

export function elementKind(element: TimelineElement): ElementKind {
	switch (element.type) {
		case "graphic":
			// A compound clip stands on the timeline as a clip of its own (CapCut ⌥G): nothing of the AI composition's
			// panel belongs to it — the user sees Video/Audio/Speed/Color/Effects, like any other clip.
			if (isCompositionElement(element) && element.params?.compound === true) return "video";
			return isAiDefinition(element.definitionId) ? "ai" : "shape";
		default:
			return element.type;
	}
}

/** Tab ids of earlier versions (kept in the store per kind, used by older code) → the id that gathers them now. */
const LEGACY_TAB: Partial<Record<string, InspectorTabId>> = {
	masks: "cutout",
	tracking: "animation",
	bubble: "style",
	wordart: "style",
	captions: "style",
};

/** The gather id a stored or requested tab id stands for today (index.tsx opens that id's first section). */
export const currentTabId = (id: string | undefined): InspectorTabId | undefined => (id ? (LEGACY_TAB[id] ?? (id as InspectorTabId)) : undefined);

export const isCompositionElement = (element: TimelineElement) => element.type === "graphic" && element.definitionId === COMPOSITION_DEF;

export function kindLabel(element: TimelineElement): string {
	if (element.type === "graphic" && isCompositionElement(element)) return element.params?.compound ? "Compound clip" : "Old AI composition";
	if (element.type === "graphic" && generatorOf(element)) return "Generator";
	return {
		video: "Video",
		image: "Photo",
		sticker: "Sticker",
		shape: "Shape",
		ai: "AI layer",
		text: "Text",
		audio: "Audio",
		effect: "Effect",
	}[elementKind(element)];
}

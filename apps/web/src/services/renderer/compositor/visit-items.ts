import type { EffectPass } from "@/effects/types";
import type { FrameItemDescriptor, LayerDescriptor } from "./types";

export interface FramePassVisitor {
	/** Called for each layer's pre-mask `effectPassGroups` and post-mask `afterMaskPassGroups` in order. */
	visitLayerPassGroups(
		groups: EffectPass[][],
		layer: LayerDescriptor,
		stage: "preMask" | "postMask",
	): EffectPass[][] | void;
	/** Called for scene-level pass groups (`sceneEffect`, `transition`, `sceneTransition`). */
	visitScenePassGroups(
		groups: EffectPass[][],
		item: Extract<FrameItemDescriptor, { type: "sceneEffect" | "transition" | "sceneTransition" }>,
	): EffectPass[][] | void;
}

function visitLayer(layer: LayerDescriptor, visitor: FramePassVisitor): void {
	const nextPre = visitor.visitLayerPassGroups(layer.effectPassGroups, layer, "preMask");
	if (nextPre) layer.effectPassGroups = nextPre;
	if (layer.afterMaskPassGroups && layer.afterMaskPassGroups.length > 0) {
		const nextPost = visitor.visitLayerPassGroups(layer.afterMaskPassGroups, layer, "postMask");
		if (nextPost) layer.afterMaskPassGroups = nextPost;
	}
}

/**
 * Shared recursive visitor over all frame items, transition inputs (`from` and `to`),
 * and nested `sceneTransition` branches. Always traverses `effectPassGroups` before
 * `afterMaskPassGroups` so mask-to-shadow order is preserved consistently across
 * auxiliary texture collection and shader registration (FX-09).
 */
export function visitFrameItems(items: FrameItemDescriptor[], visitor: FramePassVisitor): void {
	for (const item of items) {
		if (item.type === "layer") {
			visitLayer(item, visitor);
			continue;
		}
		if (item.type === "transition") {
			if (item.from) visitLayer(item.from, visitor);
			if (item.to) visitLayer(item.to, visitor);
			const next = visitor.visitScenePassGroups(item.effectPassGroups, item);
			if (next) item.effectPassGroups = next;
			continue;
		}
		if (item.type === "sceneTransition") {
			visitFrameItems(item.from, visitor);
			visitFrameItems(item.to, visitor);
			const next = visitor.visitScenePassGroups(item.effectPassGroups, item);
			if (next) item.effectPassGroups = next;
			continue;
		}
		const next = visitor.visitScenePassGroups(item.effectPassGroups, item);
		if (next) item.effectPassGroups = next;
	}
}

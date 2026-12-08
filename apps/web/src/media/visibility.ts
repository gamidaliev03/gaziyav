import type { MediaAsset } from "./types";

type MediaEntry = Pick<MediaAsset, "ephemeral" | "motionProxy" | "editingOriginalOf" | "neural">;

const LEGACY_MEDIA_RESULTS = new Set(["ai.separate", "ai.parts"]);

export function isAppliedToolResult(asset: MediaEntry): boolean {
	const info = asset.neural;
	if (!info) return false;
	return info.scope ? info.scope === "clip" : !LEGACY_MEDIA_RESULTS.has(info.effect);
}

/** The library, source pickers and assistant show the same user-owned items. Timeline references resolve by ID. */
export function isMediaPoolAsset(asset: MediaEntry): boolean {
	return !asset.ephemeral && !asset.motionProxy && !asset.editingOriginalOf && !isAppliedToolResult(asset);
}

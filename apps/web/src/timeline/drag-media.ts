import type { MediaDragData } from "./drag";
import type { MediaAsset } from "@/media/types";

// The pool publishes a new array on insert/remove/replace. Keep the index only
// for that array, never for a project id (a project may be closed and reopened).
const indexes = new WeakMap<readonly MediaAsset[], ReadonlyMap<string, MediaAsset>>();

export function mediaIndex(assets: readonly MediaAsset[]): ReadonlyMap<string, MediaAsset> {
	let index = indexes.get(assets);
	if (!index) {
		const byId = new Map<string, MediaAsset>();
		for (const asset of assets) byId.set(asset.id, asset);
		index = byId;
		indexes.set(assets, index);
	}
	return index;
}

/** Preserve the displayed order at drag start, omitting files removed since. */
export function mediaInOrder(assets: readonly MediaAsset[], ids: readonly string[]): MediaAsset[] {
	const index = mediaIndex(assets);
	const ordered: MediaAsset[] = [];
	for (const id of ids) {
		const item = index.get(id);
		if (item) ordered.push(item);
	}
	return ordered;
}

/** The row under the pointer takes visuals first even when the user
 * grabbed a sound. Other sounds go to a parallel row on drop. */
export function primaryMediaType(assets: readonly MediaAsset[], drag: MediaDragData) {
	if (!drag.ids?.length) return drag.mediaType;
	const index = mediaIndex(assets);
	let sound = false;
	for (const id of drag.ids) {
		const asset = index.get(id);
		if (!asset) continue;
		if (asset.type !== "audio") return asset.type;
		sound = true;
	}
	return sound ? "audio" : drag.mediaType;
}

// A tool applied from the inspector (remove background, auto colour, enhance…) keeps its processed copy in the project
// while a clip shows it. A copy NO clip uses any more (its clip was deleted, the tool was applied again or taken off)
// is a potential reclaimable result. The latest project alone cannot prove it is safe to remove, because recoverable
// versions share the same media IDs. This classifier must not delete files without all retained version/recovery refs.
import type { MediaAsset } from "@/media/types";
import { includeMediaDependencies } from "@/media/references";
import { STABILIZE_EFFECT } from "@/motion/stabilization";

const REMAKEABLE: ReadonlySet<string> = new Set([
	"ai.removeBackground",
	"ai.blurBackground",
	"ai.colorBackground",
	"ai.quality",
	"ai.enhance",
	"ai.denoise",
	"ai.upscale2x",
	"ai.upscale4x",
	"ai.retouch",
	"ai.voiceEnhance",
	"ai.voiceChange",
	"ai.deflicker",
	"ai.autoColor",
	"ai.colorMatch",
	"ai.cleanup",
	STABILIZE_EFFECT,
]);
/** A copy this fresh stays: the session that made it may still come back (a crash's recovery, an older save). */
const FRESH_MS = 3 * 24 * 3600 * 1000;

/**
 * The tool copies of `assets` that the PROVIDED reference set does not name, directly or transitively.
 * Candidates only: for safe reclamation the input must include all timelines, retained versions and recovery snapshots.
 */
export function unusedToolCopies({ project, assets, now = Date.now() }: { project: unknown; assets: readonly MediaAsset[]; now?: number }): MediaAsset[] {
	const copies = assets.filter((asset) => !!asset.neural && asset.neural.scope !== "media" && REMAKEABLE.has(asset.neural.effect) && now - asset.file.lastModified > FRESH_MS);
	if (copies.length === 0) return [];
	let text = "";
	try {
		text = JSON.stringify(project) ?? "";
	} catch {
		return [];
	}
	if (!text) return [];
	const used = new Set<string>();
	for (const asset of assets) if (text.includes(asset.id)) used.add(asset.id);
	includeMediaDependencies(used, assets);
	return copies.filter((asset) => !used.has(asset.id));
}

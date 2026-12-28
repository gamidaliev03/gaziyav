// Export of Remotion AI layers (motion templates), engine plan E4: before the film is drawn, every AI layer of what is
// exported is rendered once into a transparent clip (layer-proxies.ts; unchanged ones come from the cache) and the
// export places it at its own track position like any other clip. The film then streams to disk in one encode, in any
// format the export writes — no in-memory copy of the film, no software x264 pass laid over it afterwards.
// Only ever runs from «Export».
import { t } from "@/i18n";
import type { ExportOptions } from "@/export";
import { jobCenter } from "@/jobs/store";
import { EditorCore } from "@/core";
import type { SceneTracks, TimelineElement } from "@/timeline";
import type { PictureRange } from "@/services/renderer/picture-range";
import { type CompositionSnapshot, playbackTracks } from "./compositions";
import { ensureProxies, exportGroups, setExportAll, useLayerProxies } from "./layer-proxies";

export type LayerClips =
	| { ok: true; /** groups that had to be rendered now (0: all came from the cache) */ rendered: number; release: () => void }
	| { ok: false; cancelled?: boolean; error?: string };

/**
 * Makes the clips of every AI layer in `base` (the tracks the export will render) and switches the export's tracks to
 * them. `release()` must be called when the export ends (success, failure or cancel): the editor's preview goes back to
 * the live overlay for uncovered layers.
 */
export async function prepareLayerClips({
	base,
	pictureRange,
	options,
	snapshot,
	isCancelled,
	onProgress,
}: {
	base: SceneTracks;
	pictureRange?: PictureRange;
	options: ExportOptions;
	snapshot: CompositionSnapshot;
	isCancelled: () => boolean;
	onProgress?: (fraction: number) => void;
}): Promise<LayerClips> {
	const noop = { ok: true as const, rendered: 0, release: () => {} };
	// the main track alone, or chosen elements: no AI layer is in that file
	if (options.mainTrackOnly || options.elements) return noop;
	const groups = exportGroups(base, snapshot, pictureRange);
	if (!groups.length) return noop;
	const assets = new Set(EditorCore.getInstance().media.getAssets().map((a) => a.id));
	const ready = useLayerProxies.getState().ready;
	const missing = groups.filter((g) => !(ready[g.key] && assets.has(ready[g.key].assetId))).length;
	if (missing) jobCenter.update("export", { stage: "Rendering AI layers" });
	// (progress only when something is rendered: cached clips take no share of the bar)
	let ok: boolean;
	try {
		ok = await ensureProxies(groups, snapshot.settings, isCancelled, missing ? onProgress : undefined);
	} catch (error) {
		if (isCancelled()) return { ok: false, cancelled: true };
		return { ok: false, error: error instanceof Error && error.message ? error.message : t("Rendering an AI layer failed. Try Export again.") };
	}
	if (!ok || isCancelled()) return isCancelled() ? { ok: false, cancelled: true } : { ok: false, error: t("Rendering an AI layer failed. Try Export again.") };
	setExportAll(true);
	// A layer missing from the tracks the export draws would leave a silently wrong file: checked, never assumed.
	const drawn = new Set<string>();
	for (const t of playbackTracks(EditorCore.getInstance(), base, snapshot).overlay) for (const e of t.elements as TimelineElement[]) drawn.add(e.id);
	if (groups.some((g) => !drawn.has(`ai-proxy~${g.key}`))) {
		setExportAll(false);
		return { ok: false, error: t("Rendering an AI layer failed. Try Export again.") };
	}
	return { ok: true, rendered: missing, release: () => setExportAll(false) };
}

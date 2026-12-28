import type { MediaAsset } from "@/media/types";
import type { OfflineClip } from "@/relink/offline";
import type { ImageElement, SceneTracks, VideoElement } from "@/timeline";
import { pictureRangeDependencies, type PictureRange } from "./picture-range";

/** Use the same media as the scene builder: export's finished accurate copy, or the authored source/preview. */
export function pickVisualMedia(
	element: VideoElement | ImageElement,
	mediaMap: ReadonlyMap<string, MediaAsset>,
	isPreview?: boolean,
): MediaAsset | undefined {
	const own = mediaMap.get(element.mediaId);
	const twin = !isPreview && own?.neural?.exportId ? mediaMap.get(own.neural.exportId) : undefined;
	return twin?.file && twin.url ? twin : own;
}

/**
 * ProjectManager's earlier offline check only sees media IDs on the authored tracks. At the final render boundary
 * (after composition expansion, selection/range slicing and export originals), a matching ID can still have no URL,
 * no usable file, or a mismatched media kind. Report those before a strict export can silently omit its picture.
 * A visual track's mute flag controls only its sound; it does not make missing pictures acceptable.
 */
export function unavailableVisualMediaForExport({
	tracks,
	mediaAssets,
	duration,
	pictureRange,
}: {
	tracks: SceneTracks;
	mediaAssets: readonly MediaAsset[];
	duration: number;
	/** Original timeline range, when the render graph is intentionally not sliced. */
	pictureRange?: PictureRange;
}): OfflineClip[] {
	const mediaMap = new Map(mediaAssets.map(asset => [asset.id, asset]));
	const missing: OfflineClip[] = [];
	const required = pictureRange ? pictureRangeDependencies(tracks, pictureRange) : tracks;
	for (const track of [required.main, ...required.overlay]) {
		if (track.hidden) continue;
		for (const element of track.elements) {
			if (element.type !== "video" && element.type !== "image") continue;
			if (element.hidden || element.duration <= 0 || (!pictureRange && (element.startTime >= duration || element.startTime + element.duration <= 0))) continue;
			const asset = pickVisualMedia(element, mediaMap);
			if (!asset?.file || !asset.url || asset.type !== element.type) {
				missing.push({ trackId: track.id, elementId: element.id, mediaId: element.mediaId, name: element.name });
			}
		}
	}
	return missing;
}

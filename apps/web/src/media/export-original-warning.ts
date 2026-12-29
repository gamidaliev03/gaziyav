import { collectAudibleCandidates } from "@/media/audio";
import { exportMayRenderOriginal } from "@/media/editing-originals";
import type { MediaAsset } from "@/media/types";
import { damagedOriginalOf } from "@/relink/damaged";
import { pickVisualMedia } from "@/services/renderer/visual-media";
import { isElementMuted } from "@/timeline/audio-state";
import type { SceneTracks } from "@/timeline/types";

/** Snapshot only the originals owned by this active project's source
 * selection. An explicit pointer is authoritative; an absent original row
 * (e.g. a failed camera copy) is never a silent direct-source import. */
export function originalFallbackCandidates(
	assets: readonly MediaAsset[],
	originalOf: (id: string) => MediaAsset | undefined,
	projectId?: string,
): Map<string, string> {
	const candidates = new Map<string, string>();
	for (const asset of assets) {
		const original = originalOf(asset.id);
		if (asset.editingOriginalId) {
			if (!original || original.id !== asset.editingOriginalId || original.editingOriginalOf !== asset.id) {
				candidates.set(asset.id, asset.name);
			} else if (original.file !== asset.file && exportMayRenderOriginal(original)) {
				// It may turn out to be unreadable at actual export time. The
				// render result below, not this candidate list, proves fallback.
				candidates.set(asset.id, original.name);
			}
		} else if (asset.editingOriginalId === undefined && projectId) {
			// Legacy reverse-only projects still deserve their known damage
			// notice; never infer an original for an unknown legacy/direct file.
			const damaged = damagedOriginalOf(asset.id, projectId);
			if (damaged) candidates.set(asset.id, damaged);
		}
	}
	return candidates;
}

/** Which pictures/sounds the final render actually uses from editing
 * copies. The exact picture dependency graph includes transition handles
 * and neural export twins; the already sliced audio graph honors mutes. */
export function usedOriginalFallbackNames({
	candidates, previewFiles, mediaAssets, visualTracks, audioTracks, includeAudio, duration, authoredPicture,
}: {
	candidates: ReadonlyMap<string, string>;
	previewFiles: ReadonlyMap<string, File>;
	mediaAssets: MediaAsset[];
	visualTracks: SceneTracks;
	audioTracks: SceneTracks;
	includeAudio: boolean;
	duration: number;
	authoredPicture: boolean;
}): string[] {
	if (!candidates.size) return [];
	const rendered = new Map(mediaAssets.map(asset => [asset.id, asset]));
	const names = new Set<string>();
	const add = (asset: MediaAsset | undefined | null) => {
		if (!asset || previewFiles.get(asset.id) !== asset.file) return;
		const name = candidates.get(asset.id);
		if (name) names.add(name);
	};
	for (const track of [visualTracks.main, ...visualTracks.overlay]) {
		if (track.hidden) continue;
		for (const element of track.elements) {
			if ((element.type !== "video" && element.type !== "image") || element.hidden || element.duration <= 0 ||
				(!authoredPicture && (element.startTime >= duration || element.startTime + element.duration <= 0))) continue;
			add(pickVisualMedia(element, rendered));
		}
	}
	if (includeAudio) {
		for (const { element, mediaAsset } of collectAudibleCandidates({ tracks: audioTracks, mediaAssets })) {
			if (!isElementMuted({ element }) && element.startTime < duration && element.startTime + element.duration > 0) add(mediaAsset);
		}
	}
	return [...names];
}

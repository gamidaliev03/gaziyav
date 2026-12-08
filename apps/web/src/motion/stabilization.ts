import type { MediaAsset } from "@/media/types";
import type { NeuralAssetInfo } from "@/services/storage/types";
import type { VideoElement } from "@/timeline";

export const STABILIZE_EFFECT = "motion.stabilize";
export const REVERSE_EFFECT = "motion.reverse";
/** Motion renders before this version may have flattened a transparent input. */
export const MOTION_RENDER_VERSION = 2;
export type StabilizeLevel = "recommended" | "mincrop" | "most";

export function isStabilizeLevel(value: unknown): value is StabilizeLevel {
	return value === "recommended" || value === "mincrop" || value === "most";
}

export function stabilizationInfo(asset: MediaAsset, level: StabilizeLevel, a: number, b: number, fps: number): NeuralAssetInfo {
	return {
		effect: STABILIZE_EFFECT,
		key: JSON.stringify([STABILIZE_EFFECT, MOTION_RENDER_VERSION, asset.id, level, a, b, fps]),
		label: "Stabilize",
		scope: "clip",
		params: { level },
		sourceId: asset.id,
		originalId: asset.neural?.originalId ?? asset.id,
		offset: a,
	};
}

/** The saved clip params identify the older proxy on this clip's chain. */
export function withLegacyStabilization(assets: MediaAsset[], clip: VideoElement): MediaAsset[] {
	const level = clip.params["stabilize.level"];
	const sourceId = clip.params["stabilize.of"];
	if (!isStabilizeLevel(level) || typeof sourceId !== "string" || !sourceId) return assets;
	const byId = new Map(assets.map((asset) => [asset.id, asset]));
	const source = byId.get(sourceId);
	if (!source) return assets;
	for (let current = byId.get(clip.aiOff ?? clip.mediaId), hops = 0; current && hops < 32; hops++) {
		const proxy = current.motionProxy;
		if (current.neural?.effect === STABILIZE_EFFECT) break;
		if (!current.neural && proxy?.of === sourceId && proxy.v === 0 && !proxy.reverse && proxy.m === 1) {
			const steady = current;
			const neural = stabilizationInfo(source, level, proxy.a, proxy.b, proxy.fps);
			return assets.map((asset) => asset.id === steady.id ? { ...asset, neural } : asset);
		}
		const parent = current.neural?.sourceId ?? proxy?.of;
		current = parent ? byId.get(parent) : undefined;
	}
	return assets;
}

/** Reverse proxy metadata predates baked-effect entries. Its media-time transform is read from the proxy. */
export function withBakedMotion(assets: MediaAsset[], clip: VideoElement): MediaAsset[] {
	return withLegacyStabilization(assets, clip).map((asset) => {
		const proxy = asset.motionProxy;
		if (asset.neural || !proxy?.reverse) return asset;
		return { ...asset, neural: {
			effect: REVERSE_EFFECT, key: asset.id, label: "Reverse", scope: "clip",
			params: {}, sourceId: proxy.of, originalId: proxy.of, offset: proxy.b,
		} };
	});
}

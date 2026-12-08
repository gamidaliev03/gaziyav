import type { MediaAssetData } from "@/services/storage/types";

type MediaLinks = Pick<MediaAssetData, "neural" | "motionProxy">;

export function mediaDependencies(asset: MediaLinks): string[] {
	return [asset.neural?.sourceId, asset.neural?.originalId, asset.neural?.exportId, asset.motionProxy?.of]
		.filter((id): id is string => Boolean(id));
}

/** Timeline, compound, off-effect and board references carry these persisted keys. */
export function mediaIdsIn(value: unknown): Set<string> {
	const ids = new Set<string>();
	const seen = new Set<object>();
	const walk = (part: unknown) => {
		if (!part || typeof part !== "object" || seen.has(part)) return;
		seen.add(part);
		if (Array.isArray(part)) {
			for (const item of part) walk(item);
			return;
		}
		const item = part as Record<string, unknown>;
		if (item.from === "media" && typeof item.id === "string") ids.add(item.id);
		for (const [key, entry] of Object.entries(item)) {
			if ((key === "mediaId" || key === "aiOff" || key === "stabilize.of") && typeof entry === "string" && entry) ids.add(entry);
			else walk(entry);
		}
	};
	walk(value);
	return ids;
}

export function includeMediaDependencies(ids: Set<string>, assets: readonly (MediaLinks & { id: string })[]): Set<string> {
	const byId = new Map(assets.map((asset) => [asset.id, asset]));
	for (const id of ids) {
		const asset = byId.get(id);
		if (asset) for (const dependency of mediaDependencies(asset)) ids.add(dependency);
	}
	return ids;
}

import { budgetLimit, joinBudget, noteUse, type BudgetMember } from "@/platform/memory-budget";
import {
	VisualNode,
	type ResolvedVisualSourceNodeState,
	type VisualNodeParams,
} from "./visual-node";

export interface ImageNodeParams extends VisualNodeParams {
	url: string;
	maxSourceSize?: number;
}

export interface CachedImageSource {
	source: HTMLImageElement | OffscreenCanvas;
	width: number;
	height: number;
}

const MAX_IMAGE_SOURCE_CACHE = 96;
type Entry = { promise: Promise<CachedImageSource>; bytes: number };
const imageSourceCache = new Map<string, Entry>();
let cachedBytes = 0;

function removeImageSource(key: string): void {
	const entry = imageSourceCache.get(key);
	if (!entry) return;
	cachedBytes -= entry.bytes;
	imageSourceCache.delete(key);
}

// The estimate covers the retained RGBA source, not all browser/GPU allocations.
// Releasing our reference never invalidates a source still being drawn by a frame.
const imageBudget: BudgetMember = {
	name: "images.decoded",
	used: () => cachedBytes,
	shrink(limit) {
		for (const [key, entry] of imageSourceCache) {
			if (limit > 0 && cachedBytes <= limit) break;
			if (limit === 0 || entry.bytes > 0) removeImageSource(key);
		}
	},
};
joinBudget(imageBudget);

/** An object URL used for one exported still does not belong in the shared preview cache. */
export function releaseImageSource(url: string): void {
	for (const key of imageSourceCache.keys()) {
		if (key.startsWith(`${url}::`)) removeImageSource(key);
	}
}

export function loadImageSource({
	url,
	maxSourceSize,
}: {
	url: string;
	maxSourceSize?: number;
}): Promise<CachedImageSource> {
	const cacheKey = `${url}::${maxSourceSize ?? "full"}`;

	const cached = imageSourceCache.get(cacheKey);
	if (cached) {
		imageSourceCache.delete(cacheKey);
		imageSourceCache.set(cacheKey, cached);
		return cached.promise;
	}

	const promise = (async (): Promise<CachedImageSource> => {
		const image = new Image();

		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error("Image load failed"));
			image.src = url;
		});

		const naturalWidth = image.naturalWidth;
		const naturalHeight = image.naturalHeight;
		const exceedsLimit =
			maxSourceSize &&
			(naturalWidth > maxSourceSize || naturalHeight > maxSourceSize);

		if (exceedsLimit) {
			const scale = Math.min(
				maxSourceSize / naturalWidth,
				maxSourceSize / naturalHeight,
			);
			const scaledWidth = Math.round(naturalWidth * scale);
			const scaledHeight = Math.round(naturalHeight * scale);

			const offscreen = new OffscreenCanvas(scaledWidth, scaledHeight);
			const ctx = offscreen.getContext("2d");

			if (ctx) {
				ctx.drawImage(image, 0, 0, scaledWidth, scaledHeight);
				return { source: offscreen, width: scaledWidth, height: scaledHeight };
			}
		}

		return { source: image, width: naturalWidth, height: naturalHeight };
	})();

	const entry: Entry = { promise, bytes: 0 };
	imageSourceCache.set(cacheKey, entry);
	void promise.then((decoded) => {
		if (imageSourceCache.get(cacheKey) !== entry) return;
		const bytes = decoded.width * decoded.height * 4;
		// A single huge image remains available to this draw, but does not evict
		// all smaller cached assets just to be immediately evicted itself.
		if (bytes > budgetLimit(imageBudget.name)) {
			removeImageSource(cacheKey);
			return;
		}
		entry.bytes = bytes;
		cachedBytes += bytes;
		noteUse(imageBudget);
	}, () => {
		if (imageSourceCache.get(cacheKey) === entry) removeImageSource(cacheKey);
	});
	if (imageSourceCache.size > MAX_IMAGE_SOURCE_CACHE) {
		const oldest = imageSourceCache.keys().next().value;
		if (oldest !== undefined) removeImageSource(oldest);
	}
	return promise;
}

export class ImageNode extends VisualNode<
	ImageNodeParams,
	ResolvedVisualSourceNodeState
> {}

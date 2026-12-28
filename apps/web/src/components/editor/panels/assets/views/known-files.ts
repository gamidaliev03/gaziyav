import { isMediaPoolAsset } from "@/media/visibility";
interface AssetFile {
	id: string;
	/** The stored file may be named after the asset id. */
	name: string;
	file: File;
	ephemeral?: boolean;
}

const contentKey = (name: string, size: number) => `${name}\u0000${size}`;
const compareBlockSize = 1024 * 1024;

async function sameContents(left: File, right: File): Promise<boolean> {
	if (left === right) return true;
	if (left.size !== right.size) return false;
	try {
		for (let offset = 0; offset < left.size; offset += compareBlockSize) {
			const [a, b] = await Promise.all([
				left.slice(offset, offset + compareBlockSize).arrayBuffer(),
				right.slice(offset, offset + compareBlockSize).arrayBuffer(),
			]);
			if (a.byteLength !== b.byteLength) return false;
			const words = Math.floor(a.byteLength / Uint32Array.BYTES_PER_ELEMENT);
			const wordsA = new Uint32Array(a, 0, words);
			const wordsB = new Uint32Array(b, 0, words);
			if (wordsA.some((word, index) => word !== wordsB[index])) return false;
			const tailOffset = words * Uint32Array.BYTES_PER_ELEMENT;
			const tailA = new Uint8Array(a, tailOffset);
			const tailB = new Uint8Array(b, tailOffset);
			if (tailA.some((byte, index) => byte !== tailB[index])) return false;
		}
		return true;
	} catch {
		// An offline or modified source does not prove these are the same file.
		return false;
	}
}

/** Index by name and size, then verify the bytes before reusing an existing tile or skipping a duplicate pick. */
export async function splitKnownFiles({
	files,
	assets,
	originalOf,
}: {
	files: readonly File[];
	assets: readonly AssetFile[];
	originalOf?: (assetId: string) => File | undefined;
}): Promise<{ fresh: File[]; known: { file: File; assetId: string }[] }> {
	const candidates = new Map<string, Array<{ file: File; assetId?: string }>>();
	const index = (name: string, file: File, assetId?: string) => {
		const key = contentKey(name, file.size);
		const entries = candidates.get(key) ?? [];
		entries.push({ file, assetId });
		candidates.set(key, entries);
	};
	for (const asset of assets) {
		if (!isMediaPoolAsset(asset)) continue;
		index(asset.name, asset.file, asset.id);
		const original = originalOf?.(asset.id);
		if (original) {
			// A forced import conversion may change the display suffix (take.mkv → take.mp4).
			// Preserve the display-name alias for existing projects as well as the source filename.
			if (original !== asset.file) index(asset.name, original, asset.id);
			if (original.name && original.name !== asset.name) index(original.name, original, asset.id);
		}
	}

	const fresh: File[] = [];
	const known: { file: File; assetId: string }[] = [];
	for (const file of files) {
		let duplicate = false;
		for (const candidate of candidates.get(contentKey(file.name, file.size)) ?? []) {
			if (!(await sameContents(file, candidate.file))) continue;
			if (candidate.assetId) known.push({ file, assetId: candidate.assetId });
			duplicate = true;
			break;
		}
		if (duplicate) continue;
		fresh.push(file);
		index(file.name, file);
	}
	return { fresh, known };
}

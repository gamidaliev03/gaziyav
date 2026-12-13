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
const sampleSize = 1024;
type Samples = WeakMap<File, Promise<Uint8Array | null>>;

// A mismatch rules out a duplicate. Matching samples never prove one.
async function readSample(file: File, signal?: AbortSignal) {
	const last = file.size - sampleSize;
	const starts = [0, Math.floor(last / 2), last];
	const bytes = new Uint8Array(starts.length * sampleSize);
	for (const [index, start] of starts.entries()) {
		signal?.throwIfAborted();
		const part = await file.slice(start, start + sampleSize).arrayBuffer();
		if (part.byteLength !== sampleSize) return null;
		bytes.set(new Uint8Array(part), index * sampleSize);
	}
	return bytes;
}

function sample(file: File, samples: Samples, signal?: AbortSignal) {
	const cached = samples.get(file);
	if (cached) return cached;
	// An unavailable source gets another chance on the next import.
	const result = readSample(file, signal).catch(() => null);
	samples.set(file, result);
	return result;
}

async function sameContents(left: File, right: File, samples: Samples, signal?: AbortSignal): Promise<boolean> {
	if (left === right) return true;
	if (left.size !== right.size) return false;
	try {
		if (left.size > 3 * sampleSize) {
			const [a, b] = await Promise.all([sample(left, samples, signal), sample(right, samples, signal)]);
			if (!a || !b) return false;
			for (let i = 0; i < a.length; i++) {
				if (a[i] !== b[i]) return false;
			}
		}
		for (let offset = 0; offset < left.size; offset += compareBlockSize) {
			if (signal?.aborted) return false;
			const [a, b] = await Promise.all([
				left.slice(offset, offset + compareBlockSize).arrayBuffer(),
				right.slice(offset, offset + compareBlockSize).arrayBuffer(),
			]);
			if (a.byteLength !== Math.min(compareBlockSize, left.size - offset) || a.byteLength !== b.byteLength) return false;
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
	signal,
}: {
	files: readonly File[];
	assets: readonly AssetFile[];
	originalOf?: (assetId: string) => File | undefined;
	signal?: AbortSignal;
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
		// The editing copy can have the same bytes as a different source.
		const original = originalOf?.(asset.id);
		index(asset.name, original ?? asset.file, asset.id);
		if (original && original.name !== asset.name) index(original.name, original, asset.id);
	}

	const samples: Samples = new WeakMap();
	const fresh: File[] = [];
	const known: { file: File; assetId: string }[] = [];
	for (const file of files) {
		signal?.throwIfAborted();
		let duplicate = false;
		for (const candidate of candidates.get(contentKey(file.name, file.size)) ?? []) {
			const same = await sameContents(file, candidate.file, samples, signal);
			signal?.throwIfAborted();
			if (!same) continue;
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

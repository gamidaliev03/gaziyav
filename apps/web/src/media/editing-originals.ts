// An editing copy and the user's own file behind it (CapCut: proxies for the preview, the export from the original).
// The copy is the asset's `file` — everything that shows or edits media uses it; the original is a hidden record
// (`editingOriginalOf`) that only the export reads. Free of the editor: MediaManager and the tests use it.
import { isInterlaced } from "./probe";
import type { MediaAsset } from "./types";

/**
 * An import shown at once from the user's own file whose editing copy is still to be made (engine plan E6):
 * MediaManager makes it behind, one at a time, and swaps it in. A mark on the in-memory asset only, never stored.
 */
export interface CopyBehind {
	copyBehind?: boolean;
}

export function wantsCopyBehind(asset: object): boolean {
	return (asset as CopyBehind).copyBehind === true;
}

/**
 * The asset as it is stored once its editing copy is made: the copy is its file (held in the project, not used where
 * the user's file is: no `source` / `inPlace` of the original), everything else — size, length, rate, probe — still
 * describes the user's file, which the export renders (it is kept beside as the asset's original).
 */
export function withEditingCopy(asset: MediaAsset, copy: File, url: string): MediaAsset {
	const { copyBehind: _mark, source: _source, inPlace: _inPlace, ...rest } = asset as MediaAsset & CopyBehind;
	return { ...rest, file: copy, url };
}

/** Containers whose material is often interlaced (broadcast, camcorders, DVD) or split (MXF OP-Atom). */
const FIELD_CONTAINERS = /\.(mts|m2ts|m2t|ts|vob|mpg|mpeg|dv|mxf|avi)$/i;

/**
 * Whether the page may render this kept original at export instead of its copy. Not when it is interlaced (the page
 * would decode the fields as frames — its copy is deinterlaced) or an OP-Atom MXF; without a probe (a project from
 * before), not from the broadcast containers. Those wait for the export's frame server (engine plan E11).
 */
export function exportMayRenderOriginal(original: Pick<MediaAsset, "name" | "probe">): boolean {
	const probe = original.probe;
	if (probe) return !isInterlaced(probe) && !probe.opAtom;
	return !FIELD_CONTAINERS.test(original.name);
}

/** Loaded media split into what the project shows and the originals behind editing copies (by the copy's id). */
export function splitEditingOriginals(loaded: MediaAsset[]): { assets: MediaAsset[]; originals: Map<string, MediaAsset> } {
	const originals = new Map<string, MediaAsset>();
	const byId = new Map<string, MediaAsset>();
	const assets: MediaAsset[] = [];
	for (const asset of loaded) {
		if (asset.editingOriginalOf) {
			originals.set(asset.editingOriginalOf, asset);
			byId.set(asset.id, asset);
		} else assets.push(asset);
	}
	// A confirmed replacement owns its original explicitly. Older reverse
	// records stay on disk for recovery but cannot select an unrelated export.
	for (const asset of assets) {
		if (asset.editingOriginalId === undefined) continue; // existing projects
		const chosen = asset.editingOriginalId ? byId.get(asset.editingOriginalId) : undefined;
		if (chosen?.editingOriginalOf === asset.id) originals.set(asset.id, chosen);
		else originals.delete(asset.id);
	}
	return { assets, originals };
}

/**
 * The assets as the export renders them: an editing copy gives way to its original when `canDecode` says this machine
 * reads it. No original (a project from before, or none kept), or one this machine can't decode: the copy — no error.
 */
export async function withExportOriginals({
	assets,
	originals,
	canDecode,
}: {
	assets: MediaAsset[];
	originals: ReadonlyMap<string, MediaAsset>;
	canDecode: (file: File) => Promise<boolean>;
}): Promise<MediaAsset[]> {
	return Promise.all(
		assets.map(async (asset) => {
			const original = originals.get(asset.id);
			if (!original || (asset.editingOriginalId !== undefined && asset.editingOriginalId !== original.id) ||
				!exportMayRenderOriginal(original) || !(await canDecode(original.file).catch(() => false))) return asset;
			return { ...asset, file: original.file, url: original.url };
		}),
	);
}

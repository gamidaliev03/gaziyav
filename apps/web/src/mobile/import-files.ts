import { splitKnownFiles } from "@/components/editor/panels/assets/views/known-files";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";

export type ImportProgress = { completed: number; count: number; name: string };

/**
 * Decode one source at a time. Reuse known assets in picker order and commit
 * the cut once, after every file is stored. A changed project or scene may
 * keep the imported sources, but must never inherit a pending timeline edit.
 */
export async function importFiles({
	editor,
	files,
	read,
	place,
	report,
}: {
	editor: EditorCore;
	files: readonly File[];
	read: (file: File) => Promise<(Omit<MediaAsset, "id"> & { editingOriginal?: File }) | undefined>;
	place: (assets: MediaAsset[]) => void;
	report: (progress: ImportProgress) => void;
}): Promise<number | null> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const session = editor.media.getSessionToken();
	if (!projectId || !sceneId) return null;
	const current = () =>
		editor.media.getSessionToken() === session &&
		editor.project.getActiveOrNull()?.metadata.id === projectId &&
		editor.scenes.getActiveSceneOrNull()?.id === sceneId;

	const { fresh, known } = await splitKnownFiles({
		files,
		assets: editor.media.getAssets(),
		originalOf: (id) => editor.media.getEditingOriginal(id)?.file,
	});
	const pending = new Set(fresh);
	const ids = new Map(known.map(({ file, assetId }) => [file, assetId]));
	const chosen: string[] = [];
	for (const [completed, file] of files.entries()) {
		if (!current()) return null;
		report({ completed, count: files.length, name: file.name });
		const match = ids.get(file);
		if (match) {
			chosen.push(match);
		} else if (pending.delete(file)) {
			const asset = await read(file);
			if (!asset) continue;
			if (!current()) {
				for (const url of [asset.url, asset.thumbnailUrl]) {
					if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
				}
				return null;
			}
			const added = await editor.media.addMediaAsset({ projectId, asset: { ...asset, origin: "source" } });
			if (added) chosen.push(added.id);
		}
	}
	if (!current()) return null;
	const pool = new Map(editor.media.getAssets().map((asset) => [asset.id, asset]));
	const assets = chosen.flatMap((id) => pool.get(id) ?? []);
	if (assets.length) place(assets);
	return assets.length;
}

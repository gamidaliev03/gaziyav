import { Command, type CommandResult } from "@/commands/base-command";
import { DeleteElementsCommand } from "@/commands/timeline/element/delete-elements";
import { EditorCore } from "@/core";
import { scopedStorageKey } from "@/demo/flag";
import { t } from "@/i18n";
import { includeMediaDependencies, mediaDependencies, mediaIdsIn } from "@/media/references";
import type { MediaAsset } from "@/media/types";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { storageService } from "@/services/storage/service";
import { videoCache } from "@/services/video-cache/service";
import { waveformCache } from "@/services/waveform-cache/service";
import { hasMediaId } from "@/timeline/element-utils";
import type { SceneTracks } from "@/timeline";
import { toast } from "sonner";

// Keep removed files on disk for undo until exit or the next open after a crash.
// Each project owns its journal. Never rewrite the old shared snapshot from a stale tab.
const LEGACY_KEY = "gaziyav.removedMedia";
const removedKey = (projectId: string) => scopedStorageKey(`${LEGACY_KEY}:${projectId}`);
const unsaved = new Map<string, Set<string>>();

function legacyIds(projectId: string): unknown {
	try {
		const raw = globalThis.localStorage.getItem(LEGACY_KEY);
		return raw ? JSON.parse(raw)?.[projectId] : undefined;
	} catch {
		return undefined;
	}
}

function pendingIds(projectId: string): Set<string> {
	const memory = unsaved.get(projectId);
	if (memory) return new Set(memory);
	try {
		const raw = globalThis.localStorage.getItem(removedKey(projectId));
		const ids: unknown = raw === null ? legacyIds(projectId) : JSON.parse(raw);
		if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === "string" && id));
	} catch {}
	return new Set();
}

function persistRemoved(projectId: string, ids: Set<string>) {
	try {
		const key = removedKey(projectId);
		// An explicit [] supersedes a legacy entry, including after undo.
		if (ids.size || Array.isArray(legacyIds(projectId))) globalThis.localStorage.setItem(key, JSON.stringify([...ids]));
		else globalThis.localStorage.removeItem(key);
		unsaved.delete(projectId);
	} catch {
		// A full or unavailable localStorage must not disable undo in this session.
		unsaved.set(projectId, ids);
	}
}

const cleaning = new Map<string, { ids: Set<string>; done: Promise<void> }>();

/** A removed editing copy and its original must enter or leave the journal together. */
export function holdOutOfUseMedia(projectId: string, assetId: string, held: boolean, originalId?: string): void {
	const ids = pendingIds(projectId);
	for (const id of [assetId, originalId]) {
		if (!id) continue;
		if (held) ids.add(id);
		else {
			ids.delete(id);
			cleaning.get(projectId)?.ids.delete(id);
		}
	}
	persistRemoved(projectId, ids);
}

/** Only the IDs pending at the start may be collected. Undo can still withdraw one during a read. */
function cleanRemoved(projectId: string, collect: (ids: Set<string>) => Promise<void>): Promise<void> {
	const running = cleaning.get(projectId);
	if (running) return running.done;
	const ids = pendingIds(projectId);
	if (!ids.size) return Promise.resolve();
	const done = collect(ids).finally(() => cleaning.delete(projectId));
	cleaning.set(projectId, { ids, done });
	return done;
}

async function deleteRemoved(projectId: string, ids: Set<string>, savedReferences?: Set<string>) {
	if (!ids.size) return;
	const pending = pendingIds(projectId);
	const completed = await Promise.all([...ids].map(async (id) => {
		if (!pending.has(id)) return;
		if (savedReferences?.has(id)) return id;
		try {
			await storageService.deleteMediaAsset({ projectId, id });
			return id;
		} catch (error) {
			console.error("Failed to delete media item:", error);
		}
	}));
	// Leave failures pending and acknowledge only this batch, even after an undo/redo.
	const latest = pendingIds(projectId);
	for (const id of completed) if (id && ids.has(id)) latest.delete(id);
	persistRemoved(projectId, latest);
}

/** Opening a project after a quit or crash: protect every saved reference and its originals. */
export function purgeRemovedMedia(projectId: string): Promise<void> {
	return cleanRemoved(projectId, async (ids) => {
		const result = await storageService.loadProject({ id: projectId }).catch(() => null);
		if (!result) return;
		const used = mediaIdsIn([result.project.scenes, result.project.boards]);
		for (const id of used) {
			const asset = await storageService.loadMediaMetadata({ projectId, id });
			if (asset) for (const dependency of mediaDependencies(asset)) used.add(dependency);
		}
		await Promise.all([...ids].map(async (id) => {
			const originalOf = (await storageService.loadMediaMetadata({ projectId, id }))?.editingOriginalOf;
			if (originalOf && used.has(originalOf)) used.add(id);
		}));
		await deleteRemoved(projectId, ids, used);
	});
}

/** Leaving a project: never base deletion on another project's timeline or media. */
export function flushRemovedMedia(projectId: string): Promise<void> {
	return cleanRemoved(projectId, async (ids) => {
		const editor = EditorCore.getInstance();
		const project = editor.project.getActiveOrNull();
		if (project?.metadata.id !== projectId) return;
		const assets = editor.media.getAssets();
		const kept = mediaIdsIn([editor.scenes.getScenes(), project.boards]);
		for (const asset of assets) kept.add(asset.id);
		includeMediaDependencies(kept, assets);
		for (const id of kept) {
			const original = editor.media.getEditingOriginal(id);
			if (original) kept.add(original.id);
		}
		// A failed purge can leave a file visible. Skip it now without losing
		// the retry. A saved reference or an explicit undo cancels the removal.
		for (const id of kept) ids.delete(id);
		await deleteRemoved(projectId, ids);
	});
}

let visibilityWrites: Promise<unknown> = Promise.resolve();

export class RemoveMediaAssetCommand extends Command {
	private sceneId?: string;
	private savedTracks: SceneTracks | null = null;
	private removedAsset: MediaAsset | null = null;
	private savedIndex = 0;
	private hiddenSource = false;

	constructor({
		projectId,
		assetId,
	}: {
		projectId: string;
		assetId: string;
	}) {
		super();
		this.projectId = projectId;
		this.assetId = assetId;
	}

	private projectId: string;
	private assetId: string;

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const assets = editor.media.getAssets();

		this.savedTracks = null;
		this.removedAsset = null;
		this.hiddenSource = false;
		const asset = assets.find((media) => media.id === this.assetId);
		const scene = editor.scenes.getActiveSceneOrNull();
		if (!asset || !scene || editor.project.getActiveOrNull()?.metadata.id !== this.projectId) return;
		// A library-only removal leaves the open timeline unchanged, so history
		// does not reopen it. Redo must not target clips in a newly opened scene.
		this.sceneId ??= scene.id;
		const tracks = scene.tracks;
		const elementsToRemove: Array<{ trackId: string; elementId: string }> = [];
		const referenced = mediaIdsIn([editor.scenes.getScenes().filter((item) => item.id !== scene.id), editor.project.getActiveOrNull()?.boards]);
		for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
			for (const element of track.elements) {
				if (scene.id === this.sceneId && hasMediaId(element) && element.mediaId === this.assetId) {
					if (track.locked) {
						toast.info(t("The track is locked: unlock it to edit its clips"), { id: "locked-track" });
						return { status: "rejected" };
					}
					elementsToRemove.push({ trackId: track.id, elementId: element.id });
				} else {
					for (const id of mediaIdsIn(element)) referenced.add(id);
				}
			}
		}

		this.removedAsset = asset;
		this.savedIndex = assets.indexOf(asset);
		this.savedTracks = elementsToRemove.length ? tracks : null;
		this.hiddenSource = includeMediaDependencies(referenced, assets).has(this.assetId);
		const result = elementsToRemove.length ? new DeleteElementsCommand({ elements: elementsToRemove }).execute() : undefined;
		if (this.hiddenSource) {
			editor.media.setAssets({ assets: assets.map((item) => item === asset ? { ...item, ephemeral: true } : item) });
			this.saveVisibility(true);
			return result;
		}

		if (this.removedAsset.url) {
			URL.revokeObjectURL(this.removedAsset.url);
		}
		if (this.removedAsset.thumbnailUrl) {
			URL.revokeObjectURL(this.removedAsset.thumbnailUrl);
		}

		videoCache.clearVideo({ mediaId: this.assetId });
		waveformCache.clearSource({
			sourceKey: buildWaveformSourceKey({
				kind: "media",
				id: this.assetId,
			}),
		});

		editor.media.setAssets({
			assets: assets.filter((media) => media.id !== this.assetId),
		});

		holdOutOfUseMedia(this.projectId, this.assetId, true, editor.media.getEditingOriginal(this.assetId)?.id);
		return result;
	}

	undo(): void {
		const editor = EditorCore.getInstance();
		if (editor.project.getActiveOrNull()?.metadata.id !== this.projectId) return;

		if (this.removedAsset) {
			const restoredAsset: MediaAsset = {
				...this.removedAsset,
				...(this.hiddenSource ? {} : { url: URL.createObjectURL(this.removedAsset.file) }),
			};
			const assets = editor.media.getAssets().filter((asset) => asset.id !== this.assetId);
			assets.splice(this.savedIndex, 0, restoredAsset);
			editor.media.setAssets({ assets });

			if (this.hiddenSource) this.saveVisibility(restoredAsset.ephemeral);
			// Its file is still on disk (deleted only when the project is left): nothing to write back.
			holdOutOfUseMedia(this.projectId, this.assetId, false, editor.media.getEditingOriginal(this.assetId)?.id);
		}

		if (this.savedTracks && editor.scenes.getActiveSceneOrNull()?.id === this.sceneId) {
			editor.timeline.updateTracks(this.savedTracks);
		}
	}

	private saveVisibility(ephemeral?: boolean): void {
		visibilityWrites = visibilityWrites
			.then(() => storageService.setMediaEphemeral({ projectId: this.projectId, id: this.assetId, ephemeral }))
			.catch(() => toast.error(t("Couldn't save the project")));
	}
}

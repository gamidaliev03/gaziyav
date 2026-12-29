import { Command, type CommandResult } from "@/commands/base-command";
import { BatchCommand } from "@/commands/batch-command";
import { DeleteElementsCommand } from "@/commands/timeline/element/delete-elements";
import { EditorCore } from "@/core";
import { t } from "@/i18n";
import { includeMediaDependencies, mediaDependencies, mediaIdsIn } from "@/media/references";
import type { MediaAsset } from "@/media/types";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { storageService } from "@/services/storage/service";
import { acquireDiskMediaRetention } from "@/services/storage/disk-copies";
import { getRecoveryJournalState, isOpenableProject, projectBackups, readRecoveryJournalsForMediaRetention } from "@/services/storage/recovery";
import { videoCache } from "@/services/video-cache/service";
import { waveformCache } from "@/services/waveform-cache/service";
import { hasMediaId } from "@/timeline/element-utils";
import type { SceneTracks } from "@/timeline";
import { toast } from "sonner";

/**
 * Files removed from Media stay on disk until the project is left (flushRemovedMedia): ⌘Z restores the asset from that
 * file. Deleting at once left undo with a File whose bytes were gone — the clip came back black and was lost on reload.
 * The list is kept in localStorage too: after a quit or a crash (no undo any more) they are deleted when the project
 * opens again (purgeRemovedMedia), instead of coming back in Media.
 */
const REMOVED_KEY = "gaziyav.removedMedia";
const removedMedia = new Map<string, Set<string>>();
try {
	const saved = JSON.parse(globalThis.localStorage?.getItem(REMOVED_KEY) ?? "{}") as Record<string, string[]>;
	for (const [projectId, ids] of Object.entries(saved)) if (Array.isArray(ids) && ids.length) removedMedia.set(projectId, new Set(ids));
} catch {}

function persistRemoved() {
	try {
		const out: Record<string, string[]> = {};
		for (const [projectId, ids] of removedMedia) if (ids.size) out[projectId] = [...ids];
		globalThis.localStorage?.setItem(REMOVED_KEY, JSON.stringify(out));
	} catch {}
}

async function deleteRemoved(projectId: string, pending: Set<string>, ids: string[]) {
	await Promise.all(ids.map(async (id) => {
		if (removedMedia.get(projectId) !== pending || !pending.has(id)) return;
		try {
			await storageService.deleteMediaAsset({ projectId, id });
			// Keep the removal journal until the disk deletion succeeded. A short storage outage
			// must not bring the removed asset back or forget to retry its deletion next time.
			if (removedMedia.get(projectId) === pending) pending.delete(id);
		} catch (error) {
			console.error("Failed to delete media item:", error);
		}
	}));
	if (removedMedia.get(projectId) === pending && !pending.size) removedMedia.delete(projectId);
	persistRemoved();
}

/** Delete only entries not needed by any retained backup. Restoration uses the
 * same media store as the latest edit; a hidden item is not necessarily disposable. */
async function deleteAfterVersionCheck(projectId: string, pending: Set<string>, ids: string[]): Promise<void> {
	if (!ids.length) return;
	const revision = projectBackups.mediaRetentionRevision(projectId);
	if (revision === null) return; // an in-flight version may still reference these bytes
	let disk: Awaited<ReturnType<typeof acquireDiskMediaRetention>> = null;
	try {
		const recovery = EditorCore.getInstance().project.getRecoveryCandidate();
		if (recovery?.projectId === projectId) return; // unresolved recovery may own older media
		const journalRevision = getRecoveryJournalState(projectId);
		const backups = await projectBackups.list({ projectId, requireComplete: true });
		const journals = await readRecoveryJournalsForMediaRetention(projectId);
		if (!journals) return;
		disk = await acquireDiskMediaRetention(projectId);
		if (!disk) return;
		const snapshots = [...backups.map(backup => backup.project), ...journals.map(journal => journal.project)];
		if (snapshots.some(snapshot => !isOpenableProject(snapshot) || snapshot.metadata.id !== projectId)) return;
		const retained = mediaIdsIn(snapshots.map(snapshot => [snapshot.scenes, snapshot.boards]));
		for (const mediaId of disk.mediaIds) retained.add(mediaId);
		const queue = [...retained];
		for (let start = 0; start < queue.length;) {
			const batch = queue.slice(start, start + 8);
			start += batch.length;
			const entries = await Promise.all(batch.map(id => storageService.loadMediaMetadata({ projectId, id })));
			for (const meta of entries) {
				if (!meta) return; // missing metadata cannot prove the dependency graph is complete
				for (const dependency of [...mediaDependencies(meta), ...(meta.editingOriginalId ? [meta.editingOriginalId] : [])]) {
					if (retained.has(dependency)) continue;
					retained.add(dependency);
					queue.push(dependency);
				}
			}
		}
		const deleting: string[] = [];
		for (const id of ids) {
			if (retained.has(id)) continue;
			const meta = await storageService.loadMediaMetadata({ projectId, id });
			// Preserve reverse-only camera originals too. A failed metadata read
			// is only safe to reclaim if there are no retained media references.
			if (!meta && retained.size > 0) continue;
			if (meta?.editingOriginalOf && retained.has(meta.editingOriginalOf)) continue;
			deleting.push(id);
		}
		const currentJournal = getRecoveryJournalState(projectId);
		if (currentJournal.localSavedAt !== journalRevision.localSavedAt ||
			currentJournal.queuedMirrorAt !== journalRevision.queuedMirrorAt ||
			currentJournal.acknowledgedMirrorAt !== journalRevision.acknowledgedMirrorAt ||
			removedMedia.get(projectId) !== pending || !deleting.length) return;
		const finish = projectBackups.beginMediaReclamation(projectId, revision);
		if (!finish) return;
		try { await deleteRemoved(projectId, pending, deleting); }
		finally { finish(); }
	} catch (error) {
		// Cannot certify retention, so leave the removal journal hidden and retry.
		console.warn("Couldn't verify retained media versions:", error);
	} finally { disk?.release(); }
}

/** Import Undo can hide its new file immediately but must use the same
 * complete history check as any other media removal. Serialize independent
 * import reclamations in one project so an empty-history cleanup does not
 * leave a sibling behind just because it held the project's short lease. */
const importReclaims = new Map<string, Promise<void>>();
export function reclaimUndoneMedia(projectId: string, ids: readonly string[]): Promise<void> {
	const run = async () => {
		const pending = removedMedia.get(projectId);
		if (!pending) return;
		await deleteAfterVersionCheck(projectId, pending, ids.filter(id => pending.has(id)));
	};
	const work = (importReclaims.get(projectId) ?? Promise.resolve()).then(run);
	importReclaims.set(projectId, work);
	const clear = () => { if (importReclaims.get(projectId) === work) importReclaims.delete(projectId); };
	void work.then(clear, clear);
	return work;
}

/** Hidden from Media while its bytes are retained for Undo (or a deferred disk cleanup). */
export function isHeldForRemoval(projectId: string, id: string): boolean {
	return removedMedia.get(projectId)?.has(id) === true;
}

/**
 * Media → Replace file (complete/media-actions.ts): the file taken off the clips stays on disk while ⌘Z can bring it
 * back, and goes with the removed ones when the project is left (`held` false: it is in use again).
 */
export function holdOutOfUseMedia(projectId: string, id: string, held: boolean): void {
	let pending = removedMedia.get(projectId);
	if (held) {
		if (!pending) removedMedia.set(projectId, (pending = new Set()));
		pending.add(id);
	} else pending?.delete(id);
	persistRemoved();
}

/** A restored, currently referenced and actually loaded file becomes live
 * again. Clear only those proven IDs, without running any disk cleanup. */
export function unholdMediaInUse(projectId: string, ids: Iterable<string>): void {
	const pending = removedMedia.get(projectId);
	if (!pending) return;
	let changed = false;
	for (const id of ids) if (pending.delete(id)) changed = true;
	if (!changed) return;
	if (!pending.size) removedMedia.delete(projectId);
	persistRemoved();
}

/** Opening a project (no undo history yet): what was removed from it before a quit or crash goes for good. */
export async function purgeRemovedMedia(projectId: string): Promise<void> {
	const ids = removedMedia.get(projectId);
	if (!ids?.size) return;
	// Never a file a clip still uses: a removal whose clips came back (an undo of something else, a crash half-way)
	// must not leave the timeline pointing at deleted media.
	const result = await storageService.loadProject({ id: projectId }).catch(() => null);
	if (!result || removedMedia.get(projectId) !== ids) return;
	const used = mediaIdsIn([result.project.scenes, result.project.boards]);
	for (const id of used) {
		const asset = await storageService.loadMediaMetadata({ projectId, id });
		if (asset) for (const dependency of mediaDependencies(asset)) used.add(dependency);
	}
	const candidates = await Promise.all([...ids].map(async (id) => ({
		id,
		originalOf: (await storageService.loadMediaMetadata({ projectId, id }))?.editingOriginalOf,
	})));
	if (removedMedia.get(projectId) !== ids) return;
	const deleting: string[] = [];
	for (const { id, originalOf } of candidates) {
		if (!ids.has(id)) continue;
		if (used.has(id) || (originalOf && used.has(originalOf))) ids.delete(id);
		else deleting.push(id);
	}
	persistRemoved();
	await deleteAfterVersionCheck(projectId, ids, deleting);
}

/** Deletes from disk what was removed from the project's Media and not brought back (called when leaving it). */
export async function flushRemovedMedia(projectId: string): Promise<void> {
	const ids = removedMedia.get(projectId);
	if (!ids?.size) return;
	const editor = EditorCore.getInstance();
	const assets = editor.media.getAssets();
	const kept = mediaIdsIn([editor.scenes.getScenes(), editor.project.getActiveOrNull()?.boards]);
	for (const asset of assets) kept.add(asset.id);
	includeMediaDependencies(kept, assets);
	for (const id of kept) {
		const original = editor.media.getEditingOriginal(id);
		if (original) kept.add(original.id);
	}
	for (const id of kept) ids.delete(id);
	persistRemoved();
	await deleteAfterVersionCheck(projectId, ids, [...ids]);
}

let visibilityWrites: Promise<unknown> = Promise.resolve();

/**
 * Media has its own selection, including files whose clips cannot be edited.
 * Validate every requested file before a multi-file Delete makes any edit or writes
 * a removal journal. A stale target is not a successful empty command either.
 */
function checkRemoval(editor: EditorCore, projectId: string, assetIds: readonly string[]): CommandResult | undefined {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || editor.project.getActiveOrNull()?.metadata.id !== projectId) return { status: "rejected" };
	const ids = new Set(assetIds);
	const present = new Set(editor.media.getAssets().map(asset => asset.id));
	if (!ids.size || [...ids].some(id => !present.has(id))) return { status: "unchanged" };
	for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
		if (track.locked && track.elements.some(element => hasMediaId(element) && ids.has(element.mediaId))) {
			toast.info(t("The track is locked: unlock it to edit its clips"), { id: "locked-track" });
			return { status: "rejected" };
		}
	}
	return undefined;
}

/** One multi-file removal is one edit: a locked or stale member cannot remove its neighbours. */
export class RemoveMediaAssetsCommand extends BatchCommand {
	private readonly params: { projectId: string; assetIds: string[] };

	constructor({ projectId, assetIds }: { projectId: string; assetIds: string[] }) {
		const ids = [...new Set(assetIds)];
		super(ids.map(assetId => new RemoveMediaAssetCommand({ projectId, assetId })));
		this.params = { projectId, assetIds: ids };
	}

	execute(): CommandResult | undefined {
		const blocked = checkRemoval(EditorCore.getInstance(), this.params.projectId, this.params.assetIds);
		return blocked ?? super.execute();
	}

	redo(): CommandResult | undefined {
		const blocked = checkRemoval(EditorCore.getInstance(), this.params.projectId, this.params.assetIds);
		return blocked ?? super.redo();
	}
}

export class RemoveMediaAssetCommand extends Command {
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
		const blocked = checkRemoval(editor, this.projectId, [this.assetId]);
		if (blocked) return blocked;
		const asset = assets.find((media) => media.id === this.assetId)!;
		const scene = editor.scenes.getActiveScene();
		const tracks = scene.tracks;
		const elementsToRemove: Array<{ trackId: string; elementId: string }> = [];
		const referenced = mediaIdsIn([editor.scenes.getScenes().filter((item) => item.id !== scene.id), editor.project.getActiveOrNull()?.boards]);
		for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
			for (const element of track.elements) {
				if (hasMediaId(element) && element.mediaId === this.assetId) {
					elementsToRemove.push({ trackId: track.id, elementId: element.id });
				} else {
					for (const id of mediaIdsIn(element)) referenced.add(id);
				}
			}
		}

		this.removedAsset = asset;
		this.savedIndex = assets.indexOf(asset);
		this.savedTracks = tracks;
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

		let pending = removedMedia.get(this.projectId);
		if (!pending) removedMedia.set(this.projectId, (pending = new Set()));
		pending.add(this.assetId);
		// The user's file behind an editing copy goes with it (kept on disk until the project is left, as the copy is).
		const original = editor.media.getEditingOriginal(this.assetId);
		if (original) pending.add(original.id);
		persistRemoved();
		return result;
	}

	undo(): void {
		const editor = EditorCore.getInstance();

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
			removedMedia.get(this.projectId)?.delete(this.assetId);
			const original = editor.media.getEditingOriginal(this.assetId);
			if (original) removedMedia.get(this.projectId)?.delete(original.id);
			persistRemoved();
		}

		if (this.savedTracks) {
			editor.timeline.updateTracks(this.savedTracks);
		}
	}

	private saveVisibility(ephemeral?: boolean): void {
		visibilityWrites = visibilityWrites
			.then(() => storageService.setMediaEphemeral({ projectId: this.projectId, id: this.assetId, ephemeral }))
			.catch(() => toast.error(t("Couldn't save the project")));
	}
}

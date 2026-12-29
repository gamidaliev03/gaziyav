import type { TProject, TProjectMetadata } from "@/project/types";
import { clearRecoveryJournalAsync, isOpenableProject, projectBackups } from "./recovery";
import { copyToDiskSoon, listDiskCopies, readDiskCopy, removeDiskCopy, writeDiskCopyNow } from "./disk-copies";
import { getKnownDeletedProjectIds, loadDeletionTombstones, markTombstoneMirrorRemoved, recordDeletionTombstone } from "./tombstones";
import { isProjectDiskCopy, isProjectSnapshot, projectEditTime, reconcileDiskProject, referencedMedia, type ProjectDiskCopy } from "./project-copy";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import type { MediaAsset } from "@/media/types";
import { includeMediaDependencies } from "@/media/references";
import { IndexedDBAdapter } from "./indexeddb-adapter";
import { OPFSAdapter, UnsafeMediaOverwriteError } from "./opfs-adapter";
import { forgetDamaged, markDamaged, storedFileDamaged } from "@/relink/damaged";
import { attachOriginals, importSourceOf, type Original } from "@/media/originals";
import { fileBeingStored, isStoring, trackStore } from "@/media/store-tracker";
import { cutCopy } from "./cut-copies";
import {
	type StorageCapacityCheckResult,
	StorageQuotaExceededError,
	evaluateStorageCapacity,
	isStorageQuotaExceededError,
	readStorageQuotaStatus,
} from "./quota";
import type {
	ImportSource,
	MediaAssetData,
	StorageConfig,
	SerializedProject,
	SerializedScene,
} from "./types";
import type { SavedSoundsData, SavedSound, SoundEffect } from "@/sounds/types";
import {
	migrations,
	runStorageMigrations,
	upgradeProjectSnapshot,
} from "@/services/storage/migrations";
import type { Bookmark, SceneTracks, TScene } from "@/timeline";
import { GAP_DISCRIMINATOR_VERSION, isValidIntentionalGapClip } from "@/timeline/gaps";
import { roundMediaTime } from "@/wasm";

/** A media file's type by its name's extension ("" when the name doesn't say). */
const MIME_BY_EXT: Record<string, string> = { mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif", heic: "image/heic" };
export const mimeOfName = (name: string): string => MIME_BY_EXT[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "";

/**
 * The stored bytes as the file they were: the app's storage keeps them under the asset's id, with no name and no type,
 * so after a restart every file came back typeless and was taken for something else (K9: MP4 song pieces were sent to an
 * avatar model as MP3). Its name and the type its name says come back; the bytes are not copied.
 */
export function asNamedFile(file: File, name: string): File {
	if (file.type || !name) return file;
	return new File([file], name, { type: mimeOfName(name), lastModified: file.lastModified });
}

function normalizeBookmarks({ raw }: { raw: unknown }): Bookmark[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((item): Bookmark | null => {
			if (typeof item === "number") {
				return { time: roundMediaTime({ time: item }) };
			}
			const obj = item as Record<string, unknown>;
			if (
				typeof obj !== "object" ||
				obj === null ||
				typeof obj.time !== "number"
			) {
				return null;
			}
			return {
				time: roundMediaTime({ time: obj.time }),
				...(typeof obj.note === "string" && { note: obj.note }),
				...(typeof obj.color === "string" && { color: obj.color }),
				...(obj.chapter === true && { chapter: true as const }),
				...(typeof obj.duration === "number" && {
					duration: roundMediaTime({ time: obj.duration }),
				}),
			};
		})
		.filter((b): b is Bookmark => b !== null);
}

class StorageService {
	private projectsAdapter: IndexedDBAdapter<SerializedProject>;
	private savedSoundsAdapter: IndexedDBAdapter<SavedSoundsData>;
	private config: StorageConfig;
	private migrationsPromise: Promise<void> | null = null;
	private mediaWrites = new Map<string, Map<string, Promise<void>>>();
	private mediaClears = new Map<string, Promise<void>>();

	constructor() {
		this.config = {
			projectsDb: "video-editor-projects",
			mediaDb: "video-editor-media",
			savedSoundsDb: "video-editor-saved-sounds",
			version: 1,
		};

		this.projectsAdapter = new IndexedDBAdapter<SerializedProject>({
			dbName: this.config.projectsDb,
			storeName: "projects",
			version: this.config.version,
		});

		this.savedSoundsAdapter = new IndexedDBAdapter<SavedSoundsData>({
			dbName: this.config.savedSoundsDb,
			storeName: "saved-sounds",
			version: this.config.version,
		});
	}

	private async ensureMigrations(): Promise<void> {
		const migration = (this.migrationsPromise ??= runStorageMigrations({ migrations }).then(
			() => undefined,
		));
		try {
			await migration;
		} catch (error) {
			if (this.migrationsPromise === migration) this.migrationsPromise = null;
			throw error;
		}
	}

	/** Serialize a file/metadata operation, in invocation order, for one project/asset. */
	private writeMedia<T>(projectId: string, id: string, write: () => Promise<T>, removing = false): Promise<T> {
		if (this.mediaClears.has(projectId) || (!removing && getKnownDeletedProjectIds().has(projectId))) {
			return Promise.reject(new Error("Cannot write media while its project is being deleted or has been deleted."));
		}
		let writes = this.mediaWrites.get(projectId);
		if (!writes) {
			writes = new Map();
			this.mediaWrites.set(projectId, writes);
		}
		const own = writes;
		const previous = own.get(id);
		const task = previous ? previous.then(write, write) : write();
		const settled = task.then(() => {}, () => {});
		own.set(id, settled);
		void settled.then(() => {
			if (own.get(id) === settled) own.delete(id);
			if (!own.size) this.mediaWrites.delete(projectId);
		});
		return task;
	}

	private getProjectMediaAdapters({ projectId }: { projectId: string }) {
		const mediaMetadataAdapter = new IndexedDBAdapter<MediaAssetData>({
			dbName: `${this.config.mediaDb}-${projectId}`,
			storeName: "media-metadata",
			version: this.config.version,
		});

		const mediaAssetsAdapter = new OPFSAdapter(`media-files-${projectId}`);

		return { mediaMetadataAdapter, mediaAssetsAdapter };
	}

	async canStoreFile({
		size,
	}: {
		size: number;
	}): Promise<StorageCapacityCheckResult> {
		const quotaStatus = await readStorageQuotaStatus();
		return evaluateStorageCapacity({
			requiredBytes: size,
			quotaStatus,
		});
	}

	isQuotaExceededError({ error }: { error: unknown }): boolean {
		return isStorageQuotaExceededError({ error });
	}

	private stripAudioBuffers({ tracks }: { tracks: SceneTracks }): SceneTracks {
		return {
			...tracks,
			main: {
				...tracks.main,
				elements: tracks.main.elements.map((element) =>
					isValidIntentionalGapClip(element, "main")
						? {
								...element,
								params: { ...element.params, gap: true, gapVersion: GAP_DISCRIMINATOR_VERSION },
							}
						: element,
				),
			},
			audio: tracks.audio.map((track) => ({
				...track,
				elements: track.elements.map((element) => {
					const { buffer: _buffer, ...rest } = element;
					return rest;
				}),
			})),
		};
	}

	serializeProject({ project }: { project: TProject }): SerializedProject {
		const duration =
			project.metadata.duration ??
			getProjectDurationFromScenes({ scenes: project.scenes });
		const serializedScenes: SerializedScene[] = project.scenes.map((scene) => ({
			id: scene.id,
			name: scene.name,
			isMain: scene.isMain,
			...(scene.nested && { nested: true }),
			...(scene.inMedia && { inMedia: true }),
			...(scene.formerTimeline && { formerTimeline: scene.formerTimeline }),
			tracks: this.stripAudioBuffers({ tracks: scene.tracks }),
			bookmarks: scene.bookmarks,
			createdAt: scene.createdAt.toISOString(),
			updatedAt: scene.updatedAt.toISOString(),
		}));

		return {
			metadata: {
				id: project.metadata.id,
				name: project.metadata.name,
				thumbnail: project.metadata.thumbnail,
				duration,
				createdAt: project.metadata.createdAt.toISOString(),
				updatedAt: project.metadata.updatedAt.toISOString(),
				...(project.metadata.trashedAt && { trashedAt: project.metadata.trashedAt.toISOString() }),
				...(project.metadata.thumbnailAt && { thumbnailAt: project.metadata.thumbnailAt.toISOString() }),
				...(project.metadata.renamed && { renamed: true }),
			},
			scenes: serializedScenes,
			currentSceneId: project.currentSceneId,
			settings: project.settings,
			version: project.version,
			timelineViewState: project.timelineViewState,
			...(project.timelineModel && { timelineModel: project.timelineModel }),
			...(project.boards && { boards: project.boards }),
		};
	}

	async saveProject({ project }: { project: TProject }): Promise<void> {
		await this.saveSerializedProject({
			serialized: this.serializeProject({ project }),
		});
	}

	private async updateProjectMetadata(
		id: string,
		update: (metadata: SerializedProject["metadata"]) => SerializedProject["metadata"] | null,
	): Promise<SerializedProject | null> {
		await this.ensureMigrations();
		const { value, replaced } = await this.projectsAdapter.replaceIf(id, (current) => {
			if (!isProjectSnapshot(current, id)) return null;
			const metadata = update(current.metadata);
			return metadata ? { ...current, metadata } : null;
		});
		return replaced ? value : null;
	}

	/** Rename a closed project without rewriting artwork from a snapshot read before another save. */
	async renameProject({ id, name }: { id: string; name: string }): Promise<TProject | null> {
		const serialized = await this.updateProjectMetadata(id, (metadata) => {
			const time = new Date(Math.max(Date.now(), Date.parse(metadata.updatedAt) + 1)).toISOString();
			return { ...metadata, name, renamed: true, updatedAt: time };
		});
		if (!serialized) return null;
		this.copyToDisk(id);
		return this.deserializeProject({ serializedProject: serialized });
	}

	/** Update the derived card image only while the saved edit and card it was made for are still current. */
	async repairProjectThumbnail({
		id,
		thumbnail,
		thumbnailAt,
		basedOn,
	}: {
		id: string;
		thumbnail: string;
		thumbnailAt: Date;
		basedOn: Pick<TProjectMetadata, "updatedAt" | "thumbnailAt">;
	}): Promise<boolean> {
		const serialized = await this.updateProjectMetadata(id, (metadata) => {
			const currentCard = metadata.thumbnailAt !== undefined ? Date.parse(metadata.thumbnailAt) : undefined;
			if (Date.parse(metadata.updatedAt) !== basedOn.updatedAt.getTime()
				|| !Object.is(currentCard, basedOn.thumbnailAt?.getTime())) return null;
			return { ...metadata, thumbnail, thumbnailAt: thumbnailAt.toISOString() };
		});
		// This image can be rebuilt at any time. A card repair must not replace a newer copy of the edit on disk.
		return serialized !== null;
	}

	/**
	 * Revision-checked replacement in one strict IndexedDB transaction (DATA-02).
	 * Replaces the stored project only when the current record is valid for `id` and still has
	 * `expectedUpdatedAt` (so a competing edit during checkpointing causes a conflict instead of being overwritten).
	 */
	async replaceProjectIf({
		id,
		expectedUpdatedAt,
		serialized,
	}: {
		id: string;
		expectedUpdatedAt: string;
		serialized: SerializedProject;
	}): Promise<{ replaced: boolean; conflict: boolean; missing: boolean }> {
		await this.ensureMigrations();
		let conflict = false;
		let missing = false;
		const { replaced } = await this.projectsAdapter.replaceIf(id, (current) => {
			if (!current) {
				missing = true;
				return null;
			}
			if (!isProjectSnapshot(current, id) || current.metadata.updatedAt !== expectedUpdatedAt) {
				conflict = true;
				return null;
			}
			return serialized;
		});
		if (replaced) this.copyToDisk(id);
		return { replaced, conflict, missing };
	}

	/** Writes an already serialized project; throws StorageQuotaExceededError when the disk quota is full. */
	async saveSerializedProject({
		serialized,
	}: {
		serialized: SerializedProject;
	}): Promise<void> {
		try {
			await this.projectsAdapter.set({
				key: serialized.metadata.id,
				value: serialized,
			});
		} catch (error) {
			if (this.isQuotaExceededError({ error })) {
				throw new StorageQuotaExceededError({ requiredBytes: 0 });
			}
			throw error;
		}
		this.copyToDisk(serialized.metadata.id);
	}

	/** The project's copy on the Mac's disk follows its save (disk-copies.ts): what is in the browser storage now. */
	private copyToDisk(projectId: string): void {
		copyToDiskSoon(projectId, () => this.diskCopyOf(projectId));
	}

	private async diskCopyOf(projectId: string): Promise<ProjectDiskCopy | null> {
		const project = await this.projectsAdapter.get(projectId);
		if (!project) return null;
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
		const media = await mediaMetadataAdapter.getAll();
		return { v: 1, savedAt: Date.now(), project, media };
	}

	/** Restore missing metadata before publishing a recovered project. An imported, relinked or collected row wins. */
	private async restoreDiskMedia(copy: ProjectDiskCopy, only?: Set<string>): Promise<void> {
		if (!copy.media.length) return;
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId: copy.project.metadata.id });
		const has = new Set(await mediaMetadataAdapter.list());
		const needed = only ? includeMediaDependencies(new Set(only), copy.media) : undefined;
		for (const media of copy.media) {
			if (has.has(media.id)) continue;
			if (needed && !needed.has(media.id) && !needed.has(media.editingOriginalOf ?? "") && !needed.has(media.motionProxy?.of ?? "")) continue;
			await mediaMetadataAdapter.replaceIf(media.id, (current) => current === null ? media : null);
			has.add(media.id);
		}
	}

	/**
	 * Projects the browser storage lost (Chromium throws an IndexedDB it takes for damaged away whole: after a full
	 * disk the next start had none) come back from their copies on disk. Returns their names.
	 */
	async restoreLostProjects(): Promise<string[]> {
		const tombstones = await loadDeletionTombstones();
		// Retry any pending disk mirror removals from prior failed/interrupted permanent deletions (DATA-03).
		for (const tombstone of tombstones.values()) {
			if (!tombstone.mirrorRemoved) {
				void removeDiskCopy(tombstone.id)
					.then((removed) => {
						if (removed) return markTombstoneMirrorRemoved(tombstone.id);
					})
					.catch(() => {});
			}
		}
		const copied = await listDiskCopies();
		if (!copied) return [];
		const have = new Set(await this.projectsAdapter.list());
		const restored: string[] = [];
		const deadline = AbortSignal.timeout(10_000);
		for (const id of copied) {
			if (deadline.aborted) break;
			if (have.has(id) || tombstones.has(id)) continue;
			const copy = await readDiskCopy(id, deadline);
			if (!isProjectDiskCopy(copy, id)) continue;
			try {
				const upgraded = await upgradeProjectSnapshot(copy.project);
				if (!isProjectSnapshot(upgraded, id)) continue;
				this.deserializeProject({ serializedProject: upgraded });
				await this.restoreDiskMedia(copy);
				const { replaced } = await this.projectsAdapter.replaceIf(id, (current) => current === null ? upgraded : null);
				if (replaced) {
					restored.push(upgraded.metadata.name);
					if (upgraded !== copy.project) this.copyToDisk(id);
				}
			} catch (error) {
				console.error("[storage] a project's disk copy couldn't be restored", id, error);
			}
		}
		// projects saved by an older version have no copy yet: one each, in the background, one after another
		const uncopied = [...have].filter((id) => !copied.has(id) && !tombstones.has(id));
		void (async () => {
			for (const id of uncopied) await writeDiskCopyNow(id, () => this.diskCopyOf(id)).catch(() => {});
		})();
		return restored;
	}

	/** Asks Chromium to keep this app's storage under disk pressure (it may evict a site's data when space runs low). */
	async keepStorage(): Promise<void> {
		try {
			if (typeof navigator !== "undefined" && navigator.storage?.persist && !(await navigator.storage.persisted())) {
				await navigator.storage.persist();
			}
		} catch {}
	}

	deserializeProject({
		serializedProject,
	}: {
		serializedProject: SerializedProject;
	}): TProject {
		const scenes =
			serializedProject.scenes?.map((scene) => ({
				id: scene.id,
				name: scene.name,
				isMain: scene.isMain,
				...(scene.nested && { nested: true }),
				...(scene.inMedia && { inMedia: true }),
				...(scene.formerTimeline && { formerTimeline: scene.formerTimeline }),
				tracks: scene.tracks,
				bookmarks: normalizeBookmarks({ raw: scene.bookmarks }),
				createdAt: new Date(scene.createdAt),
				updatedAt: new Date(scene.updatedAt),
			})) ?? [];

		return {
			metadata: {
				id: serializedProject.metadata.id,
				name: serializedProject.metadata.name,
				thumbnail: serializedProject.metadata.thumbnail,
				duration: roundMediaTime({
					time:
						serializedProject.metadata.duration ??
						getProjectDurationFromScenes({ scenes }),
				}),
				createdAt: new Date(serializedProject.metadata.createdAt),
				updatedAt: new Date(serializedProject.metadata.updatedAt),
				...(serializedProject.metadata.trashedAt && { trashedAt: new Date(serializedProject.metadata.trashedAt) }),
				...(serializedProject.metadata.thumbnailAt && { thumbnailAt: new Date(serializedProject.metadata.thumbnailAt) }),
				...(serializedProject.metadata.renamed && { renamed: true }),
			},
			scenes,
			currentSceneId: serializedProject.currentSceneId || "",
			settings: serializedProject.settings,
			version: serializedProject.version,
			timelineViewState: serializedProject.timelineViewState,
			...(serializedProject.timelineModel && { timelineModel: serializedProject.timelineModel }),
			...(serializedProject.boards && { boards: serializedProject.boards }),
		};
	}

	async loadProject({
		id,
	}: {
		id: string;
	}): Promise<{ project: TProject } | null> {
		await this.ensureMigrations();
		const serializedProject = await this.projectsAdapter.get(id);

		if (!serializedProject) return null;

		if (
			typeof serializedProject !== "object" ||
			serializedProject === null ||
			typeof serializedProject.metadata !== "object" ||
			serializedProject.metadata === null
		) {
			console.warn(
				"[storage] Skipping malformed project entry (missing metadata):",
				{ id, entry: serializedProject },
			);
			return null;
		}

		const project = this.deserializeProject({ serializedProject });

		return { project };
	}

	/** The project's stored document exactly as it is (the one-timeline conversion reads it: project/join-on-open.ts). */
	async readStoredProject({ id }: { id: string }): Promise<unknown> {
		return this.projectsAdapter.get(id);
	}

	/** Open the latest saved state. A mirror written later is only newer if its project was actually edited later. */
	async loadProjectOrBackup({ id }: { id: string }): Promise<{ project: TProject; fromBackup?: number } | null> {
		await this.ensureMigrations();
		const initialRaw = await this.projectsAdapter.get(id).catch((error) => {
			console.warn("[storage] the project couldn't be read", { id, error });
			return null;
		});
		const open = (value: unknown): TProject | null => {
			if (!isProjectSnapshot(value, id)) return null;
			try {
				return this.deserializeProject({ serializedProject: value });
			} catch {
				return null;
			}
		};
		const initiallyOpenable = open(initialRaw);
		if (!initiallyOpenable) {
			const tombstones = await loadDeletionTombstones();
			if (tombstones.has(id)) return null;
		}
		// Give a project with an available local copy a short, bounded wait for disk reconciliation.
		const disk = await readDiskCopy(id, AbortSignal.timeout(initiallyOpenable ? 2_500 : 10_000));
		const diskProject = isProjectDiskCopy(disk, id) ? await upgradeProjectSnapshot(disk.project).catch(() => null) : null;
		const copy = isProjectSnapshot(diskProject, id) && disk ? { ...disk, project: diskProject } : null;
		// The mirror GET/upgrade may have waited several seconds. A save or
		// deletion can commit in IndexedDB during that wait. Never open the
		// earlier snapshot (even when the mirror is old or unavailable).
		if ((await loadDeletionTombstones()).has(id)) return null;
		const raw = await this.projectsAdapter.get(id); // strict: unreadable is not the earlier edit
		if (getKnownDeletedProjectIds().has(id) || (initiallyOpenable && raw === null)) return null;
		const local = isProjectSnapshot(raw, id) ? raw : null;
		const localProject = open(local);
		if (local && localProject) {
			try {
				const newer = copy && reconcileDiskProject(local, copy.project);
				if (!newer || !open(newer)) return { project: localProject };
				await this.restoreDiskMedia(copy, referencedMedia(newer));
				// The check and replacement share one transaction. A save that landed during the disk read wins.
				const result = await this.projectsAdapter.replaceIf(id, (current) => {
					const next = !getKnownDeletedProjectIds().has(id) && isProjectSnapshot(current, id) ? reconcileDiskProject(current, copy.project) : null;
					return next && open(next) ? next : null;
				});
				if (!result.value || getKnownDeletedProjectIds().has(id)) return null; // A concurrent deletion must not restore the project.
				const project = open(result.value);
				if (project) {
					if (result.replaced && (result.value !== copy.project || diskProject !== disk?.project)) this.copyToDisk(id);
					return { project, ...(result.replaced && { fromBackup: copy.savedAt }) };
				}
			} catch (error) {
				console.warn("[storage] the newer project copy couldn't be reconciled", { id, error });
				const latest = await this.projectsAdapter.get(id);
				if (latest === null || getKnownDeletedProjectIds().has(id)) return null;
				const project = open(latest);
				if (project) return { project };
			}
		}
		if ((await loadDeletionTombstones()).has(id)) return null;
		const backups = await projectBackups.list({ projectId: id }).catch(() => []);
		const candidates: Array<{ project: SerializedProject; time: number; copy: ProjectDiskCopy | null }> = backups
			.filter((item) => isProjectSnapshot(item.project, id))
			.map((item) => ({ project: item.project, time: item.createdAt, copy: null }));
		if (copy) candidates.push({ project: copy.project, time: copy.savedAt, copy });
		candidates.sort((a, b) => projectEditTime(b.project) - projectEditTime(a.project));
		for (const candidate of candidates) {
			try {
				const upgraded = candidate.copy ? candidate.project : await upgradeProjectSnapshot(candidate.project);
				const restored = open(upgraded);
				if (!restored || !upgraded) continue;
				if ((await loadDeletionTombstones()).has(id)) return null;
				if (candidate.copy) await this.restoreDiskMedia(candidate.copy);
				const result = await this.projectsAdapter.replaceIf(id, (current) =>
					getKnownDeletedProjectIds().has(id) || open(current) ? null : upgraded);
				if (getKnownDeletedProjectIds().has(id)) return null;
				const project = result.replaced ? restored : open(result.value);
				if (!project) continue;
				if (result.replaced && (!candidate.copy || diskProject !== disk?.project)) this.copyToDisk(id);
				return { project, ...(result.replaced && { fromBackup: candidate.time }) };
			} catch {
				// Try the next whole backup.
			}
		}
		return null;
	}

	async loadAllProjects(): Promise<TProject[]> {
		const projectIds = await this.projectsAdapter.list();
		const projects: TProject[] = [];

		for (const id of projectIds) {
			const result = await this.loadProject({ id });
			if (result?.project) {
				projects.push(result.project);
			}
		}

		return projects.sort(
			(a, b) => b.metadata.updatedAt.getTime() - a.metadata.updatedAt.getTime(),
		);
	}

	async loadAllProjectsMetadata(): Promise<TProjectMetadata[]> {
		await this.ensureMigrations();
		const serializedProjects = await this.projectsAdapter.getAll();

		const metadata: TProjectMetadata[] = [];
		for (const serializedProject of serializedProjects) {
			if (
				typeof serializedProject !== "object" ||
				serializedProject === null ||
				typeof serializedProject.metadata !== "object" ||
				serializedProject.metadata === null
			) {
				console.warn(
					"[storage] Skipping malformed project entry (missing metadata):",
					serializedProject,
				);
				continue;
			}

			metadata.push({
				id: serializedProject.metadata.id,
				name: serializedProject.metadata.name,
				thumbnail: serializedProject.metadata.thumbnail,
				duration: roundMediaTime({
					time:
						serializedProject.metadata.duration ??
						getProjectDurationFromScenes({
							scenes: (serializedProject.scenes ?? []) as unknown as TScene[],
						}),
				}),
				createdAt: new Date(serializedProject.metadata.createdAt),
				updatedAt: new Date(serializedProject.metadata.updatedAt),
				...(serializedProject.metadata.trashedAt && { trashedAt: new Date(serializedProject.metadata.trashedAt) }),
				...(serializedProject.metadata.thumbnailAt && { thumbnailAt: new Date(serializedProject.metadata.thumbnailAt) }),
				...(serializedProject.metadata.renamed && { renamed: true }),
			});
		}

		return metadata.sort(
			(a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
		);
	}

	async deleteProject({ id }: { id: string }): Promise<void> {
		await this.deleteProjectWithResult({ id });
	}

	async deleteProjectWithResult({ id }: { id: string }): Promise<{ mirrorRemoved: boolean }> {
		// Record durable deletion intent before destructive cleanup so a failed DELETE, delayed POST,
		// or crash mid-deletion cannot resurrect the project on restart (DATA-03).
		await recordDeletionTombstone({ id, mirrorRemoved: false });
		await this.projectsAdapter.remove(id);
		const [mirrorRemoved] = await Promise.all([
			removeDiskCopy(id),
			clearRecoveryJournalAsync({ projectId: id, through: Number.MAX_SAFE_INTEGER, force: true }).catch(() => false),
			projectBackups.removeAll({ projectId: id }).catch(() => {}),
		]);
		if (mirrorRemoved) {
			await markTombstoneMirrorRemoved(id);
		}
		return { mirrorRemoved };
	}

	/**
	 * Puts a file into the project. The user's own file from an ordinary place on this Mac is used where it is: only its
	 * line in the media list is written (milliseconds — no copy, nothing a crash can cut). One that will go away
	 * (removable media, a temporary folder) is copied, listed BEFORE its copy is written, so a copy cut by a crash is
	 * made again from the original at the next open. A file made by the app is written once, then listed.
	 */
	async saveMediaAsset({
		projectId,
		mediaAsset,
	}: {
		projectId: string;
		mediaAsset: MediaAsset;
	}): Promise<{ inPlace: boolean; source?: ImportSource }> {
		return this.writeMedia(projectId, mediaAsset.id, () => this.saveMediaAssetNow({ projectId, mediaAsset }));
	}

	private async saveMediaAssetNow({
		projectId,
		mediaAsset,
	}: { projectId: string; mediaAsset: MediaAsset }): Promise<{ inPlace: boolean; source?: ImportSource }> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });
		// a file loaded from a project (duplicating it, a version opened as a copy) keeps how it was held there
		const where =
			(await importSourceOf(mediaAsset.file).catch(() => null)) ?? (mediaAsset.source ? { source: mediaAsset.source, inPlace: !!mediaAsset.inPlace } : null);

		const metadata: MediaAssetData = {
			id: mediaAsset.id,
			name: mediaAsset.name,
			type: mediaAsset.type,
			size: mediaAsset.file.size,
			lastModified: mediaAsset.file.lastModified,
			width: mediaAsset.width,
			height: mediaAsset.height,
			duration: mediaAsset.duration,
			fps: mediaAsset.fps,
			hasAudio: mediaAsset.hasAudio,
			thumbnailUrl: mediaAsset.thumbnailUrl,
			ephemeral: mediaAsset.ephemeral,
			origin: mediaAsset.origin,
			attribution: mediaAsset.attribution,
			librarySourceUrl: mediaAsset.librarySourceUrl,
			neural: mediaAsset.neural,
			motionProxy: mediaAsset.motionProxy,
			editingOriginalOf: mediaAsset.editingOriginalOf,
			editingOriginalId: mediaAsset.editingOriginalId,
			// what the file really is (codec, colour, timecode, tracks): without it the project opens without it
			probe: mediaAsset.probe,
			...(where ? { source: where.source } : {}),
			...(where?.inPlace ? { inPlace: true } : {}),
		};

		// Relink and editing-proxy replacement can write an existing media id. Read both
		// records before changing either one; a missing metadata row is not proof
		// that its old file can be discarded.
		const listedBefore = await mediaMetadataAdapter.get(mediaAsset.id);
		const hadFile = !where?.inPlace && Boolean(await mediaAssetsAdapter.get(mediaAsset.id));
		let metadataWritten = false;
		let fileWriteAttempted = false;
		const list = async () => {
			await mediaMetadataAdapter.set({ key: mediaAsset.id, value: metadata });
			metadataWritten = true;
		};
		try {
			if (where?.inPlace) {
				await list();
				// a relink of a lost copy under this id: whatever is left of that copy goes
				await mediaAssetsAdapter.remove(mediaAsset.id).catch(() => {});
			} else {
				// For a replacement, list first so a rejected metadata write cannot
				// overwrite its existing bytes. If the atomic OPFS write is rejected,
				// restore the prior metadata; the prior bytes are still intact.
				const listFirst = Boolean(where || listedBefore || hadFile);
				if (listFirst) await list();
				fileWriteAttempted = true;
				await mediaAssetsAdapter.set({ key: mediaAsset.id, value: mediaAsset.file });
				if (!listFirst) await list();
			}
		} catch (error) {
			// An atomic write's failure can leave the prior file intact. Only clean
			// up the new file from this attempt, never a file that existed beforehand.
			// A legacy-safety rejection can also mean another window created a
			// nonempty file after our first read: do not delete that file either.
			if (fileWriteAttempted && !hadFile && !(error instanceof UnsafeMediaOverwriteError)) {
				await mediaAssetsAdapter.remove(mediaAsset.id).catch(() => {});
			}
			if (metadataWritten) {
				try {
					if (listedBefore) await mediaMetadataAdapter.set({ key: mediaAsset.id, value: listedBefore });
					else await mediaMetadataAdapter.remove(mediaAsset.id);
				} catch {}
			}

			if (this.isQuotaExceededError({ error })) {
				throw new StorageQuotaExceededError({
					requiredBytes: mediaAsset.file.size,
				});
			}

			throw error;
		}
		// the media list in the project's copy on disk follows too
		this.copyToDisk(projectId);
		return { inPlace: !!where?.inPlace, ...(where ? { source: where.source } : {}) };
	}

	/** Whether any file is stored for the project (its media list or its folder), whatever is shown on screen. */
	async hasStoredMedia({ projectId }: { projectId: string }): Promise<boolean> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
		if ((await mediaMetadataAdapter.list()).length > 0) return true;
		return (await mediaAssetsAdapter.list()).length > 0;
	}

	/** The finished copy on disk, even while the MediaManager still exposes the file it wrote from. */
	async loadStoredMediaFile({ projectId, id, name }: { projectId: string; id: string; name: string }): Promise<File | null> {
		const { mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
		const stored = await mediaAssetsAdapter.get(id);
		return stored ? asNamedFile(stored, name) : null;
	}

	/** What the project's media list says of a file (its name and size), also when the file itself is gone (relink). */
	async loadMediaMetadata({ projectId, id }: { projectId: string; id: string }): Promise<MediaAssetData | null> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
		return mediaMetadataAdapter.get(id).catch(() => null);
	}

	/** Media → Rename: the name in the project's media list; the file itself stays as it is. */
	async renameMediaAsset({ projectId, id, name }: { projectId: string; id: string; name: string }): Promise<void> {
		return this.writeMedia(projectId, id, () => this.renameMediaAssetNow({ projectId, id, name }));
	}

	private async renameMediaAssetNow({ projectId, id, name }: { projectId: string; id: string; name: string }): Promise<void> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
		const current = await mediaMetadataAdapter.get(id);
		if (!current || current.name === name) return;
		await mediaMetadataAdapter.set({ key: id, value: { ...current, name } });
		this.copyToDisk(projectId);
	}

	/** Media → Replace file: keep an old source available to rendered effects without showing a second tile. */
	async setMediaEphemeral({ projectId, id, ephemeral }: { projectId: string; id: string; ephemeral?: boolean }): Promise<void> {
		return this.writeMedia(projectId, id, async () => {
			const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
			const current = await mediaMetadataAdapter.get(id);
			if (!current || current.ephemeral === ephemeral) return;
			await mediaMetadataAdapter.set({ key: id, value: { ...current, ephemeral } });
			this.copyToDisk(projectId);
		});
	}

	/** Rewrites the AI-effect info of a stored asset; its file stays as it is. */
	async updateMediaNeuralInfo({
		projectId,
		id,
		neural,
	}: {
		projectId: string;
		id: string;
		neural: MediaAssetData["neural"];
	}): Promise<void> {
		return this.writeMedia(projectId, id, async () => {
			const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
			const current = await mediaMetadataAdapter.get(id);
			if (!current) return;
			await mediaMetadataAdapter.set({ key: id, value: { ...current, neural } });
		});
	}

	/** The media list's entry and the stored copy of one file (the copy null when there is none). */
	private async readMediaEntry({ projectId, id }: { projectId: string; id: string }): Promise<{ metadata: MediaAssetData | null; stored: File | null }> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
		const [stored, metadata] = await Promise.all([mediaAssetsAdapter.get(id), mediaMetadataAdapter.get(id)]);
		return { metadata, stored };
	}

	/** A loaded media file as the editor holds it. */
	private async assetOf(metadata: MediaAssetData, file: File): Promise<MediaAsset> {
		let url: string;
		if (metadata.type === "image" && (!file.type || file.type === "")) {
			try {
				const text = await file.text();
				if (text.trim().startsWith("<svg")) {
					const svgBlob = new Blob([text], { type: "image/svg+xml" });
					url = URL.createObjectURL(svgBlob);
				} else {
					url = URL.createObjectURL(file);
				}
			} catch {
				url = URL.createObjectURL(file);
			}
		} else {
			url = URL.createObjectURL(file);
		}

		return {
			id: metadata.id,
			name: metadata.name,
			type: metadata.type,
			file,
			url,
			width: metadata.width,
			height: metadata.height,
			duration: metadata.duration,
			fps: metadata.fps,
			hasAudio: metadata.hasAudio,
			thumbnailUrl: metadata.thumbnailUrl,
			ephemeral: metadata.ephemeral,
			origin: metadata.origin,
			attribution: metadata.attribution,
			librarySourceUrl: metadata.librarySourceUrl,
			neural: metadata.neural,
			motionProxy: metadata.motionProxy,
			editingOriginalOf: metadata.editingOriginalOf,
			editingOriginalId: metadata.editingOriginalId,
			...(metadata.probe ? { probe: metadata.probe } : {}),
			...(metadata.source ? { source: metadata.source } : {}),
			...(metadata.inPlace ? { inPlace: true } : {}),
		};
	}

	/** A stored copy: the file itself, or null when it is left out (none, or damaged — its clips say so). */
	private async storedAsset(metadata: MediaAssetData, stored: File | null, reportDamage: boolean, projectId: string): Promise<MediaAsset | null> {
		if (!stored) return null;
		const file = asNamedFile(stored, metadata.name);
		// A stored copy that is there but can't be read is left out: its clips say «damaged» by name (relink/damaged.ts).
		// An original behind an editing copy that is damaged is left out too: the export renders from the copy and says so.
		const originalOf = metadata.editingOriginalOf;
		if (await storedFileDamaged({ file, size: metadata.size, type: metadata.type, name: metadata.name })) {
			console.warn("[storage] the stored media file is damaged", { id: metadata.id, name: metadata.name, size: file.size, stored: metadata.size, originalOf });
			if (reportDamage) markDamaged(metadata.id, metadata.name, { originalOf, projectId });
			return null;
		}
		if (reportDamage) forgetDamaged(metadata.id, { originalOf, projectId });
		return this.assetOf(metadata, file);
	}

	async loadMediaAsset({ projectId, id }: { projectId: string; id: string }): Promise<MediaAsset | null> {
		const [asset] = await this.loadMediaAssetsByIds({ projectId, ids: [id] });
		return asset ?? null;
	}

	/** One complete inventory for a portable copy. A failed metadata read
	 * cannot be interpreted as an empty or entirely removed media pool. */
	async listProjectMediaMetadata({ projectId }: { projectId: string }): Promise<MediaAssetData[]> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({ projectId });
		return mediaMetadataAdapter.getAll();
	}

	/** Read only the exact selected inventory; do not attach or inspect
	 * historical-only sources that are intentionally absent from the copy. */
	async loadSelectedMediaAssets({ projectId, ids }: { projectId: string; ids: string[] }): Promise<MediaAsset[]> {
		return this.loadMediaAssetsByIds({ projectId, ids });
	}

	/**
	 * Every media file of a project. `opening`: the project is being opened in the editor — what crashes left behind
	 * goes, and copies a crash cut short are made again (a card's picture or a duplicate only reads the files).
	 */
	async loadAllMediaAssets({
		projectId,
		opening = false,
	}: {
		projectId: string;
		opening?: boolean;
	}): Promise<MediaAsset[]> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
		const ids = await mediaMetadataAdapter.list();
		// what copies cut by a crash left behind (Chromium's half-written «<id>.crswap», never used again) goes —
		// never one being written now
		if (opening) await mediaAssetsAdapter.removeLeftovers((name) => !isStoring(name.replace(/\.crswap$/, ""), projectId)).catch(() => 0);
		return this.loadMediaAssetsByIds({ projectId, ids, redo: opening });
	}

	/**
	 * Loads these media files. A file used where it is comes from its original; a copy cut by a crash (listed, its copy
	 * missing or short) is used from its original at once and copied again behind it; every other one from its copy.
	 * All the originals come in one round trip to the Mac app. Order kept; a file that can't be had is left out (offline).
	 */
	private async loadMediaAssetsByIds({ projectId, ids, redo = false, retryStale = true }: { projectId: string; ids: string[]; redo?: boolean; retryStale?: boolean }): Promise<MediaAsset[]> {
		// Parallel (bounded) reading: a project with 100+ files used to open one by one.
		// A single broken file no longer prevents the rest of the project from loading.
		const entries: Array<{ metadata: MediaAssetData | null; stored: File | null }> = new Array(ids.length).fill({ metadata: null, stored: null });
		let next = 0;
		const worker = async () => {
			while (next < ids.length) {
				const index = next++;
				try {
					entries[index] = await this.readMediaEntry({ projectId, id: ids[index] });
				} catch (error) {
					console.error("[storage] Failed to load media asset", ids[index], error);
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));

		// Damage notices should describe the original this edit would actually
		// export. Old reverse records remain recoverable but must neither set
		// nor clear the chosen source's warning during parallel reads.
		const originalOwners = new Map<string, string | null>();
		for (const { metadata } of entries) {
			if (!metadata || metadata.editingOriginalOf || metadata.editingOriginalId === undefined) continue;
			originalOwners.set(metadata.id, metadata.editingOriginalId);
			forgetDamaged(metadata.id, { originalOf: metadata.id, projectId });
		}

		const wanted = entries
			.map((entry, index) => ({ ...entry, index }))
			.filter(
				(e): e is { metadata: MediaAssetData; stored: File | null; index: number } =>
					!!e.metadata?.source && !fileBeingStored(e.metadata.id, projectId) && (!!e.metadata.inPlace || cutCopy(e.metadata, e.stored)),
			);
		const originals = wanted.length ? await attachOriginals(wanted.map((e) => e.metadata.source as ImportSource)) : [];
		const fromOriginal = new Map(wanted.map((e, k) => [e.index, originals[k]]));

		const results: Array<MediaAsset | null> = new Array(ids.length).fill(null);
		let redone = 0;
		const build = async (index: number) => {
			const { metadata, stored } = entries[index];
			if (!metadata) return;
			const reportDamage = !metadata.editingOriginalOf || !originalOwners.has(metadata.editingOriginalOf) ||
				originalOwners.get(metadata.editingOriginalOf) === metadata.id;
			try {
				// its copy is being written in this window right now: the clip plays the file it is written from
				const writing = fileBeingStored(metadata.id, projectId);
				if (writing) {
					results[index] = await this.assetOf(metadata, asNamedFile(writing, metadata.name));
					return;
				}
				const original = fromOriginal.get(index);
				if (!original) {
					results[index] = await this.storedAsset(metadata, stored, reportDamage, projectId);
					return;
				}
				const attached = await this.acceptAttachedOriginal(projectId, metadata, original, redo);
				if (attached.kind === "stale") {
					// A native file attachment can return after Relink, Delete,
					// Collect or a second open. Read the new owner once, never
					// return the old source as the newly selected asset.
					if (retryStale) {
						const [latest] = await this.loadMediaAssetsByIds({ projectId, ids: [metadata.id], retryStale: false });
						results[index] = latest ?? null;
					}
					return;
				}
				if (attached.kind === "stored") {
					if (!original.file && attached.metadata.inPlace) {
						console.warn("[storage] the original is not where it was", { id: metadata.id, name: metadata.name, status: original.status });
					}
					results[index] = attached.metadata.inPlace ? null : await this.storedAsset(attached.metadata, attached.file, reportDamage, projectId);
					return;
				}
				if (reportDamage) forgetDamaged(metadata.id, { originalOf: metadata.editingOriginalOf, projectId });
				results[index] = await this.assetOf(attached.metadata, asNamedFile(attached.file, attached.metadata.name));
				if (attached.repairing) redone++;
			} catch (error) {
				console.error("[storage] Failed to load media asset", metadata.id, error);
			}
		};
		// (bounded again: the check of each stored copy reads its header)
		let at = 0;
		await Promise.all(
			Array.from({ length: Math.min(8, ids.length) }, async () => {
				while (at < ids.length) await build(at++);
			}),
		);
		if (redone) console.info(`[storage] ${redone} copy(ies) cut short by a crash are made again from the originals`);
		return results.filter((item): item is MediaAsset => item !== null);
	}

	/**
	 * Native attach is asynchronous and happens outside the write queue. Its
	 * result does not own a storage row until the current source is checked
	 * inside that queue. A crash-copy repair remains a background task, but
	 * holds the same per-id queue until its bytes finish, so a later Relink
	 * cannot be overwritten by the repair.
	 */
	private async acceptAttachedOriginal(projectId: string, snapshot: MediaAssetData, original: Original, redo: boolean): Promise<
		| { kind: "stale" }
		| { kind: "stored"; metadata: MediaAssetData; file: File | null }
		| { kind: "attached"; metadata: MediaAssetData; file: File; repairing: boolean }
	> {
		type Result = Awaited<ReturnType<StorageService["acceptAttachedOriginal"]>>;
		// Keep this storage path usable by older WebKit as well.
		let resolveReady!: (result: Result) => void, rejectReady!: (reason: unknown) => void;
		const ready = new Promise<Result>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
		const write = this.writeMedia(projectId, snapshot.id, async () => {
			const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
			const current = await mediaMetadataAdapter.get(snapshot.id);
			const before = snapshot.source, now = current?.source;
			if (!current || !before || !now ||
				before.path !== now.path || before.size !== now.size || before.lastModified !== now.lastModified ||
				before.dev !== now.dev || before.ino !== now.ino ||
				!!snapshot.inPlace !== !!current.inPlace || snapshot.type !== current.type ||
				snapshot.editingOriginalId !== current.editingOriginalId || snapshot.editingOriginalOf !== current.editingOriginalOf) {
				resolveReady({ kind: "stale" });
				return;
			}
			const stored = await mediaAssetsAdapter.get(snapshot.id);
			// A separate copy with the same metadata might already have finished
			// since the read. Keep it rather than rebuilding it from old bytes.
			if ((!current.inPlace && !cutCopy(current, stored)) || !original.file) {
				resolveReady({ kind: "stored", metadata: current, file: stored });
				return;
			}
			if (redo && current.inPlace && stored && !isStoring(current.id, projectId)) {
				await mediaAssetsAdapter.remove(current.id).catch(() => {});
			}
			// Merge the newly resolved source into the latest row. Rename,
			// visibility and effect metadata edits during attach must survive.
			const metadata: MediaAssetData = original.source ? { ...current, source: original.source,
				size: original.source.size, lastModified: original.source.lastModified } : current;
			if (original.source) await mediaMetadataAdapter.set({ key: current.id, value: metadata }).catch(() => {});
			const repairing = !current.inPlace && redo;
			resolveReady({ kind: "attached", metadata, file: original.file, repairing });
			if (repairing) {
				// Show the native original now; ordinary writes still serialize
				// behind this recovery, and do not inherit the old attachment.
				const copy = mediaAssetsAdapter.set({ key: current.id, value: original.file }).then(() => this.copyToDisk(projectId));
				trackStore(current.id, copy, original.file, projectId);
				await copy.catch(error => console.warn("[storage] could not copy the original again", current.name, error));
			}
		});
		void write.catch(rejectReady);
		return ready;
	}

	/**
	 * «Collect files into the project»: a file used where it is gets a copy in the project, then its line says so. Cut
	 * by a crash, the line still says «where it is» (the original is used) and the half copy is cleared at the next open.
	 */
	async collectMediaAsset(args: { projectId: string; asset: MediaAsset }): Promise<boolean> {
		return (await this.collectMediaAssetWithFile(args)) !== null;
	}

	/** The exact independent File receipt, read while the accepted collection
	 * still owns its storage key. The live editor must not keep the external
	 * disk-backed File after telling the user that collection is complete. */
	async collectMediaAssetWithFile({ projectId, asset }: { projectId: string; asset: MediaAsset }): Promise<File | null> {
		return this.writeMedia(projectId, asset.id, async () => {
			const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId });
			const listed = await mediaMetadataAdapter.get(asset.id);
			if (!listed?.inPlace) return null;
			// Collect snapshots the whole list before copying, sometimes minutes
			// before this item. Never put an earlier source under a later relink.
			const before = asset.source, now = listed.source;
			if (before?.path !== now?.path || before?.size !== now?.size ||
				before?.lastModified !== now?.lastModified || before?.dev !== now?.dev || before?.ino !== now?.ino) {
				throw new Error("The source changed before collection. Collect its current file instead.");
			}
			await mediaAssetsAdapter.set({ key: asset.id, value: asset.file });
			const durable = await mediaAssetsAdapter.get(asset.id);
			if (!durable || durable.size !== asset.file.size) throw new Error("The collected media copy is incomplete");
			const { inPlace: _inPlace, ...copied } = listed;
			await mediaMetadataAdapter.set({ key: asset.id, value: { ...copied, size: asset.file.size, lastModified: asset.file.lastModified } });
			this.copyToDisk(projectId);
			return asNamedFile(durable, asset.name);
		});
	}

	async deleteMediaAsset({
		projectId,
		id,
	}: {
		projectId: string;
		id: string;
	}): Promise<void> {
		// A full clear already removes this asset; joining its barrier avoids a
		// second cleanup racing OPFS directory iteration or recreating rows.
		const clearing = this.mediaClears.get(projectId);
		if (clearing) return clearing;
		return this.writeMedia(projectId, id, () => this.deleteMediaAssetNow({ projectId, id }), true);
	}

	private async deleteMediaAssetNow({ projectId, id }: { projectId: string; id: string }): Promise<void> {
		const { mediaMetadataAdapter, mediaAssetsAdapter } =
			this.getProjectMediaAdapters({ projectId });

		await Promise.all([
			mediaAssetsAdapter.remove(id),
			mediaMetadataAdapter.remove(id),
		]);
	}

	async deleteProjectMedia({
		projectId,
	}: {
		projectId: string;
	}): Promise<void> {
		const existing = this.mediaClears.get(projectId);
		if (existing) return existing;
		// Claim the barrier before yielding. Already accepted writes settle
		// first; imports arriving during this clear fail rather than recreate files.
		const clearing = Promise.resolve().then(async () => {
			await Promise.all(this.mediaWrites.get(projectId)?.values() ?? []);
			const { mediaMetadataAdapter, mediaAssetsAdapter } =
				this.getProjectMediaAdapters({ projectId });
			// Wait for both clears even on failure before allowing a retry.
			const results = await Promise.allSettled([
				mediaMetadataAdapter.clear(),
				mediaAssetsAdapter.clear(),
			]);
			const failure = results.find(result => result.status === "rejected");
			if (failure?.status === "rejected") throw failure.reason;
		});
		this.mediaClears.set(projectId, clearing);
		try {
			await clearing;
		} finally {
			if (this.mediaClears.get(projectId) === clearing) this.mediaClears.delete(projectId);
		}
	}

	async clearAllData(): Promise<void> {
		await this.projectsAdapter.clear();
		// project-specific media and timelines cleaned up when projects are deleted
	}

	async getStorageInfo(): Promise<{
		projects: number;
		isOPFSSupported: boolean;
		isIndexedDBSupported: boolean;
	}> {
		const projectIds = await this.projectsAdapter.list();

		return {
			projects: projectIds.length,
			isOPFSSupported: this.isOPFSSupported(),
			isIndexedDBSupported: this.isIndexedDBSupported(),
		};
	}

	async getProjectStorageInfo({ projectId }: { projectId: string }): Promise<{
		mediaItems: number;
	}> {
		const { mediaMetadataAdapter } = this.getProjectMediaAdapters({
			projectId,
		});

		const mediaIds = await mediaMetadataAdapter.list();

		return {
			mediaItems: mediaIds.length,
		};
	}

	async loadSavedSounds(): Promise<SavedSoundsData> {
		try {
			const savedSoundsData = await this.savedSoundsAdapter.get("user-sounds");
			return (
				savedSoundsData || {
					sounds: [],
					lastModified: new Date().toISOString(),
				}
			);
		} catch (error) {
			console.error("Failed to load saved sounds:", error);
			return { sounds: [], lastModified: new Date().toISOString() };
		}
	}

	async saveSoundEffect({
		soundEffect,
	}: {
		soundEffect: SoundEffect;
	}): Promise<void> {
		try {
			const currentData = await this.loadSavedSounds();

			if (currentData.sounds.some((sound) => sound.id === soundEffect.id)) {
				return; // Already saved
			}

			const savedSound: SavedSound = {
				id: soundEffect.id,
				name: soundEffect.name,
				username: soundEffect.username,
				previewUrl: soundEffect.previewUrl,
				downloadUrl: soundEffect.downloadUrl,
				duration: soundEffect.duration,
				tags: soundEffect.tags,
				license: soundEffect.license,
				savedAt: new Date().toISOString(),
			};

			const updatedData: SavedSoundsData = {
				sounds: [...currentData.sounds, savedSound],
				lastModified: new Date().toISOString(),
			};

			await this.savedSoundsAdapter.set({
				key: "user-sounds",
				value: updatedData,
			});
		} catch (error) {
			console.error("Failed to save sound effect:", error);
			throw error;
		}
	}

	async removeSavedSound({ soundId }: { soundId: number }): Promise<void> {
		try {
			const currentData = await this.loadSavedSounds();

			const updatedData: SavedSoundsData = {
				sounds: currentData.sounds.filter((sound) => sound.id !== soundId),
				lastModified: new Date().toISOString(),
			};

			await this.savedSoundsAdapter.set({
				key: "user-sounds",
				value: updatedData,
			});
		} catch (error) {
			console.error("Failed to remove saved sound:", error);
			throw error;
		}
	}

	async isSoundSaved({ soundId }: { soundId: number }): Promise<boolean> {
		try {
			const currentData = await this.loadSavedSounds();
			return currentData.sounds.some((sound) => sound.id === soundId);
		} catch (error) {
			console.error("Failed to check if sound is saved:", error);
			return false;
		}
	}

	async clearSavedSounds(): Promise<void> {
		try {
			await this.savedSoundsAdapter.remove("user-sounds");
		} catch (error) {
			console.error("Failed to clear saved sounds:", error);
			throw error;
		}
	}

	isOPFSSupported(): boolean {
		return OPFSAdapter.isSupported();
	}

	isIndexedDBSupported(): boolean {
		return "indexedDB" in window;
	}

	isFullySupported(): boolean {
		return this.isIndexedDBSupported() && this.isOPFSSupported();
	}
}

export const storageService = new StorageService();
export { StorageService };

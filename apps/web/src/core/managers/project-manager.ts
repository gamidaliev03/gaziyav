import { isMediaPoolAsset } from "@/media/visibility";
import type { EditorCore } from "@/core";
import type {
	TProject,
	TProjectMetadata,
	TProjectSortKey,
	TProjectSortOption,
	TProjectSettings,
	TTimelineViewState,
} from "@/project/types";
import type { ExportOptions, ExportResult, ExportState } from "@/export";
import { planSliceTracksToRange } from "@/in-out/slice";
import { storageService } from "@/services/storage/service";
import { flushPendingDiskCopy } from "@/services/storage/disk-copies";
import { isProjectSnapshot } from "@/services/storage/project-copy";
import { useNodesStore } from "@/nodes/store";
import { boardsForProjectCopy, immediateOutput, validateBoards } from "@/nodes/model";
import { toast } from "sonner";
import { t } from "@/i18n";
import { generateUUID } from "@/utils/id";
import { isHeldForRemoval, purgeRemovedMedia, unholdMediaInUse } from "@/commands/media/remove-media-asset";
import { flushPendingMediaWrites } from "@/commands/media/add-media-asset";
import { UpdateProjectSettingsCommand } from "@/commands/project";
import { DEFAULT_BACKGROUND_COLOR } from "@/background/color";
import { DEFAULT_CANVAS_SIZE } from "@/canvas/sizes";
import { DEFAULT_FPS } from "@/fps/defaults";
import { appPrefs } from "@/settings/app-prefs";
import { buildDefaultScene, getProjectDurationFromScenes } from "@/timeline/scenes";
import { cardIsOld, firstClipPicture } from "@/project/card-picture";
import { buildScene } from "@/services/renderer/scene-builder";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { VideoCache } from "@/services/video-cache/service";
import { releaseUnpinnedCustomLuts } from "@/effects/luts/looks";
import {
	CURRENT_PROJECT_VERSION,
	migrations,
	runStorageMigrations,
	type MigrationProgress,
	upgradeProjectSnapshot,
} from "@/services/storage/migrations";
import { loadFonts } from "@/fonts/google-fonts";
import { DEFAULTS } from "@/timeline/defaults";
import { getElementFontFamilies } from "@/timeline/element-utils";
import { isGapClip } from "@/timeline/gaps";
import { getRaisedProjectFpsForImportedMedia } from "@/fps/utils";
import type { MediaAsset } from "@/media/types";
import { includeMediaDependencies, mediaDependencies, mediaIdsIn } from "@/media/references";
import type { SerializedProject } from "@/services/storage/types";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline/types";
import {
	BACKUP_INTERVAL_MS,
	MediaReclamationBusyError,
	clearRecoveryJournal,
	projectBackups,
	isOpenableProject,
	type ProjectBackup,
	readRecoveryJournalAnywhere,
	recoverySnapshotTime,
	writeRecoveryJournal,
	writeRecoveryJournalWithReceipt,
	type RecoveryJournalEntry,
} from "@/services/storage/recovery";
import { isStorageQuotaExceededError, readStorageQuotaStatus } from "@/services/storage/quota";
import { uiLocale } from "@/i18n/locale";

const SAVE_ERROR_TOAST_ID = "project-save-error";

export interface ProjectRecoveryCandidate {
	projectId: string;
	savedAt: number;
	reason: RecoveryJournalEntry["reason"];
}

export interface MigrationState {
	isMigrating: boolean;
	fromVersion: number | null;
	toVersion: number | null;
	projectName: string | null;
}

interface RestoreOwnershipSnapshot {
	projectId: string;
	wasActive: boolean;
	loadRevision: number;
	sessionRevision: number;
	activeStateRevision: number;
	projectActivityRevision: number;
	activeName: string | null;
	commandRevision: number;
	commandDepth: number;
	boardsRef: TProject["boards"];
	updatedAtMs: number | null;
	contentSignature: string | null;
	recoveryEntry: RecoveryJournalEntry | null;
}

export class ProjectManager {
	private active: TProject | null = null;
	private savedProjects: TProjectMetadata[] = [];
	private isLoading = true;
	private isInitialized = false;
	private projectListFailed = false;
	private invalidProjectIds = new Set<string>();
	private storageMigrationPromise: Promise<void> | null = null;
	private projectLoads = Promise.resolve();
	private loadRevision = 0;
	/** A close may reclaim removed media only after its saved session and
	 * command history have actually ended. Same-project reopen waits for it. */
	private preparedExit: { projectId: string; session: number; edit: number; command: number } | null = null;
	private closedMediaCleanups = new Map<string, Promise<void>>();
	/** Monotonic editor session counter bumped on create, open, close, and switching projects (DATA-REVIEW-03/04). */
	private sessionRevision = 0;
	/** Monotonic active-project mutation counter bumped whenever active state or session changes. */
	private activeStateRevision = 0;
	/** Per-project activity counter tracking open/close/switch/state mutations for any project id. */
	private projectActivityRevisions = new Map<string, number>();
	/**
	 * Per-project monotonic `updatedAt` floor (ms) advanced on accepted save/restore/compensation commits so a
	 * compensating rollback or follow-up edit never emits a timestamp older than a superseded revision
	 * that may have reached the monotonic disk mirror (B01-R5 / DATA-REVIEW-03-R2).
	 */
	private minNextUpdatedAtByProject = new Map<string, number>();
	private blankDraftId: string | null = null;
	private listeners = new Set<() => void>();
	private migrationState: MigrationState = {
		isMigrating: false,
		fromVersion: null,
		toVersion: null,
		projectName: null,
	};
	private exportState: ExportState = {
		isExporting: false,
		progress: 0,
		result: null,
	};
	private exportCancelRequested = false;
	private recoveryEntry: RecoveryJournalEntry | null = null;
	private lastBackupAt = 0;
	private saveFailing = false;
	private latestSaveFailureProjectId: string | null = null;
	private latestSaveFailureRevision = 0;

	constructor(private editor: EditorCore) {}

	/** Current editor session revision (changes on project create, open, switch, or close). */
	getSessionRevision(): number {
		return this.sessionRevision;
	}

	private bumpProjectActivity(projectId: string | null | undefined): void {
		if (!projectId) return;
		this.projectActivityRevisions.set(
			projectId,
			(this.projectActivityRevisions.get(projectId) ?? 0) + 1,
		);
	}

	private noteMonotonicUpdatedAt(projectId: string | null | undefined, timeMs: number): void {
		if (!projectId || !Number.isFinite(timeMs) || timeMs <= 0) return;
		const previous = this.minNextUpdatedAtByProject.get(projectId) ?? 0;
		if (timeMs > previous) {
			this.minNextUpdatedAtByProject.set(projectId, timeMs);
		}
	}

	private nextMonotonicUpdatedAtMs(projectId: string, ...candidateFloors: Array<number | null | undefined>): number {
		let maxFloor = this.minNextUpdatedAtByProject.get(projectId) ?? 0;
		for (const candidate of candidateFloors) {
			if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > maxFloor) {
				maxFloor = candidate;
			}
		}
		return Math.max(Date.now(), maxFloor > 0 ? maxFloor + 1 : 0);
	}

	private captureRestoreOwnership({
		projectId,
		recoveryEntry = null,
		liveSnapshot,
	}: {
		projectId: string;
		recoveryEntry?: RecoveryJournalEntry | null;
		liveSnapshot?: { project: TProject; signature: string } | null;
	}): RestoreOwnershipSnapshot {
		const active = this.active;
		const wasActive = active?.metadata.id === projectId;
		return {
			projectId,
			wasActive,
			loadRevision: this.loadRevision,
			sessionRevision: this.sessionRevision,
			activeStateRevision: this.activeStateRevision,
			projectActivityRevision: this.projectActivityRevisions.get(projectId) ?? 0,
			activeName: wasActive ? active.metadata.name : null,
			commandRevision: wasActive ? this.editor.command.getRevision() : 0,
			commandDepth: wasActive ? this.editor.command.depth() : 0,
			boardsRef: wasActive ? active.boards : undefined,
			updatedAtMs: wasActive ? active.metadata.updatedAt.getTime() : null,
			contentSignature: wasActive
				? (liveSnapshot?.signature ?? this.signatureOf(this.scenesForSave(), active.settings))
				: null,
			recoveryEntry,
		};
	}

	private hasRestoreOwnershipDiverged(
		ownership: RestoreOwnershipSnapshot,
		signal?: AbortSignal,
	): boolean {
		if (signal?.aborted) return true;
		if (!ownership.wasActive) {
			if (this.active?.metadata.id === ownership.projectId) return true;
			if (
				(this.projectActivityRevisions.get(ownership.projectId) ?? 0) !==
				ownership.projectActivityRevision
			) {
				return true;
			}
			return false;
		}
		const active = this.active;
		if (!active || active.metadata.id !== ownership.projectId) return true;
		if (this.loadRevision !== ownership.loadRevision) return true;
		if (this.sessionRevision !== ownership.sessionRevision) return true;
		if (this.activeStateRevision !== ownership.activeStateRevision) return true;
		if (
			(this.projectActivityRevisions.get(ownership.projectId) ?? 0) !==
			ownership.projectActivityRevision
		) {
			return true;
		}
		if (active.metadata.name !== ownership.activeName) return true;
		if (ownership.recoveryEntry !== null && this.recoveryEntry !== ownership.recoveryEntry) {
			return true;
		}
		if (this.editor.command.getRevision() !== ownership.commandRevision) return true;
		if (this.editor.command.depth() !== ownership.commandDepth) return true;
		if (active.boards !== ownership.boardsRef) return true;
		if (
			ownership.updatedAtMs !== null &&
			active.metadata.updatedAt.getTime() !== ownership.updatedAtMs
		) {
			return true;
		}
		if (ownership.contentSignature !== null) {
			const currentSignature = this.signatureOf(this.scenesForSave(), active.settings);
			if (currentSignature !== ownership.contentSignature) return true;
		}
		return false;
	}

	private async revertStorageIfUnchanged({
		id,
		committedUpdatedAt,
		previousStored,
	}: {
		id: string;
		committedUpdatedAt: string;
		previousStored: SerializedProject | null;
	}): Promise<boolean> {
		if (!previousStored) return false;
		try {
			const committedMs = Date.parse(committedUpdatedAt);
			const previousMs = Date.parse(previousStored.metadata.updatedAt);
			// B01-R5 / DATA-REVIEW-03-R2: Compensation is a new authoritative revision that must
			// strictly supersede `committedUpdatedAt` so the monotonic disk mirror and
			// `loadProjectOrBackup` accept it and never resurrect the cancelled restore snapshot.
			// Content, creation metadata, project ID, and media links remain intact.
			const compensatedMs = this.nextMonotonicUpdatedAtMs(id, committedMs, previousMs);
			const compensated: SerializedProject = {
				...previousStored,
				metadata: {
					...previousStored.metadata,
					updatedAt: new Date(compensatedMs).toISOString(),
				},
			};
			// Strictly compare-and-swap against the revision we just wrote: if a newer save
			// landed in storage meanwhile, this sees a conflict and leaves the newer save untouched.
			const result = await storageService.replaceProjectIf({
				id,
				expectedUpdatedAt: committedUpdatedAt,
				serialized: compensated,
			});
			if (result.replaced) {
				this.noteMonotonicUpdatedAt(id, compensatedMs);
			}
			return result.replaced;
		} catch (error) {
			console.warn("[recovery] conditional rollback after restore conflict failed", error);
			return false;
		}
	}

	private async ensureStorageMigrations(): Promise<void> {
		const current = (this.storageMigrationPromise ??= runStorageMigrations({
			migrations,
			onProgress: (progress: MigrationProgress) => {
				this.migrationState = progress;
				this.notify();
			},
		}).then(() => undefined));
		try {
			await current;
		} catch (error) {
			if (this.storageMigrationPromise === current) this.storageMigrationPromise = null;
			throw error;
		}
	}

	/** `canvasSize`: a format the user picked on the start page (kept when the first clip arrives). */
	async createNewProject({
		name,
		canvasSize,
		discardBlankOnClose = false,
	}: {
		name: string;
		canvasSize?: { width: number; height: number };
		discardBlankOnClose?: boolean;
	}): Promise<string> {
		this.bumpProjectActivity(this.active?.metadata.id);
		this.loadRevision++;
		this.sessionRevision++;
		this.activeStateRevision++;
		const mainScene = buildDefaultScene({ name: "Main scene", isMain: true });
		const newProject: TProject = {
			metadata: {
				id: generateUUID(),
				name,
				duration: getProjectDurationFromScenes({ scenes: [mainScene] }),
				createdAt: new Date(),
				updatedAt: new Date(),
			},
			scenes: [mainScene],
			currentSceneId: mainScene.id,
			settings: {
				fps: newProjectFps(),
				canvasSize: canvasSize ?? DEFAULT_CANVAS_SIZE,
				canvasSizeMode: "preset",
				lastCustomCanvasSize: null,
				originalCanvasSize: canvasSize ?? null,
				background: {
					type: "color",
					color: DEFAULT_BACKGROUND_COLOR,
				},
			},
			version: CURRENT_PROJECT_VERSION,
			// one project, one timeline: a new project is born in that shape (timeline/join-timelines.ts)
			timelineModel: 1,
		};

		// Undo/redo belong to the project they were made in: ⇧⌘Z in a new project redid the last one's edit.
		this.editor.command.clear();
		this.editor.save.clearDirty();
		this.blankDraftId = null;
		this.recoveryEntry = null;
		this.active = newProject;
		this.bumpProjectActivity(newProject.metadata.id);
		this.notify();

		this.editor.media.clearAllAssets();
		this.editor.scenes.initializeScenes({
			scenes: newProject.scenes,
			currentSceneId: newProject.currentSceneId,
		});

		try {
			await storageService.saveProject({ project: newProject });
			if (discardBlankOnClose && this.active === newProject) this.blankDraftId = newProject.metadata.id;
			this.updateMetadata(newProject);

			return newProject.metadata.id;
		} catch (error) {
			toast.error("Couldn't create the project", {
				description: describeSaveError(error),
			});
			throw error;
		}
	}

	loadProject({ id, signal }: { id: string; signal?: AbortSignal }): Promise<void> {
		const revision = ++this.loadRevision;
		this.bumpProjectActivity(id);
		const current = () => this.loadRevision === revision && !signal?.aborted;
		// Scene/media initialization and the autosave pause are shared with the editor.
		const loading = this.projectLoads.then(() => this.openProject(id, current));
		this.projectLoads = loading.catch(() => {});
		return loading;
	}

	private async openProject(id: string, current: () => boolean): Promise<void> {
		if (!current()) return;
		const cleanup = this.closedMediaCleanups.get(id);
		if (cleanup) await cleanup;
		if (!current()) return;
		if (!this.isInitialized) {
			this.isLoading = true;
			this.notify();
		}

		this.editor.save.pause();
		try {
			await this.ensureStorageMigrations();
			if (!current()) return;
			// Open the most recent valid saved state and disclose when it came from a backup.
			const result = await storageService.loadProjectOrBackup({ id });
			if (!current()) return;
			if (!result) {
				throw new Error(`Project with id ${id} not found`);
			}
			if (result.fromBackup) {
				// the date in the interface's language (the window's locale is the Mac's)
				const when = new Date(result.fromBackup).toLocaleString(uiLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
				toast.info(t("Opened the project from the backup made on {date}", { date: when }), { duration: 8000 });
			}

			// an older project's several timelines become one + compound clips in Media, once (project/join-on-open.ts)
			const { joinTimelinesOnOpen } = await import("@/project/join-on-open");
			const project = withValidFps(await joinTimelinesOnOpen(id, result.project));
			if (!current()) return;
			const recovery = await this.findNewerRecoveryJournal({ project });
			if (!current()) return;
			this.editor.command.clear();
			this.editor.save.clearDirty();
			this.editor.media.clearAllAssets();
			this.editor.scenes.clearScenes();
			releaseUnpinnedCustomLuts();
			if (this.blankDraftId !== id) this.blankDraftId = null;
			this.bumpProjectActivity(this.active?.metadata.id);
			this.sessionRevision++;
			this.activeStateRevision++;
			this.active = project;
			// A loaded revision can be ahead of this machine's wall clock.
			this.noteMonotonicUpdatedAt(project.metadata.id, project.metadata.updatedAt.getTime());
			this.bumpProjectActivity(project.metadata.id);
			this.recoveryEntry = recovery;
			this.notify();
			this.backupInBackground({ project, reason: "open" });

			if (project.scenes && project.scenes.length > 0) {
				this.editor.scenes.initializeScenes({
					scenes: project.scenes,
					currentSceneId: project.currentSceneId,
				});
			}
			this.contentSignature = this.signatureOf(this.editor.scenes.getScenes(), project.settings);
			this.savedBoards = project.boards;

			await this.editor.media.loadProjectMedia({ projectId: id, opening: true });
			if (!current()) return;
			// Missing media warnings belong only to the project that is still open.
			void import("@/relink/offline").then(({ reportOfflineOnOpen }) => {
				if (current()) reportOfflineOnOpen(this.editor);
			}).catch(() => {});

			await loadFonts({
				families: [
					...new Set(
						(project.scenes ?? []).flatMap((scene) =>
							getElementFontFamilies({ tracks: scene.tracks }),
						),
					),
				],
			});

			if (current() && !project.metadata.thumbnail) {
				try {
					const didUpdateThumbnail = await this.updateThumbnailFromTimeline();
					if (didUpdateThumbnail && current()) {
						await this.saveCurrentProject();
					}
				} catch (error) {
					console.error("Failed to generate project thumbnail:", error);
				}
			}
		} catch (error) {
			if (!current()) return;
			console.error("Failed to load project:", error);
			throw error;
		} finally {
			this.isLoading = false;
			this.notify();
			this.editor.save.resume();
		}
	}

	/**
	 * What the project holds (its scenes and settings) when it was opened or last saved: a save that changes nothing of it
	 * (its card's new picture, a look at the project) keeps «Edited» as it was — opening a project and going back moved it
	 * to the top of «Last modified» as «Edited just now» (targeted test 05.11).
	 */
	private contentSignature: string | null = null;
	private savedBoards: TProject["boards"];
	private signatureOf(scenes: unknown, settings: unknown): string {
		try {
			return JSON.stringify([scenes, settings]);
		} catch {
			return String(Date.now());
		}
	}

	/**
	 * The scenes as they are saved. A title being typed is a preview until the field or the box is left (one ⌘Z step),
	 * so its words were in no save: a crash or a quit two minutes into typing lost them all. Its text goes into every
	 * save as typed; any other gesture still in progress (a drag, a slider) is saved as it was before the gesture.
	 */
	private scenesForSave(): TScene[] {
		const scenes = this.editor.scenes.getScenes();
		const timeline = this.editor.timeline;
		if (!timeline.isPreviewActive()) return scenes;
		const active = this.editor.scenes.getActiveSceneOrNull();
		const preview = timeline.getPreviewTracks();
		if (!active || !preview) return scenes;
		const typed = withTypedText({ committed: active.tracks, preview });
		return typed ? scenes.map((scene) => (scene.id === active.id ? { ...scene, tracks: typed } : scene)) : scenes;
	}

	private buildProjectForSave(): { project: TProject; signature: string } | null {
		if (!this.active) return null;
		const scenes = this.scenesForSave();
		const signature = this.signatureOf(scenes, this.active.settings);
		const changed = signature !== this.contentSignature || this.active.boards !== this.savedBoards;
		const previousTime = this.active.metadata.updatedAt.getTime();
		const floorTime = this.minNextUpdatedAtByProject.get(this.active.metadata.id) ?? 0;
		const needsFloorBump = floorTime > 0 && (!Number.isFinite(previousTime) || previousTime < floorTime);
		const editTime = Math.max(
			Date.now(),
			Number.isFinite(previousTime) ? previousTime + 1 : 0,
			floorTime > 0 ? floorTime + 1 : 0,
		);
		return {
			signature,
			project: {
				...this.active,
				scenes,
				metadata: {
					...this.active.metadata,
					duration: getProjectDurationFromScenes({ scenes }),
					updatedAt: changed || needsFloorBump ? new Date(editTime) : this.active.metadata.updatedAt,
				},
			},
		};
	}

	/**
	 * Saves the open project. On failure the edits go to the recovery journal
	 * (localStorage) and the user gets a clear message; the error is rethrown
	 * so SaveManager can retry and the close flow knows the disk copy is stale.
	 */
	/** Projects created and left without anything in them are not kept. */
	private discarded = new Set<string>();
	private projectWrites = new Map<string, Promise<void>>();

	private isActiveEmpty(): boolean {
		if (!this.active) return false;
		// While a project opens its media list is empty until the files are read back: quitting (or going back) in that
		// moment took a project of files with nothing on the timeline yet for an untouched new one and deleted it.
		if (this.isLoading || this.editor.media.isLoadingMedia()) return false;
		if (this.editor.media.getAssets().length > 0) return false;
		if (keepProjectWithoutClips(this.active)) return false;
		return !hasTimelineItems(this.editor.scenes.getScenes());
	}

	saveCurrentProject(): Promise<void> {
		const id = this.active?.metadata.id;
		if (!id || this.discarded.has(id)) return Promise.resolve();
		const previous = this.projectWrites.get(id);
		// Some callers save directly rather than through SaveManager. Take the next snapshot after the older write.
		const write = () => this.writeCurrentProject(id);
		const pending = previous ? previous.catch(() => {}).then(write) : write();
		this.projectWrites.set(id, pending);
		const forget = () => { if (this.projectWrites.get(id) === pending) this.projectWrites.delete(id); };
		void pending.then(forget, forget);
		return pending;
	}

	private async writeCurrentProject(id: string): Promise<void> {
		if (this.active?.metadata.id !== id || this.discarded.has(id)) return;
		const snapshotAt = recoverySnapshotTime();
		const snapshot = this.buildProjectForSave();
		if (!snapshot) return;
		const { project: updatedProject, signature } = snapshot;

		let serialized: SerializedProject | null = null;
		try {
			serialized = storageService.serializeProject({ project: updatedProject });
			await storageService.saveSerializedProject({ serialized });
		} catch (error) {
			console.error("Failed to save project:", error);
			const receipt = serialized
				? writeRecoveryJournalWithReceipt({ serialized, reason: "save-failed", savedAt: snapshotAt })
				: null;
			this.latestSaveFailureProjectId = updatedProject.metadata.id;
			this.latestSaveFailureRevision = Math.max(this.latestSaveFailureRevision, snapshotAt);
			// Only promise recovery immediately if the local journal write actually succeeded (DATA-01).
			void this.reportSaveFailure({ error, journaled: Boolean(receipt?.localSaved) });
			if (receipt && !receipt.localSaved && receipt.mirrorQueued) {
				void receipt.mirrorConfirmed.then((confirmed) => {
					if (
						confirmed.ok &&
						!confirmed.stale &&
						this.saveFailing &&
						this.active?.metadata.id === receipt.projectId &&
						this.latestSaveFailureProjectId === receipt.projectId &&
						confirmed.savedAt >= this.latestSaveFailureRevision
					) {
						void this.reportSaveFailure({ error, journaled: true });
					}
				});
			}
			throw error;
		}

		const projectId = updatedProject.metadata.id;
		// Commands can stamp wall time after a clock rollback. Keep the last accepted local
		// revision as the floor so a later edit cannot fall behind a saved rename on disk.
		this.noteMonotonicUpdatedAt(projectId, updatedProject.metadata.updatedAt.getTime());
		clearRecoveryJournal({ projectId, through: snapshotAt });
		if (this.saveFailing && (this.latestSaveFailureProjectId !== projectId || snapshotAt >= this.latestSaveFailureRevision)) {
			this.saveFailing = false;
			this.latestSaveFailureProjectId = null;
			this.latestSaveFailureRevision = 0;
			toast.success("Project saved", { id: SAVE_ERROR_TOAST_ID });
		}
		// The project may have been closed or switched while the write was in
		// flight: never resurrect it, and keep edits made meanwhile.
		if (this.active?.metadata.id === projectId) {
			if (this.blankDraftId === projectId && (
				keepProjectWithoutClips(updatedProject) || hasTimelineItems(updatedProject.scenes) || this.editor.media.getAssets().length > 0
			)) this.blankDraftId = null;
			this.contentSignature = signature;
			this.savedBoards = updatedProject.boards;
			this.active = {
				...this.active,
				metadata: {
					...this.active.metadata,
					duration: updatedProject.metadata.duration,
					updatedAt: this.active.metadata.updatedAt > updatedProject.metadata.updatedAt
						? this.active.metadata.updatedAt : updatedProject.metadata.updatedAt,
				},
			};
			this.activeStateRevision++;
			this.bumpProjectActivity(projectId);
		}
		this.updateMetadata(updatedProject);
		if (Date.now() - this.lastBackupAt >= BACKUP_INTERVAL_MS) {
			this.backupInBackground({ project: updatedProject, reason: "periodic" });
		}
	}

	/** Synchronous copy of the open project into the recovery journal. */
	writeRecoveryJournalNow({
		reason,
	}: {
		reason: RecoveryJournalEntry["reason"];
	}): boolean {
		const project = this.buildProjectForSave()?.project;
		if (!project) return false;
		try {
			return writeRecoveryJournal({
				serialized: storageService.serializeProject({ project }),
				reason,
			});
		} catch (error) {
			console.error("[recovery] Could not serialize the project:", error);
			return false;
		}
	}

	/** Unsaved edits found from a crash or failed save, newer than the disk copy. */
	getRecoveryCandidate(): ProjectRecoveryCandidate | null {
		const entry = this.recoveryEntry;
		if (!entry || entry.projectId !== this.active?.metadata.id) return null;
		return {
			projectId: entry.projectId,
			savedAt: entry.savedAt,
			reason: entry.reason,
		};
	}

	dismissRecovery(): void {
		const entry = this.recoveryEntry;
		if (!entry) return;
		this.recoveryEntry = null;
		clearRecoveryJournal({ projectId: entry.projectId, through: entry.savedAt });
		this.notify();
	}

	/** Replaces the open project with the journal copy; requires a verified safety checkpoint first (DATA-02, DATA-REVIEW-03). */
	async applyRecovery({ signal }: { signal?: AbortSignal } = {}): Promise<boolean> {
		const entry = this.recoveryEntry;
		const initialActive = this.active;
		if (signal?.aborted || !entry || !initialActive || entry.projectId !== initialActive.metadata.id) {
			return false;
		}
		const projectId = entry.projectId;
		const initialLoadRevision = this.loadRevision;
		const initialSessionRevision = this.sessionRevision;
		const initialCommandRevision = this.editor.command.getRevision();
		const hasPrePauseDiverged = (): boolean =>
			Boolean(signal?.aborted) ||
			this.loadRevision !== initialLoadRevision ||
			this.sessionRevision !== initialSessionRevision ||
			this.active?.metadata.id !== projectId ||
			this.recoveryEntry !== entry ||
			this.editor.command.getRevision() !== initialCommandRevision;

		// 1. Stage and validate the recovery candidate separately before mutating anything.
		let joined: SerializedProject;
		let stagedProject: TProject;
		try {
			const { joinedDocument } = await import("@/project/join-on-open");
			if (hasPrePauseDiverged()) return false;
			joined = joinedDocument(entry.project);
			if (!isProjectSnapshot(joined, projectId) || !isOpenableProject(joined)) {
				return false;
			}
			stagedProject = storageService.deserializeProject({ serializedProject: joined });
		} catch (error) {
			console.warn("[recovery] staged recovery candidate is invalid", error);
			return false;
		}

		// 2. Serialize against any in-flight save for this project and pause autosave scoped to this session.
		const inFlightWrite = this.projectWrites.get(projectId);
		if (inFlightWrite) await inFlightWrite.catch(() => {});
		if (hasPrePauseDiverged()) {
			if (!signal?.aborted) {
				toast.warning(t("Restore cancelled because the project changed while saving the backup."));
			}
			return false;
		}

		const pauseToken = this.editor.save.pause({
			projectId,
			sessionRevision: initialSessionRevision,
			deferDirty: true,
		});
		try {
			if (hasPrePauseDiverged()) {
				return false;
			}
			const beforeSnapshot = this.buildProjectForSave();
			if (!beforeSnapshot) return false;
			const ownership = this.captureRestoreOwnership({
				projectId,
				recoveryEntry: entry,
				liveSnapshot: beforeSnapshot,
			});
			const beforeUpdatedAtMs = ownership.updatedAtMs ?? 0;
			const beforeSerialized = storageService.serializeProject({ project: beforeSnapshot.project });

			// Read the stored record so we can perform a revision-checked replacement (fail closed on read error).
			let expectedUpdatedAt: string | null = null;
			let previousStored: SerializedProject | null = null;
			try {
				const stored = await storageService.readStoredProject({ id: projectId });
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
					if (!signal?.aborted) {
						toast.warning(t("Restore cancelled because the project changed while saving the backup."));
					}
					return false;
				}
				if (stored !== null && stored !== undefined) {
					if (!isProjectSnapshot(stored, projectId)) {
						toast.error(t("Couldn't safely back up the current project before restoring."), {
							description: t("You can restore the recovery copy as a new project instead."),
						});
						return false;
					}
					previousStored = stored;
					expectedUpdatedAt = stored.metadata.updatedAt;
				}
			} catch (error) {
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) return false;
				console.warn("[recovery] reading current project before restore failed", error);
				toast.error(t("Couldn't safely back up the current project before restoring."), {
					description: t("You can restore the recovery copy as a new project instead."),
				});
				return false;
			}

			// 3. Persist and verify the before-restore safety checkpoint. Never proceed if this fails.
			try {
				await projectBackups.addVerified({
					serialized: beforeSerialized,
					reason: "before-restore",
				});
			} catch (error) {
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) return false;
				console.warn("[recovery] verified backup before restore failed", error);
				toast.error(t("Couldn't save a safety backup before restoring."), {
					description: t("Your current cut was kept. You can restore as a new project instead."),
				});
				return false;
			}

			// 4. Reject if a competing edit, navigation, reopen, or cancellation occurred while checkpointing.
			if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
				if (!signal?.aborted) {
					toast.warning(t("Restore cancelled because the project changed while saving the backup."));
				}
				return false;
			}

			if (joined !== entry.project) {
				const existingBackups = await projectBackups.list({ projectId }).catch(() => []);
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
					if (!signal?.aborted) {
						toast.warning(t("Restore cancelled because the project changed while saving the backup."));
					}
					return false;
				}
				if (!existingBackups.some((b) => b.reason === "before-join")) {
					await projectBackups.add({ serialized: entry.project, reason: "before-join" }).catch(() => {});
					if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
						if (!signal?.aborted) {
							toast.warning(t("Restore cancelled because the project changed while saving the backup."));
						}
						return false;
					}
				}
			}

			// 5. Commit to storage with revision-checked replacement before mutating active editor state.
			const expectedMs = expectedUpdatedAt ? Date.parse(expectedUpdatedAt) : 0;
			const nextUpdatedAtMs = this.nextMonotonicUpdatedAtMs(
				projectId,
				beforeUpdatedAtMs,
				expectedMs,
				stagedProject.metadata.updatedAt.getTime(),
			);
			const nextUpdatedAtIso = new Date(nextUpdatedAtMs).toISOString();
			const nextSerialized: SerializedProject = {
				...joined,
				metadata: {
					...joined.metadata,
					updatedAt: nextUpdatedAtIso,
				},
			};

			if (expectedUpdatedAt !== null) {
				const result = await storageService.replaceProjectIf({
					id: projectId,
					expectedUpdatedAt,
					serialized: nextSerialized,
				});
				if (!result.replaced) {
					if (!this.hasRestoreOwnershipDiverged(ownership, signal)) {
						toast.warning(t("Restore cancelled because a newer save landed while backing up."));
					}
					return false;
				}
			} else {
				await storageService.saveSerializedProject({ serialized: nextSerialized });
			}
			this.noteMonotonicUpdatedAt(projectId, nextUpdatedAtMs);

			// 5b. Re-verify session ownership AFTER storage commit (DATA-REVIEW-03).
			// If the user switched projects, reopened, edited, or cancelled while storage commit was pending,
			// never touch the new live session/history/journal and conditionally revert storage only if unchanged.
			if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
				await this.revertStorageIfUnchanged({
					id: projectId,
					committedUpdatedAt: nextSerialized.metadata.updatedAt,
					previousStored,
				});
				if (!signal?.aborted) {
					toast.warning(t("Restore cancelled because the project changed while saving the backup."));
				}
				return false;
			}

			// 6. Storage commit succeeded and session is still owned; switch active editor state, clear undo history & recovery offer.
			const committed = storageService.deserializeProject({ serializedProject: nextSerialized });
			const mediaSession = this.editor.media.getSessionToken();
			this.active = committed;
			this.activeStateRevision++;
			this.bumpProjectActivity(projectId);
			this.recoveryEntry = null;
			this.editor.command.clear();
			this.editor.save.pause();
			try {
				this.editor.scenes.initializeScenes({
					scenes: committed.scenes,
					currentSceneId: committed.currentSceneId,
				});
				this.editor.save.clearDirty();
			} finally {
				this.editor.save.resume();
			}
			this.contentSignature = this.signatureOf(this.editor.scenes.getScenes(), committed.settings);
			this.savedBoards = committed.boards;
			this.updateMetadata(committed);
			this.notify();
			clearRecoveryJournal({ projectId, through: entry.savedAt });
			await this.refreshRestoredMedia(committed, initialSessionRevision, initialLoadRevision, mediaSession);
			if (this.sessionRevision === initialSessionRevision && this.loadRevision === initialLoadRevision) {
				toast.success("Unsaved changes restored");
			}

			void loadFonts({
				families: [
					...new Set(
						committed.scenes.flatMap((scene) =>
							getElementFontFamilies({ tracks: scene.tracks }),
						),
					),
				],
			}).catch(() => {});

			return true;
		} catch (error) {
			console.error("[recovery] failed to apply recovery", error);
			return false;
		} finally {
			this.editor.save.resume(pauseToken);
		}
	}

	/** Creates a new project from the pending recovery journal without replacing the active cut (DATA-02, DATA-REVIEW-07). */
	async applyRecoveryAsNewProject({ signal }: { signal?: AbortSignal } = {}): Promise<string | null> {
		const entry = this.recoveryEntry;
		const initialActive = this.active;
		if (signal?.aborted || !entry || (initialActive && entry.projectId !== initialActive.metadata.id)) {
			return null;
		}
		const initialLoadRevision = this.loadRevision;
		const initialSessionRevision = this.sessionRevision;
		const hasDiverged = (): boolean =>
			Boolean(signal?.aborted) ||
			this.loadRevision !== initialLoadRevision ||
			this.sessionRevision !== initialSessionRevision ||
			this.recoveryEntry !== entry ||
			(initialActive !== null && this.active?.metadata.id !== entry.projectId);

		const newProjectId = await this.saveSnapshotAsNewProject({
			sourceProjectId: entry.projectId,
			snapshot: entry.project,
			suffix: "recovered",
			signal,
			hasOwnershipDiverged: hasDiverged,
		});
		if (!newProjectId) return null;

		if (this.recoveryEntry === entry) {
			this.recoveryEntry = null;
			clearRecoveryJournal({ projectId: entry.projectId, through: entry.savedAt });
			this.notify();
		}
		return newProjectId;
	}

	private async findNewerRecoveryJournal({
		project,
	}: {
		project: TProject;
	}): Promise<RecoveryJournalEntry | null> {
		const projectId = project.metadata.id;
		const entry = await readRecoveryJournalAnywhere({ projectId });
		if (!entry) return null;
		if (entry.savedAt <= project.metadata.updatedAt.getTime()) {
			clearRecoveryJournal({ projectId, through: entry.savedAt });
			return null;
		}
		const recovered = await upgradeProjectSnapshot(entry.project).catch(() => null);
		if (!isProjectSnapshot(recovered, projectId) || !recovered.scenes?.length) return null;
		// A journal written just before a save that did land is not news.
		const onDisk = storageService.serializeProject({ project });
		if (
			JSON.stringify([onDisk.scenes, onDisk.settings, onDisk.currentSceneId, onDisk.timelineViewState, onDisk.boards, onDisk.metadata.name]) ===
			JSON.stringify([recovered.scenes, recovered.settings, recovered.currentSceneId,
				recovered.timelineViewState, recovered.boards, recovered.metadata.name])
		) {
			clearRecoveryJournal({ projectId, through: entry.savedAt });
			return null;
		}
		return { ...entry, project: recovered };
	}

	/** ⌘S: a copy of the project as it is now goes into its backups (Restore previous version). */
	async backupNow(): Promise<boolean> {
		const project = this.buildProjectForSave()?.project;
		if (!project) return false;
		try {
			await projectBackups.addVerified({ serialized: storageService.serializeProject({ project }), reason: "save" });
			this.lastBackupAt = Date.now();
			return true;
		} catch (error) {
			console.warn("[recovery] manual version backup failed", error);
			return false;
		}
	}

	/** The project's saved versions, newest first (the home page's «Restore previous version»). */
	async listVersions({ id }: { id: string }): Promise<ProjectBackup[]> {
		return projectBackups.list({ projectId: id });
	}

	/** Makes a saved version the project again; requires a verified before-restore checkpoint first (DATA-02, DATA-REVIEW-03). */
	async restoreVersion({
		id,
		createdAt,
		signal,
	}: {
		id: string;
		createdAt: number;
		signal?: AbortSignal;
	}): Promise<boolean> {
		if (signal?.aborted) return false;
		const initialWasActive = this.active?.metadata.id === id;
		const initialLoadRevision = this.loadRevision;
		const initialSessionRevision = this.sessionRevision;
		const initialCommandRevision = initialWasActive ? this.editor.command.getRevision() : 0;
		const initialProjectActivity = this.projectActivityRevisions.get(id) ?? 0;
		const hasPrePauseDiverged = (): boolean => {
			if (signal?.aborted) return true;
			if (!initialWasActive) {
				return (
					this.active?.metadata.id === id ||
					(this.projectActivityRevisions.get(id) ?? 0) !== initialProjectActivity
				);
			}
			return (
				this.active?.metadata.id !== id ||
				this.loadRevision !== initialLoadRevision ||
				this.sessionRevision !== initialSessionRevision ||
				this.editor.command.getRevision() !== initialCommandRevision
			);
		};

		// 1. Stage and validate candidate before reading or modifying the active/stored project.
		const chosen = (await this.listVersions({ id })).find((backup) => backup.createdAt === createdAt);
		if (hasPrePauseDiverged()) {
			if (!signal?.aborted) {
				toast.warning(t("Restore cancelled because the project changed while saving the backup."));
			}
			return false;
		}
		if (!chosen || !isOpenableProject(chosen.project) || chosen.project.metadata.id !== id) return false;
		const restored = await upgradeProjectSnapshot(chosen.project);
		if (hasPrePauseDiverged()) {
			if (!signal?.aborted) {
				toast.warning(t("Restore cancelled because the project changed while saving the backup."));
			}
			return false;
		}
		if (!isProjectSnapshot(restored, id) || !isOpenableProject(restored)) return false;
		try {
			storageService.deserializeProject({ serializedProject: restored });
		} catch {
			return false;
		}

		// 2. Serialize against in-flight saves for `id`.
		const inFlightWrite = this.projectWrites.get(id);
		if (inFlightWrite) await inFlightWrite.catch(() => {});
		if (hasPrePauseDiverged()) {
			if (!signal?.aborted) {
				toast.warning(t("Restore cancelled because the project changed while saving the backup."));
			}
			return false;
		}

		const pauseToken = initialWasActive
			? this.editor.save.pause({
					projectId: id,
					sessionRevision: initialSessionRevision,
					deferDirty: true,
				})
			: undefined;

		try {
			if (hasPrePauseDiverged()) {
				if (!signal?.aborted) {
					toast.warning(t("Restore cancelled because the project changed while saving the backup."));
				}
				return false;
			}
			const beforeLiveSnapshot = initialWasActive ? this.buildProjectForSave() : null;
			if (initialWasActive && !beforeLiveSnapshot) return false;
			const ownership = this.captureRestoreOwnership({
				projectId: id,
				liveSnapshot: beforeLiveSnapshot,
			});

			// 3. Read current stored record — fail closed if unreadable or malformed.
			let currentStored: SerializedProject;
			try {
				const raw = await storageService.readStoredProject({ id });
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
					if (!signal?.aborted) {
						toast.warning(t("Restore cancelled because the project changed while saving the backup."));
					}
					return false;
				}
				if (!isProjectSnapshot(raw, id)) {
					toast.error(t("Couldn't read the current project to create a safety backup."), {
						description: t("You can restore this version as a new project instead."),
					});
					return false;
				}
				currentStored = raw;
			} catch (error) {
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) return false;
				console.warn("[recovery] reading current project before version restore failed", error);
				toast.error(t("Couldn't read the current project to create a safety backup."), {
					description: t("You can restore this version as a new project instead."),
				});
				return false;
			}

			// 4. Persist and verify the before-restore safety checkpoint. Never proceed on failure.
			const safetySnapshot = beforeLiveSnapshot
				? storageService.serializeProject({ project: beforeLiveSnapshot.project })
				: currentStored;
			try {
				await projectBackups.addVerified({ serialized: safetySnapshot, reason: "before-restore" });
			} catch (error) {
				if (this.hasRestoreOwnershipDiverged(ownership, signal)) return false;
				console.warn("[recovery] verified backup before version restore failed", error);
				toast.error(t("Couldn't save a safety backup before restoring."), {
					description: t("Your current cut was kept. You can restore this version as a new project instead."),
				});
				return false;
			}

			// 5. Reject if a competing edit, open/reopen, navigation, or cancellation happened while checkpointing.
			if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
				if (!signal?.aborted) {
					toast.warning(t("Restore cancelled because the project changed while saving the backup."));
				}
				return false;
			}

			// 6. Revision-checked replacement so a concurrent storage save causes a conflict instead of being overwritten.
			const expectedUpdatedAt = currentStored.metadata.updatedAt;
			const expectedMs = Date.parse(expectedUpdatedAt);
			const nowMs = this.nextMonotonicUpdatedAtMs(id, expectedMs);
			const now = new Date(nowMs).toISOString();
			const nextSerialized: SerializedProject = {
				...restored,
				metadata: { ...restored.metadata, updatedAt: now },
			};
			const replaced = await storageService.replaceProjectIf({
				id,
				expectedUpdatedAt,
				serialized: nextSerialized,
			});
			if (!replaced.replaced) {
				if (!this.hasRestoreOwnershipDiverged(ownership, signal)) {
					toast.warning(t("Restore cancelled because a newer save landed while backing up."));
				}
				return false;
			}
			this.noteMonotonicUpdatedAt(id, nowMs);

			// 6b. Re-verify ownership AFTER storage commit (DATA-REVIEW-03).
			// If the project was opened, edited, switched, reopened, or cancelled while storage commit was pending,
			// never overwrite the live session or clear its history; conditionally revert storage only if unchanged.
			if (this.hasRestoreOwnershipDiverged(ownership, signal)) {
				await this.revertStorageIfUnchanged({
					id,
					committedUpdatedAt: nextSerialized.metadata.updatedAt,
					previousStored: currentStored,
				});
				if (!signal?.aborted) {
					toast.warning(t("Restore cancelled because the project changed while saving the backup."));
				}
				return false;
			}

			if (ownership.wasActive && this.active?.metadata.id === id) {
				const committed = storageService.deserializeProject({ serializedProject: nextSerialized });
				const mediaSession = this.editor.media.getSessionToken();
				this.active = committed;
				this.activeStateRevision++;
				this.bumpProjectActivity(id);
				this.editor.command.clear();
				this.editor.save.pause();
				try {
					this.editor.scenes.initializeScenes({
						scenes: committed.scenes,
						currentSceneId: committed.currentSceneId,
					});
					this.editor.save.clearDirty();
				} finally {
					this.editor.save.resume();
				}
				this.contentSignature = this.signatureOf(this.editor.scenes.getScenes(), committed.settings);
				this.savedBoards = committed.boards;
				this.updateMetadata(committed);
				this.notify();
				await this.refreshRestoredMedia(committed, initialSessionRevision, initialLoadRevision, mediaSession);
			}
			await this.loadAllProjects();
			return true;
		} finally {
			if (pauseToken) this.editor.save.resume(pauseToken);
		}
	}

	/** Committing an older edit can make a previously removed Media file
	 * relevant again. The bytes still belong to the retained version, but
	 * the current MediaManager may not have them. Refresh only when needed,
	 * using the existing non-destructive, session-owned Relink refresh path. */
	private async refreshRestoredMedia(project: TProject, session: number, load: number, mediaSession: number): Promise<void> {
		const projectId = project.metadata.id;
		const stillOwned = () => this.active?.metadata.id === projectId && this.sessionRevision === session &&
			this.loadRevision === load && this.editor.media.getSessionToken() === mediaSession;
		if (!stillOwned()) return;
		const visible = new Set(this.editor.media.getAssets().map(asset => asset.id));
		const referenced = mediaIdsIn([project.scenes, project.boards]);
		if ([...referenced].some(id => !visible.has(id))) {
			await this.editor.media.loadProjectMedia({ projectId, opening: false, sessionToken: mediaSession });
		}
		if (!stillOwned()) return;
		// Unlike an ordinary Relink refresh, the committed restored edit has
		// replaced its Undo history. References loaded into this live edit
		// are no longer removed assets. Re-evaluate *current* references
		// after the read so an edit during refresh cannot resurrect a tile.
		const assets = this.editor.media.getAssets();
		const used = includeMediaDependencies(mediaIdsIn([this.editor.scenes.getScenes(), this.active?.boards]), assets);
		const liveIds = new Set<string>();
		for (const asset of assets) {
			if (!used.has(asset.id)) continue;
			liveIds.add(asset.id);
			const original = this.editor.media.getEditingOriginal(asset.id);
			if (original) liveIds.add(original.id);
		}
		unholdMediaInUse(projectId, liveIds);
	}

	/** Restores a saved backup version as a brand-new project without touching the existing project (DATA-02, DATA-REVIEW-07). */
	async restoreVersionAsNewProject({
		id,
		createdAt,
		signal,
	}: {
		id: string;
		createdAt: number;
		signal?: AbortSignal;
	}): Promise<string | null> {
		if (signal?.aborted) return null;
		const chosen = (await this.listVersions({ id })).find((backup) => backup.createdAt === createdAt);
		if (signal?.aborted) return null;
		if (!chosen || !isOpenableProject(chosen.project) || chosen.project.metadata.id !== id) {
			throw new Error(t("The selected version is damaged or no longer available."));
		}
		return this.saveSnapshotAsNewProject({
			sourceProjectId: id,
			snapshot: chosen.project,
			suffix: "restored",
			signal,
			hasOwnershipDiverged: () => Boolean(signal?.aborted),
		});
	}

	/** The editor's Versions dialog accepts browser and native-disk snapshots.
	 * Use the same validated staging/publication path as Restore-as-New,
	 * rather than maintaining a second, less safe media-copy implementation. */
	async openVersionSnapshotAsCopy({
		sourceProjectId, snapshot, name, hasOwnershipDiverged, beforePublication,
	}: {
		sourceProjectId: string;
		snapshot: SerializedProject;
		name: string;
		hasOwnershipDiverged: () => boolean;
		beforePublication: () => Promise<boolean>;
	}): Promise<string | null> {
		return this.saveSnapshotAsNewProject({
			sourceProjectId, snapshot, suffix: "restored", name,
			hasOwnershipDiverged, beforePublication, stripCopiedReceipts: true,
			// The editor route subsequently opens the copy, whose join-on-open
			// records its own before-join version as it did previously.
			joinBeforePublication: false,
		});
	}

	private async saveSnapshotAsNewProject({
		sourceProjectId,
		snapshot,
		suffix,
		name,
		signal,
		hasOwnershipDiverged,
		beforePublication,
		stripCopiedReceipts = false,
		joinBeforePublication = true,
	}: {
		sourceProjectId: string;
		snapshot: SerializedProject;
		suffix: string;
		name?: string;
		signal?: AbortSignal;
		hasOwnershipDiverged?: () => boolean;
		beforePublication?: () => Promise<boolean>;
		stripCopiedReceipts?: boolean;
		joinBeforePublication?: boolean;
	}): Promise<string | null> {
		const isCancelled = () => Boolean(signal?.aborted) || Boolean(hasOwnershipDiverged?.());
		if (isCancelled()) return null;

		let upgraded: SerializedProject | null;
		try {
			upgraded = await upgradeProjectSnapshot(snapshot);
		} catch (error) {
			throw new Error(t("The selected copy is damaged and couldn't be restored."), { cause: error });
		}
		if (isCancelled()) return null;
		if (!upgraded || !isProjectSnapshot(upgraded, sourceProjectId) || !isOpenableProject(upgraded)) {
			throw new Error(t("The selected copy is damaged and couldn't be restored."));
		}

		let normalized = upgraded;
		if (joinBeforePublication) {
			try {
				const { joinedDocument } = await import("@/project/join-on-open");
				if (isCancelled()) return null;
				const joined = joinedDocument(upgraded);
				if (isProjectSnapshot(joined, sourceProjectId) && isOpenableProject(joined)) {
					normalized = joined;
				}
			} catch {
				normalized = upgraded;
			}
		}

		const newProjectId = generateUUID();
		const now = new Date().toISOString();
		// Strip any stored IndexedDB top-level key so the new copy never overwrites the original record.
		const { id: _storedId, ...content } = normalized as SerializedProject & { id?: string };
		const nextSerialized: SerializedProject = {
			...content,
			...(stripCopiedReceipts && content.boards && { boards: boardsForProjectCopy(content.boards) }),
			metadata: {
				...normalized.metadata,
				id: newProjectId,
				name: name ?? `${normalized.metadata.name} (${suffix})`,
				createdAt: now,
				updatedAt: now,
				renamed: true,
			},
		};
		const deserialized = storageService.deserializeProject({ serializedProject: nextSerialized });
		const requiredMediaIds = collectReferencedMediaIds(nextSerialized);

		if (sourceProjectId === this.active?.metadata.id) {
			await flushPendingMediaWrites(sourceProjectId).catch(() => {});
		}
		if (isCancelled()) return null;

		// 1. Load source project media FIRST — never catch loadAllMediaAssets to [].
		let sourceMedia: MediaAsset[];
		try {
			sourceMedia = await storageService.loadAllMediaAssets({ projectId: sourceProjectId });
		} catch (error) {
			throw new Error(
				t("Couldn't read media from the original project. {reason}", {
					reason: describeSaveError(error),
				}),
				{ cause: error },
			);
		}

		if (isCancelled()) {
			revokeTempMediaUrls(sourceMedia);
			return null;
		}

		const completeRequiredIds = verifiedCopyMediaIds(requiredMediaIds, sourceMedia);
		if (!completeRequiredIds) {
			revokeTempMediaUrls(sourceMedia);
			throw new Error(
				t("Couldn't copy all required media files for the restored project."),
			);
		}

		// 2. Stage and verify ALL media into the new project storage BEFORE publishing project metadata.
		let stagedMediaWritten = false;
		let stagePhase: "copy-media" | "save-project" = "copy-media";
		const copiedMediaIds = new Set<string>();
		/** A publication can commit before its receipt fails. Never clear a
		 * destination's media while that project's raw row may still exist. */
		const discardStagedCopy = async (cancelPublished = false): Promise<boolean> => {
			if (stagePhase === "save-project") {
				if (cancelPublished) await storageService.deleteProject({ id: newProjectId }).catch(() => {});
				try {
					if (await storageService.readStoredProject({ id: newProjectId }) !== null) return false;
				} catch {
					return false; // unreadable is not proof the copy was removed
				}
			}
			if (stagedMediaWritten) await storageService.deleteProjectMedia({ projectId: newProjectId }).catch(() => {});
			return true;
		};
		try {
			for (const mediaAsset of sourceMedia) {
				if (isCancelled()) {
					if (stagedMediaWritten) {
						await storageService.deleteProjectMedia({ projectId: newProjectId }).catch(() => {});
					}
					return null;
				}
				stagedMediaWritten = true;
				await storageService.saveMediaAsset({
					projectId: newProjectId,
					mediaAsset,
				});
				copiedMediaIds.add(mediaAsset.id);
			}

			for (const requiredId of completeRequiredIds) {
				if (!copiedMediaIds.has(requiredId)) {
					throw new Error(
						t("Couldn't verify all copied media files for the restored project."),
					);
				}
			}

			const canPublish = !isCancelled() && (!beforePublication || await beforePublication());
			if (!canPublish || isCancelled()) {
				if (stagedMediaWritten) {
					await storageService.deleteProjectMedia({ projectId: newProjectId }).catch(() => {});
				}
				return null;
			}

			// 3. Publish project metadata ONLY after all required media are confirmed stored.
			stagePhase = "save-project";
			await storageService.saveSerializedProject({ serialized: nextSerialized });

			if (isCancelled()) {
				// The copy may have become visible. Remove its document first;
				// if storage refuses or cannot verify that removal, keep bytes.
				if (!(await discardStagedCopy(true))) {
					toast.warning(t("Restored copy may remain; its media was kept."));
				}
				return null;
			}
		} catch (error) {
			await discardStagedCopy();
			if (error instanceof Error && error.message.startsWith("Couldn't verify all copied media")) {
				throw error;
			}
			const template =
				stagePhase === "save-project"
					? "Couldn't save the restored project. {reason}"
					: "Couldn't copy media to the restored project. {reason}";
			throw new Error(
				t(template, {
					reason: describeSaveError(error),
				}),
				{ cause: error },
			);
		} finally {
			revokeTempMediaUrls(sourceMedia);
		}

		this.updateMetadata(deserialized);
		return newProjectId;
	}

	private backupInBackground({
		project,
		reason,
	}: {
		project: TProject;
		reason: "open" | "periodic" | "save";
	}): void {
		const previous = this.lastBackupAt;
		const attempt = Date.now();
		this.lastBackupAt = attempt;
		let serialized: SerializedProject;
		try {
			serialized = storageService.serializeProject({ project });
		} catch {
			return;
		}
		void projectBackups.add({ serialized, reason }).catch((error) => {
			// An incidental version blocked by a short media cleanup can retry
			// from a fresh snapshot on the next autosave, never the stale one.
			if (error instanceof MediaReclamationBusyError && this.lastBackupAt === attempt) this.lastBackupAt = previous;
			console.warn("[recovery] backup failed", error);
		});
	}

	private async reportSaveFailure({
		error,
		journaled,
	}: {
		error: unknown;
		journaled: boolean;
	}): Promise<void> {
		this.saveFailing = true;
		// A full disk fails the write with an «IO error» (UnknownError), not a quota error: the message said only
		// «Couldn't save the project», and promised a recovery copy that sits on the same full disk.
		const isQuota = isStorageQuotaExceededError({ error }) || (await diskLooksFull());
		const title = isQuota
			? "Couldn't save: the disk is full"
			: "Couldn't save the project";
		const description = isQuota
			? "Free up disk space: saving retries by itself. Keep Gaziyav open until it says «Project saved» — your latest edits are not on the disk yet."
			: journaled
				? "Your changes are kept in a recovery copy and saving will retry automatically. You can restore them the next time you open the project."
				: "Keep the window open — saving will retry in a few seconds.";
		toast.error(title, {
			id: SAVE_ERROR_TOAST_ID,
			description,
			duration: 15_000,
		});
	}

	async export({ options }: { options: ExportOptions }): Promise<ExportResult> {
		const project = this.active;
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!project || !scene) return { success: false, error: "No active project" };
		const snapshot = { settings: project.settings, scenes: this.editor.scenes.getScenes() };

		this.exportCancelRequested = false;
		this.exportState = { isExporting: true, progress: 0, result: null };
		this.notify();

		const finish = (result: ExportResult) => {
			this.exportState = { isExporting: false, progress: this.exportState.progress, result };
			this.notify();
			return result;
		};
		// A render keeps its own edit. A different project has different media even when clip ids match.
		const cancelled = () => this.exportCancelRequested || this.active?.metadata.id !== project.metadata.id;
		const stopped: ExportResult = { success: false, cancelled: true };

		try {
			// Keep an authored picture snapshot for a normal marked export. Cutting clips
			// before drawing destroys transition handles and restarts temporal effects/fades.
			// The original range's audio is still the established independent range mix.
			const picture = options.range && !options.mainTrackOnly && !options.elements
				? { tracks: scene.tracks, range: { ...options.range } }
				: undefined;
			const base = options.range
				? planSliceTracksToRange({
						tracks: scene.tracks,
						range: options.range,
						fps: snapshot.settings.fps,
					})
				: scene.tracks;
			const { damagedOriginalsIn, fromCopyNotice, offlineClips, offlineExportError } = await import("@/relink/offline");
			if (cancelled()) return finish(stopped);
			const wanted = options.elements ? new Set(options.elements.ids) : null;
			const offline = offlineClips({ tracks: base, assets: this.editor.media.getAssets(), rendered: true }).filter((clip) => !wanted || wanted.has(clip.elementId));
			if (offline.length) return finish({ success: false, error: offlineExportError(offline) });
			// An editing copy still works if the original is damaged, so let the user know which source is rendered.
			const fromCopy = damagedOriginalsIn(base);
			if (fromCopy.length) toast.warning(fromCopyNotice(fromCopy), { id: "export-from-copy", duration: 12_000 });

			const { prepareLayerClips } = await import("@/montage/export");
			if (cancelled()) return finish(stopped);
			const layerShare = 0.3;
			const layers = await prepareLayerClips({
				base: picture?.tracks ?? base,
				pictureRange: picture?.range,
				options,
				snapshot,
				isCancelled: cancelled,
				onProgress: (progress) => {
					this.exportState = { ...this.exportState, progress: progress * layerShare };
					this.notify();
				},
			});
			if (!layers.ok) return finish(layers.cancelled || cancelled() ? stopped : { success: false, error: layers.error });
			const head = layers.rendered ? layerShare : 0;
			try {
				if (cancelled()) return finish(stopped);
				const result = await this.editor.renderer.exportProject({
					options,
					base,
					picture,
					snapshot,
					onProgress: ({ progress, etaSeconds }) => {
						this.exportState = { ...this.exportState, progress: head + progress * (1 - head), ...(etaSeconds !== undefined ? { etaSeconds } : {}) };
						this.notify();
					},
					onCancel: cancelled,
				});
				return finish(result);
			} finally {
				layers.release();
			}
		} catch (error) {
			return finish(cancelled() ? stopped : { success: false, error: error instanceof Error ? error.message : "Export failed" });
		}
	}

	cancelExport(): void {
		this.exportCancelRequested = true;
	}

	clearExportState(): void {
		this.exportState = { isExporting: false, progress: 0, result: null };
		this.notify();
	}

	getExportState(): ExportState {
		return this.exportState;
	}

	async loadAllProjects(): Promise<void> {
		if (!this.isInitialized) {
			this.isLoading = true;
			this.notify();
		}
		this.projectListFailed = false;

		try {
			await this.ensureStorageMigrations();
			try {
				void storageService.keepStorage();
				// Projects the browser storage lost come back from their copies on the Mac's disk, with one line that says so.
				const restored = await storageService.restoreLostProjects().catch(() => []);
				if (restored.length) {
					toast.info(restored.length === 1 ? t("Restored «{name}» from its copy on disk", { name: restored[0] }) : t("Restored {n} projects from their copies on disk", { n: restored.length }), { duration: 10_000 });
				}
				const metadata = await storageService.loadAllProjectsMetadata();
				this.savedProjects = metadata;
				this.notify();
				// Trash keeps a project 30 days, as in CapCut; after that it goes for good.
				const expired = metadata.filter((project) => trashDaysLeft(project) === 0).map((project) => project.id);
				if (expired.length) void this.deleteProjects({ ids: expired });
				// Cards without a real picture get one in the background (no need to open each project).
				void this.repairThumbnails();
			} catch (error) {
				this.projectListFailed = true;
				console.error("Failed to load projects:", error);
			} finally {
				this.isLoading = false;
				this.isInitialized = true;
				this.notify();
			}
		} catch (error) {
			this.projectListFailed = true;
			console.error("Failed to run migrations:", error);
			this.isLoading = false;
			this.isInitialized = true;
			this.notify();
		}
	}

	async deleteProjects({ ids }: { ids: string[] }): Promise<string[]> {
		const uniqueIds = Array.from(new Set(ids));
		const results = await Promise.allSettled(uniqueIds.map((id) => storageService.deleteProjectWithResult({ id })));
		const deleted = uniqueIds.filter((_, index) => results[index].status === "fulfilled");
		const failures = results.filter((result) => result.status === "rejected");
		const mirrorFailures = results.filter(
			(result) => result.status === "fulfilled" && !result.value.mirrorRemoved,
		);
		if (failures.length > 0) {
			console.error("Failed to delete projects:", failures);
			toast.error(t("Couldn't delete all selected projects."));
		} else if (mirrorFailures.length > 0) {
			toast.warning(t("Project removed. Disk backup deletion will retry automatically."));
		}
		if (!deleted.length) return deleted;
		const removed = new Set(deleted);
		this.savedProjects = this.savedProjects.filter((project) => !removed.has(project.id));
		if (this.active && removed.has(this.active.metadata.id)) this.closeProject();
		else this.notify();
		const media = await Promise.allSettled(deleted.map((projectId) => storageService.deleteProjectMedia({ projectId })));
		if (media.some((result) => result.status === "rejected")) toast.error(t("Some files from deleted projects couldn't be removed."));
		return deleted;
	}

	/** Move to Trash (CapCut): the project leaves the list but can be restored for 30 days. */
	async trashProjects({ ids }: { ids: string[] }): Promise<string[]> {
		const open = this.active?.metadata.id;
		// The open project's last edits are saved first: Restore brings back exactly what was on screen.
		let targets = ids;
		if (open && ids.includes(open) && !(await this.editor.save.flush().catch(() => false))) {
			toast.error(t("Couldn't move to Trash"), { description: t("Save the project's changes and try again.") });
			targets = ids.filter((id) => id !== open);
		}
		const moved = await this.setTrashed({ ids: targets, trashedAt: new Date() });
		if (open && this.active?.metadata.id === open && moved.includes(open)) this.closeProject();
		return moved;
	}

	async restoreProjects({ ids }: { ids: string[] }): Promise<string[]> {
		return this.setTrashed({ ids, trashedAt: undefined });
	}

	/** Projects in Trash, the most recently moved first. */
	getTrashedProjects(): TProjectMetadata[] {
		return this.savedProjects
			.filter((project) => project.trashedAt)
			.sort((a, b) => trashTime(b) - trashTime(a));
	}

	private async setTrashed({ ids, trashedAt }: { ids: string[]; trashedAt: Date | undefined }): Promise<string[]> {
		const uniqueIds = Array.from(new Set(ids));
		const results = await Promise.allSettled(
			uniqueIds.map(async (id) => {
				const result = await storageService.loadProject({ id });
				if (!result) throw new Error(`Project not found: ${id}`);
				// Moving to Trash isn't an edit: «Last modified» stays as it was.
				const { trashedAt: _previous, ...metadata } = result.project.metadata;
				const project: TProject = { ...result.project, metadata: trashedAt ? { ...metadata, trashedAt } : metadata };
				await storageService.saveProject({ project });
				// The open copy carries the mark too, so a save that slips in before closing can't undo it.
				if (this.active?.metadata.id === id) {
					this.active = { ...this.active, metadata: project.metadata };
					this.activeStateRevision++;
					this.bumpProjectActivity(id);
				}
				this.updateMetadata(project);
			}),
		);
		const failed = results.filter((result) => result.status === "rejected");
		if (failed.length) {
			console.error("Failed to move projects:", failed);
			toast.error(trashedAt ? "Couldn't move to Trash" : "Couldn't restore", {
				description: "Refresh the project list and try again.",
			});
		}
		return uniqueIds.filter((_, index) => results[index].status === "fulfilled");
	}

	closeProject(): void {
		const preparedId = this.preparedExitIsCurrent() ? this.preparedExit!.projectId : null;
		this.preparedExit = null;
		this.bumpProjectActivity(this.active?.metadata.id);
		this.loadRevision++;
		this.sessionRevision++;
		this.activeStateRevision++;
		this.active = null;
		this.recoveryEntry = null;
		this.blankDraftId = null;
		this.savedBoards = undefined;
		this.saveFailing = false;
		this.latestSaveFailureProjectId = null;
		this.latestSaveFailureRevision = 0;
		this.editor.command.clear();
		this.editor.save.clearDirty();
		this.notify();

		this.editor.media.clearAllAssets();
		this.editor.scenes.clearScenes();
		releaseUnpinnedCustomLuts();

		if (preparedId) {
			// No live Undo can now restore these IDs. Re-read the actual
			// saved project and retained versions, not the cleared stores.
			const cleaning = purgeRemovedMedia(preparedId).catch(() => {});
			this.closedMediaCleanups.set(preparedId, cleaning);
			void cleaning.finally(() => {
				if (this.closedMediaCleanups.get(preparedId) === cleaning) this.closedMediaCleanups.delete(preparedId);
			});
		}
	}

	async renameProject({
		id,
		name,
	}: {
		id: string;
		name: string;
	}): Promise<void> {
		// Every caller gets the same rule: a blank name keeps the old one (a nameless card, an empty
		// project menu and an export saved as "mp4.mp4" helped nobody).
		const trimmedName = name.trim();
		if (!trimmedName) return;
		// An open project owns its unsaved settings and Canvas. SaveManager serializes the rename with full editor saves.
		const renameOpen = async (active: TProject) => {
			const previous = active.metadata.updatedAt.getTime();
			const time = this.nextMonotonicUpdatedAtMs(active.metadata.id, previous);
			this.active = { ...active, metadata: { ...active.metadata, name: trimmedName, renamed: true, updatedAt: new Date(time) } };
			this.activeStateRevision++;
			this.bumpProjectActivity(active.metadata.id);
			this.notify();
			if (!(await this.editor.save.flush())) throw new Error(t("Couldn't save the project"));
		};
		try {
			if (this.active?.metadata.id === id) {
				await renameOpen(this.active);
				return;
			}
			const project = await storageService.renameProject({ id, name: trimmedName });
			if (!project) {
				toast.error("Project not found", { description: "Refresh the project list and try again." });
				return;
			}
			// The project could have opened while its metadata transaction was in flight.
			if (this.active?.metadata.id === id) await renameOpen(this.active);
			else this.updateMetadata(project);
		} catch (error) {
			console.error("Failed to rename project:", error);
			toast.error("Couldn't rename the project", {
				description: describeSaveError(error),
			});
		}
	}

	async duplicateProjects({ ids }: { ids: string[] }): Promise<string[]> {
		const uniqueIds = Array.from(new Set(ids));
		if (uniqueIds.length === 0) return [];

		try {
			// «Name copy», «Name copy 2»… (as Finder names copies; «(1) Name» read like a list number).
			const getDuplicateBaseName = ({ name }: { name: string }) => {
				const match = name.match(/^(.+?) copy(?: (\d+))?$/);
				const number = match ? (match[2] ? Number.parseInt(match[2], 10) : 1) : null;
				const baseName = match ? match[1] : name;
				return { baseName, number };
			};

			const loadResults = await Promise.all(
				uniqueIds.map(async (projectId) => {
					const result = await storageService.loadProject({ id: projectId });
					return { projectId, project: result?.project ?? null };
				}),
			);

			const missingProjectIds = loadResults
				.filter((result) => !result.project)
				.map((result) => result.projectId);

			if (missingProjectIds.length > 0) {
				toast.error(
					missingProjectIds.length === 1
						? "Project not found"
						: "Some projects could not be found",
					{
						description: "Refresh the project list and try again.",
					},
				);
				throw new Error(`Projects not found: ${missingProjectIds.join(", ")}`);
			}

			const projectsToDuplicate = loadResults.flatMap((result) =>
				result.project ? [result.project] : [],
			);

			const maxNumberByBaseName = new Map<string, number>();

			for (const project of this.savedProjects) {
				const { baseName, number } = getDuplicateBaseName({
					name: project.name,
				});

				if (number === null) continue;

				const currentMax = maxNumberByBaseName.get(baseName);
				if (currentMax === undefined || number > currentMax) {
					maxNumberByBaseName.set(baseName, number);
				}
			}

			const nextNumberByBaseName = new Map<string, number>();
			for (const [baseName, maxNumber] of maxNumberByBaseName) {
				nextNumberByBaseName.set(baseName, maxNumber + 1);
			}

			const duplicationPlans = projectsToDuplicate.map((project) => {
				const { baseName } = getDuplicateBaseName({
					name: project.metadata.name,
				});
				const nextNumber = nextNumberByBaseName.get(baseName) ?? 1;
				nextNumberByBaseName.set(baseName, nextNumber + 1);

				const newProjectId = generateUUID();
				const newProject: TProject = {
					...project,
					...(project.boards && { boards: boardsForProjectCopy(project.boards) }),
					metadata: {
						...project.metadata,
						id: newProjectId,
						name: nextNumber === 1 ? `${baseName} copy` : `${baseName} copy ${nextNumber}`,
						createdAt: new Date(),
						updatedAt: new Date(),
					},
				};

				return {
					newProjectId,
					newProject,
					sourceProjectId: project.metadata.id,
				};
			});

			// Stage media first, before exposing a new project card. Settle
			// every accepted write (including late successes) before rolling
			// back any of these freshly allocated destinations.
			const staged = new Set<string>();
			const copied = await Promise.allSettled(
				duplicationPlans.map(async ({ sourceProjectId, newProjectId, newProject }) => {
					// Copy the saved edit, not the source's live Undo journal or old
					// checkpoints. Do not flush/remove data from the original project.
					// File reads can omit individual failures. Read the actual saved
					// inventory separately so a healthy timeline cannot mask a
					// missing, currently visible unplaced Media Pool item.
					const inventory = await storageService.listProjectMediaMetadata({ projectId: sourceProjectId });
					const sourceMediaAssets = await storageService.loadAllMediaAssets({ projectId: sourceProjectId });
					try {
						const copying = mediaForProjectDuplicate(sourceProjectId, newProject, sourceMediaAssets);
						// A storage read may omit one failed asset while returning
						// the rest. Do not publish a successful duplicate whose
						// actual timeline or active Canvas source is offline.
						const required = collectReferencedMediaIds(storageService.serializeProject({ project: newProject }));
						for (const row of inventory) {
							// Historical-only/removed media and invisible optional
							// derivatives keep their previous copy semantics.
							if (isMediaPoolAsset(row) && !isHeldForRemoval(sourceProjectId, row.id)) required.add(row.id);
						}
						if (!verifiedCopyMediaIds(required, copying)) {
							throw new IncompleteDuplicateMediaError(t("Couldn't copy required media. Retry or relink the missing files."));
						}
						if (copying.length) staged.add(newProjectId);
						const writes = await Promise.allSettled(copying.map((mediaAsset) =>
							storageService.saveMediaAsset({ projectId: newProjectId, mediaAsset }),
						));
						const failure = writes.find(result => result.status === "rejected");
						if (failure?.status === "rejected") throw failure.reason;
					} finally {
						revokeTempMediaUrls(sourceMediaAssets);
					}
				}),
			);
			const copyFailure = copied.find(result => result.status === "rejected");
			if (copyFailure?.status === "rejected") {
				// No destination metadata has been published yet; only these
				// new UUIDs can be reclaimed, never any source project.
				await Promise.allSettled([...staged].map(projectId => storageService.deleteProjectMedia({ projectId })));
				throw copyFailure.reason;
			}

			const published = new Set<string>();
			const publications = await Promise.allSettled(duplicationPlans.map(async plan => {
				await storageService.saveProject({ project: plan.newProject });
				published.add(plan.newProjectId);
				// Copy dependent tool drafts only after the project is complete.
				if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("gz:project-duplicated", {
					detail: { from: plan.sourceProjectId, to: plan.newProjectId },
				}));
				this.updateMetadata(plan.newProject);
			}));
			const publicationFailure = publications.find(result => result.status === "rejected");
			if (publicationFailure?.status === "rejected") {
				// A backend may fail after actually writing a project record.
				// Keep completed copies, and fail closed when the raw row cannot
				// be checked. Only reclaim media of an absent new destination.
				await Promise.allSettled([...staged].filter(id => !published.has(id)).map(async id => {
					if (await storageService.readStoredProject({ id }) === null) {
						await storageService.deleteProjectMedia({ projectId: id });
					}
				}));
				throw publicationFailure.reason;
			}

			return duplicationPlans.map((plan) => plan.newProjectId);
		} catch (error) {
			console.error("Failed to duplicate projects:", error);
			toast.error("Couldn't duplicate the project", {
				description: error instanceof IncompleteDuplicateMediaError ? error.message : describeSaveError(error),
			});
			throw error;
		}
	}

	async updateSettings({
		settings,
		pushHistory = true,
	}: {
		settings: Partial<TProjectSettings>;
		pushHistory?: boolean;
	}): Promise<void> {
		if (!this.active) return;

		const command = new UpdateProjectSettingsCommand(settings, {
			projectId: this.active.metadata.id,
		});
		if (pushHistory) {
			this.editor.command.execute({ command });
			return;
		}

		command.execute();
	}

	ratchetFpsForImportedMedia({
		importedAssets,
	}: {
		importedAssets: Array<Pick<MediaAsset, "type" | "fps">>;
	}): import("opencut-wasm").FrameRate | null {
		if (!this.active) return null;

		const nextFps = getRaisedProjectFpsForImportedMedia({
			currentFps: this.active.settings.fps,
			importedAssets,
		});
		if (nextFps === null) return null;

		new UpdateProjectSettingsCommand(
			{ fps: nextFps },
			{ projectId: this.active.metadata.id },
		).execute();
		return nextFps;
	}

	async updateThumbnail({ thumbnail }: { thumbnail: string }): Promise<void> {
		if (!this.active) return;

		const updatedProject: TProject = {
			...this.active,
			metadata: { ...this.active.metadata, thumbnail, thumbnailAt: new Date() },
		};
		this.active = updatedProject;
		this.activeStateRevision++;
		this.bumpProjectActivity(updatedProject.metadata.id);
		this.notify();
		this.updateMetadata(updatedProject);
		this.editor.save.markDirty();
	}

	/** Before the window closes (the app quit from the editor, no exit step): the card shows the timeline as it is now.
	 * A slow first frame gives up within the time and is left to repairThumbnails on the next visit home. */
	async refreshCard({ within }: { within: number }): Promise<void> {
		if (!this.active || !cardIsOld(this.active.metadata)) return;
		await Promise.race([this.updateThumbnailFromTimeline().catch(() => false), new Promise((done) => setTimeout(done, within))]);
	}

	/** Empty on screen and nothing stored for it either (media that could not be read back is still the user's). */
	private async isActiveEmptyForSure(): Promise<boolean> {
		if (!this.active || !this.isActiveEmpty()) return false;
		const stored = await storageService.hasStoredMedia({ projectId: this.active.metadata.id }).catch(() => true);
		return !stored && this.isActiveEmpty();
	}

	/** Discard only an untouched blank draft created in this editor session. */
	async discardIfEmpty(): Promise<boolean> {
		const id = this.active?.metadata.id;
		if (!id || this.blankDraftId !== id) return false;
		const flushCanvas = () => {
			const nodes = useNodesStore.getState();
			return nodes.projectId !== id || nodes.flushSave();
		};
		// The Canvas debounce may not yet have published its document. Check again after the disk lookup.
		if (!flushCanvas() || !(await this.isActiveEmptyForSure()) || this.active?.metadata.id !== id || this.blankDraftId !== id) return false;
		if (!flushCanvas() || !this.isActiveEmpty()) return false;
		this.discarded.add(id);
		await this.deleteProjects({ ids: [id] }).catch(() => {});
		return true;
	}

	private preparedExitIsCurrent(): boolean {
		const ready = this.preparedExit;
		return !!ready && this.active?.metadata.id === ready.projectId &&
			this.sessionRevision === ready.session && this.activeStateRevision === ready.edit &&
			this.editor.command.getRevision() === ready.command &&
			!this.editor.save.getIsDirty() && !this.editor.save.hasViewPending();
	}

	/** Manual Home/Back entrypoint: a new edit or switched session between
	 * preparation and close must keep the editor open, not discard the edit. */
	async exitProject(): Promise<boolean> {
		if (!(await this.prepareExit())) return false;
		if (this.active && !this.preparedExitIsCurrent()) return false;
		this.closeProject();
		return true;
	}

	async prepareExit(): Promise<boolean> {
		this.preparedExit = null;
		const id = this.active?.metadata.id;
		const session = this.sessionRevision;
		if (!id || await this.discardIfEmpty()) return true;
		const stillHere = () => this.active?.metadata.id === id && this.sessionRevision === session;
		if (!stillHere()) return false;

		const save = this.editor.save;
		await flushPendingMediaWrites(id).catch(() => {});
		if (!stillHere() || !(await save.flush())) return false;
		await flushPendingDiskCopy(id);

		if (!stillHere()) return false;
		await this.refreshCard({ within: 600 });
		if (!stillHere()) return false;
		if ((save.getIsDirty() || save.hasViewPending()) && !(await save.flush())) return false;
		await flushPendingMediaWrites(id).catch(() => {});
		await flushPendingDiskCopy(id);
		if (!stillHere()) return false;
		// An ordinary command, including Undo, may arrive during the final
		// media or mirror wait. Save that accepted edit too; if it keeps
		// changing, let the editor remain open rather than discard it.
		if (save.getIsDirty() || save.hasViewPending()) {
			if (!(await save.flush()) || !stillHere()) return false;
			await flushPendingMediaWrites(id).catch(() => {});
			await flushPendingDiskCopy(id);
		}
		if (!stillHere() || save.getIsDirty() || save.hasViewPending()) return false;
		this.preparedExit = { projectId: id, session, edit: this.activeStateRevision, command: this.editor.command.getRevision() };
		return true;
	}

	getFilteredAndSortedProjects({
		searchQuery,
		sortOption,
	}: {
		searchQuery: string;
		sortOption: TProjectSortOption;
	}): TProjectMetadata[] {
		const filteredProjects = this.savedProjects.filter(
			(project) => !project.trashedAt && project.name.toLowerCase().includes(searchQuery.toLowerCase()),
		);

		const [key, order] = sortOption.split("-") as [
			TProjectSortKey,
			"asc" | "desc",
		];

		const sortedProjects = [...filteredProjects].sort((a, b) => {
			// Names sort the way people read them: "alpha" between "Alpha" and "Bravo", not after every
			// capitalised name (a raw UTF-16 compare put all lower-case names last).
			if (key === "name") {
				const byName = compareProjectNames({ a: a.name, b: b.name });
				return order === "asc" ? byName : -byName;
			}

			const aValue = a[key];
			const bValue = b[key];

			if (order === "asc") {
				if (aValue < bValue) return -1;
				if (aValue > bValue) return 1;
				return 0;
			}
			if (aValue > bValue) return -1;
			if (aValue < bValue) return 1;
			return 0;
		});

		return sortedProjects;
	}

	isInvalidProjectId({ id }: { id: string }): boolean {
		return this.invalidProjectIds.has(id);
	}

	markProjectIdAsInvalid({ id }: { id: string }): void {
		this.invalidProjectIds.add(id);
		this.notify();
	}

	clearInvalidProjectIds(): void {
		this.invalidProjectIds.clear();
		this.notify();
	}

	getActive(): TProject {
		if (!this.active) {
			throw new Error("No active project");
		}
		return this.active;
	}

	/**
	 * for agents:
	 * in most cases, the project is guaranteed to be active, in which getActive() should be used instead.
	 * for very rare cases, this function may be used.
	 */
	getActiveOrNull(): TProject | null {
		return this.active;
	}

	getTimelineViewState(): TTimelineViewState {
		return this.active?.timelineViewState ?? DEFAULTS.timeline.viewState;
	}

	/**
	 * Zoom / scroll / playhead of the timeline, saved with the project. Only the timeline reads it (when it
	 * mounts), so this does not notify: every zoom step and scroll save used to re-render everything that
	 * watches the project (the editor root, header, export button...).
	 */
	setTimelineViewState({ viewState }: { viewState: TTimelineViewState }): void {
		if (!this.active) return;
		const current = this.active.timelineViewState;
		if (
			current &&
			viewState &&
			current.zoomLevel === viewState.zoomLevel &&
			current.scrollLeft === viewState.scrollLeft &&
			current.playheadTime === viewState.playheadTime
		) {
			return;
		}
		this.active = {
			...this.active,
			timelineViewState: viewState ?? undefined,
		};
		// perf, 13.11: not a save of its own (each scroll, zoom and play rewrote the whole project): it goes with the next one
		this.editor.save.markViewDirty();
	}

	getSavedProjects(): TProjectMetadata[] {
		return this.savedProjects;
	}

	getIsLoading(): boolean {
		return this.isLoading;
	}

	getIsInitialized(): boolean {
		return this.isInitialized;
	}

	getProjectListFailed(): boolean {
		return this.projectListFailed;
	}

	getMigrationState(): MigrationState {
		return this.migrationState;
	}

	setActiveProject({ project }: { project: TProject }): void {
		const previousId = this.active?.metadata.id ?? null;
		const nextId = project.metadata.id;
		const switchedSession = previousId === null || previousId !== nextId;
		if (switchedSession) {
			this.bumpProjectActivity(previousId);
			this.loadRevision++;
			this.sessionRevision++;
			if (previousId !== null) {
				releaseUnpinnedCustomLuts();
			}
			if (this.recoveryEntry && this.recoveryEntry.projectId !== nextId) {
				this.recoveryEntry = null;
			}
		}
		this.activeStateRevision++;
		this.bumpProjectActivity(nextId);
		if (this.blankDraftId !== nextId) this.blankDraftId = null;
		this.active = project;
		this.notify();
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private repairingThumbnails = false;

	/** Projects saved with no picture, a black one or one older than their last change get the picture of their timeline's first clip, one at a time. */
	async repairThumbnails(): Promise<void> {
		if (this.repairingThumbnails || typeof window === "undefined") return;
		this.repairingThumbnails = true;
		try {
			for (const meta of [...this.savedProjects].slice(0, 60)) {
				const needsPicture = !meta.thumbnail || (await isBlackImage(meta.thumbnail));
				// Left by quitting from the editor or a crash: the card still shows what was there before (user, 06.11 and 07.11).
				if (!needsPicture && !cardIsOld(meta)) continue;
				// The project just left without its exit step (browser Back, a swipe): its timeline is still loaded, so its
				// card gets the timeline's own first frame now, as a normal exit gives it (blind test 05.11: no picture
				// until a restart).
				if (meta.id === this.active?.metadata.id) {
					if (await this.updateThumbnailFromTimeline().catch(() => false)) await this.saveCurrentProject().catch(() => {});
					continue;
				}
				const assets = await storageService.loadAllMediaAssets({ projectId: meta.id }).catch(() => null);
				if (!assets?.length) continue;
				const loaded = await storageService.loadProject({ id: meta.id }).catch(() => null);
				if (!loaded) continue;
				const scene = loaded.project.scenes.find((s) => s.id === loaded.project.currentSceneId) ?? loaded.project.scenes[0];
				const fromClip = scene ? firstClipPicture({ tracks: scene.tracks, assets }) : undefined;
				const firstMedia = assets.find((a) => (a.type === "video" || a.type === "image") && a.thumbnailUrl)?.thumbnailUrl;
				const picture = fromClip ?? (needsPicture ? firstMedia : meta.thumbnail);
				if (!picture) continue;
				// Opened while this one was reading: the open project saves its own card.
				if (meta.id === this.active?.metadata.id) continue;
				const thumbnailAt = new Date();
				if (!(await storageService.repairProjectThumbnail({ id: meta.id, thumbnail: picture, thumbnailAt, basedOn: loaded.project.metadata }))) continue;
				this.savedProjects = this.savedProjects.map((p) => (p.id === meta.id ? { ...p, thumbnail: picture, thumbnailAt } : p));
				this.notify();
			}
		} catch (error) {
			console.error("Thumbnail repair stopped:", error);
		} finally {
			this.repairingThumbnails = false;
		}
	}

	private async updateThumbnailFromTimeline(): Promise<boolean> {
		if (!this.active) return false;
		const projectId = this.active.metadata.id;
		const activeScene = this.editor.scenes.getActiveScene();

		const tracks = activeScene.tracks;
		const mediaAssets = this.editor.media.getAssets();
		const duration = this.editor.timeline.getTotalDuration();
		const { canvasSize, background } = this.active.settings;

		const scene = buildScene({
			tracks,
			mediaAssets,
			duration: duration || 1,
			canvasSize,
			background,
		});

		const renderer = new CanvasRenderer({
			width: canvasSize.width,
			height: canvasSize.height,
			fps: this.active.settings.fps,
			// A card may seek to the start of a clip while the live preview is playing elsewhere.
			// Never borrow its active decoder or leave the card's own input open after finishing.
			videoCache: new VideoCache({ prefetch: false }),
		});

		const tempCanvas = document.createElement("canvas");
		tempCanvas.width = canvasSize.width;
		tempCanvas.height = canvasSize.height;

		// The card shows the first frame of the timeline; a black one (fade-in, AI intro, not decoded yet)
		// falls through to later moments.
		const total = Math.max(0, Number(duration) || 0);
		const moments = [0, total * 0.25, total * 0.5].filter((t, i, all) => all.indexOf(t) === i);
		let picked = false;
		try {
			for (const time of moments) {
				const rendered = await renderer.renderToCanvas({ node: scene, time: time as typeof duration, targetCanvas: tempCanvas });
				if (rendered && !isMostlyBlack(tempCanvas)) {
					picked = true;
					break;
				}
			}
		} finally {
			renderer.videoCache.clearAll();
		}

		// Small and light: the projects page shows ~240 px cards.
		const scale = Math.min(1, 480 / Math.max(canvasSize.width, canvasSize.height));
		const small = document.createElement("canvas");
		small.width = Math.max(1, Math.round(canvasSize.width * scale));
		small.height = Math.max(1, Math.round(canvasSize.height * scale));
		small.getContext("2d")?.drawImage(tempCanvas, 0, 0, small.width, small.height);
		let thumbnailDataUrl = picked ? small.toDataURL("image/jpeg", 0.82) : "";
		// Still nothing visible: the picture of the first clip, then the first in the project's media, is better than a black card.
		if (!thumbnailDataUrl) {
			thumbnailDataUrl =
				firstClipPicture({ tracks, assets: mediaAssets }) ??
				mediaAssets.find((a) => (a.type === "video" || a.type === "image") && a.thumbnailUrl)?.thumbnailUrl ??
				"";
		}
		if (!thumbnailDataUrl || this.active?.metadata.id !== projectId || this.editor.scenes.getActiveSceneOrNull()?.id !== activeScene.id) return false;

		await this.updateThumbnail({ thumbnail: thumbnailDataUrl });
		return true;
	}

	private updateMetadata(project: TProject): void {
		const index = this.savedProjects.findIndex(
			(p) => p.id === project.metadata.id,
		);

		if (index !== -1) {
			this.savedProjects = this.savedProjects.with(index, project.metadata);
		} else {
			this.savedProjects = [project.metadata, ...this.savedProjects];
		}

		this.notify();
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}

/** Project names in reading order: case and accents don't split the list, "Video 2" comes before "Video 10". */
export function compareProjectNames({ a, b }: { a: string; b: string }): number {
	const byBase = a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
	// Names equal but for case ("alpha" / "Alpha") still get one fixed order.
	return byBase !== 0 ? byBase : a.localeCompare(b, undefined, { numeric: true });
}

/** Next to nothing left for the app on its disk (the estimate the import checks too). */
async function diskLooksFull(): Promise<boolean> {
	const status = await readStorageQuotaStatus().catch(() => null);
	return !!status && status.headroomBytes !== null && status.headroomBytes < 64 * 1024 * 1024;
}

function describeSaveError(error: unknown): string {
	if (isStorageQuotaExceededError({ error })) {
		return "The disk is full. Free up some space and try again.";
	}
	return "Please try again. If it keeps failing, restart the app.";
}

class IncompleteDuplicateMediaError extends Error {}

function collectReferencedMediaIds(snapshot: SerializedProject): Set<string> {
	const ids = new Set<string>();
	for (const scene of snapshot.scenes ?? []) {
		const tracks = scene?.tracks;
		if (!tracks) continue;
		const allTracks = [tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])];
		for (const track of allTracks) {
			if (!track?.elements) continue;
			for (const element of track.elements) {
				if (!element || typeof element !== "object") continue;
				if (isGapClip(element as never)) continue;
				if (
					"mediaId" in element &&
					typeof element.mediaId === "string" &&
					element.mediaId.trim().length > 0
				) {
					ids.add(element.mediaId);
				}
			}
		}
	}
	// An active picked input on the saved Canvas is a real media
	// reference even if the file is not used by any timeline clip.
	// Use the Canvas's own validation/effective-output rules. Dormant
	// picks on Generate, text/span outputs, malformed legacy nodes and
	// optional historical takes do not become new mandatory dependencies.
	const boards = validateBoards(snapshot.boards);
	for (const board of boards?.list ?? []) {
		for (const node of board.nodes) {
			const input = immediateOutput(board, node.id)?.mediaId;
			if (typeof input === "string" && input.trim().length) ids.add(input);
		}
	}
	return ids;
}

/** A required editing preview is not an independent complete copy if its
 * explicitly selected camera file failed to load or belongs to another
 * asset. Preserve that authoritative source for both copy operations. Old
 * reverse-only metadata and direct sources keep their existing semantics. */
function verifiedCopyMediaIds(required: ReadonlySet<string>, assets: readonly MediaAsset[]): Set<string> | null {
	const byId = new Map(assets.map(asset => [asset.id, asset]));
	const complete = new Set(required);
	for (const id of required) {
		const asset = byId.get(id);
		if (!asset) return null;
		if (asset.editingOriginalId) {
			const original = byId.get(asset.editingOriginalId);
			if (!original || original.editingOriginalOf !== asset.id) return null;
			complete.add(original.id);
		}
	}
	return complete;
}

/** A duplicate gets the latest saved cut and its media pool, not files
 * held only by the source's Undo or version history. A held file still
 * referenced by the saved snapshot (e.g. an edit not saved yet) and its
 * original/derived dependencies must travel with the duplicate. */
function mediaForProjectDuplicate(projectId: string, project: TProject, assets: readonly MediaAsset[]): MediaAsset[] {
	const copying = mediaIdsIn([project.scenes, project.boards]);
	const byId = new Map(assets.map(asset => [asset.id, asset]));
	const reverse = new Map<string, string[]>();
	for (const asset of assets) {
		if (!isHeldForRemoval(projectId, asset.id)) copying.add(asset.id);
		if (asset.editingOriginalOf) {
			let ids = reverse.get(asset.editingOriginalOf);
			if (!ids) reverse.set(asset.editingOriginalOf, ids = []);
			ids.push(asset.id);
		}
	}
	// A Set iterator visits IDs added by transitive traversal.
	for (const id of copying) {
		const asset = byId.get(id);
		if (!asset) continue;
		for (const dependency of mediaDependencies(asset)) copying.add(dependency);
		if (asset.editingOriginalId === undefined) {
			for (const originalId of reverse.get(id) ?? []) copying.add(originalId);
		} else if (asset.editingOriginalId) copying.add(asset.editingOriginalId);
	}
	return assets.filter(asset => copying.has(asset.id));
}

function revokeTempMediaUrls(assets: readonly MediaAsset[]): void {
	if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
	for (const asset of assets) {
		if (asset.url?.startsWith("blob:")) {
			try {
				URL.revokeObjectURL(asset.url);
			} catch {}
		}
	}
}

/** True when a canvas shows (almost) nothing: a black or empty frame. */
function isMostlyBlack(canvas: HTMLCanvasElement): boolean {
	const probe = document.createElement("canvas");
	probe.width = 24;
	probe.height = 24;
	const ctx = probe.getContext("2d", { willReadFrequently: true });
	if (!ctx) return false;
	ctx.drawImage(canvas, 0, 0, 24, 24);
	const data = ctx.getImageData(0, 0, 24, 24).data;
	let lit = 0;
	for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 60 && data[i + 3] > 0) lit++;
	return lit < 24 * 24 * 0.04;
}

/** True when an image (data URL) is (almost) black — an old first-frame thumbnail. */
function isBlackImage(src: string): Promise<boolean> {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => {
			const c = document.createElement("canvas");
			c.width = 16;
			c.height = 16;
			const ctx = c.getContext("2d", { willReadFrequently: true });
			if (!ctx) return resolve(false);
			ctx.drawImage(img, 0, 0, 16, 16);
			const d = ctx.getImageData(0, 0, 16, 16).data;
			let lit = 0;
			for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60 && d[i + 3] > 0) lit++;
			resolve(lit < 16 * 16 * 0.04);
		};
		img.onerror = () => resolve(true);
		img.src = src;
	});
}

/**
 * The committed tracks with the words of the titles being typed in `preview` (only a text clip's `content` is taken
 * from it: a drag or a slider in progress is not an edit yet). Null when no title's words differ.
 */
export function withTypedText({ committed, preview }: { committed: SceneTracks; preview: SceneTracks }): SceneTracks | null {
	const typed = new Map<string, unknown>();
	for (const track of [preview.main, ...preview.overlay, ...preview.audio]) {
		for (const element of track.elements as TimelineElement[]) {
			if (element.type === "text") typed.set(element.id, element.params?.content);
		}
	}
	let changed = false;
	const apply = <T extends { elements: readonly unknown[] }>(track: T): T => {
		let own = false;
		const elements = (track.elements as TimelineElement[]).map((element) => {
			if (element.type !== "text" || !typed.has(element.id)) return element;
			const content = typed.get(element.id);
			if (typeof content !== "string" || content === element.params?.content) return element;
			own = true;
			return { ...element, params: { ...element.params, content } };
		});
		if (!own) return track;
		changed = true;
		return { ...track, elements } as T;
	};
	const tracks: SceneTracks = { ...committed, main: apply(committed.main), overlay: committed.overlay.map(apply), audio: committed.audio.map(apply) };
	return changed ? tracks : null;
}

function hasTimelineItems(scenes: TProject["scenes"]): boolean {
	return scenes.some(({ tracks }) => [tracks.main, ...tracks.overlay, ...tracks.audio].some((track) => track && track.elements.length > 0));
}

const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A named project, custom service choices, or Canvas work give an otherwise empty project something to keep. */
function keepProjectWithoutClips(project: TProject): boolean {
	const boards = project.boards?.list;
	const hasBoardWork = Array.isArray(boards) && (boards.length > 1 || boards.some((board) => board && (
		(typeof board.name === "string" && board.name !== "Board 1") || board.nodes?.length > 0 || board.edges?.length > 0
	)));
	return !!project.metadata.renamed || Object.keys(project.settings?.defaults ?? {}).length > 0 || hasBoardWork;
}

/** When a project went to Trash, in ms; 0 for a missing or damaged date (it sorts last). */
function trashTime(project: Pick<TProjectMetadata, "trashedAt">): number {
	const time = project.trashedAt instanceof Date ? project.trashedAt.getTime() : Number.NaN;
	return Number.isFinite(time) ? time : 0;
}

/** Whole days a project in Trash has left (0 = due for deletion); null when it isn't in Trash. */
export function trashDaysLeft(project: Pick<TProjectMetadata, "trashedAt">, now = Date.now()): number | null {
	if (!project.trashedAt) return null;
	const trashedAt = project.trashedAt instanceof Date ? project.trashedAt.getTime() : Number.NaN;
	// A damaged date must not turn the badge (and the 30-day cleanup) into NaN: the project stays, visibly in Trash.
	if (!Number.isFinite(trashedAt) || !Number.isFinite(now)) return null;
	return Math.max(0, Math.ceil((trashedAt + TRASH_DAYS * DAY_MS - now) / DAY_MS));
}

/** A project whose frame rate is damaged (0, negative, not a number) plays, shows and exports at 30 fps — the same rate
 * everywhere instead of the preview guessing one and the export another; the next save keeps it. */
export function withValidFps(project: TProject): TProject {
	const fps = project.settings?.fps;
	const ok = !!fps && Number.isInteger(fps.numerator) && Number.isInteger(fps.denominator) && fps.numerator > 0 && fps.denominator > 0;
	return ok ? project : { ...project, settings: { ...project.settings, fps: DEFAULT_FPS } };
}

/** Settings → Edit → Frame rate: what a new project starts with (30 fps unless chosen). */
function newProjectFps() {
	const fps = appPrefs().projectFps;
	return Number.isInteger(fps) && fps > 0 && fps !== DEFAULT_FPS.numerator ? { numerator: fps, denominator: 1 } : DEFAULT_FPS;
}

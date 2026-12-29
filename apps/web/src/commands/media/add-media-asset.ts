import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import { generateUUID } from "@/utils/id";
import { storageService } from "@/services/storage/service";
import type { FrameRate } from "opencut-wasm";
import { hasMediaId } from "@/timeline/element-utils";
import {
	frameRateToFloat,
	frameRatesEqual,
	getHighestImportedVideoFps,
	getRaisedProjectFpsForImportedMedia,
} from "@/fps/utils";
import {
	getProjectSettingsGenerations,
	restoreProjectFpsGeneration,
	UpdateProjectSettingsCommand,
} from "@/commands/project/update-project-settings";
import { trackStore } from "@/media/store-tracker";
import { holdOutOfUseMedia, reclaimUndoneMedia, unholdMediaInUse } from "./remove-media-asset";
import { dropOrphanTransitions } from "@/timeline/orphan-transitions";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import type { TProject } from "@/project/types";

export interface AffectedMediaReference {
	sceneId: string;
	trackId: string;
	elementId: string;
}

export type MediaImportFailureKind = "quota" | "io" | "cancelled";

export interface FailedMediaImportNotice {
	projectId: string;
	sceneId: string | null;
	assetId: string;
	assetName: string;
	generation: number;
	kind: MediaImportFailureKind;
	error: unknown;
	affectedReferences: AffectedMediaReference[];
	retry: () => Promise<boolean>;
}

interface AssetLedgerEntry {
	projectId: string;
	assetId: string;
	generation: number;
	desired: "present" | "absent";
	inFlightCount: number;
	chain: Promise<void>;
	knownOriginalIds: Set<string>;
}

const assetLedgers = new Map<string, AssetLedgerEntry>();
const failedImports = new Map<string, FailedMediaImportNotice[]>();

function ledgerKey(projectId: string, assetId: string): string {
	return `${projectId}\u0000${assetId}`;
}

function getOrCreateLedger(projectId: string, assetId: string): AssetLedgerEntry {
	const key = ledgerKey(projectId, assetId);
	let entry = assetLedgers.get(key);
	if (!entry) {
		entry = {
			projectId,
			assetId,
			generation: 0,
			desired: "absent",
			inFlightCount: 0,
			chain: Promise.resolve(),
			knownOriginalIds: new Set<string>(),
		};
		assetLedgers.set(key, entry);
	}
	return entry;
}

export async function flushPendingMediaWrites(projectId?: string): Promise<void> {
	for (;;) {
		const entries = [...assetLedgers.values()].filter(
			(entry) => projectId === undefined || entry.projectId === projectId,
		);
		const chains = entries.map((entry) => entry.chain);
		await Promise.allSettled(chains);
		// Undo/Redo may append work while a Retry is settling. Drain that work too.
		const current = [...assetLedgers.values()].filter(
			(entry) => projectId === undefined || entry.projectId === projectId,
		);
		if (current.length === entries.length && entries.every(
			(entry, index) => entry.inFlightCount === 0 && entry.chain === chains[index],
		)) return;
	}
}

export function getFailedMediaImports(projectId?: string): ReadonlyArray<FailedMediaImportNotice> {
	if (projectId !== undefined) {
		return [...(failedImports.get(projectId) ?? [])];
	}
	return [...failedImports.values()].flat();
}

export function clearFailedMediaImports(projectId?: string): void {
	if (projectId !== undefined) {
		failedImports.delete(projectId);
		return;
	}
	failedImports.clear();
}

export function resetMediaWriteLedgers(): void {
	assetLedgers.clear();
	failedImports.clear();
}

function recordFailedImport(notice: FailedMediaImportNotice): void {
	const list = failedImports.get(notice.projectId) ?? [];
	const filtered = list.filter((item) => item.assetId !== notice.assetId);
	filtered.push(notice);
	failedImports.set(notice.projectId, filtered);
}

function clearFailedImport(projectId: string, assetId: string): void {
	const list = failedImports.get(projectId);
	if (!list) return;
	const filtered = list.filter((item) => item.assetId !== assetId);
	if (filtered.length === 0) {
		failedImports.delete(projectId);
	} else {
		failedImports.set(projectId, filtered);
	}
}

function isCancellationError(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const candidate = error as { name?: unknown; code?: unknown; cancelled?: unknown; aborted?: unknown };
	return (
		candidate.cancelled === true ||
		candidate.aborted === true ||
		candidate.name === "AbortError" ||
		candidate.code === "ABORT_ERR"
	);
}

function stripAssetFromScenes(
	scenes: readonly TScene[],
	assetId: string,
): { scenes: TScene[]; affectedReferences: AffectedMediaReference[]; changed: boolean } {
	const affectedReferences: AffectedMediaReference[] = [];
	let changed = false;

	const filterTrack = <T extends TimelineTrack>(sceneId: string, track: T): T => {
		let trackChanged = false;
		const kept = (track.elements as TimelineElement[]).filter((element) => {
			if (hasMediaId(element) && element.mediaId === assetId) {
				affectedReferences.push({
					sceneId,
					trackId: track.id,
					elementId: element.id,
				});
				trackChanged = true;
				return false;
			}
			return true;
		});
		if (!trackChanged) return track;
		changed = true;
		return { ...track, elements: kept } as T;
	};

	const nextScenes = scenes.map((scene) => {
		const prevChanged = changed;
		const nextTracks: SceneTracks = dropOrphanTransitions({
			overlay: scene.tracks.overlay.map((t) => filterTrack(scene.id, t)),
			main: filterTrack(scene.id, scene.tracks.main),
			audio: scene.tracks.audio.map((t) => filterTrack(scene.id, t)),
		});
		if (!changed && nextTracks === scene.tracks) return scene;
		if (changed === prevChanged && nextTracks === scene.tracks) return scene;
		return {
			...scene,
			tracks: nextTracks,
		};
	});

	return {
		scenes: changed ? nextScenes : [...scenes],
		affectedReferences,
		changed,
	};
}

interface FpsRatchetSnapshot {
	previousFps: FrameRate;
	appliedFps: FrameRate;
	previousGen: number;
	appliedGen: number;
}

export class AddMediaAssetCommand extends Command {
	private readonly assetId: string;
	private readonly projectId: string;
	private sceneId: string | null;
	private readonly asset: Omit<MediaAsset, "id">;
	/** The user's file behind an editing copy (a pasted 4K HEVC): kept beside it for the export, as an import does. */
	private readonly editingOriginal?: File;
	private readonly skipFpsRatchet: boolean;
	private resolvedProjectFps: FrameRate | null = null;
	private fpsRatchet: FpsRatchetSnapshot | null = null;

	constructor({
		projectId,
		sceneId,
		asset,
		skipFpsRatchet = false,
	}: {
		projectId: string;
		sceneId?: string | null;
		asset: Omit<MediaAsset, "id"> & { editingOriginal?: File };
		skipFpsRatchet?: boolean;
	}) {
		super();
		const { editingOriginal, ...rest } = asset;
		this.projectId = projectId;
		this.sceneId = sceneId ?? null;
		this.asset = rest;
		this.editingOriginal = editingOriginal;
		this.skipFpsRatchet = skipFpsRatchet;
		this.assetId = generateUUID();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActiveOrNull();
		const isOwningProjectActive = activeProject?.metadata.id === this.projectId;
		if (this.sceneId === null && isOwningProjectActive) {
			this.sceneId = editor.scenes.getActiveSceneOrNull()?.id ?? null;
		}

		const ledger = getOrCreateLedger(this.projectId, this.assetId);
		const execGen = ++ledger.generation;
		ledger.desired = "present";
		unholdMediaInUse(this.projectId, [this.assetId]);
		clearFailedImport(this.projectId, this.assetId);
		const owningSession = isOwningProjectActive ? editor.project.getSessionRevision() : null;
		const owningMediaSession = isOwningProjectActive ? editor.media.getSessionToken() : null;

		const createdAsset: MediaAsset = {
			...this.asset,
			id: this.assetId,
		};

		let originalForSave: MediaAsset | null = null;
		this.fpsRatchet = null;

		if (isOwningProjectActive && activeProject) {
			const existing = editor.media.getAssets().filter((item) => item.id !== this.assetId);
			editor.media.setAssets({
				assets: [...existing, createdAsset],
			});
			// the original behind an editing copy is the export's at once, not only once both files are stored
			if (this.editingOriginal) {
				const original = editor.media.rememberEditingOriginal({
					of: createdAsset,
					file: this.editingOriginal,
				});
				ledger.knownOriginalIds.add(original.id);
				originalForSave = { ...original };
			}

			if (!this.skipFpsRatchet) {
				const currentFps = activeProject.settings.fps;
				const previousFps: FrameRate = {
					numerator: currentFps.numerator,
					denominator: currentFps.denominator,
				};
				const previousGen = getProjectSettingsGenerations(this.projectId).fps;
				const nextFps =
					this.resolvedProjectFps ??
					getRaisedProjectFpsForImportedMedia({
						currentFps: previousFps,
						importedAssets: [createdAsset],
					});

				if (nextFps && !frameRatesEqual({ a: previousFps, b: nextFps })) {
					this.resolvedProjectFps = {
						numerator: nextFps.numerator,
						denominator: nextFps.denominator,
					};
					new UpdateProjectSettingsCommand(
						{ fps: this.resolvedProjectFps },
						{ projectId: this.projectId },
					).execute();
					const appliedGen = getProjectSettingsGenerations(this.projectId).fps;
					this.fpsRatchet = {
						previousFps,
						appliedFps: this.resolvedProjectFps,
						previousGen,
						appliedGen,
					};
				}
			}
		} else if (this.editingOriginal) {
			originalForSave = {
				id: generateUUID(),
				name: this.editingOriginal.name,
				type: createdAsset.type,
				file: this.editingOriginal,
				width: createdAsset.width,
				height: createdAsset.height,
				duration: createdAsset.duration,
				fps: createdAsset.fps,
				hasAudio: createdAsset.hasAudio,
				editingOriginalOf: this.assetId,
				...(createdAsset.probe ? { probe: createdAsset.probe } : {}),
			};
			ledger.knownOriginalIds.add(originalForSave.id);
		}

		const projectId = this.projectId;
		const sceneId = this.sceneId;
		const assetId = this.assetId;
		const assetSnapshot: MediaAsset = { ...createdAsset };
		const fpsRatchetSnapshot = this.fpsRatchet ? { ...this.fpsRatchet } : null;
		const assetSourceForRetry: Omit<MediaAsset, "id"> & { editingOriginal?: File } = {
			...this.asset,
			...(this.editingOriginal ? { editingOriginal: this.editingOriginal } : {}),
		};

		const isOwningLiveSession = (currentEditor: EditorCore): boolean =>
			currentEditor.project.getActiveOrNull()?.metadata.id === projectId &&
			(owningSession === null ||
				(currentEditor.project.getSessionRevision() === owningSession &&
					currentEditor.media.getSessionToken() === owningMediaSession));

		const runSave = async () => {
			if (ledger.generation !== execGen || ledger.desired !== "present") {
				return;
			}
			const saved = await storageService.saveMediaAsset({
				projectId,
				mediaAsset: assetSnapshot,
			});
			if (ledger.generation !== execGen || ledger.desired !== "present") {
				return;
			}
			const currentEditor = EditorCore.getInstance();
			if (isOwningLiveSession(currentEditor)) {
				const live = currentEditor.media.getAssets().find((item) => item.id === assetId);
				if (live) {
					if (saved?.source) live.source = saved.source;
					if (saved?.inPlace) live.inPlace = true;
				}
			}
			if (originalForSave) {
				if (ledger.generation !== execGen || ledger.desired !== "present") {
					return;
				}
				try {
					const savedOriginal = await storageService.saveMediaAsset({
						projectId,
						mediaAsset: originalForSave,
					});
					if (
						ledger.generation === execGen &&
						ledger.desired === "present" &&
						isOwningLiveSession(currentEditor)
					) {
						const liveOriginal = currentEditor.media.getEditingOriginal(assetId);
						if (liveOriginal && liveOriginal.id === originalForSave.id) {
							if (savedOriginal?.source) liveOriginal.source = savedOriginal.source;
							if (savedOriginal?.inPlace) liveOriginal.inPlace = true;
						}
					}
				} catch (originalError) {
					console.warn(
						"The original behind an editing copy wasn't stored (after a reopen the export renders the copy):",
						originalError,
					);
				}
			}
		};

		const wasIdle = ledger.inFlightCount === 0;
		ledger.inFlightCount += 1;
		const saveTask = wasIdle ? runSave() : ledger.chain.then(runSave);

		if (isOwningProjectActive) {
			// shown at once, stored behind: what reads the whole file waits for the copy (media/store-tracker.ts)
			trackStore(assetId, saveTask, assetSnapshot.file, projectId);
		}

		ledger.chain = saveTask
			.catch(async (error: unknown) => {
				if (ledger.generation !== execGen) {
					return;
				}
				ledger.desired = "absent";
				await this.rollbackFailedExecution({
					error,
					ledger,
					projectId,
					sceneId,
					assetId,
					assetSnapshot,
					originalForSave,
					execGen,
					owningSession,
					owningMediaSession,
					fpsRatchet: fpsRatchetSnapshot,
					assetSourceForRetry,
				});
			})
			.finally(() => {
				ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
			});

		return undefined;
	}

	override undo(): void {
		const editor = EditorCore.getInstance();
		const ledger = getOrCreateLedger(this.projectId, this.assetId);
		const undoGen = ++ledger.generation;
		ledger.desired = "absent";
		clearFailedImport(this.projectId, this.assetId);

		const activeProject = editor.project.getActiveOrNull();
		const isOwningProjectActive = activeProject?.metadata.id === this.projectId;
		const undoSession = editor.project.getSessionRevision();
		const undoMediaSession = editor.media.getSessionToken();
		let liveOriginalId: string | null = null;

		if (isOwningProjectActive && activeProject) {
			const liveOriginal = editor.media.detachEditingOriginal({ assetId: this.assetId });
			if (liveOriginal) {
				liveOriginalId = liveOriginal.id;
				ledger.knownOriginalIds.add(liveOriginal.id);
			}
			const remainingAssets = editor.media
				.getAssets()
				.filter((item) => item.id !== this.assetId);
			editor.media.setAssets({ assets: remainingAssets });

			if (this.fpsRatchet) {
				this.revertActiveProjectFpsIfOwned({
					editor,
					activeProject,
					remainingAssets,
					fpsRatchet: this.fpsRatchet,
				});
			}
		}

		const projectId = this.projectId;
		const assetId = this.assetId;
		const originalIdsToDelete = new Set<string>(ledger.knownOriginalIds);
		if (liveOriginalId) originalIdsToDelete.add(liveOriginalId);
		// Undo hides these rows now, including an import whose durable write
		// is still in flight. A retained version/recovery may own them.
		holdOutOfUseMedia(projectId, assetId, true);
		for (const originalId of originalIdsToDelete) holdOutOfUseMedia(projectId, originalId, true);

		const runDelete = async () => {
			const currentEditor = EditorCore.getInstance();
			const sameProject = currentEditor.project.getActiveOrNull()?.metadata.id === projectId;
			const reopened = currentEditor.project.getSessionRevision() !== undoSession ||
				currentEditor.media.getSessionToken() !== undoMediaSession;
			// Undo removed its live asset synchronously. A tile present now belongs to later work
			// (Redo or another import), so this queued delete must not remove its persisted copy.
			const newerLiveOwner = sameProject && (
				currentEditor.media.getAssets().some((item) => item.id === assetId) ||
				(reopened && currentEditor.media.isLoadingMedia())
			);
			const reclaim = newerLiveOwner ? [] : [assetId];
			const liveOwner = sameProject ? currentEditor.media.getAssets().find(item => item.id === assetId) : undefined;
			if (liveOwner) unholdMediaInUse(projectId, [assetId]);
			const originalOwner = liveOwner ? currentEditor.media.getEditingOriginal(assetId)?.id : undefined;
			for (const originalId of originalIdsToDelete) {
				if (originalId === originalOwner) unholdMediaInUse(projectId, [originalId]);
				else reclaim.push(originalId);
				if (ledger.generation === undoGen) ledger.knownOriginalIds.delete(originalId);
			}
			await reclaimUndoneMedia(projectId, reclaim);
		};

		const wasIdle = ledger.inFlightCount === 0;
		ledger.inFlightCount += 1;
		const deleteTask = wasIdle ? runDelete() : ledger.chain.then(runDelete);

		ledger.chain = deleteTask
			.catch(() => {})
			.finally(() => {
				ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
			});
	}

	override redo(): CommandResult | undefined {
		return this.execute();
	}

	getAssetId(): string {
		return this.assetId;
	}

	private revertActiveProjectFpsIfOwned({
		editor,
		activeProject,
		remainingAssets,
		fpsRatchet,
	}: {
		editor: EditorCore;
		activeProject: TProject;
		remainingAssets: MediaAsset[];
		fpsRatchet: FpsRatchetSnapshot;
	}): void {
		if (activeProject.metadata.id !== this.projectId) return;
		if (
			!frameRatesEqual({
				a: activeProject.settings.fps,
				b: fpsRatchet.appliedFps,
			})
		) {
			return;
		}
		if (getProjectSettingsGenerations(this.projectId).fps !== fpsRatchet.appliedGen) {
			return;
		}

		const highestRemainingVideoFps = getHighestImportedVideoFps({
			mediaAssets: remainingAssets,
		});
		const appliedFpsFloat = frameRateToFloat(fpsRatchet.appliedFps);
		if (
			highestRemainingVideoFps !== null &&
			highestRemainingVideoFps >= appliedFpsFloat
		) {
			return;
		}

		if (
			!restoreProjectFpsGeneration(
				this.projectId,
				fpsRatchet.appliedGen,
				fpsRatchet.previousGen,
			)
		) {
			return;
		}

		editor.project.setActiveProject({
			project: {
				...activeProject,
				settings: {
					...activeProject.settings,
					fps: {
						numerator: fpsRatchet.previousFps.numerator,
						denominator: fpsRatchet.previousFps.denominator,
					},
				},
				metadata: {
					...activeProject.metadata,
					updatedAt: new Date(),
				},
			},
		});
		editor.save.markDirty();
	}

	private async rollbackFailedExecution({
		error,
		ledger,
		projectId,
		sceneId,
		assetId,
		assetSnapshot,
		originalForSave,
		execGen,
		owningSession,
		owningMediaSession,
		fpsRatchet,
		assetSourceForRetry,
	}: {
		error: unknown;
		ledger: AssetLedgerEntry;
		projectId: string;
		sceneId: string | null;
		assetId: string;
		assetSnapshot: MediaAsset;
		originalForSave: MediaAsset | null;
		execGen: number;
		owningSession: number | null;
		owningMediaSession: number | null;
		fpsRatchet: FpsRatchetSnapshot | null;
		assetSourceForRetry: Omit<MediaAsset, "id"> & { editingOriginal?: File };
	}): Promise<void> {
		const stillOwned = (): boolean =>
			ledger.generation === execGen && ledger.desired === "absent";
		const isOwningLiveSession = (ed: EditorCore): boolean =>
			ed.project.getActiveOrNull()?.metadata.id === projectId &&
			(owningSession === null ||
				(ed.project.getSessionRevision() === owningSession &&
					ed.media.getSessionToken() === owningMediaSession));

		if (!stillOwned()) {
			return;
		}

		const cancelled = isCancellationError(error);
		if (!cancelled) {
			console.error("Failed to save media item:", error);
		}

		await storageService.deleteMediaAsset({ projectId, id: assetId }).catch(() => {});
		if (!stillOwned()) {
			return;
		}

		if (originalForSave) {
			await storageService
				.deleteMediaAsset({ projectId, id: originalForSave.id })
				.catch(() => {});
			if (!stillOwned()) {
				return;
			}
			ledger.knownOriginalIds.delete(originalForSave.id);
		}

		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActiveOrNull();
		let affectedReferences: AffectedMediaReference[] = [];

		if (activeProject && activeProject.metadata.id === projectId) {
			// If the project was closed and reopened into a new session while rollback was awaiting storage,
			// this stale rollback no longer owns the live session and must not mutate it (DATA-REVIEW-04).
			if (!isOwningLiveSession(editor)) {
				return;
			}

			if (originalForSave) {
				editor.media.detachEditingOriginal({
					assetId,
					originalId: originalForSave.id,
				});
			}

			const currentAssets = editor.media.getAssets();
			const remainingAssets = currentAssets.filter((item) => item.id !== assetId);
			if (remainingAssets.length !== currentAssets.length) {
				editor.media.setAssets({ assets: remainingAssets });
			}

			const currentScenes = editor.scenes.getScenes();
			if (currentScenes.length > 0) {
				const stripped = stripAssetFromScenes(currentScenes, assetId);
				affectedReferences = stripped.affectedReferences;
				if (stripped.changed) {
					const activeSceneId = editor.scenes.getActiveSceneOrNull()?.id;
					editor.scenes.setScenes({
						scenes: stripped.scenes,
						activeSceneId,
					});
					editor.save.markDirty();
				}
			}

			const latestActive = editor.project.getActiveOrNull();
			if (
				fpsRatchet &&
				latestActive &&
				isOwningLiveSession(editor)
			) {
				this.revertActiveProjectFpsIfOwned({
					editor,
					activeProject: latestActive,
					remainingAssets,
					fpsRatchet,
				});
			}
		} else {
			// Owning project is inactive (switched to another project or closed): resolve strictly against
			// the owning project's stored ledger without touching the currently open project's state or history.
			const loaded = await storageService.loadProject({ id: projectId }).catch(() => null);
			if (!stillOwned() || editor.project.getActiveOrNull()?.metadata.id === projectId) {
				return;
			}
			if (loaded?.project && loaded.project.metadata.id === projectId) {
				let storedProject = loaded.project;
				let projectChanged = false;

				const stripped = stripAssetFromScenes(storedProject.scenes ?? [], assetId);
				affectedReferences = stripped.affectedReferences;
				if (stripped.changed) {
					storedProject = {
						...storedProject,
						scenes: stripped.scenes,
					};
					projectChanged = true;
				}

				if (
					fpsRatchet &&
					frameRatesEqual({
						a: storedProject.settings.fps,
						b: fpsRatchet.appliedFps,
					}) &&
					getProjectSettingsGenerations(projectId).fps === fpsRatchet.appliedGen
				) {
					const storedMedia = await storageService
						.loadAllMediaAssets({ projectId })
						.catch(() => []);
					if (!stillOwned() || editor.project.getActiveOrNull()?.metadata.id === projectId) {
						return;
					}
					const remainingStored = storedMedia.filter((item) => item.id !== assetId);
					const highestRemaining = getHighestImportedVideoFps({
						mediaAssets: remainingStored,
					});
					if (
						highestRemaining === null ||
						highestRemaining < frameRateToFloat(fpsRatchet.appliedFps)
					) {
						if (
							restoreProjectFpsGeneration(
								projectId,
								fpsRatchet.appliedGen,
								fpsRatchet.previousGen,
							)
						) {
							storedProject = {
								...storedProject,
								settings: {
									...storedProject.settings,
									fps: {
										numerator: fpsRatchet.previousFps.numerator,
										denominator: fpsRatchet.previousFps.denominator,
									},
								},
							};
							projectChanged = true;
						}
					}
				}

				if (
					projectChanged &&
					stillOwned() &&
					editor.project.getActiveOrNull()?.metadata.id !== projectId
				) {
					await storageService
						.saveProject({
							project: {
								...storedProject,
								metadata: {
									...storedProject.metadata,
									updatedAt: new Date(),
								},
							},
						})
						.catch(() => {});
					if (!stillOwned()) {
						return;
					}
				}
			}
		}

		if (!stillOwned()) {
			return;
		}
		if (
			editor.project.getActiveOrNull()?.metadata.id === projectId &&
			!isOwningLiveSession(editor)
		) {
			return;
		}

		const kind: MediaImportFailureKind = cancelled
			? "cancelled"
			: storageService.isQuotaExceededError({ error })
				? "quota"
				: "io";

		const buildRetryNotice = (
			expectedGen: number,
			noticeError: unknown,
			noticeKind: MediaImportFailureKind,
		): FailedMediaImportNotice => ({
			projectId,
			sceneId,
			assetId,
			assetName: assetSnapshot.name,
			generation: expectedGen,
			kind: noticeKind,
			error: noticeError,
			affectedReferences,
			retry: () =>
				this.retryFailedImport({
					ledger,
					expectedGen,
					projectId,
					sceneId,
					assetId,
					assetSnapshot,
					owningSession,
					owningMediaSession,
					affectedReferences,
					assetSourceForRetry,
					onRetryFailed: (failedGen, retryErr) => {
						const retryKind: MediaImportFailureKind = isCancellationError(retryErr)
							? "cancelled"
							: storageService.isQuotaExceededError({ error: retryErr })
								? "quota"
								: "io";
						recordFailedImport(buildRetryNotice(failedGen, retryErr, retryKind));
					},
				}),
		});

		const notice = buildRetryNotice(execGen, error, kind);
		recordFailedImport(notice);

		if (kind === "cancelled") {
			return;
		}

		const refSummary =
			affectedReferences.length > 0
				? ` (${affectedReferences.length} timeline clip${affectedReferences.length === 1 ? "" : "s"} removed)`
				: "";

		if (kind === "quota") {
			toast.error(`Not enough storage to import "${assetSnapshot.name}"${refSummary}`, {
				description: error instanceof Error ? error.message : undefined,
				action: {
					label: "Retry",
					onClick: () => {
						void notice.retry();
					},
				},
			});
		} else {
			toast.error(`Couldn't save "${assetSnapshot.name}"${refSummary}`, {
				description: error instanceof Error ? error.message : "Storage write failed.",
				action: {
					label: "Retry",
					onClick: () => {
						void notice.retry();
					},
				},
			});
		}
	}

	private async retryFailedImport({
		ledger,
		expectedGen,
		projectId,
		assetId,
		owningSession,
		owningMediaSession,
		assetSourceForRetry,
		onRetryFailed,
	}: {
		ledger: AssetLedgerEntry;
		expectedGen: number;
		projectId: string;
		sceneId: string | null;
		assetId: string;
		assetSnapshot: MediaAsset;
		owningSession: number | null;
		owningMediaSession: number | null;
		affectedReferences: AffectedMediaReference[];
		assetSourceForRetry: Omit<MediaAsset, "id"> & { editingOriginal?: File };
		onRetryFailed: (failedGen: number, retryErr: unknown) => void;
	}): Promise<boolean> {
		const isOwningLiveSession = (ed: EditorCore): boolean =>
			ed.project.getActiveOrNull()?.metadata.id === projectId &&
			(owningSession === null ||
				(ed.project.getSessionRevision() === owningSession &&
					ed.media.getSessionToken() === owningMediaSession));

		// Wait for any already-running rollback/delete on this asset's ledger before claiming retry ownership.
		if (ledger.inFlightCount > 0) {
			await ledger.chain.catch(() => {});
		}

		const retryEditor = EditorCore.getInstance();
		if (ledger.generation !== expectedGen || ledger.desired !== "absent") {
			return false;
		}
		if (owningSession !== null && !isOwningLiveSession(retryEditor)) {
			return false;
		}

		const isLive = isOwningLiveSession(retryEditor);
		if (isLive && retryEditor.media.getAssets().some((item) => item.id === assetId)) {
			// Same asset ID is already present in live media (reused/re-added): never overwrite or delete it.
			return false;
		}

		const retryGen = ++ledger.generation;
		ledger.desired = "present";

		const { editingOriginal, ...rest } = assetSourceForRetry;
		const retryAsset: MediaAsset = {
			...rest,
			id: assetId,
		};
		let retryOriginalForSave: MediaAsset | null = null;
		if (isLive) {
			const existing = retryEditor.media.getAssets().filter((item) => item.id !== assetId);
			retryEditor.media.setAssets({ assets: [...existing, retryAsset] });
			if (editingOriginal) {
				const original = retryEditor.media.rememberEditingOriginal({
					of: retryAsset,
					file: editingOriginal,
				});
				ledger.knownOriginalIds.add(original.id);
				retryOriginalForSave = { ...original };
			}
		} else if (editingOriginal) {
			retryOriginalForSave = {
				id: generateUUID(),
				name: editingOriginal.name,
				type: retryAsset.type,
				file: editingOriginal,
				width: retryAsset.width,
				height: retryAsset.height,
				duration: retryAsset.duration,
				fps: retryAsset.fps,
				hasAudio: retryAsset.hasAudio,
				editingOriginalOf: assetId,
				...(retryAsset.probe ? { probe: retryAsset.probe } : {}),
			};
			ledger.knownOriginalIds.add(retryOriginalForSave.id);
		}

		// This runs inside Retry's ledger operation. Enqueuing it behind that same operation
		// and awaiting it would deadlock; later Undo/Redo is already queued after this cleanup.
		const reconcileDelete = async (deleteOriginalId: string | null): Promise<void> => {
			// A later Undo is already queued after this Retry in the same
			// ledger, with the full set of known camera IDs. Let that Undo
			// reclaim through the retained-version guard, not an earlier
			// direct deletion which could erase a saved version's files.
			if (ledger.generation !== retryGen || ledger.desired !== "absent") return;
			const ed = EditorCore.getInstance();
			const activeNow = ed.project.getActiveOrNull();
			const live = ed.media.getAssets().find((item) => item.id === assetId);
			if (
				activeNow?.metadata.id === projectId &&
				((live && live !== retryAsset) ||
					(owningSession !== null && !isOwningLiveSession(ed) && ed.media.isLoadingMedia()))
			) return;
			await storageService.deleteMediaAsset({ projectId, id: assetId }).catch(() => {});
			if (deleteOriginalId && ledger.desired === "absent") {
				await storageService.deleteMediaAsset({ projectId, id: deleteOriginalId }).catch(() => {});
				if (ledger.generation === retryGen) ledger.knownOriginalIds.delete(deleteOriginalId);
			}
		};
		const rollbackOptimisticLive = () => {
			const ed = EditorCore.getInstance();
			if (!isOwningLiveSession(ed)) return;
			if (retryOriginalForSave) {
				ed.media.detachEditingOriginal({ assetId, originalId: retryOriginalForSave.id });
			}
			const currentAssets = ed.media.getAssets();
			const filtered = currentAssets.filter((item) => item.id !== assetId);
			if (filtered.length !== currentAssets.length) {
				ed.media.setAssets({ assets: filtered });
			}
		};

		const retrySnapshot: MediaAsset = { ...retryAsset };

		const runRetry = async (): Promise<boolean> => {
			let saved: Awaited<ReturnType<typeof storageService.saveMediaAsset>>;
			try {
				saved = await storageService.saveMediaAsset({
					projectId,
					mediaAsset: retrySnapshot,
				});
			} catch (retryError) {
				if (ledger.generation === retryGen) {
					ledger.desired = "absent";
					rollbackOptimisticLive();
					await reconcileDelete(retryOriginalForSave?.id ?? null);
					if (ledger.generation === retryGen) {
						onRetryFailed(retryGen, retryError);
					}
				}
				if (storageService.isQuotaExceededError({ error: retryError })) {
					toast.error("Not enough browser storage", {
						description: retryError instanceof Error ? retryError.message : undefined,
					});
				}
				return false;
			}

			// B01-R4: Re-check generation and session ownership immediately after saveMediaAsset resolves.
			const afterSaveEditor = EditorCore.getInstance();
			const ownsGenAfterSave = ledger.generation === retryGen && ledger.desired === "present";
			const ownsSessionAfterSave = owningSession === null || isOwningLiveSession(afterSaveEditor);
			if (!ownsGenAfterSave || !ownsSessionAfterSave) {
				if (ownsGenAfterSave && !ownsSessionAfterSave) {
					ledger.desired = "absent";
				}
				// Reconcile the late disk write through the serialized per-asset ledger without
				// deleting a later Redo's or a new session's asset.
				await reconcileDelete(retryOriginalForSave?.id ?? null);
				return false;
			}

			if (isOwningLiveSession(afterSaveEditor)) {
				const live = afterSaveEditor.media.getAssets().find((item) => item.id === assetId);
				if (live) {
					if (saved?.source) live.source = saved.source;
					if (saved?.inPlace) live.inPlace = true;
				}
			}

			let wroteOriginal = false;
			if (retryOriginalForSave) {
				try {
					const savedOriginal = await storageService.saveMediaAsset({
						projectId,
						mediaAsset: retryOriginalForSave,
					});
					wroteOriginal = true;
					const afterOrigEditor = EditorCore.getInstance();
					if (
						ledger.generation === retryGen &&
						ledger.desired === "present" &&
						isOwningLiveSession(afterOrigEditor)
					) {
						const liveOriginal = afterOrigEditor.media.getEditingOriginal(assetId);
						if (liveOriginal && liveOriginal.id === retryOriginalForSave.id) {
							if (savedOriginal?.source) liveOriginal.source = savedOriginal.source;
							if (savedOriginal?.inPlace) liveOriginal.inPlace = true;
						}
					}
				} catch (originalError) {
					console.warn(
						"The original behind an editing copy wasn't stored (after a reopen the export renders the copy):",
						originalError,
					);
				}
			}

			const finalEditor = EditorCore.getInstance();
			const ownsGenFinal = ledger.generation === retryGen && ledger.desired === "present";
			const ownsSessionFinal = owningSession === null || isOwningLiveSession(finalEditor);
			if (!ownsGenFinal || !ownsSessionFinal) {
				if (ownsGenFinal && !ownsSessionFinal) {
					ledger.desired = "absent";
				}
				await reconcileDelete(wroteOriginal ? (retryOriginalForSave?.id ?? null) : null);
				return false;
			}

			clearFailedImport(projectId, assetId);
			return true;
		};

		const wasIdle = ledger.inFlightCount === 0;
		ledger.inFlightCount += 1;
		const retryTask = wasIdle ? runRetry() : ledger.chain.then(runRetry);
		ledger.chain = retryTask
			.then(() => {}, () => {})
			.finally(() => {
				ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
			});
		if (isLive) {
			trackStore(assetId, ledger.chain, retrySnapshot.file, projectId);
		}
		return retryTask;
	}
}

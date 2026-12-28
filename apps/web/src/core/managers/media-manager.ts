import type { EditorCore } from "@/core";
import { isHeldForRemoval, purgeRemovedMedia } from "@/commands/media/remove-media-asset";
import { includeMediaDependencies, mediaIdsIn } from "@/media/references";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";
import { videoCache } from "@/services/video-cache/service";
import { waveformCache } from "@/services/waveform-cache/service";
import { BatchCommand, RemoveMediaAssetCommand } from "@/commands";
import { canDecodeVideoFile } from "@/media/mediabunny";
import { splitEditingOriginals, wantsCopyBehind, withEditingCopy, withExportOriginals } from "@/media/editing-originals";
import { isStoring, trackStore, whenStored } from "@/media/store-tracker";
import { convertForImport } from "@/media/convert";
import { probeMedia, type MediaProbe } from "@/media/probe";
import { needsEditingProxy } from "@/media/editing-proxy";
import { type ExportWatch, runOutsideExports, whenNoExport } from "@/media/copy-gate";
import { jobCenter } from "@/jobs/store";
import { DEMO } from "@/demo/flag";
import { t } from "@/i18n";

export class MediaManager {
	private assets: MediaAsset[] = [];
	/**
	 * The user's own files behind editing copies, by the copy's asset id (storage: `editingOriginalOf`). Not among
	 * `assets`: nothing but the export sees them — not the media pool, the pickers, the agent or the AI tools.
	 */
	private originals = new Map<string, MediaAsset>();
	private isLoading = false;
	private listeners = new Set<() => void>();
	/** Monotonic session token bumped on project open/switch/close so stale async loads cannot overwrite a newer session (DATA-09). */
	private sessionToken = 0;
	private loadSequence = 0;
	/** Editing copies made behind imports shown from the user's file (engine plan E6), one after another: one encoder. */
	private copyQueue: Promise<void> = Promise.resolve();
	private copying = new Map<string, AbortController>();
	private probing = new Map<string, Promise<MediaProbe | null>>();

	constructor(private editor: EditorCore) {}

	/** Current editor media session token (changes on every project switch, reopen, or close). */
	getSessionToken(): number {
		return this.sessionToken;
	}

	/** Starts a fresh media session (invalidating any in-flight async loads/refreshes from prior sessions). */
	beginSession(): number {
		this.sessionToken++;
		this.loadSequence++;
		this.isLoading = false;
		return this.sessionToken;
	}

	private isSessionActive(projectId: string, sessionToken: number): boolean {
		return (
			this.sessionToken === sessionToken &&
			this.editor.project.getActiveOrNull()?.metadata.id === projectId
		);
	}

	private revokeAssetUrls(assets: readonly MediaAsset[]): void {
		for (const asset of assets) {
			if (asset.url?.startsWith("blob:")) URL.revokeObjectURL(asset.url);
			if (asset.thumbnailUrl?.startsWith("blob:")) URL.revokeObjectURL(asset.thumbnailUrl);
		}
	}

	async addMediaAsset({
		projectId,
		asset,
		useStoredFile,
	}: {
		projectId: string;
		/** The source file is temporary and its caller will delete it after this operation. */
		useStoredFile?: boolean;
		/** `id`: the id its placeholder in Media already shows under (src/jobs/components/pending-media.tsx). */
		asset: Omit<MediaAsset, "id"> & { id?: string; editingOriginal?: File };
	}): Promise<MediaAsset | null> {
		const { editingOriginal, id, copyBehind, ...rest } = asset as typeof asset & { copyBehind?: boolean };
		const sessionToken = this.sessionToken;
		const current = () => this.isSessionActive(projectId, sessionToken);
		const visible = current();
		const newAsset: MediaAsset = {
			...rest,
			id: id && (!visible || !this.assets.some((a) => a.id === id)) ? id : generateUUID(),
		};

		if (visible) this.assets = [...this.assets, newAsset];
		// The tile shows now and the project's copy is written behind it: whatever else would read the whole file
		// (the background brief's upload) waits until the copy is written (media/store-tracker.ts).
		const stored = (async () => {
			const saved = await storageService.saveMediaAsset({ projectId, mediaAsset: newAsset });
			if (useStoredFile) {
				try {
					const file = await storageService.loadStoredMediaFile({ projectId, id: newAsset.id, name: newAsset.name });
					if (!file || file.size !== newAsset.file.size) throw new Error("The stored media copy is incomplete");
					if (newAsset.url?.startsWith("blob:")) URL.revokeObjectURL(newAsset.url);
					newAsset.file = file;
					newAsset.url = URL.createObjectURL(file);
				} catch (error) {
					await storageService.deleteMediaAsset({ projectId, id: newAsset.id }).catch(() => {});
					throw error;
				}
			}
			// used where it is (no copy in the project), or copied with where it came from
			if (saved.source) newAsset.source = saved.source;
			if (saved.inPlace) newAsset.inPlace = true;
			if (current()) this.editor.project.ratchetFpsForImportedMedia({ importedAssets: [newAsset] });
			// A reopen can reuse the project AND clip IDs. Never overwrite the
			// mapping (including on disk) owned by that newer session.
			const supersededOriginal = !current() && this.editor.project.getActiveOrNull()?.metadata.id === projectId && this.originals.has(newAsset.id);
			if (editingOriginal && !supersededOriginal) await this.keepEditingOriginal({ projectId, of: newAsset, file: editingOriginal, sessionToken });
		})();
		if (visible) {
			trackStore(newAsset.id, stored, newAsset.file, projectId);
			this.notify();
		}

		try {
			await stored;
			if (current() && copyBehind && !editingOriginal) this.queueEditingCopy({ projectId, assetId: newAsset.id, sessionToken });
			return newAsset;
		} catch (error) {
			console.error("Failed to save media asset:", error);
			if (current()) {
				this.assets = this.assets.filter((asset) => asset !== newAsset);
				this.notify();
			}

			if (storageService.isQuotaExceededError({ error })) {
				toast.error("Not enough browser storage", {
					description: error instanceof Error ? error.message : undefined,
				});
			}

			return null;
		}
	}

	/** Stores the user's file behind an editing copy; without room for it a reopened project exports from the copy. */
	async keepEditingOriginal({
		projectId,
		of,
		file,
		sessionToken,
	}: {
		projectId: string;
		of: MediaAsset;
		file: File;
		sessionToken?: number;
	}): Promise<void> {
		const token = sessionToken ?? this.sessionToken;
		const visible = this.isSessionActive(projectId, token);
		const original = this.makeEditingOriginal(of, file, visible);
		if (visible) this.originals.set(of.id, original);
		await this.storeEditingOriginal({ projectId, original });
		if (visible && !this.isSessionActive(projectId, token)) {
			if (original.url?.startsWith("blob:")) URL.revokeObjectURL(original.url);
		}
	}

	/**
	 * The user's file behind an editing copy, known to the export at once — before the copy and the original are stored
	 * (586 MB: seconds; a day's footage: minutes), when an export started meanwhile rendered the copy (pro-heavy, 09.11).
	 */
	rememberEditingOriginal({ of, file }: { of: MediaAsset; file: File }): MediaAsset {
		const original = this.makeEditingOriginal(of, file);
		this.originals.set(of.id, original);
		return original;
	}

	private makeEditingOriginal(of: MediaAsset, file: File, visible = true): MediaAsset {
		return {
			id: generateUUID(),
			name: file.name,
			type: of.type,
			file,
			url: visible ? URL.createObjectURL(file) : undefined,
			width: of.width,
			height: of.height,
			duration: of.duration,
			fps: of.fps,
			hasAudio: of.hasAudio,
			editingOriginalOf: of.id,
			...(of.probe ? { probe: of.probe } : {}),
		};
	}

	/** Not stored (no room): this session still renders the user's file, a reopened project the copy. */
	async storeEditingOriginal({ projectId, original }: { projectId: string; original: MediaAsset }): Promise<void> {
		try {
			await this.saveEditingOriginal(projectId, original);
		} catch (error) {
			console.warn("The original behind an editing copy wasn't stored (after a reopen the export renders the copy):", error);
		}
	}

	private async saveEditingOriginal(projectId: string, original: MediaAsset): Promise<void> {
		const stored = await storageService.saveMediaAsset({ projectId, mediaAsset: original });
		if (stored.source) original.source = stored.source;
		if (stored.inPlace) original.inPlace = true;
	}

	/** An import undone: the user's file behind its copy leaves storage with it. */
	async dropEditingOriginal({ projectId, assetId }: { projectId: string; assetId: string }): Promise<void> {
		const original = this.originals.get(assetId);
		if (!original) return;
		this.originals.delete(assetId);
		if (original.url) URL.revokeObjectURL(original.url);
		await storageService.deleteMediaAsset({ projectId, id: original.id });
	}

	/**
	 * Synchronously detaches the in-memory editing original for `assetId` without issuing an unqueued storage delete.
	 * When `originalId` is provided, only detaches if the live entry matches that exact original (DATA-REVIEW-04).
	 */
	detachEditingOriginal({
		assetId,
		originalId,
	}: {
		assetId: string;
		originalId?: string;
	}): MediaAsset | null {
		const original = this.originals.get(assetId);
		if (!original) return null;
		if (originalId !== undefined && original.id !== originalId) return null;
		this.originals.delete(assetId);
		if (original.url?.startsWith("blob:")) URL.revokeObjectURL(original.url);
		return original;
	}

	/** For the export quality test: the project as one saved before originals were kept (the export uses the copies). */
	forgetEditingOriginals(): number {
		const count = this.originals.size;
		this.originals = new Map();
		return count;
	}

	/** The user's own file behind this asset's editing copy, when one was kept. */
	getEditingOriginal(assetId: string): MediaAsset | undefined {
		return this.originals.get(assetId);
	}

	/**
	 * The assets as the export renders them: an editing copy gives way to the user's original when this Mac decodes
	 * it (an older project, or an original this machine can't read, keeps the copy — no error).
	 */
	async withExportOriginals(assets: MediaAsset[]): Promise<MediaAsset[]> {
		return withExportOriginals({ assets, originals: this.originals, canDecode: canDecodeVideoFile });
	}

	/**
	 * Makes the editing copy of an asset shown from the user's file, behind, and swaps it in (engine plan E6): the clip
	 * was cuttable at once; when the copy is ready it plays from the copy and the user's file is kept as its original
	 * for the export. Quiet — a job with Cancel; cancelled or failed, the clip simply goes on playing the user's file.
	 */
	queueEditingCopy({ projectId, assetId, sessionToken }: { projectId: string; assetId: string; sessionToken?: number }): void {
		const token = sessionToken ?? this.sessionToken;
		if (!this.isSessionActive(projectId, token)) return;
		if (this.copying.has(assetId) || this.originals.has(assetId)) return;
		const controller = new AbortController();
		this.copying.set(assetId, controller);
		const run = this.copyQueue
			.then(() => {
				if (!this.isSessionActive(projectId, token)) return;
				return this.makeEditingCopy({ projectId, assetId, signal: controller.signal, cancel: () => controller.abort(), sessionToken: token });
			})
			.catch((error) => console.warn("[media] editing copy not made (the clip plays the original):", error))
			.finally(() => {
				if (this.copying.get(assetId) === controller) this.copying.delete(assetId);
			});
		this.copyQueue = run;
	}

	/** Whether an editing copy of this asset is still being made (for tests and the jobs view). */
	isMakingEditingCopy(assetId: string): boolean {
		return this.copying.has(assetId);
	}

	/** Resolves when every editing copy queued so far is made, failed or cancelled. */
	whenEditingCopiesDone(): Promise<void> {
		return this.copyQueue;
	}

	private stopEditingCopies(): void {
		for (const controller of this.copying.values()) controller.abort();
		this.copying.clear();
	}

	/** The asset while it is still this project's, shown from `file`. */
	private liveAsset(projectId: string, assetId: string, sessionToken?: number): MediaAsset | undefined {
		if (sessionToken !== undefined && this.sessionToken !== sessionToken) return undefined;
		const project = this.editor.project.getActiveOrNull();
		if (project && project.metadata.id !== projectId) return undefined;
		return this.assets.find((asset) => asset.id === assetId);
	}

	private async makeEditingCopy({
		projectId,
		assetId,
		signal,
		cancel,
		sessionToken,
	}: {
		projectId: string;
		assetId: string;
		signal: AbortSignal;
		cancel: () => void;
		sessionToken?: number;
	}): Promise<void> {
		await whenStored(assetId, projectId);
		const asset = this.liveAsset(projectId, assetId, sessionToken);
		if (!asset || signal.aborted || this.originals.has(assetId) || asset.type !== "video") return;
		const userFile = asset.file;
		const job = jobCenter.start({
			kind: "other",
			title: t("Import"),
			stage: t("Converting {name}", { name: asset.name }),
			progress: 0,
			tab: "media",
			cancel,
		});
		let copy: File;
		try {
			// never beside an export: it waits for one to end, and is made again after one that starts meanwhile
			const exports = this.exportWatch();
			copy = await runOutsideExports(exports, signal, (inner) =>
				convertForImport({
					file: userFile,
					kind: "video",
					editing: true,
					signal: inner,
					onProgress: (value) => jobCenter.update(job, { progress: value }),
				}),
			);
			// Playback can resume while waiting for an export to end, or an export
			// can start while waiting for playback. Both need to be idle together.
			for (;;) {
				await this.whenNotPlaying(signal);
				await whenNoExport(exports, signal);
				if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
				if (!this.editor.playback?.getIsPlaying() && !exports.isExporting()) break;
			}
		} catch (error) {
			jobCenter.remove(job);
			if (signal.aborted) return;
			throw error;
		}
		const now = this.liveAsset(projectId, assetId, sessionToken);
		if (!now || now.file !== userFile || this.originals.has(assetId)) {
			jobCenter.remove(job);
			return;
		}
		try {
			const swapped = await this.swapInEditingCopy({ projectId, asset: now, copy, signal });
			if (swapped) jobCenter.finish(job, t("{name} is ready to edit", { name: now.name }));
			else jobCenter.remove(job);
		} catch (error) {
			jobCenter.remove(job);
			throw error;
		}
	}

	/** The project's export, as the background copy watches it (media/copy-gate.ts). */
	private exportWatch(): ExportWatch {
		const project = this.editor.project;
		return { isExporting: () => project.getExportState().isExporting, subscribe: (listener) => project.subscribe(listener) };
	}

	/** The copy goes in between plays: under a playing clip its decoder would be closed mid-frame. */
	private whenNotPlaying(signal: AbortSignal): Promise<void> {
		if (signal.aborted) return Promise.reject(new DOMException("Cancelled", "AbortError"));
		const playback = this.editor.playback;
		if (!playback?.getIsPlaying()) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const stop = playback.subscribe(() => {
				if (playback.getIsPlaying()) return;
				done();
				resolve();
			});
			const onAbort = () => {
				done();
				reject(new DOMException("Cancelled", "AbortError"));
			};
			const done = () => {
				stop();
				signal.removeEventListener("abort", onAbort);
			};
			signal.addEventListener("abort", onAbort, { once: true });
		});
	}

	/**
	 * Stores the user's file as the asset's original first, then the copy under the asset's id — only then is the
	 * asset in memory switched to the copy. A failure on the way leaves it as it was: the user's file, nothing lost.
	 */
	private async swapInEditingCopy({ projectId, asset, copy, signal }: { projectId: string; asset: MediaAsset; copy: File; signal?: AbortSignal }): Promise<boolean> {
		const sessionToken = this.sessionToken;
		if (signal?.aborted || !this.isSessionActive(projectId, sessionToken)) return false;
		const userFile = asset.file;
		const url = URL.createObjectURL(copy);
		const swapped = withEditingCopy(asset, copy, url);
		const original = this.rememberEditingOriginal({ of: swapped, file: userFile });
		if (asset.probe) original.probe = asset.probe;
		const write = (async () => {
			await this.saveEditingOriginal(projectId, original);
			// Leaving/reopening while the original is being stored cancels the pending
			// proxy replacement. Retain the safely written original rather than risk
			// deleting a row the reopened project may have just loaded.
			if (signal?.aborted || !this.isSessionActive(projectId, sessionToken)) return false;
			try {
				await storageService.saveMediaAsset({ projectId, mediaAsset: swapped });
			} catch (error) {
				// A new session or a refresh may already depend on the retained
				// original row. Never delete a backup that is no longer ours.
				if (this.isSessionActive(projectId, sessionToken) && this.originals.get(asset.id) === original) {
					await storageService.deleteMediaAsset({ projectId, id: original.id }).catch(() => {});
				}
				throw error;
			}
			return true;
		})();
		// what reads the whole file meanwhile reads the user's file (it is what plays until the swap)
		trackStore(asset.id, write, userFile, projectId);
		try {
			const committed = await write;
			if (!committed || !this.isSessionActive(projectId, sessionToken)) {
				URL.revokeObjectURL(url);
				return false;
			}
		} catch (error) {
			if (this.originals.get(asset.id) === original) this.originals.delete(asset.id);
			if (original.url) URL.revokeObjectURL(original.url);
			URL.revokeObjectURL(url);
			throw error;
		}
		// the same object everywhere (undo snapshots hold it too): it plays the copy from now on
		const mutable = asset as MediaAsset & { copyBehind?: boolean };
		delete mutable.copyBehind;
		mutable.source = undefined;
		mutable.inPlace = undefined;
		mutable.file = copy;
		// the url of the user's file goes with it: nobody reads it any more (the original has its own)
		const oldUrl = mutable.url;
		mutable.url = url;
		if (oldUrl && oldUrl !== url && oldUrl.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
		videoCache.clearVideo({ mediaId: asset.id });
		this.assets = [...this.assets];
		this.notify();
		return true;
	}

	/**
	 * What the asset's file really is (engine plan E5): stored at the import; for media from before, probed now (the
	 * original behind an editing copy, when there is one) and kept on the asset in memory. Null where nothing can probe
	 * (the browser edition, a file without a place on this Mac).
	 */
	async probeOf(assetId: string): Promise<MediaProbe | null> {
		const asset = this.assets.find((a) => a.id === assetId);
		if (!asset) return null;
		if (asset.probe) return asset.probe;
		const original = this.originals.get(assetId);
		if (original?.probe) return original.probe;
		let pending = this.probing.get(assetId);
		if (!pending) {
			pending = probeMedia(original?.file ?? asset.file).catch(() => null);
			this.probing.set(assetId, pending);
			void pending.finally(() => this.probing.delete(assetId));
		}
		const probe = await pending;
		if (probe) {
			asset.probe = probe;
			if (original) original.probe = probe;
		}
		return probe;
	}

	removeMediaAsset({ projectId, id }: { projectId: string; id: string }): void {
		this.removeMediaAssets({ projectId, ids: [id] });
	}

	removeMediaAssets({
		projectId,
		ids,
	}: {
		projectId: string;
		ids: string[];
	}): void {
		const uniqueIds = [...new Set(ids)];
		if (uniqueIds.length === 0) {
			return;
		}

		const command =
			uniqueIds.length === 1
				? new RemoveMediaAssetCommand({
						projectId,
						assetId: uniqueIds[0],
					})
				: new BatchCommand(
						uniqueIds.map((id) =>
							new RemoveMediaAssetCommand({
								projectId,
								assetId: id,
							}),
						),
					);

		this.editor.command.execute({ command });
	}

	/** `opening`: the project is being opened (nothing can be undone yet) — tool copies no clip uses any more go. */
	async loadProjectMedia({
		projectId,
		opening = false,
		sessionToken,
		throwOnError = false,
	}: {
		projectId: string;
		opening?: boolean;
		sessionToken?: number;
		throwOnError?: boolean;
	}): Promise<void> {
		const expectedSession = sessionToken ?? this.sessionToken;
		const activeProject = this.editor.project.getActiveOrNull();
		// If a project is open and does not match, or the session already moved on, ignore this stale load.
		if (this.sessionToken !== expectedSession || (activeProject && activeProject.metadata.id !== projectId)) {
			return;
		}
		// A normal Relink refresh can read a row while its import is still
		// copying the bytes. Remember these IDs even if the write finishes or
		// fails before the asynchronous storage snapshot comes back.
		const pendingAtStart = new Set(opening ? [] : this.assets
			.filter(asset => isStoring(asset.id, projectId)).map(asset => asset.id));
		const seq = ++this.loadSequence;
		const isCurrentLoad = () => {
			const currentProject = this.editor.project.getActiveOrNull();
			return (
				this.sessionToken === expectedSession &&
				this.loadSequence === seq &&
				(!currentProject || currentProject.metadata.id === projectId)
			);
		};

		this.isLoading = true;
		this.notify();

		try {
			// Relink refreshes this list with Undo history still alive; those bytes must stay
			// on disk until leaving the project. Only a genuine open may finalize removals.
			if (opening) await purgeRemovedMedia(projectId).catch((error) => console.error("Failed to purge removed media:", error));
			if (!isCurrentLoad()) return;
			const stored = await storageService.loadAllMediaAssets({
				projectId,
				opening: true,
			});
			if (!isCurrentLoad()) {
				// Release object URLs created for a superseded session/load so nothing leaks.
				this.revokeAssetUrls(stored);
				return;
			}
			// Old derived results may still be needed by a retained version or recovery
			// snapshot, which reads these same storage IDs. Opening the latest edit is
			// NOT proof that an older copy is unreachable. Retain the bytes; the media
			// pool's existing visibility filter keeps applied-tool results hidden.
			const mediaAssets = stored;
			const { assets, originals } = splitEditingOriginals(mediaAssets);
			const hasHeldAssets = [...assets, ...this.assets].some((asset) => isHeldForRemoval(projectId, asset.id));
			const needed = hasHeldAssets
				? includeMediaDependencies(
					mediaIdsIn([this.editor.scenes.getScenes(), this.editor.project.getActiveOrNull()?.boards]),
					mediaAssets,
				)
				: new Set<string>();
			const visible = (asset: MediaAsset) => !isHeldForRemoval(projectId, asset.id) || needed.has(asset.id);
			const writing = this.assets.filter(asset => (pendingAtStart.has(asset.id) || isStoring(asset.id, projectId)) && visible(asset));
			const owned = new Map(writing.map(asset => [asset.id, asset]));
			const revokeDuplicate = (snapshot: MediaAsset, live: MediaAsset) => {
				const keep = new Set([live.url, live.thumbnailUrl]);
				for (const url of new Set([snapshot.url, snapshot.thumbnailUrl])) {
					if (url?.startsWith("blob:") && !keep.has(url)) URL.revokeObjectURL(url);
				}
			};
			const shown = assets.flatMap(asset => {
				if (!visible(asset)) {
					this.revokeAssetUrls([asset]);
					return [];
				}
				// Keep the exact object owned by its pending store. Completion can
				// swap temporary download bytes for the durable File on that object;
				// failure removes it. A cloned snapshot would miss both operations.
				const live = owned.get(asset.id);
				if (live) {
					revokeDuplicate(asset, live);
					return [live];
				}
				// The import failed or was removed while this snapshot was reading:
				// never resurrect its stale file/metadata in the refreshed list.
				if (pendingAtStart.has(asset.id)) {
					this.revokeAssetUrls([asset]);
					return [];
				}
				return [asset];
			});
			// Preserve the original registered by a retained pending copy. The
			// snapshot may predate its registration; Undo-held originals stay too.
			if (!opening) {
				for (const [id, original] of this.originals) {
					if (owned.has(id)) {
						const snapshot = originals.get(id);
						if (snapshot) revokeDuplicate(snapshot, original);
						originals.set(id, original);
					} else if (!originals.has(id) && isHeldForRemoval(projectId, original.id)) originals.set(id, original);
				}
			}
			this.originals = originals;
			const loaded = new Set(shown.map(asset => asset.id));
			this.assets = [...shown, ...writing.filter(asset => !loaded.has(asset.id))];
			this.notify();
			if (opening) this.resumeEditingCopies(projectId, expectedSession);
		} catch (error) {
			if (!isCurrentLoad()) return;
			console.error("Failed to load media assets:", error);
			if (throwOnError) throw error;
		} finally {
			if (this.sessionToken === expectedSession && this.loadSequence === seq) {
				this.isLoading = false;
				this.notify();
			}
		}
	}

	/**
	 * An import whose editing copy was still being made when the app closed opens from the user's file (nothing lost);
	 * its copy is made again behind — known from its stored probe (media from before has none: it stays as it is).
	 */
	private resumeEditingCopies(projectId: string, sessionToken?: number): void {
		if (DEMO) return;
		for (const asset of this.assets) {
			const probe = asset.probe;
			if (asset.type !== "video" || !probe || this.originals.has(asset.id) || !asset.width || !asset.height) continue;
			if (!asset.inPlace && !asset.source) continue; // a copy the project holds is not the user's file
			if (needsEditingProxy({ width: asset.width, height: asset.height, hardwareDecode: probe.hardwareDecode, transparent: probe.alpha, codec: probe.codec, probe })) {
				this.queueEditingCopy({ projectId, assetId: asset.id, sessionToken });
			}
		}
	}


	async clearProjectMedia({ projectId }: { projectId: string }): Promise<void> {
		this.stopEditingCopies();
		waveformCache.clearAll();

		this.assets.forEach((asset) => {
			if (asset.url) {
				URL.revokeObjectURL(asset.url);
			}
			if (asset.thumbnailUrl) {
				URL.revokeObjectURL(asset.thumbnailUrl);
			}
		});

		const mediaIds = [...this.assets, ...this.originals.values()].map((asset) => asset.id);
		for (const original of this.originals.values()) if (original.url) URL.revokeObjectURL(original.url);
		this.assets = [];
		this.originals = new Map();
		this.notify();

		try {
			await Promise.all(
				mediaIds.map((id) =>
					storageService.deleteMediaAsset({ projectId, id }),
				),
			);
		} catch (error) {
			console.error("Failed to clear media assets from storage:", error);
		}
	}

	clearAllAssets(): void {
		this.beginSession();
		this.stopEditingCopies();
		videoCache.clearAll();
		waveformCache.clearAll();

		this.assets.forEach((asset) => {
			if (asset.url) {
				URL.revokeObjectURL(asset.url);
			}
			if (asset.thumbnailUrl) {
				URL.revokeObjectURL(asset.thumbnailUrl);
			}
		});

		for (const original of this.originals.values()) if (original.url) URL.revokeObjectURL(original.url);
		this.assets = [];
		this.originals = new Map();
		this.notify();
	}

	/** Files of the project used where they are (no copy in the project), originals behind editing copies included. */
	getInPlaceAssets(): MediaAsset[] {
		const projectId = this.editor.project.getActiveOrNull()?.metadata.id;
		return [...this.assets, ...this.originals.values()].filter((asset) => asset.inPlace && !isStoring(asset.id, projectId));
	}

	/**
	 * «Collect files into the project» (Project menu): every file used where it is is copied into the project, one by one
	 * (the background brief waits for each copy). Returns how many were collected and the names that could not be.
	 */
	async collectIntoProject({ projectId, onProgress }: { projectId: string; onProgress?: (done: number, total: number) => void }): Promise<{ collected: number; failed: string[] }> {
		const todo = this.getInPlaceAssets();
		let collected = 0;
		const failed: string[] = [];
		for (const [i, asset] of todo.entries()) {
			onProgress?.(i, todo.length);
			const copy = storageService.collectMediaAsset({ projectId, asset });
			trackStore(asset.id, copy, asset.file, projectId);
			try {
				if (await copy) {
					asset.inPlace = undefined;
					collected++;
				}
			} catch (error) {
				console.error("[media] could not collect", asset.name, error);
				failed.push(asset.name);
			}
		}
		onProgress?.(todo.length, todo.length);
		return { collected, failed };
	}

	getAssets(): MediaAsset[] {
		return this.assets;
	}

	setAssets({ assets }: { assets: MediaAsset[] }): void {
		const before = new Set(this.assets.map((asset) => asset.id));
		this.assets = assets;
		this.notify();
		// an import added by a command (paste, drop on the timeline) whose editing copy is still to be made
		const projectId = this.editor.project.getActiveOrNull()?.metadata.id;
		if (!projectId) return;
		for (const asset of assets) {
			if (!before.has(asset.id) && wantsCopyBehind(asset)) this.queueEditingCopy({ projectId, assetId: asset.id });
		}
	}

	isLoadingMedia(): boolean {
		return this.isLoading;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}

import type { EditorCore } from "@/core";
import { isHeldForRemoval, purgeRemovedMedia, RemoveMediaAssetCommand, RemoveMediaAssetsCommand } from "@/commands/media/remove-media-asset";
import { includeMediaDependencies, mediaIdsIn } from "@/media/references";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";
import { videoCache } from "@/services/video-cache/service";
import { waveformCache } from "@/services/waveform-cache/service";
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

/** An uncertain write receipt is not proof of a proxy commit. Compare the
 * durable bytes with the requested proxy in bounded chunks, on this rare
 * recovery path only (never for an ordinary successful proxy write). */
async function sameProxyBytes(stored: File, requested: File): Promise<boolean> {
	if (stored.size !== requested.size) return false;
	const chunkSize = 2 * 1024 * 1024;
	for (let offset = 0; offset < stored.size; offset += chunkSize) {
		const end = Math.min(offset + chunkSize, stored.size);
		const [a, b] = await Promise.all([
			stored.slice(offset, end).arrayBuffer(),
			requested.slice(offset, end).arrayBuffer(),
		]);
		const left = new Uint8Array(a), right = new Uint8Array(b);
		if (left.length !== right.length) return false;
		for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
	}
	return true;
}

type CommittedEditingCopy = {
	originalId: string;
	source: File;
	copy: File;
};

type CommittedCollection = { source: File; copy: File };

type PendingEditingSwap = {
	assetId: string;
	sessionToken: number;
	original: MediaAsset;
	copy: File;
	write: Promise<boolean>;
};

type PendingImport = {
	asset: MediaAsset;
	sessionToken: number;
	stored: Promise<string | undefined>;
};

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
	/** Direct imports may finish into their original project after the editor has left it. */
	private pendingImports = new Map<string, Map<string, PendingImport>>();
	private pendingEditingSwaps = new Map<string, Map<string, PendingEditingSwap>>();
	/** Editing copies made behind imports shown from the user's file (engine plan E6), one after another: one encoder. */
	private copyQueue: Promise<void> = Promise.resolve();
	private copying = new Map<string, AbortController>();
	/** Undo/Redo can restore a snapshot cloned before an atomic proxy replacement committed. */
	private committedEditingCopies = new Map<string, CommittedEditingCopy>();
	private committedCollections = new Map<string, CommittedCollection>();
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
		this.committedEditingCopies.clear();
		this.committedCollections.clear();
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
		// The internal working file exists now while the project's copy is written.
		// The Media Pool keeps its progress placeholder until the receipt; other
		// whole-file readers wait for storage (media/store-tracker.ts).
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
			if (editingOriginal && !supersededOriginal) {
				return (await this.keepEditingOriginal({ projectId, of: newAsset, file: editingOriginal, sessionToken })).id;
			}
			return undefined;
		})();
		const pending = { asset: newAsset, sessionToken, stored };
		let imports = this.pendingImports.get(projectId);
		if (!imports) this.pendingImports.set(projectId, imports = new Map());
		imports.set(newAsset.id, pending);
		// Invisible late conversions also own their staging files in the original
		// project. An open must not mistake those active swaps for crash leftovers.
		trackStore(newAsset.id, stored, newAsset.file, projectId);
		if (visible) this.notify();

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
			} else if (current()) {
				// A direct import has no command-level Retry receipt. Tell the
				// user which file failed so a normal re-import is actionable.
				toast.error(t("Couldn't store the new file."), { description: newAsset.name });
			}

			return null;
		} finally {
			if (imports.get(newAsset.id) === pending) {
				imports.delete(newAsset.id);
				// The pool may now replace its existing progress placeholder
				// with a selectable tile. The internal live File did not change.
				if (current() && this.assets.some(asset => asset.id === newAsset.id)) this.notify();
			}
			if (!imports.size && this.pendingImports.get(projectId) === imports) this.pendingImports.delete(projectId);
		}
	}

	/** Stores the user's file behind an editing copy; without room for it a reopened project exports from the copy. */
	async keepEditingOriginal({
		projectId,
		of,
		file,
		sessionToken,
		originalId,
	}: {
		projectId: string;
		of: MediaAsset;
		file: File;
		sessionToken?: number;
		/** Only an explicitly reserved new id from a confirmed replacement. */
		originalId?: string;
	}): Promise<MediaAsset> {
		const token = sessionToken ?? this.sessionToken;
		const visible = this.isSessionActive(projectId, token);
		const original = this.makeEditingOriginal(of, file, visible, originalId);
		if (visible) this.originals.set(of.id, original);
		await this.storeEditingOriginal({ projectId, original });
		if (visible && !this.isSessionActive(projectId, token)) {
			if (original.url?.startsWith("blob:")) URL.revokeObjectURL(original.url);
		}
		return original;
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

	private makeEditingOriginal(of: MediaAsset, file: File, visible = true, originalId = generateUUID()): MediaAsset {
		return {
			id: originalId,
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
		if (signal?.aborted || !this.isSessionActive(projectId, sessionToken) ||
			this.liveAsset(projectId, asset.id, sessionToken) !== asset || isHeldForRemoval(projectId, asset.id)) return false;
		const userFile = asset.file;
		const url = URL.createObjectURL(copy);
		const swapped = withEditingCopy(asset, copy, url);
		const original = this.rememberEditingOriginal({ of: swapped, file: userFile });
		swapped.editingOriginalId = original.id;
		if (asset.probe) original.probe = asset.probe;
		const stillOwnsSource = () => !signal?.aborted && this.isSessionActive(projectId, sessionToken) &&
			this.liveAsset(projectId, asset.id, sessionToken) === asset && asset.file === userFile &&
			this.originals.get(asset.id) === original && !isHeldForRemoval(projectId, asset.id);
		const write = (async () => {
			await this.saveEditingOriginal(projectId, original);
			// Leaving/reopening while the original is being stored cancels the pending
			// proxy replacement. Retain the safely written original rather than risk
			// deleting a row the reopened project may have just loaded.
			// A same-session Delete/Replace/Relink can also take ownership while
			// the original is being saved. Never overwrite its visibility or bytes
			// with the stale asset snapshot captured for this optional proxy.
			if (!stillOwnsSource()) return false;
			// A browser File read from the source OPFS key may become unreadable
			// as soon as that key is atomically replaced. Export must read the
			// independently persisted camera original, not a stale File snapshot.
			if (!original.inPlace) {
				const durable = await storageService.loadStoredMediaFile({ projectId, id: original.id, name: original.name });
				if (!stillOwnsSource()) return false;
				if (!durable || durable.size !== userFile.size) throw new Error("The editing original copy is incomplete");
				const oldUrl = original.url;
				original.file = durable;
				original.url = URL.createObjectURL(durable);
				if (oldUrl?.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
			}
			try {
				await storageService.saveMediaAsset({ projectId, mediaAsset: swapped });
			} catch (error) {
				// The proxy and its metadata may have committed before a
				// later receipt/mirror operation failed. Never erase the only
				// independently persisted camera original on an uncertain
				// outcome, even if this editor still owns its live mapping.
				// A verified committed proxy can use the same ownership
				// reconciliation below; an unreadable or different file
				// remains a failure, with the camera safely retained.
				if (!(await this.verifyCommittedProxy(projectId, asset.id, original.id, copy))) throw error;
			}
			return true;
		})();
		// Accepted writes can outlive this editor session. A new open must
		// reconcile just the pending proxy, never keep an old OPFS File forever.
		const entry = { assetId: asset.id, sessionToken, original, copy, write };
		let swaps = this.pendingEditingSwaps.get(projectId);
		if (!swaps) this.pendingEditingSwaps.set(projectId, swaps = new Map());
		swaps.set(asset.id, entry);
		void write.then(() => {}, () => {}).then(() => {
			if (swaps.get(asset.id) === entry) swaps.delete(asset.id);
			if (!swaps.size && this.pendingEditingSwaps.get(projectId) === swaps) this.pendingEditingSwaps.delete(projectId);
		});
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
		// The write has committed, so the same-source Undo/Redo snapshots now
		// need the durable copy too. A name/visibility edit or Delete->Undo may
		// have cloned the live object while the file was being replaced.
		const live = this.liveAsset(projectId, asset.id, sessionToken);
		if (this.originals.get(asset.id) !== original || (live && live.file !== userFile) ||
			(!live && !isHeldForRemoval(projectId, asset.id))) {
			URL.revokeObjectURL(url);
			return false; // a different source owns this id, never repaint its cache
		}
		const committedCopy = { originalId: original.id, source: userFile, copy };
		this.committedEditingCopies.set(asset.id, committedCopy);
		if (!live) {
			URL.revokeObjectURL(url);
			return false; // a later Undo will reconnect its snapshot in setAssets
		}
		this.applyCommittedEditingCopy(asset, committedCopy, url);
		if (live !== asset) this.applyCommittedEditingCopy(live, committedCopy, url);
		videoCache.clearVideo({ mediaId: asset.id });
		this.assets = [...this.assets];
		this.notify();
		return true;
	}

	private async verifyCommittedProxy(projectId: string, assetId: string, originalId: string, requested: File): Promise<boolean> {
		try {
			const selected = await storageService.loadMediaMetadata({ projectId, id: assetId });
			if (selected?.editingOriginalId !== originalId || selected.size !== requested.size) return false;
			const original = await storageService.loadMediaMetadata({ projectId, id: originalId });
			if (original?.editingOriginalOf !== assetId) return false;
			const durable = await storageService.loadStoredMediaFile({ projectId, id: assetId, name: selected.name });
			if (!durable || !(await sameProxyBytes(durable, requested))) return false;
			// The copy receipt arrived late; a separate Relink may have
			// replaced this record while we were reading its bytes.
			const current = await storageService.loadMediaMetadata({ projectId, id: assetId });
			return current?.editingOriginalId === originalId && current.size === requested.size;
		} catch {
			return false;
		}
	}

	private applyCommittedEditingCopy(asset: MediaAsset, committed: CommittedEditingCopy, url: string): void {
		if (asset.file !== committed.source) return;
		const mutable = asset as MediaAsset & { copyBehind?: boolean };
		delete mutable.copyBehind;
		mutable.source = undefined;
		mutable.inPlace = undefined;
		mutable.file = committed.copy;
		mutable.editingOriginalId = committed.originalId;
		const oldUrl = mutable.url;
		mutable.url = url;
		if (oldUrl && oldUrl !== url && oldUrl.startsWith("blob:")) URL.revokeObjectURL(oldUrl);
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
				: new RemoveMediaAssetsCommand({ projectId, assetIds: uniqueIds });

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
		const visibleAtStart = new Set(this.assets.map(asset => asset.id));
		const pendingAtStart = new Set(opening ? [] : this.assets
			.filter(asset => isStoring(asset.id, projectId)).map(asset => asset.id));
		// An earlier session cannot own a fresh tile in this one. Do not clone
		// its uncommitted File from storage; reconcile just this asset after its
		// write settles, without blocking opening or navigating to another project.
		const inherited = new Map<string, PendingImport>();
		const collectInherited = () => {
			for (const [id, entry] of this.pendingImports.get(projectId) ?? []) {
				if (entry.sessionToken !== expectedSession || !this.assets.includes(entry.asset)) inherited.set(id, entry);
			}
		};
		collectInherited();
		const inheritedSwaps = new Map<string, PendingEditingSwap>();
		const collectInheritedSwaps = () => {
			for (const [id, entry] of this.pendingEditingSwaps.get(projectId) ?? []) {
				if (entry.sessionToken !== expectedSession) inheritedSwaps.set(id, entry);
			}
		};
		collectInheritedSwaps();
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
			collectInherited();
			collectInheritedSwaps();
			const { assets, originals } = splitEditingOriginals(mediaAssets);
			const reconnectSwaps: Array<{ entry: PendingEditingSwap; source: File }> = [];
			const hasHeldAssets = [...assets, ...this.assets].some((asset) => isHeldForRemoval(projectId, asset.id));
			const needed = hasHeldAssets
				? includeMediaDependencies(
					mediaIdsIn([this.editor.scenes.getScenes(), this.editor.project.getActiveOrNull()?.boards]),
					mediaAssets,
				)
				: new Set<string>();
			const visible = (asset: MediaAsset) => !isHeldForRemoval(projectId, asset.id) || needed.has(asset.id);
			// The next file of a batch may finish while this snapshot is in flight.
			// It belongs to the current live list even if its write is no longer pending.
			const writing = this.assets.filter(asset => (!visibleAtStart.has(asset.id) ||
				pendingAtStart.has(asset.id) || isStoring(asset.id, projectId)) && visible(asset));
			const owned = new Map(writing.map(asset => [asset.id, asset]));
			const revokeDuplicate = (snapshot: MediaAsset, live: MediaAsset) => {
				const keep = new Set([live.url, live.thumbnailUrl]);
				for (const url of new Set([snapshot.url, snapshot.thumbnailUrl])) {
					if (url?.startsWith("blob:") && !keep.has(url)) URL.revokeObjectURL(url);
				}
			};
			// Older originals excluded by an explicit owner remain stored; only their
			// unused snapshot URLs belong to this load and can be released.
			const explicitOwners = new Set(assets.filter(asset => asset.editingOriginalId !== undefined).map(asset => asset.id));
			for (const storedOriginal of mediaAssets) {
				if (!storedOriginal.editingOriginalOf || !explicitOwners.has(storedOriginal.editingOriginalOf)) continue;
				const selected = originals.get(storedOriginal.editingOriginalOf);
				if (selected === storedOriginal) continue;
				if (selected) revokeDuplicate(storedOriginal, selected);
				else this.revokeAssetUrls([storedOriginal]);
			}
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
				if (pendingAtStart.has(asset.id) || inherited.has(asset.id)) {
					this.revokeAssetUrls([asset]);
					return [];
				}
				const inheritedSwap = inheritedSwaps.get(asset.id);
				if (inheritedSwap && asset.editingOriginalId === inheritedSwap.original.id) {
					// The old OPFS source key is being replaced. A separately
					// persisted camera file is safe to preview even during that swap.
					const selected = originals.get(asset.id);
					const safeSource = selected?.id === inheritedSwap.original.id ? selected.file : inheritedSwap.original.file;
					if (asset.file !== safeSource) {
						if (asset.url?.startsWith("blob:")) URL.revokeObjectURL(asset.url);
						asset.file = safeSource;
						asset.url = URL.createObjectURL(safeSource);
					}
					reconnectSwaps.push({ entry: inheritedSwap, source: safeSource });
				}
				return [asset];
			});
			// Preserve the original registered by a retained pending copy. The
			// snapshot may predate its registration; Undo-held originals stay too.
			for (const [id, original] of this.originals) {
				if (owned.has(id)) {
					const snapshot = originals.get(id);
					if (snapshot) revokeDuplicate(snapshot, original);
					originals.set(id, original);
				} else if (!opening && !originals.has(id) && isHeldForRemoval(projectId, original.id)) originals.set(id, original);
			}
			for (const id of inherited.keys()) {
				if (owned.has(id)) continue;
				const original = originals.get(id);
				if (original) this.revokeAssetUrls([original]);
				originals.delete(id);
			}
			this.originals = originals;
			const loaded = new Set(shown.map(asset => asset.id));
			this.assets = [...shown, ...writing.filter(asset => !loaded.has(asset.id))];
			this.notify();
			for (const [id, entry] of inherited) {
				if (!this.assets.some(asset => asset.id === id)) void this.settleInheritedImport(projectId, expectedSession, entry);
			}
			for (const { entry, source } of reconnectSwaps) {
				void this.settleInheritedEditingSwap(projectId, expectedSession, entry, source);
			}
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

	/** Reconcile a committed proxy only with the reopened session that displayed its safe camera source. */
	private async settleInheritedEditingSwap(projectId: string, sessionToken: number, entry: PendingEditingSwap, source: File): Promise<void> {
		const id = entry.assetId, originalId = entry.original.id;
		const owner = () => {
			if (!this.isSessionActive(projectId, sessionToken)) return false;
			const live = this.liveAsset(projectId, id, sessionToken);
			return live ? live.file === source && live.editingOriginalId === originalId
				: isHeldForRemoval(projectId, id);
		};
		try {
			if (!await entry.write) return;
			await whenStored(id, projectId);
			if (!owner()) return;
			const stored = await storageService.loadMediaAsset({ projectId, id });
			if (!stored) return;
			if (!owner() || stored.editingOriginalId !== originalId || stored.file.size !== entry.copy.size) {
				this.revokeAssetUrls([stored]);
				return;
			}
			// Preserve Undo ownership even if the user deleted the pending clip during
			// the reopen. Do not reinsert a deleted tile.
			if (!this.originals.has(id)) {
				this.originals.set(id, { ...entry.original, url: URL.createObjectURL(entry.original.file) });
			}
			if (this.originals.get(id)?.id !== originalId) {
				this.revokeAssetUrls([stored]);
				return;
			}
			const committed = { originalId, source, copy: stored.file };
			this.committedEditingCopies.set(id, committed);
			const live = this.liveAsset(projectId, id, sessionToken);
			if (!live) {
				this.revokeAssetUrls([stored]);
				return;
			}
			this.applyCommittedEditingCopy(live, committed, stored.url ?? URL.createObjectURL(stored.file));
			videoCache.clearVideo({ mediaId: id });
			this.assets = [...this.assets];
			this.notify();
		} catch {
			// Failed optional swap leaves the independent, readable camera source.
		}
	}

	/** Reopen only this committed entry; never replace another clip or the new session's entire media list. */
	private async settleInheritedImport(projectId: string, sessionToken: number, entry: PendingImport): Promise<void> {
		const id = entry.asset.id;
		const mayShow = () => this.isSessionActive(projectId, sessionToken) &&
			!this.assets.some(asset => asset.id === id) && !isHeldForRemoval(projectId, id);
		try {
			const originalId = await entry.stored;
			await whenStored(id, projectId);
			if (!mayShow()) return;
			const asset = await storageService.loadMediaAsset({ projectId, id });
			if (!asset) return;
			const original = originalId ? await storageService.loadMediaAsset({ projectId, id: originalId }).catch(() => null) : null;
			if (!mayShow()) {
				this.revokeAssetUrls(original ? [asset, original] : [asset]);
				return;
			}
			if (original && original.editingOriginalOf === id && !this.originals.has(id)) this.originals.set(id, original);
			else if (original) this.revokeAssetUrls([original]);
			this.assets = [...this.assets, asset];
			this.notify();
			this.resumeEditingCopies(projectId, sessionToken);
		} catch {
			// Failed import has already been reported by its owning job. No stale tile.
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
		this.committedEditingCopies.clear();
		this.committedCollections.clear();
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
		const sessionToken = this.sessionToken;
		if (!this.isSessionActive(projectId, sessionToken)) return { collected: 0, failed: [] };
		const todo = this.getInPlaceAssets();
		let collected = 0;
		const failed: string[] = [];
		for (const [i, asset] of todo.entries()) {
			onProgress?.(i, todo.length);
			const source = asset.file;
			const copy = storageService.collectMediaAssetWithFile({ projectId, asset: { ...asset, file: source } });
			trackStore(asset.id, copy, source, projectId);
			try {
				const durable = await copy;
				if (!durable) continue;
				collected++;
				// The source may be a removable disk-backed File. Rebind both
				// the current tile and the hidden full-quality camera original
				// before the Collect success receipt allows disconnection.
				if (this.editor.project.getActiveOrNull()?.metadata.id !== projectId) continue;
				const live = asset.editingOriginalOf ? this.originals.get(asset.editingOriginalOf)
					: this.assets.find(item => item.id === asset.id);
				const sameSession = this.isSessionActive(projectId, sessionToken);
				const sameOwner = live?.id === asset.id && live.file === source;
				if (!sameOwner && !(sameSession && !live && isHeldForRemoval(projectId, asset.id))) continue;
				const committed = { source, copy: durable };
				this.committedCollections.set(asset.id, committed);
				if (sameOwner && live) {
					const url = URL.createObjectURL(durable);
					this.applyCommittedCollection(live, committed, url);
					if (sameSession && live !== asset) this.applyCommittedCollection(asset, committed, url);
					videoCache.clearVideo({ mediaId: asset.editingOriginalOf ?? asset.id });
					this.assets = [...this.assets];
					this.notify();
				}
			} catch (error) {
				console.error("[media] could not collect", asset.name, error);
				failed.push(asset.name);
			}
		}
		onProgress?.(todo.length, todo.length);
		return { collected, failed };
	}

	private applyCommittedCollection(asset: MediaAsset, committed: CommittedCollection, url: string): void {
		if (asset.file !== committed.source) return;
		const oldUrl = asset.url;
		asset.file = committed.copy;
		asset.inPlace = undefined;
		asset.url = url;
		if (oldUrl?.startsWith("blob:") && oldUrl !== url) URL.revokeObjectURL(oldUrl);
	}

	/** A direct import can play from its working File internally before its
	 * durable receipt, but the pool must not offer it for placement, removal
	 * or other user actions until that receipt. Command-owned timeline
	 * imports (with their own Undo/Retry) are deliberately unchanged. */
	getAssetsForMediaPool(): MediaAsset[] {
		const projectId = this.editor.project.getActiveOrNull()?.metadata.id;
		const imports = projectId ? this.pendingImports.get(projectId) : undefined;
		const assets = this.getAssets();
		return imports?.size ? assets.filter(asset => !imports.has(asset.id)) : assets;
	}

	getAssets(): MediaAsset[] {
		return this.assets;
	}

	setAssets({ assets }: { assets: MediaAsset[] }): void {
		const before = new Set(this.assets.map((asset) => asset.id));
		// A later Undo may carry the pre-swap browser File whose backing bytes
		// were replaced. Reconnect only an exact source and matching original;
		// a relinked/different file with the same id never inherits this proxy.
		for (const asset of assets) {
			const collection = this.committedCollections.get(asset.id);
			if (collection && asset.file === collection.source) {
				const active = this.assets.find(item => item.id === asset.id);
				if (!active || active.file === collection.source || active.file === collection.copy) {
					this.applyCommittedCollection(asset, collection, active?.file === collection.copy && active.url
						? active.url : URL.createObjectURL(collection.copy));
				}
			}
			const committed = this.committedEditingCopies.get(asset.id);
			if (!committed || asset.file !== committed.source || this.originals.get(asset.id)?.id !== committed.originalId) continue;
			const active = this.assets.find(item => item.id === asset.id && item.file === committed.copy);
			this.applyCommittedEditingCopy(asset, committed, active?.url ?? URL.createObjectURL(committed.copy));
		}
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

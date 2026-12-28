// Crash recovery and backups for projects.
//
// 1. Emergency journal (localStorage, synchronous): written when an autosave fails
//    (e.g. the disk quota is full) and when the window is closed with unsaved
//    edits. localStorage has its own quota and a synchronous API, so it still
//    works during `pagehide` and when IndexedDB is full. Cleared after the next
//    successful save. On the next open of the project the editor offers
//    «Восстановить последнее состояние» when the journal is newer than the save.
// 2. Backups (IndexedDB, last 10 per project): a snapshot when the project is
//    opened, on ⌘S and at most every 2 minutes of editing. Protects against a bad
//    edit or a corrupted save: the home page's «Restore previous version» rolls the
//    project back, and a project that can't be read opens its newest whole copy.
// A save itself is one IndexedDB transaction (one put of the whole project): a crash
// mid-save leaves the previous save, never half of one.
import type { SerializedProject } from "./types";
import { IndexedDBAdapter } from "./indexeddb-adapter";

const JOURNAL_PREFIX = "opencut:recovery:";
export const MAX_BACKUPS_PER_PROJECT = 10;
export const BACKUP_INTERVAL_MS = 2 * 60 * 1000;

export interface RecoveryJournalEntry {
	projectId: string;
	savedAt: number;
	reason: "save-failed" | "unload";
	project: SerializedProject;
}

function hasLocalStorage(): boolean {
	try {
		return typeof localStorage !== "undefined";
	} catch {
		return false;
	}
}

// Durable mirror on the app's local server (fsync'ed file). localStorage is
// synchronous (works during unload) but Chromium persists it lazily, so a
// force-quit of the whole app could lose it; the server copy survives that.
const SERVER_JOURNAL = "/api/studio/journal";
const MAX_KEEPALIVE_BYTES = 60_000;
const serverJournalTimes = new Map<string, number>();

export interface RecoveryJournalState {
	localSavedAt: number;
	queuedMirrorAt: number;
	acknowledgedMirrorAt: number;
}

export interface RecoveryJournalMirrorResult {
	ok: boolean;
	savedAt: number;
	status?: number;
	stale?: boolean;
}

export interface RecoveryJournalReceipt {
	projectId: string;
	savedAt: number;
	localSaved: boolean;
	mirrorQueued: boolean;
	keepalive: boolean;
	mirrorConfirmed: Promise<RecoveryJournalMirrorResult>;
}

const journalStates = new Map<string, RecoveryJournalState>();
let recoveryTime = 0;

function stateOf(projectId: string): RecoveryJournalState {
	let state = journalStates.get(projectId);
	if (!state) {
		state = { localSavedAt: 0, queuedMirrorAt: 0, acknowledgedMirrorAt: 0 };
		journalStates.set(projectId, state);
	}
	return state;
}

/** Per-project recovery journal persistence state (local write, queued mirror, acknowledged mirror). */
export function getRecoveryJournalState(projectId: string): RecoveryJournalState {
	return { ...stateOf(projectId) };
}

/** Calculate UTF-8 byte length (Chromium's fetch keepalive limit is measured in UTF-8 bytes, not UTF-16 code units). */
export function utf8ByteLength(value: string): number {
	return new TextEncoder().encode(value).byteLength;
}

/** Order two snapshots taken in the same millisecond. */
export function recoverySnapshotTime(): number {
	recoveryTime = Math.max(Date.now(), recoveryTime + 1);
	return recoveryTime;
}

function canUseServer(): boolean {
	return typeof window !== "undefined" && typeof fetch === "function";
}

function mirrorToServer(
	entry: RecoveryJournalEntry,
	raw: string,
): { queued: boolean; keepalive: boolean; confirmed: Promise<RecoveryJournalMirrorResult> } {
	const { projectId, savedAt } = entry;
	if (!canUseServer()) {
		return { queued: false, keepalive: false, confirmed: Promise.resolve({ ok: false, savedAt }) };
	}
	if ((serverJournalTimes.get(projectId) ?? 0) > savedAt) {
		return { queued: false, keepalive: false, confirmed: Promise.resolve({ ok: false, savedAt, stale: true }) };
	}
	const state = stateOf(projectId);
	serverJournalTimes.set(projectId, savedAt);
	state.queuedMirrorAt = Math.max(state.queuedMirrorAt, savedAt);
	const keepalive = utf8ByteLength(raw) < MAX_KEEPALIVE_BYTES;

	const rollbackQueued = () => {
		if (serverJournalTimes.get(projectId) === savedAt) {
			if (state.acknowledgedMirrorAt > 0) serverJournalTimes.set(projectId, state.acknowledgedMirrorAt);
			else serverJournalTimes.delete(projectId);
		}
	};

	const confirmed: Promise<RecoveryJournalMirrorResult> = fetch(
		`${SERVER_JOURNAL}/${encodeURIComponent(projectId)}`,
		{
			method: "POST",
			headers: { "X-Studio": "1", "Content-Type": "text/plain" },
			body: raw,
			// Small journals still arrive while the page unloads (measured in UTF-8 bytes).
			keepalive,
		},
	)
		.then(async (response): Promise<RecoveryJournalMirrorResult> => {
			if (!response.ok) {
				rollbackQueued();
				return { ok: false, savedAt, status: response.status };
			}
			// If the server returns JSON metadata, verify it didn't report an error or older revision.
			const contentType = response.headers?.get?.("content-type") ?? "";
			if (contentType.includes("application/json")) {
				try {
					const body = (await response.json()) as { ok?: unknown; savedAt?: unknown; revision?: unknown } | null;
					if (body && body.ok === false) {
						rollbackQueued();
						return { ok: false, savedAt, status: response.status };
					}
					const ackRevision =
						typeof body?.savedAt === "number"
							? body.savedAt
							: typeof body?.revision === "number"
								? body.revision
								: undefined;
					if (ackRevision !== undefined && ackRevision !== savedAt) {
						rollbackQueued();
						return { ok: false, savedAt, status: response.status, stale: true };
					}
				} catch {
					// Malformed JSON on a 2xx response cannot confirm persistence.
					rollbackQueued();
					return { ok: false, savedAt, status: response.status };
				}
			}
			state.acknowledgedMirrorAt = Math.max(state.acknowledgedMirrorAt, savedAt);
			const stale = savedAt < state.queuedMirrorAt;
			return { ok: true, savedAt, status: response.status, ...(stale ? { stale: true } : {}) };
		})
		.catch((): RecoveryJournalMirrorResult => {
			rollbackQueued();
			return { ok: false, savedAt };
		});

	return { queued: true, keepalive, confirmed };
}

function parseEntry(raw: string | null, projectId: string): RecoveryJournalEntry | null {
	if (!raw) return null;
	try {
		const entry = JSON.parse(raw) as RecoveryJournalEntry;
		if (entry?.project?.metadata?.id !== projectId || entry.projectId !== projectId ||
			!Number.isSafeInteger(entry.savedAt) || entry.savedAt <= 0) {
			return null;
		}
		return entry;
	} catch {
		return null;
	}
}

/**
 * Writes the recovery journal locally (synchronously) and queues a server mirror with an async receipt.
 * Never equates an available `fetch` function with confirmed persistence.
 */
export function writeRecoveryJournalWithReceipt({
	serialized,
	reason,
	savedAt = recoverySnapshotTime(),
}: {
	serialized: SerializedProject;
	reason: RecoveryJournalEntry["reason"];
	savedAt?: number;
}): RecoveryJournalReceipt {
	const projectId = serialized.metadata.id;
	const local = readRecoveryJournal({ projectId });
	if (local && local.savedAt > savedAt) {
		return {
			projectId,
			savedAt,
			localSaved: false,
			mirrorQueued: false,
			keepalive: false,
			mirrorConfirmed: Promise.resolve({ ok: false, savedAt, stale: true }),
		};
	}
	const entry: RecoveryJournalEntry = {
		projectId,
		savedAt,
		reason,
		project: serialized,
	};
	const raw = JSON.stringify(entry);
	const mirror = mirrorToServer(entry, raw);
	let localSaved = false;
	if (hasLocalStorage()) {
		try {
			localStorage.setItem(JOURNAL_PREFIX + projectId, raw);
			localSaved = true;
			const state = stateOf(projectId);
			state.localSavedAt = Math.max(state.localSavedAt, savedAt);
		} catch (error) {
			console.error("[recovery] Could not write the recovery journal:", error);
		}
	}
	return {
		projectId,
		savedAt,
		localSaved,
		mirrorQueued: mirror.queued,
		keepalive: mirror.keepalive,
		mirrorConfirmed: mirror.confirmed,
	};
}

export function writeRecoveryJournal({
	serialized,
	reason,
	savedAt = recoverySnapshotTime(),
}: {
	serialized: SerializedProject;
	reason: RecoveryJournalEntry["reason"];
	savedAt?: number;
}): boolean {
	return writeRecoveryJournalWithReceipt({ serialized, reason, savedAt }).localSaved;
}

/** The newest journal from localStorage or the server copy. */
export async function readRecoveryJournalAnywhere({
	projectId,
}: {
	projectId: string;
}): Promise<RecoveryJournalEntry | null> {
	const local = readRecoveryJournal({ projectId });
	let remote: RecoveryJournalEntry | null = null;
	if (canUseServer()) {
		try {
			const res = await fetch(`${SERVER_JOURNAL}/${encodeURIComponent(projectId)}`, {
				cache: "no-store",
				signal: AbortSignal.timeout(2500),
			});
			if (res.ok) {
				remote = parseEntry(await res.text(), projectId);
				if (remote) {
					serverJournalTimes.set(projectId, Math.max(serverJournalTimes.get(projectId) ?? 0, remote.savedAt));
					const state = stateOf(projectId);
					state.acknowledgedMirrorAt = Math.max(state.acknowledgedMirrorAt, remote.savedAt);
				}
			}
		} catch {}
	}
	recoveryTime = Math.max(recoveryTime, local?.savedAt ?? 0, remote?.savedAt ?? 0);
	if (!local) return remote;
	if (!remote) return local;
	return remote.savedAt > local.savedAt ? remote : local;
}

/** Reclamation must distinguish an absent journal from a corrupt/unreachable one.
 * Both local and acknowledged server copies can still be recovery roots. */
export async function readRecoveryJournalsForMediaRetention(projectId: string): Promise<RecoveryJournalEntry[] | null> {
	try {
		const entries: RecoveryJournalEntry[] = [];
		const state = stateOf(projectId);
		if (state.queuedMirrorAt > state.acknowledgedMirrorAt) return null;
		const initial = [state.localSavedAt, state.queuedMirrorAt, state.acknowledgedMirrorAt];
		if (hasLocalStorage()) {
			const raw = localStorage.getItem(JOURNAL_PREFIX + projectId);
			if (raw !== null) {
				const entry = parseEntry(raw, projectId);
				if (!entry) return null;
				entries.push(entry);
			}
		} else if (canUseServer()) return null;
		if (canUseServer()) {
			const response = await fetch(`${SERVER_JOURNAL}/${encodeURIComponent(projectId)}`, {
				cache: "no-store", signal: AbortSignal.timeout(1000),
			});
			// Static web editions have no recovery mirror; the native API answers
			// JSON null when its journal does not exist, not a 404.
			const native = Boolean((window as Window & { studioApp?: unknown }).studioApp);
			if (response.status !== 404 || native) {
				if (!response.ok) return null;
				const raw = await response.text();
				if (raw.trim() !== "null") {
					const entry = parseEntry(raw, projectId);
					if (!entry) return null;
					entries.push(entry);
				}
			}
		}
		const current = stateOf(projectId);
		if (current.localSavedAt !== initial[0] || current.queuedMirrorAt !== initial[1] ||
			current.acknowledgedMirrorAt !== initial[2]) return null;
		return entries;
	} catch { return null; }
}

export function readRecoveryJournal({
	projectId,
}: {
	projectId: string;
}): RecoveryJournalEntry | null {
	if (!hasLocalStorage()) return null;
	try {
		return parseEntry(localStorage.getItem(JOURNAL_PREFIX + projectId), projectId);
	} catch {
		return null;
	}
}

export async function clearRecoveryJournalAsync({
	projectId,
	through,
	force = false,
}: {
	projectId: string;
	through: number;
	force?: boolean;
}): Promise<boolean> {
	const local = readRecoveryJournal({ projectId });
	if (!force && local && local.savedAt > through) return true;
	const state = journalStates.get(projectId);
	if (hasLocalStorage()) {
		try {
			localStorage.removeItem(JOURNAL_PREFIX + projectId);
			if (state && (force || state.localSavedAt <= through)) state.localSavedAt = 0;
		} catch {}
	}
	const remote = serverJournalTimes.get(projectId);
	let remoteOk = true;
	if (canUseServer() && (force || (remote !== undefined && remote <= through))) {
		const base = `${SERVER_JOURNAL}/${encodeURIComponent(projectId)}`;
		try {
			const response = await fetch(`${base}?through=${through}`, {
				method: "DELETE",
				headers: { "X-Studio": "1" },
			});
			remoteOk = response.ok;
			if (response.ok) {
				if (force || serverJournalTimes.get(projectId) === remote) serverJournalTimes.delete(projectId);
				if (state && (force || state.acknowledgedMirrorAt <= through)) state.acknowledgedMirrorAt = 0;
				if (state && (force || state.queuedMirrorAt <= through)) state.queuedMirrorAt = 0;
			}
		} catch {
			remoteOk = false;
		}
	}
	return remoteOk;
}

export function clearRecoveryJournal({
	projectId,
	through,
	force = false,
}: {
	projectId: string;
	through: number;
	force?: boolean;
}): void {
	void clearRecoveryJournalAsync({ projectId, through, force });
}

export interface ProjectBackup {
	projectId: string;
	createdAt: number;
	/** before-join: the project as it was before its timelines became one (project/join-on-open.ts) — never pruned */
	reason: "open" | "periodic" | "save" | "before-restore" | "before-join";
	project: SerializedProject;
}

type BackupRecord = ProjectBackup & { id?: string };

/** In the key of the version kept before joining timelines: never pruned, never the «latest» copy to recover from. */
const JOIN_KEY = "join:";

/** Backup keys are `<project id>:<ms>`: by time, not as text (a 12-digit time sorts before a 13-digit one as text). */
export function byTime(a: string, b: string): number {
	return Number(a.slice(a.lastIndexOf(":") + 1)) - Number(b.slice(b.lastIndexOf(":") + 1));
}

function isValidTrackForOpen(track: unknown): boolean {
	if (!track || typeof track !== "object" || Array.isArray(track)) return false;
	const elements = (track as { elements?: unknown }).elements;
	if (!Array.isArray(elements)) return false;
	const seenIds = new Set<string>();
	for (const element of elements) {
		if (!element || typeof element !== "object" || Array.isArray(element)) return false;
		const el = element as Record<string, unknown>;
		if (typeof el.id === "string") {
			if (!el.id || seenIds.has(el.id)) return false;
			seenIds.add(el.id);
		}
		if (el.type !== undefined && typeof el.type !== "string") return false;
		if (el.startTime !== undefined && (typeof el.startTime !== "number" || !Number.isFinite(el.startTime) || el.startTime < 0)) {
			return false;
		}
		if (el.duration !== undefined && (typeof el.duration !== "number" || !Number.isFinite(el.duration) || el.duration <= 0)) {
			return false;
		}
	}
	return true;
}

/** Whether a saved project can be opened: its scenes and tracks have the shape the editor needs. */
export function isOpenableProject(serialized: unknown): serialized is SerializedProject {
	const p = serialized as SerializedProject | null;
	if (!p || typeof p !== "object" || !p.metadata || typeof p.metadata.id !== "string" || p.metadata.id.length === 0) return false;
	// no scenes yet is a project the editor starts (a new one); scenes it has must be whole
	if (p.scenes === undefined || p.scenes === null) return true;
	if (!Array.isArray(p.scenes)) return false;
	return p.scenes.every((scene) => {
		const t = scene?.tracks as { main?: unknown; overlay?: unknown; audio?: unknown } | undefined;
		return (
			!!t &&
			isValidTrackForOpen(t.main) &&
			Array.isArray(t.overlay) &&
			t.overlay.every(isValidTrackForOpen) &&
			Array.isArray(t.audio) &&
			t.audio.every(isValidTrackForOpen)
		);
	});
}

export class MediaReclamationBusyError extends Error {
	constructor() {
		super("Media cleanup is in progress; retry saving the version");
		this.name = "MediaReclamationBusyError";
	}
}

class ProjectBackupStore {
	private adapter: IndexedDBAdapter<BackupRecord> | null = null;
	private lastCreatedAt = 0;
	private retentionChanges = new Map<string, { revision: number; pending: number }>();
	private mediaReclamations = new Set<string>();

	/** Media reclamation may only use a complete, stable list of retained versions. */
	mediaRetentionRevision(projectId: string): number | null {
		const state = this.retentionChanges.get(projectId);
		return state?.pending || this.mediaReclamations.has(projectId) ? null : state?.revision ?? 0;
	}

	/** Hold a short per-project lease while already verified-unused bytes are
	 * reclaimed. A new checkpoint must not publish during destructive IO. */
	beginMediaReclamation(projectId: string, revision: number): (() => void) | null {
		if (this.mediaRetentionRevision(projectId) !== revision) return null;
		this.mediaReclamations.add(projectId);
		return () => { this.mediaReclamations.delete(projectId); };
	}

	private beginRetentionChange(projectId: string): () => void {
		let state = this.retentionChanges.get(projectId);
		if (!state) this.retentionChanges.set(projectId, state = { revision: 0, pending: 0 });
		state.revision++;
		state.pending++;
		return () => { state!.pending--; };
	}

	private getAdapter(): IndexedDBAdapter<BackupRecord> {
		if (!this.adapter) {
			this.adapter = new IndexedDBAdapter<BackupRecord>({
				dbName: "opencut-project-backups",
				storeName: "backups",
				version: 1,
			});
		}
		return this.adapter;
	}

	async add({
		serialized,
		reason,
	}: {
		serialized: SerializedProject;
		reason: ProjectBackup["reason"];
	}): Promise<void> {
		const projectId = serialized.metadata.id;
		if (this.mediaReclamations.has(projectId)) {
			// A caller may have captured a snapshot just before the removal.
			// Do not queue that potentially obsolete snapshot for later publication.
			throw new MediaReclamationBusyError();
		}
		const finish = this.beginRetentionChange(projectId);
		try {
			// two in the same millisecond (⌘S right after opening) would share a key: the later one gets the next one
			const createdAt = Math.max(Date.now(), this.lastCreatedAt + 1);
			this.lastCreatedAt = createdAt;
			const adapter = this.getAdapter();
			await adapter.set({
				key: `${projectId}:${reason === "before-join" ? JOIN_KEY : ""}${createdAt}`,
				value: { projectId, createdAt, reason, project: serialized },
			});
			await this.prune({ projectId });
		} finally { finish(); }
	}

	/**
	 * Persists a backup and verifies that an openable copy matching the project ID and revision
	 * is retrievable from the backup store (DATA-02).
	 */
	async addVerified({
		serialized,
		reason,
	}: {
		serialized: SerializedProject;
		reason: ProjectBackup["reason"];
	}): Promise<ProjectBackup> {
		const projectId = serialized.metadata.id;
		const beforeMax = this.lastCreatedAt;
		await this.add({ serialized, reason });
		const backups = await this.list({ projectId });
		const match = backups.find(
			(backup) =>
				backup.projectId === projectId &&
				backup.reason === reason &&
				backup.createdAt > beforeMax &&
				backup.project?.metadata?.id === projectId &&
				backup.project?.metadata?.updatedAt === serialized.metadata.updatedAt &&
				isOpenableProject(backup.project),
		);
		if (!match) {
			throw new Error("Safety checkpoint could not be verified after writing");
		}
		return match;
	}

	async list({ projectId, requireComplete = false }: { projectId: string; requireComplete?: boolean }): Promise<ProjectBackup[]> {
		const keys = await this.getAdapter().list();
		const own = keys
			.filter((key) => key.startsWith(`${projectId}:`))
			.sort(byTime)
			.reverse();
		const backups: ProjectBackup[] = [];
		for (const key of own) {
			const record = await this.getAdapter().get(key);
			if (record) {
				const { id: _id, ...backup } = record;
				backups.push(backup);
			} else if (requireComplete) throw new Error("Could not read a retained version");
		}
		return backups;
	}

	async latest({
		projectId,
	}: {
		projectId: string;
	}): Promise<ProjectBackup | null> {
		const keys = (await this.getAdapter().list())
			.filter((key) => key.startsWith(`${projectId}:`) && !key.includes(JOIN_KEY))
			.sort(byTime);
		const last = keys.at(-1);
		if (!last) return null;
		return this.getAdapter().get(last);
	}

	async removeAll({ projectId }: { projectId: string }): Promise<void> {
		const finish = this.beginRetentionChange(projectId);
		try {
			const keys = await this.getAdapter().list();
			await Promise.all(
				keys
					.filter((key) => key.startsWith(`${projectId}:`))
					.map((key) => this.getAdapter().remove(key)),
			);
		} finally { finish(); }
	}

	private async prune({ projectId }: { projectId: string }): Promise<void> {
		// the version kept before the timelines were joined (key `<id>:join:<ms>`) stays: it is the way back from that step
		const keys = (await this.getAdapter().list())
			.filter((key) => key.startsWith(`${projectId}:`) && !key.includes(JOIN_KEY))
			.sort(byTime);
		const excess = keys.length - MAX_BACKUPS_PER_PROJECT;
		if (excess <= 0) return;
		await Promise.all(
			keys.slice(0, excess).map((key) => this.getAdapter().remove(key)),
		);
	}
}

export const projectBackups = new ProjectBackupStore();

// The page's side of the projects' disk copies (server/project-files.ts). After each save the project and its media
// list follow to a file on the Mac's disk within two seconds (ten for a copy over a megabyte; the newest state wins);
// when the home page lists the projects, one the browser storage has lost (Chromium threw the IndexedDB away after a
// full disk) is written back from its copy — its media files are still in the project's own folder. Only in the Mac
// app (a plain browser and Web Lite have no app server).
import { toast } from "sonner";
import { t } from "@/i18n";
import { generateUUID } from "@/utils/id";
import { projectEditTime, type ProjectDiskCopy } from "./project-copy";
import { getKnownDeletedProjectIds } from "./tombstones";

export type { ProjectDiskCopy } from "./project-copy";

const BASE = "/api/project-files";
const GAP_MS = 2000;
/** A big project (hundreds of clips, many media thumbnails) is copied at most every 10 s. */
const BIG_GAP_MS = 10_000;
const BIG_BYTES = 1_000_000;
const CHECKPOINT_WAIT_MS = 1800;

export interface DiskCopyTimeouts {
	snapshotTimeoutMs: number;
	writeTimeoutMs: number;
	deleteTimeoutMs: number;
	retryDelaysMs: readonly number[];
}

const DEFAULT_TIMEOUTS: DiskCopyTimeouts = {
	snapshotTimeoutMs: 10_000,
	writeTimeoutMs: 15_000,
	deleteTimeoutMs: 8_000,
	retryDelaysMs: [4_000, 10_000, 20_000, 40_000],
};

let timeouts: DiskCopyTimeouts = { ...DEFAULT_TIMEOUTS };

/** Configure deadlines and retry schedule (primarily for deterministic testing). */
export function configureDiskCopyTimeouts(partial?: Partial<DiskCopyTimeouts>): void {
	timeouts = partial ? { ...DEFAULT_TIMEOUTS, ...partial } : { ...DEFAULT_TIMEOUTS };
}

export interface DiskCopyHealth {
	status: "idle" | "pending" | "writing" | "stale";
	failedAttempts: number;
	lastSuccessAt?: number;
	lastConfirmedGeneration?: number;
	lastConfirmedEditedAt?: number;
	lastError?: string;
}

class DiskCopyStaleError extends Error {
	readonly stale = true;
	constructor(message: string) {
		super(message);
		this.name = "DiskCopyStaleError";
	}
}

let clientSessionId = generateUUID();

function enabled(): boolean {
	return typeof window !== "undefined" && typeof fetch === "function" && "studioApp" in window;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const lastAt = new Map<string, number>();
const lastBytes = new Map<string, number>();
const gone = new Set<string>();
const pending = new Map<string, ReadCopy>();
const writing = new Map<string, Promise<boolean>>();
const mediaRetentionLeases = new Map<string, symbol>();
const inFlightControllers = new Map<string, AbortController>();
const generations = new Map<string, number>();
const seededGenerationFloors = new Map<string, number>();
const failures = new Map<string, number>();
const healthMap = new Map<string, DiskCopyHealth>();
const healthListeners = new Set<(projectId: string, health: DiskCopyHealth) => void>();
type ReadCopy = () => Promise<ProjectDiskCopy | null>;
const backupNotice = (id: string) => `project-disk-copy:${id}`;

function nextGeneration(projectId: string): number {
	const floor = Math.max(generations.get(projectId) ?? 0, seededGenerationFloors.get(projectId) ?? 0);
	const next = floor + 1;
	generations.set(projectId, next);
	seededGenerationFloors.delete(projectId);
	return next;
}

function setHealth(projectId: string, next: DiskCopyHealth): void {
	healthMap.set(projectId, next);
	for (const listener of healthListeners) {
		try {
			listener(projectId, next);
		} catch {}
	}
}

/** Explicit queue health per project, independent of normal browser save status. */
export function getDiskCopyHealth(projectId: string): DiskCopyHealth {
	return healthMap.get(projectId) ?? { status: "idle", failedAttempts: 0 };
}

export function subscribeDiskCopyHealth(
	listener: (projectId: string, health: DiskCopyHealth) => void,
): () => void {
	healthListeners.add(listener);
	return () => healthListeners.delete(listener);
}

/** Race a promise against both a deadline and an AbortSignal (even if the underlying promise ignores the signal). */
function raceBounded<T>(
	run: Promise<T>,
	timeoutMs: number,
	controller: AbortController,
	label: string,
): Promise<T> {
	if (controller.signal.aborted) {
		return Promise.reject(controller.signal.reason ?? new Error(`${label} cancelled`));
	}
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			controller.signal.removeEventListener("abort", onAbort);
			fn();
		};
		const onAbort = () => {
			finish(() => reject(controller.signal.reason ?? new Error(`${label} cancelled`)));
		};
		const timer = setTimeout(() => {
			const err = new Error(`${label} timed out after ${timeoutMs}ms`);
			controller.abort(err);
			finish(() => reject(err));
		}, timeoutMs);
		controller.signal.addEventListener("abort", onAbort, { once: true });
		run.then(
			(value) => finish(() => resolve(value)),
			(error) => finish(() => reject(error)),
		);
	});
}

interface ServerWriteReceipt {
	ok?: boolean;
	status?: string;
	reason?: string;
	generation?: number;
	editedAt?: number;
	writeId?: string;
	currentGeneration?: number;
	currentEditedAt?: number;
	currentSessionId?: string;
	deletedAt?: number;
	error?: string;
}

type WriteOutcome =
	| { kind: "written"; generation: number; editedAt?: number }
	| { kind: "cancelled" }
	| { kind: "deleted" };

async function readResponseTextBounded(
	response: Response,
	deadlineMs: number,
	controller: AbortController,
): Promise<string> {
	const cancelBody = (reason: unknown) => {
		try {
			void response.body?.cancel(reason).catch(() => {});
		} catch {}
	};
	if (controller.signal.aborted) {
		cancelBody(controller.signal.reason);
		throw controller.signal.reason ?? new Error("Project backup cancelled");
	}
	const initialRemaining = deadlineMs - Date.now();
	if (initialRemaining <= 0) {
		const err = new Error(`Project backup timed out after ${timeouts.writeTimeoutMs}ms`);
		controller.abort(err);
		cancelBody(err);
		throw err;
	}
	if (!response.body) {
		return raceBounded(response.text(), initialRemaining, controller, "Project backup receipt");
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const chunks: string[] = [];
	let cancelled = false;
	const cancelReader = (reason: unknown) => {
		if (cancelled) return;
		cancelled = true;
		try {
			void reader.cancel(reason).catch(() => {});
		} catch {}
	};
	const onAbort = () => {
		cancelReader(controller.signal.reason);
	};
	controller.signal.addEventListener("abort", onAbort, { once: true });
	try {
		for (;;) {
			const remaining = deadlineMs - Date.now();
			if (remaining <= 0) {
				const err = new Error(`Project backup timed out after ${timeouts.writeTimeoutMs}ms`);
				controller.abort(err);
				cancelReader(err);
				throw err;
			}
			const { done, value } = await raceBounded(
				reader.read(),
				remaining,
				controller,
				"Project backup receipt",
			);
			if (done) break;
			if (value) chunks.push(decoder.decode(value, { stream: true }));
		}
		chunks.push(decoder.decode());
		return chunks.join("");
	} catch (error) {
		cancelReader(error);
		throw error;
	} finally {
		controller.signal.removeEventListener("abort", onAbort);
		try {
			reader.releaseLock();
		} catch {}
	}
}

function parseReceiptJson(rawText: string): ServerWriteReceipt | null {
	const trimmed = rawText.trim();
	if (!trimmed) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		throw new Error("Project backup returned malformed JSON receipt");
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("Project backup returned invalid receipt payload");
	}
	return parsed as ServerWriteReceipt;
}

function markProjectDeletedLocally(projectId: string): void {
	gone.add(projectId);
	clearScheduled(projectId);
	pending.delete(projectId);
	failures.delete(projectId);
	healthMap.delete(projectId);
	toast.dismiss(backupNotice(projectId));
}

async function write(
	projectId: string,
	initialRead: ReadCopy,
	activeGen: { current: number },
	controller: AbortController,
): Promise<WriteOutcome> {
	lastAt.set(projectId, Date.now());
	let read = initialRead;
	let copy = await raceBounded(read(), timeouts.snapshotTimeoutMs, controller, "Project snapshot");
	if (!copy || gone.has(projectId) || generations.get(projectId) !== activeGen.current) {
		return { kind: "cancelled" };
	}

	let rebased = false;
	for (;;) {
		const sentGeneration = activeGen.current;
		const sentWriteId = generateUUID();
		const sentEditedAt = copy.project?.metadata ? projectEditTime(copy.project) : NaN;
		const payload: ProjectDiskCopy = {
			...copy,
			generation: sentGeneration,
			sessionId: clientSessionId,
			writeId: sentWriteId,
		};
		const body = JSON.stringify(payload);
		lastBytes.set(projectId, body.length);

		// Bound the ENTIRE HTTP exchange — headers AND receipt body consumption — by writeTimeoutMs (B01-R2).
		const attemptDeadline = Date.now() + timeouts.writeTimeoutMs;
		const response = await raceBounded(
			fetch(`${BASE}/${encodeURIComponent(projectId)}`, {
				method: "POST",
				headers: { "X-Studio": "1", "Content-Type": "text/plain" },
				body,
				signal: controller.signal,
			}),
			timeouts.writeTimeoutMs,
			controller,
			"Project backup",
		);
		if (gone.has(projectId) || generations.get(projectId) !== sentGeneration) {
			try {
				void response.body?.cancel().catch(() => {});
			} catch {}
			return { kind: "cancelled" };
		}

		// DATA-REVIEW-02: HTTP 410 is an authoritative permanent deletion tombstone even if body is empty/unreadable.
		if (response.status === 410) {
			try {
				void response.body?.cancel().catch(() => {});
			} catch {}
			markProjectDeletedLocally(projectId);
			return { kind: "deleted" };
		}

		// Read and validate the response body strictly inside the same write deadline (B01-R1, B01-R2).
		const rawText = await readResponseTextBounded(response, attemptDeadline, controller);
		if (gone.has(projectId) || generations.get(projectId) !== sentGeneration) {
			return { kind: "cancelled" };
		}

		let receipt: ServerWriteReceipt | null = null;
		if (response.status === 409 || response.ok) {
			receipt = parseReceiptJson(rawText);
		} else {
			try {
				receipt = parseReceiptJson(rawText);
			} catch {
				receipt = null;
			}
		}

		// DATA-REVIEW-02: Permanent deletion tombstone on server — never retry or claim success.
		if (receipt?.status === "deleted") {
			markProjectDeletedLocally(projectId);
			return { kind: "deleted" };
		}

		// DATA-REVIEW-01: Explicit stale/conflict reply from server.
		if (response.status === 409 || receipt?.status === "stale") {
			const serverGen =
				typeof receipt?.currentGeneration === "number" && Number.isSafeInteger(receipt.currentGeneration)
					? receipt.currentGeneration
					: undefined;
			const serverEditedAt =
				typeof receipt?.currentEditedAt === "number" && Number.isFinite(receipt.currentEditedAt)
					? receipt.currentEditedAt
					: NaN;

			// Advance our local generation floor so subsequent genuinely newer edits exceed the disk copy.
			if (serverGen !== undefined) {
				const floored = Math.max(generations.get(projectId) ?? 0, serverGen);
				generations.set(projectId, floored);
				activeGen.current = floored;
			}

			// If this fresh session genuinely holds a newer edit than disk (e.g. after renderer restart),
			// rebase generation above the server's persisted generation and retry once with an explicit receipt.
			const canRebaseNewerEdit =
				!rebased &&
				serverGen !== undefined &&
				Number.isFinite(sentEditedAt) &&
				Number.isFinite(serverEditedAt) &&
				sentEditedAt > serverEditedAt;

			if (canRebaseNewerEdit) {
				rebased = true;
				if (gone.has(projectId)) return { kind: "cancelled" };
				const nextGen = Math.max(generations.get(projectId) ?? 0, serverGen) + 1;
				generations.set(projectId, nextGen);
				activeGen.current = nextGen;
				// If an even newer snapshot queued while we waited for the 409, pick it up now.
				const newerRead = pending.get(projectId);
				if (newerRead) {
					pending.delete(projectId);
					read = newerRead;
					const fresh = await raceBounded(read(), timeouts.snapshotTimeoutMs, controller, "Project snapshot");
					if (!fresh || gone.has(projectId) || generations.get(projectId) !== nextGen) {
						return { kind: "cancelled" };
					}
					copy = fresh;
				}
				continue;
			}

			throw new DiskCopyStaleError(
				receipt?.reason
					? `Project backup rejected as stale (${receipt.reason})`
					: "Project backup rejected as stale",
			);
		}

		if (!response.ok) {
			throw new Error(`Project backup: HTTP ${response.status}`);
		}

		// B01-R1: Production success requires a complete, matching protocol receipt — never accept
		// empty 200/204, bare {ok:true}, unread bodies, or mismatched generation/writeId/editedAt.
		if (!receipt) {
			throw new Error("Project backup returned empty or missing receipt");
		}
		if (receipt.ok === false) {
			throw new Error(receipt.error ?? "Project backup rejected");
		}
		if (!Number.isFinite(sentEditedAt)) {
			throw new Error("Project backup snapshot is missing a valid edit timestamp");
		}
		const validStatus = receipt.ok === true && receipt.status === "written";
		const validGen = typeof receipt.generation === "number" && receipt.generation === sentGeneration;
		const validWriteId = typeof receipt.writeId === "string" && receipt.writeId === sentWriteId;
		const validEditedAt =
			typeof receipt.editedAt === "number" &&
			Number.isFinite(receipt.editedAt) &&
			receipt.editedAt === sentEditedAt;
		if (!validStatus || !validGen || !validWriteId || !validEditedAt) {
			throw new Error("Project backup receipt did not confirm the saved revision");
		}

		return {
			kind: "written",
			generation: sentGeneration,
			editedAt: sentEditedAt,
		};
	}
}

function schedule(projectId: string, wait?: number): void {
	if (timers.has(projectId) || writing.has(projectId) || mediaRetentionLeases.has(projectId) || !pending.has(projectId) || gone.has(projectId)) return;
	const gap = (lastBytes.get(projectId) ?? 0) > BIG_BYTES ? BIG_GAP_MS : GAP_MS;
	timers.set(projectId, setTimeout(() => {
		timers.delete(projectId);
		void flush(projectId);
	}, wait ?? Math.max(0, (lastAt.get(projectId) ?? 0) + gap - Date.now())));
}

function flush(projectId: string): Promise<boolean> {
	if (mediaRetentionLeases.has(projectId)) return Promise.resolve(!pending.has(projectId));
	const current = writing.get(projectId);
	if (current) return current;
	const read = pending.get(projectId);
	if (!read || gone.has(projectId)) return Promise.resolve(true);
	pending.delete(projectId);
	const activeGen = { current: nextGeneration(projectId) };
	const controller = new AbortController();
	inFlightControllers.set(projectId, controller);
	const prevHealth = getDiskCopyHealth(projectId);
	setHealth(projectId, {
		...prevHealth,
		status: prevHealth.failedAttempts > 0 ? "stale" : "writing",
	});

	let retryAfter: number | undefined;
	let isStaleConflict = false;
	const saving = write(projectId, read, activeGen, controller).then((outcome) => {
		if (outcome.kind === "deleted") return false;
		if (gone.has(projectId)) return true;
		if (outcome.kind === "cancelled") return true;
		if (generations.get(projectId) !== activeGen.current) return true;
		if (failures.delete(projectId)) toast.dismiss(backupNotice(projectId));
		setHealth(projectId, {
			status: pending.has(projectId) ? "pending" : "idle",
			failedAttempts: 0,
			lastSuccessAt: Date.now(),
			lastConfirmedGeneration: outcome.generation,
			...(outcome.editedAt !== undefined ? { lastConfirmedEditedAt: outcome.editedAt } : {}),
		});
		return true;
	}).catch((error) => {
		// Deletion during a stall cancels retries and warnings for that generation.
		if (gone.has(projectId) || generations.get(projectId) !== activeGen.current) return true;
		isStaleConflict = error instanceof DiskCopyStaleError;
		const tries = failures.get(projectId) ?? 0;
		if (!isStaleConflict) {
			// Coalesce into the newest pending revision if one arrived while this write was stalled.
			if (!pending.has(projectId)) pending.set(projectId, read);
			retryAfter = timeouts.retryDelaysMs[tries];
		}
		failures.set(projectId, tries + 1);
		setHealth(projectId, {
			status: "stale",
			failedAttempts: tries + 1,
			lastSuccessAt: prevHealth.lastSuccessAt,
			lastConfirmedGeneration: prevHealth.lastConfirmedGeneration,
			lastConfirmedEditedAt: prevHealth.lastConfirmedEditedAt,
			lastError: error instanceof Error ? error.message : String(error),
		});
		if (tries === 0 && !isStaleConflict) toast.warning(t("The project backup could not be updated. Gaziyav will try again."), {
			id: backupNotice(projectId),
			duration: Infinity,
			action: { label: t("Retry"), onClick: () => {
				const timer = timers.get(projectId);
				if (timer) clearTimeout(timer);
				timers.delete(projectId);
				failures.set(projectId, 1);
				schedule(projectId, 0);
			} },
		});
		return false;
	}).finally(() => {
		if (inFlightControllers.get(projectId) === controller) inFlightControllers.delete(projectId);
		if (writing.get(projectId) === saving) writing.delete(projectId);
		const hasNewerPending = pending.has(projectId) && pending.get(projectId) !== read;
		if (
			!gone.has(projectId) &&
			(retryAfter !== undefined || !failures.has(projectId) || hasNewerPending || (isStaleConflict && pending.has(projectId)))
		) {
			schedule(projectId, retryAfter ?? (hasNewerPending ? 0 : undefined));
		}
	});
	writing.set(projectId, saving);
	return saving;
}

function clearScheduled(projectId: string): void {
	const timer = timers.get(projectId);
	if (timer) clearTimeout(timer);
	timers.delete(projectId);
}

/** Finish an older write first, then bring forward the latest pending copy. A timeout leaves the writer serialized. */
export async function flushPendingDiskCopy(projectId: string, waitMs = CHECKPOINT_WAIT_MS): Promise<boolean> {
	if (!enabled() || gone.has(projectId) || (!pending.has(projectId) && !writing.has(projectId))) return true;
	const drain = (async () => {
		const current = writing.get(projectId);
		if (current && !(await current)) return false;
		clearScheduled(projectId);
		return flush(projectId);
	})();
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([drain, new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), waitMs); })]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** Same-renderer guard between a complete native history read and media
 * reclamation. Never authorize deletion from an old/incomplete server list.
 * New mirror work stays queued and reads current storage after release. */
export async function acquireDiskMediaRetention(projectId: string): Promise<{ mediaIds: string[]; release: () => void } | null> {
	if (!enabled()) return { mediaIds: [], release() {} };
	if (writing.has(projectId) || pending.has(projectId) || mediaRetentionLeases.has(projectId)) return null;
	const token = Symbol();
	mediaRetentionLeases.set(projectId, token);
	const release = () => {
		if (mediaRetentionLeases.get(projectId) !== token) return;
		mediaRetentionLeases.delete(projectId);
		schedule(projectId);
	};
	try {
		const response = await fetch(`${BASE}/${encodeURIComponent(projectId)}/media-retention`, {
			cache: "no-store", signal: AbortSignal.timeout(5000),
		});
		if (!response.ok) throw new Error("Disk media retention unavailable");
		const data: unknown = await response.json();
		const mediaIds = (data as { mediaIds?: unknown } | null)?.mediaIds;
		if (!Array.isArray(mediaIds) || !mediaIds.every(id => typeof id === "string" && id.length > 0)) {
			throw new Error("Unverified disk media retention list");
		}
		return { mediaIds, release };
	} catch {
		release();
		return null;
	}
}

/** A close from Home can still have pending writes from the editor or an imported project. */
export async function flushPendingDiskCopies(preferred?: string): Promise<boolean> {
	const ids = new Set(preferred ? [preferred, ...writing.keys(), ...pending.keys()] : [...writing.keys(), ...pending.keys()]);
	const deadline = Date.now() + CHECKPOINT_WAIT_MS;
	let ok = true;
	for (const id of ids) {
		const left = deadline - Date.now();
		if (left <= 0) return false;
		if (!(await flushPendingDiskCopy(id, left))) ok = false;
	}
	return ok;
}

/** After a save, coalesce disk writes while keeping the most recent snapshot. */
export function copyToDiskSoon(projectId: string, read: ReadCopy): void {
	if (!enabled() || gone.has(projectId) || getKnownDeletedProjectIds().has(projectId)) return;
	pending.set(projectId, read);
	const currentHealth = getDiskCopyHealth(projectId);
	if (currentHealth.status === "idle") {
		setHealth(projectId, { ...currentHealth, status: "pending" });
	}
	if ((failures.get(projectId) ?? 0) > timeouts.retryDelaysMs.length) failures.set(projectId, 1);
	schedule(projectId);
}

/**
 * Cancel any queued or in-flight mirror write for this project and request deletion from disk.
 * Resolves `true` once the server confirms removal (or when disk mirrors are disabled), `false` if DELETE failed.
 */
export async function removeDiskCopy(projectId: string): Promise<boolean> {
	gone.add(projectId);
	seededGenerationFloors.delete(projectId);
	nextGeneration(projectId);
	clearScheduled(projectId);
	pending.delete(projectId);
	failures.delete(projectId);
	healthMap.delete(projectId);
	toast.dismiss(backupNotice(projectId));

	const activeController = inFlightControllers.get(projectId);
	if (activeController) {
		activeController.abort(new Error("Project deleted"));
	}
	if (!enabled()) return true;

	const inFlight = writing.get(projectId);
	if (inFlight) {
		await Promise.race([
			inFlight.catch(() => {}),
			new Promise<void>((resolve) => setTimeout(resolve, 250)),
		]);
	}
	if (!gone.has(projectId)) return true;

	const deleteController = new AbortController();
	try {
		const response = await raceBounded(
			fetch(`${BASE}/${encodeURIComponent(projectId)}`, {
				method: "DELETE",
				headers: { "X-Studio": "1" },
				signal: deleteController.signal,
			}),
			timeouts.deleteTimeoutMs,
			deleteController,
			"Project backup delete",
		);
		return response.ok;
	} catch {
		return false;
	}
}

function parse(raw: string): ProjectDiskCopy | null {
	try {
		const copy = JSON.parse(raw) as ProjectDiskCopy | null;
		return copy?.project?.metadata?.id ? copy : null;
	} catch {
		return null;
	}
}

/** One project's copy, or null. */
export async function readDiskCopy(projectId: string, signal?: AbortSignal): Promise<ProjectDiskCopy | null> {
	if (!enabled()) return null;
	const raw = await fetch(`${BASE}/${encodeURIComponent(projectId)}`, { cache: "no-store", signal })
		.then((res) => (res.ok ? res.text() : "null"))
		.catch(() => "null");
	const copy = parse(raw);
	if (
		copy &&
		copy.project?.metadata?.id === projectId &&
		typeof copy.generation === "number" &&
		Number.isSafeInteger(copy.generation) &&
		copy.generation > 0
	) {
		if (writing.has(projectId)) {
			seededGenerationFloors.set(projectId, Math.max(seededGenerationFloors.get(projectId) ?? 0, copy.generation));
		} else {
			generations.set(projectId, Math.max(generations.get(projectId) ?? 0, copy.generation));
		}
	}
	return copy;
}

/** The projects that have a copy on disk; null when the app server can't be asked (then nothing is decided). */
export async function listDiskCopies(): Promise<Set<string> | null> {
	if (!enabled()) return null;
	const list = (await fetch(BASE, { cache: "no-store", signal: AbortSignal.timeout(2500) })
		.then((res) => (res.ok ? res.json() : null))
		.catch(() => null)) as Array<{ id: string; savedAt: number }> | null;
	if (!Array.isArray(list)) return null;
	const deleted = getKnownDeletedProjectIds();
	return new Set(list.map((entry) => entry.id).filter((id) => !gone.has(id) && !deleted.has(id)));
}

/** A copy written now (a project from an older version that has none yet). */
export async function writeDiskCopyNow(projectId: string, read: ReadCopy): Promise<void> {
	if (!enabled() || timers.has(projectId) || gone.has(projectId) || getKnownDeletedProjectIds().has(projectId)) return;
	pending.set(projectId, read);
	await flush(projectId);
}

/** Test helper: reset all in-memory mirror state (simulates a cold renderer restart). */
export function resetDiskCopiesForTests(): void {
	for (const timer of timers.values()) clearTimeout(timer);
	timers.clear();
	for (const controller of inFlightControllers.values()) {
		try { controller.abort(new Error("Renderer restarted")); } catch {}
	}
	inFlightControllers.clear();
	lastAt.clear();
	lastBytes.clear();
	gone.clear();
	pending.clear();
	writing.clear();
	mediaRetentionLeases.clear();
	generations.clear();
	seededGenerationFloors.clear();
	failures.clear();
	healthMap.clear();
	clientSessionId = generateUUID();
}

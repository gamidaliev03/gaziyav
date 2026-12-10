"use client";

// The library rows' downloads as the user sees them (like iCloud Photos: everything looks installed): the rows in view
// ask for their files in the background, a row the pointer rests on comes first, a row shows a short progress ring
// while its file comes down, and the cloud mark shows only offline, on what isn't on this Mac.
// DATA-12: Reconciles watched IDs against authoritative server responses in bounded batches, tracks cache generation
// and request sequence to discard stale/out-of-order responses, invalidates immediately on manual clear or LRU eviction,
// and avoids bulk-repopulating right after a deliberate clear.
import { useEffect, useSyncExternalStore } from "react";

export interface DownloadsSnapshot {
	downloading: Record<string, number>;
	cached: ReadonlySet<string>;
	offline: boolean;
	generation: number;
}

const BATCH_SIZE = 60;

let snap: DownloadsSnapshot = { downloading: {}, cached: new Set(), offline: false, generation: 0 };
const listeners = new Set<() => void>();
const invalidationListeners = new Set<() => void>();
const watched = new Map<string, number>();
const pendingRetryIds = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let requestSeq = 0;
let appliedSeq = 0;
let invalidationSeq = 0;
let knownGeneration = 0;
let suppressAutoPrefetch = false;
let lifecycleBound = false;

function isNavigatorOffline(): boolean {
	return typeof navigator !== "undefined" && navigator.onLine === false;
}

function emit(next: DownloadsSnapshot) {
	snap = next;
	for (const l of listeners) l();
}

function stopPollTimer() {
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
}

function schedulePoll(delayMs: number, options?: { onlyFailed?: boolean }) {
	if (watched.size === 0) {
		stopPollTimer();
		return;
	}
	stopPollTimer();
	timer = setTimeout(() => {
		void poll(options);
	}, delayMs);
}

function bindLifecycleEvents() {
	if (lifecycleBound || typeof window === "undefined") return;
	lifecycleBound = true;
	window.addEventListener("online", () => {
		emit({ ...snap, offline: false });
		if (watched.size > 0) void poll();
	});
	window.addEventListener("offline", () => {
		emit({ ...snap, offline: true });
	});
	window.addEventListener("focus", () => {
		if (watched.size > 0) void poll();
	});
	window.addEventListener("gz:content-cache-invalidated", (event) => {
		const detail = (event as CustomEvent<{ ids?: string[]; generation?: number; reason?: "clear" | "evict" }>).detail;
		invalidateLibraryAvailability(detail);
	});
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "visible" && watched.size > 0) {
				void poll();
			}
		});
	}
}

/**
 * Authoritatively reconciles watched cloud IDs in bounded batches.
 * Reconciles ONLY IDs belonging to valid successful batches; preserves last-known state for rows in failed batches
 * and tracks failed IDs for targeted retry.
 * Discards stale/out-of-order responses so an older poll can never resurrect an evicted or cleared ID.
 */
export async function reconcileDownloadsNow(options?: { onlyFailed?: boolean }): Promise<void> {
	await poll(options);
}

/** Retries only watched IDs whose previous reconciliation batch failed. */
export async function retryFailedDownloadsNow(): Promise<void> {
	await poll({ onlyFailed: true });
}

/** Returns currently watched IDs awaiting retry after a failed reconciliation batch. */
export function getPendingRetryIds(): ReadonlySet<string> {
	return new Set(pendingRetryIds);
}

interface ValidBatchReply {
	batch: string[];
	cached: string[];
	downloading: Record<string, number>;
	offline: boolean;
	generation: number | undefined;
}

function parseBatchReply(batch: string[], raw: unknown): ValidBatchReply | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const d = raw as Record<string, unknown>;
	if (d.cached !== undefined && !Array.isArray(d.cached)) return null;
	if (
		d.downloading !== undefined &&
		(typeof d.downloading !== "object" || d.downloading === null || Array.isArray(d.downloading))
	) {
		return null;
	}
	if (d.generation !== undefined && (typeof d.generation !== "number" || !Number.isFinite(d.generation))) {
		return null;
	}
	const cached = Array.isArray(d.cached)
		? d.cached.filter((id): id is string => typeof id === "string")
		: [];
	const downloading: Record<string, number> = {};
	if (d.downloading && typeof d.downloading === "object") {
		for (const [id, value] of Object.entries(d.downloading as Record<string, unknown>)) {
			if (typeof value === "number" && Number.isFinite(value)) {
				downloading[id] = value;
			}
		}
	}
	return {
		batch,
		cached,
		downloading,
		offline: Boolean(d.offline),
		generation: typeof d.generation === "number" ? d.generation : undefined,
	};
}

async function poll(options?: { onlyFailed?: boolean }): Promise<void> {
	timer = null;
	const onlyFailed = Boolean(options?.onlyFailed);
	const ids = onlyFailed
		? [...pendingRetryIds].filter((id) => watched.has(id))
		: [...watched.keys()];
	if (!ids.length) {
		if (watched.size > 0 && onlyFailed) {
			const hasActiveDownloads = Object.keys(snap.downloading).length > 0;
			const hasUncachedWatched = [...watched.keys()].some((id) => !snap.cached.has(id));
			schedulePoll(hasActiveDownloads ? 300 : hasUncachedWatched ? 1500 : 4000);
		}
		return;
	}

	const seq = ++requestSeq;
	const startInvalidation = invalidationSeq;
	const batchReplies: ValidBatchReply[] = [];
	const failedBatchIds = new Set<string>();
	let serverOffline = false;

	for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
		const batch = ids.slice(offset, offset + BATCH_SIZE);
		try {
			const r = await fetch(`/api/library/progress?ids=${batch.map(encodeURIComponent).join(",")}`, {
				cache: "no-store",
			});
			if (!r.ok) {
				for (const id of batch) failedBatchIds.add(id);
				continue;
			}
			const parsed = parseBatchReply(batch, await r.json());
			if (!parsed) {
				for (const id of batch) failedBatchIds.add(id);
				continue;
			}
			batchReplies.push(parsed);
			if (parsed.offline) serverOffline = true;
		} catch {
			for (const id of batch) failedBatchIds.add(id);
			if (isNavigatorOffline()) serverOffline = true;
		}
	}

	// Discard stale/out-of-order responses or any response that started before an invalidation!
	if (seq < appliedSeq || invalidationSeq !== startInvalidation) {
		return;
	}

	let maxObservedGen: number | undefined;
	for (const reply of batchReplies) {
		if (reply.generation !== undefined) {
			maxObservedGen =
				maxObservedGen === undefined ? reply.generation : Math.max(maxObservedGen, reply.generation);
		}
	}

	if (maxObservedGen !== undefined && maxObservedGen < knownGeneration) {
		return;
	}

	const authoritativeGenFloor =
		maxObservedGen !== undefined ? Math.max(knownGeneration, maxObservedGen) : knownGeneration;

	const verifiedIds = new Set<string>();
	const authoritativeCached = new Set<string>();
	const authoritativeDownloading: Record<string, number> = {};
	let anyAuthoritativeBatch = false;

	for (const reply of batchReplies) {
		// If a later batch in the same poll observed a newer cache generation, earlier-generation
		// batch replies are stale and must be retried rather than applied as authoritative.
		if (reply.generation !== undefined && reply.generation < authoritativeGenFloor) {
			for (const id of reply.batch) failedBatchIds.add(id);
			continue;
		}
		anyAuthoritativeBatch = true;
		const batchSet = new Set(reply.batch);
		for (const id of reply.batch) verifiedIds.add(id);
		for (const id of reply.cached) {
			if (batchSet.has(id)) authoritativeCached.add(id);
		}
		for (const [id, value] of Object.entries(reply.downloading)) {
			if (batchSet.has(id)) authoritativeDownloading[id] = value;
		}
	}

	// Update pending retry set: clear verified IDs, retain still-watched failed IDs.
	for (const id of verifiedIds) pendingRetryIds.delete(id);
	for (const id of failedBatchIds) {
		if (watched.has(id)) pendingRetryIds.add(id);
	}

	const generationChanged = maxObservedGen !== undefined && maxObservedGen > knownGeneration;

	if (anyAuthoritativeBatch) {
		appliedSeq = seq;
		if (generationChanged && maxObservedGen !== undefined) {
			knownGeneration = maxObservedGen;
		}

		// Preserve last-known cached state for watched IDs that were NOT verified in this poll
		// (e.g., rows from failed batches or outside a targeted retry). When generation advances,
		// drop unwatched IDs so stale cached status never lingers outside the watched set.
		const nextCached = new Set<string>();
		for (const id of snap.cached) {
			if (!generationChanged || watched.has(id)) {
				nextCached.add(id);
			}
		}
		for (const id of verifiedIds) {
			if (authoritativeCached.has(id)) nextCached.add(id);
			else nextCached.delete(id);
		}

		// Reconcile downloading progress ONLY for verified IDs; preserve in-progress state for unverified rows.
		const nextDownloading: Record<string, number> = {};
		for (const [id, value] of Object.entries(snap.downloading)) {
			if (!verifiedIds.has(id) && watched.has(id)) {
				nextDownloading[id] = value;
			}
		}
		for (const [id, value] of Object.entries(authoritativeDownloading)) {
			nextDownloading[id] = value;
		}

		emit({
			downloading: nextDownloading,
			cached: nextCached,
			offline: serverOffline || isNavigatorOffline(),
			generation: knownGeneration,
		});
	} else if ((serverOffline || isNavigatorOffline()) !== snap.offline) {
		emit({ ...snap, offline: serverOffline || isNavigatorOffline() });
	}

	if (watched.size === 0) return;
	// If a targeted retry observed a newer server generation, re-verify all other watched IDs too.
	if (onlyFailed && generationChanged) {
		schedulePoll(60);
		return;
	}
	if (pendingRetryIds.size > 0) {
		schedulePoll(500, { onlyFailed: true });
		return;
	}
	const hasActiveDownloads = Object.keys(snap.downloading).length > 0;
	const hasUncachedWatched = [...watched.keys()].some((id) => !snap.cached.has(id));
	// Fast while downloading; moderate when rows remain in cloud; slow reconciliation heartbeat when all watched are cached
	// so background LRU evictions are reflected without restarting the renderer.
	schedulePoll(hasActiveDownloads ? 300 : hasUncachedWatched ? 1500 : 4000);
}

/**
 * Invalidate cached library availability immediately after manual clearing or eviction (DATA-12).
 * Bumps invalidation sequence so in-flight polls started before invalidation cannot resurrect evicted IDs.
 */
export function invalidateLibraryAvailability(options?: {
	ids?: readonly string[];
	generation?: number;
	reason?: "clear" | "evict";
}): void {
	invalidationSeq++;
	if (typeof options?.generation === "number" && Number.isFinite(options.generation)) {
		knownGeneration = Math.max(knownGeneration, options.generation);
	}
	if (options?.reason === "clear") {
		suppressAutoPrefetch = true;
	}
	const nextCached = new Set<string>(snap.cached);
	if (options?.ids && options.ids.length > 0) {
		for (const id of options.ids) {
			nextCached.delete(id);
			pendingRetryIds.delete(id);
		}
	} else {
		nextCached.clear();
		pendingRetryIds.clear();
	}
	emit({
		downloading: snap.downloading,
		cached: nextCached,
		offline: snap.offline || isNavigatorOffline(),
		generation: knownGeneration,
	});
	for (const listener of invalidationListeners) {
		try {
			listener();
		} catch {}
	}
	if (watched.size > 0) {
		schedulePoll(60);
	}
}

/** Subscribe to cache invalidation events (e.g., to clear cached /api/library/index in library-view). */
export function onLibraryAvailabilityInvalidated(listener: () => void): () => void {
	invalidationListeners.add(listener);
	return () => invalidationListeners.delete(listener);
}

/** Look again soon (▶, hover, or a double-click just started a download). */
export function kickDownloads() {
	if (watched.size === 0) return;
	schedulePoll(120);
}

/** Whether bulk auto-prefetch is suppressed because the user deliberately cleared downloaded media. */
export function isAutoPrefetchSuppressed(): boolean {
	return suppressAutoPrefetch;
}

/** Current external-store snapshot (for tests and imperative checks). */
export function getDownloadsSnapshot(): DownloadsSnapshot {
	return snap;
}

/** Imperative watch helper (also used by useRowDownload and unit tests); returns unsubscribe. */
export function watchLibraryId(id: string, options?: { initiallyCached?: boolean }): () => void {
	bindLifecycleEvents();
	if (options?.initiallyCached && !snap.cached.has(id) && invalidationSeq === 0) {
		const nextCached = new Set<string>(snap.cached);
		nextCached.add(id);
		emit({ ...snap, cached: nextCached });
	}
	watched.set(id, (watched.get(id) ?? 0) + 1);
	if (!timer) schedulePoll(60);
	return () => {
		const n = (watched.get(id) ?? 1) - 1;
		if (n > 0) watched.set(id, n);
		else {
			watched.delete(id);
			pendingRetryIds.delete(id);
		}
		if (watched.size === 0) stopPollTimer();
	};
}

const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => listeners.delete(l);
};

/** A row's download: its progress (0…1) while it comes down, whether it is on this Mac now, and whether offline. */
export function useRowDownload(
	id: string,
	remote: boolean,
	initiallyCached = false,
): { progress: number | null; cached: boolean; offline: boolean } {
	useEffect(() => {
		if (!remote) return;
		return watchLibraryId(id, { initiallyCached });
	}, [id, remote, initiallyCached]);
	const s = useSyncExternalStore(subscribe, () => snap, () => snap);
	return { progress: s.downloading[id] ?? null, cached: s.cached.has(id), offline: s.offline };
}

let pending: string[] = [];
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
/** The rows now in view, in the background (asked once the list stops moving for a moment). */
export function prefetchInView(ids: string[]) {
	// After a deliberate clear in Settings, avoid immediately repopulating the entire cache (DATA-12).
	if (suppressAutoPrefetch) return;
	pending = ids;
	if (prefetchTimer) clearTimeout(prefetchTimer);
	prefetchTimer = setTimeout(() => {
		if (suppressAutoPrefetch) return;
		const wanted = pending.filter((id) => !snap.cached.has(id));
		if (!wanted.length) return;
		void fetch("/api/library/prefetch-rows", {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Studio": "1" },
			body: JSON.stringify({ ids: wanted }),
		})
			.then(() => kickDownloads())
			.catch(() => {});
	}, 250);
}

/** Reset module state for isolated unit tests. */
export function resetDownloadsForTests(): void {
	stopPollTimer();
	if (prefetchTimer) {
		clearTimeout(prefetchTimer);
		prefetchTimer = null;
	}
	watched.clear();
	pendingRetryIds.clear();
	pending = [];
	requestSeq = 0;
	appliedSeq = 0;
	invalidationSeq = 0;
	knownGeneration = 0;
	suppressAutoPrefetch = false;
	emit({ downloading: {}, cached: new Set(), offline: false, generation: 0 });
}

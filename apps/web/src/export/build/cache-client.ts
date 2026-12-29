// The page's side of the kept stretches (the server's: export/server/build-cache.ts) and
// structured cache clear/info helpers for export & downloaded media caches (DATA-11).
import { decodeEntry, type EntryHead, type EntryPacket } from "./entry";

const HEADERS = { "x-studio": "1" };

export interface KeptInfo {
	head: EntryHead;
	bytes: number;
}

export interface BuildCache {
	/** what this app build is: part of every key */
	salt: string;
	have: (keys: readonly string[], signal?: AbortSignal) => Promise<Map<string, KeptInfo>>;
	get: (key: string, signal?: AbortSignal) => Promise<{ head: EntryHead; packets: EntryPacket[]; bytes: number } | null>;
	put: (key: string, entry: Uint8Array, signal?: AbortSignal) => Promise<boolean>;
}

export interface BuildCacheInfo {
	salt: string;
	bytes: number;
	count: number;
	limit: number;
}

export interface ContentCacheInfo {
	bytes: number;
	files: number;
	limit: number;
	generation?: number;
}

export interface CacheInfoResult<TInfo> {
	ok: boolean;
	info: TInfo | null;
	status?: number;
	error?: string;
}

export interface CacheClearResult<TInfo> {
	ok: boolean;
	cleared: number;
	failed: number;
	remaining: number;
	freedBytes?: number;
	remainingBytes?: number;
	protectedBytes?: number;
	partial?: boolean;
	refreshFailed?: boolean;
	status?: number;
	info: TInfo | null;
	error?: string;
}

const isNonNegFinite = (v: unknown): v is number =>
	typeof v === "number" && Number.isFinite(v) && v >= 0;

function isValidBuildCacheInfo(value: unknown): value is BuildCacheInfo {
	if (!value || typeof value !== "object") return false;
	const v = value as Partial<BuildCacheInfo>;
	return (
		typeof v.salt === "string" &&
		v.salt.length > 0 &&
		isNonNegFinite(v.bytes) &&
		isNonNegFinite(v.count) &&
		isNonNegFinite(v.limit)
	);
}

function isValidContentCacheInfo(value: unknown): value is ContentCacheInfo {
	if (!value || typeof value !== "object") return false;
	const v = value as Partial<ContentCacheInfo>;
	return (
		isNonNegFinite(v.bytes) &&
		isNonNegFinite(v.limit) &&
		(v.files === undefined || isNonNegFinite(v.files))
	);
}

let pendingExportClear: Promise<CacheClearResult<BuildCacheInfo>> | null = null;
let pendingContentClear: Promise<CacheClearResult<ContentCacheInfo>> | null = null;

/** Read export build cache info with explicit status/shape validation (DATA-11). */
export async function readExportCacheInfo(signal?: AbortSignal): Promise<CacheInfoResult<BuildCacheInfo>> {
	try {
		signal?.throwIfAborted();
		const response = await fetch("/api/export/cache", { method: "GET", headers: HEADERS, signal });
		if (!response.ok) {
			return { ok: false, info: null, status: response.status, error: `HTTP ${response.status}` };
		}
		const body: unknown = await response.json();
		if (!isValidBuildCacheInfo(body)) {
			return { ok: false, info: null, status: response.status, error: "Invalid export cache response" };
		}
		return { ok: true, info: body, status: response.status };
	} catch (error) {
		return { ok: false, info: null, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * Clear export build cache with per-row request serialization and explicit structured outcomes (DATA-11).
 * Double activation while a clear is already in flight shares the single network request.
 */
export function clearExportCache(options?: {
	days?: number;
	previous?: BuildCacheInfo | null;
}): Promise<CacheClearResult<BuildCacheInfo>> {
	if (pendingExportClear) return pendingExportClear;
	const run = (async (): Promise<CacheClearResult<BuildCacheInfo>> => {
		const query = options?.days ? `?days=${options.days}` : "";
		try {
			const response = await fetch(`/api/export/cache${query}`, { method: "DELETE", headers: HEADERS });
			if (!response.ok) {
				let message = `HTTP ${response.status}`;
				try {
					const errBody = (await response.json()) as { error?: unknown } | null;
					if (typeof errBody?.error === "string" && errBody.error) message = errBody.error;
				} catch {}
				return {
					ok: false,
					cleared: 0,
					failed: 1,
					remaining: options?.previous?.count ?? -1,
					remainingBytes: options?.previous?.bytes,
					status: response.status,
					info: null,
					error: message,
				};
			}
			let body: unknown;
			try {
				body = await response.json();
			} catch {
				return {
					ok: false,
					cleared: 0,
					failed: 1,
					remaining: options?.previous?.count ?? -1,
					remainingBytes: options?.previous?.bytes,
					status: response.status,
					info: null,
					error: "Malformed export cache response",
				};
			}
			if (!isValidBuildCacheInfo(body)) {
				return {
					ok: false,
					cleared: 0,
					failed: 1,
					remaining: options?.previous?.count ?? -1,
					remainingBytes: options?.previous?.bytes,
					status: response.status,
					info: null,
					error: "Invalid export cache response shape",
				};
			}
			const cleared = options?.previous ? Math.max(0, options.previous.count - body.count) : 0;
			const freedBytes = options?.previous ? Math.max(0, options.previous.bytes - body.bytes) : undefined;
			return {
				ok: true,
				cleared,
				failed: 0,
				remaining: body.count,
				...(freedBytes !== undefined ? { freedBytes } : {}),
				remainingBytes: body.bytes,
				partial: body.count > 0,
				status: response.status,
				info: body,
			};
		} catch (error) {
			return {
				ok: false,
				cleared: 0,
				failed: 1,
				remaining: options?.previous?.count ?? -1,
				remainingBytes: options?.previous?.bytes,
				info: null,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	})();
	const wrapped = run.finally(() => {
		if (pendingExportClear === wrapped) pendingExportClear = null;
	});
	pendingExportClear = wrapped;
	return wrapped;
}

/** Read downloaded media (content cloud) cache info with status & shape validation (DATA-11). */
export async function readContentCacheInfo(): Promise<CacheInfoResult<ContentCacheInfo>> {
	try {
		const response = await fetch("/api/content/cache", { method: "GET", headers: HEADERS });
		if (!response.ok) {
			return { ok: false, info: null, status: response.status, error: `HTTP ${response.status}` };
		}
		const body: unknown = await response.json();
		if (!isValidContentCacheInfo(body)) {
			return { ok: false, info: null, status: response.status, error: "Invalid downloaded media cache response" };
		}
		return {
			ok: true,
			info: {
				bytes: body.bytes,
				files: typeof body.files === "number" ? body.files : 0,
				limit: body.limit,
				...(typeof body.generation === "number" ? { generation: body.generation } : {}),
			},
			status: response.status,
		};
	} catch (error) {
		return { ok: false, info: null, error: error instanceof Error ? error.message : String(error) };
	}
}

function emitContentCacheInvalidated(generation?: number): void {
	try {
		if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
			window.dispatchEvent(
				new CustomEvent("gz:content-cache-invalidated", {
					detail: { reason: "clear", ...(generation !== undefined ? { generation } : {}) },
				}),
			);
		}
	} catch {}
}

/**
 * Clear downloaded media (content cloud) cache with per-row serialization and explicit outcomes (DATA-11, DATA-12).
 * Distinguishes deletion failure, confirmed deletion with unknown remaining size (`refreshFailed`), and partial clearance.
 */
export function clearContentCache(options?: {
	/** Force a follow-up GET /api/content/cache to confirm residual size when DELETE does not include it. */
	forceRefresh?: boolean;
}): Promise<CacheClearResult<ContentCacheInfo>> {
	if (pendingContentClear) return pendingContentClear;
	const run = (async (): Promise<CacheClearResult<ContentCacheInfo>> => {
		try {
			const response = await fetch("/api/content/cache", { method: "DELETE", headers: HEADERS });
			let body: Record<string, unknown> | null = null;
			try {
				const parsed: unknown = await response.json();
				body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
			} catch {
				body = null;
			}
			if (!response.ok) {
				const errMsg = typeof body?.error === "string" && body.error ? body.error : `HTTP ${response.status}`;
				return {
					ok: false,
					cleared: isNonNegFinite(body?.cleared) ? body.cleared : 0,
					failed: isNonNegFinite(body?.failed) ? Math.max(1, body.failed) : 1,
					remaining: isNonNegFinite(body?.remaining) ? body.remaining : -1,
					...(isNonNegFinite(body?.freedBytes) ? { freedBytes: body.freedBytes } : {}),
					...(isNonNegFinite(body?.remainingBytes) ? { remainingBytes: body.remainingBytes } : {}),
					...(isNonNegFinite(body?.protectedBytes) ? { protectedBytes: body.protectedBytes } : {}),
					status: response.status,
					info: null,
					error: errMsg,
				};
			}
			if (!body) {
				return {
					ok: false,
					cleared: 0,
					failed: 1,
					remaining: -1,
					status: response.status,
					info: null,
					error: "Malformed downloaded media cache response",
				};
			}
			const freedBytes = isNonNegFinite(body.freedBytes)
				? body.freedBytes
				: isNonNegFinite(body.freed)
					? body.freed
					: undefined;
			if (freedBytes === undefined && !isNonNegFinite(body.cleared)) {
				return {
					ok: false,
					cleared: 0,
					failed: 1,
					remaining: -1,
					status: response.status,
					info: null,
					error: "Invalid downloaded media cache clear response",
				};
			}
			const cleared = isNonNegFinite(body.cleared) ? body.cleared : freedBytes && freedBytes > 0 ? 1 : 0;
			const failed = isNonNegFinite(body.failed) ? body.failed : 0;
			const protectedBytes = isNonNegFinite(body.protectedBytes) ? body.protectedBytes : 0;
			const generation = typeof body.generation === "number" ? body.generation : undefined;

			// Invalidate renderer library availability immediately on any confirmed deletion (DATA-12).
			if (body.ok !== false) {
				emitContentCacheInvalidated(generation);
			}

			const hasInlineInfo =
				!options?.forceRefresh &&
				isNonNegFinite(body.remainingBytes) &&
				isNonNegFinite(body.limit) &&
				isNonNegFinite(body.remaining);

			if (hasInlineInfo) {
				const remaining = body.remaining as number;
				const remainingBytes = body.remainingBytes as number;
				const limit = body.limit as number;
				const ok = body.ok !== false && failed === 0;
				return {
					ok,
					cleared,
					failed,
					remaining,
					freedBytes: freedBytes ?? 0,
					remainingBytes,
					protectedBytes,
					partial: remaining > 0 || protectedBytes > 0 || failed > 0,
					status: response.status,
					info: { bytes: remainingBytes, files: remaining, limit, ...(generation !== undefined ? { generation } : {}) },
					...(typeof body.error === "string" ? { error: body.error } : {}),
				};
			}

			// Otherwise perform a follow-up GET to read remaining cache size; distinguish refresh failure from delete failure.
			const refreshed = await readContentCacheInfo();
			const ok = body.ok !== false && failed === 0;
			if (!refreshed.ok || !refreshed.info) {
				return {
					ok,
					cleared,
					failed,
					remaining: isNonNegFinite(body.remaining) ? body.remaining : -1,
					freedBytes: freedBytes ?? 0,
					protectedBytes,
					partial: protectedBytes > 0 || failed > 0,
					refreshFailed: true,
					status: response.status,
					info: null,
					error: refreshed.error ?? "Cleared, but could not refresh cache size",
				};
			}
			return {
				ok,
				cleared,
				failed,
				remaining: refreshed.info.files,
				freedBytes: freedBytes ?? 0,
				remainingBytes: refreshed.info.bytes,
				protectedBytes,
				partial: refreshed.info.files > 0 || protectedBytes > 0 || failed > 0,
				status: response.status,
				info: refreshed.info,
				...(typeof body.error === "string" ? { error: body.error } : {}),
			};
		} catch (error) {
			return {
				ok: false,
				cleared: 0,
				failed: 1,
				remaining: -1,
				info: null,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	})();
	const wrapped = run.finally(() => {
		if (pendingContentClear === wrapped) pendingContentClear = null;
	});
	pendingContentClear = wrapped;
	return wrapped;
}

export async function buildCacheInfo(clear?: { days?: number }): Promise<BuildCacheInfo | null> {
	if (clear) {
		const res = await clearExportCache(clear);
		return res.ok ? res.info : null;
	}
	const res = await readExportCacheInfo();
	return res.ok ? res.info : null;
}

/** The cache, or null where there is none (a browser without the app's server, an older app). */
export async function openBuildCache(signal?: AbortSignal): Promise<BuildCache | null> {
	const status = await readExportCacheInfo(signal);
	const info = status.ok && !signal?.aborted ? status.info : null;
	if (!info) return null;
	return {
		salt: info.salt,
		have: async (keys, signal) => {
			const out = new Map<string, KeptInfo>();
			try {
				// (asked in parts: a two-hour film has a few thousand stretches)
				for (let at = 0; at < keys.length; at += 2000) {
					signal?.throwIfAborted();
					const response = await fetch("/api/export/cache", { method: "POST", headers: { ...HEADERS, "content-type": "application/json" }, body: JSON.stringify({ keys: keys.slice(at, at + 2000) }), signal });
					if (!response.ok) break;
					const { have } = (await response.json()) as { have?: Record<string, KeptInfo> };
					signal?.throwIfAborted();
					for (const [key, value] of Object.entries(have ?? {})) out.set(key, value);
				}
			} catch {}
			return out;
		},
		get: async (key, signal) => {
			try {
				signal?.throwIfAborted();
				const response = await fetch(`/api/export/cache?key=${key}`, { headers: HEADERS, signal });
				if (!response.ok) return null;
				const bytes = new Uint8Array(await response.arrayBuffer());
				signal?.throwIfAborted();
				const entry = decodeEntry(bytes);
				return entry && entry.head.key === key ? { ...entry, bytes: bytes.length } : null;
			} catch {
				return null;
			}
		},
		put: async (key, entry, signal) => {
			try {
				signal?.throwIfAborted();
				const response = await fetch(`/api/export/cache?key=${key}`, { method: "PUT", headers: HEADERS, body: entry as unknown as BodyInit, signal });
				const kept = response.ok && ((await response.json()) as { kept?: boolean }).kept === true;
				return !signal?.aborted && kept;
			} catch {
				return false;
			}
		},
	};
}

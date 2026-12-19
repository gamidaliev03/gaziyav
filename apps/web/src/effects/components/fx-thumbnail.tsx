"use client";

import { useEffect, useRef } from "react";
import type { EffectPass, EffectTimeContext } from "@/effects/types";
import { gpuRenderer, isGpuAvailable } from "@/services/renderer/gpu-renderer";
import { defineShaderSource } from "@/effects/shader-sources";
import { useJobsStore } from "@/jobs/store";
import { engineGpuDevice, whenShadersReady } from "@/services/renderer/compositor/pipeline-warmup";
import { onMemoryPressure } from "@/platform/memory-pressure";
import { byTier } from "@/platform/hardware-client";

// Tiles composite the result over a checkerboard: the thumbnail canvas is
// opaque, so masks / keys would otherwise look like the untouched photo.
const THUMB_MATTE = "studio.thumbMatte";
defineShaderSource({
	id: THUMB_MATTE,
	wgsl: /* wgsl */ `
fn effect(uv: vec2f) -> vec4f {
    let c = src(uv);
    let cell = floor(uv * fx.resolution / 10.0);
    let checker = select(0.22, 0.32, (cell.x + cell.y) % 2.0 > 0.5);
    return vec4f(mix(vec3f(checker), c.rgb, c.a), 1.0);
}`,
});

/** Tile render size (px). Tiles are ~90–110 css px wide, so this stays sharp on Retina. */
const SIZE = 192;
const PREVIEW_IMAGE_PATH = "/effects/preview.jpg";
const SOURCE_BYTES_PER_PHOTO = SIZE * SIZE * 4 * 2;
const SOURCE_BYTE_BUDGET = 16 * 1024 * 1024;
export const THUMBNAIL_SOURCE_MAX_RETRIES = 3;
const SOURCE_RETRY_DELAYS_MS = [400, 1200, 3000] as const;

export type Sources = { a: OffscreenCanvas; b: OffscreenCanvas };
interface SourceCacheEntry {
	sources: Sources;
	bytes: number;
}

/** Per preview photo (the default portrait, or a theme's photo): completed sources under a byte budget. */
const sourcesByPhoto = new Map<string, SourceCacheEntry>();
/** Only currently in-flight image loads; always cleared on settle via ownership check. */
const loadingByPhoto = new Map<string, Promise<Sources | null>>();
let sourceCacheBytes = 0;

function evictSourcesToBudget(limit: number): void {
	for (const [photo, entry] of sourcesByPhoto) {
		if (sourceCacheBytes <= limit) break;
		sourcesByPhoto.delete(photo);
		sourceCacheBytes -= entry.bytes;
	}
}

export function getThumbnailSourceCacheStats(): {
	cachedCount: number;
	cachedBytes: number;
	pendingCount: number;
} {
	return {
		cachedCount: sourcesByPhoto.size,
		cachedBytes: sourceCacheBytes,
		pendingCount: loadingByPhoto.size,
	};
}

export function resetThumbnailSourcesForTest(): void {
	sourcesByPhoto.clear();
	loadingByPhoto.clear();
	sourceCacheBytes = 0;
}

/** Two test frames of a photo: the photo and a recoloured, mirrored copy (transition "B"). */
export function loadThumbnailSources(photo: string = PREVIEW_IMAGE_PATH): Promise<Sources | null> {
	const loaded = sourcesByPhoto.get(photo);
	if (loaded) {
		sourcesByPhoto.delete(photo);
		sourcesByPhoto.set(photo, loaded);
		return Promise.resolve(loaded.sources);
	}
	const inFlight = loadingByPhoto.get(photo);
	if (inFlight) return inFlight;

	const loading = new Promise<Sources | null>((resolve) => {
		let settled = false;
		const finish = (result: Sources | null) => {
			if (settled) return;
			settled = true;
			resolve(result);
		};
		try {
			const image = new Image();
			image.onload = () => {
				try {
					const a = new OffscreenCanvas(SIZE, SIZE);
					// A photo that isn't square is cropped to its middle (object-fit: cover).
					const side = Math.min(image.naturalWidth, image.naturalHeight) || SIZE;
					const sx = (image.naturalWidth - side) / 2;
					const sy = (image.naturalHeight - side) / 2;
					const ctxA = a.getContext("2d");
					if (!ctxA) {
						finish(null);
						return;
					}
					ctxA.drawImage(image, sx, sy, side, side, 0, 0, SIZE, SIZE);
					const b = new OffscreenCanvas(SIZE, SIZE);
					const ctxB = b.getContext("2d");
					if (ctxB) {
						ctxB.filter = "hue-rotate(160deg) saturate(1.3)";
						ctxB.translate(SIZE, 0);
						ctxB.scale(-1, 1);
						ctxB.drawImage(image, sx, sy, side, side, 0, 0, SIZE, SIZE);
					}
					const sources = { a, b };
					const prev = sourcesByPhoto.get(photo);
					if (prev) {
						sourceCacheBytes -= prev.bytes;
						sourcesByPhoto.delete(photo);
					}
					sourcesByPhoto.set(photo, { sources, bytes: SOURCE_BYTES_PER_PHOTO });
					sourceCacheBytes += SOURCE_BYTES_PER_PHOTO;
					evictSourcesToBudget(SOURCE_BYTE_BUDGET);
					finish(sources);
				} catch {
					finish(null);
				}
			};
			image.onerror = () => finish(null);
			image.src = photo;
		} catch {
			finish(null);
		}
	});

	loadingByPhoto.set(photo, loading);
	void loading.finally(() => {
		if (loadingByPhoto.get(photo) === loading) {
			loadingByPhoto.delete(photo);
		}
	});
	return loading;
}

export function timeAt(seconds: number, duration: number, fps = 30): EffectTimeContext {
	return {
		time: seconds,
		duration,
		progress: duration > 0 ? Math.min(1, seconds / duration) : 0,
		frame: Math.round(seconds * fps),
	};
}

/**
 * Renders on the GPU and resolves with a bitmap WITHOUT blocking the main
 * thread: the result is read back with createImageBitmap (async). drawImage on
 * the WebGPU canvas would wait for the shader pipeline to compile (≈1 s the
 * first time a shader is used) and freeze the UI.
 */
async function renderBitmap({
	passes,
	twoInputs,
	size = SIZE,
	photo = PREVIEW_IMAGE_PATH,
}: {
	passes: EffectPass[];
	twoInputs: boolean;
	size?: number;
	photo?: string;
}): Promise<ImageBitmap | null> {
	const sources = sourcesByPhoto.get(photo)?.sources;
	if (!sources || !isGpuAvailable()) return null;
	try {
		// The GPU compiles a shader's pipeline in the background first: compiled in the draw, it held up every frame
		// of the page for 100–250 ms (a hovered tile, the stills of a newly opened list).
		const all = [...passes, { shader: THUMB_MATTE, uniforms: {} }];
		await whenShadersReady(all.map((pass) => pass.shader), engineGpuDevice());
		const canvas = gpuRenderer.applyEffect({
			source: sources.a,
			orig: twoInputs ? sources.b : undefined,
			width: size,
			height: size,
			passes: all,
		});
		return await createImageBitmap(canvas);
	} catch {
		return null;
	}
}

/**
 * Reference-counted bitmap lease: while leased by a paint or hover wipe animation,
 * eviction or memory pressure retires the entry without closing its ImageBitmap
 * until the final borrower releases.
 */
export interface BitmapLease {
	readonly key: string;
	readonly bitmap: ImageBitmap;
	isRetired(): boolean;
	isClosed(): boolean;
	release(): void;
}

interface CachedBitmapEntry {
	key: string;
	bitmap: ImageBitmap;
	leases: number;
	retired: boolean;
	closed: boolean;
}

export class StillBitmapCache {
	private readonly entries = new Map<string, CachedBitmapEntry>();
	private readonly retiredLeased = new Set<CachedBitmapEntry>();
	private readonly maxEntriesFn: () => number;

	constructor(maxEntriesFn: () => number) {
		this.maxEntriesFn = maxEntriesFn;
	}

	private closeEntryOnce(entry: CachedBitmapEntry): void {
		if (entry.closed) return;
		entry.closed = true;
		this.retiredLeased.delete(entry);
		entry.bitmap.close();
	}

	private retireEntry(entry: CachedBitmapEntry): void {
		entry.retired = true;
		if (entry.leases <= 0) {
			this.closeEntryOnce(entry);
		} else {
			this.retiredLeased.add(entry);
		}
	}

	private makeLease(entry: CachedBitmapEntry): BitmapLease {
		entry.leases++;
		let released = false;
		return {
			key: entry.key,
			bitmap: entry.bitmap,
			isRetired: () => entry.retired,
			isClosed: () => entry.closed,
			release: () => {
				if (released) return;
				released = true;
				entry.leases = Math.max(0, entry.leases - 1);
				if (entry.leases === 0 && entry.retired) {
					this.closeEntryOnce(entry);
				}
			},
		};
	}

	private evictOverflow(): void {
		const cap = Math.max(0, this.maxEntriesFn());
		for (const [oldestKey, oldestEntry] of this.entries) {
			if (this.entries.size <= cap) break;
			this.entries.delete(oldestKey);
			this.retireEntry(oldestEntry);
		}
	}

	has(key: string): boolean {
		const entry = this.entries.get(key);
		return Boolean(entry && !entry.retired && !entry.closed);
	}

	acquire(key: string): BitmapLease | null {
		const entry = this.entries.get(key);
		if (!entry || entry.retired || entry.closed) return null;
		this.entries.delete(key);
		this.entries.set(key, entry);
		return this.makeLease(entry);
	}

	putAndAcquire(key: string, bitmap: ImageBitmap): BitmapLease {
		const existing = this.entries.get(key);
		if (existing && !existing.retired && !existing.closed) {
			if (existing.bitmap !== bitmap) {
				bitmap.close();
			}
			this.entries.delete(key);
			this.entries.set(key, existing);
			return this.makeLease(existing);
		}
		const entry: CachedBitmapEntry = {
			key,
			bitmap,
			leases: 0,
			retired: false,
			closed: false,
		};
		this.entries.set(key, entry);
		const lease = this.makeLease(entry);
		this.evictOverflow();
		return lease;
	}

	put(key: string, bitmap: ImageBitmap): void {
		const lease = this.putAndAcquire(key, bitmap);
		lease.release();
	}

	clearOnPressure(): void {
		for (const entry of this.entries.values()) {
			this.retireEntry(entry);
		}
		this.entries.clear();
	}

	getStats(): { cachedCount: number; retiredLeasedCount: number } {
		return {
			cachedCount: this.entries.size,
			retiredLeasedCount: this.retiredLeased.size,
		};
	}
}

/**
 * Idle stills, cached per tile key and photo (re-opening a tab costs nothing). The least recently shown go past 400
 * (~60 MB at 192²): each theme chip previews every tile on another photo.
 */
const STILLS_KEPT = 400;
const stillsKept = () => byTier({ base: STILLS_KEPT / 2, standard: STILLS_KEPT, pro: STILLS_KEPT });
export const stillCache = new StillBitmapCache(stillsKept);

// Memory short: the tile stills go (active wipes keep their leased bitmap open until they release it cleanly).
onMemoryPressure(() => {
	stillCache.clearOnPressure();
	evictSourcesToBudget(0);
});

export type ThumbnailPriority = "visible" | "overscan";

interface PendingThumbnailSubscriber {
	priority: ThumbnailPriority;
	onBitmap: (lease: BitmapLease) => void;
}

interface PendingThumbnailJob {
	key: string;
	priority: ThumbnailPriority;
	subscribers: Map<symbol, PendingThumbnailSubscriber>;
	render: () => Promise<ImageBitmap | null>;
	inFlight: boolean;
}

export interface StillDispatcherClock {
	now: () => number;
	scheduleFrame: (cb: () => void) => void;
	scheduleDelay: (cb: () => void, ms: number) => void;
}

const DEFAULT_CLOCK: StillDispatcherClock = {
	now: () => performance.now(),
	scheduleFrame: (cb) => {
		if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => cb());
		else setTimeout(cb, 16);
	},
	scheduleDelay: (cb, ms) => {
		setTimeout(cb, ms);
	},
};

const SCROLL_DEFER_MS = 250;

export class StillThumbnailDispatcher {
	private readonly cache: StillBitmapCache;
	private readonly clock: StillDispatcherClock;
	private readonly pending = new Map<string, PendingThumbnailJob>();
	private queueRunning = false;
	private lastScrollAt = -Infinity;
	private startedCount = 0;

	constructor(cache: StillBitmapCache, clock: StillDispatcherClock = DEFAULT_CLOCK) {
		this.cache = cache;
		this.clock = clock;
	}

	/** Scoped scroll notification (called only by FxBrowser grids and their scroll ancestors, not global window). */
	markGridScroll(): void {
		this.lastScrollAt = this.clock.now();
	}

	isScrollDeferred(): boolean {
		return this.clock.now() - this.lastScrollAt < SCROLL_DEFER_MS;
	}

	private recomputePriority(job: PendingThumbnailJob): void {
		let next: ThumbnailPriority = "overscan";
		for (const sub of job.subscribers.values()) {
			if (sub.priority === "visible") {
				next = "visible";
				break;
			}
		}
		job.priority = next;
	}

	subscribe({
		key,
		priority,
		render,
		onBitmap,
	}: {
		key: string;
		priority: ThumbnailPriority;
		render: () => Promise<ImageBitmap | null>;
		onBitmap: (lease: BitmapLease) => void;
	}): () => void {
		const cached = this.cache.acquire(key);
		if (cached) {
			try {
				onBitmap(cached);
			} finally {
				cached.release();
			}
			return () => {};
		}

		const subId = Symbol("thumb-sub");
		let job = this.pending.get(key);
		if (job) {
			job.subscribers.set(subId, { priority, onBitmap });
			if (priority === "visible") job.priority = "visible";
		} else {
			job = {
				key,
				priority,
				subscribers: new Map([[subId, { priority, onBitmap }]]),
				render,
				inFlight: false,
			};
			this.pending.set(key, job);
		}
		this.ensurePump();

		return () => {
			const current = this.pending.get(key);
			if (!current) return;
			current.subscribers.delete(subId);
			if (current.subscribers.size === 0) {
				if (!current.inFlight) {
					this.pending.delete(key);
				}
			} else {
				this.recomputePriority(current);
			}
		};
	}

	private pickNextJob(): PendingThumbnailJob | null {
		let firstOverscan: PendingThumbnailJob | null = null;
		for (const [key, job] of this.pending) {
			if (job.inFlight) continue;
			if (job.subscribers.size === 0) {
				this.pending.delete(key);
				continue;
			}
			if (job.priority === "visible") return job;
			firstOverscan ??= job;
		}
		return firstOverscan;
	}

	private ensurePump(): void {
		if (this.queueRunning) return;
		this.queueRunning = true;
		const step = async () => {
			if (this.isScrollDeferred()) {
				this.clock.scheduleDelay(() => void step(), 120);
				return;
			}
			const next = this.pickNextJob();
			if (!next) {
				this.queueRunning = false;
				return;
			}
			next.inFlight = true;
			this.startedCount++;
			try {
				const hit = this.cache.acquire(next.key);
				if (hit) {
					try {
						for (const sub of [...next.subscribers.values()]) {
							if (next.subscribers.size === 0) break;
							sub.onBitmap(hit);
						}
					} finally {
						hit.release();
					}
				} else {
					const bitmap = await next.render();
					if (bitmap) {
						if (next.subscribers.size === 0) {
							// Abandoned while rendering: close unused late result immediately.
							bitmap.close();
						} else {
							const lease = this.cache.putAndAcquire(next.key, bitmap);
							try {
								for (const sub of [...next.subscribers.values()]) {
									if (next.subscribers.size === 0) break;
									sub.onBitmap(lease);
								}
							} finally {
								lease.release();
							}
						}
					}
				}
			} catch {
				// a failed tile keeps its photo or placeholder; never break the queue
			} finally {
				next.inFlight = false;
				this.pending.delete(next.key);
			}
			if (this.pending.size > 0) {
				this.clock.scheduleFrame(() => void step());
			} else {
				this.queueRunning = false;
			}
		};
		this.clock.scheduleFrame(() => void step());
	}

	getStats(): { pendingCount: number; startedCount: number } {
		return { pendingCount: this.pending.size, startedCount: this.startedCount };
	}
}

export const stillDispatcher = new StillThumbnailDispatcher(stillCache);

/**
 * Registers a scrollable element (the FxBrowser grid and its nearest scroll ancestor)
 * for scoped scroll deferral. Unrelated scrolls (e.g. timeline scrolling) never defer effect tiles.
 */
export function registerThumbnailScrollRoot(element: HTMLElement): () => void {
	const mark = () => stillDispatcher.markGridScroll();
	element.addEventListener("scroll", mark, { passive: true });
	element.addEventListener("wheel", mark, { passive: true });
	return () => {
		element.removeEventListener("scroll", mark);
		element.removeEventListener("wheel", mark);
	};
}

/**
 * Warms shader pipelines in idle time (most-used first), so the first hover or
 * the first apply never waits for a compile. One shader per idle slot; each
 * render is 16×16 and read back asynchronously.
 */
const warmQueue: Array<{ passes: () => EffectPass[]; twoInputs: boolean }> = [];
let warming = false;
export function warmThumbnailShaders(jobs: Array<{ passes: () => EffectPass[]; twoInputs: boolean }>) {
	// WebGL uses the player surface for thumbnails. Skip speculative draws and resizes there.
	if (!engineGpuDevice()) return;
	warmQueue.push(...jobs);
	if (warming || typeof window === "undefined") return;
	warming = true;
	const idle = (cb: () => void) =>
		"requestIdleCallback" in window
			? (window as Window & { requestIdleCallback: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback(cb, { timeout: 1500 })
			: setTimeout(cb, 80);
	const step = () => {
		// a compile in the middle of a grid scroll is what stalled it: wait until the list is still. None either while an
		// export or an AI job (Whisper, lipsync…) runs: this is speculative GPU work, theirs comes first.
		if (stillDispatcher.isScrollDeferred() || useJobsStore.getState().jobs.some((job) => job.status === "running")) {
			setTimeout(() => idle(step), 200);
			return;
		}
		const next = warmQueue.shift();
		if (!next) {
			warming = false;
			return;
		}
		void loadThumbnailSources().then(async () => {
			try {
				(await renderBitmap({ passes: next.passes(), twoInputs: next.twoInputs, size: 16 }))?.close();
			} catch {
				// best effort
			}
			idle(step);
		});
	};
	idle(step);
}

export type ThumbnailMode = "loop" | "wipe";

/** Apple-like ease for the before/after wipe. */
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function paintFallbackPlaceholder(canvas: HTMLCanvasElement): void {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	if (canvas.width !== SIZE || canvas.height !== SIZE) {
		canvas.width = SIZE;
		canvas.height = SIZE;
	}
	const cell = 16;
	for (let y = 0; y < SIZE; y += cell) {
		for (let x = 0; x < SIZE; x += cell) {
			ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? "#242428" : "#2f2f35";
			ctx.fillRect(x, y, cell, cell);
		}
	}
	canvas.dataset.thumbFallback = "true";
}

/**
 * Live thumbnail rendered by the same wasm engine as preview/export.
 * Idle: a cached still at `restTime`, rendered lazily when the tile nears the
 * viewport. Hovered:
 *  - "loop": the effect/transition plays through `loopSeconds` at display rate
 *    (one GPU frame in flight, read back asynchronously), holds, and repeats;
 *  - "wipe": for effects that do not change over time (grades, styles), a
 *    before → after split sweeps across the tile.
 */
export function FxThumbnail({
	cacheKey,
	buildPasses,
	twoInputs = false,
	restTime,
	loopSeconds,
	hovered,
	mode = "loop",
	photo = PREVIEW_IMAGE_PATH,
	revision,
}: {
	cacheKey: string;
	buildPasses: (time: EffectTimeContext) => EffectPass[];
	twoInputs?: boolean;
	restTime: number;
	loopSeconds: number;
	hovered: boolean;
	mode?: ThumbnailMode;
	/** The photo it is previewed on (a theme's), else the default portrait. */
	photo?: string;
	/** Optional effect revision / parameter signature to bust stale stills. */
	revision?: string;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const buildRef = useRef(buildPasses);
	buildRef.current = buildPasses;
	const stillKey = revision ? `${cacheKey}@${restTime}@${photo}@${revision}` : `${cacheKey}@${restTime}@${photo}`;

	const paint = (image: CanvasImageSource | null) => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx || !image) return;
		if (canvas.width !== SIZE) {
			canvas.width = SIZE;
			canvas.height = SIZE;
		}
		delete canvas.dataset.thumbFallback;
		ctx.drawImage(image, 0, 0, SIZE, SIZE);
	};

	const stillPasses = () => buildRef.current(timeAt(restTime, loopSeconds));

	// idle still: keyed, cancellable, prioritized (visible > overscan), with bounded visible-only source retry
	// biome-ignore lint/correctness/useExhaustiveDependencies: stillKey names the still: paint/stillPasses are this render's helpers
	useEffect(() => {
		if (hovered) return;
		const cached = stillCache.acquire(stillKey);
		if (cached) {
			try {
				paint(cached.bitmap);
			} finally {
				cached.release();
			}
			return;
		}
		const canvas = canvasRef.current;
		if (!canvas) return;
		let cancelled = false;
		let inOverscan = false;
		let inViewport = false;
		let unsubscribeJob: (() => void) | null = null;
		let retryTimer: ReturnType<typeof setTimeout> | null = null;
		let retryAttempt = 0;

		const clearRetry = () => {
			if (retryTimer !== null) {
				clearTimeout(retryTimer);
				retryTimer = null;
			}
		};

		const detachJob = () => {
			unsubscribeJob?.();
			unsubscribeJob = null;
		};

		const subscribeStill = (priority: ThumbnailPriority) => {
			detachJob();
			unsubscribeJob = stillDispatcher.subscribe({
				key: stillKey,
				priority,
				render: () => renderBitmap({ passes: stillPasses(), twoInputs, photo }),
				onBitmap: (lease) => {
					if (!cancelled && !lease.isClosed()) paint(lease.bitmap);
				},
			});
		};

		const loadAndSchedule = () => {
			void loadThumbnailSources(photo).then((sources) => {
				if (cancelled) return;
				if (!sources) {
					if (canvasRef.current) paintFallbackPlaceholder(canvasRef.current);
					if (inViewport && retryAttempt < THUMBNAIL_SOURCE_MAX_RETRIES) {
						const delay = SOURCE_RETRY_DELAYS_MS[Math.min(retryAttempt, SOURCE_RETRY_DELAYS_MS.length - 1)];
						retryAttempt++;
						clearRetry();
						retryTimer = setTimeout(() => {
							retryTimer = null;
							if (!cancelled && inViewport) loadAndSchedule();
						}, delay);
					}
					return;
				}
				retryAttempt = 0;
				clearRetry();
				if (!stillCache.has(stillKey)) paint(sources.a);
				if (inViewport) subscribeStill("visible");
				else if (inOverscan) subscribeStill("overscan");
			});
		};

		const syncSubscription = () => {
			if (!inViewport && !inOverscan) {
				clearRetry();
				detachJob();
				return;
			}
			if (sourcesByPhoto.has(photo)) {
				subscribeStill(inViewport ? "visible" : "overscan");
			} else {
				loadAndSchedule();
			}
		};

		const overscanObserver = new IntersectionObserver(
			(entries) => {
				inOverscan = entries.some((entry) => entry.isIntersecting);
				syncSubscription();
			},
			{ rootMargin: "400px 0px" },
		);
		const viewportObserver = new IntersectionObserver(
			(entries) => {
				inViewport = entries.some((entry) => entry.isIntersecting);
				syncSubscription();
			},
			{ rootMargin: "0px" },
		);
		overscanObserver.observe(canvas);
		viewportObserver.observe(canvas);
		return () => {
			cancelled = true;
			clearRetry();
			detachJob();
			overscanObserver.disconnect();
			viewportObserver.disconnect();
		};
	}, [hovered, stillKey, twoInputs, photo]);

	// hover: animate at display rate until the pointer leaves, leasing cached bitmaps safely
	// biome-ignore lint/correctness/useExhaustiveDependencies: the hover loop restarts with the hover or a new still; paint/stillPasses are this render's helpers
	useEffect(() => {
		if (!hovered) return;
		let raf = 0;
		let cancelled = false;
		let activeLease: BitmapLease | null = null;
		let replacementInFlight = false;

		const releaseActiveLease = () => {
			activeLease?.release();
			activeLease = null;
		};

		const requestWipeReplacement = () => {
			if (replacementInFlight || cancelled) return;
			replacementInFlight = true;
			void renderBitmap({ passes: stillPasses(), twoInputs, photo }).then((bitmap) => {
				replacementInFlight = false;
				if (!bitmap) return;
				if (cancelled) {
					bitmap.close();
					return;
				}
				releaseActiveLease();
				activeLease = stillCache.putAndAcquire(stillKey, bitmap);
			});
		};

		void loadThumbnailSources(photo).then(async (sources) => {
			if (cancelled) return;
			if (!sources) {
				if (canvasRef.current) paintFallbackPlaceholder(canvasRef.current);
				return;
			}
			const started = performance.now();
			if (mode === "wipe") {
				activeLease = stillCache.acquire(stillKey);
				if (!activeLease) {
					const rendered = await renderBitmap({ passes: stillPasses(), twoInputs, photo });
					if (cancelled) {
						rendered?.close();
						return;
					}
					if (rendered) {
						activeLease = stillCache.putAndAcquire(stillKey, rendered);
					}
				}
				const PERIOD = 1800;
				const tick = (now: number) => {
					if (cancelled) return;
					if (activeLease && activeLease.isRetired()) {
						releaseActiveLease();
						requestWipeReplacement();
					}
					const ctx = canvasRef.current?.getContext("2d");
					if (ctx) {
						// 0 → 1 → 0 with an eased sweep and a short hold at each end
						const phase = ((now - started) % PERIOD) / PERIOD;
						const tri = phase < 0.5 ? phase * 2 : 2 - phase * 2;
						const t = easeInOutCubic(Math.min(1, Math.max(0, (tri - 0.08) / 0.84)));
						const x = SIZE * (1 - t);
						ctx.drawImage(sources.a, 0, 0, SIZE, SIZE);
						if (activeLease && !activeLease.isClosed()) {
							ctx.save();
							ctx.beginPath();
							ctx.rect(x, 0, SIZE - x, SIZE);
							ctx.clip();
							ctx.drawImage(activeLease.bitmap, 0, 0, SIZE, SIZE);
							ctx.restore();
						}
						if (x > 0.5 && x < SIZE - 0.5) {
							ctx.fillStyle = "rgba(255,255,255,0.9)";
							ctx.fillRect(Math.round(x) - 1, 0, 2, SIZE);
						}
					}
					raf = requestAnimationFrame(tick);
				};
				raf = requestAnimationFrame(tick);
				return;
			}
			// loop: play the effect, hold the last frame briefly, repeat
			const HOLD = 0.35;
			let inFlight = false;
			const tick = (now: number) => {
				if (cancelled) return;
				if (!inFlight) {
					const elapsed = ((now - started) / 1000) % (loopSeconds + HOLD);
					const t = Math.min(elapsed, loopSeconds);
					inFlight = true;
					void renderBitmap({ passes: buildRef.current(timeAt(t, loopSeconds)), twoInputs, photo }).then((bitmap) => {
						inFlight = false;
						if (!bitmap) return;
						if (!cancelled) paint(bitmap);
						bitmap.close();
					});
				}
				raf = requestAnimationFrame(tick);
			};
			raf = requestAnimationFrame(tick);
		});
		return () => {
			cancelled = true;
			cancelAnimationFrame(raf);
			releaseActiveLease();
			// back to the idle still at once (no flash of a mid-animation frame)
			const idle = stillCache.acquire(stillKey);
			if (idle) {
				try {
					paint(idle.bitmap);
				} finally {
					idle.release();
				}
			}
		};
	}, [hovered, loopSeconds, twoInputs, mode, stillKey, photo]);

	return <canvas ref={canvasRef} width={SIZE} height={SIZE} className="size-full rounded-md object-cover" />;
}

/** Effects whose shader reads time animate on hover; static looks get the before/after wipe. */
export function thumbnailModeFor(wgslSources: string[]): ThumbnailMode {
	return wgslSources.some((wgsl) => /fx\.(time|frame|progress)/.test(wgsl)) ? "loop" : "wipe";
}

import type { FrameRate } from "opencut-wasm";
import type { AnyBaseNode } from "./nodes/base-node";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import type { FrameDescriptor, LayerDescriptor, RenderIssue } from "./compositor/types";
import { exportCompositor, wasmCompositor } from "./compositor/wasm-compositor";
import { createLutLease, type LutLease } from "@/effects/luts/looks";
import { VideoCache, videoCache as sharedVideoCache } from "@/services/video-cache/service";
import { type FrameBudget, resolveRenderTree } from "./resolve";
import {
	measureSpanAsync,
	measureSpanSync,
	onRenderPerfFrameComplete,
} from "@/diagnostics/render-perf";

export type CanvasRendererParams = {
	width: number;
	height: number;
	fps: FrameRate;
	/** Decoder cache; the exporter passes its own so preview seeks can't disturb it. */
	videoCache?: VideoCache;
	/** Preview: decode sources no larger than this renderer's canvas. */
	capDecodeSize?: boolean;
};

/** Exclusive callers serialize. An export with its own compositor leaves the player surface free. */
let exclusiveRenderer: CanvasRenderer | null = null;
const exclusiveWaiters: Array<() => void> = [];
/** The renderer whose frame the shared compositor canvas shows right now. */
let lastRenderer: CanvasRenderer | null = null;
const takeoverListeners = new Set<() => void>();
const availabilityListeners = new Set<() => void>();

/**
 * Called when a renderer draws into the shared compositor canvas after another one did (an export, a
 * snapshot): the previous one shows a foreign frame and must redraw (see showsOwnFrame).
 */
export function onCompositorTakeover(listener: () => void): () => void {
	takeoverListeners.add(listener);
	return () => {
		takeoverListeners.delete(listener);
	};
}

/**
 * Called when the shared compositor becomes available again after an exclusive foreground holder
 * releases it (PERF-12). Paused preview subscribes once instead of retrying every animation frame.
 */
export function onCompositorAvailable(listener: () => void): () => void {
	availabilityListeners.add(listener);
	return () => {
		availabilityListeners.delete(listener);
	};
}

/** A frame just drawn into the shared compositor canvas. */
export type CompositorFrame = { canvas: HTMLCanvasElement; width: number; height: number; /** Drawn by an export. */ exporting: boolean };
const frameTaps = new Set<(frame: CompositorFrame) => void>();

/**
 * Called right after every frame drawn into the compositor canvas, in the same task: a WebGPU canvas can be read only
 * until the browser presents it (the colour scopes copy it then, src/colour/scopes). A tap that throws is ignored.
 */
export function onCompositorFrame(tap: (frame: CompositorFrame) => void): () => void {
	frameTaps.add(tap);
	return () => {
		frameTaps.delete(tap);
	};
}

/** Asks whoever shows the compositor canvas to draw its frame again (a tap added while paused has seen none yet). */
export function requestCompositorRedraw(): void {
	lastRenderer = null;
	for (const listener of takeoverListeners) listener();
}

/**
 * Preview decode scale: the picture's width on screen in device pixels over the canvas width, times `headroom`
 * for zoomed-in clips, rounded up to 1/8 steps (so a resize re-decodes rarely), at most 1.
 */
export function previewDecodeScale({
	sceneWidth,
	canvasWidth,
	devicePixelRatio,
	headroom,
}: {
	sceneWidth: number;
	canvasWidth: number;
	devicePixelRatio: number;
	headroom: number;
}): number {
	if (canvasWidth <= 0 || sceneWidth <= 0) return 1;
	const onScreen = (sceneWidth * (devicePixelRatio || 1)) / canvasWidth;
	return Math.min(1, Math.ceil(onScreen * headroom * 8) / 8);
}

// A fresh frame descriptor owns the scene-space quads. Keep textures in source space.
// Masks, passes and transitions may depend on exact project pixels.
function scalePreview(frame: FrameDescriptor, scale: number): void {
	if (!frame.items.every((item): item is LayerDescriptor & { type: "layer" } =>
		item.type === "layer" && !item.mask && !item.effectPassGroups.length && !item.afterMaskPassGroups?.length
	)) return;
	const width = Math.max(1, Math.round(frame.width * scale));
	const height = Math.max(1, Math.round(frame.height * scale));
	const x = width / frame.width;
	const y = height / frame.height;
	for (const item of frame.items) {
		const t = item.transform;
		item.transform = { ...t, centerX: t.centerX * x, centerY: t.centerY * y, width: t.width * x, height: t.height * y };
	}
	frame.width = width;
	frame.height = height;
}

export class CanvasRenderer {
	width: number;
	height: number;
	fps: FrameRate;
	videoCache: VideoCache;
	private capDecodeSize: boolean;
	private background = false;
	private presentation: CanvasRenderingContext2D | null = null;

	constructor({
		width,
		height,
		fps,
		videoCache,
		capDecodeSize = false,
	}: CanvasRendererParams) {
		this.width = width;
		this.height = height;
		this.fps = fps;
		this.videoCache = videoCache ?? sharedVideoCache;
		this.capDecodeSize = capDecodeSize;
		if (capDecodeSize) this.videoCache.setMaxDecodeSize({ width, height });
	}

	/**
	 * Preview: video frames are drawn only as sharp as the picture on screen, `scale` = its size over the
	 * canvas (≤ 1). A 4K project in a ~900 px tall panel draws and uploads a quarter of the pixels per frame;
	 * compositing, text and effects stay at canvas size. Export and snapshots use their own full-size cache.
	 * Returns true when frames on hand changed size (the caller redraws).
	 */
	setDecodeScale(scale: number): boolean {
		if (!this.capDecodeSize) return false;
		const s = Math.min(1, Math.max(0.1, scale));
		return this.videoCache.setMaxDecodeSize({
			width: Math.round(this.width * s),
			height: Math.round(this.height * s),
		});
	}

	/** WebGL draws effects thumbnails on the same canvas. Present only this renderer’s frames. */
	getPreviewCanvas(): HTMLCanvasElement {
		const surface = this.getOutputCanvas();
		if (wasmCompositor.getOwnerDevice()) return surface;
		if (!this.presentation) {
			const canvas = document.createElement("canvas");
			canvas.width = this.width;
			canvas.height = this.height;
			this.presentation = canvas.getContext("2d");
			if (this.presentation) this.presentation.globalCompositeOperation = "copy";
		}
		return this.presentation?.canvas ?? surface;
	}

	getOutputCanvas(): HTMLCanvasElement {
		if (this.isBlocked()) {
			// Never resize the compositor under a running export.
			return wasmCompositor.getCanvas();
		}
		const compositor = this.compositor();
		compositor.ensureInitialized({
			width: this.width,
			height: this.height,
		});
		return compositor.getCanvas();
	}

	/** The seeks the last frame didn't wait for (layers shown with their last frame): it is drawn again when they end. */
	lastFrameLate: Promise<void> | null = null;
	/** Non-fatal render issues (e.g. unavailable effects/aux textures in preview) from the last frame. */
	lastFrameIssues: RenderIssue[] = [];
	/** Active video layers that decoded empty on the last preview frame (prevents caching a broken frame). */
	lastFrameMissingLayers: RenderIssue[] = [];

	/** Take the compositor for this renderer only (until releaseExclusive). */
	async acquireExclusive({ background = false }: { background?: boolean } = {}) {
		while (exclusiveRenderer && exclusiveRenderer !== this) await new Promise<void>((resolve) => exclusiveWaiters.push(resolve));
		exclusiveRenderer = this;
		if (!background || this.background) return;
		this.background = true;
		try {
			await exportCompositor.prepareForExport();
		} catch (error) {
			this.background = false;
			console.warn("[export] could not open separate compositor", error);
		}
	}

	tryAcquireExclusive() {
		if (exclusiveRenderer && exclusiveRenderer !== this) return false;
		exclusiveRenderer = this;
		return true;
	}

	releaseExclusive() {
		if (exclusiveRenderer !== this) return;
		const wasForegroundExclusive = !this.background;
		if (this.background) exportCompositor.disposeExport();
		this.background = false;
		exclusiveRenderer = null;
		for (const ready of exclusiveWaiters.splice(0)) ready();
		if (wasForegroundExclusive) {
			for (const listener of availabilityListeners) listener();
		}
	}

	isCompositorBlocked(): boolean {
		return this.isBlocked();
	}

	private isBlocked() {
		return exclusiveRenderer !== null && exclusiveRenderer !== this && !exclusiveRenderer.background;
	}

	private compositor() {
		return this.background ? exportCompositor : wasmCompositor;
	}

	/**
	 * False when another renderer (an export) drew into the shared compositor
	 * canvas after this one: the preview must redraw its own frame even though
	 * the playhead did not move.
	 */
	showsOwnFrame(): boolean {
		return lastRenderer === this;
	}

	/** Returns false when the frame was skipped (compositor held by an export). */
	async render({
		node,
		time,
		complete = false,
		scrubBudgetMs,
		previewScale = 1,
		signal,
	}: {
		node: AnyBaseNode;
		time: number;
		/** Draw every pass even if the GPU must compile it first (a snapshot); the player's frames don't wait. */
		complete?: boolean;
		/** While the user scrubs: a video layer still seeking after this long shows its last frame (see FrameBudget). */
		scrubBudgetMs?: number;
		previewScale?: number;
		/** Optional cancellation signal for export decode recovery. */
		signal?: AbortSignal;
	}): Promise<boolean> {
		if (this.isBlocked()) return false;
		const strict = complete || exclusiveRenderer === this || this.videoCache !== sharedVideoCache;
		const budget: FrameBudget | undefined =
			scrubBudgetMs && !strict
				? { ms: scrubBudgetMs, deadlineMs: performance.now() + scrubBudgetMs, late: [] }
				: undefined;
		const lutLease = createLutLease();
		try {
			const { frame, textures } = await this.prepareFrame(node, time, budget, strict, signal, lutLease);
			// An export may have started while this frame was being resolved.
			if (this.isBlocked()) return false;
			const compositor = this.compositor();
			if (!strict && this.presentation && !frameTaps.size && previewScale < 1) {
				scalePreview(frame, previewScale);
			}
			compositor.ensureInitialized({ width: frame.width, height: frame.height });
			measureSpanSync({
				name: "syncTextures",
				fn: () => compositor.syncTextures(textures),
			});
			measureSpanSync({
				name: "renderFrame",
				// The export draws every pass; the player's frames don't wait for a compile.
				fn: () => compositor.render(frame, { complete: strict }),
			});
			// Copy in the same task, before the browser can discard the WebGL drawing buffer.
			if (this.presentation) {
				const { canvas } = this.presentation;
				if (canvas.width !== frame.width || canvas.height !== frame.height) {
					canvas.width = frame.width;
					canvas.height = frame.height;
					this.presentation.globalCompositeOperation = "copy";
				}
				this.presentation.drawImage(compositor.getCanvas(), 0, 0);
			}
			// Surface compositor shader compile/registration failures to preview diagnostics (RF-05).
			if (compositor.lastFrameShaderIssues.length > 0) {
				for (const issue of compositor.lastFrameShaderIssues) {
					if (
						!this.lastFrameIssues.some(
							(existing) => existing.kind === issue.kind && existing.shader === issue.shader,
						)
					) {
						this.lastFrameIssues.push(issue);
					}
				}
			}
			if (frameTaps.size > 0) {
				const drawn: CompositorFrame = { canvas: compositor.getCanvas(), width: this.width, height: this.height, exporting: exclusiveRenderer === this };
				for (const tap of frameTaps) {
					try {
						tap(drawn);
					} catch {}
				}
			}
			if (this.background) return true;
			const previousRenderer = lastRenderer;
			lastRenderer = this;
			if (previousRenderer !== this) {
				for (const listener of takeoverListeners) listener();
			}
			return true;
		} finally {
			lutLease.release();
		}
	}

	/** Reads the same compositing result before the preview's opaque surface is presented. */
	async renderWithAlpha(node: AnyBaseNode, time: number, width: number, height: number, signal?: AbortSignal) {
		if (exclusiveRenderer !== this) throw new Error("Transparent export needs the compositor.");
		const lutLease = createLutLease();
		try {
			const { frame, textures } = await this.prepareFrame(node, time, undefined, true, signal, lutLease);
			const compositor = this.compositor();
			compositor.ensureInitialized({ width: this.width, height: this.height });
			compositor.syncTextures(textures);
			return compositor.renderWithAlpha(frame, width, height);
		} finally {
			lutLease.release();
		}
	}

	releaseAlphaFrames() {
		this.compositor().releaseAlphaFrames();
	}

	retryFailedShaders(shaderIds?: readonly string[]) {
		return this.compositor().retryFailedShaders(shaderIds);
	}

	getFailedShaderRetryState(shaderIds?: readonly string[]) {
		return this.compositor().getFailedShaderRetryState(shaderIds);
	}

	private async prepareFrame(
		node: AnyBaseNode,
		time: number,
		budget?: FrameBudget,
		strict = false,
		signal?: AbortSignal,
		lutLease?: LutLease,
	) {
		this.lastFrameLate = null;
		this.lastFrameIssues = [];
		this.lastFrameMissingLayers = [];
		const resolved = await measureSpanAsync({
			name: "resolve",
			fn: () => resolveRenderTree({ node, renderer: this, time, budget, strict, signal, lutLease }),
		});
		this.lastFrameIssues = resolved.issues;
		this.lastFrameMissingLayers = resolved.missingLayers;
		if (budget?.late.length) this.lastFrameLate = Promise.allSettled(budget.late).then(() => {});
		const built = await measureSpanAsync({
			name: "buildFrame",
			fn: () => buildFrameDescriptor({ node, renderer: this, strict, lutLease }),
		});
		if (built.missingAuxTextures.length > 0) {
			for (const m of built.missingAuxTextures) {
				this.lastFrameIssues.push({
					kind: "missing-aux-texture",
					shader: m.shader,
					textureId: m.textureId,
					message: `Missing auxiliary texture «${m.textureId}» for shader «${m.shader}»`,
				});
			}
		}
		return built;
	}

	async renderToCanvas({
		node,
		time,
		targetCanvas,
	}: {
		node: AnyBaseNode;
		time: number;
		targetCanvas: HTMLCanvasElement;
	}) {
		// Skipped if the foreground surface is busy.
		if (!(await this.render({ node, time, complete: true }))) return;

		const ctx = targetCanvas.getContext("2d");
		if (!ctx) {
			throw new Error("Failed to get target canvas context");
		}

		measureSpanSync({
			name: "drawImage",
			fn: () =>
				ctx.drawImage(
					this.compositor().getCanvas(),
					0,
					0,
					targetCanvas.width,
					targetCanvas.height,
				),
		});
		onRenderPerfFrameComplete();
	}
}

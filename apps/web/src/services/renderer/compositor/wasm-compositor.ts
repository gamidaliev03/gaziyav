import * as openCutWasm from "opencut-wasm";
import {
	disposeExportCompositor,
	getCompositorCanvas,
	getLastFrameProfile,
	initCompositor,
	prepareExportCompositor,
	releaseAlphaFrameBuffer,
	releaseTexture,
	renderAlphaFrame,
	renderFrame,
	resizeCompositor,
	uploadTexture,
} from "opencut-wasm";
import {
	incrementCounter,
	isRenderPerfEnabled,
	recordWasmFrameProfile,
} from "@/diagnostics/render-perf";
import {
	captureDeviceDuring,
	engineGpuDevice,
	frameWithoutColdShaders,
	getShaderFailureError,
	getShaderRetryState,
	MAX_SHADER_COMPILE_RETRIES,
	type GpuDevice,
	onGpuDeviceLost,
	registerCompositorDevice,
	retryFailedShaders as retryWarmupFailedShaders,
	type ShaderRetryState,
	unregisterCompositorDevice,
} from "./pipeline-warmup";
import {
	clearFailedShaderRegistration,
	ensurePassShadersRegistered,
	getShaderRegistrationFailure,
	resetShaderRegistrationState,
	type ShaderRegistrationFailure,
} from "./shader-registration";
import {
	getFrameShaderOwner,
	IncompleteRenderError,
	type ExternalTextureDescriptor,
	type FrameDescriptor,
	type RenderedTextureDescriptor,
	type RenderIssue,
	type TextureUploadDescriptor,
} from "./types";
import { getShaderSource } from "@/effects/shader-sources";
import { visitFrameItems } from "./visit-items";

export interface CompositorPoolStats {
	idleBytes: number;
	inUseBytes: number;
	highWaterBytes: number;
	evictionCount: number;
	evictedBytes: number;
	idleBudgetBytes: number;
	idleTextures: number;
	inUseTextures: number;
	bucketCount: number;
}

/**
 * One slot in the derived-texture cache. The OffscreenCanvas is persistent —
 * we reuse and redraw into it across frames, which is the change that takes
 * the WebGL upload path off the per-frame critical path for static content.
 */
type RenderedCacheEntry = {
	kind: "rendered";
	canvas: OffscreenCanvas;
	contentHash: string;
	width: number;
	height: number;
};

type ExternalCacheEntry = {
	kind: "external";
	source: CanvasImageSource;
	sourceKey?: number | string;
	width: number;
	height: number;
};

export interface WasmCompositorBackend {
	renderFrame?: (frame: FrameDescriptor, background?: boolean) => void;
	registerShader?: (id: string) => boolean;
}

export class WasmCompositor {
	private canvas: HTMLCanvasElement | null = null;
	/** Previous mounted canvas preserved across GPU device loss so ensureInitialized swaps the recreated canvas into the DOM. */
	private replacedCanvas: HTMLCanvasElement | null = null;
	private initializedSize: { width: number; height: number } | null = null;
	private cache = new Map<string, RenderedCacheEntry | ExternalCacheEntry>();
	private ownerDevice: GpuDevice | null = null;
	private ownsExplicitDevice = false;
	private dedicatedExportDevice = false;
	private ownerGeneration = 0;
	private readonly backend: WasmCompositorBackend;

	constructor(
		private readonly background = false,
		backend: WasmCompositorBackend = {},
	) {
		this.backend = backend;
	}

	/** Explicitly binds this compositor to its owning GPUDevice and advances its owner generation (RF-06). */
	setOwnerDevice(device: GpuDevice | null, options: { dedicated?: boolean } = {}): number {
		if (device && device === this.ownerDevice && this.ownsExplicitDevice) {
			return this.ownerGeneration;
		}
		this.ownerDevice = device;
		this.ownsExplicitDevice = true;
		this.dedicatedExportDevice = Boolean(options.dedicated && device);
		this.ownerGeneration += 1;
		if (device) {
			registerCompositorDevice(device);
		}
		return this.ownerGeneration;
	}

	/** Clears explicit owner binding so the compositor falls back to default primary-device resolution. */
	clearOwnerDevice(): void {
		const previous = this.ownerDevice;
		const wasDedicated = this.dedicatedExportDevice;
		this.ownerDevice = null;
		this.ownsExplicitDevice = false;
		this.dedicatedExportDevice = false;
		this.ownerGeneration += 1;
		if (wasDedicated && previous) {
			unregisterCompositorDevice(previous);
		}
	}

	/** Returns the GPUDevice that actually draws frames for this compositor (never another compositor's device). */
	getOwnerDevice(): GpuDevice | null {
		if (this.ownsExplicitDevice) {
			return this.ownerDevice;
		}
		return this.background ? this.ownerDevice : engineGpuDevice();
	}

	getOwnerGeneration(): number {
		return this.ownerGeneration;
	}

	/** Only resets this compositor when the lost device is actually the device owning THIS compositor (RF-06). */
	handleDeviceLost(lostDevice: GpuDevice): boolean {
		const currentOwner = this.getOwnerDevice();
		if (currentOwner !== lostDevice && this.ownerDevice !== lostDevice) {
			return false;
		}
		if (this.ownerDevice === lostDevice) {
			this.ownerDevice = null;
			this.dedicatedExportDevice = false;
		}
		this.ownerGeneration += 1;
		this.resetDeviceState();
		return true;
	}

	async prepareForExport() {
		const { result, device } = await captureDeviceDuring(() => prepareExportCompositor());
		if (device) {
			this.setOwnerDevice(device, { dedicated: true });
		} else {
			const shared = wasmCompositor.getOwnerDevice();
			if (shared) {
				this.setOwnerDevice(shared, { dedicated: false });
			}
		}
		return result;
	}

	disposeExport() {
		disposeExportCompositor();
		this.cache.clear();
		this.canvas = null;
		this.initializedSize = null;
		this.clearOwnerDevice();
	}

	ensureInitialized({ width, height }: { width: number; height: number }) {
		if (!this.canvas) {
			initCompositor(width, height, this.background);
			this.canvas = getCompositorCanvas(this.background);
			if (this.replacedCanvas && this.replacedCanvas !== this.canvas && this.replacedCanvas.parentNode) {
				this.canvas.className = this.replacedCanvas.className;
				this.canvas.style.cssText = this.replacedCanvas.style.cssText;
				this.replacedCanvas.replaceWith(this.canvas);
			}
			this.replacedCanvas = null;
			this.initializedSize = { width, height };
			return;
		}

		if (
			!this.initializedSize ||
			this.initializedSize.width !== width ||
			this.initializedSize.height !== height ||
			// A WebGL thumbnail pass can resize the shared canvas outside this compositor.
			this.canvas.width !== width ||
			this.canvas.height !== height
		) {
			resizeCompositor(width, height, this.background);
			this.initializedSize = { width, height };
		}
	}

	getCanvas(): HTMLCanvasElement {
		if (!this.canvas) {
			throw new Error("Compositor is not initialized");
		}
		return this.canvas;
	}

	syncTextures(textures: TextureUploadDescriptor[]) {
		const nextIds = new Set(textures.map((texture) => texture.id));
		for (const previousId of this.cache.keys()) {
			if (!nextIds.has(previousId)) {
				releaseTexture(previousId, this.background);
				this.cache.delete(previousId);
			}
		}

		for (const texture of textures) {
			if (texture.kind === "external") {
				this.syncExternalTexture(texture);
			} else {
				this.syncRenderedTexture(texture);
			}
		}
	}

	/** True when the last frame left out a pass whose shader was still compiling (the player draws it again). */
	lastFrameIncomplete = false;
	/** Shader IDs that failed compilation or registration on the last non-strict frame. */
	lastFrameFailedShaders: string[] = [];
	/** Typed render issues for shader compilation/registration failures on the last non-strict frame (RF-05). */
	lastFrameShaderIssues: RenderIssue[] = [];
	/** Bounded retry counter for WASM shader registration failures keyed by shader id + WGSL source. */
	private registrationRetries = new Map<string, { source: string; attempts: number }>();

	/** Clears device-bound caches after WebGPU device loss so the next frame reinitializes cleanly. */
	resetDeviceState() {
		if (this.canvas?.parentNode) {
			this.replacedCanvas = this.canvas;
		}
		this.cache.clear();
		this.canvas = null;
		this.initializedSize = null;
		this.registrationRetries.clear();
		resetShaderRegistrationState();
	}

	/** Reports whether explicit Retry is still available within the bounded retry limit (RF-05). */
	getFailedShaderRetryState(
		shaderIds: readonly string[] = this.lastFrameFailedShaders,
		maxRetries = MAX_SHADER_COMPILE_RETRIES,
	): ShaderRetryState {
		const unique = [...new Set(shaderIds)];
		if (unique.length === 0) {
			return { canRetry: false, attemptsUsed: 0, maxRetries };
		}
		const ownerDevice = this.getOwnerDevice();
		const warmupState = getShaderRetryState(unique, ownerDevice, maxRetries);
		let regAttemptsUsed = 0;
		let regCanRetry = false;
		for (const id of unique) {
			const regFail = getShaderRegistrationFailure(id);
			if (!regFail || regFail.reason !== "compile-failed") continue;
			const source = getShaderSource(id) ?? "";
			const rec = this.registrationRetries.get(id);
			const used = rec && rec.source === source ? rec.attempts : 0;
			if (used > regAttemptsUsed) regAttemptsUsed = used;
			if (used < maxRetries) regCanRetry = true;
		}
		return {
			canRetry: warmupState.canRetry || regCanRetry,
			attemptsUsed: Math.max(warmupState.attemptsUsed, regAttemptsUsed),
			maxRetries,
		};
	}

	/**
	 * Explicitly invalidates cached failed compiles/registrations for failed shaders on THIS
	 * compositor's owning device, bounded by `maxRetries` per (device, shader, source) (RF-05).
	 */
	retryFailedShaders(
		shaderIds: readonly string[] = this.lastFrameFailedShaders,
		maxRetries = MAX_SHADER_COMPILE_RETRIES,
	): { retried: string[]; exhausted: string[] } {
		const unique = [...new Set(shaderIds)];
		if (unique.length === 0) return { retried: [], exhausted: [] };
		const ownerDevice = this.getOwnerDevice();
		const warmupResult = retryWarmupFailedShaders(unique, ownerDevice, { maxRetries });
		const retried = new Set<string>(warmupResult.retried);
		const exhausted = new Set<string>(warmupResult.exhausted);

		const toClearReg: string[] = [];
		for (const id of unique) {
			const regFail = getShaderRegistrationFailure(id);
			if (!regFail || regFail.reason !== "compile-failed") continue;
			const source = getShaderSource(id) ?? "";
			const rec = this.registrationRetries.get(id);
			const used = rec && rec.source === source ? rec.attempts : 0;
			if (used >= maxRetries) {
				exhausted.add(id);
				continue;
			}
			this.registrationRetries.set(id, { source, attempts: used + 1 });
			toClearReg.push(id);
			retried.add(id);
		}
		if (toClearReg.length > 0) {
			clearFailedShaderRegistration(toClearReg);
		}
		for (const id of retried) exhausted.delete(id);
		return { retried: [...retried], exhausted: [...exhausted] };
	}

	getPoolStats(): CompositorPoolStats | null {
		try {
			const fn = (openCutWasm as { getCompositorPoolStats?: (bg?: boolean) => unknown }).getCompositorPoolStats;
			return (fn?.(this.background) as CompositorPoolStats | null) ?? null;
		} catch {
			return null;
		}
	}

	setIdleBudgetBytes(budgetBytes: number) {
		try {
			const fn = (openCutWasm as { setCompositorIdleBudget?: (bytes: number, bg?: boolean) => void })
				.setCompositorIdleBudget;
			fn?.(budgetBytes, this.background);
		} catch {}
	}

	trimPool(maxIdleBytes: number) {
		try {
			const fn = (openCutWasm as { trimCompositorPool?: (bytes: number, bg?: boolean) => void })
				.trimCompositorPool;
			fn?.(maxIdleBytes, this.background);
		} catch {}
	}

	/** `complete`: draw every pass even if the GPU must compile it first (export); else cold ones wait (preview). */
	render(input: FrameDescriptor, { complete = true }: { complete?: boolean } = {}) {
		const ownerDevice = this.getOwnerDevice();
		const gated = complete
			? { frame: input, incomplete: false, failedShaders: [] as string[] }
			: frameWithoutColdShaders(input, ownerDevice);
		this.lastFrameIncomplete = gated.incomplete;
		const frame: FrameDescriptor = complete
			? { ...gated.frame, strict: true }
			: { ...gated.frame, strict: false };
		const registrationFailures = registerItemShaders(frame.items, {
			strict: complete,
			register: this.backend.registerShader,
		});
		const shaderIssues: RenderIssue[] = [];
		const seenFailed = new Set<string>();
		const pushShaderFailure = (shader: string, reason: string, detail?: string) => {
			if (seenFailed.has(shader)) return;
			seenFailed.add(shader);
			const owner = getFrameShaderOwner(input, shader);
			const ownerParts: string[] = [];
			if (owner?.effectType && owner.effectType !== shader) {
				ownerParts.push(`effect: ${owner.effectType}`);
			}
			if (owner?.clipId) {
				ownerParts.push(`clip: ${owner.clipId}`);
			}
			const ownerSuffix = ownerParts.length > 0 ? ` (${ownerParts.join(", ")})` : "";
			const detailSuffix = detail ? `: ${detail}` : "";
			shaderIssues.push({
				kind: "shader-compile-failed",
				shader,
				...(owner?.effectType ? { effectType: owner.effectType } : {}),
				...(owner?.effectId ? { effectId: owner.effectId } : {}),
				...(owner?.clipId ? { clipId: owner.clipId } : {}),
				reason,
				message: `Effect shader «${shader}» failed to compile${ownerSuffix}${detailSuffix}`,
			});
		};
		for (const shader of gated.failedShaders) {
			pushShaderFailure(shader, "compile-failed", getShaderFailureError(shader, ownerDevice));
		}
		for (const f of registrationFailures) {
			pushShaderFailure(f.shader, f.reason, f.error);
		}
		this.lastFrameShaderIssues = shaderIssues;
		this.lastFrameFailedShaders = [...seenFailed];
		(this.backend.renderFrame ?? renderFrame)(frame, this.background);
		renderStats.frames += 1;
		if (isRenderPerfEnabled()) {
			recordWasmFrameProfile(
				getLastFrameProfile() as Array<{ name: string; durationMs: number }>,
			);
		}
	}

	renderWithAlpha(frame: FrameDescriptor, width: number, height: number) {
		const strictFrame: FrameDescriptor = { ...frame, strict: true };
		registerItemShaders(strictFrame.items, { strict: true });
		return renderAlphaFrame(strictFrame, width, height, this.background);
	}

	releaseAlphaFrames() {
		releaseAlphaFrameBuffer(this.background);
	}

	private syncExternalTexture(texture: ExternalTextureDescriptor) {
		const previous = this.cache.get(texture.id);
		if (
			previous?.kind === "external" &&
			previous.source === texture.source &&
			previous.sourceKey === texture.sourceKey &&
			previous.width === texture.width &&
			previous.height === texture.height
		) {
			incrementCounter({ name: "textureCacheHit" });
			return;
		}

		incrementCounter({ name: "textureUpload" });
		incrementCounter({
			name: "textureUploadPixels",
			by: texture.width * texture.height,
		});
		uploadExternalTexture(texture, this.background);
		this.cache.set(texture.id, {
			kind: "external",
			source: texture.source,
			sourceKey: texture.sourceKey,
			width: texture.width,
			height: texture.height,
		});
	}

	private syncRenderedTexture(texture: RenderedTextureDescriptor) {
		const previous = this.cache.get(texture.id);
		if (
			previous?.kind === "rendered" &&
			previous.contentHash === texture.contentHash &&
			previous.width === texture.width &&
			previous.height === texture.height
		) {
			incrementCounter({ name: "textureCacheHit" });
			return;
		}

		const canvas =
			previous?.kind === "rendered" &&
			previous.width === texture.width &&
			previous.height === texture.height
				? previous.canvas
				: createBackingCanvas({
						width: texture.width,
						height: texture.height,
					});

		const ctx = canvas.getContext("2d");
		if (!ctx) {
			throw new Error(`Failed to get 2d context for texture ${texture.id}`);
		}
		ctx.clearRect(0, 0, texture.width, texture.height);
		texture.draw(ctx);

		incrementCounter({ name: "textureUpload" });
		incrementCounter({
			name: "textureUploadPixels",
			by: texture.width * texture.height,
		});
		uploadTexture({
			id: texture.id,
			source: canvas,
			width: texture.width,
			height: texture.height,
		}, this.background);
		this.cache.set(texture.id, {
			kind: "rendered",
			canvas,
			contentHash: texture.contentHash,
			width: texture.width,
			height: texture.height,
		});
	}
}

export function registerItemShaders(
	items: FrameDescriptor["items"],
	options: { strict?: boolean; register?: (id: string) => boolean } = {},
): ShaderRegistrationFailure[] {
	const failures: ShaderRegistrationFailure[] = [];
	const seen = new Set<string>();
	const collect = (groups: Parameters<typeof ensurePassShadersRegistered>[0]) => {
		const groupFailures = ensurePassShadersRegistered(groups, {
			strict: false,
			register: options.register,
		});
		for (const f of groupFailures) {
			if (!seen.has(f.shader)) {
				seen.add(f.shader);
				failures.push(f);
			}
		}
	};

	visitFrameItems(items, {
		visitLayerPassGroups(groups) {
			collect(groups);
		},
		visitScenePassGroups(groups) {
			collect(groups);
		},
	});

	if (options.strict && failures.length > 0) {
		const issues: RenderIssue[] = failures.map((f) => ({
			kind: "shader-compile-failed",
			shader: f.shader,
			message: f.error
				? `Active shader «${f.shader}» failed to register: ${f.error}`
				: `Active shader «${f.shader}» is unavailable (${f.reason})`,
		}));
		throw new IncompleteRenderError(issues[0].message, issues);
	}
	return failures;
}

export const wasmCompositor = new WasmCompositor();
export const exportCompositor = new WasmCompositor(true);

onGpuDeviceLost((lostDevice) => {
	const resetPreview = wasmCompositor.handleDeviceLost(lostDevice);
	exportCompositor.handleDeviceLost(lostDevice);
	if (resetPreview && typeof window !== "undefined") {
		window.dispatchEvent(new Event("gz-gpu-device-lost"));
	}
});

/** Frames composited so far (read by the app's self-tests to measure fps). */
const renderStats = { frames: 0 };
if (typeof window !== "undefined") {
	(window as unknown as { __studioRenderStats: typeof renderStats }).__studioRenderStats = renderStats;
}

/**
 * Canvas sources (decoded video frames) go to the GPU directly; the wasm side
 * copies them into a reused texture. Older wasm builds / the WebGL backend only
 * take an OffscreenCanvas: then we fall back to copying into one (once detected).
 */
let directCanvasUploadUnsupported = false;

function uploadExternalTexture(texture: ExternalTextureDescriptor, background: boolean) {
	const isCanvas =
		(typeof HTMLCanvasElement !== "undefined" &&
			texture.source instanceof HTMLCanvasElement) ||
		(typeof OffscreenCanvas !== "undefined" &&
			texture.source instanceof OffscreenCanvas);
	if (isCanvas && !directCanvasUploadUnsupported) {
		try {
			uploadTexture({
				id: texture.id,
				source: texture.source,
				width: texture.width,
				height: texture.height,
			}, background);
			return;
		} catch (error) {
			if (texture.source instanceof OffscreenCanvas) throw error;
			directCanvasUploadUnsupported = true;
		}
	}
	uploadTexture({
		id: texture.id,
		source: ensureOffscreenCanvas({
			source: texture.source,
			width: texture.width,
			height: texture.height,
			label: `texture upload ${texture.id}`,
		}),
		width: texture.width,
		height: texture.height,
	}, background);
}

function createBackingCanvas({
	width,
	height,
}: {
	width: number;
	height: number;
}): OffscreenCanvas {
	if (typeof OffscreenCanvas === "undefined") {
		throw new Error("OffscreenCanvas is not supported in this environment");
	}
	return new OffscreenCanvas(width, height);
}

function ensureOffscreenCanvas({
	source,
	width,
	height,
	label,
}: {
	source: CanvasImageSource;
	width: number;
	height: number;
	label: string;
}): OffscreenCanvas {
	if (source instanceof OffscreenCanvas) {
		return source;
	}

	if (typeof OffscreenCanvas === "undefined") {
		throw new Error(`OffscreenCanvas is required for ${label}`);
	}

	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d");
	if (!context) {
		throw new Error(`Failed to get 2d context for ${label}`);
	}
	context.clearRect(0, 0, width, height);
	context.drawImage(source, 0, 0, width, height);
	return canvas;
}

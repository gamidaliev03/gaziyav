import { getShaderSource } from "@/effects/shader-sources";
import type { EffectPass } from "@/effects/types";
import { composeShaderSource, ENGINE_FULLSCREEN_WGSL } from "./engine-wgsl";
import type { FrameDescriptor, FrameItemDescriptor, LayerDescriptor } from "./types";

/**
 * Background WebGPU shader pipeline warmup keyed per GPUDevice (PERF-06).
 *
 * Each active GPUDevice tracks its own compiled/warming/failed shader map keyed by
 * shader id and exact WGSL source string. Device loss invalidates that device's
 * entries cleanly, concurrent requests on a device share a single compile promise,
 * and compile rejections settle with an explicit `failed` state rather than masquerading
 * as `ready` or spinning a retry loop (FX-10 / PERF-06).
 */

export type GpuDevice = {
	createShaderModule(descriptor: { code: string }): object;
	createBindGroupLayout(descriptor: { entries: object[] }): object;
	createPipelineLayout(descriptor: { bindGroupLayouts: object[] }): object;
	createRenderPipelineAsync(descriptor: object): Promise<unknown>;
	lost: Promise<unknown>;
};

type GpuAdapterClass = { prototype: { requestDevice: (...args: unknown[]) => Promise<GpuDevice> } };
const FRAGMENT_STAGE = 0x2;
const COLOR_WRITE_ALL = 0xf;

export type ShaderWarmupState = "ready" | "warming" | "failed" | "unavailable";

export type ShaderWarmupOutcome = {
	id: string;
	state: "ready" | "failed" | "unavailable";
	error?: unknown;
};

type DeviceShaderEntry = {
	source: string;
	state: "warming" | "ready" | "failed";
	promise: Promise<ShaderWarmupOutcome>;
	error?: unknown;
};

export const MAX_SHADER_COMPILE_RETRIES = 3;

export interface ShaderRetryState {
	canRetry: boolean;
	attemptsUsed: number;
	maxRetries: number;
}

const devices: GpuDevice[] = [];
const lostDevices = new WeakSet<GpuDevice>();
const deviceStates = new WeakMap<GpuDevice, Map<string, DeviceShaderEntry>>();
const deviceRetries = new WeakMap<GpuDevice, Map<string, { source: string; attempts: number }>>();
const kits = new WeakMap<GpuDevice, { layout: object; vertex: object }>();
export type ShaderReadyEvent = {
	device: GpuDevice;
	id: string;
	state: "ready" | "failed";
};
const readyListeners = new Set<(event: ShaderReadyEvent) => void>();
const deviceLossListeners = new Set<(device: GpuDevice) => void>();
const deviceCaptureListeners = new Set<(device: GpuDevice) => void>();
let primaryEngineDevice: GpuDevice | null = null;
let capturing = false;

function notifyReadyListeners(event: ShaderReadyEvent): void {
	for (const listener of readyListeners) listener(event);
}

/** Sets the explicit primary engine GPUDevice used by default warmup/thumbnail callers (RF-06). */
export function setPrimaryEngineDevice(device: GpuDevice | null): void {
	if (!device) {
		primaryEngineDevice = null;
		return;
	}
	registerCompositorDevice(device);
	primaryEngineDevice = device;
}

/** Explicitly registers an owning compositor GPUDevice and invalidates it on device loss. */
export function registerCompositorDevice(device: GpuDevice): () => void {
	if (!devices.includes(device)) {
		devices.push(device);
	}
	if (!primaryEngineDevice || lostDevices.has(primaryEngineDevice)) {
		primaryEngineDevice = device;
	}
	device.lost
		.then(() => {
			unregisterCompositorDevice(device);
		})
		.catch(() => {
			unregisterCompositorDevice(device);
		});
	return () => unregisterCompositorDevice(device);
}

/** Unregisters a GPUDevice and drops its cached shader readiness & pipeline kit. */
export function unregisterCompositorDevice(device: GpuDevice): void {
	lostDevices.add(device);
	const at = devices.indexOf(device);
	if (at >= 0) devices.splice(at, 1);
	if (primaryEngineDevice === device) {
		primaryEngineDevice = devices.find((d) => !lostDevices.has(d)) ?? null;
	}
	deviceStates.delete(device);
	deviceRetries.delete(device);
	kits.delete(device);
	for (const listener of deviceLossListeners) {
		try {
			listener(device);
		} catch {}
	}
}

/** Called when any registered GPUDevice is lost so compositors can recreate device-bound state. */
export function onGpuDeviceLost(listener: (device: GpuDevice) => void): () => void {
	deviceLossListeners.add(listener);
	return () => {
		deviceLossListeners.delete(listener);
	};
}

/** Before the engine asks for its GPU device: keep a handle to it for the background compiles. */
export function captureGpuDevices(): void {
	const adapterClass = (globalThis as { GPUAdapter?: GpuAdapterClass }).GPUAdapter;
	if (capturing || !adapterClass) return;
	capturing = true;
	const original = adapterClass.prototype.requestDevice;
	adapterClass.prototype.requestDevice = async function requestDevice(this: unknown, ...args: unknown[]) {
		const device = await original.apply(this, args);
		if (deviceCaptureListeners.size > 0) {
			for (const listener of deviceCaptureListeners) {
				try {
					listener(device);
				} catch {}
			}
		} else if (!primaryEngineDevice || lostDevices.has(primaryEngineDevice)) {
			// Legacy/default path when a caller initializes WebGPU without captureDeviceDuring:
			// only bind the first engine device; never overwrite it with secondary display devices.
			registerCompositorDevice(device);
		}
		return device;
	};
}

/**
 * Captures the GPUDevice created while an async engine/compositor initializer runs so each
 * compositor binds its own explicit GPUDevice owner without leaking into other compositors (RF-06).
 */
export async function captureDeviceDuring<T>(
	fn: () => Promise<T>,
): Promise<{ result: T; device: GpuDevice | null }> {
	captureGpuDevices();
	let captured: GpuDevice | null = null;
	const listener = (device: GpuDevice) => {
		if (!captured) captured = device;
	};
	deviceCaptureListeners.add(listener);
	try {
		const result = await fn();
		return { result, device: captured };
	} finally {
		deviceCaptureListeners.delete(listener);
	}
}

/** The compositor's active primary WebGPU device, or null (WebGL, or not started): the colour scopes run on it (src/colour/scopes). */
export function engineGpuDevice(): GpuDevice | null {
	if (primaryEngineDevice && !lostDevices.has(primaryEngineDevice)) {
		return primaryEngineDevice;
	}
	return devices.find((d) => !lostDevices.has(d)) ?? null;
}

/**
 * Resolves the single owning GPUDevice to consult for readiness/warmup:
 * - explicit `device` -> strictly `[device]` (or `[]` if lost)
 * - explicit `null`   -> `[]` (caller explicitly has no WebGPU device)
 * - omitted (`undefined`) -> `[engineGpuDevice()]` (never aggregates unrelated foreign devices, RF-06)
 */
function targetDevices(device?: GpuDevice | null): GpuDevice[] {
	if (device === null) {
		return [];
	}
	if (device !== undefined) {
		return lostDevices.has(device) ? [] : [device];
	}
	const primary = engineGpuDevice();
	return primary ? [primary] : [];
}

function stateMapFor(device: GpuDevice): Map<string, DeviceShaderEntry> {
	let map = deviceStates.get(device);
	if (!map) {
		map = new Map();
		deviceStates.set(device, map);
	}
	return map;
}

/** The engine's effect pipeline layout (rust/crates/effects/src/pipeline.rs, gpu/src/context.rs), entry for entry. */
function kitFor(device: GpuDevice): { layout: object; vertex: object } {
	const cached = kits.get(device);
	if (cached) return cached;
	const texture = (binding: number) => ({
		binding,
		visibility: FRAGMENT_STAGE,
		texture: { sampleType: "float", viewDimension: "2d", multisampled: false },
	});
	const layout = device.createPipelineLayout({
		bindGroupLayouts: [
			device.createBindGroupLayout({ entries: [texture(0), { binding: 1, visibility: FRAGMENT_STAGE, sampler: { type: "filtering" } }] }),
			device.createBindGroupLayout({ entries: [{ binding: 0, visibility: FRAGMENT_STAGE, buffer: { type: "uniform", hasDynamicOffset: false } }] }),
			device.createBindGroupLayout({ entries: [texture(0), texture(1), texture(2)] }),
		],
	});
	const kit = { layout, vertex: device.createShaderModule({ code: ENGINE_FULLSCREEN_WGSL }) };
	kits.set(device, kit);
	return kit;
}

function compileAsync(device: GpuDevice, code: string): Promise<unknown> {
	const { layout, vertex } = kitFor(device);
	return device.createRenderPipelineAsync({
		layout,
		vertex: {
			module: vertex,
			entryPoint: "vertex_main",
			buffers: [{ arrayStride: 8, stepMode: "vertex", attributes: [{ format: "float32x2", offset: 0, shaderLocation: 0 }] }],
		},
		fragment: {
			module: device.createShaderModule({ code }),
			entryPoint: "fragment_main",
			targets: [{ format: "bgra8unorm", writeMask: COLOR_WRITE_ALL }],
		},
		primitive: { topology: "triangle-list" },
		multisample: { count: 1 },
	});
}

/** Called when a background compile finished or settled (the player draws the frame again with that pass). */
export function onShaderReady(listener: (event: ShaderReadyEvent) => void): () => void {
	readyListeners.add(listener);
	return () => {
		readyListeners.delete(listener);
	};
}

/** Returns detailed warmup status for `id` on `device` (or across all active registered devices). */
export function getShaderWarmupStatus(
	id: string,
	device?: GpuDevice | null,
): { state: ShaderWarmupState; error?: unknown } {
	const targets = targetDevices(device);
	if (targets.length === 0) return { state: "ready" };
	const source = getShaderSource(id);
	if (!source) return { state: "ready" }; // built-in compiled with the engine

	let hasWarming = false;
	for (const dev of targets) {
		const entry = deviceStates.get(dev)?.get(id);
		if (!entry || entry.source !== source) {
			return { state: "unavailable" };
		}
		if (entry.state === "failed") {
			return { state: "failed", error: entry.error };
		}
		if (entry.state === "warming") {
			hasWarming = true;
		}
	}
	return { state: hasWarming ? "warming" : "ready" };
}

/** True when `device` (or all active registered devices) has compiled `id`'s current source cleanly. */
export function isShaderReady(id: string, device?: GpuDevice | null): boolean {
	return getShaderWarmupStatus(id, device).state === "ready";
}

/** True while a background compile is running on `device` (or any active registered device). */
export function isWarming(device?: GpuDevice | null): boolean {
	for (const dev of targetDevices(device)) {
		const map = deviceStates.get(dev);
		if (!map) continue;
		for (const entry of map.values()) {
			if (entry.state === "warming") return true;
		}
	}
	return false;
}

function warmShaderOnDevice(device: GpuDevice, id: string, source: string): Promise<ShaderWarmupOutcome> {
	const map = stateMapFor(device);
	const existing = map.get(id);
	if (existing && existing.source === source) {
		// Deduplicates concurrent requests AND prevents retry loops on failed compiles.
		return existing.promise;
	}

	const code = composeShaderSource(source);
	let entry!: DeviceShaderEntry;
	let rawCompile: Promise<unknown>;
	try {
		rawCompile = compileAsync(device, code);
	} catch (error) {
		rawCompile = Promise.reject(error);
	}
	const promise: Promise<ShaderWarmupOutcome> = rawCompile.then(
		(): ShaderWarmupOutcome => {
			if (lostDevices.has(device) || deviceStates.get(device)?.get(id) !== entry) {
				return { id, state: "unavailable" };
			}
			entry.state = "ready";
			deviceRetries.get(device)?.delete(id);
			notifyReadyListeners({ device, id, state: "ready" });
			return { id, state: "ready" };
		},
		(error): ShaderWarmupOutcome => {
			if (lostDevices.has(device) || deviceStates.get(device)?.get(id) !== entry) {
				return { id, state: "unavailable", error };
			}
			entry.state = "failed";
			entry.error = error;
			notifyReadyListeners({ device, id, state: "failed" });
			return { id, state: "failed", error };
		},
	);

	entry = { source, state: "warming", promise };
	map.set(id, entry);
	return promise;
}

function retryMapFor(device: GpuDevice): Map<string, { source: string; attempts: number }> {
	let map = deviceRetries.get(device);
	if (!map) {
		map = new Map();
		deviceRetries.set(device, map);
	}
	return map;
}

function retryAttemptsFor(device: GpuDevice, id: string, source: string): number {
	const rec = deviceRetries.get(device)?.get(id);
	return rec && rec.source === source ? rec.attempts : 0;
}

/** Returns the human-readable failure reason for a failed shader warmup on `device`. */
export function getShaderFailureError(id: string, device?: GpuDevice | null): string | undefined {
	const status = getShaderWarmupStatus(id, device);
	if (status.state !== "failed" || status.error === undefined) return undefined;
	return status.error instanceof Error ? status.error.message : String(status.error);
}

/** Reports whether explicit user retry is still available (within bounded retry limit) for failed shaders (RF-05). */
export function getShaderRetryState(
	shaderIds: readonly string[],
	device?: GpuDevice | null,
	maxRetries = MAX_SHADER_COMPILE_RETRIES,
): ShaderRetryState {
	const targets = targetDevices(device);
	const unique = [...new Set(shaderIds)];
	if (targets.length === 0 || unique.length === 0) {
		return { canRetry: false, attemptsUsed: 0, maxRetries };
	}
	let maxAttemptsUsed = 0;
	let anyRetryable = false;
	for (const dev of targets) {
		const map = deviceStates.get(dev);
		for (const id of unique) {
			const source = getShaderSource(id);
			if (!source) continue;
			const entry = map?.get(id);
			if (!entry || entry.source !== source || entry.state !== "failed") continue;
			const used = retryAttemptsFor(dev, id, source);
			if (used > maxAttemptsUsed) maxAttemptsUsed = used;
			if (used < maxRetries) anyRetryable = true;
		}
	}
	return { canRetry: anyRetryable, attemptsUsed: maxAttemptsUsed, maxRetries };
}

/**
 * Explicitly clears cached failed compile entries for `shaderIds` on `device` and starts
 * a fresh compile attempt, bounded by `maxRetries` per (device, shader, source) so retries
 * can never spin infinitely (RF-05).
 */
export function retryFailedShaders(
	shaderIds: readonly string[],
	device?: GpuDevice | null,
	options: { maxRetries?: number } = {},
): { retried: string[]; exhausted: string[] } {
	const maxRetries = options.maxRetries ?? MAX_SHADER_COMPILE_RETRIES;
	const targets = targetDevices(device);
	const unique = [...new Set(shaderIds)];
	const retried = new Set<string>();
	const exhausted = new Set<string>();

	for (const dev of targets) {
		const states = deviceStates.get(dev);
		if (!states) continue;
		const retries = retryMapFor(dev);
		for (const id of unique) {
			const source = getShaderSource(id);
			if (!source) continue;
			const entry = states.get(id);
			if (!entry || entry.source !== source || entry.state !== "failed") continue;
			const used = retryAttemptsFor(dev, id, source);
			if (used >= maxRetries) {
				exhausted.add(id);
				continue;
			}
			retries.set(id, { source, attempts: used + 1 });
			states.delete(id);
			retried.add(id);
			void warmShaderOnDevice(dev, id, source);
		}
	}

	return { retried: [...retried], exhausted: [...exhausted] };
}

/** Starts (or reuses) the background compile of `id` on `device` (or all active registered devices). */
export function warmShader(id: string, device?: GpuDevice | null): Promise<ShaderWarmupOutcome> {
	const targets = targetDevices(device);
	if (targets.length === 0) return Promise.resolve({ id, state: "ready" });
	const source = getShaderSource(id);
	if (!source) return Promise.resolve({ id, state: "ready" });

	if (targets.length === 1) {
		return warmShaderOnDevice(targets[0], id, source);
	}
	return Promise.all(targets.map((dev) => warmShaderOnDevice(dev, id, source))).then((outcomes) => {
		const failedOutcome = outcomes.find((o) => o.state === "failed");
		if (failedOutcome) return failedOutcome;
		const unavailable = outcomes.find((o) => o.state === "unavailable");
		return unavailable ?? { id, state: "ready" };
	});
}

/** Resolves when every shader in `ids` has settled (either `ready` or `failed`, never hanging). */
export function whenShadersReady(
	ids: string[],
	device?: GpuDevice | null,
): Promise<ShaderWarmupOutcome[]> {
	const unique = [...new Set(ids)];
	const targets = targetDevices(device);
	if (targets.length === 0 || unique.length === 0) {
		return Promise.resolve(unique.map((id) => ({ id, state: "ready" })));
	}
	return Promise.all(unique.map((id) => warmShader(id, device)));
}

/**
 * The frame the player can draw now: passes whose shader is still compiling are left out (warming them), a
 * transition whose shader is compiling is a plain cut (the outgoing clip before the middle, the incoming after).
 * Passes whose shader failed compilation are omitted cleanly without triggering a retry loop.
 */
export function frameWithoutColdShaders(
	frame: FrameDescriptor,
	device?: GpuDevice | null,
): { frame: FrameDescriptor; incomplete: boolean; failedShaders: string[] } {
	const targets = targetDevices(device);
	if (targets.length === 0) return { frame, incomplete: false, failedShaders: [] };
	let incomplete = false;
	const failedShadersSet = new Set<string>();

	const groupState = (group: EffectPass[]): "ready" | "warming" | "failed" => {
		let state: "ready" | "warming" | "failed" = "ready";
		for (const pass of group) {
			const status = getShaderWarmupStatus(pass.shader, device);
			if (status.state === "ready") continue;
			if (status.state === "failed") {
				failedShadersSet.add(pass.shader);
				state = "failed";
				continue;
			}
			// "unavailable" or "warming": ensure warmup is started and mark frame incomplete
			void warmShader(pass.shader, device);
			if (state !== "failed") state = "warming";
		}
		return state;
	};

	const filterGroups = (groups: EffectPass[][]): { kept: EffectPass[][]; droppedAny: boolean; droppedWarming: boolean } => {
		const kept: EffectPass[][] = [];
		let droppedAny = false;
		let droppedWarming = false;
		for (const group of groups) {
			const st = groupState(group);
			if (st === "ready") {
				kept.push(group);
			} else {
				droppedAny = true;
				if (st === "warming") droppedWarming = true;
			}
		}
		return { kept, droppedAny, droppedWarming };
	};

	const layer = (descriptor: LayerDescriptor): LayerDescriptor => {
		const pre = filterGroups(descriptor.effectPassGroups);
		const post = descriptor.afterMaskPassGroups ? filterGroups(descriptor.afterMaskPassGroups) : null;
		if (pre.droppedWarming || post?.droppedWarming) incomplete = true;
		if (!pre.droppedAny && !post?.droppedAny) return descriptor;
		return {
			...descriptor,
			effectPassGroups: pre.kept,
			...(post ? { afterMaskPassGroups: post.kept } : {}),
		};
	};

	const mapItems = (list: FrameItemDescriptor[]): FrameItemDescriptor[] => {
		const items: FrameItemDescriptor[] = [];
		for (const item of list) {
			if (item.type === "layer") {
				const { type: _type, ...descriptor } = item;
				items.push({ type: "layer", ...layer(descriptor) });
			} else if (item.type === "sceneEffect") {
				const res = filterGroups(item.effectPassGroups);
				if (res.droppedWarming) incomplete = true;
				if (res.kept.length > 0) items.push({ ...item, effectPassGroups: res.kept });
			} else if (item.type === "sceneTransition") {
				const from = mapItems(item.from);
				const to = mapItems(item.to);
				const res = filterGroups(item.effectPassGroups);
				if (!res.droppedAny) {
					items.push({ ...item, from, to });
					continue;
				}
				if (res.droppedWarming) incomplete = true;
				const progress = Number(item.effectPassGroups[0]?.[0]?.uniforms.u_progress ?? 0);
				items.push(...(progress >= 0.5 ? to : from));
			} else {
				const from = item.from ? layer(item.from) : null;
				const to = item.to ? layer(item.to) : null;
				const res = filterGroups(item.effectPassGroups);
				if (!res.droppedAny) {
					items.push({ ...item, from, to });
					continue;
				}
				if (res.droppedWarming) incomplete = true;
				const progress = Number(item.effectPassGroups[0]?.[0]?.uniforms.u_progress ?? 0);
				const shown = (progress >= 0.5 ? to : from) ?? from ?? to;
				if (shown) items.push({ type: "layer", ...shown });
			}
		}
		return items;
	};

	const items = mapItems(frame.items);
	const failedShaders = [...failedShadersSet];
	const changed = incomplete || failedShaders.length > 0;
	return { frame: changed ? { ...frame, items } : frame, incomplete, failedShaders };
}

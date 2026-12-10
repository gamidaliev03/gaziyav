import { buildCube, clamp01, cubeFromBytes, cubeToStrip, decodeCubeBytes, digestCubeBytes, hashStringFull, type Cube, LUT_SIZE } from "./cube";
import { GRADE_LOOKS } from "./grades";
import { onMemoryPressure } from "@/platform/memory-pressure";

// (MIT). Each is baked into a 33³ cube at first use.

type RGB = [number, number, number];

const luma = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mixv = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sat = (c: RGB, s: number): RGB => {
	const y = luma(c);
	return [y + (c[0] - y) * s, y + (c[1] - y) * s, y + (c[2] - y) * s];
};
/** Smooth S-curve around 0.5; k > 0 adds contrast. */
const scurve = (v: number, k: number) => {
	const x = clamp01(v);
	const s = x * x * (3 - 2 * x);
	return x + (s - x) * k;
};
const curve = (c: RGB, k: number): RGB => [scurve(c[0], k), scurve(c[1], k), scurve(c[2], k)];
const lift = (c: RGB, black: number, white = 1): RGB => c.map((v) => black + v * (white - black)) as RGB;
const gain = (c: RGB, g: RGB): RGB => [c[0] * g[0], c[1] * g[1], c[2] * g[2]];
const toneSplit = (c: RGB, shadow: RGB, highlight: RGB, amount: number): RGB => {
	const y = luma(c);
	const ws = Math.max(0, 1 - 2 * y);
	const wh = Math.max(0, 2 * y - 1);
	return [
		c[0] + (shadow[0] * ws + highlight[0] * wh) * amount,
		c[1] + (shadow[1] * ws + highlight[1] * wh) * amount,
		c[2] + (shadow[2] * ws + highlight[2] * wh) * amount,
	];
};

export interface LookDefinition {
	id: string;
	name: string;
	fn: (c: RGB) => RGB;
}

const BASE_LOOKS: LookDefinition[] = [
	{
		id: "warmPhone",
		name: "Warm Phone",
		fn: (c) => sat(lift(gain(curve(c, 0.15), [1.05, 1.0, 0.92]), 0.02), 1.08),
	},
	{ id: "clean", name: "Clean", fn: (c) => sat(curve(c, 0.25), 1.06) },
	{ id: "softContrast", name: "Soft Contrast", fn: (c) => sat(lift(curve(c, 0.35), 0.04, 0.97), 0.95) },
	{
		id: "coolTech",
		name: "Cool Tech",
		fn: (c) => toneSplit(sat(curve(gain(c, [0.94, 1.0, 1.08]), 0.3), 0.9), [-0.05, 0.02, 0.08], [0.0, 0.02, 0.04], 1),
	},
	{
		id: "film90s",
		name: "90s Film",
		fn: (c) => sat(lift(toneSplit(gain(curve(c, 0.2), [1.06, 1.02, 0.9]), [0.0, 0.04, 0.02], [0.05, 0.02, -0.03], 1), 0.06, 0.95), 0.85),
	},
	{
		id: "juicy",
		name: "Juicy Product",
		fn: (c) => {
			const y = luma(c);
			const s = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
			// vibrance: boost low-saturation colors more, keep skin (r > g > b) gentler
			const skin = c[0] > c[1] && c[1] > c[2] ? 0.5 : 1;
			const boosted = sat(c, 1 + 0.45 * (1 - s) * skin);
			return curve(mixv([y, y, y], boosted, 1), 0.2);
		},
	},
	{
		id: "bwContrast",
		name: "B&W Contrast",
		fn: (c) => {
			const y = scurve(0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], 0.6);
			return [y, y, y];
		},
	},
	{
		id: "night",
		name: "Night",
		fn: (c) => sat(gain(curve(c, 0.2), [0.78, 0.88, 1.12]).map((v) => v * 0.85) as RGB, 0.7),
	},
	{ id: "pastel", name: "Pastel", fn: (c) => sat(lift(gain(c, [1.02, 1.0, 1.04]), 0.08, 0.98), 0.8) },
	{
		id: "tealOrange",
		name: "Teal & Orange",
		fn: (c) => toneSplit(curve(c, 0.25), [-0.06, 0.03, 0.07], [0.08, 0.02, -0.07], 1),
	},
];

/** The base looks, then the designer grades (grades.ts). */
export const LOOKS: LookDefinition[] = [...BASE_LOOKS, ...GRADE_LOOKS];

export const DEFAULT_CUSTOM_CUBE_BYTE_BUDGET = 16 * 1024 * 1024;
export const DEFAULT_CUSTOM_CUBE_MAX_ENTRIES = 32;
export const DEFAULT_STRIP_BYTE_BUDGET = 16 * 1024 * 1024;
const MAX_RECENT_CUSTOM_IDS = 64;

export type LutStrip = { width: number; height: number; pixels: Uint8ClampedArray };

interface CustomCubeEntry {
	cube: Cube;
	bytes: number;
}

interface StripEntry {
	strip: LutStrip;
	bytes: number;
}

const cubeCache = new Map<string, Cube>();
const stripCache = new Map<string, StripEntry>();
const customCubes = new Map<string, CustomCubeEntry>();
const recentCustomIds = new Map<string, string | null>();
const pinnedCounts = new Map<string, number>();

let customCubeByteBudget = DEFAULT_CUSTOM_CUBE_BYTE_BUDGET;
let stripByteBudget = DEFAULT_STRIP_BYTE_BUDGET;
let customCubeBytes = 0;
let stripBytes = 0;
let fullHashCount = 0;
let evictionCount = 0;
let pendingPressureRelease = false;

function isPinned(textureId: string): boolean {
	return (pinnedCounts.get(textureId) ?? 0) > 0;
}

function touchMap<K, V>(map: Map<K, V>, key: K, value: V): void {
	map.delete(key);
	map.set(key, value);
}

function evictCustomCubesTo(byteLimit: number, maxEntries: number): void {
	for (const [id, entry] of customCubes) {
		if (customCubeBytes <= byteLimit && customCubes.size <= maxEntries) break;
		if (isPinned(id)) continue;
		customCubes.delete(id);
		customCubeBytes -= entry.bytes;
		evictionCount++;
	}
}

function evictStripsTo(byteLimit: number): void {
	for (const [id, entry] of stripCache) {
		if (stripBytes <= byteLimit) break;
		if (isPinned(id)) continue;
		stripCache.delete(id);
		stripBytes -= entry.bytes;
		evictionCount++;
	}
}

function storeCustomCube(id: string, cube: Cube): void {
	const existing = customCubes.get(id);
	if (existing) {
		customCubeBytes -= existing.bytes;
		customCubes.delete(id);
	}
	const bytes = cube.data.byteLength;
	customCubes.set(id, { cube, bytes });
	customCubeBytes += bytes;
	evictCustomCubesTo(customCubeByteBudget, DEFAULT_CUSTOM_CUBE_MAX_ENTRIES);
}

function cubeMatchesBytes(cube: Cube, size: number, bytes: Uint8Array): boolean {
	if (cube.size !== size || cube.data.length !== bytes.length) return false;
	for (let i = 0; i < bytes.length; i++) {
		if (Math.round(cube.data[i] * 255) !== bytes[i]) return false;
	}
	return true;
}

/**
 * Pin a LUT texture ID while an active frame or GPU upload consumes it.
 * Pinned entries are protected from LRU eviction and memory pressure until released.
 */
export function pinLutTexture(textureId: string): () => void {
	pinnedCounts.set(textureId, (pinnedCounts.get(textureId) ?? 0) + 1);
	let released = false;
	return () => {
		if (released) return;
		released = true;
		const next = (pinnedCounts.get(textureId) ?? 0) - 1;
		if (next > 0) {
			pinnedCounts.set(textureId, next);
			return;
		}
		pinnedCounts.delete(textureId);
		if (pendingPressureRelease) {
			if (pinnedCounts.size === 0) pendingPressureRelease = false;
			evictCustomCubesTo(0, 0);
			evictStripsTo(0);
			for (const [encoded, id] of recentCustomIds) {
				if (!id || !isPinned(id)) recentCustomIds.delete(encoded);
			}
			return;
		}
		if (customCubeBytes > customCubeByteBudget || customCubes.size > DEFAULT_CUSTOM_CUBE_MAX_ENTRIES) {
			evictCustomCubesTo(customCubeByteBudget, DEFAULT_CUSTOM_CUBE_MAX_ENTRIES);
		}
		if (stripBytes > stripByteBudget) {
			evictStripsTo(stripByteBudget);
		}
	};
}

/**
 * Releases all unpinned decoded LUT cubes, strips and cached payload mappings.
 * Call on project close or memory pressure; active pinned textures stay intact until unpinned.
 */
export function releaseUnpinnedCustomLuts(): void {
	cubeCache.clear();
	evictCustomCubesTo(0, 0);
	evictStripsTo(0);
	for (const [encoded, id] of recentCustomIds) {
		if (!id || !isPinned(id)) recentCustomIds.delete(encoded);
	}
	pendingPressureRelease = pinnedCounts.size > 0;
}

export function setCustomLutBudgetBytes(bytes: number): void {
	customCubeByteBudget = Math.max(0, bytes);
	evictCustomCubesTo(customCubeByteBudget, DEFAULT_CUSTOM_CUBE_MAX_ENTRIES);
}

export function setLutStripBudgetBytes(bytes: number): void {
	stripByteBudget = Math.max(0, bytes);
	evictStripsTo(stripByteBudget);
}

export interface LutCacheStats {
	customCubeCount: number;
	customCubeBytes: number;
	stripCount: number;
	stripBytes: number;
	pinnedCount: number;
	builtInCubeCount: number;
	recentIdCount: number;
	fullHashCount: number;
	evictionCount: number;
}

export function getLutCacheStats(): LutCacheStats {
	return {
		customCubeCount: customCubes.size,
		customCubeBytes,
		stripCount: stripCache.size,
		stripBytes,
		pinnedCount: pinnedCounts.size,
		builtInCubeCount: cubeCache.size,
		recentIdCount: recentCustomIds.size,
		fullHashCount,
		evictionCount,
	};
}

export function resetLutCacheStatsForTest(): void {
	fullHashCount = 0;
	evictionCount = 0;
}

// Memory short: built-in look tables and all unpinned custom LUTs & strips are dropped (rehydrated from serialized project bytes on next use).
onMemoryPressure(() => {
	releaseUnpinnedCustomLuts();
});

export function getLookCube(id: string): Cube | null {
	const cached = cubeCache.get(id);
	if (cached) return cached;
	const look = LOOKS.find((l) => l.id === id);
	if (!look) return null;
	const cube = buildCube((r, g, b) => look.fn([r, g, b]));
	cubeCache.set(id, cube);
	return cube;
}

/** Deterministic full-content SHA-256 hash over every character (never sampled). */
export function hashString(value: string): string {
	return hashStringFull(value);
}

function rememberRecentId(encoded: string, id: string | null): void {
	recentCustomIds.delete(encoded);
	recentCustomIds.set(encoded, id);
	while (recentCustomIds.size > MAX_RECENT_CUSTOM_IDS) {
		const oldest = recentCustomIds.keys().next().value;
		if (oldest === undefined) break;
		recentCustomIds.delete(oldest);
	}
}

/**
 * Registers an imported LUT (base64 8-bit cube) and returns its full-content texture id.
 * - Computes a full SHA-256 digest over format, size, color space and all bytes once per payload.
 * - Reuses the cached id across unchanged frames with zero repeated hashing.
 * - Rehydrates evicted CPU cube storage from `encoded` when needed without re-hashing.
 */
export function customLutTextureId(encoded: string): string | null {
	if (typeof encoded !== "string" || encoded.length === 0) return null;
	const cached = recentCustomIds.get(encoded);
	if (cached !== undefined) {
		touchMap(recentCustomIds, encoded, cached);
		if (cached === null) return null;
		const resident = customCubes.get(cached);
		if (resident) {
			touchMap(customCubes, cached, resident);
			return cached;
		}
		// Evicted under LRU or pressure: rehydrate from serialized bytes without re-hashing.
		const decoded = decodeCubeBytes(encoded);
		if (!decoded) {
			recentCustomIds.delete(encoded);
			return null;
		}
		storeCustomCube(cached, cubeFromBytes(decoded.size, decoded.bytes));
		return cached;
	}

	const decoded = decodeCubeBytes(encoded);
	if (!decoded) {
		rememberRecentId(encoded, null);
		return null;
	}

	fullHashCount++;
	const digest = digestCubeBytes(decoded.size, decoded.bytes, "srgb");
	const baseId = `lut:custom:${digest}`;
	let id = baseId;
	let suffix = 1;
	while (customCubes.has(id) && !cubeMatchesBytes(customCubes.get(id)!.cube, decoded.size, decoded.bytes)) {
		id = `${baseId}~${suffix++}`;
	}

	const resident = customCubes.get(id);
	if (resident) {
		touchMap(customCubes, id, resident);
	} else {
		storeCustomCube(id, cubeFromBytes(decoded.size, decoded.bytes));
	}
	rememberRecentId(encoded, id);
	return id;
}

export function lookTextureId(lookId: string): string {
	return `lut:look:${lookId}`;
}

export function getCubeForTextureId(textureId: string): Cube | null {
	if (textureId.startsWith("lut:look:")) return getLookCube(textureId.slice("lut:look:".length));
	if (textureId.startsWith("lut:custom:")) {
		const entry = customCubes.get(textureId);
		if (!entry) return null;
		touchMap(customCubes, textureId, entry);
		return entry.cube;
	}
	return null;
}

/** LUT strip pixels for a compositor aux texture id (bounded LRU cache, respects pins). */
export function getLutStrip(textureId: string): LutStrip | null {
	const cached = stripCache.get(textureId);
	if (cached) {
		touchMap(stripCache, textureId, cached);
		return cached.strip;
	}
	const cube = getCubeForTextureId(textureId);
	if (!cube) return null;
	const pixels = cubeToStrip(cube);
	const strip: LutStrip = { width: cube.size * cube.size, height: cube.size, pixels };
	const bytes = pixels.byteLength;
	stripCache.set(textureId, { strip, bytes });
	stripBytes += bytes;
	evictStripsTo(stripByteBudget);
	return strip;
}

export { LUT_SIZE };

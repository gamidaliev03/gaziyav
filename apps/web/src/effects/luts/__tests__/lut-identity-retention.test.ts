import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildCube, encodeCube, formatCube, parseCube, sampleCube, type Cube } from "@/effects/luts/cube";
import {
	customLutTextureId,
	DEFAULT_CUSTOM_CUBE_BYTE_BUDGET,
	getCubeForTextureId,
	getLutCacheStats,
	getLutStrip,
	hashString,
	pinLutTexture,
	releaseUnpinnedCustomLuts,
	resetLutCacheStatsForTest,
	setCustomLutBudgetBytes,
} from "@/effects/luts/looks";
import { colorLutTextureId } from "@/effects/definitions/studio/color";
import { relieveMemory } from "@/platform/memory-pressure";

/** Independent reference evaluator (8-bit quantized 33^3 table, trilinear interpolation, amount blend). */
function evaluateCubeReference(cube: Cube, rgb8: [number, number, number], amount = 1): [number, number, number] {
	const quantized = new Float32Array(cube.data.length);
	for (let i = 0; i < cube.data.length; i++) {
		quantized[i] = Math.round(Math.max(0, Math.min(1, cube.data[i])) * 255) / 255;
	}
	const qCube: Cube = { size: cube.size, data: quantized };
	const [r, g, b] = [rgb8[0] / 255, rgb8[1] / 255, rgb8[2] / 255];
	const [lr, lg, lb] = sampleCube(qCube, r, g, b);
	return [
		Math.round((r + (lr - r) * amount) * 255),
		Math.round((g + (lg - g) * amount) * 255),
		Math.round((b + (lb - b) * amount) * 255),
	];
}

function makeConstantBlackCube(): Cube {
	return { size: 33, data: new Float32Array(33 * 33 * 33 * 3) };
}

function makeSingleCornerBlueCube(): Cube {
	const cube = makeConstantBlackCube();
	cube.data[2] = 1; // index 2 = blue channel at origin (0,0,0)
	return cube;
}

function makeRedBlueSwapCube(): Cube {
	return buildCube((r, g, b) => [b, g, r], 33);
}

function makeUniqueCube(index: number): Cube {
	const data = new Float32Array(33 * 33 * 33 * 3);
	// Encode index across several bytes so every table is uniquely identifiable
	data[0] = ((index >> 0) & 0xff) / 255;
	data[1] = ((index >> 8) & 0xff) / 255;
	data[2] = 1;
	data[data.length - 1] = ((index * 37) & 0xff) / 255;
	return { size: 33, data };
}

describe("PERF-02: full-content LUT identity and collision resistance", () => {
	beforeEach(() => {
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
		resetLutCacheStatsForTest();
	});

	afterEach(() => {
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
	});

	test("constant black vs single-corner blue variant produce distinct texture IDs and strips in both orders", () => {
		const blackEncoded = encodeCube(makeConstantBlackCube());
		const blueCornerEncoded = encodeCube(makeSingleCornerBlueCube());
		expect(blackEncoded.length).toBe(blueCornerEncoded.length);

		// Forward order: black then single-corner blue
		const idBlack1 = customLutTextureId(blackEncoded);
		const idBlue1 = customLutTextureId(blueCornerEncoded);
		expect(idBlack1).not.toBeNull();
		expect(idBlue1).not.toBeNull();
		expect(idBlack1).not.toBe(idBlue1);

		const cubeBlack1 = getCubeForTextureId(idBlack1!)!;
		const cubeBlue1 = getCubeForTextureId(idBlue1!)!;
		expect([cubeBlack1.data[0], cubeBlack1.data[1], cubeBlack1.data[2]]).toEqual([0, 0, 0]);
		expect([cubeBlue1.data[0], cubeBlue1.data[1], cubeBlue1.data[2]]).toEqual([0, 0, 1]);

		const stripBlack1 = getLutStrip(idBlack1!)!;
		const stripBlue1 = getLutStrip(idBlue1!)!;
		expect(Array.from(stripBlack1.pixels.slice(0, 4))).toEqual([0, 0, 0, 255]);
		expect(Array.from(stripBlue1.pixels.slice(0, 4))).toEqual([0, 0, 255, 255]);

		// Reverse order after clearing state
		releaseUnpinnedCustomLuts();
		const idBlue2 = customLutTextureId(blueCornerEncoded);
		const idBlack2 = customLutTextureId(blackEncoded);
		expect(idBlue2).toBe(idBlue1);
		expect(idBlack2).toBe(idBlack1);
		const stripBlue2 = getLutStrip(idBlue2!)!;
		const stripBlack2 = getLutStrip(idBlack2!)!;
		expect(Array.from(stripBlue2.pixels.slice(0, 4))).toEqual([0, 0, 255, 255]);
		expect(Array.from(stripBlack2.pixels.slice(0, 4))).toEqual([0, 0, 0, 255]);
	});

	test("equal payloads share one allocation and 300 unchanged frames perform zero repeated full hashes", () => {
		const encoded = encodeCube(makeRedBlueSwapCube());
		const cloneEncoded = `${encoded}`;
		resetLutCacheStatsForTest();

		const firstId = customLutTextureId(encoded);
		expect(firstId).not.toBeNull();
		expect(getLutCacheStats().fullHashCount).toBe(1);

		const firstCube = getCubeForTextureId(firstId!);
		const firstStrip = getLutStrip(firstId!);

		// 300 unchanged frames resolving colorLutTextureId
		const params = { look: "custom", lutData: cloneEncoded };
		for (let frame = 0; frame < 300; frame++) {
			expect(colorLutTextureId(params)).toBe(firstId);
		}
		expect(getLutCacheStats().fullHashCount).toBe(1);
		expect(getCubeForTextureId(firstId!)).toBe(firstCube);
		expect(getLutStrip(firstId!)).toBe(firstStrip);
	});

	test("hashString hashes complete content with zero strided sampling collisions", () => {
		const a = "x".repeat(143748);
		const b = `${a.slice(0, 17)}y${a.slice(18)}`;
		expect(hashString(a)).not.toBe(hashString(b));
	});

	test("LUT drill vectors: parseCube round-trip & red-blue exchange matches reference at 0%, 50%, 100%", () => {
		const swapText = formatCube(makeRedBlueSwapCube(), "Red-Blue Swap");
		const parsed = parseCube(swapText);
		const encoded = encodeCube(parsed);
		const texId = customLutTextureId(encoded)!;
		const loaded = getCubeForTextureId(texId)!;

		const patch: [number, number, number] = [64, 128, 192];
		for (const [amount, expected] of [
			[0, [64, 128, 192]],
			[0.5, [128, 128, 128]],
			[1, [192, 128, 64]],
		] as const) {
			const actual = evaluateCubeReference(loaded, patch, amount);
			for (let c = 0; c < 3; c++) {
				expect(Math.abs(actual[c] - expected[c])).toBeLessThanOrEqual(2);
			}
		}
	});
});

describe("PERF-03: bounded decoded custom LUT memory under LRU and memory pressure", () => {
	beforeEach(() => {
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
		resetLutCacheStatsForTest();
	});

	afterEach(() => {
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
	});

	test("100 unique 33^3 tables stay within byte budget and memory pressure drops all unpinned bytes to zero", () => {
		const budget = 4 * 1024 * 1024; // 4 MiB (~9 decoded cubes max)
		setCustomLutBudgetBytes(budget);

		const payloads: string[] = [];
		for (let i = 0; i < 100; i++) {
			const encoded = encodeCube(makeUniqueCube(i));
			payloads.push(encoded);
			const id = customLutTextureId(encoded);
			expect(id).not.toBeNull();
			expect(getLutStrip(id!)).not.toBeNull();
		}

		const afterLoad = getLutCacheStats();
		expect(afterLoad.customCubeBytes).toBeLessThanOrEqual(budget);
		expect(afterLoad.evictionCount).toBeGreaterThan(0);

		// Simulate document close + memory pressure callback
		relieveMemory();
		const afterPressure = getLutCacheStats();
		expect(afterPressure.customCubeCount).toBe(0);
		expect(afterPressure.customCubeBytes).toBe(0);
		expect(afterPressure.stripCount).toBe(0);
		expect(afterPressure.stripBytes).toBe(0);
		expect(afterPressure.recentIdCount).toBe(0);

		// Rehydrating any table from serialized bytes recovers exact pixel values
		const id42 = customLutTextureId(payloads[42])!;
		const recovered = getCubeForTextureId(id42)!;
		expect(Math.round(recovered.data[0] * 255)).toBe(42);
		expect(Math.round(recovered.data[2] * 255)).toBe(255);
	});

	test("pinned active LUT survives memory pressure and releases cleanly when unpinned", () => {
		const activeEncoded = encodeCube(makeRedBlueSwapCube());
		const inactiveEncoded = encodeCube(makeSingleCornerBlueCube());

		const activeId = customLutTextureId(activeEncoded)!;
		const inactiveId = customLutTextureId(inactiveEncoded)!;
		const activeStripBefore = getLutStrip(activeId)!;
		expect(getLutStrip(inactiveId)).not.toBeNull();

		const unpin = pinLutTexture(activeId);
		relieveMemory();

		// Active pinned LUT and its strip remain intact; unpinned LUT is dropped
		expect(getCubeForTextureId(activeId)).not.toBeNull();
		expect(getLutStrip(activeId)).toBe(activeStripBefore);
		expect(getCubeForTextureId(inactiveId)).toBeNull();
		expect(getLutCacheStats().customCubeCount).toBe(1);

		// Releasing final pin drains deferred pressure entries cleanly
		unpin();
		expect(getLutCacheStats().customCubeCount).toBe(0);
		expect(getLutCacheStats().customCubeBytes).toBe(0);
		expect(getLutCacheStats().stripBytes).toBe(0);
	});

	test("recent ID hit transparently rehydrates an LRU-evicted cube without re-hashing", () => {
		// Budget for 2 cubes (~862 KiB)
		setCustomLutBudgetBytes(2 * 33 * 33 * 33 * 3 * 4);
		const a = encodeCube(makeUniqueCube(1));
		const b = encodeCube(makeUniqueCube(2));
		const c = encodeCube(makeUniqueCube(3));

		const idA = customLutTextureId(a)!;
		customLutTextureId(b);
		customLutTextureId(c);
		// `a` was evicted from customCubes by LRU, while `a` is still in recentCustomIds
		expect(getCubeForTextureId(idA)).toBeNull();
		const hashesBefore = getLutCacheStats().fullHashCount;

		// Calling customLutTextureId(a) rehydrates `a` from serialized bytes with ZERO re-hashing
		expect(customLutTextureId(a)).toBe(idA);
		expect(getLutCacheStats().fullHashCount).toBe(hashesBefore);
		const cubeA = getCubeForTextureId(idA)!;
		expect(cubeA).not.toBeNull();
		expect(Math.round(cubeA.data[0] * 255)).toBe(1);
	});

	test("five import and close cycles always return retained entries and bytes to zero", () => {
		for (let cycle = 0; cycle < 5; cycle++) {
			for (let i = 0; i < 10; i++) {
				const id = customLutTextureId(encodeCube(makeUniqueCube(cycle * 100 + i)))!;
				getLutStrip(id);
			}
			expect(getLutCacheStats().customCubeBytes).toBeGreaterThan(0);
			releaseUnpinnedCustomLuts();
			expect(getLutCacheStats().customCubeCount).toBe(0);
			expect(getLutCacheStats().customCubeBytes).toBe(0);
			expect(getLutCacheStats().stripBytes).toBe(0);
		}
	});
});

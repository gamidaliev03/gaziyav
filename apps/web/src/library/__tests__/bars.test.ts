// The small wave of a sound row: 48 loudness bars, one piece of maths for the catalogs, the server and the page.
import { describe, expect, test } from "bun:test";
import { BARS, barHeights, barsOf, isBars } from "@/library/bars";

const bytes = (p: string) => Array.from(atob(p), (c) => c.charCodeAt(0));

describe("barsOf", () => {
	test("48 bars as 64 characters, the loudest is 255", () => {
		const pcm = new Float32Array(8000);
		for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i / 5) * (i / pcm.length);
		const p = barsOf(pcm);
		expect(p.length).toBe(64);
		expect(isBars(p)).toBe(true);
		const b = bytes(p);
		expect(b.length).toBe(BARS);
		expect(Math.max(...b)).toBe(255);
		// a sound that grows: the bars grow
		expect(b[40]).toBeGreaterThan(b[8]);
		expect(b[47]).toBeGreaterThan(245);
	});

	test("silence is 48 zeros, never NaN", () => {
		const b = bytes(barsOf(new Float32Array(4000)));
		expect(b).toEqual(new Array(BARS).fill(0));
		expect(bytes(barsOf(new Float32Array(0)))).toEqual(new Array(BARS).fill(0));
	});

	test("a sound shorter than 48 samples still gives 48 bars", () => {
		const b = bytes(barsOf(new Float32Array([0.5, -0.5, 0.25])));
		expect(b.length).toBe(BARS);
		expect(b.slice(0, 3)).toEqual([255, 255, 128]);
		expect(b.slice(3).every((v) => v === 0)).toBe(true);
	});

	test("the same bars as the catalog script's maths (scripts/media-catalog.ts)", () => {
		const pcm = new Float32Array(12345);
		for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i / 3) * Math.exp(-i / 4000);
		const want = new Array<number>(48).fill(0);
		const step = Math.max(1, Math.floor(pcm.length / 48));
		for (let b = 0; b < 48; b++) {
			let sum = 0;
			for (let i = b * step; i < Math.min(pcm.length, (b + 1) * step); i++) sum += pcm[i] * pcm[i];
			want[b] = Math.sqrt(sum / step);
		}
		const max = Math.max(1e-6, ...want);
		expect(barsOf(pcm)).toBe(Buffer.from(want.map((v) => Math.round((v / max) * 255))).toString("base64"));
	});
});

describe("reading bars", () => {
	test("heights are 0…1; a broken string gives none", () => {
		const h = barHeights(barsOf(new Float32Array(480).fill(0.3)));
		expect(h.length).toBe(BARS);
		expect(h.every((v) => v === 1)).toBe(true);
		expect(barHeights("not base64 !!")).toEqual([]);
	});

	test("isBars takes 48 bars and nothing else", () => {
		expect(isBars("A".repeat(64))).toBe(true);
		expect(isBars("A".repeat(63))).toBe(false);
		expect(isBars(`${"A".repeat(63)}=`)).toBe(false);
		expect(isBars(`${"A".repeat(60)}<x>!`)).toBe(false);
		expect(isBars(null)).toBe(false);
		expect(isBars(48)).toBe(false);
	});
});

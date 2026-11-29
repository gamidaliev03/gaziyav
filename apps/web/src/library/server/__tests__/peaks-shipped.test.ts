// No sound that ships with the app may start with the placeholder wave: every Basic sound (public/sfx) and every extra
// sound whose file is inside the app carries its bars in its catalog (scripts/generate-sfx.mjs,
// scripts/extra-audio-peaks.ts). The extras that download on first use get theirs then (library/server/peaks.ts); how
// many of those have none in the catalog is printed, so a new pack is never a surprise.
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { isBars } from "@/library/bars";
import extraJson from "@/library/extra-audio.json";

const pub = path.join(import.meta.dirname, "..", "..", "..", "..", "public");

describe("waves in the catalogs", () => {
	test("every Basic sound has its wave", () => {
		const rows = JSON.parse(fs.readFileSync(path.join(pub, "sfx", "index.json"), "utf8")) as Array<{ file: string; peaks?: string }>;
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.filter((r) => !isBars(r.peaks)).map((r) => r.file)).toEqual([]);
		// real bars, not a flat line
		for (const r of rows) expect(new Set(atob(r.peaks as string)).size).toBeGreaterThan(3);
	});

	test("every extra sound whose file ships with the app has its wave", () => {
		const rows = extraJson as Array<{ id: string; f?: string; p?: string }>;
		const local = rows.filter((r) => r.f);
		expect(local.length).toBeGreaterThan(0);
		expect(local.filter((r) => !fs.existsSync(path.join(pub, r.f as string))).map((r) => r.id)).toEqual([]);
		expect(local.filter((r) => !isBars(r.p)).map((r) => r.id)).toEqual([]);
		// a wave in the catalog is always a whole one
		expect(rows.filter((r) => r.p !== undefined && !isBars(r.p)).map((r) => r.id)).toEqual([]);
		const later = rows.filter((r) => !r.p).length;
		console.log(`extra audio: ${rows.length} rows, ${rows.length - later} with a wave in the catalog, ${later} get theirs when the file first comes down`);
	});
});

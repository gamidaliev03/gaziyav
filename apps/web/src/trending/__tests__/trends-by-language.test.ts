import { describe, expect, test } from "bun:test";
import { trendSampleUrl, trendVoicesFor, TREND_VOICES } from "../voices";
import fs from "node:fs";
import path from "node:path";

// The Trending rows follow the interface language: Russian names and the Russian market's order in a Russian
// interface, English ones in an English interface; every voice has a sample in both languages.
describe("trends by language", () => {
	test("voices: Russian interface → Russian names, storyteller-trailer-anchor first", () => {
		const ru = trendVoicesFor("ru");
		expect(ru.map((v) => v.id).slice(0, 3)).toEqual(["narrator", "trailer", "news"]);
		expect(ru.every((v) => /[а-яё]/i.test(v.label) || /^[A-Z]{3,}/.test(v.label))).toBe(true);
		expect(ru.find((v) => v.id === "trailer")?.label).toBe("Как в трейлере");
		const en = trendVoicesFor("en");
		expect(en.map((v) => v.id).slice(0, 2)).toEqual(["narrator", "ugc"]);
		expect(en.find((v) => v.id === "trailer")?.label).toBe("Movie trailer");
		expect(new Set(ru.map((v) => v.id))).toEqual(new Set(TREND_VOICES.map((v) => v.id)));
	});

	test("every listed voice has bundled Russian and English audio", () => {
		const pub = path.join(import.meta.dir, "..", "..", "..", "public");
		const hashes = new Set<bigint>();
		for (const voice of TREND_VOICES) {
			for (const language of ["ru", "en"] as const) {
				const bytes = fs.readFileSync(path.join(pub, trendSampleUrl(voice.id, language)));
				expect(bytes.length).toBeGreaterThan(1000);
				expect(bytes.subarray(4, 8).toString()).toBe("ftyp");
				hashes.add(Bun.hash(bytes));
			}
		}
		expect(hashes.size).toBe(2 * TREND_VOICES.length);
	});
});

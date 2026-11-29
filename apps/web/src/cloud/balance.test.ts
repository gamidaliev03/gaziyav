import { describe, expect, test } from "bun:test";
import { balanceParts, shortOf } from "./balance";

const t = (en: string, vars?: Record<string, string | number>) => en.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ""));

describe("balance in the money dialogs", () => {
	test("WaveSpeed in dollars, kie.ai in credits with dollars as ≈", () => {
		expect(balanceParts({ wavespeed: 12.34, kie: 3.1 }, t)).toEqual(["WaveSpeed $12.34", "kie.ai 620 credits ≈ $3.10"]);
		expect(balanceParts({ wavespeed: null, kie: null }, t)).toEqual([]);
		expect(balanceParts(null, t)).toEqual([]);
	});
	test("not enough only when every known balance is below the price", () => {
		expect(shortOf({ wavespeed: 0.5, kie: null }, 1)).toBe(true);
		expect(shortOf({ wavespeed: 0.5, kie: 2 }, 1)).toBe(false);
		expect(shortOf({ wavespeed: null, kie: null }, 1)).toBe(false);
		expect(shortOf({ wavespeed: 1, kie: null }, 1)).toBe(false);
		expect(shortOf({ wavespeed: 0, kie: 0 }, null)).toBe(false);
	});
});

// The own card's price (docs/OWN-GPU.md §11): seconds × the rate, the start and the idle tail while no machine exists, the
// wait with the price, the start spread over a plan's results, the session split by GPU seconds.
import { describe, expect, test } from "bun:test";
import { calmLine, fallbackStart, generateWords, jobUsd, ownPrice, phaseOf, ringPlan, splitSession, StartRing } from "../price";

const start = { seconds: 240, usd: 0.06 };

describe("the price of a result on the own card", () => {
	test("while the machine is off: the run, the start and the idle tail; the wait to the first result", () => {
		const p = ownPrice({ runSeconds: 20, usdHour: 0.72, state: "off", start, idleMinutes: 5 });
		expect(p.run).toBeCloseTo(0.004, 6);
		expect(p.tail).toBeCloseTo(0.06, 6);
		expect(p.cost).toBeCloseTo(0.004 + 0.06 + 0.06, 6);
		expect(p.cold).toBe(true);
		expect(p.firstSeconds).toBe(260);
		// the own card is paid by its time: the button says the time, never dollars (28.11)
		expect(generateWords("$0.12", p)).toEqual({ text: "Generate · about {n} s + the model loads ≈ {m} min the first time", vars: { n: 20, m: 4 } });
	});
	test("while it is on: the card's time alone, and its wait", () => {
		const p = ownPrice({ runSeconds: 30, usdHour: 0.72, state: "idle", start, idleMinutes: 5 });
		expect(p.cost).toBeCloseTo(0.006, 6);
		expect(p.cold).toBe(false);
		expect(generateWords("$0.01", p)).toEqual({ text: "Generate · about {n} s", vars: { n: 30 } });
	});
	test("a start already under way is not charged again; the rest of its wait is said", () => {
		const p = ownPrice({ runSeconds: 10, usdHour: 0.72, state: "booting", start, idleMinutes: 5, since: 0, now: 120_000 });
		expect(p.start).toBe(0);
		expect(p.cold).toBe(true);
		expect(p.firstSeconds).toBe(130);
	});
	test("a plan of 8 shares one start; a second item of the same plan adds none", () => {
		const one = ownPrice({ runSeconds: 20, usdHour: 0.72, state: "off", start, idleMinutes: 5 });
		const eight = ownPrice({ runSeconds: 20, usdHour: 0.72, state: "off", start, idleMinutes: 5, count: 8 });
		expect(eight.cost * 8).toBeCloseTo(one.run * 8 + one.start + one.tail, 6);
		expect(ownPrice({ runSeconds: 20, usdHour: 0.72, state: "off", start, idleMinutes: 5, warm: true }).cost).toBeCloseTo(one.run, 6);
	});
	test("the fallback start, the ledger's split and a job's own time", () => {
		const f = fallbackStart(38, 0.807);
		expect(f.seconds).toBe(560);
		expect(f.usd).toBeCloseTo((560 * 0.807) / 3600 + 38 * 0.006, 6);
		expect(
			splitSession(0.3, [
				{ id: "a", gpuSeconds: 10 },
				{ id: "b", gpuSeconds: 20 },
			]),
		).toEqual({ a: 0.1, b: 0.2 });
		expect(splitSession(0.3, [{ id: "a", gpuSeconds: 0 }])).toEqual({ a: 0 });
		expect(jobUsd(3600, 0.8)).toBe(0.8);
	});
});

describe("the start ring (§11)", () => {
	test("the stage lines of the host layer and the worker fall into the four parts", () => {
		expect(phaseOf("Renting a card")?.phase).toBe("rent");
		expect(phaseOf("Starting the card")?.phase).toBe("boot");
		expect(phaseOf("Preparing the card")?.phase).toBe("boot");
		expect(phaseOf("Loading models · 42 %")).toEqual({ phase: "models", share: 0.42 });
		expect(phaseOf("Loading the model")?.phase).toBe("load");
		expect(phaseOf("Renting another card")?.again).toBe(true);
		expect(phaseOf("The card was lost; started again on another one")?.again).toBe(true);
		expect(phaseOf("something else")).toBeNull();
	});
	test("one percent that only grows, weighted by the parts, never 100 before the model runs", () => {
		const t0 = 1_000_000;
		const ring = new StartRing(ringPlan(560, 38, 20), t0);
		const seen: number[] = [ring.at(t0)];
		ring.feed("Renting a card", t0);
		seen.push(ring.at(t0 + 20_000));
		ring.feed("Starting the card", t0 + 40_000);
		seen.push(ring.at(t0 + 60_000));
		ring.feed("Loading models · 10 %", t0 + 120_000);
		seen.push(ring.at(t0 + 125_000));
		expect(ring.line()).toBe("Downloading the model · 3.8 of 38 GB");
		ring.feed("Loading models · 90 %", t0 + 400_000);
		seen.push(ring.at(t0 + 400_000));
		ring.feed("Loading the model", t0 + 480_000);
		seen.push(ring.at(t0 + 490_000));
		seen.push(ring.at(t0 + 9_000_000));
		for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
		expect(seen[0]).toBe(0);
		expect(seen.at(-1)).toBeLessThanOrEqual(99);
		// the models part is most of a cold start: at 90 % of the bytes the ring is past the middle
		expect(seen[4]).toBeGreaterThan(50);
	});
	test("a second host keeps the place: the percent never goes back, the line says the card was changed", () => {
		const t0 = 0;
		const ring = new StartRing(ringPlan(300, 10), t0);
		ring.feed("Loading models · 50 %", 100_000);
		const before = ring.at(110_000);
		ring.feed("Renting another card", 120_000);
		expect(ring.at(120_000)).toBeGreaterThanOrEqual(before);
		expect(ring.at(130_000)).toBeGreaterThanOrEqual(before);
		expect(ring.line()).toBe("The card was changed; renting another one");
		ring.feed("Starting the card", 150_000);
		expect(ring.at(150_000)).toBeGreaterThanOrEqual(before);
	});
	test("the calm line by what is made", () => {
		expect(calmLine("video")).toContain("your video starts by itself");
		expect(calmLine("image")).toContain("your picture comes by itself");
	});
});

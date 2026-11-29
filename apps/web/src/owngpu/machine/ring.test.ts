// The start's ring (docs/OWN-GPU.md §11): weighted by the stages' expected times, only growing, never back on a new host.
import { describe, expect, test } from "bun:test";
import { Ring, timeShare } from "./ring";

describe("the ring", () => {
	test("moves evenly by time through renting and boot, by bytes through the models", () => {
		let t = 0;
		const r = new Ring(() => t, { rent: 10, boot: 90, models: 100, load: 0 });
		expect(r.value()).toBe(0);
		t = 5_000;
		expect(r.value()).toBe(2); // half of the rent's 90 % share of 10 of 200 s
		r.enter("boot");
		t = 50_000; // 45 s into a 90 s boot
		expect(r.value()).toBe(25);
		r.models(19e9, 38e9);
		expect(r.value()).toBe(75); // rent + boot (100 of 200 s) + half the models
		r.finish();
		expect(r.value()).toBe(100);
	});

	test("a second host: the ring keeps its place and goes on from there", () => {
		let t = 0;
		const r = new Ring(() => t, { rent: 10, boot: 90, models: 0, load: 0 });
		r.enter("boot");
		t = 60_000;
		const before = r.value();
		r.again();
		expect(r.value()).toBe(before);
		t = 70_000;
		expect(r.value()).toBeGreaterThanOrEqual(before);
		r.enter("boot");
		t = 200_000;
		expect(r.value()).toBeGreaterThan(before);
		expect(r.value()).toBeLessThanOrEqual(99);
	});

	test("never above 99 before it is finished; a stage never goes back", () => {
		let t = 0;
		const r = new Ring(() => t, { rent: 1, boot: 1, models: 0, load: 1 });
		r.enter("load");
		t = 3600_000;
		expect(r.value()).toBe(99);
		r.enter("rent");
		expect(r.at.stage).toBe("load");
	});

	test("a ring that starts at the models (the card was up)", () => {
		let t = 0;
		const r = new Ring(() => t, { rent: 10, boot: 90, models: 100, load: 0 }, "models");
		r.models(50e9, 100e9);
		expect(r.value()).toBe(50);
	});

	test("timeShare: 90 % at the expected time, then a slow creep", () => {
		expect(timeShare(5, 10)).toBeCloseTo(0.45, 5);
		expect(timeShare(10, 10)).toBeCloseTo(0.9, 5);
		expect(timeShare(100, 10)).toBeLessThan(0.99);
	});
});

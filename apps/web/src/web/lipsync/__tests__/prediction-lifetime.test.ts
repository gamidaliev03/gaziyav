import { describe, expect, test } from "bun:test";
import { predictionDelay, withPredictionLifetime } from "../prediction-lifetime";

describe("the lifetime of a browser prediction", () => {
	test("deadline interrupts a stalled poll and requests remote cancellation once", async () => {
		let cancelled = 0;
		const run = withPredictionLifetime(undefined, 15, () => new Error("deadline"), async (signal, track) => {
			track(async () => { cancelled++; });
			// Like fetch waiting for a response: the server sends nothing until the signal stops it.
			await new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
		});
		await expect(run).rejects.toThrow("deadline");
		expect(cancelled).toBe(1);
	});

	test("no request starts on pre-abort; completed jobs are not cancelled during download", async () => {
		const stopped = new AbortController();
		stopped.abort();
		let started = 0;
		await expect(withPredictionLifetime(stopped.signal, 5000, () => new Error("deadline"), async () => { started++; })).rejects.toThrow();
		expect(started).toBe(0);
		const ac = new AbortController();
		let cancelled = 0;
		await expect(withPredictionLifetime(ac.signal, 5000, () => new Error("deadline"), async (signal, track) => {
			track(async () => { cancelled++; });
			track(null);
			ac.abort();
			await predictionDelay(2000, signal);
		})).rejects.toThrow();
		expect(cancelled).toBe(0);
	});

	test("a remote ID received during cancellation is cleaned up once, without resubmission", async () => {
		const ac = new AbortController();
		let cancelled = 0;
		await expect(withPredictionLifetime(ac.signal, 5000, () => new Error("deadline"), async (_, track) => {
			ac.abort();
			track(async () => { cancelled++; });
		})).rejects.toThrow();
		expect(cancelled).toBe(1);
	});
});

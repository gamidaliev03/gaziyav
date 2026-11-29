// A background editing copy never runs while an export does (media/copy-gate.ts, 1.0.74).
import { describe, expect, test } from "bun:test";
import { type ExportWatch, runOutsideExports, whenNoExport } from "../copy-gate";

function exportsOf() {
	let on = false;
	const listeners = new Set<() => void>();
	const watch: ExportWatch = { isExporting: () => on, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) };
	return { watch, set: (v: boolean) => ((on = v), [...listeners].forEach((l) => l())), listening: () => listeners.size };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("the background copy and the export", () => {
	test("does not start while an export runs, starts when it ends", async () => {
		const e = exportsOf();
		e.set(true);
		let started = 0;
		const done = runOutsideExports(e.watch, new AbortController().signal, async () => {
			started++;
			return "copy";
		});
		await tick();
		expect(started).toBe(0);
		e.set(false);
		expect(await done).toBe("copy");
		expect(started).toBe(1);
		expect(e.listening()).toBe(0);
	});

	test("stopped when an export starts in the middle, made again from the start after it", async () => {
		const e = exportsOf();
		const runs: string[] = [];
		const done = runOutsideExports(e.watch, new AbortController().signal, (signal) => {
			runs.push("start");
			return new Promise<string>((resolve, reject) => {
				const t = setTimeout(() => resolve("copy"), 30);
				signal.addEventListener("abort", () => {
					clearTimeout(t);
					runs.push("stopped");
					reject(new DOMException("Cancelled", "AbortError"));
				});
			});
		});
		await tick();
		e.set(true);
		await tick();
		expect(runs).toEqual(["start", "stopped"]);
		await tick();
		expect(runs).toEqual(["start", "stopped"]);
		e.set(false);
		expect(await done).toBe("copy");
		expect(runs).toEqual(["start", "stopped", "start"]);
	});

	test("cancelled while waiting: it never starts", async () => {
		const e = exportsOf();
		e.set(true);
		const c = new AbortController();
		const wait = whenNoExport(e.watch, c.signal);
		c.abort();
		await expect(wait).rejects.toThrow();
		expect(e.listening()).toBe(0);
	});
});

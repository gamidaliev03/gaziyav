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

test("Cancel between the idle gate and starting the converter never starts it", async () => {
	const exports = exportsOf();
	const c = new AbortController();
	let started = 0;
	const done = runOutsideExports(exports.watch, c.signal, async () => { started++; return "copy"; });
	c.abort();
	await expect(done).rejects.toThrow();
	expect(started).toBe(0);
	expect(exports.listening()).toBe(0);
});

test("an export beginning between the idle gate and starting the converter still takes priority", async () => {
	const exports = exportsOf();
	let started = 0;
	const done = runOutsideExports(exports.watch, new AbortController().signal, async () => { started++; return "copy"; });
	exports.set(true);
	await tick();
	const whileExported = started;
	exports.set(false);
	expect(await done).toBe("copy");
	expect(whileExported).toBe(0);
	expect(started).toBe(1);
});

test("a converter finishing despite late Cancel cannot return a cancelled copy", async () => {
	const exports = exportsOf();
	const c = new AbortController();
	const began = Promise.withResolvers<void>();
	const bytes = Promise.withResolvers<string>();
	const done = runOutsideExports(exports.watch, c.signal, async () => { began.resolve(); return bytes.promise; });
	await began.promise;
	c.abort();
	bytes.resolve("copy");
	await expect(done).rejects.toThrow();
	expect(exports.listening()).toBe(0);
});

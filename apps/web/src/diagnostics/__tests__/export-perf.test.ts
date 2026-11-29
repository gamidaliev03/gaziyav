import { describe, expect, test } from "bun:test";
import { createExportPerf, type ExportPerfSnapshot } from "../export-perf";

function clock() {
	let t = 1000;
	const published: ExportPerfSnapshot[] = [];
	const lines: string[] = [];
	const perf = createExportPerf({ now: () => t, publish: (s) => published.push(s), say: (l) => lines.push(l), every: 10 });
	return { perf, published, lines, advance: (ms: number) => (t += ms) };
}

describe("export clock", () => {
	test("nothing before the first export", () => {
		const { perf, published } = clock();
		expect(perf.snapshot()).toBeNull();
		perf.span("mix", 5);
		perf.frame({ compose: 1 });
		expect(published.length).toBe(0);
		expect(perf.forManifest()).toBeNull();
	});

	test("spans, frames, fps and the end line", async () => {
		const c = clock();
		c.perf.begin("page", { codec: "h264", width: 1920, height: 1080, fps: 30 }, 100);
		c.perf.span("mix", 120);
		for (let i = 0; i < 100; i++) {
			c.advance(10);
			c.perf.frame({ decode: 2, compose: i < 95 ? 3 : 30, handOver: 4, encode: 6 });
		}
		await c.perf.time("finalize", async () => {
			c.advance(50);
		});
		c.perf.bytes(1_000_000);
		c.perf.count("packets", 100);
		c.perf.end("done");
		const s = c.perf.snapshot();
		expect(s?.state).toBe("done");
		expect(s?.frames).toEqual({ total: 100, done: 100 });
		expect(s?.ms.mix).toBe(120);
		expect(s?.ms.finalize).toBe(50);
		expect(s?.ms.decode).toBe(200);
		expect(s?.ms.encodeWait).toBe(400);
		expect(s?.ms.total).toBe(1050);
		expect(s?.fps).toBeCloseTo(95.24, 1);
		expect(s?.perFrame.compose.count).toBe(100);
		expect(s?.perFrame.compose.p50).toBeGreaterThan(2.9);
		expect(s?.perFrame.compose.p50).toBeLessThan(3.2);
		expect(s?.perFrame.compose.max).toBe(30);
		expect(s?.perFrame.compose.p95).toBeLessThan(3.2);
		expect(s?.bytes).toBe(1_000_000);
		expect(s?.counts.packets).toBe(100);
		// published every 10 frames, at begin and at the end
		expect(c.published.length).toBe(12);
		expect(c.published.at(-1)?.state).toBe("done");
		expect(c.lines.length).toBe(1);
		expect(c.lines[0]).toContain("100/100 frames");
	});

	test("after the end nothing more is counted; a new begin starts clean", () => {
		const c = clock();
		c.perf.begin("raw", { codec: "prores_422hq" }, 10);
		c.perf.frame({ compose: 1 });
		c.perf.end("cancelled");
		c.perf.span("mix", 99);
		c.perf.frame({ compose: 1 });
		expect(c.perf.snapshot()?.frames.done).toBe(1);
		expect(c.perf.snapshot()?.ms.mix).toBe(0);
		expect(c.perf.snapshot()?.state).toBe("cancelled");
		c.perf.begin("page", {}, 5);
		expect(c.perf.snapshot()?.id).toBe(2);
		expect(c.perf.snapshot()?.frames).toEqual({ total: 5, done: 0 });
		c.perf.setPath("page+pass");
		c.perf.end("error", new Error("boom"));
		expect(c.perf.snapshot()?.path).toBe("page+pass");
		expect(c.perf.snapshot()?.error).toBe("boom");
	});

	test("time passes results and errors through", () => {
		const c = clock();
		c.perf.begin("page");
		expect(c.perf.time("write", () => 7)).toBe(7);
		expect(() =>
			c.perf.time("write", () => {
				throw new Error("x");
			}),
		).toThrow("x");
	});

	test("bad numbers are ignored", () => {
		const c = clock();
		c.perf.begin("page");
		c.perf.span("mix", Number.NaN);
		c.perf.span("mix", -3);
		c.perf.frame({ compose: Number.POSITIVE_INFINITY });
		expect(c.perf.snapshot()?.ms.mix).toBe(0);
		expect(c.perf.snapshot()?.perFrame.compose.count).toBe(0);
	});

	test("an hour of frames stays small and its quantiles stay close", () => {
		const c = clock();
		c.perf.begin("page", {}, 216_000);
		for (let i = 0; i < 216_000; i++) c.perf.frame({ compose: (i % 100) / 10 });
		const s = c.perf.snapshot();
		expect(s?.perFrame.compose.p50).toBeGreaterThan(4.9 * 0.97);
		expect(s?.perFrame.compose.p50).toBeLessThan(4.9 * 1.04);
		expect(s?.perFrame.compose.p95).toBeGreaterThan(9.4 * 0.97);
		expect(s?.perFrame.compose.p95).toBeLessThan(9.4 * 1.04);
	});
});

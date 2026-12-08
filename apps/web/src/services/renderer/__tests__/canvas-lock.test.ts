import { expect, test } from "bun:test";
import { CanvasRenderer } from "../canvas-renderer";

test("an export waits for the current alpha preview and another preview cannot take its lock", async () => {
	const settings = { width: 2, height: 2, fps: { numerator: 30, denominator: 1 } };
	const preview = new CanvasRenderer(settings);
	const exportRenderer = new CanvasRenderer(settings);
	const sampler = new CanvasRenderer(settings);
	try {
		expect(preview.tryAcquireExclusive()).toBe(true);
		let entered = false;
		const exporting = exportRenderer.acquireExclusive().then(() => { entered = true; });
		await Promise.resolve();
		sampler.releaseExclusive();
		expect(sampler.tryAcquireExclusive()).toBe(false);
		expect(entered).toBe(false);

		preview.releaseExclusive();
		await exporting;
		expect(entered).toBe(true);
		expect(sampler.tryAcquireExclusive()).toBe(false);
	} finally {
		preview.releaseExclusive();
		exportRenderer.releaseExclusive();
		sampler.releaseExclusive();
	}
});

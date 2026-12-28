import { expect, spyOn, test } from "bun:test";
import { exportCompositor } from "../compositor/wasm-compositor";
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


test("failed export GPU disposal cannot trap the next renderer behind the exclusive lock", async () => {
 const settings = { width: 2, height: 2, fps: { numerator: 30, denominator: 1 } };
 const first = new CanvasRenderer(settings);
 const next = new CanvasRenderer(settings);
 const prepare = spyOn(exportCompositor, "prepareForExport").mockResolvedValue(undefined as never);
 const dispose = spyOn(exportCompositor, "disposeExport").mockImplementation(() => { throw new Error("synthetic lost GPU disposal"); });
 try {
  await first.acquireExclusive({background:true});
  expect(next.tryAcquireExclusive()).toBe(false);
  expect(() => first.releaseExclusive()).not.toThrow();
  expect(next.tryAcquireExclusive()).toBe(true);
 } finally {
  dispose.mockRestore(); prepare.mockRestore();
  first.releaseExclusive(); next.releaseExclusive();
 }
});

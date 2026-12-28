import { expect, spyOn, test } from "bun:test";
import { Output } from "mediabunny";
import { SceneExporter } from "../scene-exporter";
import { RootNode } from "../nodes/root-node";
import { CanvasRenderer } from "../canvas-renderer";
import { TICKS_PER_SECOND } from "@/wasm";

test("a failed frame cancels the started muxer before releasing the renderer", async () => {
 const originalCanvas = globalThis.OffscreenCanvas;
 const fakeCanvas = class { width = 2; height = 2; };
 Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: fakeCanvas });
 const order: string[] = [];
 const acquire = spyOn(CanvasRenderer.prototype, "acquireExclusive").mockResolvedValue(undefined);
 const release = spyOn(CanvasRenderer.prototype, "releaseExclusive").mockImplementation(() => { order.push("release"); });
 const canvas = spyOn(CanvasRenderer.prototype, "getOutputCanvas").mockImplementation(() => new fakeCanvas() as unknown as HTMLCanvasElement);
 const render = spyOn(CanvasRenderer.prototype, "render").mockRejectedValue(new Error("synthetic decoder failure"));
 const start = spyOn(Output.prototype, "start").mockImplementation(async function(this: Output) { this.state = "started"; });
 const cancel = spyOn(Output.prototype, "cancel").mockImplementation(async function(this: Output) { this.state = "canceled"; order.push("cancel"); });
 try {
  const exporter = new SceneExporter({ width: 2, height: 2, fps: { numerator: 30, denominator: 1 }, format: "webm", quality: "high" });
  await expect(exporter.export({ rootNode: new RootNode({ duration: TICKS_PER_SECOND }) })).rejects.toThrow("synthetic decoder failure");
  expect(order).toEqual(["cancel", "release"]);
 } finally {
  acquire.mockRestore(); release.mockRestore(); canvas.mockRestore(); render.mockRestore(); start.mockRestore(); cancel.mockRestore();
  Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: originalCanvas });
 }
});

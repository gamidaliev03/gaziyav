import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { VideoSampleSource, Output } from "mediabunny";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { SceneExporter } from "@/services/renderer/scene-exporter";
import { TICKS_PER_SECOND } from "@/wasm";
import { browserExportProgress } from "../browser-progress";

test("the browser waits for frames instead of reporting the soundtrack or ETA as a percentage", () => {
	const active = { isExporting: true, progress: 0.15, result: null };
	expect(browserExportProgress(active)).toBe("Preparing");
	expect(browserExportProgress({ ...active, render: "audio" })).toBe("Preparing audio");
	expect(browserExportProgress({ ...active, render: 0 })).toBe("Rendering video…");
	expect(browserExportProgress({ ...active, render: 1 / 3600 })).toBe("Rendering video…");
	expect(browserExportProgress({ ...active, render: 1 / 4 })).toBe(25);
	expect(browserExportProgress({ ...active, render: 0.999 })).toBe(99);
	expect(browserExportProgress({ ...active, render: 1 })).toBe("Finishing the file");
	expect(browserExportProgress({ ...active, isExporting: false })).toBeNull();
});

describe("browser movie lifetime", () => {
	const originalFrame = Object.getOwnPropertyDescriptor(globalThis, "VideoFrame");
	afterEach(() => {
		mock.restore();
		if (originalFrame) Object.defineProperty(globalThis, "VideoFrame", originalFrame);
		else Reflect.deleteProperty(globalThis, "VideoFrame");
	});

	// Exercise the real muxer lifecycle. Only the DOM canvas, GPU and WebCodecs input are absent in Bun.
	function setup() {
		const closed = mock(() => {});
		class Frame {
			codedWidth = 16;
			codedHeight = 16;
			displayWidth = 16;
			displayHeight = 16;
			close = closed;
		}
		Object.defineProperty(globalThis, "VideoFrame", { configurable: true, value: Frame });
		spyOn(CanvasRenderer.prototype, "acquireExclusive").mockResolvedValue(undefined);
		spyOn(CanvasRenderer.prototype, "getOutputCanvas").mockReturnValue({} as HTMLCanvasElement);
		const release = spyOn(CanvasRenderer.prototype, "releaseExclusive");
		const draw = spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(true);
		const add = spyOn(VideoSampleSource.prototype, "add").mockResolvedValue(undefined);
		const cancel = spyOn(Output.prototype, "cancel");
		const exporter = new SceneExporter({
			width: 16, height: 16, fps: { numerator: 4, denominator: 1 }, format: "mp4", quality: "high",
		});
		const run = () => exporter.export({ rootNode: new RootNode({ duration: TICKS_PER_SECOND }) });
		return { exporter, run, cancel, release, draw, add, closed };
	}

	test("a rejected encoder write cancels the started output and preserves the original error", async () => {
		const { run, cancel, release, add, closed } = setup();
		add.mockImplementationOnce(async (sample) => {
			sample.toVideoFrame();
			throw new Error("encoder refused a frame");
		});
		await expect(run()).rejects.toThrow("encoder refused a frame");
		expect(closed).toHaveBeenCalledTimes(2);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(release).toHaveBeenCalledTimes(1);
	});

	test("a decode interrupted by cancellation releases the muxer even when render rejects", async () => {
		const { exporter, run, cancel, release, draw, add } = setup();
		draw.mockImplementationOnce(async () => {
			exporter.cancel();
			throw new DOMException("stopped", "AbortError");
		});
		await expect(run()).rejects.toThrow("stopped");
		expect(add).not.toHaveBeenCalled();
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(release).toHaveBeenCalledTimes(1);
	});

	test("progress counts submitted frames, and two cancel requests close the output only once", async () => {
		const { exporter, run, cancel, release, add } = setup();
		const progress: number[] = [];
		const stopped = mock(() => {});
		exporter.on("cancelled", stopped);
		exporter.on("progress", (fraction) => {
			progress.push(fraction);
			if (fraction >= 0.5) {
				exporter.cancel();
				exporter.cancel();
			}
		});
		expect(await run()).toBeNull();
		expect(progress).toEqual([0.25, 0.5]);
		expect(add).toHaveBeenCalledTimes(2);
		expect(stopped).toHaveBeenCalledTimes(1);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(release).toHaveBeenCalledTimes(1);
	});
});

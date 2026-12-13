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
	const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
	afterEach(() => {
		mock.restore();
		if (originalFrame) Object.defineProperty(globalThis, "VideoFrame", originalFrame);
		else Reflect.deleteProperty(globalThis, "VideoFrame");
		if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
		else Reflect.deleteProperty(globalThis, "document");
	});

	// Exercise the real muxer lifecycle. Only the DOM canvas, GPU and WebCodecs input are absent in Bun.
	function setup(options: Pick<ConstructorParameters<typeof SceneExporter>[0], "outputSize" | "cover"> = {}) {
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
			...options,
		});
		const run = () => exporter.export({ rootNode: new RootNode({ duration: TICKS_PER_SECOND }) });
		return { exporter, run, cancel, release, draw, add, closed };
	}

	function outputCanvas(context: Partial<CanvasRenderingContext2D> | null) {
		const canvas = { width: 0, height: 0, getContext: () => context };
		Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
		return canvas;
	}

	test("an encoder stuck waiting for dequeue holds no canvas frame and cannot block Cancel", async () => {
		const { run, exporter, add, release, closed, cancel } = setup();
		const progress = mock(() => {});
		exporter.on("progress", progress);
		let drain!: () => void;
		const blocked = new Promise<void>((resolve) => { drain = resolve; });
		const submitted = new Promise<void>((resolve) => {
			add.mockImplementationOnce((sample) => {
				sample.toVideoFrame().close();
				resolve();
				return blocked;
			});
		});
		const result = run();
		await submitted;
		const closedBeforeCancel = closed.mock.calls.length;
		exporter.cancel();
		await new Promise((resolve) => setTimeout(resolve, 0));
		const releasedBeforeDrain = release.mock.calls.length;
		drain();
		expect(await result).toBeNull();
		expect(closedBeforeCancel).toBe(2);
		expect(releasedBeforeDrain).toBe(1);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(progress).not.toHaveBeenCalled();
	});

	test("failure constructing the sample still closes its original VideoFrame", async () => {
		const { run, closed, cancel, add } = setup();
		Object.defineProperty(VideoFrame.prototype, "visibleRect", {
			get() { throw new RangeError("frame allocation failed"); },
		});
		await expect(run()).rejects.toThrow("frame allocation failed");
		expect(closed).toHaveBeenCalledTimes(1);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(add).not.toHaveBeenCalled();
	});

	test("a missing scaling surface cannot silently export at project size", async () => {
		const { run, draw, release, add } = setup({ outputSize: { width: 8, height: 8 } });
		const canvas = outputCanvas(null);
		await expect(run()).rejects.toThrow();
		expect(draw).not.toHaveBeenCalled();
		expect(add).not.toHaveBeenCalled();
		expect(release).toHaveBeenCalledTimes(1);
		expect([canvas.width, canvas.height]).toEqual([0, 0]);
	});

	test("a lost surface after a cover never advances the counter with an empty frame", async () => {
		const image = { width: 8, height: 8 } as HTMLCanvasElement;
		const { run, exporter, add, cancel, draw } = setup({ cover: { image, seconds: 0.5 } });
		const canvas = outputCanvas({ fillRect() {}, drawImage() {}, isContextLost: () => draw.mock.calls.length > 0 });
		const progress: number[] = [];
		exporter.on("progress", (value) => progress.push(value));
		await expect(run()).rejects.toThrow();
		expect(progress).toEqual([1 / 6, 2 / 6]);
		expect(add).toHaveBeenCalledTimes(2);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect([canvas.width, canvas.height]).toEqual([0, 0]);
	});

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

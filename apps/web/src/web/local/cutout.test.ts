import { describe, expect, test } from "bun:test";
import { photoProblem, pngNames, cutoutPhotos, cutoutLocal, CUTOUT_MODEL_BYTES } from "./cutout";
import { alphaMask, modelInput, SIDE } from "./cutout-model";

describe("local photo cutout", () => {
	test("cancel before decoding or loading anything", async () => {
		const controller = new AbortController();
		controller.abort();
		const progress: number[] = [];
		const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
		await expect(cutoutLocal(file, { signal: controller.signal, progress: (n) => progress.push(n) })).rejects.toBe(controller.signal.reason);
		expect(progress).toEqual([]);
	});

	test("reject empty files and non-photos before starting a model download", async () => {
		const signal = new AbortController().signal;
		const progress: number[] = [];
		for (const file of [new File([], "blank.png"), new File(["video"], "clip.mp4", { type: "video/mp4" })]) {
			await expect(cutoutLocal(file, { signal, progress: (n) => progress.push(n) })).rejects.toThrow("photo");
		}
		expect(progress).toEqual([]);
	});

	test("portable model dimensions and RGB channels match the ONNX export", () => {
		expect(CUTOUT_MODEL_BYTES).toBe(4_574_861);
		expect(SIDE).toBe(320);
		const plane = SIDE * SIDE;
		const pixels = new Uint8ClampedArray(plane * 4);
		for (let i = 0; i < pixels.length; i += 4) pixels.set([120, 60, 0, 255], i);
		const input = modelInput(pixels);
		expect(input.length).toBe(plane * 3);
		expect(input[0]).toBeCloseTo((1 - 0.485) / 0.229, 5);
		expect(input[plane]).toBeCloseTo((0.5 - 0.456) / 0.224, 5);
		expect(input[2 * plane]).toBeCloseTo(-0.406 / 0.225, 5);
		expect(modelInput(pixels.fill(0)).every(Number.isFinite)).toBe(true);
	});

	test("mask keeps soft edges and suppresses background haze", () => {
		const scores = new Float32Array(SIDE * SIDE);
		scores.set([0, 0.01, 0.5, 0.99, 1]);
		const alpha = alphaMask(scores);
		expect(Array.from(alpha.slice(0, 5))).toEqual([0, 0, 131, 255, 255]);
	});

	test("a blank or invalid mask cannot report success", () => {
		const scores = new Float32Array(SIDE * SIDE);
		expect(() => alphaMask(scores)).toThrow();
		scores[1] = 1;
		expect(() => alphaMask(scores.subarray(0, 2))).toThrow();
		for (const value of [Number.NaN, Infinity]) {
			scores[2] = value;
			expect(() => alphaMask(scores)).toThrow();
		}
	});
});

describe("a set of product photos", () => {
	const photo = (name: string) => new File(["photo"], name, { type: "image/jpeg" });
	test("keeps names and selection order, including colliding stems", () => {
		const files = ["Чашка.jpg", "cup.jpg", "CUP.PNG", "cup (2).jpeg", "cup.webp"].map(photo);
		expect(pngNames(files)).toEqual(["Чашка.png", "cup.png", "CUP (2).png", "cup (2) (2).png", "cup (3).png"]);
	});
	test("validates the whole selection before starting the worker", async () => {
		const file = photo("cup.jpg");
		const eight = Array<File>(8).fill(file);
		expect(photoProblem(eight)).toBeUndefined();
		expect(photoProblem([...eight, file])).toBe("limit");
		expect(photoProblem([file, new File(["text"], "text.svg", { type: "image/svg+xml" })])).toBe("photo");
		const large = photo("large.jpg");
		Object.defineProperty(large, "size", { value: 22e6 });
		expect(photoProblem([large, large, large])).toBe("limit");
		expect(photoProblem([large, large])).toBeUndefined();
		const controller = new AbortController();
		const stages: string[] = [];
		await expect(cutoutPhotos(eight, { signal: controller.signal, progress: (_, stage) => {
			stages.push(stage);
			controller.abort();
		} })).rejects.toBe(controller.signal.reason);
		expect(stages).toEqual(["read"]);
	});
});

import { expect, test } from "bun:test";
import {
	colourOrder,
	localFrame,
	modelOrder,
	readOrder,
	swatch,
} from "../sequence";

test("only complete permutations can change shot order", () => {
	expect(readOrder("[3,1,2]", 3)).toEqual([2, 0, 1]);
	for (const s of [
		"[0,1,2]",
		"[2,1,1]",
		"[1,2]",
		"[1,2,8]",
		"[1.1,2,3]",
		"[1,2,3] text",
		"false",
	])
		expect(() => readOrder(s, 3)).toThrow();
	expect(
		localFrame({ id: "a", thumbnailUrl: "https://invalid.example/photo.jpg" }),
	).toBe(false);
});
test("a high-contrast opener with a colour match, no repeated shots", () => {
	const contrast = swatch(
		Uint8ClampedArray.from([0, 0, 0, 255, 240, 240, 240, 255]),
	);
	expect(
		colourOrder([
			{ rgb: [5, 5, 5], contrast: 1 },
			contrast,
			{ rgb: [125, 120, 125], contrast: 2 },
		]),
	).toEqual([1, 2, 0]);
	expect(colourOrder([])).toEqual([]);
});
test("no download and guaranteed session disposal even if the answer is malformed", async () => {
	let sessions = 0;
	const model = {
		availability: async () => "downloadable",
		create: async () => {
			sessions++;
			return {
				prompt: async () => "[]",
				destroy() {
					sessions--;
				},
			};
		},
	};
	const signal = new AbortController().signal;
	expect(await modelOrder(model, [{} as ImageData], signal)).toBeNull();
	expect(sessions).toBe(0);
	model.availability = async () => "available";
	await expect(modelOrder(model, [{} as ImageData], signal)).rejects.toThrow();
	expect(sessions).toBe(0);
});

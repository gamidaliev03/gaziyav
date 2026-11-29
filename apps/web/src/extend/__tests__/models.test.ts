import { describe, expect, test } from "bun:test";
import type { PointModel } from "@/cloud/client";
import { extendRows, modelLengths, startLength } from "../models";

const ws = (
	id: string,
	usd: number,
	mode: "image" | "extend",
	fields: PointModel["fields"],
): PointModel => ({
	id,
	title: id,
	kind: "video",
	api: "wavespeed",
	usd,
	mode,
	fields,
});
const img = (name = "image") => ({
	name,
	role: "image" as const,
	type: "string" as const,
	required: true,
	media: "image" as const,
});
const vid = {
	name: "video",
	role: "video" as const,
	type: "string" as const,
	required: true,
	media: "video" as const,
};
const dur = (extra: Record<string, unknown>) => ({
	name: "duration",
	role: "duration" as const,
	type: "integer" as const,
	required: false,
	...extra,
});

describe("extend: the models", () => {
	const image = [
		ws("i-dear", 0.3, "image", [img()]),
		ws("i-cheap", 0.05, "image", [img()]),
		{
			id: "kie-i",
			title: "kie",
			kind: "video",
			api: "kie",
			usd: 0.1,
			mode: "image",
		} as PointModel,
		ws("i-noprice", 0, "image", [img()]),
	];
	const extend = [
		ws("x-dear", 0.2, "extend", [vid]),
		ws("x-cheap", 0.04, "extend", [vid]),
		{
			id: "kie-x",
			title: "kie x",
			kind: "video",
			api: "kie",
			usd: 0.01,
			mode: "extend",
		} as PointModel,
	];
	test("models that continue a clip first, then image-to-video, each cheapest first; no price last", () => {
		expect(extendRows(image, extend, true).map((m) => m.id)).toEqual([
			"x-cheap",
			"x-dear",
			"i-cheap",
			"kie-i",
			"i-dear",
			"i-noprice",
		]);
	});
	test("a photo (no clip to give): only the image-to-video models", () => {
		expect(extendRows(image, extend, false).every((m) => !m.continues)).toBe(
			true,
		);
	});
	test("a WaveSpeed row without a picture input is not offered", () => {
		expect(extendRows([ws("t2v", 0.01, "image", [])], [], false)).toEqual([]);
	});
});

describe("extend: the lengths", () => {
	test("a list", () =>
		expect(modelLengths({ fields: [dur({ options: [10, 5] })] })).toEqual([
			5, 10,
		]));
	test("a range", () =>
		expect(modelLengths({ fields: [dur({ min: 3, max: 6 })] })).toEqual([
			3, 4, 5, 6,
		]));
	test("kie.ai's listed lengths", () =>
		expect(
			modelLengths({ limits: { supported_durations_seconds: [8, 4] } }),
		).toEqual([4, 8]));
	test("nothing said: 5 s", () => expect(modelLengths({})).toEqual([5]));
	test("starts on 5 s, else the nearest", () => {
		expect(startLength([4, 5, 8])).toBe(5);
		expect(startLength([4, 8])).toBe(4);
		expect(startLength([10, 15])).toBe(10);
	});
});

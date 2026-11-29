import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementAnimations, ScalarAnimationChannel } from "@/animation/types";

// The lanes' edits (timeline/keyframes/edit.ts) and their geometry: what a drag, a copy, a menu choice and a handle do.
let E: typeof import("../edit");
let G: typeof import("../geometry");
let I: typeof import("@/animation/interpolation");
beforeAll(async () => {
	await installOpenCutWasm();
	E = await import("../edit");
	G = await import("../geometry");
	I = await import("@/animation/interpolation");
});
const moveKeys: typeof import("../edit").moveKeys = (a) => E.moveKeys(a);
const applyInterpolation: typeof import("../edit").applyInterpolation = (a) => E.applyInterpolation(a);
const classifyInterpolation: typeof import("../edit").classifyInterpolation = (a, b) => E.classifyInterpolation(a, b);
const commonInterpolation: typeof import("../edit").commonInterpolation = (a, b) => E.commonInterpolation(a, b);
const setKeyHandle: typeof import("../edit").setKeyHandle = (a) => E.setKeyHandle(a);
const getScalarChannelValueAtTime: typeof import("@/animation/interpolation").getScalarChannelValueAtTime = (a) => I.getScalarChannelValueAtTime(a);
const laneScaleFor: typeof import("../geometry").laneScaleFor = (a) => G.laneScaleFor(a);
const toNorm: typeof import("../geometry").toNorm = (a, b) => G.toNorm(a, b);
const fromNorm: typeof import("../geometry").fromNorm = (a, b) => G.fromNorm(a, b);
const valueToY: typeof import("../geometry").valueToY = (a, b, c) => G.valueToY(a, b, c);
const yToValue: typeof import("../geometry").yToValue = (a, b, c) => G.yToValue(a, b, c);
const draggedValue: typeof import("../geometry").draggedValue = (a, b, c, d) => G.draggedValue(a, b, c, d);
const curvePath: typeof import("../geometry").curvePath = (a) => G.curvePath(a);
const KINDS = ["linear", "hold", "ease-in", "ease-out", "ease-in-out", "bezier"] as const;

const S = 120000;
const key = (id: string, seconds: number, value: number) => ({
	id,
	time: Math.round(seconds * S) as never,
	value,
	segmentToNext: "linear" as const,
	tangentMode: "auto" as const,
});
const anim = (...keys: ReturnType<typeof key>[]): ElementAnimations => ({ opacity: { keys } as ScalarAnimationChannel });
const keysOf = (a: ElementAnimations | undefined, path = "opacity") => ((a?.[path] as ScalarAnimationChannel | undefined)?.keys ?? []);

describe("moveKeys", () => {
	test("moves a key in time; a key it lands on is replaced", () => {
		const a = anim(key("a", 0, 0), key("b", 1, 0.5), key("c", 2, 1));
		const { animations, moved } = moveKeys({ animations: a, keys: [{ propertyPath: "opacity", keyframeId: "b" }], dt: S, duration: 4 * S });
		expect(keysOf(animations).map((k) => k.id)).toEqual(["a", "b"]);
		expect(Number(keysOf(animations)[1].time)).toBe(2 * S);
		expect(moved).toEqual([{ propertyPath: "opacity", keyframeId: "b" }]);
	});
	test("stays inside the clip", () => {
		const a = anim(key("a", 0, 0), key("b", 1, 0.5));
		const { animations } = moveKeys({ animations: a, keys: [{ propertyPath: "opacity", keyframeId: "b" }], dt: 10 * S, duration: 3 * S });
		expect(Number(keysOf(animations)[1].time)).toBe(3 * S);
	});
	test("copy keeps the key and adds one with a new id", () => {
		const a = anim(key("a", 0, 0), key("b", 1, 0.5));
		const { animations, moved } = moveKeys({ animations: a, keys: [{ propertyPath: "opacity", keyframeId: "b" }], dt: S, duration: 4 * S, copy: true });
		const ks = keysOf(animations);
		expect(ks.length).toBe(3);
		expect(ks.map((k) => k.id).slice(0, 2)).toEqual(["a", "b"]);
		expect(moved[0].keyframeId).not.toBe("b");
		expect(Number(ks[2].time)).toBe(2 * S);
		expect(ks[2].value).toBe(0.5);
	});
	test("a value drag gives each key its new value", () => {
		const a = anim(key("a", 0, 0.2), key("b", 1, 0.5));
		const { animations } = moveKeys({ animations: a, keys: [{ propertyPath: "opacity", keyframeId: "b" }], dt: 0, duration: 4 * S, valueFor: (_p, v) => v - 0.25 });
		expect(keysOf(animations)[1].value).toBeCloseTo(0.25);
		expect(keysOf(animations)[0].value).toBeCloseTo(0.2);
	});
});

describe("interpolation", () => {
	const middle = () => anim(key("a", 0, 0), key("b", 1, 1), key("c", 2, 0.2));
	for (const id of KINDS) {
		test(`${id} on a middle key reads back as ${id}`, () => {
			const next = applyInterpolation({ animations: middle(), keys: [{ propertyPath: "opacity", keyframeId: "b" }], kind: id });
			expect(classifyInterpolation(next?.opacity as ScalarAnimationChannel, "b")).toBe(id);
		});
	}
	test("ease in-out on every key: one tick for all", () => {
		const keys = ["a", "b", "c"].map((keyframeId) => ({ propertyPath: "opacity", keyframeId }));
		const next = applyInterpolation({ animations: middle(), keys, kind: "ease-in-out" });
		expect(commonInterpolation(next, keys)).toBe("ease-in-out");
	});
	test("Hold on the last key reads back as Hold (the inspector's ◆ on the last key)", () => {
		const next = applyInterpolation({ animations: middle(), keys: [{ propertyPath: "opacity", keyframeId: "c" }], kind: "hold" });
		expect(classifyInterpolation(next?.opacity as ScalarAnimationChannel, "c")).toBe("hold");
	});
	test("hold jumps at the next key", () => {
		const next = applyInterpolation({ animations: middle(), keys: [{ propertyPath: "opacity", keyframeId: "a" }], kind: "hold" });
		const channel = next?.opacity as ScalarAnimationChannel;
		expect(getScalarChannelValueAtTime({ channel, time: 0.9 * S, fallbackValue: 0 })).toBe(0);
	});
	test("an eased segment starts slower than a linear one", () => {
		const linear = anim(key("a", 0, 0), key("b", 1, 1));
		const eased = applyInterpolation({ animations: linear, keys: [{ propertyPath: "opacity", keyframeId: "a" }, { propertyPath: "opacity", keyframeId: "b" }], kind: "ease-in-out" });
		const at = (a: ElementAnimations | undefined) => getScalarChannelValueAtTime({ channel: a?.opacity as ScalarAnimationChannel, time: 0.2 * S, fallbackValue: 0 });
		expect(at(eased)).toBeLessThan(at(linear) - 0.05);
	});
});

describe("Bezier handles", () => {
	test("an aligned handle turns the other side; ⌥ (broken) leaves it", () => {
		const base = applyInterpolation({ animations: anim(key("a", 0, 0), key("b", 1, 0.5), key("c", 2, 1)), keys: [{ propertyPath: "opacity", keyframeId: "b" }], kind: "bezier" });
		const aligned = setKeyHandle({ animations: base, path: "opacity", keyframeId: "b", side: "right", handle: { dt: S / 3, dv: 0.3 } });
		const b = keysOf(aligned)[1];
		expect(b.rightHandle?.dv).toBeCloseTo(0.3);
		// same slope on the left
		expect((b.leftHandle?.dv ?? 0) / (b.leftHandle?.dt ?? 1)).toBeCloseTo(0.3 / (S / 3));
		const broken = setKeyHandle({ animations: base, path: "opacity", keyframeId: "b", side: "right", handle: { dt: S / 3, dv: 0.3 }, broken: true });
		expect(keysOf(broken)[1].leftHandle?.dv).toBeCloseTo(keysOf(base)[1].leftHandle?.dv ?? 0);
		expect(keysOf(broken)[1].tangentMode).toBe("broken");
	});
	test("a handle dragged on a linear segment makes it Bezier", () => {
		const a = anim(key("a", 0, 0), key("b", 1, 1));
		const next = setKeyHandle({ animations: a, path: "opacity", keyframeId: "a", side: "right", handle: { dt: S / 2, dv: 0 } });
		expect(keysOf(next)[0].segmentToNext).toBe("bezier");
	});
});

describe("lane geometry", () => {
	test("volume uses the volume line's scale", () => {
		const scale = laneScaleFor({ path: "volume", channel: null });
		expect(scale?.kind).toBe("volume");
		if (!scale) return;
		expect(fromNorm(scale, toNorm(scale, -6))).toBeCloseTo(-6, 1);
		expect(valueToY(scale, 20)).toBeLessThan(valueToY(scale, -60));
		expect(yToValue(scale, valueToY(scale, 0))).toBeCloseTo(0, 0);
	});
	test("opacity uses its declared range; position its keys' span", () => {
		const opacity = laneScaleFor({ path: "opacity", channel: anim(key("a", 0, 0.2), key("b", 1, 0.8)).opacity as ScalarAnimationChannel, declared: { min: 0, max: 1 } });
		expect(opacity).toMatchObject({ min: 0, max: 1, fitted: false });
		const position = laneScaleFor({ path: "transform.positionX", channel: anim(key("a", 0, -300), key("b", 1, 500)).opacity as ScalarAnimationChannel, declared: { min: -10000, max: 10000 } });
		expect(position?.fitted).toBe(true);
		expect(position && position.min < -300 && position.max > 500).toBe(true);
	});
	test("a value drag stays inside the parameter's bounds", () => {
		const scale = laneScaleFor({ path: "opacity", channel: anim(key("a", 0, 0.5)).opacity as ScalarAnimationChannel, declared: { min: 0, max: 1 } });
		if (!scale) throw new Error("no scale");
		expect(draggedValue(scale, 0.5, -1000, false)).toBe(1);
		expect(draggedValue(scale, 0.5, 1000, false)).toBe(0);
		expect(draggedValue(scale, 0.5, 50, true)).toBeCloseTo(0.4);
	});
	test("the curve runs from the clip's start to its end", () => {
		const channel = anim(key("a", 1, 0), key("b", 2, 1)).opacity as ScalarAnimationChannel;
		const scale = laneScaleFor({ path: "opacity", channel, declared: { min: 0, max: 1 } });
		if (!scale) throw new Error("no scale");
		const d = curvePath({ channel, scale, duration: 3 * S, toX: (t) => (t / S) * 100 });
		expect(d.startsWith("M0.00")).toBe(true);
		expect(d.endsWith(` ${valueToY(scale, 1).toFixed(2)}`)).toBe(true);
		expect(d).toContain("L300.00");
	});
});

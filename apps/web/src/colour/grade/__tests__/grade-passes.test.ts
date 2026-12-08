import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clipEffectRows } from "@/effects/clip-effect-list";
import { ColorSlider, CurvesEditor, WheelsControls, type ColorEdit } from "@/effects/components/color-controls";
import { GRADE_EFFECT_TYPE, gradeEffect, isGradeNeutral, resetGrade } from "@/effects/definitions/studio/grade";
import { studioEffectDefinitions } from "@/effects/definitions/studio";

const passes = (effectParams: Record<string, string | number | boolean>) =>
	gradeEffect.renderer.buildPasses?.({ effectParams, width: 1920, height: 1080, time: { time: 0, duration: 1, progress: 0, frame: 7 } }) ?? [];

describe("studio.grade passes", () => {
	test("is registered and hidden", () => {
		expect(studioEffectDefinitions.some((d) => d.type === GRADE_EFFECT_TYPE && d.hidden)).toBe(true);
	});
	test("a default node makes no pass", () => {
		expect(isGradeNeutral({})).toBe(true);
		expect(passes({})).toEqual([]);
		expect(passes({ curveM: "0,0;1,1", lut: "none", mix: 100 })).toEqual([]);
		// a mix of 0 shows the input: nothing to do either
		expect(passes({ gainM: 2, mix: 0 })).toEqual([]);
	});
	test("one pass, at most 32 numbers and 2 textures, the frame for the dither", () => {
		const [p, ...rest] = passes({ gainM: 1.3, curveR: "0,0;0.5,0.6;1,1", lut: "clean" });
		expect(rest.length).toBe(0);
		expect(p.shader).toBe(GRADE_EFFECT_TYPE);
		expect((p.uniforms.u_params as number[]).length).toBeLessThanOrEqual(32);
		expect(p.uniforms.u_frame).toBe(7);
		expect((p.textures ?? []).length).toBeLessThanOrEqual(2);
		expect(p.textures?.[0].startsWith("grade:curves:")).toBe(true);
	});
	test("a LUT without curves keeps the LUT on aux1", () => {
		const [p] = passes({ lut: "clean" });
		expect(p.textures?.[0]).toBe("grade:none");
		expect(p.textures?.[1]).toBe("lut:look:clean");
	});
	test("reset gives back a neutral node and keeps its label", () => {
		const reset = resetGrade({ gainM: 3, label: "Skin" });
		expect(isGradeNeutral(reset)).toBe(true);
		expect(reset.label).toBe("Skin");
	});
	test("the Effects list includes each grade node by its own effect ID", () => {
		const node = { id: "n1", type: GRADE_EFFECT_TYPE, params: { gainM: 2 }, enabled: true };
		expect(clipEffectRows([node])).toEqual([{ kind: "effect", effect: node }]);
	});
});

/** An element with its props as a bag: React 19 types an element's props as unknown. */
type Element = React.ReactElement<Record<string, unknown>>;

/** The handler of an element, read through the bag (the props are untyped). */
const handler = <T>(element: Element | undefined | null, name: string): T | undefined =>
	(element?.props[name] as T | undefined) ?? undefined;

function descendants(node: React.ReactNode): Element[] {
	const out: Element[] = [];
	const visit = (child: React.ReactNode) => {
		if (Array.isArray(child)) {
			for (const item of child) visit(item);
			return;
		}
		if (!React.isValidElement(child)) return;
		const element = child as Element;
		out.push(element);
		visit(element.props.children as React.ReactNode);
	};
	visit(node);
	return out;
}

function editRecorder() {
	const calls: string[] = [];
	const edit: ColorEdit = {
		start: () => calls.push("start"),
		preview: () => calls.push("preview"),
		end: () => calls.push("end"),
		apply: () => calls.push("apply"),
	};
	return { calls, edit };
}

describe("colour edit gestures", () => {
	test("a slider drag ends its edit once, not once for commit and again for pointer-up", () => {
		const { calls, edit } = editRecorder();
		const tree = ColorSlider({ label: "Exposure", paramKey: "exposure", params: { exposure: 0 }, edit });
		const slider = descendants(tree).find((element) => typeof element.props.onValueChange === "function");
		expect(slider).toBeDefined();
		handler<(value: number[]) => void>(slider, "onValueChange")?.([0.5]);
		handler<(value: number[]) => void>(slider, "onValueCommit")?.([0.5]);
		handler<() => void>(slider, "onPointerUp")?.();
		expect(calls).toEqual(["start", "preview", "end"]);
	});

	test("a curve whose pointer capture is lost closes the gesture and stops live edits", () => {
		const { calls, edit } = editRecorder();
		let tree: React.ReactElement | null = null;
		function Capture() {
			tree = CurvesEditor({ params: {}, edit });
			return null;
		}
		renderToStaticMarkup(React.createElement(Capture));
		const svg = descendants(tree).find((element) => element.type === "svg");
		const target = { setPointerCapture: () => {} };
		handler<(event: { button: number; clientX: number; clientY: number; currentTarget: unknown }) => void>(svg, "onPointerDown")?.({
			button: 0,
			clientX: 20,
			clientY: 20,
			currentTarget: target,
		});
		handler<() => void>(svg, "onLostPointerCapture")?.();
		expect(calls).toEqual(["start", "preview", "end"]);
		handler<(event: { clientX: number; clientY: number }) => void>(svg, "onPointerMove")?.({ clientX: 30, clientY: 30 });
		expect(calls).toEqual(["start", "preview", "end"]);
	});

	test("every colour wheel closes its edit when pointer capture is lost", () => {
		const { calls, edit } = editRecorder();
		let tree: React.ReactElement | null = null;
		const pads: Element[] = [];
		function Capture() {
			tree = WheelsControls({ params: {}, edit });
			for (const component of descendants(tree).filter((element) => element.props.wheel)) {
				const Wheel = component.type as (props: Record<string, unknown>) => React.ReactElement;
				const rendered = descendants(Wheel(component.props));
				pads.push(...rendered.filter((element) => element.props.role === "slider"));
				for (const master of rendered.filter((element) => element.props["data-grade-wheel-master"])) expect(master.props.onPointerUp).toBeUndefined();
			}
			return null;
		}
		renderToStaticMarkup(React.createElement(Capture));
		expect(pads.length).toBeGreaterThan(0);
		for (const pad of pads) expect(typeof pad.props.onLostPointerCapture).toBe("function");
	});
});

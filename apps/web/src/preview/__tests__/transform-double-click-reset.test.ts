import { beforeAll, describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { NumberParamDefinition } from "@/params";
import type { TimelineElement, VideoElement } from "@/timeline";

let property: typeof import("@/components/editor/panels/properties/components/property-param-field");
let transform: typeof import("@/components/editor/panels/properties/sections/transform");
let multi: typeof import("@/components/editor/panels/properties/components/multi-params-tab");
let paramsTab: typeof import("@/components/editor/panels/properties/components/element-params-tab");
let registry: typeof import("@/params/registry");
let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let inspectorUi: typeof import("@/components/editor/panels/properties/components/inspector-ui");

const S = 120000;
const numberParam: NumberParamDefinition = { key: "transform.rotate", label: "Rotate", type: "number", default: 0, min: -180, max: 180, step: 1 };

beforeAll(async () => {
	await installOpenCutWasm();
	property = await import("@/components/editor/panels/properties/components/property-param-field");
	transform = await import("@/components/editor/panels/properties/sections/transform");
	multi = await import("@/components/editor/panels/properties/components/multi-params-tab");
	paramsTab = await import("@/components/editor/panels/properties/components/element-params-tab");
	registry = await import("@/params/registry");
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	inspectorUi = await import("@/components/editor/panels/properties/components/inspector-ui");
});

function setupTransform(scaleX = 2, scaleY = 2) {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "transform-reset", name: "Transform reset", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const trackId = editor.scenes.getActiveScene().tracks.main.id;
	const built = elements.buildElementFromMedia({ mediaId: "source", mediaType: "video", name: "Clip", duration: (4 * S) as never, startTime: 0 as never });
	const element = {
		...built,
		sourceDuration: 4 * S,
		params: {
			...built.params,
			"transform.positionX": 120,
			"transform.positionY": -80,
			"transform.scaleX": scaleX,
			"transform.scaleY": scaleY,
			"transform.rotate": 45,
			opacity: 0.35,
		},
	} as unknown as TimelineElement;
	editor.timeline.insertElement({ element, placement: { mode: "explicit", trackId } as never });
	const inserted = editor.scenes.getActiveScene().tracks.main.elements.find((candidate) => candidate.name === "Clip");
	if (!inserted) throw new Error("the test clip was not inserted");
	const elementId = inserted.id;
	const clip = () => editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element as VideoElement;
	return { editor, trackId, element: inserted, clip };
}

function numberFields(root: React.ReactElement): Array<React.ReactElement<Record<string, unknown>>> {
	const found: Array<React.ReactElement<Record<string, unknown>>> = [];
	const visit = (node: React.ReactNode) => {
		if (Array.isArray(node)) {
			for (const child of node) visit(child);
			return;
		}
		if (!React.isValidElement(node)) return;
		if (node.type === property.NumberParamField) found.push(node as React.ReactElement<Record<string, unknown>>);
		const children = (node.props as { children?: React.ReactNode }).children;
		visit(children);
	};
	visit(root);
	return found;
}

function capture(render: () => React.ReactElement | null): React.ReactElement {
	let rendered: React.ReactElement | null = null;
	function Capture() {
		rendered = render();
		return null;
	}
	renderToStaticMarkup(React.createElement(Capture));
	if (!rendered) throw new Error("the inspector did not render");
	return rendered;
}

function resetHandlers(root: React.ReactElement): Record<string, unknown> {
	const handlers: Record<string, unknown> = {};
	const visit = (node: React.ReactNode) => {
		if (Array.isArray(node)) {
			for (const child of node) visit(child);
			return;
		}
		if (!React.isValidElement<{ param?: NumberParamDefinition; onReset?: unknown; children?: React.ReactNode }>(node)) return;
		const props = node.props;
		if (props.param && "onReset" in props) handlers[props.param.key] = props.onReset;
		visit(props.children);
	};
	visit(root);
	return handlers;
}

describe("Transform number double-click reset", () => {
	test("NumberParamField ends the focused edit before resetting on double-click", () => {
		const calls: string[] = [];
		const Field = property.NumberParamField as unknown as (props: Record<string, unknown>) => React.ReactElement<Record<string, unknown>>;
		const rendered = capture(() => Field({ param: numberParam, value: 45, onPreview: () => {}, onCommit: () => {}, onReset: () => calls.push("reset") }));
		const handler = (rendered.props as { onDoubleClick?: unknown }).onDoubleClick;
		expect(typeof handler).toBe("function");
		if (typeof handler === "function") handler({ currentTarget: { blur: () => calls.push("blur") } });
		expect(calls).toEqual(["blur", "reset"]);
	});

	test("Scale and Rotate fields reset their own values and undo independently", () => {
		const { editor, trackId, element, clip } = setupTransform();
		const depth = editor.command.depth();
		let rendered: React.ReactElement | null = null;
		function Capture() {
			rendered = transform.TransformSection({ element, trackId });
			return null;
		}
		renderToStaticMarkup(React.createElement(Capture));
		if (!rendered) throw new Error("Transform did not render");
		const fields = numberFields(rendered);
		const handlers = Object.fromEntries(
			fields.flatMap((field) => {
				const param = field.props.param as NumberParamDefinition;
				return param.label === "Scale" || param.label === "Rotate" ? [[param.label, field.props.onReset ?? field.props.onDoubleClick]] : [];
			}),
		);
		expect(Object.keys(handlers)).toEqual(["Scale", "Rotate"]);
		expect(typeof handlers.Scale).toBe("function");
		expect(typeof handlers.Rotate).toBe("function");

		if (typeof handlers.Scale === "function") handlers.Scale();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(1);
		expect(clip().params?.["transform.scaleY"] ?? 1).toBe(1);
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(45);
		if (typeof handlers.Rotate === "function") handlers.Rotate();
		expect(editor.command.depth()).toBe(depth + 2);
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(0);
		editor.command.undo();
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(45);
		editor.command.undo();
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
		expect(clip().params?.["transform.scaleY"] ?? 1).toBe(2);

		const axes = setupTransform(-2, 1.5);
		const axesDepth = axes.editor.command.depth();
		const axisHandlers = () => Object.fromEntries(
			numberFields(capture(() => transform.TransformSection({ element: axes.clip(), trackId: axes.trackId }))).flatMap((field) => {
				const param = field.props.param as NumberParamDefinition;
				return param.label === "Scale X" || param.label === "Scale Y" ? [[param.label, field.props.onReset]] : [];
			}),
		);
		const resetX = axisHandlers()["Scale X"];
		expect(typeof resetX).toBe("function");
		if (typeof resetX === "function") resetX();
		expect(axes.clip().params?.["transform.scaleX"] ?? 1).toBe(-1);
		expect(axes.clip().params?.["transform.scaleY"] ?? 1).toBe(1.5);
		expect(axes.editor.command.depth()).toBe(axesDepth + 1);
		const resetY = axisHandlers()["Scale Y"];
		expect(typeof resetY).toBe("function");
		if (typeof resetY === "function") resetY();
		expect(axes.clip().params?.["transform.scaleX"] ?? 1).toBe(-1);
		expect(axes.clip().params?.["transform.scaleY"] ?? 1).toBe(1);
		expect(axes.editor.command.depth()).toBe(axesDepth + 2);
		axes.editor.command.undo();
		expect(axes.clip().params?.["transform.scaleX"] ?? 1).toBe(-1);
		expect(axes.clip().params?.["transform.scaleY"] ?? 1).toBe(1.5);
		axes.editor.command.undo();
		expect(axes.clip().params?.["transform.scaleX"] ?? 1).toBe(-2);
		expect(axes.clip().params?.["transform.scaleY"] ?? 1).toBe(1.5);
	});

	test("the Scale slider itself resets on double-click", () => {
		const { editor, trackId, element, clip } = setupTransform();
		const depth = editor.command.depth();
		const rendered = capture(() => transform.TransformSection({ element, trackId }));
		const sliders: Array<React.ReactElement<Record<string, unknown>>> = [];
		const visit = (node: React.ReactNode) => {
			if (Array.isArray(node)) return node.forEach(visit);
			if (!React.isValidElement(node)) return;
			if (node.type === inspectorUi.InspectorSlider) sliders.push(node as React.ReactElement<Record<string, unknown>>);
			visit((node.props as { children?: React.ReactNode }).children);
		};
		visit(rendered);
		const scale = sliders.find((slider) => slider.props.label === "Scale");
		expect(scale).toBeTruthy();
		expect(typeof scale?.props.onReset).toBe("function");
		if (typeof scale?.props.onReset === "function") scale.props.onReset();
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(1);
		expect(clip().params?.["transform.scaleY"] ?? 1).toBe(1);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
	});

	test("Position X and Y reset and undo without changing each other", () => {
		const { editor, trackId, element, clip } = setupTransform();
		const depth = editor.command.depth();
		const handlers = resetHandlers(capture(() => transform.TransformSection({ element, trackId })));
		expect(typeof handlers["transform.positionX"]).toBe("function");
		expect(typeof handlers["transform.positionY"]).toBe("function");

		const resetX = handlers["transform.positionX"];
		if (typeof resetX === "function") resetX();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(0);
		expect(clip().params?.["transform.positionY"] ?? 0).toBe(-80);
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(45);
		editor.command.undo();
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(120);

		const resetY = handlers["transform.positionY"];
		if (typeof resetY === "function") resetY();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(120);
		expect(clip().params?.["transform.positionY"] ?? 0).toBe(0);
		editor.command.undo();
		expect(clip().params?.["transform.positionY"] ?? 0).toBe(-80);
	});

	test("Opacity resets to 100 percent and undo restores only opacity", () => {
		const { editor, trackId, element, clip } = setupTransform();
		const depth = editor.command.depth();
		const param = registry.getElementParams({ element }).find((candidate) => candidate.key === "opacity");
		if (!param || param.type !== "number") throw new Error("Opacity did not render as a number");
		const shown = { ...param, min: 0, max: 100, step: 1, displayMultiplier: 100 };
		const handlers = resetHandlers(
			capture(() => {
				const field = paramsTab.ElementParamField({
					element,
					trackId,
					param: shown,
					baseValue: 0.35,
					localTime: element.startTime,
					isPlayheadWithinElementRange: true,
					label: "Opacity",
					unit: "%",
				});
				return property.PropertyParamField(field.props);
			}),
		);
		const reset = handlers.opacity;
		expect(typeof reset).toBe("function");
		if (typeof reset === "function") reset();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.opacity ?? 1).toBe(1);
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(120);
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(45);
		editor.command.undo();
		expect(clip().params?.opacity ?? 1).toBe(0.35);
	});

	test("Multi-select Position and Scale fields reset with one undo each", () => {
		const { editor, trackId, element, clip } = setupTransform();
		const depth = editor.command.depth();
		const handlers = resetHandlers(capture(() => multi.MultiParamsTab({ items: [{ trackId, element }] })));
		expect(typeof handlers["transform.positionX"]).toBe("function");
		expect(typeof handlers["transform.positionY"]).toBe("function");
		expect(typeof handlers["transform.scaleX"]).toBe("function");

		const resetX = handlers["transform.positionX"];
		if (typeof resetX === "function") resetX();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(0);
		expect(clip().params?.["transform.positionY"] ?? 0).toBe(-80);
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
		editor.command.undo();
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(120);

		const resetScale = handlers["transform.scaleX"];
		if (typeof resetScale === "function") resetScale();
		expect(editor.command.depth()).toBe(depth + 1);
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(1);
		expect(clip().params?.["transform.scaleY"] ?? 1).toBe(1);
		expect(clip().params?.["transform.positionX"] ?? 0).toBe(120);
		expect(clip().params?.["transform.positionY"] ?? 0).toBe(-80);
		expect(clip().params?.["transform.rotate"] ?? 0).toBe(45);
		expect(clip().params?.opacity ?? 1).toBe(0.35);
		editor.command.undo();
		expect(clip().params?.["transform.scaleX"] ?? 1).toBe(2);
		expect(clip().params?.["transform.scaleY"] ?? 1).toBe(2);
	});
});

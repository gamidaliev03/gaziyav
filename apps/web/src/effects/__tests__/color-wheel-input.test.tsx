import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WheelsControls, type ColorEdit } from "@/effects/components/color-controls";
import { WHEELS, wheelKey } from "@/effects/definitions/studio/color";
import type { ParamValues } from "@/params";

type ElementProps = {
	children?: React.ReactNode;
	wheel?: { id?: string };
	role?: string;
	ref?: { current: unknown };
	onKeyDown?: (event: { key: string; preventDefault: () => void }) => void;
	onPointerDown?: (event: { button: number; clientX: number; clientY: number; pointerId: number; currentTarget: { setPointerCapture: () => void } }) => void;
	onDoubleClick?: () => void;
};
type Element = React.ReactElement<ElementProps>;

function isRenderFunction(value: unknown): value is (props: ElementProps) => React.ReactNode {
	return typeof value === "function";
}

function descendants(node: React.ReactNode): Element[] {
	if (Array.isArray(node)) return node.flatMap(descendants);
	if (!React.isValidElement<ElementProps>(node)) return [];
	return [node, ...descendants(node.props.children)];
}

// Capture the production WheelPad handlers during a real React render. Do not replace
// the wheel with a test implementation: its keyboard and pointer paths must agree.
function renderPad({ wheelId, params, edit }: { wheelId: (typeof WHEELS)[number]["id"]; params: ParamValues; edit: ColorEdit }): Element {
	let pad: Element | undefined;
	function Capture() {
		const tree = WheelsControls({ params, edit });
		const component = descendants(tree).find((element) =>
			element.props.wheel?.id === wheelId,
		)!;
		const Wheel = component.type;
		if (!isRenderFunction(Wheel)) throw new Error("Expected the production WheelPad component");
		pad = descendants(Wheel(component.props)).find((element) => element.props.role === "slider");
		return null;
	}
	renderToStaticMarkup(<Capture />);
	if (!pad) throw new Error(`Missing production wheel ${wheelId}`);
	return pad;
}

function recorder(initial: ParamValues = {}) {
	let params = { ...initial };
	const applied: ParamValues[] = [];
	const previews: ParamValues[] = [];
	const edit: ColorEdit = {
		start: () => {},
		end: () => {},
		apply: (patch) => {
			applied.push(patch);
			params = { ...params, ...patch };
		},
		preview: (patch) => previews.push(patch),
	};
	return { edit, applied, previews, params: () => params };
}

function key({ pad, key }: { pad: Element; key: string }) {
	let prevented = false;
	if (!pad.props.onKeyDown) throw new Error("Missing wheel key handler");
	pad.props.onKeyDown({
		key,
		preventDefault: () => { prevented = true; },
	});
	return prevented;
}

function point({ pad, x, y }: { pad: Element; x: number; y: number }) {
	const ref = pad.props.ref;
	if (!ref || !pad.props.onPointerDown) throw new Error("Missing wheel pointer control");
	ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
	pad.props.onPointerDown({
		button: 0,
		clientX: x,
		clientY: y,
		pointerId: 1,
		currentTarget: { setPointerCapture: () => {} },
	});
}

describe("colour wheel input stays on its circular control", () => {
	for (const wheel of WHEELS) {
		for (const [horizontal, vertical] of [
			["ArrowRight", "ArrowUp"], ["ArrowRight", "ArrowDown"],
			["ArrowLeft", "ArrowUp"], ["ArrowLeft", "ArrowDown"],
		]) {
			test(`${wheel.id}: repeated ${horizontal}/${vertical} cannot leave the disk`, () => {
				const xKey = wheelKey(wheel.id, "x");
				const yKey = wheelKey(wheel.id, "y");
				const levelKey = wheelKey(wheel.id, "level");
				const r = recorder({ [levelKey]: 0.25 });
				for (const arrow of [...Array<string>(20).fill(horizontal), ...Array<string>(20).fill(vertical)]) {
					expect(key({ pad: renderPad({ wheelId: wheel.id, params: r.params(), edit: r.edit }), key: arrow })).toBe(true);
					const x = Number(r.params()[xKey]);
					const y = Number(r.params()[yKey]);
					// Pointer edits already round coordinates to hundredths. Allow only that
					// rounding tolerance, never the keyboard's old square corner (1, 1).
					expect(Math.hypot(x, y)).toBeLessThanOrEqual(1 + Math.SQRT2 * 0.005);
					expect(Object.keys(r.applied.at(-1)!).sort()).toEqual([xKey, yKey].sort());
					expect(r.params()[levelKey]).toBe(0.25);
				}
				expect(r.applied).toHaveLength(40);
			});
		}

		test(`${wheel.id}: pointer corner keeps its existing normalized value`, () => {
			const r = recorder();
			point({ pad: renderPad({ wheelId: wheel.id, params: {}, edit: r.edit }), x: 100, y: 0 });
			expect(r.previews).toEqual([{ [wheelKey(wheel.id, "x")]: 0.71, [wheelKey(wheel.id, "y")]: 0.71 }]);
			expect(r.applied).toHaveLength(0);
		});

		test(`${wheel.id}: an arrow and a pointer to the same boundary point agree`, () => {
			const xKey = wheelKey(wheel.id, "x");
			const yKey = wheelKey(wheel.id, "y");
			const keyboard = recorder({ [xKey]: 0.6, [yKey]: 0.8 });
			key({ pad: renderPad({ wheelId: wheel.id, params: keyboard.params(), edit: keyboard.edit }), key: "ArrowRight" });
			const pointer = recorder();
			point({ pad: renderPad({ wheelId: wheel.id, params: {}, edit: pointer.edit }), x: 82.5, y: 10 });
			expect(keyboard.applied).toEqual(pointer.previews);
		});

		test(`${wheel.id}: unrelated keys are untouched and double click resets both axes`, () => {
			const r = recorder({ [wheelKey(wheel.id, "x")]: 0.6, [wheelKey(wheel.id, "y")]: -0.8 });
			const pad = renderPad({ wheelId: wheel.id, params: r.params(), edit: r.edit });
			expect(key({ pad, key: "Tab" })).toBe(false);
			expect(r.applied).toHaveLength(0);
			if (!pad.props.onDoubleClick) throw new Error("Missing wheel reset handler");
			pad.props.onDoubleClick();
			expect(r.applied).toEqual([{ [wheelKey(wheel.id, "x")]: 0, [wheelKey(wheel.id, "y")]: 0 }]);
		});
	}
});

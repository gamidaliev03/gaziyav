import { expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Slider } from "../slider";

type Pointer = { pointerId: number; button: number; clientX: number; target: unknown; currentTarget: unknown; defaultPrevented: boolean; preventDefault(): void };
type Props = {
	children?: React.ReactNode;
	ref?: { current: unknown };
	role?: string;
	"aria-valuenow"?: number;
	onPointerDown?: (event: Pointer) => void;
	onPointerMove?: (event: Pointer) => void;
	onPointerUp?: (event: Pointer) => void;
	onKeyDown?: (event: { key: string; shiftKey: boolean; preventDefault(): void }) => void;
};
type Element = React.ReactElement<Props>;

function descendants(node: React.ReactNode): Element[] {
	if (Array.isArray(node)) return node.flatMap(descendants);
	if (!React.isValidElement<Props>(node)) return [];
	return [node, ...descendants(node.props.children)];
}

/** Actual Slider handlers captured in a real React render, with simulated DOM pointer geometry. */
function controlledSlider() {
	const changes: number[] = [], commits: number[] = [];
	let rendered: Element | undefined;
	const production = Slider as unknown as {
		render: (props: { value: number[]; min: number; max: number; step: number; resetValue: number; onValueChange: (value: number[]) => void; onValueCommit: (value: number[]) => void }, ref: null) => Element;
	};
	function Capture() {
		// A controlled Inspector that rejects late pointer events after Escape: its displayed prop stays at 1.00.
		rendered = production.render({ value: [1], min: -3, max: 3, step: 0.05, resetValue: 0,
			onValueChange: values => changes.push(values[0]), onValueCommit: values => commits.push(values[0]),
		}, null);
		return null;
	}
	renderToStaticMarkup(<Capture />);
	const root = rendered!;
	const thumb = descendants(root).find(el => el.props.role === "slider")!;
	const element = { contains: (candidate: unknown) => candidate === element, focus: () => {} };
	thumb.props.ref!.current = element;
	let held: number | null = null;
	const rail = {
		getBoundingClientRect: () => ({ left: 0, width: 120 }),
		setPointerCapture: (id: number) => { held = id; },
		hasPointerCapture: (id: number) => held === id,
		releasePointerCapture: () => { held = null; },
	};
	const pointer = (clientX: number, pointerId: number): Pointer => ({
		pointerId, button: 0, clientX, target: element, currentTarget: rail, defaultPrevented: false, preventDefault() {},
	});
	const drag = (id: number) => {
		root.props.onPointerDown!(pointer(80, id)); // the actual displayed +1 thumb
		root.props.onPointerMove!(pointer(39, id));
		root.props.onPointerUp!(pointer(39, id));
	};
	return { thumb, drag, changes, commits };
}

test("a new controlled thumb drag starts where it is visibly drawn after a rejected or cancelled drag", () => {
	const { thumb, drag, commits, changes } = controlledSlider();
	expect(thumb.props["aria-valuenow"]).toBe(1);
	drag(1); // cancelled parent ignores these late values; visible thumb remains at +1
	expect(commits).toEqual([-1.05]);
	expect(thumb.props["aria-valuenow"]).toBe(1);
	drag(2); // same physical motion from the restored thumb, should not accumulate another hidden offset
	expect(changes.at(-1)).toBe(-1.05);
	expect(commits).toEqual([-1.05, -1.05]);
});

test("after an ignored pointer edit, a keyboard step starts from the visible controlled value", () => {
	const { thumb, drag, commits } = controlledSlider();
	drag(1);
	expect(commits).toEqual([-1.05]);
	thumb.props.onKeyDown!({ key: "ArrowRight", shiftKey: false, preventDefault() {} });
	expect(commits.at(-1)).toBe(1.05);
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { labelScrub, scrubModifier } from "@/components/editor/panels/properties/hooks/label-scrub";

// The drag listens on the document and takes the pointer lock: a stand-in document is enough for it.
const listeners = new Map<string, Set<(event: unknown) => void>>();
const fakeDocument = {
	addEventListener: (type: string, fn: (event: unknown) => void) => {
		const set = listeners.get(type) ?? new Set();
		set.add(fn);
		listeners.set(type, set);
	},
	removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	pointerLockElement: null as unknown,
	exitPointerLock: () => {},
};
const fakeTarget = {
	requestPointerLock: () => Promise.resolve(),
} as unknown as HTMLElement;
const global = globalThis as unknown as { document?: unknown };
const hadDocument = "document" in global;
const oldDocument = global.document;

function fire(type: string, event: Record<string, unknown>) {
	for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
}

function press(event: { preview: number[]; commit: number[] }) {
	const handler = labelScrub({
		value: 120,
		perPixel: 1,
		onPreview: (value) => event.preview.push(value),
		onCommit: () => event.commit.push(1),
	});
	if (!handler) throw new Error("the label does not scrub");
	handler({ button: 0, preventDefault() {}, currentTarget: fakeTarget, clientX: 100 } as never);
}

// Dragging a row's label: Shift moves ten times as far, ⌥ a tenth (as the design spec and Figma/After Effects do).
describe("label drag modifiers", () => {
	test("plain, Shift, ⌥", () => {
		expect(scrubModifier({ shiftKey: false, altKey: false })).toBe(1);
		expect(scrubModifier({ shiftKey: true, altKey: false })).toBe(10);
		expect(scrubModifier({ shiftKey: false, altKey: true })).toBe(0.1);
	});
});


describe("Esc lets go of a label drag", () => {
	beforeEach(() => {
		listeners.clear();
		global.document = fakeDocument;
	});
	afterEach(() => {
		cancelInteraction();
		if (hadDocument) global.document = oldDocument;
		else delete global.document;
	});

	test("the start value comes back and nothing is committed", () => {
		const log = { preview: [] as number[], commit: [] as number[] };
		press(log);
		fire("pointermove", { movementX: 5, clientX: 105 });
		fire("pointermove", { movementX: 3, clientX: 108 });
		expect(log.preview).toEqual([125, 128]);

		expect(cancelInteraction()).toBe(true);
		expect(log.preview[log.preview.length - 1]).toBe(120);
		expect(log.commit).toEqual([]);
		// the drag is over: the pointer no longer changes the value
		fire("pointermove", { movementX: 20, clientX: 128 });
		expect(log.preview[log.preview.length - 1]).toBe(120);
		expect(listeners.get("pointermove")?.size ?? 0).toBe(0);
		expect(listeners.get("pointerup")?.size ?? 0).toBe(0);
	});

	test("a plain release still commits once", () => {
		const log = { preview: [] as number[], commit: [] as number[] };
		press(log);
		fire("pointermove", { movementX: 7, clientX: 107 });
		fire("pointerup", {});
		expect(log.preview).toEqual([127]);
		expect(log.commit).toEqual([1]);
		fire("pointerup", {});
		expect(log.commit).toEqual([1]);
	});
});

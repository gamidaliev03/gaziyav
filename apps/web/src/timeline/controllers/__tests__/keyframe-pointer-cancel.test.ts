import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SelectedKeyframeRef } from "@/animation/types";

let Controller: typeof import("../keyframe-drag-controller").KeyframeDragController;
beforeAll(async () => {
	await installOpenCutWasm();
	({ KeyframeDragController: Controller } = await import("../keyframe-drag-controller"));
});

const key: SelectedKeyframeRef = { trackId: "main", elementId: "clip", propertyPath: "opacity", keyframeId: "k" };

function eventHub() {
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	return {
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set();
			set.add(fn);
			listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
		fire(type: string, fields: object) { for (const fn of [...(listeners.get(type) ?? [])]) fn(fields); },
	};
}

for (const stop of ["pointercancel", "lost-release", "release"] as const) {
	test(`keyframe drag: ${stop}`, () => {
		const globals = globalThis as unknown as Record<string, unknown>;
		const oldDocument = Object.getOwnPropertyDescriptor(globals, "document");
		const oldWindow = Object.getOwnPropertyDescriptor(globals, "window");
		const doc = eventHub(), win = eventHub();
		const cmds: unknown[] = [];
		Object.defineProperty(globals, "document", { configurable: true, value: doc });
		Object.defineProperty(globals, "window", { configurable: true, value: win });
		const controller = new Controller({ configRef: { current: {
			zoomLevel: 1, getFps: () => ({ numerator: 25, denominator: 1 }),
			element: { id: "clip", duration: 1200000, animations: { opacity: { keys: [{ id: "k", time: 120000, value: 1, segmentToNext: "linear", tangentMode: "auto" }] } } },
			selectedKeyframes: [key], isKeyframeSelected: () => true, executeCommand: (cmd: unknown) => cmds.push(cmd),
		} as never } });
		try {
			controller.onKeyframeMouseDown({ event: { button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as never, keyframes: [key] });
			doc.fire("mousemove", { clientX: 130, buttons: 1, isTrusted: true });
			expect(controller.keyframeDragState.isDragging).toBe(true);
			if (stop === "pointercancel") doc.fire("pointercancel", {});
			if (stop === "lost-release") {
				// Model the properties of a trusted move returning to the window after release outside.
				doc.fire("mousemove", { clientX: 300, buttons: 0, isTrusted: true });
			}
			if (stop === "release") doc.fire("mouseup", { clientX: 160, button: 0 });
			expect(controller.isActive).toBe(false);
			doc.fire("mouseup", { clientX: 350, button: 0 });
			expect(cmds.length).toBe(stop === "release" ? 1 : 0);
		} finally {
			controller.destroy();
			if (oldDocument) Object.defineProperty(globals, "document", oldDocument); else delete globals.document;
			if (oldWindow) Object.defineProperty(globals, "window", oldWindow); else delete globals.window;
		}
	});
}

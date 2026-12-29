import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { getPresetBindings } from "@/actions/keybindings/presets";
import { getEventShortcut } from "@/actions/keybinding";

type Store = typeof import("../source-store");
let store: Store;
beforeAll(async () => {
	await installOpenCutWasm();
	store = await import("../source-store");
});

const globalDescriptors = {
	document: Object.getOwnPropertyDescriptor(globalThis, "document"),
	HTMLElement: Object.getOwnPropertyDescriptor(globalThis, "HTMLElement"),
};
afterEach(() => {
	store.mediaDelete.current = null;
	for (const [key, descriptor] of Object.entries(globalDescriptors)) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

class FocusedElement {
	constructor(private readonly ancestors: ReadonlySet<string>) {}
	closest(selector: string) { return this.ancestors.has(selector) ? this : null; }
}
function focus(ancestors: string[]) {
	Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FocusedElement });
	Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: new FocusedElement(new Set(ancestors)) } });
}
const mediaAncestors = ["[data-source-scope]", "[data-assets-panel]"];

describe("the Media panel owns its Delete key even without a selected file", () => {
	test("a focused Media list with an empty file selection consumes Delete instead of forwarding it to Timeline", () => {
		focus(mediaAncestors);
		let calls = 0;
		store.mediaDelete.current = () => { calls++; return false; }; // actual MediaDeleteKey's no-selection result
		expect(store.deleteSelectedMedia()).toBe(true); // useKeybindingsListener consumes true; false falls through to its timeline action
		expect(calls).toBe(1);
	});
	test("a focused Media panel while selection registrar is absent still owns the key", () => {
		focus(mediaAncestors);
		store.mediaDelete.current = null;
		expect(store.deleteSelectedMedia()).toBe(true);
	});
	test("selected Media file invokes the same deletion path once", () => {
		focus(mediaAncestors);
		let calls = 0;
		store.mediaDelete.current = () => {calls++; return true;};
		expect(store.deleteSelectedMedia()).toBe(true);
		expect(calls).toBe(1);
	});
	test("focused timeline does not invoke the Media callback, even if it has a selection", () => {
		focus(["section[data-timeline-panel]"]);
		let calls = 0;
		store.mediaDelete.current = () => {calls++;return true;};
		expect(store.deleteSelectedMedia()).toBe(false);
		expect(calls).toBe(0);
	});
	test("standalone source-monitor routing is unchanged", () => {
		focus(["[data-source-scope]"]);
		store.mediaDelete.current = () => false;
		expect(store.deleteSelectedMedia()).toBe(false);
		store.mediaDelete.current = () => true;
		expect(store.deleteSelectedMedia()).toBe(true);
	});
});

describe("both shipped keymaps respect focused Media for their actual Delete keys", () => {
	test.each(["capcut", "finalcut"] as const)("%s Backspace and Delete use Media selection (even empty), never timeline", (preset) => {
		const bindings = getPresetBindings({ preset });
		focus(mediaAncestors);
		for (const key of ["Backspace", "Delete"]) {
			const shortcut = getEventShortcut({ ev: { code: key, key, metaKey:false, ctrlKey:false, altKey:false, shiftKey:false }, isMac:true })!;
			const action = bindings.get(shortcut)!;
			expect(action).toBe(preset === "finalcut" ? "ripple-delete" : "delete-selected");
			let calls = 0;
			store.mediaDelete.current = () => { calls++; return false; };
			expect(store.routeMediaDeleteAction(action)).toBe(true);
			expect(calls).toBe(1);
			store.mediaDelete.current = () => { calls++; return true; };
			expect(store.routeMediaDeleteAction(action)).toBe(true);
			expect(calls).toBe(2);
		}
	});
	test("ripple Delete stays a Timeline action when Timeline actually has focus", () => {
		focus(["section[data-timeline-panel]"]);
		let calls = 0;
		store.mediaDelete.current = () => { calls++; return true; };
		expect(store.routeMediaDeleteAction("ripple-delete")).toBe(false);
		expect(calls).toBe(0);
	});
	test("standalone Source Monitor is not added to ripple Delete scope; unrelated actions stay unchanged", () => {
		focus(["[data-source-scope]"]);
		let calls = 0;
		store.mediaDelete.current = () => { calls++; return true; };
		expect(store.routeMediaDeleteAction("ripple-delete")).toBe(false);
		expect(calls).toBe(0);
		expect(store.routeMediaDeleteAction("delete-selected")).toBe(true);
		focus(mediaAncestors);
		expect(store.routeMediaDeleteAction("toggle-play")).toBe(false);
		expect(calls).toBe(1);
	});
});

describe("Cut cannot delete a retained Timeline selection while the Media list owns focus", () => {
	test.each(["capcut", "finalcut"] as const)("%s native Cut is consumed by Media without removing files", (preset) => {
		const bindings = getPresetBindings({ preset });
		const shortcut = getEventShortcut({ ev: { code: "KeyX", key: "x", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, isMac: true })!;
		const action = bindings.get(shortcut)!;
		expect(action).toBe("cut-selected");
		focus(mediaAncestors);
		for (const hasSelection of [false, true]) {
			let calls = 0;
			store.mediaDelete.current = () => { calls++; return hasSelection; };
			expect(store.routeMediaDeleteAction(action)).toBe(true);
			expect(calls).toBe(0); // Cutting files is not supported: do not turn this into a Media Delete.
		}
	});
	test("Timeline, standalone Source Monitor, and unrelated asset tabs retain their existing action scope", () => {
		for (const ancestors of [
			["section[data-timeline-panel]"],
			["[data-source-scope]"],
			["[data-assets-panel]"],
		]) {
			focus(ancestors);
			expect(store.routeMediaDeleteAction("cut-selected")).toBe(false);
		}
	});
});

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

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

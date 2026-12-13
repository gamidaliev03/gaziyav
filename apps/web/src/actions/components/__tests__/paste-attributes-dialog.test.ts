import { describe, expect, test } from "bun:test";
import { shouldConfirmPasteAttributesKeyDown } from "../paste-attributes-dialog";

function makeTarget(selectorMatches: string[] = []): HTMLElement {
	return {
		closest(selector: string) {
			const parts = selector.split(",").map((s) => s.trim());
			for (const match of selectorMatches) {
				if (parts.includes(match)) return {} as Element;
			}
			return null;
		},
	} as unknown as HTMLElement;
}

function keyEvent(overrides: Record<string, unknown> = {}) {
	return {
		key: "Enter",
		defaultPrevented: false,
		repeat: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		isComposing: false,
		target: makeTarget(),
		...overrides,
	};
}

describe("EDIT-07: Paste Attributes Cancel and keyboard confirmation guard", () => {
	test("Enter on Cancel button, Close icon, or Checkbox never submits Paste", () => {
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ target: makeTarget(["button"]) }), 2)).toBe(false);
		expect(
			shouldConfirmPasteAttributesKeyDown(keyEvent({ target: makeTarget(["[data-slot='dialog-close']"]) }), 2),
		).toBe(false);
		expect(
			shouldConfirmPasteAttributesKeyDown(keyEvent({ target: makeTarget(["[role='checkbox']"]) }), 2),
		).toBe(false);
	});

	test("blocks held Enter repeats, IME composition, defaultPrevented, modifiers, Space, Escape, and empty groups", () => {
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ repeat: true }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ isComposing: true }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ nativeEvent: { keyCode: 229 } }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ defaultPrevented: true }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ shiftKey: true }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ key: " " }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent({ key: "Escape" }), 1)).toBe(false);
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent(), 0)).toBe(false);
	});

	test("allows clean Enter on non-interactive dialog surface when at least one group is selected", () => {
		expect(shouldConfirmPasteAttributesKeyDown(keyEvent(), 1)).toBe(true);
	});
});

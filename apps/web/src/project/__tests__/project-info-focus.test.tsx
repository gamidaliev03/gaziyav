import { describe, expect, test } from "bun:test";
import {
	resolveProjectFocusTarget,
	restoreProjectFocus,
} from "../components/project-info-dialog";

interface FakeEl {
	id: string;
	attrs: Record<string, string>;
	isConnected: boolean;
	hidden: boolean;
	focused: number;
	getAttribute: (name: string) => string | null;
	hasAttribute: (name: string) => boolean;
	focus: () => void;
}

function makeEl(id: string, attrs: Record<string, string>, opts?: { connected?: boolean; hidden?: boolean }): FakeEl {
	const el: FakeEl = {
		id,
		attrs,
		isConnected: opts?.connected ?? true,
		hidden: opts?.hidden ?? false,
		focused: 0,
		getAttribute: (name) => (name in attrs ? attrs[name] : null),
		hasAttribute: (name) => name in attrs,
		focus: () => {
			el.focused += 1;
		},
	};
	return el;
}

function makeRoot(elements: FakeEl[], openModalDialogs = 0): ParentNode {
	const matchSelector = (el: FakeEl, selector: string): boolean => {
		if (selector === "[data-project-menu-trigger]") return el.hasAttribute("data-project-menu-trigger");
		if (selector === "[data-project-card]") return el.hasAttribute("data-project-card");
		return false;
	};
	return {
		querySelector: (selector: string) => {
			if (selector.includes('[role="dialog"][data-state="open"]')) {
				return openModalDialogs > 0 ? ({} as Element) : null;
			}
			const found = elements.find((el) => matchSelector(el, selector));
			return (found as unknown as Element) ?? null;
		},
		querySelectorAll: (selector: string) => {
			return elements.filter((el) => matchSelector(el, selector)) as unknown as NodeListOf<Element>;
		},
	} as unknown as ParentNode;
}

describe("UX-04: Project Info keyboard focus restoration", () => {
	test("restores focus to the originating project menu trigger even after projects are re-sorted", () => {
		const cardA = makeEl("card-a", { "data-project-card": "proj-a" });
		const menuA = makeEl("menu-a", { "data-project-menu-trigger": "proj-a" });
		const cardB = makeEl("card-b", { "data-project-card": "proj-b" });
		const menuB = makeEl("menu-b", { "data-project-menu-trigger": "proj-b" });

		// Simulate projects re-sorted while the dialog was open (proj-b moved before proj-a)
		const reorderedRoot = makeRoot([cardB, menuB, cardA, menuA]);

		const target = restoreProjectFocus({
			root: reorderedRoot,
			projectId: "proj-a",
			preferred: "menu",
			fallbackIds: ["proj-b"],
		});

		expect(target as unknown as FakeEl).toBe(menuA);
		expect(menuA.focused).toBe(1);
		expect(cardB.focused).toBe(0);
	});

	test("falls back to the originating project card when the menu trigger is hidden or absent", () => {
		const cardA = makeEl("card-a", { "data-project-card": "proj-a" });
		const root = makeRoot([cardA]);

		const target = resolveProjectFocusTarget({
			root,
			projectId: "proj-a",
			preferred: "menu",
			fallbackIds: [],
		});
		expect(target as unknown as FakeEl).toBe(cardA);
	});

	test("falls back to the nearest visible neighbor project when the originating project is removed", () => {
		const cardA = makeEl("card-a", { "data-project-card": "proj-a" });
		const cardC = makeEl("card-c", { "data-project-card": "proj-c" });
		// proj-b was removed while the dialog was open; fallback order is [proj-c, proj-a]
		const root = makeRoot([cardA, cardC]);

		const target = restoreProjectFocus({
			root,
			projectId: "proj-b",
			preferred: "menu",
			fallbackIds: ["proj-c", "proj-a"],
		});

		expect(target as unknown as FakeEl).toBe(cardC);
		expect(cardC.focused).toBe(1);
	});

	test("respects nested open modal overlays and does not steal focus while another dialog remains open", () => {
		const menuA = makeEl("menu-a", { "data-project-menu-trigger": "proj-a" });
		const rootWithNestedModal = makeRoot([menuA], 1);

		const target = restoreProjectFocus({
			root: rootWithNestedModal,
			projectId: "proj-a",
			preferred: "menu",
		});

		expect(target).toBeNull();
		expect(menuA.focused).toBe(0);
	});
});

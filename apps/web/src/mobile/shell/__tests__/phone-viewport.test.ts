import { expect, test } from "bun:test";
import { attachPhoneViewport } from "../phone-viewport";

function mount() {
	const viewport = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, scale: 1 });
	const view = Object.assign(new EventTarget(), {
		visualViewport: viewport,
		innerHeight: 844,
		document: { activeElement: null },
		cancelAnimationFrame() {},
	});
	const styles = new Map<string, string>();
	const attributes = new Set<string>();
	const container = Object.assign(new EventTarget(), {
		ownerDocument: { defaultView: view },
		style: { setProperty: styles.set.bind(styles), removeProperty: styles.delete.bind(styles) },
		toggleAttribute: (name: string, on: boolean) => on ? attributes.add(name) : attributes.delete(name),
		removeAttribute: attributes.delete.bind(attributes),
	});
	const detach = attachPhoneViewport(container as unknown as HTMLElement);
	return { viewport, view, styles, attributes, detach };
}

test("rotation clears a false keyboard state even if the window resizes last", () => {
	const { viewport, view, attributes, styles, detach } = mount();
	viewport.width = 844;
	viewport.height = 390;
	viewport.dispatchEvent(new Event("resize"));
	expect(attributes.has("data-keyboard")).toBe(true);
	view.innerHeight = 390;
	view.dispatchEvent(new Event("resize"));
	expect(attributes.has("data-keyboard")).toBe(false);
	expect(styles.get("--phone-height")).toBe("390px");

	viewport.height = 210;
	viewport.dispatchEvent(new Event("resize"));
	expect(attributes.has("data-keyboard")).toBe(true);
	detach?.();
	viewport.height = 844;
	view.innerHeight = 844;
	view.dispatchEvent(new Event("resize"));
	viewport.dispatchEvent(new Event("resize"));
	viewport.dispatchEvent(new Event("scroll"));
	expect(styles.get("--phone-height")).toBe("210px");
});

test("turning while zoomed releases the portrait size until normal scale returns", () => {
	const { viewport, styles, view, detach } = mount();
	expect(styles.get("--phone-height")).toBe("844px");
	viewport.scale = 2;
	viewport.width = 422;
	viewport.height = 195;
	view.innerHeight = 390;
	view.dispatchEvent(new Event("resize"));
	viewport.dispatchEvent(new Event("resize"));
	expect(styles.has("--phone-height")).toBe(false);
	expect(styles.has("--phone-top")).toBe(false);
	viewport.scale = 1;
	viewport.width = 844;
	viewport.height = 390;
	viewport.dispatchEvent(new Event("resize"));
	expect(styles.get("--phone-height")).toBe("390px");
	detach?.();
});

import { afterEach, describe, expect, test } from "bun:test";
import { getCurrentTile, handleTileKey, setCurrentTile } from "@/keyboard/navigation";

const globals = globalThis as { document?: unknown };
const originalDocument = globals.document;
afterEach(() => {
	setCurrentTile(null);
	globals.document = originalDocument;
});

function fixture(inspectable = false) {
	const counts = { added: 0, inspected: 0 };
	let active: unknown = null;
	const panel: { querySelectorAll: () => unknown[]; contains: (el: unknown) => boolean } = { querySelectorAll: () => tiles, contains: (el) => (tiles as unknown[]).includes(el) };
	const nextTile = (inspect: boolean) => ({
		isConnected: true,
		style: {},
		tabIndex: -1,
		hasAttribute: (name: string) => name === "data-tile-inspectable" && inspect,
		matches: (selector: string) => selector === "[data-asset-tile]",
		focus() { active = this; },
		blur() { active = null; },
		scrollIntoView() {},
		addEventListener() {},
		closest: (selector: string) => selector === "[data-panel]" ? panel : null,
		querySelector: (selector: string) => inspect && selector === "[data-tile-inspect]" ? { click: () => { counts.inspected++; } } : null,
		getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 40 }),
		dispatchEvent(event: Event) { if (event.type === "dblclick") counts.added++; return true; },
	});
	const tiles = [nextTile(inspectable), nextTile(false), nextTile(false)];
	globals.document = { get activeElement() { return active; }, querySelector: (selector:string) => selector === "[data-assets-panel]" ? panel : null };
	setCurrentTile(tiles[0] as unknown as HTMLElement);
	function press(key: string, options: Partial<KeyboardEvent> = {}) {
		let prevented = false;
		const handled = handleTileKey({
			key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
			preventDefault() { prevented = true; },
			...options,
		} as KeyboardEvent);
		return { handled, prevented };
	}
	return { counts, press, tiles, focusNativeButton: () => { active = { matches: () => false }; } };
}

describe("a physical press of a tile's activation key", () => {
	test("holding Enter over a media tile adds one clip, not a pile of duplicate history steps", () => {
		const { counts, press } = fixture();
		expect(press("Enter")).toEqual({ handled: true, prevented: true });
		for (let i = 0; i < 5; i++) expect(press("Enter", { repeat: true })).toEqual({ handled: true, prevented: true });
		expect(counts.added).toBe(1);
		press("Enter");
		expect(counts.added).toBe(2);
	});
	test("holding Shift+Enter on an inspectable effect applies it once", () => {
		const { counts, press } = fixture(true);
		press("Enter", { shiftKey: true });
		for (let i = 0; i < 3; i++) expect(press("Enter", { shiftKey: true, repeat: true })).toEqual({ handled: true, prevented: true });
		expect(counts).toEqual({ added: 1, inspected: 0 });
	});
	test.each(["Enter", "i", "I"])("holding %s on an inspectable tile opens the inspector only once", (key) => {
		const { counts, press } = fixture(true);
		press(key);
		for (let i = 0; i < 3; i++) expect(press(key, { repeat: true })).toEqual({ handled: true, prevented: true });
		expect(counts).toEqual({ added: 0, inspected: 1 });
	});
	test("held navigation arrows keep traversing media tiles", () => {
		const { counts, press, tiles } = fixture();
		expect(press("ArrowRight")).toEqual({ handled: true, prevented: true });
		expect(getCurrentTile() as unknown).toBe(tiles[1]);
		expect(press("ArrowRight", { repeat: true })).toEqual({ handled: true, prevented: true });
		expect(getCurrentTile() as unknown).toBe(tiles[2]);
		expect(counts).toEqual({ added: 0, inspected: 0 });
	});
	test("Tab focus on a second marked media tile is recognized without a pointer event", () => {
		const { counts, press, tiles } = fixture();
		tiles[1].focus();
		expect(getCurrentTile() as unknown).toBe(tiles[1]);
		expect(press("Enter")).toEqual({ handled: true, prevented: true });
		expect(counts.added).toBe(1);
		expect(press("ArrowRight")).toEqual({ handled: true, prevented: true });
		expect(getCurrentTile() as unknown).toBe(tiles[2]);
	});
	test("a nested native play/favorite control retains its own Enter", () => {
		const { counts, press, focusNativeButton } = fixture();
		focusNativeButton();
		expect(press("Enter")).toEqual({ handled: false, prevented: false });
		expect(counts.added).toBe(0);
	});

});

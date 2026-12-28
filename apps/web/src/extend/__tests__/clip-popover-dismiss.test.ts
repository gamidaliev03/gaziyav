import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import { installClipPopoverDismiss } from "../clip-popover-dismiss";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let translate: typeof import("@/complete/translate-text");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	utils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	translate = await import("@/complete/translate-text");
});

// A DOM boundary fixture: a persistent Media listbox, a clip tool and its portalled Select.
class DomNode {
	constructor(readonly attrs: Record<string, string> = {}, private parent: DomNode | null = null) {}
	contains(node: DomNode): boolean {
		return node === this || (node.parent !== null && this.contains(node.parent));
	}
	matches(selector: string): boolean {
		return selector.split(",").some(part => {
			const clauses = [...part.trim().matchAll(/\[([^=\]]+)(?:=(?:"([^"]*)"|([^\]]+)))?\]/g)];
			return clauses.length > 0 && clauses.every(([, key, quoted, bare]) =>
				key in this.attrs && ((quoted ?? bare) === undefined || this.attrs[key] === (quoted ?? bare)));
		});
	}
	closest(selector: string): DomNode | null {
		return this.matches(selector) ? this : this.parent?.closest(selector) ?? null;
	}
}

function browser() {
	const media = new DomNode({ role: "listbox" }); // SelectableSurface; NOT an open dropdown
	const tile = new DomNode({ role: "option" }, media);
	const popover = new DomNode({ role: "dialog", "data-clip-tool": "translate-text" });
	const field = new DomNode({}, popover);
	const dropdown = new DomNode({ role: "listbox", "data-state": "closed" });
	const option = new DomNode({ role: "option" }, dropdown);
	const listeners = new Map<string, (event: unknown) => void>();
	const view = {
		document: { querySelector: (selector: string) => [media, popover, dropdown].find(node => node.matches(selector)) ?? null },
		addEventListener: (key: string, handler: (event: unknown) => void) => listeners.set(key, handler),
		removeEventListener: (key: string, handler: (event: unknown) => void) => { if (listeners.get(key) === handler) listeners.delete(key); },
	} as unknown as Window;
	function fire(type: string, target: DomNode, key?: string) {
		let stopped = false;
		let prevented = false;
		listeners.get(type)?.({
			key, target,
			stopPropagation: () => { stopped = true; },
			preventDefault: () => { prevented = true; },
		});
		return { stopped, prevented };
	}
	return { media, tile, popover, field, dropdown, option, view, fire, listeners };
}

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const project = {
		metadata: { id: "clip-tool-test", name: "Fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.timeline.insertElement({
		element: utils.buildTextElement({ raw: { name: "Local text fixture" }, startTime: wasm.mediaTimeFromSeconds({ seconds: 0 }) }),
		placement: { mode: "auto" },
	});
	const row = editor.scenes.getActiveScene().tracks.overlay.find(track => track.elements.some(e => e.type === "text"))!;
	const ref = { trackId: row.id, elementId: row.elements[0].id };
	editor.selection.setSelectedElements({ elements: [ref] });
	translate.openTextTranslate(ref.trackId, ref.elementId);
	const b = browser();
	const cleanup = installClipPopoverDismiss({
		root: () => b.popover as unknown as HTMLElement,
		close: () => translate.useTextTranslate.setState({ open: null }),
		view: b.view,
	});
	const close = () => {
		cleanup();
		translate.useTextTranslate.setState({ open: null });
		core.EditorCore.reset();
	};
	return { ...b, editor, ref, close, cleanup, opened: () => translate.useTextTranslate.getState().open };
}

test("Escape closes the text clip tool even when the Media pool has a listbox; timeline selection stays intact", () => {
	const f = fixture();
	try {
		const depth = f.editor.command.depth();
		const got = f.fire("keydown", f.field, "Escape");
		// A document-level deselect shortcut can run only if the tool failed to consume Escape.
		if (!got.stopped) f.editor.selection.clearMostSpecificSelection();
		expect(f.opened()).toBeNull();
		expect(got.stopped).toBe(true);
		expect(got.prevented).toBe(true);
		expect(f.editor.selection.getSelectedElements()).toEqual([f.ref]);
		expect(f.editor.command.depth()).toBe(depth);
	} finally { f.close(); }
});

test("pressing a Media tile outside the clip tool closes it, without changing editor history", () => {
	const f = fixture();
	try {
		const depth = f.editor.command.depth();
		f.fire("pointerdown", f.tile);
		expect(f.opened()).toBeNull();
		expect(f.editor.command.depth()).toBe(depth);
		expect(f.editor.selection.getSelectedElements()).toEqual([f.ref]);
	} finally { f.close(); }
});

test("an actual open Select owns Escape and the next Escape closes the tool, even with permanent Media listbox", () => {
	const f = fixture();
	try {
		f.dropdown.attrs["data-state"] = "open";
		expect(f.fire("keydown", f.option, "Escape").stopped).toBe(false);
		expect(f.opened()).toEqual(f.ref);
		f.fire("pointerdown", f.option);
		expect(f.opened()).toEqual(f.ref);
		f.dropdown.attrs["data-state"] = "closed";
		expect(f.fire("keydown", f.field, "Escape").stopped).toBe(true);
		expect(f.opened()).toBeNull();
	} finally { f.close(); }
});

test("pointer within the tool, a non-Escape key, and released listeners do not dismiss it", () => {
	const f = fixture();
	try {
		f.fire("pointerdown", f.field);
		f.fire("keydown", f.field, "k");
		expect(f.opened()).toEqual(f.ref);
		f.cleanup();
		expect(f.listeners.size).toBe(0);
		f.fire("pointerdown", f.tile);
		expect(f.opened()).toEqual(f.ref);
	} finally { f.close(); }
});

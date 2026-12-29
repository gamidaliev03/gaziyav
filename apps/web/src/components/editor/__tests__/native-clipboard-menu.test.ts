import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let elements: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let actions: typeof import("@/actions/registry");
let cut: typeof import("@/actions/cut-selection");
let native: typeof import("../native-clipboard-menu");
let media: typeof import("../panels/assets/source/source-store");
let handler: (() => void) | null = null;
let copyHandler: (() => void) | null = null;
let selectHandler: (() => void) | null = null;
let selectAll: typeof import("@/actions/select-all-selection");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	elements = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	actions = await import("@/actions/registry");
	cut = await import("@/actions/cut-selection");
	selectAll = await import("@/actions/select-all-selection");
	native = await import("../native-clipboard-menu");
	media = await import("../panels/assets/source/source-store");
	await import("@/actions/preconditions");
});

const originalGlobals = {
	document: Object.getOwnPropertyDescriptor(globalThis, "document"),
	HTMLElement: Object.getOwnPropertyDescriptor(globalThis, "HTMLElement"),
};
afterEach(() => {
	if (handler) actions.unbindAction("cut-selected", handler);
	handler = null;
	if (copyHandler) actions.unbindAction("copy-selected", copyHandler);
	copyHandler = null;
	if (selectHandler) actions.unbindAction("select-all", selectHandler);
	selectHandler = null;
	media.mediaDelete.current = null;
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
	for (const [key, descriptor] of Object.entries(originalGlobals)) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

class FocusedElement {
	constructor(private readonly scopes: string[]) {}
	closest(selector: string) { return this.scopes.includes(selector) ? this : null; }
}
function focus(...scopes: string[]) {
	Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FocusedElement });
	Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: new FocusedElement(scopes) } });
}
const mediaFocus = () => focus("[data-assets-panel]", "[data-source-scope]");

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Native Cut synthetic", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "native-cut", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = false;
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const trackId = tracks().main.id;
	for (const [name, at] of [["A", 0], ["B", 4]] as const) {
		editor.timeline.insertElement({
			element: elements.buildElementFromMedia({ mediaId: name, mediaType: "image", name, duration: wasm.mediaTimeFromSeconds({ seconds: 4 }), startTime: wasm.mediaTimeFromSeconds({ seconds: at }) }),
			placement: { mode: "explicit", trackId },
		});
	}
	const [a, b] = tracks().main.elements;
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId: b.id }] });
	expect(editor.clipboard.copy()).toBe(true);
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId: a.id }] });
	// Production registry invokes the same real cut helper as use-hotkey-actions.
	handler = () => { cut.cutSelectedClips(editor); };
	actions.bindAction("cut-selected", handler);
	copyHandler = () => { editor.clipboard.copy(); };
	actions.bindAction("copy-selected", copyHandler);
	selectHandler = () => {
		if (document.activeElement?.closest?.("[data-assets-panel]")) return;
		selectAll.selectAllTimelineSelection(editor);
	};
	actions.bindAction("select-all", selectHandler);
	const clipboard = () => ({
		entry: editor.clipboard.getEntry(), revision: editor.clipboard.getRevision(), marker: editor.clipboard.getMarker(),
	});
	return { editor, tracks, clipboard, a, b };
}

function nativeCut(overrides: Partial<{ typing: boolean; overlayOpen: boolean; textSelected: boolean }> = {}) {
	return native.dispatchNativeClipboardMenu({ command: "cut", typing: false, overlayOpen: false, textSelected: false, ...overrides });
}

test.each([false, true])("Mac Edit → Cut with Media focused (file selected: %s) never cuts the retained Timeline clip", (hasMediaSelection) => {
	const { editor, tracks, clipboard } = fixture();
	const before = tracks(), depth = editor.command.depth(), prior = clipboard(), selected = editor.selection.getSnapshot();
	mediaFocus();
	let mediaRemovals = 0;
	media.mediaDelete.current = () => { mediaRemovals++; return hasMediaSelection; };
	expect(media.routeMediaDeleteAction("cut-selected")).toBe(true); // keyboard correctly consumes it
	expect(nativeCut()).toBe(true); // menu must consume it too; never fall through to native text Cut
	expect(tracks()).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.selection.getSnapshot()).toEqual(selected);
	expect(clipboard()).toEqual(prior);
	expect(mediaRemovals).toBe(0);
});

test.each(["section[data-timeline-panel]", "[data-source-scope]", "[data-assets-panel]"] as const)("Mac menu normal Cut and Undo remain unchanged outside the focused Media list: %s", (scope) => {
	const { editor, tracks, clipboard, b } = fixture();
	focus(scope);
	const before = tracks(), depth = editor.command.depth(), prior = clipboard();
	expect(nativeCut()).toBe(true);
	expect(tracks().main.elements.map(e => e.id)).toEqual([b.id]);
	expect(editor.command.depth()).toBe(depth + 1);
	expect(clipboard().revision).toBe(prior.revision + 1);
	editor.command.undo();
	expect(tracks()).toEqual(before);
});

test("selected native text, a focused text field, or overlay retain their existing native clipboard path", () => {
	const { editor, tracks, clipboard } = fixture();
	mediaFocus();
	const before = tracks(), depth = editor.command.depth(), prior = clipboard();
	for (const guard of [{ typing: true }, { overlayOpen: true }, { textSelected: true }]) {
		expect(nativeCut(guard)).toBe(false);
		expect(tracks()).toBe(before);
		expect(editor.command.depth()).toBe(depth);
		expect(clipboard()).toEqual(prior);
	}
});


test.each(["cut", "copy", "selectAll"] as const)("native Edit → %s leaves a retained Timeline selection and clipboard alone inside a non-modal floating tool", (command) => {
	const { editor, tracks, clipboard } = fixture();
	// ToolWindow uses role=dialog without data-state=open; isKeyboardOverlayOpen is false.
	// Keyboard WINDOW_OWNED and the native clipboard event route already respect this scope.
	focus("[data-tool-window]");
	const before = tracks(), depth = editor.command.depth(), prior = clipboard(), selected = editor.selection.getSnapshot();
	const handled = native.dispatchNativeClipboardMenu({ command, typing: false, overlayOpen: false, textSelected: false });
	expect(tracks()).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.selection.getSnapshot()).toEqual(selected);
	expect(clipboard()).toEqual(prior);
	expect(handled).toBe(false);
});

test("native Timeline Copy and Select All still address actual clips after tool focus leaves", () => {
	const { editor, tracks, clipboard, a, b } = fixture();
	focus("section[data-timeline-panel]");
	const before = tracks(), depth = editor.command.depth(), prior = clipboard();
	expect(native.dispatchNativeClipboardMenu({ command: "copy", typing: false, overlayOpen: false, textSelected: false })).toBe(true);
	expect(clipboard().revision).toBe(prior.revision + 1);
	expect(clipboard().entry).not.toEqual(prior.entry);
	expect(native.dispatchNativeClipboardMenu({ command: "selectAll", typing: false, overlayOpen: false, textSelected: false })).toBe(true);
	expect(editor.selection.getSelectedElements().map(ref => ref.elementId)).toEqual([a.id, b.id]);
	expect(tracks()).toBe(before);
	expect(editor.command.depth()).toBe(depth);
});

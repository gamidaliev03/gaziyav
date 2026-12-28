import { describe, expect, test } from "bun:test";
import { isNativeCopyOrCutKeyEvent, isNativePasteKeyEvent } from "@/actions/use-keybindings";
import {
	ClipboardManager,
	INTERNAL_CLIPBOARD_MARKER_PREFIX,
	INTERNAL_CLIPBOARD_MIME,
} from "@/core/managers/clipboard-manager";
import { resolveClipboardPasteRoute } from "@/media/use-paste-media";

function makeDataTransfer({
	types = {},
	files = [],
}: {
	types?: Record<string, string>;
	files?: Array<{ type: string; file: File }>;
} = {}): DataTransfer {
	const store = new Map<string, string>(Object.entries(types));
	const items = files.map(({ type, file }) => ({
		kind: "file",
		type,
		getAsFile: () => file,
	}));
	return {
		items,
		get types() { return [...store.keys()]; },
		getData: (type: string) => store.get(type) ?? "",
		setData: (type: string, value: string) => {
			store.set(type, value);
		},
	} as unknown as DataTransfer;
}

describe("EDIT-19: clipboard routing, external priority, and focus guards", () => {
	test("native shortcut detectors distinguish Cmd/Ctrl+V from Alt+V (paste-over) and custom chords", () => {
		expect(
			isNativePasteKeyEvent({ code: "KeyV", key: "v", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }),
		).toBe(true);
		expect(
			isNativePasteKeyEvent({ code: "KeyV", key: "v", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }),
		).toBe(true);
		// Paste Over (Alt+V) and Shift+Cmd+V are NOT native paste shortcuts.
		expect(
			isNativePasteKeyEvent({ code: "KeyV", key: "v", metaKey: false, ctrlKey: false, altKey: true, shiftKey: false }),
		).toBe(false);
		expect(
			isNativePasteKeyEvent({ code: "KeyV", key: "v", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }),
		).toBe(false);
		expect(
			isNativePasteKeyEvent({ code: "KeyP", key: "p", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }),
		).toBe(false);

		expect(
			isNativeCopyOrCutKeyEvent(
				{ code: "KeyC", key: "c", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
				"copy",
			),
		).toBe(true);
		expect(
			isNativeCopyOrCutKeyEvent(
				{ code: "KeyX", key: "x", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
				"cut",
			),
		).toBe(true);
	});

	test("newer external PNG overrides stale internal timeline clipboard entry", () => {
		const png = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ files: [{ type: "image/png", file: png }] }),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: () => false,
		});
		expect(route.kind).toBe("external-media");
		if (route.kind === "external-media") {
			expect(route.files).toHaveLength(1);
			expect(route.files[0].name).toBe("shot.png");
		}
	});

	test("newer external YouTube link overrides stale internal timeline clipboard entry without auto-downloading", () => {
		const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ types: { "text/plain": url } }),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: () => false,
		});
		expect(route).toEqual({ kind: "external-youtube", url });
	});

	test("newer external plain text does not silently paste stale internal timeline clips", () => {
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ types: { "text/plain": "copied note from another app" } }),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: () => false,
		});
		expect(route).toEqual({ kind: "native-passthrough", reason: "external-text" });
	});

	test("current internal clipboard marker routes directly to internal timeline insert", () => {
		const marker = `${INTERNAL_CLIPBOARD_MARKER_PREFIX}3`;
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({
				types: { [INTERNAL_CLIPBOARD_MIME]: marker, "text/plain": "" },
			}),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: (candidate) => candidate === marker,
		});
		expect(route).toEqual({ kind: "internal-timeline", reason: "marker-match" });
	});

	test("stale internal clipboard marker does not match current revision and yields to newer external files", () => {
		const png = new File([new Uint8Array([1, 2, 3])], "newer.png", { type: "image/png" });
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({
				types: { [INTERNAL_CLIPBOARD_MIME]: `${INTERNAL_CLIPBOARD_MARKER_PREFIX}1` },
				files: [{ type: "image/png", file: png }],
			}),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: (candidate) => candidate === `${INTERNAL_CLIPBOARD_MARKER_PREFIX}2`,
		});
		expect(route.kind).toBe("external-media");
	});

	test("two editor windows at the same revision cannot paste each other's unrelated local entry", () => {
		const first = new ClipboardManager({} as never);
		const second = new ClipboardManager({} as never);
		const copy = (manager: ClipboardManager, id: string) => manager.copyEffect({
			element: { effects: [{ id, type: "blur", enabled: true, params: { amount: 2 } }] } as never,
			effectId: id,
		});
		expect(copy(first, "first")).toBe(true);
		expect(copy(second, "second")).toBe(true);
		expect(first.getRevision()).toBe(second.getRevision());
		expect(first.getMarker()).not.toBe(second.getMarker());
		const pasteInFirst = (marker: string) => resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ types: { [INTERNAL_CLIPBOARD_MIME]: marker } }),
			defaultPrevented: false, activeElement: null, isOverlayOpen: false, hasInternalEntry: true,
			matchesInternalMarker: (candidate) => first.matchesMarker(candidate),
		});
		expect(pasteInFirst(first.getMarker()!)).toEqual({ kind: "internal-timeline", reason: "marker-match" });
		expect(pasteInFirst(second.getMarker()!).kind).toBe("native-passthrough");
		const old = first.getMarker()!;
		copy(first, "new");
		expect(pasteInFirst(old).kind).toBe("native-passthrough");
	});

	test.each(["text/html", "text/plain"])("a real external payload never resurrects the old timeline copy: %s", (type) => {
		const types = { [type]: type === "text/plain" ? "   " : "<b>abc</b>" };
		expect(resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ types }), defaultPrevented: false, activeElement: null,
			isOverlayOpen: false, hasInternalEntry: true, matchesInternalMarker: () => false,
		}).kind).toBe("native-passthrough");
	});

	test("a known stale marker cannot fall through to the local timeline when no external file is attached", () => {
		expect(resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer({ types: { [INTERNAL_CLIPBOARD_MIME]: "gaziyav:clipboard:v1:removed" } }),
			defaultPrevented: false, activeElement: null, isOverlayOpen: false, hasInternalEntry: true,
			matchesInternalMarker: () => false,
		}).kind).toBe("native-passthrough");
	});

	test("empty OS clipboard falls back to internal timeline entry when one exists", () => {
		const route = resolveClipboardPasteRoute({
			clipboardData: makeDataTransfer(),
			defaultPrevented: false,
			activeElement: null,
			isOverlayOpen: false,
			hasInternalEntry: true,
			matchesInternalMarker: () => false,
		});
		expect(route).toEqual({ kind: "internal-timeline", reason: "internal-fallback" });
	});

	test("focus guards block hidden timeline insertion behind modals, tool windows, and text fields", () => {
		const png = new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
		const pngTransfer = makeDataTransfer({ files: [{ type: "image/png", file: png }] });

		// Modal dialog open (e.g., focus on Cancel button inside modal).
		expect(
			resolveClipboardPasteRoute({
				clipboardData: pngTransfer,
				defaultPrevented: false,
				activeElement: null,
				isOverlayOpen: true,
				hasInternalEntry: true,
				matchesInternalMarker: () => false,
			}),
		).toEqual({ kind: "ignore", reason: "modal-open" });

		// Busy editor (project loading or shortcut recording).
		expect(
			resolveClipboardPasteRoute({
				clipboardData: pngTransfer,
				defaultPrevented: false,
				activeElement: null,
				isOverlayOpen: false,
				isBusy: true,
				hasInternalEntry: true,
				matchesInternalMarker: () => false,
			}),
		).toEqual({ kind: "ignore", reason: "editor-busy" });

		// Already handled by child listener.
		expect(
			resolveClipboardPasteRoute({
				clipboardData: pngTransfer,
				defaultPrevented: true,
				activeElement: null,
				isOverlayOpen: false,
				hasInternalEntry: true,
				matchesInternalMarker: () => false,
			}),
		).toEqual({ kind: "ignore", reason: "default-prevented" });

		// Floating tool window & text input focus using minimal HTMLElement stubs.
		const hadHTMLElement = "HTMLElement" in globalThis;
		const prevHTMLElement = globalThis.HTMLElement;
		class FakeHTMLElement {
			tagName: string;
			isContentEditable = false;
			private attrs: Record<string, string>;
			private inToolWindow: boolean;
			constructor(tagName: string, attrs: Record<string, string> = {}, inToolWindow = false) {
				this.tagName = tagName;
				this.attrs = attrs;
				this.inToolWindow = inToolWindow;
			}
			getAttribute(name: string) {
				return this.attrs[name] ?? null;
			}
			closest(selector: string) {
				if (selector === "[data-tool-window]" && this.inToolWindow) return this;
				return null;
			}
		}
		(globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;

		try {
			const inputEl = new FakeHTMLElement("INPUT", { type: "text" }) as unknown as Element;
			expect(
				resolveClipboardPasteRoute({
					clipboardData: makeDataTransfer({ types: { "text/plain": "hello" } }),
					defaultPrevented: false,
					activeElement: inputEl,
					isOverlayOpen: false,
					hasInternalEntry: true,
					matchesInternalMarker: () => false,
				}),
			).toEqual({ kind: "ignore", reason: "typable-focus" });

			const toolWindowButton = new FakeHTMLElement("BUTTON", {}, true) as unknown as Element;
			expect(
				resolveClipboardPasteRoute({
					clipboardData: makeDataTransfer(),
					defaultPrevented: false,
					activeElement: toolWindowButton,
					isOverlayOpen: false,
					hasInternalEntry: true,
					matchesInternalMarker: () => false,
				}),
			).toEqual({ kind: "ignore", reason: "tool-window" });
		} finally {
			if (hadHTMLElement) (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
			else delete (globalThis as Record<string, unknown>).HTMLElement;
		}
	});

	test("ClipboardManager tracks revisions, stamps DataTransfer on copy, and never reads OS clipboard", () => {
		let readCalled = false;
		let readTextCalled = false;
		const prevNav = globalThis.navigator;
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				clipboard: {
					read: async () => {
						readCalled = true;
						return [];
					},
					readText: async () => {
						readTextCalled = true;
						return "";
					},
					writeText: async () => {},
				},
			},
		});

		try {
			const fakeEditor = {
				selection: {
					getSelectedElements: () => [],
					getSelectedKeyframes: () => [],
				},
				scenes: { getActiveSceneOrNull: () => null },
				playback: { getCurrentTime: () => 0 },
				command: { isRippleEnabled: false },
			} as never;
			const manager = new ClipboardManager(fakeEditor);

			expect(manager.getRevision()).toBe(0);
			expect(manager.getMarker()).toBeNull();
			expect(manager.isRecentCopy()).toBe(false);

			const effectCopied = manager.copyEffect({
				element: {
					id: "v1",
					type: "video",
					name: "v1",
					mediaId: "m1",
					startTime: 0,
					duration: 120_000,
					trimStart: 0,
					trimEnd: 0,
					params: {},
					effects: [{ id: "fx-1", type: "blur", enabled: true, params: { amount: 4 } }],
				} as never,
				effectId: "fx-1",
			});
			expect(effectCopied).toBe(true);
			expect(manager.getRevision()).toBe(1);
			const marker = manager.getMarker();
			expect(marker?.startsWith(`${INTERNAL_CLIPBOARD_MARKER_PREFIX}1:`)).toBe(true);
			expect(manager.matchesMarker(marker)).toBe(true);
			expect(manager.matchesMarker(`${INTERNAL_CLIPBOARD_MARKER_PREFIX}99`)).toBe(false);
			expect(manager.isRecentCopy()).toBe(true);

			const dt = makeDataTransfer({ types: { "text/plain": "stale-url" } });
			expect(manager.writeMarkerToDataTransfer(dt)).toBe(true);
			expect(dt.getData(INTERNAL_CLIPBOARD_MIME)).toBe(marker!);
			expect(dt.getData("text/plain")).toBe("");

			// Never reads unrelated OS clipboard content outside a paste gesture.
			expect(readCalled).toBe(false);
			expect(readTextCalled).toBe(false);
		} finally {
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: prevNav,
			});
		}
	});
});

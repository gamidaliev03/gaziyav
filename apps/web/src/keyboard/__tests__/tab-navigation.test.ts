import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { focusPanel, isWrappedTabContainerElement, tabStaysInPanelControls } from "@/keyboard/navigation";

/**
 * Minimal DOM tree stub supporting the exact subset of HTMLElement/Document APIs
 * exercised by keyboard navigation (`matches`, `closest`, `querySelectorAll`, `contains`,
 * `tabIndex`, `disabled`, `getBoundingClientRect`, `compareDocumentPosition`, `focus`).
 */
type Rect = { left: number; top: number; width: number; height: number };

let activeEl: MockElement | null = null;
let docRoot: MockElement | null = null;

function matchSimpleSelector(el: MockElement, selector: string): boolean {
	const trimmed = selector.trim();
	if (!trimmed) return false;
	if (trimmed.includes(",")) {
		return trimmed.split(",").some((part) => matchSimpleSelector(el, part));
	}
	// Handle simple descendant/child combinators only if present (e.g. `.grid > button`).
	if (trimmed.includes(">")) {
		const parts = trimmed.split(">").map((p) => p.trim());
		if (!matchCompound(el, parts[parts.length - 1])) return false;
		let cur = el.parentElement;
		for (let i = parts.length - 2; i >= 0; i--) {
			if (!cur || !matchCompound(cur, parts[i])) return false;
			cur = cur.parentElement;
		}
		return true;
	}
	if (/\s+/.test(trimmed)) {
		const parts = trimmed.split(/\s+/);
		if (!matchCompound(el, parts[parts.length - 1])) return false;
		let cur = el.parentElement;
		let idx = parts.length - 2;
		while (cur && idx >= 0) {
			if (matchCompound(cur, parts[idx])) idx--;
			cur = cur.parentElement;
		}
		return idx < 0;
	}
	return matchCompound(el, trimmed);
}

function matchCompound(el: MockElement, selector: string): boolean {
	let rest = selector.trim();
	if (!rest) return false;
	// Parse :not(...) pseudo-classes.
	const notMatches = [...rest.matchAll(/:not\(([^)]+)\)/g)];
	rest = rest.replace(/:not\([^)]+\)/g, "");
	for (const match of notMatches) {
		if (matchCompound(el, match[1])) return false;
	}
	if (rest.includes(":disabled")) {
		if (!el.isFormDisabled()) return false;
		rest = rest.replace(":disabled", "");
	}
	// Parse [attr] or [attr="value"]
	const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
	rest = rest.replace(/\[[^\]]+\]/g, "");
	for (const [, name, value] of attrMatches) {
		if (!el.hasAttribute(name)) return false;
		if (value !== undefined && el.getAttribute(name) !== value) return false;
	}
	// Parse .class
	const classMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)];
	rest = rest.replace(/\.[A-Za-z0-9_-]+/g, "");
	for (const [, cls] of classMatches) {
		if (!el.classes.has(cls)) return false;
	}
	// Remaining token is optional tag name
	const tag = rest.trim();
	if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
	return true;
}

class MockNode {
	parentElement: MockElement | null = null;
	children: MockElement[] = [];

	contains(other: unknown): boolean {
		if (other === this) return true;
		let cur: MockNode | null = (other as MockNode | null)?.parentElement ?? null;
		while (cur) {
			if (cur === this) return true;
			cur = cur.parentElement;
		}
		return false;
	}
}

class MockElement extends MockNode {
	readonly tagName: string;
	readonly attrs = new Map<string, string>();
	readonly classes = new Set<string>();
	readonly style: Record<string, string> = {};
	rect: Rect;
	private _tabIndex?: number;
	isConnected = true;

	constructor(
		tag: string,
		options: {
			attrs?: Record<string, string>;
			classes?: string[];
			tabIndex?: number;
			rect?: Partial<Rect>;
			style?: Record<string, string>;
		} = {},
	) {
		super();
		this.tagName = tag.toUpperCase();
		if (options.attrs) {
			for (const [k, v] of Object.entries(options.attrs)) this.attrs.set(k, v);
		}
		if (options.classes) {
			for (const cls of options.classes) this.classes.add(cls);
		}
		if (options.tabIndex !== undefined) {
			this._tabIndex = options.tabIndex;
			this.attrs.set("tabindex", String(options.tabIndex));
		}
		if (options.style) Object.assign(this.style, options.style);
		this.rect = { left: 0, top: 0, width: 100, height: 28, ...options.rect };
	}

	get tabIndex(): number {
		if (this._tabIndex !== undefined) return this._tabIndex;
		if (this.attrs.has("tabindex")) return Number(this.attrs.get("tabindex"));
		if (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(this.tagName)) return 0;
		if (this.tagName === "A" && this.attrs.has("href")) return 0;
		if ((this.tagName === "AUDIO" || this.tagName === "VIDEO") && this.attrs.has("controls")) return 0;
		return -1;
	}

	set tabIndex(val: number) {
		this._tabIndex = val;
		this.attrs.set("tabindex", String(val));
	}

	get disabled(): boolean {
		return this.attrs.has("disabled");
	}

	set disabled(val: boolean) {
		if (val) this.attrs.set("disabled", "");
		else this.attrs.delete("disabled");
	}

	isFormDisabled(): boolean {
		if (this.disabled) return true;
		if (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(this.tagName)) {
			return this.closest("fieldset[disabled]") !== null;
		}
		return false;
	}

	append(...nodes: MockElement[]): this {
		for (const node of nodes) {
			node.parentElement = this;
			this.children.push(node);
		}
		return this;
	}

	hasAttribute(name: string): boolean {
		return this.attrs.has(name);
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	matches(selector: string): boolean {
		return matchSimpleSelector(this, selector);
	}

	closest(selector: string): MockElement | null {
		let cur: MockElement | null = this;
		while (cur) {
			if (cur.matches(selector)) return cur;
			cur = cur.parentElement;
		}
		return null;
	}

	querySelectorAll(selector: string): MockElement[] {
		const out: MockElement[] = [];
		const walk = (node: MockElement) => {
			for (const child of node.children) {
				if (child.matches(selector)) out.push(child);
				walk(child);
			}
		};
		walk(this);
		return out;
	}

	querySelector(selector: string): MockElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}

	getBoundingClientRect(): Rect {
		// Hidden ancestor collapses children to 0x0 just like display:none.
		let cur: MockElement | null = this;
		while (cur) {
			if (cur.hasAttribute("hidden") || cur.rect.width === 0 || cur.rect.height === 0) {
				return { left: 0, top: 0, width: 0, height: 0 };
			}
			cur = cur.parentElement;
		}
		return this.rect;
	}

	compareDocumentPosition(other: MockElement): number {
		if (!docRoot) return 0;
		const order: MockElement[] = [];
		const walk = (node: MockElement) => {
			order.push(node);
			for (const child of node.children) walk(child);
		};
		walk(docRoot);
		const a = order.indexOf(this);
		const b = order.indexOf(other);
		if (a < 0 || b < 0 || a === b) return 0;
		// Node.DOCUMENT_POSITION_FOLLOWING = 4, PRECEDING = 2
		return b > a ? 4 : 2;
	}

	focus(): void {
		activeEl = this;
	}

	blur(): void {
		if (activeEl === this) activeEl = null;
	}

	scrollIntoView(): void {}
	addEventListener(): void {}
	removeEventListener(): void {}
}

function makeTabEvent(shiftKey = false) {
	let defaultPrevented = false;
	const ev = {
		key: "Tab",
		code: "Tab",
		shiftKey,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		preventDefault() {
			defaultPrevented = true;
		},
		get defaultPrevented() {
			return defaultPrevented;
		},
	};
	return ev as unknown as KeyboardEvent & { defaultPrevented: boolean };
}

const g = globalThis as Record<string, unknown>;
const hadNode = "Node" in g;
const hadHTMLElement = "HTMLElement" in g;
const hadDocument = "document" in g;
const hadGetComputedStyle = "getComputedStyle" in g;
const prevNode = g.Node;
const prevHTMLElement = g.HTMLElement;
const prevDocument = g.document;
const prevGetComputedStyle = g.getComputedStyle;

beforeEach(() => {
	activeEl = null;
	docRoot = new MockElement("body");
	(MockNode as unknown as Record<string, number>).DOCUMENT_POSITION_PRECEDING = 2;
	(MockNode as unknown as Record<string, number>).DOCUMENT_POSITION_FOLLOWING = 4;
	g.Node = MockNode;
	g.HTMLElement = MockElement;
	g.getComputedStyle = (el: MockElement) => ({ visibility: el.style.visibility ?? "visible" });
	g.document = {
		get activeElement() {
			return activeEl;
		},
		get body() {
			return docRoot;
		},
		querySelectorAll(selector: string) {
			return docRoot?.querySelectorAll(selector) ?? [];
		},
		querySelector(selector: string) {
			return docRoot?.querySelector(selector) ?? null;
		},
	};
});

afterEach(() => {
	activeEl = null;
	docRoot = null;
});

afterAll(() => {
	if (hadNode) g.Node = prevNode; else delete g.Node;
	if (hadHTMLElement) g.HTMLElement = prevHTMLElement; else delete g.HTMLElement;
	if (hadDocument) g.document = prevDocument; else delete g.document;
	if (hadGetComputedStyle) g.getComputedStyle = prevGetComputedStyle; else delete g.getComputedStyle;
});

describe("DEF-109-02: Tab navigation inside floating ToolWindows", () => {
	test("Lipsync floating ToolWindow preserves native Tab & Shift+Tab across buttons, selects, and textarea", () => {
		const mediaPanel = new MockElement("div", { attrs: { "data-panel": "", "data-assets-panel": "" } });
		const mediaTile = new MockElement("button", { attrs: { "data-asset-tile": "" } });
		mediaPanel.append(mediaTile);

		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "ai:photo", role: "dialog" }, tabIndex: -1 });
		const closeBtn = new MockElement("button", { attrs: { "data-tool-window-close": "" } });
		const textarea = new MockElement("textarea", { attrs: { "data-lipsync-text": "" } });
		const aiBtn = new MockElement("button", { attrs: { "data-script-ai": "" } });
		const voiceBtn = new MockElement("button", { attrs: { "data-voice-trigger": "" } });
		const moreBtn = new MockElement("button", { attrs: { "data-lipsync-more": "closed" } });
		const goBtn = new MockElement("button", { attrs: { "data-lipsync-go": "" } });
		toolWin.append(closeBtn, textarea, aiBtn, voiceBtn, moreBtn, goBtn);
		docRoot!.append(mediaPanel, toolWin);

		// Middle buttons (where the hijack happened on the 2nd Tab after leaving textarea)
		for (const el of [textarea, aiBtn, voiceBtn, moreBtn]) {
			el.focus();
			const ev = makeTabEvent(false);
			expect(tabStaysInPanelControls(ev)).toBe(true);
			expect(ev.defaultPrevented).toBe(false);
		}

		// Reverse traversal from inner controls also preserves native Shift+Tab
		for (const el of [goBtn, moreBtn, voiceBtn, aiBtn, textarea]) {
			el.focus();
			const ev = makeTabEvent(true);
			expect(tabStaysInPanelControls(ev)).toBe(true);
			expect(ev.defaultPrevented).toBe(false);
		}
	});

	test("Voice-over floating ToolWindow wraps Tab at last control and Shift+Tab at first control instead of escaping behind the window", () => {
		const headerBtn = new MockElement("button", { attrs: { "data-editor-title": "" } });
		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "ai:voice", role: "dialog" }, tabIndex: -1 });
		const maxBtn = new MockElement("button", { attrs: { "data-tool-window-max": "" } });
		const closeBtn = new MockElement("button", { attrs: { "data-tool-window-close": "" } });
		const textarea = new MockElement("textarea", { attrs: { "data-generate-prompt": "voice" } });
		const resetBtn = new MockElement("button", { attrs: { "data-voice-reset": "" } });
		const modelSelect = new MockElement("select");
		const styleInput = new MockElement("input", { attrs: { type: "text" } });
		const createBtn = new MockElement("button", { attrs: { "data-generate-run": "voice" } });
		toolWin.append(maxBtn, closeBtn, textarea, resetBtn, modelSelect, styleInput, createBtn);
		docRoot!.append(headerBtn, toolWin);

		// Forward Tab on last control wraps back to first control inside ToolWindow
		createBtn.focus();
		const fwdEdge = makeTabEvent(false);
		expect(tabStaysInPanelControls(fwdEdge)).toBe(true);
		expect(fwdEdge.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(maxBtn);

		// Backward Shift+Tab on first control wraps to last control inside ToolWindow
		maxBtn.focus();
		const backEdge = makeTabEvent(true);
		expect(tabStaysInPanelControls(backEdge)).toBe(true);
		expect(backEdge.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(createBtn);
	});

	test("ToolWindow root focused on open enters its own controls on Tab / Shift+Tab and skips disabled fieldset & hidden elements", () => {
		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "ai:photo", role: "dialog" }, tabIndex: -1 });
		const closeBtn = new MockElement("button", { attrs: { "data-tool-window-close": "" } });
		const hiddenFile = new MockElement("input", { attrs: { type: "file" }, rect: { width: 0, height: 0 } });
		const disabledFieldset = new MockElement("fieldset", { attrs: { disabled: "" } });
		const disabledInside = new MockElement("button");
		disabledFieldset.append(disabledInside);
		const stopBtn = new MockElement("button", { attrs: { "data-lipsync-stop": "" } });
		const disabledFooter = new MockElement("button", { attrs: { disabled: "" } });
		toolWin.append(closeBtn, hiddenFile, disabledFieldset, stopBtn, disabledFooter);
		docRoot!.append(toolWin);

		// Root focus -> Tab enters first enabled visible control
		toolWin.focus();
		const ev1 = makeTabEvent(false);
		expect(tabStaysInPanelControls(ev1)).toBe(true);
		expect(ev1.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(closeBtn);

		// Root focus -> Shift+Tab enters last enabled visible control (stopBtn, NOT disabledFooter or disabledInside)
		toolWin.focus();
		const ev2 = makeTabEvent(true);
		expect(tabStaysInPanelControls(ev2)).toBe(true);
		expect(ev2.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(stopBtn);

		// Forward Tab from stopBtn wraps to closeBtn (ignoring disabledFooter)
		const ev3 = makeTabEvent(false);
		expect(tabStaysInPanelControls(ev3)).toBe(true);
		expect(ev3.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(closeBtn);
	});

	test("ToolWindow with no enabled focusables still prevents escaping to background panels", () => {
		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "ai:voice" }, tabIndex: -1 });
		const disabledBtn = new MockElement("button", { attrs: { disabled: "" } });
		toolWin.append(disabledBtn);
		docRoot!.append(toolWin);

		toolWin.focus();
		const ev = makeTabEvent(false);
		expect(tabStaysInPanelControls(ev)).toBe(true);
		expect(ev.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(toolWin);
	});

	test("Inspector tab inside a floating WorkspaceWindow stays wrapped in the floating window", () => {
		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "workspace" }, tabIndex: -1 });
		const closeBtn = new MockElement("button");
		const inspectorTab = new MockElement("div", { attrs: { "data-inspector-tab": "" } });
		const slider = new MockElement("input", { attrs: { type: "range" } });
		inspectorTab.append(slider);
		toolWin.append(closeBtn, inspectorTab);
		docRoot!.append(toolWin);

		slider.focus();
		const ev = makeTabEvent(false);
		expect(tabStaysInPanelControls(ev)).toBe(true);
		expect(ev.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(closeBtn);
	});

	test("Text input at the edge of a floating ToolWindow is identified as wrapped and wraps cleanly", () => {
		const toolWin = new MockElement("div", { attrs: { "data-tool-window": "ai:voice" }, tabIndex: -1 });
		const firstInput = new MockElement("textarea", { attrs: { "data-generate-prompt": "voice" } });
		const midAnchor = new MockElement("div", { tabIndex: -1 });
		const lastInput = new MockElement("input", { attrs: { type: "text" } });
		toolWin.append(firstInput, midAnchor, lastInput);
		docRoot!.append(toolWin);

		expect(isWrappedTabContainerElement(firstInput as unknown as Element)).toBe(true);
		expect(isWrappedTabContainerElement(lastInput as unknown as Element)).toBe(true);

		// Forward Tab from last text input wraps to first text input
		lastInput.focus();
		const fwd = makeTabEvent(false);
		expect(tabStaysInPanelControls(fwd)).toBe(true);
		expect(fwd.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(firstInput);

		// Backward Shift+Tab from first text input wraps to last text input
		firstInput.focus();
		const back = makeTabEvent(true);
		expect(tabStaysInPanelControls(back)).toBe(true);
		expect(back.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(lastInput);

		// Non-tabbable anchor in the middle of ToolWindow advances forward to lastInput and backward to firstInput
		midAnchor.focus();
		const midFwd = makeTabEvent(false);
		expect(tabStaysInPanelControls(midFwd)).toBe(true);
		expect(midFwd.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(lastInput);

		midAnchor.focus();
		const midBack = makeTabEvent(true);
		expect(tabStaysInPanelControls(midBack)).toBe(true);
		expect(midBack.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(firstInput);
	});
});

describe("DEF-109-02: Tab navigation inside Source Monitor", () => {
	function buildSourceMonitor(fullscreen = false) {
		const previewRoot = new MockElement("div", {
			attrs: fullscreen ? { "data-preview-fullscreen": "true" } : {},
		});
		const monitor = new MockElement("div", { attrs: { "data-source-monitor": "" }, tabIndex: -1 });
		const expand = new MockElement("button", { attrs: { "data-source-expand": "" } });
		const back = new MockElement("button", { attrs: { "data-source-back": "" } });
		const inHandle = new MockElement("div", { attrs: { role: "slider", "data-source-handle": "in" }, tabIndex: 0 });
		const outHandle = new MockElement("div", { attrs: { role: "slider", "data-source-handle": "out" }, tabIndex: 0 });
		const scrub = new MockElement("div", { attrs: { role: "slider", "data-source-scrub-slider": "" }, tabIndex: 0 });
		const play = new MockElement("button", { attrs: { "data-source-play-free": "" } });
		const playSel = new MockElement("button", { attrs: { "data-source-play-selection": "", disabled: "" } });
		const clear = new MockElement("button", { attrs: { "data-source-clear": "", disabled: "" } });
		const markIn = new MockElement("button", { attrs: { "data-source-mark": "in" } });
		const markOut = new MockElement("button", { attrs: { "data-source-mark": "out" } });
		const more = new MockElement("button", { attrs: { "data-source-more": "" } });
		const insert = new MockElement("button", { attrs: { "data-source-insert": "" } });
		monitor.append(expand, back, inHandle, outHandle, scrub, play, playSel, clear, markIn, markOut, more, insert);
		previewRoot.append(monitor);
		return { previewRoot, monitor, expand, back, inHandle, outHandle, scrub, play, playSel, clear, markIn, markOut, more, insert };
	}

	test("Tab walks Play -> In -> Out -> More -> Insert inside docked Source Monitor instead of jumping to Inspector", () => {
		const src = buildSourceMonitor(false);
		docRoot!.append(src.previewRoot);

		// Play, In, Out, More all stay in Source Monitor on forward Tab
		for (const control of [src.expand, src.back, src.inHandle, src.outHandle, src.scrub, src.play, src.markIn, src.markOut, src.more]) {
			control.focus();
			const ev = makeTabEvent(false);
			expect(tabStaysInPanelControls(ev)).toBe(true);
			expect(ev.defaultPrevented).toBe(false);
		}

		// From the last control (Insert), Tab leaves Source Monitor so focus-next-panel advances to Inspector
		src.insert.focus();
		const leaveFwd = makeTabEvent(false);
		expect(tabStaysInPanelControls(leaveFwd)).toBe(false);

		// Reverse Shift+Tab from Insert walks back through More, Out, In, Play, ..., Back
		for (const control of [src.insert, src.more, src.markOut, src.markIn, src.play, src.scrub, src.outHandle, src.inHandle, src.back]) {
			control.focus();
			const ev = makeTabEvent(true);
			expect(tabStaysInPanelControls(ev)).toBe(true);
			expect(ev.defaultPrevented).toBe(false);
		}

		// From the first control (Expand), Shift+Tab leaves Source Monitor so focus-previous-panel returns to Media
		src.expand.focus();
		const leaveBack = makeTabEvent(true);
		expect(tabStaysInPanelControls(leaveBack)).toBe(false);
	});

	test("Source Monitor root focused after click enters controls on Tab and leaves backward on Shift+Tab", () => {
		const src = buildSourceMonitor(false);
		docRoot!.append(src.previewRoot);

		src.monitor.focus();
		const fwd = makeTabEvent(false);
		expect(tabStaysInPanelControls(fwd)).toBe(true);
		expect(fwd.defaultPrevented).toBe(false);

		const back = makeTabEvent(true);
		expect(tabStaysInPanelControls(back)).toBe(false);
	});

	test("Fullscreen Source Monitor wraps Tab/Shift+Tab instead of jumping to occluded background panels", () => {
		const src = buildSourceMonitor(true);
		docRoot!.append(src.previewRoot);

		expect(isWrappedTabContainerElement(src.insert as unknown as Element)).toBe(true);

		src.insert.focus();
		const fwdEdge = makeTabEvent(false);
		expect(tabStaysInPanelControls(fwdEdge)).toBe(true);
		expect(fwdEdge.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(src.expand);

		src.expand.focus();
		const backEdge = makeTabEvent(true);
		expect(tabStaysInPanelControls(backEdge)).toBe(true);
		expect(backEdge.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(src.insert);
	});

	test("Docked Source Monitor is not treated as a wrapped overlay container", () => {
		const src = buildSourceMonitor(false);
		docRoot!.append(src.previewRoot);
		expect(isWrappedTabContainerElement(src.play as unknown as Element)).toBe(false);
		expect(isWrappedTabContainerElement(src.insert as unknown as Element)).toBe(false);
	});
});

describe("Docked AI ToolLayout walks controls and leaves to next panel at boundaries", () => {
	test("Docked Voice-over form walks textarea -> reset -> create, then leaves on Tab from last control", () => {
		const media = new MockElement("div", { attrs: { "data-panel": "", "data-assets-panel": "" } });
		const layout = new MockElement("div", { attrs: { "data-tool-layout": "narrow" } });
		const textarea = new MockElement("textarea");
		const resetBtn = new MockElement("button");
		const createBtn = new MockElement("button");
		layout.append(textarea, resetBtn, createBtn);
		media.append(layout);
		const player = new MockElement("div", { attrs: { "data-panel": "" } });
		docRoot!.append(media, player);

		expect(isWrappedTabContainerElement(resetBtn as unknown as Element)).toBe(false);

		resetBtn.focus();
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(true);
		expect(tabStaysInPanelControls(makeTabEvent(true))).toBe(true);

		createBtn.focus();
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		focusPanel(1);
		expect(document.activeElement as unknown).toBe(player);
	});
});

describe("Main editor panel-to-panel Tab switching remains intact", () => {
	test("Media -> Player -> Inspector -> Timeline cycles cleanly outside ToolWindow and Source Monitor", () => {
		const media = new MockElement("div", { attrs: { "data-panel": "", "data-assets-panel": "" } });
		const tile = new MockElement("div", { attrs: { "data-asset-tile": "" }, tabIndex: -1 });
		media.append(tile);

		const player = new MockElement("div", { attrs: { "data-panel": "" } });
		const inspector = new MockElement("div", { attrs: { "data-panel": "" } });
		const timeline = new MockElement("div", { attrs: { "data-panel": "" } });
		docRoot!.append(media, player, inspector, timeline);

		tile.focus();
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		focusPanel(1);
		expect(document.activeElement as unknown).toBe(player);

		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		focusPanel(1);
		expect(document.activeElement as unknown).toBe(inspector);

		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		focusPanel(1);
		expect(document.activeElement as unknown).toBe(timeline);

		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		focusPanel(1);
		expect(document.activeElement as unknown).toBe(tile);

		// Reverse cycle
		expect(tabStaysInPanelControls(makeTabEvent(true))).toBe(false);
		focusPanel(-1);
		expect(document.activeElement as unknown).toBe(timeline);
	});

	test("Inspector tab and timeline track selects keep their existing Tab behavior", () => {
		const inspector = new MockElement("div", { attrs: { "data-panel": "" } });
		const tab = new MockElement("div", { attrs: { "data-inspector-tab": "" } });
		const firstCtrl = new MockElement("button");
		const lastCtrl = new MockElement("button");
		tab.append(firstCtrl, lastCtrl);
		inspector.append(tab);

		const tracksScroll = new MockElement("div", { attrs: { "data-timeline-tracks-scroll": "" } });
		const track1 = new MockElement("button", { attrs: { "data-timeline-track-select": "" } });
		const track2 = new MockElement("button", { attrs: { "data-timeline-track-select": "" } });
		tracksScroll.append(track1, track2);
		docRoot!.append(inspector, tracksScroll);

		firstCtrl.focus();
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(true);
		expect(tabStaysInPanelControls(makeTabEvent(true))).toBe(false);
		lastCtrl.focus();
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
		expect(tabStaysInPanelControls(makeTabEvent(true))).toBe(true);

		track1.focus();
		const trackEv = makeTabEvent(false);
		expect(tabStaysInPanelControls(trackEv)).toBe(true);
		expect(trackEv.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(track2);
		expect(tabStaysInPanelControls(makeTabEvent(false))).toBe(false);
	});
});

test("Tab wraps in the node canvas dialog, leaving the editor underneath alone", () => {
	const board = new MockElement("div", { attrs: { "data-node-canvas-root": "", role: "dialog" }, tabIndex: -1 });
	const back = new MockElement("button");
	const field = new MockElement("textarea");
	board.append(back, field);
	docRoot!.append(new MockElement("input"), board, new MockElement("button"));
	board.focus();
	for (const [backwards, expected] of [[false, back], [true, field], [false, back]] as const) {
		const event = makeTabEvent(backwards);
		expect(tabStaysInPanelControls(event)).toBe(true);
		expect(event.defaultPrevented).toBe(true);
		expect(document.activeElement as unknown).toBe(expected);
	}
});

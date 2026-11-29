// A second display's window is a document of its own: the page's DOM translator (src/i18n/dom.ts) watches only the
// editor's. The same rule here, for that document: a text node or a title / aria-label / placeholder whose text is a
// dictionary key is shown in the interface language; never inside fields or [data-no-translate].
import { translateText } from "@/i18n/lookup";

const ATTRS = ["title", "aria-label", "placeholder", "alt"];
const SKIP = "input, textarea, select, script, style, code, pre, [contenteditable=''], [contenteditable='true'], [data-no-translate]";

function textNode(node: Text) {
	if (!node.parentElement || node.parentElement.closest(SKIP)) return;
	const out = translateText(node.data);
	if (out !== null && out !== node.data) node.data = out;
}
function attributes(el: Element) {
	if (el.closest("[data-no-translate]")) return;
	for (const attr of ATTRS) {
		const value = el.getAttribute(attr);
		if (!value) continue;
		const out = translateText(value);
		if (out !== null && out !== value) el.setAttribute(attr, out);
	}
}
function walk(root: Node) {
	if (root.nodeType === 3) return textNode(root as Text);
	if (root.nodeType !== 1) return;
	const el = root as Element;
	if (el.closest(SKIP)) return;
	attributes(el);
	const walker = el.ownerDocument.createTreeWalker(el, 0x4 | 0x1);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (n.nodeType === 3) textNode(n as Text);
		else attributes(n as Element);
	}
}

/** Translates `body` now and as it changes; returns the stop. */
export function translateDocument(body: HTMLElement): () => void {
	walk(body);
	const View = body.ownerDocument.defaultView as (Window & typeof globalThis) | null;
	if (!View) return () => {};
	const observer = new View.MutationObserver((records) => {
		for (const r of records) {
			if (r.type === "characterData") textNode(r.target as Text);
			else if (r.type === "attributes") attributes(r.target as Element);
			else for (const n of r.addedNodes) walk(n);
		}
	});
	observer.observe(body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
	return () => observer.disconnect();
}

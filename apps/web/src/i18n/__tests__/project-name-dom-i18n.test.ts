import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setLanguage, t } from "@/i18n";
import { startDomTranslation, stopDomTranslation } from "@/i18n/dom";

interface FakeText {
	nodeType: 3;
	data: string;
	parentElement: FakeElement | null;
}

interface FakeElement {
	nodeType: 1;
	tagName: string;
	attrs: Record<string, string>;
	parentElement: FakeElement | null;
	children: Array<FakeElement | FakeText>;
	getAttribute: (name: string) => string | null;
	setAttribute: (name: string, value: string) => void;
	matches: (selector: string) => boolean;
	closest: (selector: string) => FakeElement | null;
}

function makeElement(
	tagName: string,
	attrs: Record<string, string> = {},
	children: Array<FakeElement | string> = [],
): FakeElement {
	const el: FakeElement = {
		nodeType: 1,
		tagName: tagName.toUpperCase(),
		attrs: { ...attrs },
		parentElement: null,
		children: [],
		getAttribute(name) {
			return name in this.attrs ? this.attrs[name] : null;
		},
		setAttribute(name, value) {
			this.attrs[name] = value;
		},
		matches(selector) {
			return selector
				.split(",")
				.map((part) => part.trim())
				.some((part) => {
					if (part === "[data-no-translate]") return "data-no-translate" in this.attrs;
					if (part === "[translate='no']") return this.attrs.translate === "no";
					if (part === "[contenteditable='']") return this.attrs.contenteditable === "";
					if (part === "[contenteditable='true']") return this.attrs.contenteditable === "true";
					return part.toUpperCase() === this.tagName;
				});
		},
		closest(selector) {
			let cur: FakeElement | null = this;
			while (cur) {
				if (cur.matches(selector)) return cur;
				cur = cur.parentElement;
			}
			return null;
		},
	};
	for (const child of children) {
		if (typeof child === "string") {
			el.children.push({ nodeType: 3, data: child, parentElement: el });
		} else {
			child.parentElement = el;
			el.children.push(child);
		}
	}
	return el;
}

function flatten(root: FakeElement): Array<FakeElement | FakeText> {
	const out: Array<FakeElement | FakeText> = [];
	const visit = (node: FakeElement) => {
		for (const child of node.children) {
			out.push(child);
			if (child.nodeType === 1) visit(child);
		}
	};
	visit(root);
	return out;
}

function installFakeDom(body: FakeElement) {
	const g = globalThis as Record<string, unknown>;
	const prev = {
		document: g.document,
		Node: g.Node,
		NodeFilter: g.NodeFilter,
		MutationObserver: g.MutationObserver,
	};

	g.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
	g.NodeFilter = { SHOW_TEXT: 4, SHOW_ELEMENT: 1 };
	g.MutationObserver = class {
		observe() {}
		disconnect() {}
	};
	g.document = {
		body,
		createTreeWalker(root: FakeElement) {
			const nodes = flatten(root);
			let idx = 0;
			return {
				nextNode() {
					return idx < nodes.length ? nodes[idx++] : null;
				},
			};
		},
	};

	return () => {
		stopDomTranslation();
		g.document = prev.document;
		g.Node = prev.Node;
		g.NodeFilter = prev.NodeFilter;
		g.MutationObserver = prev.MutationObserver;
	};
}

afterEach(() => {
	stopDomTranslation();
	setLanguage("en");
});

describe("UX-10: keep user-authored project names unchanged across languages and list/grid layouts", () => {
	test("DOM translator skips data-no-translate and translate=no project headings/titles while still translating transport Play and surrounding UI", () => {
		setLanguage("ru");
		const names = ["Play", "Cut", "Мой Mix 2026"] as const;

		// Build Grid + List headings (protected) + transport Play button + checkbox aria-labels
		const gridHeadings = names.map((name) =>
			makeElement("h3", { title: name, translate: "no", "data-no-translate": "" }, [name]),
		);
		const listHeadings = names.map((name) =>
			makeElement("h3", { title: name, translate: "no", "data-no-translate": "" }, [name]),
		);
		// Also test translate="no" alone (without data-no-translate)
		const translateNoOnly = makeElement("h3", { title: "Cut", translate: "no" }, ["Cut"]);
		// Transport Play button (must still translate to Russian!)
		const playTransport = makeElement("button", { title: "Play", "aria-label": "Play" }, ["Play"]);
		// Selection checkbox with separately translated action + exact project name
		const selectCheckbox = makeElement("button", {
			"aria-label": `${t("Select")} Play`,
			"data-no-translate": "",
		});

		const body = makeElement("body", {}, [
			...gridHeadings,
			...listHeadings,
			translateNoOnly,
			playTransport,
			selectCheckbox,
		]);

		const cleanup = installFakeDom(body);
		try {
			startDomTranslation();

			// All three project names and native titles remain byte-identical in both views
			names.forEach((name, i) => {
				expect((gridHeadings[i].children[0] as FakeText).data).toBe(name);
				expect(gridHeadings[i].getAttribute("title")).toBe(name);
				expect((listHeadings[i].children[0] as FakeText).data).toBe(name);
				expect(listHeadings[i].getAttribute("title")).toBe(name);
			});

			// translate="no" alone is also respected by dom.ts
			expect((translateNoOnly.children[0] as FakeText).data).toBe("Cut");
			expect(translateNoOnly.getAttribute("title")).toBe("Cut");

			// Transport Play still translates in Russian!
			expect((playTransport.children[0] as FakeText).data).toBe("Воспроизвести");
			expect(playTransport.getAttribute("title")).toBe("Воспроизвести");
			expect(playTransport.getAttribute("aria-label")).toBe("Воспроизвести");

			// Selection checkbox keeps translated action + exact original title
			expect(selectCheckbox.getAttribute("aria-label")).toBe("Выделить Play");

			// Switching back to English restores Play while leaving project names byte-identical
			stopDomTranslation();
			expect((playTransport.children[0] as FakeText).data).toBe("Play");
			names.forEach((name, i) => {
				expect((gridHeadings[i].children[0] as FakeText).data).toBe(name);
				expect((listHeadings[i].children[0] as FakeText).data).toBe(name);
			});
		} finally {
			cleanup();
		}
	});

	test("Projects page uses the shared protected ProjectName component in both Grid and List views", () => {
		const pagePath = resolve(import.meta.dir, "../../app/projects/page.tsx");
		const source = readFileSync(pagePath, "utf8");
		expect(source).toContain('function ProjectName(');
		expect(source).toContain('translate="no" data-no-translate=""');
		const usages = source.match(/<ProjectName\b/g) ?? [];
		// Used in both Grid and List layouts
		expect(usages.length).toBeGreaterThanOrEqual(2);
		// Accessible checkbox label translates the action separately and appends exact project.name
		expect(source).toContain('aria-label={`${t("Select")} ${project.name}`}');
	});
});

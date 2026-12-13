import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { prefersReducedMotion, scrollBehavior } from "../scroll";

const hadOriginalWindow = "window" in globalThis;
const originalWindow = globalThis.window;
const hadOriginalDocument = "document" in globalThis;
const originalDocument = globalThis.document;

function stubWindow(matchMedia?: (query: string) => { matches: boolean }) {
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: matchMedia ? { matchMedia } : {},
	});
}

function stubMotionAttr(value: string | null) {
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: value === null
			? undefined
			: { documentElement: { getAttribute: (k: string) => (k === "data-gz-motion" ? value : null) } },
	});
}

afterEach(() => {
	if (hadOriginalWindow) {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: originalWindow,
		});
	} else {
		Reflect.deleteProperty(globalThis, "window");
	}
	if (hadOriginalDocument) {
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: originalDocument,
		});
	} else {
		Reflect.deleteProperty(globalThis, "document");
	}
});

describe("reduced-motion scroll helpers (UIST-111-C04)", () => {
	test("returns false / preferred behavior when window or matchMedia is absent (SSR)", () => {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: undefined,
		});
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");
		expect(scrollBehavior("auto")).toBe("auto");

		stubWindow(undefined);
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");
	});

	test("returns 'auto' when prefers-reduced-motion: reduce matches", () => {
		const queries: string[] = [];
		stubWindow((query) => {
			queries.push(query);
			return { matches: query === "(prefers-reduced-motion: reduce)" };
		});
		expect(prefersReducedMotion()).toBe(true);
		expect(scrollBehavior()).toBe("auto");
		expect(scrollBehavior("smooth")).toBe("auto");
		expect(queries).toContain("(prefers-reduced-motion: reduce)");
	});

	test("returns preferred behavior when prefers-reduced-motion: reduce does not match", () => {
		stubWindow(() => ({ matches: false }));
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");
		expect(scrollBehavior("smooth")).toBe("smooth");
		expect(scrollBehavior("instant")).toBe("instant");
		expect(scrollBehavior("auto")).toBe("auto");
	});

	test("falls back safely when matchMedia throws", () => {
		stubWindow(() => {
			throw new Error("matchMedia unsupported");
		});
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");
	});

	test("D1: honors in-app html[data-gz-motion='reduced'] even when OS matchMedia is false", () => {
		stubWindow(() => ({ matches: false }));
		stubMotionAttr("reduced");
		expect(prefersReducedMotion()).toBe(true);
		expect(scrollBehavior()).toBe("auto");
		expect(scrollBehavior("smooth")).toBe("auto");

		stubMotionAttr("system");
		expect(prefersReducedMotion()).toBe(false);
		expect(scrollBehavior()).toBe("smooth");
	});

	test("owned UI scroll sites delegate to scrollBehavior() instead of hardcoding smooth", () => {
		const files = [
			"../../components/ui/chips.tsx",
			"../../components/editor/panels/properties/reveal.ts",
			"../../cloud/components/point-view.tsx",
			"../../generate/components/generate-view.tsx",
		];
		for (const rel of files) {
			const src = readFileSync(new URL(rel, import.meta.url), "utf8");
			expect(src).toContain("scrollBehavior");
			expect(src).not.toContain('behavior: "smooth"');
		}
	});
});

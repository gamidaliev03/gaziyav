import { expect, test } from "bun:test";
import { mayPreloadEditor, rememberBrief, takeBrief } from "../launch";

test("a brief may start the editor on a capable online device", () => {
	expect(mayPreloadEditor({ onLine: true })).toBe(true);
	expect(mayPreloadEditor({ onLine: true, deviceMemory: 4, connection: { effectiveType: "4g" } })).toBe(true);
});

test("respect the user's data budget and keep lower memory devices idle", () => {
	expect(mayPreloadEditor({ onLine: false })).toBe(false);
	expect(mayPreloadEditor({ onLine: true, deviceMemory: 2 })).toBe(false);
	expect(mayPreloadEditor({ onLine: true, connection: { saveData: true } })).toBe(false);
	for (const effectiveType of ["3g", "2g", "slow-2g"]) {
		expect(mayPreloadEditor({ onLine: true, connection: { effectiveType } })).toBe(false);
	}
});

test("a brief for a deliberate reload is bounded, consumed once and isolated from the active project", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
	const store = new Map([["gzdemo.tab-project", "another-project"]]);
	try {
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: {
				getItem: (key: string) => store.get(key) ?? null,
				setItem: (key: string, value: string) => store.set(key, value),
				removeItem: (key: string) => store.delete(key),
			},
		});
		expect(rememberBrief("с".repeat(800))).toBe(true);
		expect(takeBrief()).toBe("с".repeat(640));
		expect(takeBrief()).toBe("");
		expect([...store.entries()]).toEqual([["gzdemo.tab-project", "another-project"]]);
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			get: () => { throw new Error("disabled"); },
		});
		expect(rememberBrief("мой план")).toBe(false);
		expect(takeBrief()).toBe("");
	} finally {
		if (original) Object.defineProperty(globalThis, "sessionStorage", original);
		else Reflect.deleteProperty(globalThis, "sessionStorage");
	}
});

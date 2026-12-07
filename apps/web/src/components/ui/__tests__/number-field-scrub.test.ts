import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { cancelInteraction } from "@/editor/cancel-interaction";

let beginNumberScrub: typeof import("@/components/ui/number-field").beginNumberScrub;

beforeAll(async () => {
	await installOpenCutWasm();
	// after the wasm is in place: the field's module graph (haptics → editor core) loads it
	({ beginNumberScrub } = await import("@/components/ui/number-field"));
});

// One drag on a number field's icon handle: the value previews and commits on release; Esc (the editor's common
// cancel) puts the value it started from back with no commit. A stand-in document is enough for the listeners.
const listeners = new Map<string, Set<(event: unknown) => void>>();
const fakeDocument = {
	addEventListener: (type: string, fn: (event: unknown) => void) => {
		const set = listeners.get(type) ?? new Set();
		set.add(fn);
		listeners.set(type, set);
	},
	removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	pointerLockElement: null as unknown,
	exitPointerLock: () => {},
};
const fakeTarget = { requestPointerLock: () => Promise.resolve() } as unknown as HTMLElement;
const global = globalThis as unknown as { document?: unknown };
const hadDocument = "document" in global;
const oldDocument = global.document;

function fire(type: string, event: Record<string, unknown>) {
	for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
}

function scrub() {
	const log = { values: [] as number[], ends: [] as number[] };
	beginNumberScrub({
		event: { clientX: 100 },
		startValue: 50,
		target: fakeTarget,
		dragSensitivity: "default",
		onScrub: (value) => log.values.push(value),
		onScrubEnd: () => log.ends.push(1),
	});
	return log;
}

describe("number field drag scrub", () => {
	beforeEach(() => {
		listeners.clear();
		global.document = fakeDocument;
	});
	afterEach(() => {
		cancelInteraction();
		if (hadDocument) global.document = oldDocument;
		else delete global.document;
	});

	test("Esc restores the start value and commits nothing", () => {
		const log = scrub();
		fire("pointermove", { movementX: 10, clientX: 110 });
		fire("pointermove", { movementX: 10, clientX: 120 });
		expect(log.values).toEqual([60, 70]);

		expect(cancelInteraction()).toBe(true);
		expect(log.values[log.values.length - 1]).toBe(50);
		expect(log.ends).toEqual([]);
		expect(listeners.get("pointermove")?.size ?? 0).toBe(0);
		expect(listeners.get("pointerup")?.size ?? 0).toBe(0);
		fire("pointerup", {});
		expect(log.ends).toEqual([]);
	});

	test("a plain release commits once", () => {
		const log = scrub();
		fire("pointermove", { movementX: 5, clientX: 105 });
		fire("pointerup", {});
		expect(log.values).toEqual([55]);
		expect(log.ends).toEqual([1]);
	});
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

const globals = globalThis as { __gaziyavEmpty?: Record<string, number>; __gaziyavEmptyLoaded?: string; __gaziyavEmptyHeld?: Record<string, number> };
const home = process.env.LIPSYNC_HOME;

beforeEach(() => {
	process.env.STUDIO_TEST = "1";
	delete process.env.LIPSYNC_HOME;
	globals.__gaziyavEmpty = {};
	globals.__gaziyavEmptyHeld = {};
	globals.__gaziyavEmptyLoaded = "";
});

afterEach(() => {
	globals.__gaziyavEmpty = {};
	globals.__gaziyavEmptyHeld = {};
	globals.__gaziyavEmptyLoaded = "";
	if (home === undefined) delete process.env.LIPSYNC_HOME;
	else process.env.LIPSYNC_HOME = home;
});

describe("empty-balance holds after the Modal migration", () => {
	test("current media status exposes only Modal and never a legacy fallback", async () => {
		const empty = await import("../empty");
		const at = Date.now();
		empty.noteEmpty("modal", at);
		empty.noteEmpty("wavespeed", at);
		empty.noteEmpty("own", at);
		expect(empty.emptyNow(at)).toEqual({ modal: at });
		expect(empty.emptySince("modal", at)).toBe(at);
		expect(empty.emptyNow(at + empty.EMPTY_HOLD_MS)).toEqual({});
	});

	test("recheck performs no legacy account-balance request", async () => {
		const empty = await import("../empty");
		await expect(empty.recheckEmpty()).resolves.toBeUndefined();
	});
});

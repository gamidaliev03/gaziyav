import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let takeSlot: typeof import("@/studio/client/actions").takeSlot;
let LIPSYNC_SLOTS: number;

beforeAll(async () => {
	await installOpenCutWasm();
	const actions = await import("@/studio/client/actions");
	takeSlot = actions.takeSlot;
	LIPSYNC_SLOTS = actions.LIPSYNC_SLOTS;
});

const signal = new AbortController().signal;
const noop = () => {};

describe("the lipsync slots", () => {
	test("the limit counts the slots, not the runs: the same key twice waits when the slots are full", async () => {
		const releaseA = await takeSlot("a", noop, signal);
		const releaseB = await takeSlot("b", noop, signal);
		const releaseC = await takeSlot("c", noop, signal);
		let ahead = 0;
		let granted = false;
		const pending = takeSlot("a", (n) => {
			ahead = n;
		}, signal).then((release) => {
			granted = true;
			return release;
		});
		await Promise.resolve();
		await Promise.resolve();
		// the three slots are in use: the fourth one waits, even under a key that already holds one
		expect(granted).toBe(false);
		expect(ahead).toBeGreaterThan(0);
		releaseC();
		const releaseD = await pending;
		expect(granted).toBe(true);
		releaseA();
		releaseB();
		releaseD();
	});

	test("the same key twice takes two slots while there is room", async () => {
		const releaseA = await takeSlot("x", noop, signal);
		const releaseB = await takeSlot("x", noop, signal);
		const releaseC = await takeSlot("y", noop, signal);
		// three slots are in use now (x twice, y once): the next one waits
		let granted = false;
		const pending = takeSlot("z", noop, signal).then((release) => {
			granted = true;
			return release;
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(granted).toBe(false);
		releaseA();
		const releaseD = await pending;
		expect(granted).toBe(true);
		releaseB();
		releaseC();
		releaseD();
		expect(LIPSYNC_SLOTS).toBe(3);
	});
});

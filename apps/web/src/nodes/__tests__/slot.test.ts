// The lipsync slot a node's run takes (studio/client/actions.ts takeSlot counts the KEYS it holds, not the runs: the
// same key taken twice slips past the limit of three). Two nodes with the same settings have the same sig, so every
// run takes a key of its own.

import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let slotKey: typeof import("../run/slot").slotKey;
let takeLipsyncSlot: typeof import("../run/slot").takeLipsyncSlot;
let LIPSYNC_SLOTS: number;

beforeAll(async () => {
	await installOpenCutWasm();
	({ slotKey, takeLipsyncSlot } = await import("../run/slot"));
	({ LIPSYNC_SLOTS } = await import("@/studio/client/actions"));
});

const signal = new AbortController().signal;

describe("the lipsync slot of a node's run", () => {
	test("every run takes a key of its own", () => {
		expect(slotKey("sig")).not.toBe(slotKey("sig"));
		expect(slotKey("sig").startsWith("node:sig:")).toBe(true);
	});

	test("a run with the same settings as a running one does not slip past the limit", async () => {
		const releases: Array<() => void> = [];
		for (let i = 0; i < LIPSYNC_SLOTS; i++) releases.push(await takeLipsyncSlot("same", () => {}, signal));
		let ahead = -1;
		// the same settings as the run that is already in flight: it waits its turn like any other run
		const fourth = takeLipsyncSlot("same", (n) => {
			ahead = n;
		}, signal);
		await Promise.resolve();
		expect(ahead).toBeGreaterThan(0);
		releases.pop()!();
		const release = await fourth;
		release();
		releases.forEach((r) => r());
	});
});

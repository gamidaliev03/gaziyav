import { expect, test } from "bun:test";
import { answerSpend, approveSpend, useSpend } from "../spend";

test("cancelling an unpriced request cannot dismiss a different step or surface a stale prompt later", async () => {
	const a = new AbortController(), b = new AbortController();
	const first = approveSpend("First", null, undefined, true, undefined, a.signal);
	const second = approveSpend("Second", null, undefined, true, undefined, b.signal);
	try {
		await new Promise((r) => setTimeout(r, 1));
		expect(useSpend.getState().ask?.what).toBe("First");
		b.abort();
		expect(useSpend.getState().ask?.what).toBe("First");
		await answerSpend("once");
		expect(await first).toEqual({ usd: null });
		expect(await second).toBeNull();
		expect(useSpend.getState().ask).toBeNull();
		const c = new AbortController();
		const shown = approveSpend("Third", null, undefined, true, undefined, c.signal);
		await new Promise((r) => setTimeout(r, 1));
		expect(useSpend.getState().ask?.what).toBe("Third");
		c.abort();
		expect(await shown).toBeNull();
		expect(useSpend.getState().ask).toBeNull();
	} finally {
		a.abort(); b.abort();
		if (useSpend.getState().ask) await answerSpend("no");
	}
});

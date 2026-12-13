import { expect, test } from "bun:test";
import { createLease, withoutAction } from "../project-session";

test("one writer per project, including a repeated mount and a retry after the other tab exits", async () => {
	const held = new Set<string>();
	const locks = {
		request: async (
			id: string,
			opts: { ifAvailable: boolean },
			cb: (lock: object | null) => Promise<void>,
		) => {
			expect(opts.ifAvailable).toBe(true);
			const busy = held.has(id);
			held.add(id);
			await cb(busy ? null : {});
		},
	} as unknown as LockManager;
	const first = createLease(locks);
	const second = createLease(locks);
	expect(
		await Promise.all([first("A"), first("A"), second("A"), second("B")]),
	).toEqual([true, true, false, true]);
	held.delete("gzdemo:editing:A");
	expect(await second("A")).toBe(true);
});
test("a reload cannot replay a destructive or generative action", () => {
	expect(
		withoutAction(
			"https://test.invalid/gaziyav/editor/?new&sample&layout=phone&start",
		),
	).toBe("/gaziyav/editor/?layout=phone");
});

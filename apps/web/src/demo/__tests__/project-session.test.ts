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
			"https://test.invalid/gaziyav/editor/?new&sample&layout=phone&start&edit&create=coast",
		),
	).toBe("/gaziyav/editor/?layout=phone");
});

test("without a lock manager neither tab may overwrite the project", async () => {
	const first = createLease(undefined);
	const second = createLease(undefined);
	expect(await Promise.all([first("A"), second("A")])).toEqual([null, null]);
});

test("a denied request is distinct from a busy project and can be retried", async () => {
	let attempt = 0;
	const claim = createLease({
		request(_name: string, _options: object, visit: (lock: object | null) => Promise<void>) {
			attempt++;
			if (attempt === 1) throw new DOMException("Denied", "SecurityError");
			if (attempt === 2) return Promise.reject(new DOMException("Denied", "NotAllowedError"));
			return visit(attempt === 3 ? null : {});
		},
	} as unknown as LockManager);
	expect(await claim("B")).toBeNull();
	expect(await claim("B")).toBeNull();
	expect(await claim("B")).toBe(false);
	expect(await claim("B")).toBe(true);
});

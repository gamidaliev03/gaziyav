import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { GenerationConnection } from "@/ai/generation-backend";
import { listAllowances, reserveAllowance, type SpendAllowance } from "@/cloud/allowance";
import type { Preflight } from "../api";
import { lipsyncAllowanceScope, reserveLipsyncAllowance } from "../lipsync-consent";

const backend = "modal";
const account = "a".repeat(64);
const connection = { backend, account: "b".repeat(64) } satisfies GenerationConnection;
const scope = { backend, account } as const;
const swappedKey = { ...connection, account: "c".repeat(64) };
const swappedService = { ...connection, backend: "wavespeed" } as const;
const approval = { scope, usd: 0.4, connection };
const out: Preflight = {
	checks: [], seconds: 4.5, typical: "",
	connection,
	spend: { current: { account, usd: 0.4 }, fresh: { account, usd: 0.9 } },
};

function memoryIndexedDB() {
	const grants = new Map<string, SpendAllowance>();
	const db = {
		close() {},
		transaction() {
			const tx = { oncomplete: () => {}, objectStore: () => ({
				get: (key: string) => read(grants.get(key)),
				getAll: () => read([...grants.values()]),
				put: (grant: SpendAllowance, key: string) => grants.set(key, grant),
			}) };
			function read<T>(result: T) {
				const req = { result, onsuccess() {} };
				queueMicrotask(() => {
					req.onsuccess();
					tx.oncomplete();
				});
				return req;
			}
			return tx;
		},
	};
	return {
		open() {
			const req = { result: db, onsuccess() {} };
			queueMicrotask(() => req.onsuccess());
			return req;
		},
	};
}

function server(...views: GenerationConnection[]) {
	const fetch = spyOn(globalThis, "fetch");
	let count = 0;
	const reply = async (uri: Parameters<typeof globalThis.fetch>[0]) => {
		expect(uri).toBe("/api/cloud/status?check=0");
		return Response.json(views[count++] ?? views.at(-1));
	};
	fetch.mockImplementation(Object.assign(reply, { preconnect: realFetch.preconnect }));
	return fetch;
}

const realDb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
const realFetch = globalThis.fetch;
beforeEach(() => Object.defineProperty(globalThis, "indexedDB", { value: memoryIndexedDB(), configurable: true }));
afterEach(() => {
	if (realDb) Object.defineProperty(globalThis, "indexedDB", realDb);
	else Reflect.deleteProperty(globalThis, "indexedDB");
	globalThis.fetch = realFetch;
});

test("only the exact single-service ceiling for this variant exposes a remember option", () => {
	expect(lipsyncAllowanceScope(out, backend, "current", 0.4, true)).toEqual(scope);
	expect(lipsyncAllowanceScope(out, backend, "fresh", 0.9, true)).toEqual(scope);
	expect(lipsyncAllowanceScope(out, backend, "fresh", 0.4, true)).toBeUndefined();
	expect(lipsyncAllowanceScope(out, backend, "sample", 0.4, true)).toBeUndefined();
	expect(lipsyncAllowanceScope(out, backend, "current", 0.4, false)).toBeUndefined();
	expect(lipsyncAllowanceScope(out, "wavespeed", "current", 0.4, true)).toBeUndefined();
	expect(lipsyncAllowanceScope({ ...out, spend: undefined, estimated: true }, backend, "current", 0.4, true)).toBeUndefined();
	expect(lipsyncAllowanceScope({ ...out, connection: { backend, account: null } }, backend, "current", 0.4, true)).toBeUndefined();
});

test("an explicit allowance reserves this ceiling and the next press debits that same account", async () => {
	server(connection);
	const first = await reserveLipsyncAllowance(approval, () => true, { total: 1, previous: null });
	expect(first.grant).toMatchObject({ account, left: 0.6 });
	expect((await reserveLipsyncAllowance(approval, () => true)).grant?.left).toBe(0.2);
	expect(await reserveLipsyncAllowance(approval, () => true)).toMatchObject({ approved: false, grant: { left: 0.2 } });
});

test("cancellation before approval performs no status read and leaves a previous grant unchanged", async () => {
	await reserveAllowance(scope, 0.25, { total: 1, previous: null });
	const read = server(connection);
	expect(await reserveLipsyncAllowance(approval, () => false)).toEqual({ approved: false, stale: true });
	expect(read).not.toHaveBeenCalled();
	read.mockRestore();
	expect(await listAllowances()).toEqual([expect.objectContaining({ left: 0.75 })]);
});

test("a provider change or key rotation cannot spend against the previous pairing", async () => {
	await reserveAllowance(scope, 0.25, { total: 1, previous: null });
	for (const actual of [swappedKey, swappedService]) {
		const read = server(actual);
		expect(await reserveLipsyncAllowance(approval, () => true)).toEqual({ approved: false, stale: true });
		read.mockRestore();
	}
	expect(await listAllowances()).toEqual([expect.objectContaining({ left: 0.75 })]);
});

test("a pairing change while the debit commits releases exactly that reservation", async () => {
	await reserveAllowance(scope, 0.25, { total: 1, previous: null });
	const read = server(connection, swappedKey);
	expect(await reserveLipsyncAllowance(approval, () => true)).toEqual({ approved: false, stale: true });
	read.mockRestore();
	expect(await listAllowances()).toEqual([expect.objectContaining({ left: 0.75 })]);
});

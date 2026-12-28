import { expect, test } from "bun:test";
import { forgetKey, onKeyChange, readKey, saveKey } from "../key";

function storage() {
	const values = new Map<string,string>();
	return { getItem: (k: string) => values.get(k) ?? null,
		setItem: (k: string, v: string) => { values.set(k, v); },
		removeItem: (k: string) => { values.delete(k); } };
}

test("BYOK never reports a successful save when persistence is unavailable or dropped", () => {
	let notices = 0;
	const off = onKeyChange(() => { notices++; });
	try {
		expect(saveKey("test-candidate", null)).toBe(false);
		expect(saveKey("test-candidate", { ...storage(), setItem: () => {} })).toBe(false);
		expect(notices).toBe(0);
	} finally { off(); }
});

test("a failed disconnect leaves the original fixture credential and reports failure; a real removal notifies once", () => {
	const kv = storage();
	expect(saveKey("example-key-fixture", kv)).toBe(true);
	let notices = 0;
	const off = onKeyChange(() => { notices++; });
	try {
		expect(forgetKey({ ...kv, removeItem: () => {} })).toBe(false);
		expect(forgetKey({ ...kv, removeItem: () => { throw new Error("denied"); } })).toBe(false);
		expect(readKey(kv)).toBe("example-key-fixture");
		expect(notices).toBe(0);
		expect(forgetKey(kv)).toBe(true);
		expect(readKey(kv)).toBeNull();
		expect(notices).toBe(1);
	} finally { off(); }
});

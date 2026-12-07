// Migration shim for the retired browser-key panel. Modal credentials belong only to the server-side proxy. Reading
// or writing through the old API removes the legacy localStorage value and never retains or returns the secret.

export const KEY_SLOT = "gz-web-lipsync-key";

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): KV | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

export function forgetKey(kv: KV | null = store()): void {
	try {
		kv?.removeItem(KEY_SLOT);
	} catch {}
}

/** Old keys are deleted on migration; the browser no longer has a readable credential. */
export function readKey(kv: KV | null = store()): string | null {
	forgetKey(kv);
	return null;
}

/** Kept only so an older caller cannot accidentally persist a newly pasted secret. */
export function saveKey(_key: string, kv: KV | null = store()): boolean {
	forgetKey(kv);
	return false;
}

export const keyHint = (_key: string | null): string | null => null;

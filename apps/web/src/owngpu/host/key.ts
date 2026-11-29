// The Vast.ai key, the same way as WaveSpeed's (wavespeed/server.ts): the shell keeps it sealed
// (GaziyavShell/modules/provider-keys.js, service «vast») and hands it to this process as a message — never in the
// environment, never in a file in clear, never to the page, never in a log. The page only ever sees «…ab12».
import { type Invite, isInvite, parseInvite } from "./invite";

type Port = { on: (e: string, f: (m: unknown) => void) => void; postMessage: (m: unknown) => void };
type Holder = { __gzVastKey?: string | null; __gzVastListening?: boolean; __gzVastKeyChanged?: Array<() => void> };
const g = globalThis as Holder;

export function listenForVastKey(): void {
	const port = (process as unknown as { parentPort?: Port }).parentPort;
	if (!port || g.__gzVastListening) return;
	g.__gzVastListening = true;
	port.on("message", (m) => {
		const d = ((m as { data?: unknown })?.data ?? m) as { type?: string; provider?: string; key?: unknown };
		if (d?.type === "provider-key" && d.provider === "vast") {
			const next = typeof d.key === "string" && d.key.trim() ? d.key.trim() : null;
			const changed = next !== g.__gzVastKey;
			g.__gzVastKey = next;
			if (changed) for (const f of g.__gzVastKeyChanged ?? []) f();
		}
	});
	port.postMessage({ type: "provider-key-request", provider: "vast" });
}

export function vastKey(): string | null {
	listenForVastKey();
	return g.__gzVastKey || null;
}

/**
 * The same field takes a Vast.ai key or the invite line of «My machine» (§14.2), told apart by shape: the key for the
 * Vast.ai API is only a key that is not an invite.
 */
export function vastApiKey(): string | null {
	const k = vastKey();
	return k && !isInvite(k) ? k : null;
}

/** The invite line in the field, read (null: none, or a line cut when copied). */
export function myInvite(): Invite | null {
	return parseInvite(vastKey());
}

export const vastHint = (): string | null => {
	const k = vastKey();
	if (k && isInvite(k)) return "My machine";
	return k ? `…${k.slice(-4)}` : null;
};

/** Called when the key arrives or changes (the sweep waits for the first key). */
export function onVastKey(f: () => void): void {
	(g.__gzVastKeyChanged ??= []).push(f);
}

/** Unit tests only: a key without the shell. */
export function setVastKeyForTest(key: string | null): void {
	g.__gzVastKey = key;
	for (const f of g.__gzVastKeyChanged ?? []) f();
}

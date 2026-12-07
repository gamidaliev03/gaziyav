// The lipsync slot a node's run takes. studio/client/actions.ts takeSlot counts the KEYS it holds, not the runs:
// the same key taken twice slips past the limit of three (the second run finds its key already held and goes straight
// in). Two nodes with the same settings have the same sig, so the key has to be the run's own.

import { takeSlot } from "@/studio/client/actions";

let seq = 0;

/** The slot key of one lipsync run: its own, so the limit of three concurrent lipsyncs is kept. */
export function slotKey(sig: string): string {
	return `node:${sig}:${++seq}`;
}

/** The slot of a node's lipsync run: it waits in the same queue as the panel's runs. */
export function takeLipsyncSlot(sig: string, onWait: (ahead: number) => void, signal: AbortSignal): Promise<() => void> {
	return takeSlot(slotKey(sig), onWait, signal);
}

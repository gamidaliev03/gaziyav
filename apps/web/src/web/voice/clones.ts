// Uploaded voice-sample handles shared by AI → Voice and lipsync voice-over. Modal reads the sample during each TTS
// request; no embedding is trained or downloaded. Legacy hosted embedding URLs are ignored and the sample is reuploaded.
import type { Park } from "../lipsync/park";
import { isModalFile } from "../models";

export type CloneFamily = "qwen" | "minimax";

interface KeptClone {
	voice: string;
	at: number;
	used: number;
}

const DAYS = 6;
const factOf = (family: CloneFamily, hash: string) => `clone:${family}:${hash}`;

/** The clone of this sample, while it lives (no clone fee for it); null when there is none. */
export async function knownClone(park: Park, family: CloneFamily, hash: string, now: number): Promise<string | null> {
	const c = await park.getFact<KeptClone>(factOf(family, hash)).catch(() => undefined);
	return isModalFile(c?.voice) && now - c.used < DAYS * 86_400_000 ? c.voice : null;
}

export async function keepClone(park: Park, family: CloneFamily, hash: string, voice: string, now: number): Promise<void> {
	await park.putFact(factOf(family, hash), { voice, at: now, used: now } satisfies KeptClone);
}

/** A clone spoke now (MiniMax keeps an unused one for seven days). */
export async function touchClone(park: Park, family: CloneFamily, hash: string, now: number): Promise<void> {
	const c = await park.getFact<KeptClone>(factOf(family, hash)).catch(() => undefined);
	if (c) await park.putFact(factOf(family, hash), { ...c, used: now });
}

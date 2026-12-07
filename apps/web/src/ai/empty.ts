// A paid service that refuses a job for an empty balance is remembered for 15 minutes, so an immediate automatic retry
// cannot repeatedly fail after an estimate said it would fit. Only a refusal heard during this app run holds new work;
// the persisted mark survives for Settings, and an accepted job or a replaced key clears it. Modal has no prepaid-balance
// recheck here: its hold expires, then an explicit retry tests the real job route.
import fs from "node:fs";
import path from "node:path";
import type { AiApi } from "@/fal/video";
import { supportDir } from "@/platform/paths";

export const EMPTY_HOLD_MS = 15 * 60 * 1000;

/** Modal or a non-media search/stock service by its id. Legacy ids remain accepted for old callers. */
export type Payer = AiApi | (string & {});

const g = globalThis as { __gaziyavEmpty?: Record<string, number>; __gaziyavEmptyLoaded?: string; __gaziyavEmptyHeld?: Record<string, number> };
/** Refusals heard by THIS run of the app: only these hold paid steps back. */
const held = (): Record<string, number> => (g.__gaziyavEmptyHeld ??= {});

// Kept beside the settings; never in the user's own folder from a test run that didn't give its own home.
const file = (): string | null => {
	if (process.env.STUDIO_TEST === "1" && !process.env.LIPSYNC_HOME) return null;
	try {
		return path.join(process.env.LIPSYNC_HOME || supportDir(), "empty.json");
	} catch {
		return null;
	}
};

const map = (): Record<string, number> => {
	const f = file();
	if (g.__gaziyavEmpty && g.__gaziyavEmptyLoaded === (f ?? "")) return g.__gaziyavEmpty;
	let kept: Record<string, number> = {};
	try {
		if (f) kept = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(f, "utf8")) as Record<string, unknown>).filter(([, v]) => typeof v === "number")) as Record<string, number>;
	} catch {}
	g.__gaziyavEmpty = { ...kept, ...(g.__gaziyavEmpty ?? {}) };
	g.__gaziyavEmptyLoaded = f ?? "";
	return g.__gaziyavEmpty;
};

function save() {
	const f = file();
	if (!f) return;
	try {
		fs.mkdirSync(path.dirname(f), { recursive: true });
		fs.writeFileSync(`${f}.tmp`, JSON.stringify(map()), { mode: 0o600 });
		fs.renameSync(`${f}.tmp`, f);
	} catch {}
}

/** The service refused a paid step (or an upload) for an empty balance, now. */
export function noteEmpty(api: Payer, at = Date.now()) {
	map()[api] = at;
	held()[api] = at;
	save();
}

/** The service accepted a paid job (or got a new key): its empty mark is cleared. */
export function clearEmpty(api: Payer) {
	delete held()[api];
	const m = map();
	if (!(api in m)) return;
	delete m[api];
	save();
}

/** When the service last refused for an empty balance, within the last 15 minutes; null otherwise. */
export function emptySince(api: Payer, now = Date.now()): number | null {
	const at = held()[api];
	return at !== undefined && now - at < EMPTY_HOLD_MS ? at : null;
}

/** Current media status exposes only Modal; legacy media ids are not routed or reported as alternatives. */
export function emptyNow(now = Date.now()): Partial<Record<AiApi, number>> {
	const out: Partial<Record<AiApi, number>> = {};
	const at = emptySince("modal", now);
	if (at !== null) out.modal = at;
	return out;
}

/** Every service marked out of balance, and whether new paid work is held back right now. */
export function emptyView(now = Date.now()): Record<string, { since: number; held: boolean }> {
	return Object.fromEntries(Object.entries(map()).map(([id, at]) => [id, { since: at, held: held()[id] !== undefined && now - (held()[id] as number) < EMPTY_HOLD_MS }]));
}

/**
 * No account-balance probe is made. Modal reports deployment health and usage, not a prepaid balance; the time-limited
 * hold expires by itself and an accepted retry clears it through clearEmpty("modal").
 */
export async function recheckEmpty(): Promise<void> {}

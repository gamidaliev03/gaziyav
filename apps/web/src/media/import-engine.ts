// THE SWITCH of the new import path (engine plans E5 / E6): the import probe (POST /api/studio/probe-path and the
// probe stored on each asset), the new converter (studio/server/convert.ts: remux, HEVC Main 10 copies, every sound
// track, MXF / HDV / DV), the user's file kept behind every copy, and the editing copy made BEHIND an import that is
// shown from the user's file at once (MediaManager.queueEditingCopy).
//
// OFF in 1.0.74: importing and opening media behaves exactly as in 1.0.73 (the 1.0.73 converter is
// studio/server/convert-73.ts). It waits for the engine release, and before it is turned on these must be PROVEN on
// large real files (4K and 8K, long films): the background copy waits while an export runs (MediaManager, unit-tested),
// and an export's peak memory and time are no higher than 1.0.73's on the same files (test/export-quality.mjs on
// HEVC 8/10-bit, H.264, ProRes: 1.0.74 with it on peaked at 2.5 GB against 1.6 GB).
//
// Tests turn it on for themselves only: GZ_TEST_ENGINE_IMPORT=1 in the app's environment, read by the server only
// when STUDIO_TEST=1 (studio/server/import-engine.ts); the page asks the server (GET /api/studio/import-engine).
import { DEMO } from "@/demo/flag";

export const ENGINE_IMPORT = false;

let known: boolean | null = null;
let asking: Promise<boolean> | null = null;

/** Whether the new import path is on (the switch, or a test that turned it on for itself). */
export function engineImportOn(): Promise<boolean> {
	if (DEMO) return Promise.resolve(false);
	if (ENGINE_IMPORT) return Promise.resolve(true);
	if (known !== null) return Promise.resolve(known);
	asking ??= fetch("/api/studio/import-engine")
		.then((r) => (r.ok ? r.json() : null))
		.then((j: { on?: boolean } | null) => (known = j?.on === true))
		.catch(() => (known = false));
	return asking;
}

/** The same, for code that cannot wait (asked once when the page loads; off until the answer). */
export const engineImportOnNow = (): boolean => ENGINE_IMPORT || known === true;

if (typeof window !== "undefined") void engineImportOn();

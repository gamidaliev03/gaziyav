import { ENGINE_IMPORT } from "@/media/import-engine";

/** The new import path on the server (media/import-engine.ts): the switch, or a test's own GZ_TEST_ENGINE_IMPORT=1 under STUDIO_TEST=1. */
export const engineImportServerOn = (): boolean => ENGINE_IMPORT || (process.env.STUDIO_TEST === "1" && process.env.GZ_TEST_ENGINE_IMPORT === "1");

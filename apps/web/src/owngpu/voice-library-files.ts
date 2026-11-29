// Where the own card's library voices' samples are (server only): shipped with the app (public/own-voices) or made on a
// card into this Mac's data (POST /api/own/voice-library/make). Every sample is a short WAV of the voice's own line.
import fs from "node:fs";
import path from "node:path";
import { supportDir } from "@/platform/paths";

export const libraryDir = () => path.join(process.env.LIPSYNC_HOME || supportDir(), "own-voices");

/** The sample file of a library voice, or null when it is not recorded yet. */
export function librarySample(id: string): string | null {
	if (!/^[a-z]{2}(-[a-z0-9]{1,16}){0,3}$/.test(id)) return null;
	for (const dir of [path.join(process.cwd(), "public", "own-voices"), libraryDir()]) {
		const f = path.join(dir, `${id}.wav`);
		if (fs.existsSync(f)) return f;
	}
	return null;
}

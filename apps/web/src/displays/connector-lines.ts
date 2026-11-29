// The displays block of the Claude connector's `status` (server side): what each display is, which mode it has and
// why, what was placed there and in which colours. The shell writes it as it decides
// (GaziyavShell/modules/displays.js → <userData>/Displays/state.json); nothing here asks the window.
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function displaysBlock(): Promise<string> {
	const dir = process.env.STUDIO_SUPPORT_DIR;
	if (!dir) return "";
	try {
		const raw = JSON.parse(await readFile(path.join(dir, "Displays", "state.json"), "utf8")) as { lines?: string[] };
		return Array.isArray(raw.lines) ? raw.lines.join("\n") : "";
	} catch {
		return "";
	}
}

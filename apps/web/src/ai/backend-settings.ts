import fs from "node:fs";
import path from "node:path";
import { studioHome } from "@/studio/server/settings";
import type { GenerationBackend } from "./generation-backend";

const preferenceFile = () => path.join(studioHome(), "generation-backend.json");

export function generationBackend(): GenerationBackend {
	try {
		return JSON.parse(fs.readFileSync(preferenceFile(), "utf8")).backend === "wavespeed" ? "wavespeed" : "modal";
	} catch {
		return "modal";
	}
}

export function saveGenerationBackend(backend: GenerationBackend): void {
	const file = preferenceFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(`${file}.tmp`, JSON.stringify({ backend }), { mode: 0o600 });
	fs.renameSync(`${file}.tmp`, file);
}

/** Keep an explicit selection, including Modal. The first usable WaveSpeed key can select itself on a clean installation. */
export function selectFirstWaveSpeed(): void {
	const file = preferenceFile();
	if (!fs.existsSync(file)) saveGenerationBackend("wavespeed");
}

import fs from "node:fs";
import path from "node:path";
import { studioHome } from "@/studio/server/settings";
import { DEFAULT_GENERATION_BACKEND, type GenerationBackend } from "./generation-backend";

const preferenceFile = () => path.join(studioHome(), "generation-backend.json");

export function generationBackend(): GenerationBackend {
	return DEFAULT_GENERATION_BACKEND;
}

export function saveGenerationBackend(_backend: GenerationBackend): void {
	const file = preferenceFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(`${file}.tmp`, JSON.stringify({ backend: DEFAULT_GENERATION_BACKEND }), { mode: 0o600 });
	fs.renameSync(`${file}.tmp`, file);
}

/** Ensure WaveSpeed is stored as the active backend. */
export function selectFirstWaveSpeed(): void {
	saveGenerationBackend(DEFAULT_GENERATION_BACKEND);
}

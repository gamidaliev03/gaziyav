export type GenerationBackend = "modal" | "wavespeed";

export interface GenerationBackendView {
	backend: GenerationBackend;
	waveSpeedKeyHint: string | null;
}

export const MODAL_BACKEND_VERSION = "1.0.100";

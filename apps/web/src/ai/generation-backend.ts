export type GenerationBackend = "modal" | "wavespeed";

/** The selected service and its current connection, without credentials. */
export type GenerationConnection = { backend: GenerationBackend; account: string | null };

export interface GenerationBackendView {
	backend: GenerationBackend;
	waveSpeedKeyHint: string | null;
}

export const MODAL_BACKEND_VERSION = "1.0.103";

export type GenerationBackend = "modal" | "wavespeed";

/** Active media service since 1.0.121, even before its first connection response. */
export const DEFAULT_GENERATION_BACKEND = "wavespeed" as const;

/** The selected service and its current connection, without credentials. */
export type GenerationConnection = { backend: GenerationBackend; account: string | null };

export interface GenerationBackendView {
	backend: GenerationBackend;
	waveSpeedKeyHint: string | null;
}

export const MODAL_BACKEND_VERSION = "1.0.105";

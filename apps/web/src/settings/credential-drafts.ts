// Memory-only draft store for unsubmitted provider credentials during a mounted Settings session (QA-02).
// Never persisted to app-prefs, localStorage, URL, logs, or telemetry.
import { create } from "zustand";

export interface CredentialDraftsState {
	modalTokenId: string;
	modalTokenSecret: string;
	waveSpeedKey: string;
	setModalTokenId: (value: string) => void;
	setModalTokenSecret: (value: string) => void;
	setWaveSpeedKey: (value: string) => void;
	clearModal: () => void;
	clearWaveSpeed: () => void;
	clearAll: () => void;
}

export const useCredentialDrafts = create<CredentialDraftsState>((set) => ({
	modalTokenId: "",
	modalTokenSecret: "",
	waveSpeedKey: "",
	setModalTokenId: (value) => set({ modalTokenId: value }),
	setModalTokenSecret: (value) => set({ modalTokenSecret: value }),
	setWaveSpeedKey: (value) => set({ waveSpeedKey: value }),
	clearModal: () => set({ modalTokenId: "", modalTokenSecret: "" }),
	clearWaveSpeed: () => set({ waveSpeedKey: "" }),
	clearAll: () => set({ modalTokenId: "", modalTokenSecret: "", waveSpeedKey: "" }),
}));

export function hasUnsavedCredentialDrafts(
	state: Pick<CredentialDraftsState, "modalTokenId" | "modalTokenSecret" | "waveSpeedKey"> = useCredentialDrafts.getState(),
): boolean {
	return Boolean(state.modalTokenId.trim() || state.modalTokenSecret.trim() || state.waveSpeedKey.trim());
}

// Memory-only draft store for unsubmitted provider credentials during a mounted Settings session (QA-02).
// Never persisted to app-prefs, localStorage, URL, logs, or telemetry.
import { create } from "zustand";

export interface CredentialDraftToken {
	session: number;
	revision: number;
}

export interface CredentialDraftsState {
	/** Monotonic Settings session identifier; bumped whenever a session starts or is cleared. */
	session: number;
	/** Monotonic revision for Modal token drafts; bumped on every Modal draft change or clear. */
	modalRevision: number;
	/** Monotonic revision for WaveSpeed key draft; bumped on every WaveSpeed draft change or clear. */
	waveSpeedRevision: number;
	modalTokenId: string;
	modalTokenSecret: string;
	waveSpeedKey: string;
	setModalTokenId: (value: string) => void;
	setModalTokenSecret: (value: string) => void;
	setWaveSpeedKey: (value: string) => void;
	startSession: () => number;
	/**
	 * Clears Modal drafts. When an expected `{ session, revision }` token is provided, clearing is skipped
	 * unless the store is still in that exact session and at that exact Modal draft revision.
	 */
	clearModal: (expected?: CredentialDraftToken) => boolean;
	/**
	 * Clears the WaveSpeed key draft. When an expected `{ session, revision }` token is provided, clearing is
	 * skipped unless the store is still in that exact session and at that exact WaveSpeed draft revision.
	 */
	clearWaveSpeed: (expected?: CredentialDraftToken) => boolean;
	clearAll: () => void;
}

export const useCredentialDrafts = create<CredentialDraftsState>((set, get) => ({
	session: 1,
	modalRevision: 0,
	waveSpeedRevision: 0,
	modalTokenId: "",
	modalTokenSecret: "",
	waveSpeedKey: "",
	setModalTokenId: (value) =>
		set((state) => ({
			modalTokenId: value,
			modalRevision: state.modalRevision + 1,
		})),
	setModalTokenSecret: (value) =>
		set((state) => ({
			modalTokenSecret: value,
			modalRevision: state.modalRevision + 1,
		})),
	setWaveSpeedKey: (value) =>
		set((state) => ({
			waveSpeedKey: value,
			waveSpeedRevision: state.waveSpeedRevision + 1,
		})),
	startSession: () => {
		const nextSession = get().session + 1;
		set((state) => ({
			session: nextSession,
			modalRevision: state.modalRevision + 1,
			waveSpeedRevision: state.waveSpeedRevision + 1,
			modalTokenId: "",
			modalTokenSecret: "",
			waveSpeedKey: "",
		}));
		return nextSession;
	},
	clearModal: (expected) => {
		let cleared = false;
		set((state) => {
			if (expected && (state.session !== expected.session || state.modalRevision !== expected.revision)) {
				return state;
			}
			cleared = true;
			return {
				modalTokenId: "",
				modalTokenSecret: "",
				modalRevision: state.modalRevision + 1,
			};
		});
		return cleared;
	},
	clearWaveSpeed: (expected) => {
		let cleared = false;
		set((state) => {
			if (expected && (state.session !== expected.session || state.waveSpeedRevision !== expected.revision)) {
				return state;
			}
			cleared = true;
			return {
				waveSpeedKey: "",
				waveSpeedRevision: state.waveSpeedRevision + 1,
			};
		});
		return cleared;
	},
	clearAll: () =>
		set((state) => ({
			session: state.session + 1,
			modalRevision: state.modalRevision + 1,
			waveSpeedRevision: state.waveSpeedRevision + 1,
			modalTokenId: "",
			modalTokenSecret: "",
			waveSpeedKey: "",
		})),
}));

export function hasUnsavedCredentialDrafts(
	state: Pick<CredentialDraftsState, "modalTokenId" | "modalTokenSecret" | "waveSpeedKey"> = useCredentialDrafts.getState(),
): boolean {
	return Boolean(state.modalTokenId.trim() || state.modalTokenSecret.trim() || state.waveSpeedKey.trim());
}

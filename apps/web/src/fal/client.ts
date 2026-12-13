// The AI keys on the page: whether WaveSpeed's and kie.ai's are set (Settings keeps them through the app, never the
// page), the models each feature uses and their prices. One store, refreshed when Settings changes something.
import { create } from "zustand";
import { openSettings } from "@/settings/settings-store";
import { DEMO } from "@/demo/flag";
import { useMemo } from "react";
import { apiOf, chosenModel, type FalModel, falModel, type FalTask, liveUnit, modelsFor, price, usd } from "./models";
import { optionsOfService, rowService } from "@/settings/jobs";
import { useServices } from "@/settings/services-store";
import type { AiApi, Keys } from "./video";

export interface FalStatus {
	key: boolean;
	backend?: "modal" | "wavespeed";
	modal?: boolean;
	wavespeed?: boolean;
	hint: string | null;
	choices: Record<FalTask, string>;
	/** Settings' own picks (choices = what runs now, with the open project's picks over them). */
	appChoices?: Record<FalTask, string>;
	models: Array<FalModel & { live?: { usd: number; unit: string } }>;
	spent: {
		total: number | null;
		confirmedTotal?: number | null;
		knownTotal?: number;
		byTask: Record<string, number>;
		tokens?: number;
		health?: "first_use" | "healthy" | "corrupt" | "unreadable" | "write_failed" | "needs_reconciliation";
		needsReconciliation?: boolean;
		warning?: string;
		pendingRecoveryCount?: number;
		unsavedReceiptCount?: number;
	};
	kie: { key: boolean; hint: string | null; spent: { total: number; byTask: Record<string, number> } };
	argo: { key: boolean; hint: string | null; spent: { total: number; byTask: Record<string, number> } };
	/** Providers that refused a paid job for an empty balance in the last 15 min → when (ms). */
	empty?: Partial<Record<AiApi, number>>;
}

interface State {
	status: FalStatus | null;
	refresh: () => Promise<FalStatus | null>;
	choose: (task: FalTask, id: string) => Promise<void>;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`/api/fal/${path}`, { ...init, headers: { "Content-Type": "application/json", "X-Studio": "1", ...(init?.headers ?? {}) } });
	const data = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok) throw new Error(data.error || "The app didn't answer. Try again.");
	return data;
}

export const useFal = create<State>()((set) => ({
	status: null,
	refresh: async () => {
		const status = await api<FalStatus>("status").catch(() => null);
		if (status) set({ status });
		return status;
	},
	choose: async (task, id) => {
		set({ status: await api<FalStatus>("model", { method: "POST", body: JSON.stringify({ task, id }) }) });
	},
}));

export const checkFalKey = () => api<{ ok: boolean; error?: string }>("check", { method: "POST" });
/** fal's balance in dollars, when fal reports one. */
export const falBalance = () => api<{ balance: number | null }>("balance").then((r) => r.balance).catch(() => null);
export const checkArgoKey = () => api<{ ok: boolean; error?: string; available?: number; held?: number }>("argo-check", { method: "POST" });
export const checkKieKey = () => api<{ ok: boolean; error?: string; credits?: number }>("kie-check", { method: "POST" });

/** Which APIs have a key (undefined until the status has come: then every model is on offer). */
// The status's own `key` is WaveSpeed's. `wavespeed` says so by name (the page never learned that key was in:
// `keys.wavespeed` was undefined everywhere); `fal` stays the same flag for the callers that still read it.
export const keysOf = (s: FalStatus | null | undefined): Keys | undefined => s
	? s.backend
		? { backend: s.backend, modal: s.modal, wavespeed: s.wavespeed, kie: s.kie.key, argo: s.argo.key }
		: { wavespeed: s.key, fal: s.key, kie: s.kie.key }
	: undefined;
export function useKeys(): Keys | undefined {
	const status = useFal((s) => s.status);
	return useMemo(() => keysOf(status), [status]);
}
/** Whether any API has a key (null: not read yet). */
export const useAnyKey = (): boolean | null => useFal((s) => (s.status ? s.status.key || s.status.kie.key || s.status.argo.key : null));

/** The model a feature uses now: the user's pick, else the default of an API with a key. Its `api` is where it runs. */
export function falChoice(task: FalTask): FalModel {
	const s = useFal.getState().status;
	return chosenModel(task, s?.choices, keysOf(s));
}
/** The same for a component: follows the status. */
export function useChoice(task: FalTask): FalModel {
	const choices = useFal((s) => s.status?.choices);
	const keys = useKeys();
	return useMemo(() => chosenModel(task, choices, keys), [task, choices, keys]);
}
/** The API the picked model of a task runs on. */
export const useApiOf = (task: FalTask): AiApi => apiOf(useChoice(task));
/** Whether the API the picked model of a task runs on has its key (null: not read yet). */
export function useApiKey(task: FalTask): boolean | null {
	const api = useApiOf(task);
	return useFal((s) => {
		if (!s.status) return null;
		if (api === "kie") return s.status.kie.key;
		if (api === "argo") return s.status.argo.key;
		if (api === "wavespeed") return s.status.wavespeed ?? s.status.key;
		return s.status.modal ?? s.status.key;
	});
}

/** fal's live price for a model when known (Settings shows it), else the catalog's — the same rule the server bills by (fal/server.ts liveUnitPrice). */
export function unitPrice(m: FalModel): number {
	return liveUnit(m, useFal.getState().status?.models.find((x) => x.id === m.id)?.live);
}

/** The speech model a cloned voice (the clip's own, My voices) really speaks with: fal's, whatever voice model is picked. */
export const falTts = (): FalModel => falChoice("tts");
export function useFalTts(): FalModel {
	return useChoice("tts");
}
/** Whether the voice id names a clone (the clip's own voice or one of My voices): it speaks on fal. */
export const isCloneVoice = (voice: string | undefined) => voice === "clone" || !!voice?.startsWith("local:");

/** «≈ $0.20» for a run of `amount` (seconds / characters / pictures). */
export const estimate = (m: FalModel, amount: number) => `≈ ${usd(price(m, amount, unitPrice(m)))}`;

/** Opens Settings at the AI section (the fal key and the models). */
export function openFalSettings() {
	if (DEMO) {
		// the browser edition keeps the fal.ai key in the AI tab's key panel (web/lipsync): its Settings has no AI section
		void import("@/components/editor/panels/assets/assets-panel-store").then(({ useAssetsPanelStore }) => {
			const panel = useAssetsPanelStore.getState();
			panel.setActiveTab("avatar");
			panel.setSection("avatar", "photo");
		});
		return;
	}
	openSettings("ai");
}

/**
 * The service a task runs on now (WISHES 122: the service is chosen per job in Settings → Services, the open project's
 * pick over it): the job row's, else the API of the task's model in use. Claude's connector and the in-app agent read it
 * the way the windows do.
 */
export function jobServiceNow(task: FalTask): string {
	const row = useServices.getState().state?.jobs?.find((r) => r.id === task);
	return row ? rowService(row) : String(apiOf(falChoice(task)));
}

/** The models of a task on its service only, cheapest first (the rows Settings → Services lists; never another service's). */
export function serviceModelsNow(task: FalTask): FalModel[] {
	const row = useServices.getState().state?.jobs?.find((r) => r.id === task);
	const service = jobServiceNow(task);
	const listed = row ? optionsOfService(row.options, service).map((o) => falModel(o.id)).filter((m): m is FalModel => !!m) : [];
	return listed.length ? listed : modelsFor(task, keysOf(useFal.getState().status)).filter((m) => String(apiOf(m)) === service);
}

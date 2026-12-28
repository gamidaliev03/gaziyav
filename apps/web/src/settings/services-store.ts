// Settings → Services on the page: one read of GET /api/services feeds both lists (API keys, Defaults) and the project's
// Services group. Every change answers with the new state.
import { create } from "zustand";
import type { JobRow, KeyRowState, KeyState } from "./jobs";

export interface ServicesState {
	keyRows: KeyRowState[];
	jobs: JobRow[];
	project: { projectId: string; picks: Record<string, string> } | null;
	live: Record<string, string>;
}
export interface CheckLine {
	ok: boolean;
	ru: string;
	en: string;
	state?: KeyState;
}

const HEADERS = { "Content-Type": "application/json", "X-Studio": "1" };

export async function servicesCall<T>(path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
	const signal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
	const r = await fetch(`/api/services${path}`, body === undefined ? { headers: { "X-Studio": "1" }, signal } : { method: "POST", headers: HEADERS, body: JSON.stringify(body), signal });
	const j = (await r.json().catch(() => ({}))) as T & { error?: string };
	if (!r.ok) throw new Error(j.error || "—");
	return j;
}

interface Store {
	state: ServicesState | null;
	loadFailed: boolean;
	load: () => Promise<ServicesState | null>;
	set: (s: ServicesState) => void;
}

let loading: Promise<ServicesState | null> | undefined;
let revision = 0;
export const useServices = create<Store>()((set, get) => ({
	state: null,
	loadFailed: false,
	load: () => {
		if (loading) return loading;
		set({ loadFailed: false });
		const started = revision;
		const request: Promise<ServicesState | null> = servicesCall<ServicesState>("").then(
			(state) => {
				if (started !== revision) return get().state;
				set({ state, loadFailed: false });
				return state;
			},
			() => {
				if (started !== revision) return get().state;
				set({ loadFailed: true });
				return null;
			},
		).finally(() => { if (loading === request) loading = undefined; });
		loading = request;
		return request;
	},
	set: (state) => {
		// A slower earlier GET must not put old project/provider defaults back on screen.
		revision++;
		loading = undefined;
		set({ state, loadFailed: false });
	},
}));

export const checkKey = (service: string) => servicesCall<CheckLine>("/check", { service }).catch((): CheckLine => ({ ok: false, ru: "", en: "", state: "offline" }));

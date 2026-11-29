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
	usd?: number;
}

const HEADERS = { "Content-Type": "application/json", "X-Studio": "1" };

export async function servicesCall<T>(path: string, body?: unknown): Promise<T> {
	const r = await fetch(`/api/services${path}`, body === undefined ? { headers: { "X-Studio": "1" } } : { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
	const j = (await r.json().catch(() => ({}))) as T & { error?: string };
	if (!r.ok) throw new Error(j.error || "—");
	return j;
}

interface Store {
	state: ServicesState | null;
	load: () => Promise<ServicesState | null>;
	set: (s: ServicesState) => void;
}

export const useServices = create<Store>()((set) => ({
	state: null,
	load: async () => {
		const s = await servicesCall<ServicesState>("").catch(() => null);
		if (s) set({ state: s });
		return s;
	},
	set: (state) => set({ state }),
}));

export const checkKey = (service: string) => servicesCall<CheckLine>("/check", { service }).catch((): CheckLine => ({ ok: false, ru: "", en: "", state: "offline" }));
export const balanceOf = (service: string) => servicesCall<{ usd: number | null }>(`/balance?service=${encodeURIComponent(service)}`).then((r) => r.usd).catch(() => null);

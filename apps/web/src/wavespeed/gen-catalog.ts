// Pure catalog for renderers. The WaveSpeed snapshot is a fallback for its live server catalog.
import type { GenerationBackend } from "@/ai/generation-backend";
import type { VideoMode } from "@/fal/video";
import { modalGenModel, modalGenModels } from "@/modal/gen-catalog";
import { wsListPrice, wsNormalize, type WsGenModel, type WsRaw, type WsValues } from "@/wavespeed/schema";
import snapshotJson from "./snapshot.json";

let waveSnapshot: WsGenModel[] | undefined;
export function wsCatalog(backend: GenerationBackend = "modal"): WsGenModel[] {
	if (backend === "modal") return modalGenModels();
	if (!waveSnapshot) {
		const rows = wsSnapshot().models;
		waveSnapshot = wsBuild(rows, rows);
	}
	return waveSnapshot;
}

export const wsGenModel = (id: string | undefined, backend: GenerationBackend = "modal") => id ? wsCatalog(backend).find((model) => model.id === id) : undefined;
export const wsModelsFor = (kind: "image" | "video", mode?: VideoMode, backend: GenerationBackend = "modal") => wsCatalog(backend).filter((model) => model.kind === kind && (!mode || model.mode === mode));

/** Kept for the API's refresh query: the bundled Modal catalog needs no refresh. */
export function refreshWsCatalog(_force = false): Promise<void> {
	return Promise.resolve();
}

/** Kept for callers that used to wait for the first live catalog response. */
export function wsCatalogReady(_waitMs = 6000): Promise<void> {
	return Promise.resolve();
}

export const wsCatalogInfo = () => ({ source: "modal" as const, at: 0, count: modalGenModels().length });

/** A local estimate for this Modal request, or null for an unknown model. Never performs network I/O. */
export function wsQuote(modelId: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<number | null> {
	if (signal?.aborted) return Promise.resolve(null);
	const model = modalGenModel(modelId);
	return Promise.resolve(model ? wsListPrice(model, input as WsValues) : null);
}


// Bundled public schemas, normalized by the same parser as live rows.
export function wsSnapshot(): { at: string; models: WsRaw[] } {
	const json = snapshotJson as unknown as { at?: string; models?: WsRaw[] };
	return { at: String(json.at ?? ""), models: Array.isArray(json.models) ? json.models : [] };
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

export function wsBuild(rows: WsRaw[], snap: WsRaw[] = wsSnapshot().models): WsGenModel[] {
	const known = new Map(snap.map((model) => [model.model_id, model]));
	const ratios: number[] = [];
	for (const row of rows) {
		const old = known.get(row.model_id);
		if (old?.unit === "second" && Number(old.base_price) > 0 && Number(row.base_price) > 0) ratios.push(Number(row.base_price) / Number(old.base_price));
	}
	const middle = ratios.length >= 5 ? median(ratios) : 1;
	const scale = middle > 1e5 ? 1e-6 : 1;
	const perRun = scale === 1 && middle > 2.5 && middle < 20;
	const out: WsGenModel[] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		if (!row || typeof row.model_id !== "string" || seen.has(row.model_id)) continue;
		const old = known.get(row.model_id);
		const model = wsNormalize({ ...row, base_price: typeof row.base_price === "number" ? row.base_price * scale : row.base_price }, old);
		if (!model) continue;
		if (perRun && model.unit === "second" && rows !== snap) {
			const duration = model.fields.find((field) => field.role === "duration");
			model.usd = Math.round((model.usd / (Number(duration?.default) || 5)) * 1e6) / 1e6;
		}
		if (old && !model.usd && Number(old.base_price) > 0) model.usd = Number(old.base_price);
		seen.add(model.id);
		out.push(model);
	}
	return out;
}

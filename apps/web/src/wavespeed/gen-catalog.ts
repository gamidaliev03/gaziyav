// The list of WaveSpeed's picture and video generators the app offers (server side). Live: GET /api/v3/models with the
// user's key, kept on disk beside the settings and read again in the background every few hours and on a new key. With
// no key (and until the first answer): the bundled snapshot of WaveSpeed's public pages (scripts/wavespeed-snapshot.mjs).
// Nothing is filtered by name: every model of the generator types is listed, the uncensored ones too.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { VideoMode } from "@/fal/video";
import { studioHome } from "@/studio/server/settings";
import { type WsGenModel, type WsRaw, WS_GEN_TYPES, wsNormalize } from "./schema";
import snapshotJson from "./snapshot.json";
import { wavespeedKey, wavespeedModels, wavespeedPrice } from "./server";

const TEST = () => process.env.STUDIO_TEST === "1";
/** How long a live list is used before it is read again (the old one stays in use meanwhile). */
const TTL = () => (TEST() && Number(process.env.STUDIO_TEST_WS_CATALOG_TTL)) || 6 * 3600 * 1000;

type Source = "live" | "cache" | "snapshot";
type Loaded = { source: Source; at: number; key: string; models: WsGenModel[]; byId: Map<string, WsGenModel> };
type Holder = { __gaziyavWsCatalog?: Loaded; __gaziyavWsRefresh?: Promise<void> | null; __gaziyavWsKeyChanged?: () => void; __gaziyavWsSnapshot?: { at: string; models: WsRaw[] } };
const g = globalThis as Holder;

/** The bundled snapshot (a megabyte of JSON: this file is the server's alone, the page never imports it). */
export function wsSnapshot(): { at: string; models: WsRaw[] } {
	if (!g.__gaziyavWsSnapshot) {
		const j = snapshotJson as unknown as { at?: string; models?: WsRaw[] };
		g.__gaziyavWsSnapshot = { at: String(j.at ?? ""), models: Array.isArray(j.models) ? j.models : [] };
	}
	return g.__gaziyavWsSnapshot;
}

const cacheFile = () => path.join(studioHome(), "wavespeed-models.json");
/** The key the list was read with, never the key itself. */
const keyMark = () => {
	const k = wavespeedKey();
	return k ? crypto.createHash("sha1").update(k).digest("hex").slice(0, 12) : "";
};

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * The API's rows → the models offered. The API's `base_price` is dollars; whether it is the price of one unit or of a
 * default run is not in its docs, so it is settled against the snapshot (WaveSpeed's own pages) over the models both have:
 * the same number → a unit price; a millionth of it → the pages' integer; about a clip's seconds → a default run.
 */
export function wsBuild(rows: WsRaw[], snap: WsRaw[] = wsSnapshot().models): WsGenModel[] {
	const known = new Map(snap.map((m) => [m.model_id, m]));
	const ratios: number[] = [];
	for (const r of rows) {
		const k = known.get(r.model_id);
		if (k?.unit === "second" && Number(k.base_price) > 0 && Number(r.base_price) > 0) ratios.push(Number(r.base_price) / Number(k.base_price));
	}
	const mid = ratios.length >= 5 ? median(ratios) : 1;
	const scale = mid > 1e5 ? 1e-6 : 1;
	const perRun = scale === 1 && mid > 2.5 && mid < 20;
	const out: WsGenModel[] = [];
	const seen = new Set<string>();
	for (const r of rows) {
		if (!r || typeof r.model_id !== "string" || seen.has(r.model_id)) continue;
		const k = known.get(r.model_id);
		const m = wsNormalize({ ...r, base_price: typeof r.base_price === "number" ? r.base_price * scale : r.base_price }, k);
		if (!m) continue;
		// a default run's price of a per-second model → one second's
		if (perRun && m.unit === "second" && rows !== snap) {
			const d = m.fields.find((f) => f.role === "duration");
			const seconds = Number(d?.default) || 5;
			m.usd = Math.round((m.usd / seconds) * 1e6) / 1e6;
		}
		// the API gave no price: the pages' one
		if (!m.usd && Number(k?.base_price) > 0) m.usd = Number(k?.base_price);
		seen.add(m.id);
		out.push(m);
	}
	return out;
}

function load(source: Source, at: number, rows: WsRaw[]): Loaded {
	const models = wsBuild(rows);
	const loaded: Loaded = { source, at, key: source === "snapshot" ? "" : keyMark(), models, byId: new Map(models.map((m) => [m.id, m])) };
	g.__gaziyavWsCatalog = loaded;
	return loaded;
}

function current(): Loaded {
	const mark = keyMark();
	const have = g.__gaziyavWsCatalog;
	// a list read with another key is not this key's (a key removed: back to the snapshot)
	if (have && (have.source === "snapshot" ? true : have.key === mark)) return have;
	if (mark) {
		try {
			const j = JSON.parse(fs.readFileSync(cacheFile(), "utf8")) as { at?: number; key?: string; models?: WsRaw[] };
			if (j.key === mark && Array.isArray(j.models) && j.models.length) {
				const kept = load("cache", Number(j.at) || 0, j.models);
				if (kept.models.length) return kept;
			}
		} catch {}
	}
	const snap = wsSnapshot();
	return load("snapshot", Date.parse(snap.at) || 0, snap.models);
}

/** Reads the live list now (once at a time); any failure keeps what there is. */
export function refreshWsCatalog(force = false): Promise<void> {
	if (!wavespeedKey()) return Promise.resolve();
	const have = current();
	if (!force && have.source !== "snapshot" && Date.now() - have.at < TTL()) return Promise.resolve();
	if (g.__gaziyavWsRefresh) return g.__gaziyavWsRefresh;
	const mark = keyMark();
	const run = (async () => {
		try {
			const rows = (await wavespeedModels()) as WsRaw[];
			if (keyMark() !== mark) return;
			const generators = rows.filter((r) => r && typeof r.model_id === "string" && WS_GEN_TYPES[String(r.type ?? "").toLowerCase().replace(/_/g, "-")]);
			// an answer without a single generator is not a catalog (a changed API): the list in use stays
			if (!wsBuild(generators).length) return;
			load("live", Date.now(), generators);
			try {
				fs.mkdirSync(studioHome(), { recursive: true });
				fs.writeFileSync(`${cacheFile()}.tmp`, JSON.stringify({ at: Date.now(), key: mark, models: generators }), { mode: 0o600 });
				fs.renameSync(`${cacheFile()}.tmp`, cacheFile());
			} catch {}
		} catch {
			// no connection, a refused key: the cached list or the snapshot stays
		} finally {
			g.__gaziyavWsRefresh = null;
		}
	})();
	g.__gaziyavWsRefresh = run;
	return run;
}

g.__gaziyavWsKeyChanged = () => {
	g.__gaziyavWsCatalog = undefined;
	void refreshWsCatalog(true);
};

/**
 * The list is ready to show: with a key and nothing of its own yet, the first live answer is waited for (a few seconds
 * at most), so the first list a person sees is the key's own; afterwards a stale list is shown and renewed behind it.
 */
export async function wsCatalogReady(waitMs = 6000): Promise<void> {
	if (!wavespeedKey()) return;
	const have = current();
	const fresh = refreshWsCatalog();
	if (have.source === "snapshot") await Promise.race([fresh, new Promise((r) => setTimeout(r, waitMs))]);
}

export const wsCatalog = (): WsGenModel[] => current().models;
export const wsGenModel = (id: string | undefined): WsGenModel | undefined => (id ? current().byId.get(id) : undefined);
export const wsModelsFor = (kind: "image" | "video", mode?: VideoMode): WsGenModel[] => current().models.filter((m) => m.kind === kind && (kind === "image" || !mode || m.mode === mode));
export const wsCatalogInfo = () => {
	const c = current();
	return { source: c.source, at: c.at, count: c.models.length };
};

// ───────────────────────── the price of a request ─────────────────────────

const quotes = new Map<string, { at: number; usd: number | null }>();

/**
 * WaveSpeed's own price of this exact request (what the account pays), or null when it can't say (no key, no
 * connection, a request it can't price). The same request within two minutes is one call.
 */
export async function wsQuote(modelId: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<number | null> {
	if (!wavespeedKey()) return null;
	const key = crypto.createHash("sha1").update(`${keyMark()}\n${modelId}\n${JSON.stringify(input)}`).digest("hex");
	const hit = quotes.get(key);
	if (hit && Date.now() - hit.at < 120_000) return hit.usd;
	const usd = await wavespeedPrice(modelId, input, signal).then((p) => (p ? p.payable : null), () => null);
	if (quotes.size > 400) quotes.clear();
	quotes.set(key, { at: Date.now(), usd });
	return usd;
}

import { createHash } from "node:crypto";
import type { GenerationBackend } from "@/ai/generation-backend";
import { keysReady } from "@/studio/server/providers/services";
import { wsBuild, wsCatalog } from "./gen-catalog";
import type { WsGenModel, WsRaw } from "./schema";
import { wavespeedAccountMark, wavespeedModels, wavespeedPrice } from "./server";

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_CATALOG_MS = 60_000;
const QUOTE_TTL_MS = 30_000;

let live: { key: string; at: number; models: WsGenModel[] } | undefined;
let attempted: { key: string; at: number } | undefined;
let pending: { key: string; request: Promise<void> } | undefined;
const quotes = new Map<string, { at: number; request: Promise<number | null> }>();

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const keyMark = wavespeedAccountMark;

export async function loadGenerationCatalog(backend: GenerationBackend, force = false): Promise<void> {
	if (backend !== "wavespeed") return;
	await keysReady();
	const key = keyMark();
	if (!key || (!force && live?.key === key && Date.now() - live.at < CATALOG_TTL_MS)) return;
	if (pending?.key === key) {
		await pending.request;
		return;
	}
	if (!force && attempted?.key === key && Date.now() - attempted.at < RETRY_CATALOG_MS) return;
	attempted = { key, at: Date.now() };
	const request = wavespeedModels().then((rows) => {
		if (keyMark() !== key) return;
		const models = wsBuild(rows as WsRaw[]);
		if (models.length) live = { key, at: Date.now(), models };
	}).catch(() => {});
	pending = { key, request };
	try {
		await request;
	} finally {
		if (pending?.request === request) pending = undefined;
	}
}

export const generationCatalog = (backend: GenerationBackend): WsGenModel[] =>
	backend === "wavespeed" && live && live.key === keyMark() ? live.models : wsCatalog(backend);

export function generationCatalogInfo(backend: GenerationBackend) {
	const source: "modal" | "live" | "snapshot" = backend === "modal" ? "modal" : live?.key === keyMark() ? "live" : "snapshot";
	return { source, at: source === "live" ? live?.at ?? 0 : 0, count: generationCatalog(backend).length };
}

export function generationQuote(modelId: string, input: Record<string, unknown>, expectedAccount?: string): Promise<number | null> {
	const key = expectedAccount ?? keyMark();
	if (!key) return Promise.resolve(null);
	const requestKey = digest(JSON.stringify([key, modelId, input]));
	const hit = quotes.get(requestKey);
	if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.request;
	const request = wavespeedPrice(modelId, input, undefined, key).then((quote) => quote?.payable ?? null, () => null);
	if (quotes.size >= 200) quotes.clear();
	quotes.set(requestKey, { at: Date.now(), request });
	return request;
}

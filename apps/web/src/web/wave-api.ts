import type { WsMedia, WsRaw, WsValues } from "@/wavespeed/schema";
import { modelPath } from "@/creation/models";

const api = "https://api.wavespeed.ai/api/v3/";
export type Quote = { model: string; input: WsValues; usd: number };
interface Reply {
	id?: string; status?: string; outputs?: string[]; download_url?: string;
	price?: number; discounted_price?: number;
}

export class WaveError extends Error {
	constructor(reason: string, readonly rejected = false, readonly retryAfter = 0) {
		super(reason);
	}
}

function serviceError(status: number, after?: string | null) {
	const reason = status === 401 || status === 403 ? "key" : status === 402 ? "balance"
		: status === 429 ? "limit" : status === 404 ? "missing" : status === 400 || status === 422 ? "input" : "service";
	return new WaveError(reason, [400,401,402,403,404,413,415,422,429].includes(status),
		Math.min(300000, Math.max(0, (Number(after) || 0) * 1000)));
}

// Only the fixed API origin receives a credential. In particular, neither an output
// host nor a redirect can receive it. Nothing here retries a paid submission.
async function request<T = Reply>(path: string, key: string, signal: AbortSignal, body?: FormData | object): Promise<T> {
	signal.throwIfAborted();
	if (!key.trim()) throw new WaveError("key", true);
	const multipart = body instanceof FormData;
	const headers = new Headers({ Authorization: "Bearer " + key.trim() });
	if (body && !multipart) headers.set("Content-Type", "application/json");
	const response = await fetch(api + path, {
		method: body ? "POST" : "GET", headers, credentials: "omit", cache: "no-store",
		redirect: "error", referrerPolicy: "no-referrer",
		body: multipart ? body : JSON.stringify(body),
		signal: AbortSignal.any([signal, AbortSignal.timeout(multipart ? 120000 : 45000)]),
	});
	if (!response.ok) throw serviceError(response.status, response.headers.get("retry-after"));
	const envelope = await response.json();
	if (![0,200].includes(envelope.code)) throw serviceError(Number(envelope.code));
	if (!envelope.data) throw new WaveError("service");
	return envelope.data;
}

export function mediaUrl(value?: string) {
	if (!value || typeof value !== "string") throw new WaveError("result");
	const url = new URL(value);
	if (url.protocol !== "https:" || url.username || url.password) throw new WaveError("result");
	return url.href;
}

export async function listModels(key: string, signal: AbortSignal) {
	const data = await request<WsRaw[] | {models?: WsRaw[]}>("models", key, signal);
	const models = Array.isArray(data) ? data : data.models;
	if (!Array.isArray(models) || !models.length) throw new WaveError("models");
	return models.filter(row => typeof row?.model_id === "string" && modelPath(row.model_id));
}

export async function upload(file: File, key: string, signal: AbortSignal) {
	const body = new FormData();
	const ext = file.name.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? "";
	body.set("file", file, "reference" + ext);
	return mediaUrl((await request("media/upload/binary", key, signal, body)).download_url);
}

export async function quote(model: string, input: WsValues, key: string, signal: AbortSignal): Promise<Quote> {
	if (!modelPath(model)) throw new WaveError("model", true);
	const result = await request("model/price", key, signal, { model_id: model, input });
	const usd = result.discounted_price ?? result.price;
	if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) throw new WaveError("price");
	return { model, input, usd };
}

export const jobId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,180}$/.test(id);

export async function submit(q: Quote, key: string, signal: AbortSignal) {
	if (!modelPath(q.model) || !Number.isFinite(q.usd) || q.usd < 0) throw new WaveError("model", true);
	const { id } = await request(q.model, key, signal, q.input);
	if (!jobId(id)) throw new WaveError("job");
	return id;
}

export async function prediction(id: string, key: string, signal: AbortSignal) {
	if (!jobId(id)) throw new WaveError("job", true);
	const job = await request("predictions/" + id + "/result", key, signal);
	if (job.id !== undefined && job.id !== id) throw new WaveError("job");
	const status = job.status?.toLowerCase() ?? "";
	if (["failed", "cancelled", "canceled", "timeout", "deleted"].includes(status)) throw new WaveError("failed", true);
	return {...job,status};
}

export async function poll(id:string,key:string,signal:AbortSignal) {
	const job=await prediction(id,key,signal);
	return {status:job.status,urls:job.status==="completed" ? (job.outputs??[]).map(mediaUrl):[]};
}

export async function getMedia(link: string, kind: WsMedia, signal: AbortSignal) {
	const target = mediaUrl(link);
	const hostname = new URL(target).hostname;
	if (hostname !== "wavespeed.ai" && !hostname.endsWith(".wavespeed.ai")) throw new WaveError("result");
	const response = await fetch(target, {
		signal: AbortSignal.any([signal,AbortSignal.timeout(180000)]),
		redirect: "error", referrerPolicy: "no-referrer", credentials: "omit", cache: "no-store",
	});
	if (!response.ok || Number(response.headers.get("content-length")) > 256e6) throw new WaveError("result");
	const blob = await response.blob();
	const type = blob.type.split(";")[0].toLowerCase();
	const suffix = new URL(target).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase();
	const known: Record<string,string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
		jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
		mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg" };
	const mime = (type === "application/octet-stream" || !type) && suffix ? known[suffix] : type;
	if (!blob.size || blob.size > 256e6 || !mime?.startsWith(kind + "/")) throw new WaveError("result");
	const ext = Object.keys(known).find(k => known[k] === mime) ?? (mime === "audio/x-wav" ? "wav" : null);
	if (!ext) throw new WaveError("result");
	return new File([blob], "WaveSpeed-" + kind + "." + ext, { type: mime });
}

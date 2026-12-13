import { PAID_QWEN_TTS, PAID_SYNC_2 } from "@/wavespeed/paid-speech";

export const models = {
	image: "wavespeed-ai/z-image/turbo",
	video: "wavespeed-ai/wan-2.2/t2v-480p-ultra-fast",
	wavevoice: PAID_QWEN_TTS,
	lipsync: PAID_SYNC_2,
} as const;
export type WaveTask = keyof typeof models;
type Input = Record<string, string | number>;
export type Quote = { model: typeof models[WaveTask]; input: Input; usd: number };
type Reply = {
	id?: string; status?: string; outputs?: string[]; download_url?: string;
	price?: number; discounted_price?: number;
};
const api = "https://api.wavespeed.ai/api/v3/";

// No shared app key. Never forward credentials to a media host or a redirect.
async function request(path: string, key: string, signal: AbortSignal, body?: FormData | object): Promise<Reply> {
	const multipart = body instanceof FormData;
	const headers = new Headers({ Authorization: "Bearer " + key.trim() });
	if (body && !multipart) headers.set("Content-Type", "application/json");
	const response = await fetch(api + path, {
		method: body ? "POST" : "GET", headers, credentials: "omit", cache: "no-store",
		redirect: "error", referrerPolicy: "no-referrer",
		body: multipart ? body : JSON.stringify(body),
		signal: AbortSignal.any([signal, AbortSignal.timeout(multipart ? 120000 : 45000)]),
	});
	if (response.status === 401 || response.status === 403) throw Error("key");
	if (response.status === 402) throw Error("balance");
	if (!response.ok) throw Error("service");
	const envelope = await response.json();
	if (![0, 200].includes(envelope.code) || !envelope.data) throw Error("service");
	return envelope.data;
}

export function mediaUrl(value?: string) {
	if (!value) throw Error("result");
	const url = new URL(value);
	if (url.protocol !== "https:" || url.username || url.password) throw Error("result");
	return url.href;
}

export async function quote(task: WaveTask, text: string, voice: string, files: File[], key: string, signal: AbortSignal): Promise<Quote> {
	const model = models[task];
	let input: Input;
	if (task === "lipsync") {
		if (files.length !== 2 || files.some((f, i) => !f?.type.startsWith(i ? "audio/" : "video/") || !f.size || f.size > 50e6))
			throw Error("files");
		const urls: string[] = [];
		for (const f of files) {
			const form = new FormData();
			form.set("file", f);
			urls.push(mediaUrl((await request("media/upload/binary", key, signal, form)).download_url));
		}
		input = { video: urls[0], audio: urls[1], sync_mode: "cut_off" };
	} else {
		const prompt = text.trim();
		if (!prompt) throw Error("prompt");
		if (task === "wavevoice") input = { text: prompt, voice, language: "auto" };
		else if (task === "video") input = { prompt, duration: 5, size: "832*480" };
		else input = { prompt, size: "1024*1024" };
	}
	const result = await request("model/price", key, signal, { model_id: model, input });
	const usd = result.discounted_price ?? result.price;
	if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) throw Error("price");
	return { model, input, usd };
}

export async function submit(q: Quote, key: string, signal: AbortSignal) {
	if (!Object.values(models).includes(q.model)) throw Error("model");
	// Paid submissions are never retried, including on a timeout.
	const { id } = await request(q.model, key, signal, q.input);
	if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("job");
	return id;
}

export async function resultUrl(id: string, key: string, signal: AbortSignal) {
	const job = await request("predictions/" + encodeURIComponent(id) + "/result", key, signal);
	if (job.status === "failed" || job.status === "canceled") throw Error("failed");
	return job.status === "completed" ? mediaUrl(job.outputs?.[0]) : null;
}

export async function getMedia(link: string, task: WaveTask, signal: AbortSignal) {
	const response = await fetch(mediaUrl(link), {
		signal, redirect: "error", referrerPolicy: "no-referrer", credentials: "omit", cache: "no-store",
	});
	if (!response.ok || Number(response.headers.get("content-length")) > 256e6) throw Error("result");
	const blob = await response.blob();
	const kind = task === "wavevoice" ? "audio" : task === "image" ? "image" : "video";
	if (!blob.size || blob.size > 256e6 || !blob.type.startsWith(kind + "/")) throw Error("result");
	const ext = blob.type.split("/")[1].split(";")[0].replace("mpeg", "mp3").replace("x-wav", "wav");
	return new File([blob], "WaveSpeed-" + task + "." + ext, { type: blob.type });
}

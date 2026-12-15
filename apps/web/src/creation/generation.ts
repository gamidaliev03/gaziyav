import type { EditorCore } from "@/core";
import type { PointInput } from "@/cloud/client";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import type { WsMedia } from "@/wavespeed/schema";
import * as wave from "@/web/wave-api";
import { resultScope } from "@/web/result-scope";
import { checkShot, shotFields, wireInput, type Route, type Shot } from "./models";
import type { Receipt } from "./receipts";
import type { Recipe } from "./recipe";

export type Update = (operation: string, progress?: number) => void;
type Direct = { route: "direct"; quote: wave.Quote };
type Native = { route: "modal" | "wavespeed"; input: PointInput; account: string };
export type Offer = (Direct | Native) & { usd: number; at: number };

export function checkSession(editor: EditorCore, scope: string, signal: AbortSignal, shot?: Shot) {
	signal.throwIfAborted();
	if (scope !== resultScope(editor)) throw Error("stale");
	if (shot) {
		const pool = editor.media.getAssets();
		for (const ref of Object.values(shot.refs).flat())
			if (ref.assetId && !pool.some(a => a.id === ref.assetId && a.file === ref.file)) throw Error("removed");
	}
}

export async function prepare(shot: Shot, route: Route, key: string, signal: AbortSignal, update: Update, uploaded = new Map<File,string>()): Promise<Offer> {
	if (checkShot(shot)) throw Error("input");
	const links: Record<string,string[]> = {};
	const total = Object.values(shot.refs).flat().length;
	let done = 0;
	for (const f of shot.model.fields) {
		if (!f.media) continue;
		for (const {file} of shot.refs[f.name] ?? []) {
			signal.throwIfAborted();
			update("Uploading references…", done / total);
			let url = uploaded.get(file);
			if (!url) {
				url = route === "direct" ? await wave.upload(file,key,signal)
					: (await (await import("@/cloud/client")).pointUpload(file,file.type.split("/")[0] as WsMedia,undefined,signal)).id;
				uploaded.set(file,url);
			}
			(links[f.name] ??= []).push(url);
			done++;
		}
	}
	signal.throwIfAborted();
	update("Checking price…");
	if (route === "direct") {
		const quote = await wave.quote(shot.model.id, wireInput(shot, links), key, signal);
		return { route, quote, usd: quote.usd, at: Date.now() };
	}
	const { quotePoint } = await import("@/cloud/client");
	if (shot.model.visual?.api !== route) throw Error("model");
	const input: PointInput = {
		backend: route, kind: shot.model.kind, model: shot.model.id, mode: shot.model.visual.mode,
		fields: shotFields(shot), media: links, prompt: shot.prompt, live: true,
	};
	const price = await quotePoint(input,true,signal);
	if (!price.account || (route === "wavespeed" && !price.exact) || (route === "modal" && !price.cost)) throw Error("price");
	return { route, input, account: price.account, usd: price.cost, at: Date.now() };
}

export const offerAge = 120000;
export async function dispatch(offer: Offer, key: string, projectId: string, sceneId: string, signal: AbortSignal, late: (id?: string, prevented?: boolean) => void) {
	signal.throwIfAborted();
	if (Date.now() - offer.at > offerAge) throw new wave.WaveError("expired",true);
	if (offer.route === "direct") return wave.submit(offer.quote,key,signal);
	const { usePoint } = await import("@/cloud/client");
	signal.throwIfAborted();
	const job = await usePoint.getState().start(offer.input,{
		projectId, sceneId, signal, quiet: true, once: true, again: true,
		allowed: offer.usd, approvalAccount: offer.account, confirmModal: offer.route === "modal",
		checkModalApproval: async () => { throw new wave.WaveError("expired",true); },
		onStoppedBeforeReceipt: late,
	});
	return job.id;
}

function delay(ms: number, signal: AbortSignal) {
	signal.throwIfAborted();
	return new Promise<void>((resolve,reject) => {
		const stop = () => { clearTimeout(timer); reject(signal.reason); };
		const timer = setTimeout(() => { signal.removeEventListener("abort",stop); resolve(); },ms);
		signal.addEventListener("abort",stop,{ once:true });
	});
}

export async function saveTake(editor: EditorCore, scope: string, signal: AbortSignal, file: File, kind: WsMedia, creation: Recipe, id?: string) {
	if (id) {
		const prior = editor.media.getAssets().find(a => a.id === id && a.type === kind && a.origin === "result");
		if (prior) return prior;
	}
	checkSession(editor,scope,signal);
	const [asset] = await processMediaAssets({files:[file]});
	if (!asset) throw Error("format");
	let saved: MediaAsset | null = null;
	try {
		checkSession(editor,scope,signal);
		if (asset.type !== kind || (kind !== "image" && !(asset.duration && asset.duration > 0))) throw Error("format");
		saved = await editor.media.addMediaAsset({
			projectId: editor.project.getActiveOrNull()!.metadata.id,
			asset:{ ...asset, id, origin:"result", creation },
		});
		if (!saved) throw Error("storage");
		return saved;
	} finally {
		if (!saved) for (const url of [asset.url,asset.thumbnailUrl]) if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
	}
}

export async function receive({ editor,scope,receipt,key,signal,update,links,creation }: {
	editor: EditorCore; scope: string; receipt: Receipt; key: string; signal: AbortSignal;
	update: Update; links: (urls: string[]) => void; creation: Recipe;
}): Promise<MediaAsset[]> {
	const id = receipt.id;
	if (!id || !wave.jobId(id)) throw Error("job");
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const start = Date.now();
	let misses = 0;
	let pause = 0;
	update("Waiting in the queue…");
	while (Date.now() - start < 45 * 60_000) {
		if (pause) await delay(pause,signal);
		checkSession(editor,scope,signal);
		pause = Math.min(8000, 2000 + Math.floor((Date.now() - start) / 30000) * 1000);
		if (receipt.route !== "direct") {
			const { usePoint, readPointJob, resultToMedia } = await import("@/cloud/client");
			const known = usePoint.getState().jobs.find(j => j.id === id);
			if (known && known.projectId !== projectId) throw Error("stale");
			if (known) await usePoint.getState().poll(id);
			const job = usePoint.getState().jobs.find(j => j.id === id) ??
				{ ...await readPointJob(id,signal), id, projectId, at: receipt.at, prompt: creation.prompt };
			checkSession(editor,scope,signal);
			if (job.state === "failed") throw Error(job.canResume ? "wait" : "failed");
			if (job.state !== "succeeded") { update(job.state === "queued" ? "Waiting in the queue…" : "Generating…"); continue; }
			if (!job.files.length) throw Error("result");
			update("Saving to this project…");
			const assets: MediaAsset[] = [];
			for (let i=0;i<job.files.length;i++) {
				checkSession(editor,scope,signal);
				assets.push(await resultToMedia({ ...job, creation },i));
			}
			return assets;
		}
		let job: Awaited<ReturnType<typeof wave.poll>>;
		try {
			job = await wave.poll(id,key,signal);
			misses = 0;
		} catch (error) {
			signal.throwIfAborted();
			if (error instanceof wave.WaveError && error.message !== "limit" && error.message !== "service") throw error;
			if (++misses >= 5) throw Error("wait");
			pause = Math.max(3000 * misses, error instanceof wave.WaveError ? error.retryAfter : 0);
			update("Reconnecting to the same job…");
			continue;
		}
		checkSession(editor,scope,signal);
		if (job.status !== "completed") {
			update(job.status === "processing" || job.status === "running" ? "Generating…" : "Waiting in the queue…");
			continue;
		}
		if (!job.urls.length) throw Error("result");
		links(job.urls);
		const assets: MediaAsset[] = [];
		for (const [i,url] of job.urls.entries()) {
			checkSession(editor,scope,signal);
			update("Downloading the result…", job.urls.length > 1 ? i / job.urls.length : undefined);
			const mediaId = "gz-take-" + receipt.token + "-" + i;
			const saved = editor.media.getAssets().find(a => a.id === mediaId && a.origin === "result" && a.type === receipt.kind);
			if (saved) { assets.push(saved); continue; }
			const file = await wave.getMedia(url, receipt.kind, signal);
			update("Saving to this project…");
			assets.push(await saveTake(editor,scope,signal,file,receipt.kind,creation,mediaId));
		}
		return assets;
	}
	throw Error("wait");
}

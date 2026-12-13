// Media-only voice/translation/lipsync. Requests stay bound to their source, project and chosen models.
import { assistPost } from "@/assist/scenes";
import { dubLanguage } from "@/assist/languages";
import { approveSpend } from "@/cloud/spend";
import { EditorCore } from "@/core";
import { falChoice } from "@/fal/client";
import { falModel } from "@/fal/models";
import { generate } from "@/generate/run";
import { t } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { estimateSpeechSeconds } from "@/studio/shared/models";
import type { LengthFit } from "@/studio/server/pipeline";
import { transcribeWords } from "@/transcribe/client";
import { chosenModel } from "./actions";
import { followJob, studioApi, uploadOnce } from "./api";
import { importToMedia } from "./editor-bridge";
import { useStudioStore } from "./studio-store";

type Stage = (text: string) => void;
export interface MediaRunOptions {
	modelId?: string;
	voiceModelId?: string;
	signal?: AbortSignal;
	/** Existing callers keep loop. Quote and request always use the same fit. */
	fit?: LengthFit;
	/** A previously approved ceiling is an upper bound, never permission to widen the quote. */
	maxUsd?: number;
}

function mediaRunContext(signal?: AbortSignal) {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error(t("Open a project first."));
	const check = () => {
		signal?.throwIfAborted();
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId) throw new DOMException("Cancelled", "AbortError");
	};
	check();
	return { editor, projectId, check };
}

/** The finished voice is in Media, including a reused take. Explicit approved fields avoid a second approval. */
async function voiceAsset(text: string, speaker: string, lang: string, o: { modelId?: string; maxUsd?: number; expectedAccount?: string; signal?: AbortSignal }, check: () => void): Promise<MediaAsset> {
	check();
	let voice: MediaAsset | undefined;
	const ok = await generate("voice", {
		text, speaker, lang, ...(o.modelId ? { model: o.modelId } : {}),
		...(o.maxUsd != null ? { maxUsd: o.maxUsd } : {}),
		...(o.expectedAccount ? { expectedAccount: o.expectedAccount } : {}),
	}, { signal: o.signal, toMedia: (asset) => { voice = asset; } });
	check();
	if (!ok || !voice) throw new Error("The voice wasn't made");
	return voice;
}

/** Server-priced plan for the exact request. A full source segment does not imply full-length billing:
 * loop follows speech; pad/speed follow the fit rules on the server. Never duplicate that planner here. */
export async function quoteMediaLipsync(o: {
	modelId: string; voiceModelId: string; text: string; speaker: string; lang: string;
	length: number; fit: LengthFit; side?: number; fps?: number; signal?: AbortSignal;
}) {
	const model = falModel(o.modelId);
	const voiceModel = falModel(o.voiceModelId);
	if (!model || !voiceModel || model.api !== voiceModel.api || (model.api !== "modal" && model.api !== "wavespeed")) {
		throw new Error(t("Choose voice and lipsync models on the same service."));
	}
	o.signal?.throwIfAborted();
	const seconds = estimateSpeechSeconds(Array.from(o.text.trim()).length, useStudioStore.getState().server?.settings.speechSpeed ?? 1);
	const [lip, voice] = await Promise.all([
		studioApi.preflight({ model: o.modelId, fit: o.fit, estimate: { seconds, length: o.length, side: o.side, fps: o.fps } }, o.signal),
		studioApi.quoteGenerateVoice({ model: o.voiceModelId, text: o.text, speaker: o.speaker, lang: o.lang }, o.signal),
	]);
	o.signal?.throwIfAborted();
	if (lip.blocking) throw new Error(lip.blocking);
	if (!voice.account || !Number.isFinite(voice.usd) || voice.usd < 0 || voice.estimated) {
		throw new Error(t("Could not verify the voice price for this account."));
	}
	if (!lip.lipsyncAccount || lip.lipsyncAccount !== voice.account || lip.usd == null || !Number.isFinite(lip.usd) || lip.usd < 0 || lip.quoteUnavailable) {
		throw new Error(t("Could not verify the lipsync price for this account."));
	}
	return { voiceUsd: voice.cached ? 0 : voice.usd, lipUsd: lip.cached ? 0 : lip.usd, account: voice.account, backend: model.api, connection: lip.connection };
}

/** A Media clip speaks the words: one scoped approval → voice → exact chosen-model lipsync → Media only. */
export async function lipsyncMediaClip(asset: MediaAsset, o: { text: string; speaker: string; lang: string } & MediaRunOptions, stage: Stage): Promise<MediaAsset> {
	const { editor, projectId, check } = mediaRunContext(o.signal);
	const modelId = o.modelId ?? chosenModel(projectId, asset.duration ?? 0).id;
	const voiceModelId = o.voiceModelId ?? falChoice("tts").id;
	const fit = o.fit ?? "loop";
	const text = o.text.trim();
	const name = `Lipsync · ${asset.name.replace(/\.[^.]+$/, "")}.mp4`;
	stage("Sending the clip");
	const up = await uploadOnce(`media:${asset.id}`, asset.file);
	check();
	const length = Number.isFinite(up.duration) && up.duration > 0 ? up.duration : (asset.duration ?? 0);
	const model = falModel(modelId);
	if (model?.maxSeconds && length > model.maxSeconds + 0.05) {
		throw new Error(t("{model} takes pieces up to {n} s — pick another model", { model: model.title, n: model.maxSeconds }));
	}
	stage("Checking the price…");
	const quote = await quoteMediaLipsync({ modelId, voiceModelId, text, speaker: o.speaker, lang: o.lang, length, fit, signal: o.signal });
	check();
	if (o.maxUsd != null && (!Number.isFinite(o.maxUsd) || o.maxUsd < quote.lipUsd)) {
		throw new Error(t("Could not verify the lipsync price for this account."));
	}
	const total = quote.voiceUsd + quote.lipUsd;
	if (total > 0) {
		const approval = await approveSpend(t("Video translator"), total, text, quote.backend, {
			scope: { backend: quote.backend, account: quote.account },
			description: [falModel(voiceModelId)?.title, model?.title, t("Save to Media library")].filter(Boolean).join(" · "),
		});
		check();
		if (approval?.usd == null || approval.usd < total) throw new DOMException("Cancelled", "AbortError");
	}
	stage("Voicing the words");
	const voice = await voiceAsset(text, o.speaker, o.lang, { modelId: voiceModelId, maxUsd: quote.voiceUsd, expectedAccount: quote.account, signal: o.signal }, check);
	check();
	const { fileId: audioFileId } = await uploadOnce(`voice:${voice.id}`, voice.file);
	check();
	stage("Starting the lipsync");
	let jobId: string | undefined;
	let cancelSent = false;
	const cancelJob = () => {
		if (!jobId || cancelSent) return;
		cancelSent = true;
		void studioApi.cancel(jobId).catch(() => {});
	};
	o.signal?.addEventListener("abort", cancelJob, { once: true });
	try {
		const job = await studioApi.startLipsync({
			video: { fileId: up.fileId, start: 0, length }, audioFileId, model: modelId, fit,
			maxUsd: quote.lipUsd, expectedAccount: quote.account, expectedConnection: quote.connection,
		});
		jobId = job.id;
		try { check(); } catch (error) { cancelJob(); throw error; }
		const end = await followJob(job.id, (s) => { check(); stage(s.stages.find((x) => x.status === "running")?.title ?? "Lipsync"); });
		check();
		if (end.status !== "done") throw new Error(end.error ?? "The lipsync stopped");
		const r = end.result as { fileId: string };
		const file = await studioApi.fetchFile(r.fileId, name, "video/mp4");
		check();
		const made = await importToMedia(editor, file, projectId, "result");
		check();
		return made;
	} catch (error) {
		// Also stop accepted work when a legacy caller has no signal but changes project.
		if ((error as Error).name === "AbortError") cancelJob();
		throw error;
	} finally {
		o.signal?.removeEventListener("abort", cancelJob);
	}
}

/** Media speech translated without touching the timeline. Every async boundary keeps the captured project/source. */
export async function translateMediaClip(asset: MediaAsset, o: { language: string; speaker: string; lips: boolean } & MediaRunOptions, stage: Stage): Promise<MediaAsset | null> {
	const { check } = mediaRunContext(o.signal);
	const target = dubLanguage(o.language);
	if (!target) throw new Error("Pick the language to dub into.");
	stage("Hearing the speech");
	const heard = await transcribeWords({ media: asset.file, name: asset.name, signal: o.signal, onProgress: (s) => { check(); stage(s); } });
	check();
	const original = heard.words.map((w) => w.text.trim()).filter(Boolean).join(" ").replace(/\s+([,.!?;:…])/g, "$1").trim();
	if (!original) throw new Error("No speech found in this clip — pick a clip where the person talks.");
	const seconds = Math.max(1, heard.words[heard.words.length - 1].end - heard.words[0].start);
	stage(`Translating into ${target.name}`);
	const r = await assistPost<{ text: string; language: string }>("translate", { text: original, language: o.language, from: heard.language, seconds }, o.signal);
	check();
	if (o.lips && asset.type === "video") return lipsyncMediaClip(asset, { ...o, text: r.text, speaker: o.speaker, lang: o.language }, stage);
	stage("Voicing the words");
	await voiceAsset(r.text, o.speaker, o.language, { modelId: o.voiceModelId, signal: o.signal }, check);
	return null;
}

// Dub node: a video in → the same video speaking another language, in Media. The Video translator's own road
// (generate/components/video-translator.tsx, assist/dub.ts) on a Media file instead of a timeline clip: the speech is
// heard on this Mac (transcribeWords), translated by Gaziyav AI (assistPost «translate»), spoken by the Voice generator
// in the picked voice and language, then the lips follow it (the Lipsync node's call). Two paid steps: voice + lipsync,
// priced as the translator prices them.
//   params: language (a DUB_LANGUAGES code; default "en"), voice, style (as the Voice node), model, fit (as Lipsync)
import { assistPost } from "@/assist/scenes";
import { dubLanguage } from "@/assist/languages";
import { falChoice } from "@/fal/client";
import { apiOf, falModel, modelsFor } from "@/fal/models";
import { useStudioStore } from "@/studio/client/studio-store";
import { estimateSpeechSeconds, getModel, type LipsyncModel } from "@/studio/shared/models";
import { transcribeWords } from "@/transcribe/client";
import type { BoardNode, NodeJob, NodeOutput } from "../model";
import { type NodeRunner, type PriceQuote, type RunCtl, StudioWaitStopped } from "../types";
import type { StepCtl } from "../engine";
import { aborted, assetInProject, budgetOf, followStudio, keyProblem, secondsOf, soundPiece, str, studioJobOrNull, verifyRun } from "./common";
import { lipModelOf, lipsyncFiles, lipsyncListUsd, lipsyncResult } from "./lipsync";
import { speak, speechModel, voiceResult, voiceUsd } from "./voice";
import { nodeVoiceModel } from "../params";

/** Characters of speech a second of talking holds (estimateSpeechSeconds' pace): the translation is priced by it. */
const CHARS_PER_SECOND = 14;

const languageOf = (code: string) => dubLanguage(code || "en");

/** `params.model` belongs to the lips; speech uses the project's voice default and the node's chosen voice. */
const dubVoiceModel = (): string => nodeVoiceModel({}, falChoice("tts")).id;

/** What is said in the video (its piece), translated. */
async function translated(video: NodeOutput, language: string, ctl: RunCtl): Promise<string> {
	const target = languageOf(language);
	if (!target) throw new Error("Pick the language to dub into.");
	const asset = await assetInProject(ctl.projectId, video.mediaId);
	const media = video.trim ? await soundPiece(asset, video.trim) : asset.file;
	ctl.onStage("Hearing the speech", 0);
	const heard = await transcribeWords({ media, name: media instanceof File ? media.name : asset.name, signal: ctl.signal, onProgress: (stage, p) => ctl.onStage(stage, p) });
	aborted(ctl.signal);
	const words = heard.words;
	const original = words
		.map((w) => w.text.trim())
		.filter(Boolean)
		.join(" ")
		.replace(/\s+([,.!?;:…])/g, "$1")
		.trim();
	if (!original) throw new Error("No speech found in this clip — pick a clip where the person talks.");
	const seconds = Math.max(1, words[words.length - 1].end - words[0].start);
	ctl.onStage(`Translating into ${target.name}`);
	const r = await assistPost<{ text: string; language: string }>("translate", { text: original, language: target.code, from: heard.language, seconds }, ctl.signal);
	aborted(ctl.signal);
	if (!r.text?.trim()) throw new Error("The translation came back empty.");
	return r.text.trim();
}

/** The lips of a dub after its voice is made: the video wired in, the node's lipsync settings, the agreed sum left. */
async function dubLips(node: BoardNode, video: NodeOutput, sound: NodeOutput, language: string, ctl: RunCtl, model: LipsyncModel): Promise<NodeOutput> {
	const budget = budgetOf(ctl);
	// the face clip is the run's own file: the project may have changed while the voice was made — it is read from the
	// project the run was started in (the lipsync that follows works with it).
	const lipCtl: StepCtl = budget === undefined ? ctl : { ...ctl, budgetUsd: Math.max(0, budget - (sound.costUsd ?? 0)) };
	let dispatched = false;
	try {
		aborted(ctl.signal);
		const out = await lipsyncFiles({ face: video, sound, model, fit: str(node.params.fit), ctl: lipCtl, name: `Dub ${language}`, onDispatch: () => { dispatched = true; } });
		return { ...out, costUsd: Math.round(((out.costUsd ?? 0) + (sound.costUsd ?? 0)) * 1e4) / 1e4 };
	} catch (error) {
		// The completed voice is still the accepted receipt while preparing
		// the second stage. Stop before dispatch preserves it for explicit
		// Retry; after dispatch, do not reinterpret the next job's outcome.
		if (!dispatched && ctl.signal.aborted) throw new StudioWaitStopped();
		throw error;
	}
}

export const dubRunner: NodeRunner = {
	price(node, inputs): PriceQuote {
		const voice = str(node.params.voice);
		const seconds = secondsOf(inputs.video?.[0]) ?? 10;
		const chars = Math.round(seconds * CHARS_PER_SECOND);
		try {
			const speech = estimateSpeechSeconds(chars, useStudioStore.getState().server?.settings.speechSpeed ?? 1);
			const model = lipModelOf(node);
			const speaks = dubVoiceModel();
			const blocking = keyProblem(speechModel(voice, speaks)) ?? (languageOf(str(node.params.language)) ? undefined : "Pick the language to dub into.");
			const voicePart = voiceUsd(voice, chars, speaks);
			const lipPart = lipsyncListUsd(model, speech);
			return { usd: voicePart + lipPart, voiceModelId: speaks, steps: 2, estimated: voicePart + lipPart > 0, ...(blocking && { blocking }) };
		} catch (error) {
			return { usd: 0, steps: 2, blocking: (error as Error).message };
		}
	},
	async run(node, inputs, ctl) {
		const video = inputs.video?.[0];
		if (!video) throw new Error("Connect the inputs first");
		const language = languageOf(str(node.params.language))?.code ?? "en";
		const speech = dubVoiceModel();
		const quotedModel = (ctl as StepCtl).quotedVoiceModelId;
		if (quotedModel && speech !== quotedModel) throw new Error("The voice model changed. Check the price and run again.");
		const model = lipModelOf(node);
		const text = await translated(video, language, ctl);
		verifyRun(ctl);
		// the voice and the lips: two calls, one node (its job is the one running now)
		const sound = await speak({ text, model: speech, voice: str(node.params.voice), style: str(node.params.style), lang: language }, ctl, model.id);
		// what is left of the agreed sum after the voice (as speakAndLipsync: agreed − the voice's cost)
		return dubLips(node, video, sound, language, ctl, model);
	},
	/**
	 * After a reload, as the others: the saved job is the voice (then the lips are started from the wired video, as the
	 * run would have) or the lips (followed to the end). A job the server no longer knows: the node goes back to «Make».
	 */
	async reattach(node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id, ctl.signal);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const language = languageOf(str(node.params.language))?.code ?? "en";
		if (job.api === "voice") {
			const video = (ctl as StepCtl).inputs?.video?.[0];
			const restoreInputs = "Restore the original dub inputs to Retry. The voice receipt is kept.";
			// A live/completed first-stage voice is not a lost job just because
			// the graph changed. Preserve its receipt; never start a different dub.
			if (!video) throw new Error(restoreInputs);
			const requireOriginalInputs = () => {
				if (ctl.stillCurrent && !ctl.stillCurrent()) throw new Error(restoreInputs);
			};
			requireOriginalInputs();
			const said = s.status === "running" ? await followStudio(s, ctl, { title: "Voice-over", kind: "voice", typical: 12 }) : s;
			if (ctl.signal.aborted) throw new StudioWaitStopped();
			requireOriginalInputs();
			// A recovered voice receipt authorizes the original lipsync choice, not the first
			// available paid model of another service. The voice receipt keeps its own model
			// even in old results that do not carry `made.modelId`.
			const saved = job.nextLipsyncModelId ?? str(node.params.model);
			const lip = falModel(saved);
			const made = (said.result as { made?: { modelId?: string; model?: string } } | undefined)?.made;
			const originalVoice = falModel(job.modelId);
			const reportedVoice = falModel(made?.modelId ?? made?.model);
			const backend = apiOf(lip);
			const unavailable = "The original lipsync model is unavailable or belongs to another service. No new lipsync was started.";
			if (!lip || lip.task !== "lipsync" || (backend !== "wavespeed" && backend !== "modal") ||
				(originalVoice && apiOf(originalVoice) !== backend) || (reportedVoice && apiOf(reportedVoice) !== backend) ||
				!modelsFor("lipsync", { backend, kie: false }).some((candidate) => candidate.id === saved)) {
				throw new Error(unavailable);
			}
			const model = getModel(saved);
			if (model.id !== saved) throw new Error(unavailable);
			// A voice receipt is not approval for a new, uncapped lipsync. The
			// original total and actual first-step charge are both needed to
			// reconstruct the remaining approved amount after a reload.
			const ceiling = job.dubBudgetUsd;
			if (ceiling === undefined || !Number.isFinite(ceiling) || ceiling < 0 || !Number.isFinite(said.cost) || said.cost < 0) {
				throw new Error("The approved dub budget cannot be restored. No new lipsync was started. The earlier receipt is kept.");
			}
			const sound = await voiceResult(said.result, said.cost, ctl.projectId, ctl.signal, requireOriginalInputs);
			if (ctl.signal.aborted) throw new StudioWaitStopped();
			requireOriginalInputs();
			const resumed: StepCtl = { ...ctl, budgetUsd: ceiling };
			return dubLips(node, video, sound, language, resumed, model);
		}
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 }) : s;
		return lipsyncResult(done.result, done.cost, ctl.projectId, `Dub ${language}`, job.modelId ? getModel(job.modelId).title : lipModelOf(node).title, ctl.signal);
	},
};

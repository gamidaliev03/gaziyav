// Dub node: a video in → the same video speaking another language, in Media. The Video translator's own road
// (generate/components/video-translator.tsx, assist/dub.ts) on a Media file instead of a timeline clip: the speech is
// heard on this Mac (transcribeWords), translated by Gaziyav AI (assistPost «translate»), spoken by the Voice generator
// in the picked voice and language, then the lips follow it (the Lipsync node's call). Two paid steps: voice + lipsync,
// priced as the translator prices them.
//   params: language (a DUB_LANGUAGES code; default "en"), voice, style (as the Voice node), model, fit (as Lipsync)
import { assistPost } from "@/assist/scenes";
import { dubLanguage } from "@/assist/languages";
import { useStudioStore } from "@/studio/client/studio-store";
import { estimateSpeechSeconds } from "@/studio/shared/models";
import { transcribeWords } from "@/transcribe/client";
import type { BoardNode, NodeJob, NodeOutput } from "../model";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import type { StepCtl } from "../engine";
import { aborted, assetOf, budgetOf, followStudio, keyProblem, secondsOf, soundPiece, str, studioJobOrNull } from "./common";
import { lipModelOf, lipsyncFiles, lipsyncListUsd, lipsyncResult } from "./lipsync";
import { speak, speechModel, voiceResult, voiceUsd } from "./voice";
import { nodeVoiceModel } from "@/complete/node-voice";

/** Characters of speech a second of talking holds (estimateSpeechSeconds' pace): the translation is priced by it. */
const CHARS_PER_SECOND = 14;

const languageOf = (code: string) => dubLanguage(code || "en");

/**
 * The voice of a dub runs where its lips run: on the node's own service its start voice model (complete/node-voice.ts);
 * undefined = Settings' choice, as before. (`params.model` is the lips' model here, so only the service is passed.)
 */
const dubVoiceModel = (node: BoardNode): string | undefined =>
	node.params.service ? nodeVoiceModel({ service: node.params.service }).id : undefined;

/** What is said in the video (its piece), translated. */
async function translated(video: NodeOutput, language: string, ctl: RunCtl): Promise<string> {
	const target = languageOf(language);
	if (!target) throw new Error("Pick the language to dub into.");
	const asset = assetOf(video.mediaId);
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
async function dubLips(node: BoardNode, video: NodeOutput, sound: NodeOutput, language: string, ctl: RunCtl): Promise<NodeOutput> {
	const budget = budgetOf(ctl);
	const lipCtl: StepCtl = budget === undefined ? ctl : { ...ctl, budgetUsd: Math.max(0, budget - (sound.costUsd ?? 0)) };
	const out = await lipsyncFiles({ face: video, sound, model: lipModelOf(node), fit: str(node.params.fit), ctl: lipCtl, name: `Dub ${language}` });
	return { ...out, costUsd: Math.round(((out.costUsd ?? 0) + (sound.costUsd ?? 0)) * 1e4) / 1e4 };
}

export const dubRunner: NodeRunner = {
	price(node, inputs): PriceQuote {
		const voice = str(node.params.voice);
		const seconds = secondsOf(inputs.video?.[0]) ?? 10;
		const chars = Math.round(seconds * CHARS_PER_SECOND);
		const speech = estimateSpeechSeconds(chars, useStudioStore.getState().server?.settings.speechSpeed ?? 1);
		const model = lipModelOf(node);
		const speaks = dubVoiceModel(node);
		const blocking = keyProblem(speechModel(voice, speaks)) ?? (languageOf(str(node.params.language)) ? undefined : "Pick the language to dub into.");
		// a step on the own card adds no price (paid by its time); a paid step keeps its own
		const voicePart = String(speaks ?? "").startsWith("own/") ? 0 : voiceUsd(voice, chars, speaks);
		const lipPart = String(model.id).startsWith("own/") ? 0 : lipsyncListUsd(model, speech);
		return { usd: voicePart + lipPart, steps: 2, estimated: voicePart + lipPart > 0, ...(blocking && { blocking }) };
	},
	async run(node, inputs, ctl) {
		const video = inputs.video?.[0];
		if (!video) throw new Error("Connect the inputs first");
		const language = languageOf(str(node.params.language))?.code ?? "en";
		const text = await translated(video, language, ctl);
		// the voice and the lips: two calls, one node (its job is the one running now)
		const sound = await speak({ text, model: dubVoiceModel(node), voice: str(node.params.voice), style: str(node.params.style), lang: language }, ctl);
		aborted(ctl.signal);
		// what is left of the agreed sum after the voice (as speakAndLipsync: agreed − the voice's cost)
		return dubLips(node, video, sound, language, ctl);
	},
	/**
	 * After a reload, as the others: the saved job is the voice (then the lips are started from the wired video, as the
	 * run would have) or the lips (followed to the end). A job the server no longer knows: the node goes back to «Make».
	 */
	async reattach(node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const language = languageOf(str(node.params.language))?.code ?? "en";
		if (job.api === "voice") {
			const video = (ctl as StepCtl).inputs?.video?.[0];
			if (!video) return null;
			const said = s.status === "running" ? await followStudio(s, ctl, { title: "Voice-over", kind: "voice", typical: 12 }) : s;
			aborted(ctl.signal);
			const sound = await voiceResult(said.result, said.cost, ctl.projectId);
			return dubLips(node, video, sound, language, ctl);
		}
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Lipsync", kind: "lipsync", typical: 60 }) : s;
		return lipsyncResult(done.result, done.cost, ctl.projectId, `Dub ${language}`, lipModelOf(node).title);
	},
};

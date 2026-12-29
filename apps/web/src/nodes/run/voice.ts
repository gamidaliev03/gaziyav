// Voice node: text in → a voice in Media through the Voice generator's existing job runner. The selected Modal speech
// model travels with that runner's normal body; followStudio keeps progress, cancellation and reattach in one place.
//   params: voice (a voice id of the model, "trend:<id>", or one of My voices; "" = the model's first ready voice),
//           style (Qwen's free words), lang ("auto" | a code), text (the words when nothing is wired into «Text»)
import { falChoice, falTts, isCloneVoice, unitPrice, useFal } from "@/fal/client";
import { compatibleSpeechLanguage } from "@/fal/model-voices";
import { type FalModel, falModel } from "@/fal/models";
import { modalParam } from "@/modal/models";
import { studioApi } from "@/studio/client/api";
import { useStudioStore } from "@/studio/client/studio-store";
import { generateUUID } from "@/utils/id";
import { WS_SPEECH_MAX_CHARS } from "@/wavespeed/catalog";
import { platformOf, speechUsd } from "@/wavespeed/voice-platforms";
import type { BoardNode, NodeInputs, NodeJob, NodeOutput } from "../model";
import { nodeVoiceId, nodeVoiceModel, unsupportedNodeModel } from "../params";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import type { StepCtl } from "../engine";
import { aborted, budgetOf, followStudio, keyProblem, mimeOfAudio, outputOf, startStudioJob, str, studioJobOrNull, studioResultToMedia, verifyRun } from "./common";

/** Don't route a missing saved Settings choice through the catalog's display-only fallback into a paid job. */
const nodeModelId = (node: BoardNode): string => {
	const resolved = nodeVoiceModel(node.params, falChoice("tts")).id;
	const saved = useFal.getState().status?.choices?.tts;
	if (!str(node.params.model) && saved && saved !== resolved) {
		throw new Error("The voice model changed or is unavailable. Choose a supported voice model and check the price again.");
	}
	return resolved;
};

/** Characters a voice is guessed to say when its words are not made yet (a short line). */
const GUESS_CHARS = 200;
const VOICE_MAX_CHARS = modalParam("tts_text").max_length ?? 2000;

function voiceTextProblem(chars: number): string | undefined {
	if (!chars) return "Type the words for the voice first";
	if (chars > VOICE_MAX_CHARS) return "The text is too long for one voice (2000 characters at most)";
}

export interface VoiceAsk {
	text: string;
	/** The voice model (a Voice node's own, complete/node-voice.ts); absent = Settings' choice. */
	model?: string;
	voice?: string;
	style?: string;
	lang?: string;
}

/** The speech model a voice speaks on: the Modal pick, or the clone-capable default for one of My voices. */
export const speechModel = (voice: string | undefined, model?: string): FalModel => {
	const named = model ? falModel(model) : undefined;
	if (model && (!named || named.task !== "tts" || !platformOf(named.id))) throw new Error(unsupportedNodeModel(model));
	return named ?? (isCloneVoice(voice) ? falTts() : falChoice("tts"));
};

export function voiceUsd(voice: string | undefined, chars: number, model?: string): number {
	const m = speechModel(voice, model);
	return speechUsd(m, Math.min(Math.max(1, chars), WS_SPEECH_MAX_CHARS), unitPrice(m));
}

/** The words a Voice node says: the wired text (undefined while its feeder has made nothing), else its own. */
export function wordsOf(node: BoardNode, inputs: NodeInputs): string | undefined {
	if (inputs.text) return inputs.text[0] ? (inputs.text[0].text ?? "") : undefined;
	return str(node.params.text);
}

/** The body the Voice generator sends for these settings. */
export function voiceBody(ask: VoiceAsk): Record<string, unknown> {
	const model = speechModel(ask.voice, ask.model);
	// The picker falls back to its first compatible card; the request must make the same fallback, not the stale saved id.
	const voice = nodeVoiceId(model.id, ask.voice, useStudioStore.getState().server?.voices);
	const lang = compatibleSpeechLanguage(model.id, ask.lang);
	const on = { model: model.id };
	if (voice.startsWith("trend:")) return { text: ask.text, trend: voice.slice(6), lang, ...on };
	// the style goes where the model takes one: Qwen's free words for a ready voice (as generate-view.tsx)
	const styled = !!platformOf(model.id) && !voice.startsWith("local:");
	return { text: ask.text, speaker: voice, ...(styled && ask.style && { style: ask.style }), lang, ...on };
}

/** One voice made and put into Media: the Voice generator's job, followed with the node's Stop. */
export async function speak(ask: VoiceAsk, ctl: RunCtl, nextLipsyncModelId?: string): Promise<NodeOutput> {
	const text = ask.text.trim();
	const problem = voiceTextProblem(Array.from(text).length);
	if (problem) throw new Error(problem);
	aborted(ctl.signal);
	ctl.onStage("Preparing", 0);
	const modelId = speechModel(ask.voice, ask.model).id;
	const quotedModel = (ctl as StepCtl).quotedVoiceModelId;
	if (quotedModel && modelId !== quotedModel) throw new Error("The voice model changed. Check the price and run again.");
	const expectedAccount = (ctl as StepCtl).budgetAccount;
	// An exact zero-cost quote resumes an existing provider receipt. Keep the ceiling at zero.
	const maxUsd = budgetOf(ctl) ?? (expectedAccount ? 0 : undefined);
	verifyRun(ctl);
	const job = await startStudioJob("jobs/generate-voice", {
		...voiceBody({ ...ask, text, model: modelId }),
		...(maxUsd !== undefined && { maxUsd }),
		...(expectedAccount && { expectedAccount }),
		...(ctl.again && { takeId: generateUUID() }),
	});
	ctl.onJob?.({ api: "voice", id: job.id, startedAt: Date.now(), sig: ctl.sig, modelId, ...(nextLipsyncModelId && { nextLipsyncModelId, ...(maxUsd !== undefined && Number.isFinite(maxUsd) && maxUsd >= 0 && { dubBudgetUsd: maxUsd }) }) });
	const done = await followStudio(job, ctl, { title: "Voice-over", kind: "voice", typical: 12 });
	return voiceResult(done.result, done.cost, ctl.projectId, ctl.signal);
}

export async function voiceResult(result: unknown, cost: number | undefined, projectId: string, signal?: AbortSignal, beforeImport?: () => void): Promise<NodeOutput> {
	const r = result as { fileId?: string; name?: string; duration?: number; made?: { model?: string } } | undefined;
	if (!r?.fileId) throw new Error("The generator stopped");
	const name = r.name || "Voice.m4a";
	const asset = await studioResultToMedia(r.fileId, name, mimeOfAudio(name), projectId, signal, beforeImport);
	return outputOf("audio", asset, { ...(cost ? { costUsd: cost } : {}), ...(r.made?.model ? { model: r.made.model } : {}), ...(r.duration ? { seconds: r.duration } : {}) });
}

export const voiceRunner: NodeRunner = {
	async price(node, inputs, options): Promise<PriceQuote> {
		const voice = str(node.params.voice);
		let model: string;
		try {
			model = nodeModelId(node);
		} catch (error) {
			return { usd: 0, steps: 1, blocking: (error as Error).message };
		}
		const words = wordsOf(node, inputs);
		const known = words !== undefined;
		const chars = Array.from((words ?? "").trim()).length;
		const speech = speechModel(voice, model);
		const blocking = keyProblem(speech) ?? (known ? voiceTextProblem(chars) : undefined);
		if (known && !blocking && (speech.api === "modal" || speech.api === "wavespeed")) {
			const body = voiceBody({ text: words, model, voice, style: str(node.params.style), lang: str(node.params.lang, "auto") });
			const quote = await studioApi.quoteGenerateVoice({ ...body, newTake: options?.again === true });
			return { usd: Math.ceil(quote.usd * 1e4 - 1e-9) / 1e4, account: quote.account, voiceModelId: model, steps: 1, estimated: !quote.cached, cached: quote.cached };
		}
		return { usd: voiceUsd(voice, known ? chars : GUESS_CHARS, model), voiceModelId: model, steps: 1, estimated: !known || speech.unit === "speech", ...(blocking && { blocking }) };
	},
	async run(node, inputs, ctl) {
		return speak({ text: wordsOf(node, inputs) ?? "", model: nodeModelId(node), voice: str(node.params.voice), style: str(node.params.style), lang: str(node.params.lang, "auto") }, ctl);
	},
	async reattach(_node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id, ctl.signal);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Voice-over", kind: "voice", typical: 12 }) : s;
		return voiceResult(done.result, done.cost, ctl.projectId, ctl.signal);
	},
};

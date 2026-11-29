// Voice node: text in → a voice in Media. The Voice generator's own call (POST /api/studio/jobs/generate-voice with the
// body generate-view.tsx sends: {text, speaker, style, lang} or {text, trend, lang}) on the speech model picked in
// Settings → Services, priced the way its Create button is (speechUsd on that model's unit price).
//   params: voice (a voice id of the model, "trend:<id>", or one of My voices; "" = the model's first ready voice),
//           style (Qwen's free words), lang ("auto" | a code), text (the words when nothing is wired into «Text»)
import { falChoice, falTts, isCloneVoice, unitPrice } from "@/fal/client";
import { type FalModel, falModel } from "@/fal/models";
import { nodeVoiceModel } from "@/complete/node-voice";
import { studioApi } from "@/studio/client/api";
import { WS_SPEECH_MAX_CHARS } from "@/wavespeed/catalog";
import { firstVoiceOf, platformOf, speechUsd } from "@/wavespeed/voice-platforms";
import type { BoardNode, NodeInputs, NodeJob, NodeOutput } from "../model";
import type { NodeRunner, PriceQuote, RunCtl } from "../types";
import { aborted, followStudio, keyProblem, mimeOfAudio, outputOf, startStudioJob, str, studioJobOrNull, toMedia } from "./common";

/** The voice model a Voice node speaks on (its own service's / pick, else Settings' choice: complete/node-voice.ts). */
// (undefined: the node follows Settings and picked nothing — the words go as the Voice panel sends them)
const nodeModelId = (node: BoardNode): string | undefined =>
	node.params.service || str(node.params.model) ? nodeVoiceModel(node.params).id : undefined;

/** Characters a voice is guessed to say when its words are not made yet (a short line). */
const GUESS_CHARS = 200;

export interface VoiceAsk {
	text: string;
	/** The voice model (a Voice node's own, complete/node-voice.ts); absent = Settings' choice. */
	model?: string;
	voice?: string;
	style?: string;
	lang?: string;
}

/** The speech model a voice speaks on: the Settings pick, or the clone model for one of My voices. */
export const speechModel = (voice: string | undefined, model?: string): FalModel =>
	(model ? falModel(model) : undefined) ?? (isCloneVoice(voice) ? falTts() : falChoice("tts"));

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
	const voice = ask.voice || firstVoiceOf(model.id);
	const lang = ask.lang || "auto";
	// a node's own voice model goes with the words (the server speaks on it); none: Settings' choice there too
	const on = ask.model ? { model: model.id } : {};
	if (voice.startsWith("trend:")) return { text: ask.text, trend: voice.slice(6), lang, ...on };
	// the style goes where the model takes one: Qwen's free words for a ready voice (as generate-view.tsx)
	const styled = platformOf(model.id)?.id === "qwen" && !voice.startsWith("local:");
	return { text: ask.text, speaker: voice, style: styled ? (ask.style ?? "") : "", lang, ...on };
}

/** One voice made and put into Media: the Voice generator's job, followed with the node's Stop. */
export async function speak(ask: VoiceAsk, ctl: Pick<RunCtl, "signal" | "onStage" | "onJob" | "projectId" | "sig">): Promise<NodeOutput> {
	const text = ask.text.trim();
	if (!text) throw new Error("Type the words for the voice first");
	if (text.length > 5000) throw new Error("The text is too long for one voice (5000 characters at most)");
	aborted(ctl.signal);
	ctl.onStage("Preparing", 0);
	const job = await startStudioJob("jobs/generate-voice", voiceBody({ ...ask, text }));
	ctl.onJob?.({ api: "voice", id: job.id, startedAt: Date.now(), sig: ctl.sig });
	const done = await followStudio(job, ctl, { title: "Voice-over", kind: "voice", typical: 12 });
	return voiceResult(done.result, done.cost, ctl.projectId);
}

export async function voiceResult(result: unknown, cost: number | undefined, projectId: string): Promise<NodeOutput> {
	const r = result as { fileId?: string; name?: string; duration?: number; made?: { model?: string } } | undefined;
	if (!r?.fileId) throw new Error("The generator stopped");
	const name = r.name || "Voice.m4a";
	const file = await studioApi.fetchFile(r.fileId, name, mimeOfAudio(name));
	const asset = await toMedia(file, projectId);
	return outputOf("audio", asset, { ...(cost ? { costUsd: cost } : {}), ...(r.made?.model ? { model: r.made.model } : {}), ...(r.duration ? { seconds: r.duration } : {}) });
}

export const voiceRunner: NodeRunner = {
	price(node, inputs): PriceQuote {
		const voice = str(node.params.voice);
		const model = nodeModelId(node);
		const words = wordsOf(node, inputs);
		const known = words !== undefined;
		const chars = (words ?? "").trim().length;
		const blocking = keyProblem(speechModel(voice, model)) ?? (known && !chars ? "Type the words for the voice first" : undefined);
		if (String(model ?? "").startsWith("own/")) return { usd: 0, steps: 1, ...(blocking && { blocking }) };
		return { usd: voiceUsd(voice, known ? chars : GUESS_CHARS, model), steps: 1, ...(!known && { estimated: true }), ...(blocking && { blocking }) };
	},
	run(node, inputs, ctl) {
		return speak({ text: wordsOf(node, inputs) ?? "", model: nodeModelId(node), voice: str(node.params.voice), style: str(node.params.style), lang: str(node.params.lang, "auto") }, ctl);
	},
	async reattach(_node: BoardNode, job: NodeJob, ctl) {
		const s = await studioJobOrNull(job.id);
		if (!s || s.status === "failed" || s.status === "cancelled") return null;
		const done = s.status === "running" ? await followStudio(s, ctl, { title: "Voice-over", kind: "voice", typical: 12 }) : s;
		return voiceResult(done.result, done.cost, ctl.projectId);
	},
};

// What a node's params hold, by kind: the window writes them, the runners read them. One table so the two sides never
// guess each other's names. Plain JSON only (the board is saved with the project).
//
//   text:typed       { text }                         the words (model.ts reads params.text for the output)
//   text:generate    { prompt }                       what the text should be about (the «idea» port adds to it)
//   picture:generate { model, prompt, fields, aspect }  model = a Modal pointModels("image") id; fields = the model's
//                                                    own settings by the schema's names (media fields come from ports)
//   video:generate   { model, prompt, fields, aspect, duration, quality }  model = a Modal pointModels("video", mode) id,
//                                                    mode = videoModeOf(): from what is wired in
//   voice            { text, voice, lang, style, model }  voice = a card id of the voice picker (a ready voice, «local:…»
//                                                    of My voices, «trend:…»); model = a Modal speech model
//   lipsync          { model }                        a Modal modelsFor("lipsync") id; absent = the chosen default
//   dub              { language, model }               a DUB_LANGUAGES code and the Modal lipsync model
import type { VideoMode } from "@/fal/video";
import { FAL_DEFAULTS, type FalModel, modelsFor } from "@/fal/models";
import { getModel, type LipsyncModel } from "@/studio/shared/models";
import { firstVoiceOf, platformOf } from "@/wavespeed/voice-platforms";
import { type Board, edgesInto, type NodeKind } from "./model";

export const PARAM = {
	text: "text",
	prompt: "prompt",
	model: "model",
	fields: "fields",
	aspect: "aspect",
	duration: "duration",
	quality: "quality",
	voice: "voice",
	lang: "lang",
	style: "style",
	language: "language",
} as const;

export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const unsupportedNodeModel = (id: string): string => `The saved model «${id}» is not available on the selected generation service. Pick another model.`;

/** Preset/design speech only: a clone is selected by its voice, not substituted for a preset model. */
const nodeBackend = (api?: FalModel["api"]) => api === "wavespeed" ? "wavespeed" : "modal";
export const nodeVoiceModels = (api?: FalModel["api"]): FalModel[] => modelsFor("tts", { kie: false, backend: nodeBackend(api) }).filter((m) => !!platformOf(m.id));
export const nodeLipModels = (api?: FalModel["api"]): FalModel[] => modelsFor("lipsync", { kie: false, backend: nodeBackend(api) });

export function nodeVoiceModel(params: Record<string, unknown>, chosen?: FalModel): FalModel {
	const models = nodeVoiceModels(chosen?.api);
	const picked = str(params[PARAM.model]);
	if (picked) {
		const model = models.find((m) => m.id === picked);
		if (!model) throw new Error(unsupportedNodeModel(picked));
		return model;
	}
	const model = (chosen && models.find((m) => m.id === chosen.id)) ?? models.find((m) => m.id === FAL_DEFAULTS.tts) ?? models[0];
	if (!model) throw new Error("There are no voice models on the selected generation service.");
	return model;
}

/** The same fallback as the voice picker: custom samples stay; a ready voice must belong to the selected model. */
export function nodeVoiceId(modelId: string, saved?: string): string {
	const custom = saved === "clone" || !!saved?.startsWith("local:") || !!saved?.startsWith("trend:");
	const ready = !!saved && !!platformOf(modelId)?.voices.some((v) => v.id === saved);
	return saved && (custom || ready) ? saved : firstVoiceOf(modelId);
}

export function nodeLipModel(params: Record<string, unknown>, chosen?: FalModel): LipsyncModel {
	const models = nodeLipModels(chosen?.api);
	const picked = str(params[PARAM.model]);
	if (picked) {
		const model = models.find((m) => m.id === picked);
		if (!model) throw new Error(unsupportedNodeModel(picked));
		return getModel(model.id);
	}
	const model = (chosen && models.find((m) => m.id === chosen.id)) ?? models.find((m) => m.id === FAL_DEFAULTS.lipsync) ?? models[0];
	if (!model) throw new Error("There are no lipsync models on the selected generation service.");
	return getModel(model.id);
}

/** A generating Video node's tab of models, by what is wired into it (the same tabs as the AI video panel). */
export function videoModeOf(board: Board, nodeId: string): VideoMode {
	const node = board.nodes.find((candidate) => candidate.id === nodeId);
	return videoModeForPorts(node?.params.mode, edgesInto(board, nodeId).map((edge) => edge.to.port));
}

/** Shared by the UI and the runner. An explicit supported or legacy mode always wins over the wires. */
export function videoModeForPorts(own: unknown, ports: Iterable<string>): VideoMode {
	if (own === "extend" || own === "text" || own === "image" || own === "frames" || own === "reference" || own === "motion" || own === "edit" || own === "avatar") return own;
	const wired = new Set(ports);
	if (wired.has("refs")) return "reference";
	if (wired.has("clip")) return wired.has("start") ? "motion" : "edit";
	if (wired.has("start") && wired.has("sound")) return "avatar";
	if (wired.has("start") && wired.has("end")) return "frames";
	if (wired.has("start")) return "image";
	return "text";
}

/** The kind's picture of what it makes (what a dropped Media item of this type becomes). */
export function kindOfMedia(type: string): NodeKind | null {
	return type === "image" ? "picture" : type === "video" ? "video" : type === "audio" ? "audio" : null;
}

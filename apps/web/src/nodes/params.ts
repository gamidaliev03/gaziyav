// What a node's params hold, by kind: the window writes them, the runners read them. One table so the two sides never
// guess each other's names. Plain JSON only (the board is saved with the project).
//
//   text:typed       { text }                         the words (model.ts reads params.text for the output)
//   text:generate    { prompt }                       what the text should be about (the «idea» port adds to it)
//   picture:generate { model, prompt, fields, aspect }  model = a pointModels("image") id; fields = a WaveSpeed model's
//                                                    own settings by the schema's names (media fields come from ports)
//   video:generate   { model, prompt, fields, aspect, duration, quality }  model = a pointModels("video", mode) id,
//                                                    mode = videoModeOf(): from what is wired in
//   voice            { text, voice, lang, style }     voice = a card id of the voice picker (a ready voice, «local:…»
//                                                    of My voices, «trend:…»); the voice MODEL is the one chosen in
//                                                    Settings / the project (useChoice("tts")), like the Voice panel
//   lipsync          { model }                        a modelsFor("lipsync") id; absent = the chosen default
//   dub              { language }                     a DUB_LANGUAGES code
import type { VideoMode } from "@/fal/video";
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
	/** A node's own service (wavespeed | kie | own) over the job's one of Settings → Services; absent: it follows Settings. */
	service: "service",
} as const;

/** The services a node may name for itself. */
export const NODE_SERVICES = ["wavespeed", "kie", "own"] as const;
export type NodeService = (typeof NODE_SERVICES)[number];
export const nodeService = (params: Record<string, unknown>): NodeService | undefined => (NODE_SERVICES as readonly string[]).includes(params.service as string) ? (params.service as NodeService) : undefined;

export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A generating Video node's tab of models, by what is wired into it (the same tabs as the AI video panel). */
export function videoModeOf(board: Board, nodeId: string): VideoMode {
	// the node's own pick wins (a «Continue the clip» chain is «extend»), as the runner reads it (run/cloud.ts)
	const own = board.nodes.find((n) => n.id === nodeId)?.params.mode;
	if (own === "extend" || own === "text" || own === "image" || own === "frames" || own === "reference" || own === "motion" || own === "edit" || own === "avatar") return own;
	const wired = new Set(edgesInto(board, nodeId).map((e) => e.to.port));
	if (wired.has("clip")) return wired.has("start") ? "motion" : "edit";
	if (wired.has("start") && wired.has("sound")) return "avatar";
	if (wired.has("start") && wired.has("end")) return "frames";
	if (wired.has("refs")) return "reference";
	if (wired.has("start")) return "image";
	return "text";
}

/** The kind's picture of what it makes (what a dropped Media item of this type becomes). */
export function kindOfMedia(type: string): NodeKind | null {
	return type === "image" ? "picture" : type === "video" ? "video" : type === "audio" ? "audio" : null;
}

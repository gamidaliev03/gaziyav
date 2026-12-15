import { TTS_MAX_CHARS } from "@/web/local/tts-models";
import type { GenerationBackend } from "@/ai/generation-backend";
import { PAID_QWEN_TTS, PAID_SYNC_2, PAID_SYNC_3 } from "@/wavespeed/paid-speech";
import { platformOf, readyVoicesOf } from "@/wavespeed/voice-platforms";
import {
	wsDefaults, wsInput, wsLabel, wsProblem, wsSizeFor, type WsField, type WsGenModel,
	type WsMedia, type WsProblem, type WsValues,
} from "@/wavespeed/schema";
import type { CreationMode, Shape } from "./intent";

export interface Model {
	id: string;
	title: string;
	maker: string;
	kind: WsMedia;
	fields: WsField[];
	visual?: WsGenModel;
}
export interface Reference { file: File; assetId?: string }
export type References = Record<string, Reference[]>;

const picks: Partial<Record<CreationMode, string[]>> = {
	text: ["bytedance/seedance-2.0/text-to-video", "kwaivgi/kling-v3.0-pro/text-to-video", "wavespeed-ai/wan-2.2/t2v-480p-ultra-fast", "wavespeed-ai/minimax-h3/text-to-video", "google/veo3.1-fast/text-to-video"],
	image: ["bytedance/seedance-2.0/image-to-video", "kwaivgi/kling-v3.0-pro/image-to-video", "wavespeed-ai/wan-2.2/i2v-480p-ultra-fast", "wavespeed-ai/minimax-h3/image-to-video"],
	frames: ["google/veo3.1-lite/start-end-to-video", "google/veo3.1-fast/start-end-to-video"],
	reference: ["bytedance/seedance-2.0/reference-to-video", "wavespeed-ai/minimax-h3/reference-to-video"],
	motion: ["kwaivgi/kling-v3.0-pro/motion-control"],
	extend: ["bytedance/seedance-2.0/video-extend"],
	edit: ["wavespeed-ai/minimax-h3/video-edit"],
	avatar: ["wavespeed-ai/wan-2.2/speech-to-video"],
	picture: ["google/nano-banana-pro/text-to-image", "wavespeed-ai/z-image/turbo"],
	retouch: ["google/nano-banana-pro/edit"],
};

export function modeOfModel(m: WsGenModel) {
	return m.kind === "video" ? m.mode : m.type === "image-to-image" ? "retouch" : "picture";
}

const media = (kind: WsMedia): WsField => ({ name: kind, type: "string", role: kind, media: kind, required: true });
function choice(name: string, options: string[], initial: string): WsField {
	return { name, role: "option", type: "string", required: true, options, default: initial };
}
const speech: Model = {
	id: PAID_QWEN_TTS, title: "Qwen3 TTS", maker: "Alibaba", kind: "audio",
	fields: [
		{ name: "text", role: "prompt", required: true, type: "string" },
		choice("voice", readyVoicesOf(PAID_QWEN_TTS).map(v => v.voice), "Vivian"),
		choice("language", ["auto", ...new Set(Object.values(platformOf(PAID_QWEN_TTS)?.language?.values ?? {}))], "auto"),
		{ name: "style_instruction", role: "option", required: false, type: "string" },
	],
};
const localVoice: Model = {
	id:"local/voice", title:"Tiny Voca · RU", maker:"Gaziyav", kind:"audio",
	fields:[{name:"text", role:"prompt", type:"string",required:true},choice("voice",["female","male"],"female")],
};
const sync: Model[] = [PAID_SYNC_2, PAID_SYNC_3].map((id, i) => ({
	id, title: "Sync Lipsync " + (i + 2), maker: "Sync", kind: "video",
	fields: [media("video"), media("audio"), ...(i ? [] : [choice("sync_mode", ["cut_off", "loop", "bounce", "silence", "remap"], "cut_off")])],
}));
const product: Model = {
	id: "local/product", title: "U²-Netp", maker: "Gaziyav", kind: "video",
	fields: [media("image"), { name: "title", role: "prompt", type: "string", required: false },
		{ ...choice("aspect", ["16:9","9:16","1:1"], "9:16"), role: "aspect" },
		{ name: "duration", role: "duration", type: "integer", required: true, options: [4,6,8], default: 6 },
		choice("backdrop", ["chalk","carbon","clay","sage"], "carbon"),
		{ name:"sound", type:"boolean", role:"sound", required:false, default:true }],
};
export const modelPath = (id: string) => /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)+$/.test(id) && id.length < 200;

export function usable(f: WsField) {
	return !f.rows && (f.type !== "array" || !!f.media) && !/^(?:webhook|callback|api_key|enable_base64_output|enable_sync_mode)/.test(f.name);
}

export function modelsFor(rows: WsGenModel[], mode: CreationMode): Model[] {
	if (mode === "speech") return [speech,localVoice];
	if (mode === "sync") return sync;
	if (mode === "product") return [product];
	const top = picks[mode] ?? [];
	const rank = (id: string) => top.includes(id) ? top.indexOf(id) : top.length;
	return rows.filter(m => modeOfModel(m) === mode && !m.spicy && modelPath(m.id) &&
		!m.fields.some(f => f.required && !usable(f)) &&
		m.fields.some(f => f.role === "prompt" || f.media) &&
		(mode !== "text" || !m.fields.some(f => f.required && f.media)))
		.sort((a,b) => rank(a.id) - rank(b.id) || a.title.localeCompare(b.title))
		.map(m => ({ id: m.id, maker: m.maker, title: m.title, kind: m.kind, visual: m, fields: m.fields.filter(usable) }));
}

export function label(field: WsField, model: Model) {
	if (model.visual) return wsLabel(field, model.visual);
	return ({ language: "Language", voice: "Voice", style_instruction: "Delivery", title: "Title",
		sync_mode: "Match length", audio: "Speech", video: "Video", image: "Product photo", aspect: "Frame shape",
		duration: "Clip length", backdrop: "Background", sound: "Sound" } as Record<string,string>)[field.name] ?? field.name;
}

export function newValues(model: Model, shape?: Shape): WsValues {
	const defaults = model.visual ? wsDefaults(model.visual, shape === "9:16") : Object.fromEntries(model.fields
		.filter(f => f.default !== undefined).map(f => [f.name, f.default]));
	for (const f of model.fields) {
		if (shape && f.role === "aspect" && f.options?.includes(shape)) defaults[f.name] = shape;
		if (shape && f.role === "size" && (f.options || String(f.default).includes("*"))) {
			const size = wsSizeFor(f, shape);
			if (size) defaults[f.name] = size;
		}
		if (f.role === "sound" && defaults[f.name] === undefined) defaults[f.name] = false;
	}
	return defaults;
}

export const maxFiles = (field: WsField) => field.many ? Math.min(field.maxItems ?? 8, 16) : 1;
export const accepts = (f: WsField, file: File) => !!f.media && (file.type.startsWith(f.media + "/") || !!f.imageOrVideo && file.type.startsWith("video/"));

// Switching families may rename an input. Only carry the same semantic role, never
// reuse the end frame as the first frame or attach an unrelated project asset.
export function mapReferences(model: Model, sources: References, previous?: Model): References {
	const out: References = {};
	const used = new Set<string>();
	for (const f of model.fields) {
		if (!f.media) continue;
		const names = previous
			? previous.fields.filter(g => g.role === f.role && (g.name === f.name || previous.fields.filter(h => h.role === f.role).length === 1)).map(g => g.name)
			: [f.name, f.role, ...(f.role === "lastImage" ? [] : [f.media])];
		const key = names.find(k => !used.has(k) && sources[k]?.length);
		if (!key) continue;
		const selected = sources[key].filter(s => accepts(f, s.file)).slice(0,maxFiles(f));
		if (selected.length) { used.add(key); out[f.name] = selected; }
	}
	return out;
}

export type Shot = { mode: CreationMode; model: Model; values: WsValues; refs: References; prompt: string };
export function shotFields({ model, prompt, values }: Shot) {
	const field = model.fields.find(f => f.role === "prompt");
	return { ...values, ...(field ? { [field.name]: prompt.trim() } : {}) };
}

export function checkShot(shot: Shot): WsProblem {
	const { model, refs, mode, prompt } = shot;
	const fields = shotFields(shot);
	const counts: Record<string, number> = {};
	let size = 0;
	for (const f of model.fields) {
		const value = fields[f.name];
		if (!f.media) {
			if ((f.type === "number" || f.type === "integer") && value !== undefined && value !== "" &&
				(!Number.isFinite(Number(value)) || (f.type === "integer" && !Number.isInteger(Number(value))) ||
				(f.min !== undefined && Number(value) < f.min) || (f.max !== undefined && Number(value) > f.max)))
				return { text: "Check the value for {name}.", vars: { name: label(f,model) } };
			if (!model.visual && f.required && !String(value ?? "").trim())
				return { text: "Enter the words to speak." };
			continue;
		}
		const chosen = refs[f.name] ?? [];
		if (chosen.length > maxFiles(f) || chosen.some(r => !accepts(f, r.file) || !r.file.size || r.file.size > 50e6) ||
			(f.maxVideoItems && chosen.filter(r => r.file.type.startsWith("video/")).length > f.maxVideoItems))
			return { text: "Check file types and sizes. Each file must be under 50 MB." };
		counts[f.name] = chosen.length;
		for (const r of chosen) size += r.file.size;
		if (f.required && !chosen.length) return { text: "Choose a file for {name}.", vars: { name: label(f,model) } };
	}
	if (size > 200e6) return { text: "Use up to 200 MB of references." };
	if (model === localVoice && prompt.length > TTS_MAX_CHARS) return {text:"Use up to {n} characters.",vars:{n:TTS_MAX_CHARS}};
	if (mode === "product" && prompt.trim().length > 44) return {text:"Use up to {n} characters.",vars:{n:44}};
	if (mode === "speech" && prompt.trim().length > 5000) return { text: "Use up to 5,000 characters." };
	if (mode === "reference" && !size) return { text: "Add at least one reference." };
	return model.visual ? wsProblem(model.visual, fields, counts) : null;
}

export function wireInput(shot: Shot, links: Record<string, string[]>) {
	const values = shotFields(shot);
	if (shot.model.visual) return wsInput(shot.model.visual, values, links);
	const input: WsValues = {};
	for (const f of shot.model.fields) {
		const v = f.media ? links[f.name]?.[0] : values[f.name];
		if (v !== undefined && v !== "") input[f.name] = v;
	}
	return input;
}

export type Route = "direct" | GenerationBackend;
export function routeFor(mode: CreationMode, backend?: GenerationBackend): Route {
	return backend && mode !== "sync" && mode !== "speech" && mode !== "product" ? backend : "direct";
}

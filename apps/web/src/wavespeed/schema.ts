// Schema-driven picture/video forms and request builders shared by the page and server. The active catalog supplies
// Modal registry rows; WaveSpeed-shaped raw parsing remains only for pure compatibility callers and never performs I/O.
import type { VideoMode } from "../fal/video";
import { PIXVERSE_V6_REFERENCE, type WsRowSpec, wsRowInput, wsRowsProblem, wsRowSpec } from "./structured-fields";

/** A model as WaveSpeed lists it (the API's row; `unit` and a readable `name` come from the snapshot when the API has none). */
export interface WsRaw {
	model_id: string;
	name?: string;
	type?: string;
	base_price?: number | null;
	unit?: "second" | "run";
	description?: string;
	api_schema?: { api_schemas?: Array<{ type?: string; api_path?: string; request_schema?: WsSchema }> };
}

export interface WsSchema {
	properties?: Record<string, WsProp>;
	required?: string[];
	"x-order-properties"?: string[];
}

export interface WsProp {
	type?: string;
	description?: string;
	default?: unknown;
	enum?: unknown[];
	minimum?: number;
	maximum?: number;
	items?: { type?: string };
	maxItems?: number;
	"x-hidden"?: boolean;
}

/** What an input is for: the form draws it by this, the generic request (Claude's) fills it by this. */
export type WsRole = "prompt" | "negative" | "image" | "lastImage" | "images" | "video" | "videos" | "audio" | "audios" | "duration" | "aspect" | "size" | "resolution" | "seed" | "sound" | "loras" | "option";
export type WsMedia = "image" | "video" | "audio";

export interface WsField {
	imageOrVideo?: boolean;
	maxVideoItems?: number;
	rows?: WsRowSpec;
	/** The schema's own name: the request carries exactly this. */
	name: string;
	role: WsRole;
	type: "string" | "integer" | "number" | "boolean" | "array";
	required: boolean;
	default?: unknown;
	options?: Array<string | number>;
	min?: number;
	max?: number;
	/** A file from Media: which kind, and how many (`many`: a list up to `maxItems`). */
	media?: WsMedia;
	many?: boolean;
	maxItems?: number;
	note?: string;
}

export interface WsGenModel {
	id: string;
	api: "wavespeed" | "modal";
	kind: "image" | "video";
	/** WaveSpeed's type («image-to-video»). */
	type: string;
	/** Video: the tab it is listed under. */
	mode?: VideoMode;
	title: string;
	maker: string;
	note: string;
	/** WaveSpeed's list price of one unit in US dollars (0: not stated). */
	usd: number;
	unit: "second" | "run";
	fields: WsField[];
	/** Named uncensored by WaveSpeed («spicy»): listed and run like any other. */
	spicy: boolean;
}

/** WaveSpeed's types that make a picture or a video, and where each is listed. */
export const WS_GEN_TYPES: Record<string, { kind: "image" | "video"; mode?: VideoMode }> = {
	"text-to-image": { kind: "image" },
	"image-to-image": { kind: "image" },
	"text-to-video": { kind: "video", mode: "text" },
	"image-to-video": { kind: "video", mode: "image" },
	"reference-to-video": { kind: "video", mode: "reference" },
	"video-to-video": { kind: "video", mode: "edit" },
	"video-extend": { kind: "video", mode: "extend" },
	"motion-control": { kind: "video", mode: "motion" },
	"digital-human": { kind: "video", mode: "avatar" },
	"audio-to-video": { kind: "video", mode: "avatar" },
};

const MAKERS: Record<string, string> = {
	bytedance: "ByteDance",
	kwaivgi: "Kuaishou",
	alibaba: "Alibaba",
	google: "Google",
	openai: "OpenAI",
	minimax: "MiniMax",
	"x-ai": "xAI",
	"black-forest-labs": "Black Forest Labs",
	"wavespeed-ai": "WaveSpeed",
	vidu: "Vidu",
	pixverse: "PixVerse",
	luma: "Luma",
	runwayml: "Runway",
	"stability-ai": "Stability AI",
	ideogram: "Ideogram",
	recraft: "Recraft",
	midjourney: "Midjourney",
	tencent: "Tencent",
	lightricks: "Lightricks",
	"sync": "Sync",
	veed: "VEED",
	heygen: "HeyGen",
	higgsfield: "Higgsfield",
	pika: "Pika",
	leonardoai: "Leonardo",
	"bria": "Bria",
};

const words = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** What a string input holds, by its name (WaveSpeed marks no format) and, for a name never seen, by its description. */
function mediaOf(name: string, p: WsProp, list: boolean): WsMedia | undefined {
	const kind = list ? p.items?.type : p.type;
	if (kind !== "string" || p.enum?.length) return undefined;
	const n = name.toLowerCase();
	if (/(^|_)(images?|img|photos?|pictures?|frames?|mask|face)(_urls?)?$/.test(n)) return "image";
	if (/(^|_)videos?(_urls?)?$/.test(n)) return "video";
	if (/(^|_)audios?(_urls?|_file)?$/.test(n)) return "audio";
	const d = (p.description ?? "").toLowerCase();
	const hit = /\b(image|picture|photo|video|clip|audio|sound)s?\b[^.]{0,24}\b(urls?|links?|file)\b|\b(urls?|links?) (?:of|to|for) (?:the |an? )?[a-z ]{0,20}\b(image|picture|photo|video|clip|audio|sound)/.exec(d);
	const word = hit?.[1] ?? hit?.[4];
	if (!word) return undefined;
	return /video|clip/.test(word) ? "video" : /audio|sound/.test(word) ? "audio" : "image";
}

function roleOf(name: string, p: WsProp): { role: WsRole; media?: WsMedia; many?: boolean } {
	const n = name.toLowerCase();
	const list = p.type === "array";
	if (list && p.items?.type === "object") return { role: /lora/.test(n) ? "loras" : "option" };
	const media = mediaOf(name, p, list);
	if (media === "image") {
		if (list) return { role: "images", media, many: true };
		return { role: /^(last|end|tail)_|(_|^)(last|end|tail)(_image|_frame)?$/.test(n) ? "lastImage" : "image", media };
	}
	if (media === "video") return list ? { role: "videos", media, many: true } : { role: "video", media };
	if (media === "audio") return list ? { role: "audios", media, many: true } : { role: "audio", media };
	if (n === "prompt") return { role: "prompt" };
	if (n === "negative_prompt") return { role: "negative" };
	if (n === "duration") return { role: "duration" };
	if (n === "aspect_ratio") return { role: "aspect" };
	if (n === "size") return { role: "size" };
	if (n === "resolution") return { role: "resolution" };
	if (n === "seed") return { role: "seed" };
	if ((n === "generate_audio" || n === "sound" || n === "enable_audio") && p.type === "boolean") return { role: "sound" };
	return { role: "option" };
}

const TYPE_WORDS = /\b(?:text|image|reference|video|audio|start[- ]end|first[- ]last[- ]frame)[- ]to[- ](?:video|image)\b/gi;

/** «Seedance 2.0 Image to Video Spicy» → «Seedance 2.0 Spicy» (the tab already says what it takes). */
function titleOf(raw: WsRaw): string {
	const named = (raw.name ?? "").replace(TYPE_WORDS, " ").replace(/\s{2,}/g, " ").trim();
	if (named) return named;
	const parts = raw.model_id.split("/").slice(1);
	return words((parts.length ? parts : [raw.model_id]).join(" ").replace(TYPE_WORDS, " ")).replace(/\s{2,}/g, " ").trim() || raw.model_id;
}

/** A WaveSpeed row → the model Gaziyav offers; null when it is not a picture or video generator or has no inputs listed. */
export function wsNormalize(raw: WsRaw, known?: Pick<WsRaw, "name" | "unit" | "type" | "description">): WsGenModel | null {
	const type = String(raw.type ?? known?.type ?? "").toLowerCase().replace(/_/g, "-");
	const place = WS_GEN_TYPES[type];
	const schema = raw.api_schema?.api_schemas?.find((s) => s.request_schema)?.request_schema;
	if (!place || !raw.model_id || !schema?.properties) return null;
	const required = new Set(schema.required ?? []);
	const names = [...new Set([...(schema["x-order-properties"] ?? []), ...Object.keys(schema.properties)])].filter((n) => schema.properties?.[n]);
	const fields: WsField[] = [];
	for (const name of names) {
		const p = schema.properties[name] as WsProp;
		if (p["x-hidden"] && !required.has(name)) continue;
		const kind = p.type === "integer" || p.type === "number" || p.type === "boolean" || p.type === "array" ? p.type : "string";
		const options = Array.isArray(p.enum) ? p.enum.filter((v): v is string | number => typeof v === "string" || typeof v === "number") : undefined;
		const mixedWan = name === "reference_files" && /^alibaba\/wan-2\.6\/reference-to-video(?:-flash)?$/.test(raw.model_id);
		const rows = p.type === "array" && p.items?.type === "object" ? wsRowSpec(raw.model_id, name) : undefined;
		const isViduScript = name === "content" && /^vidu\/q3\/drama(?:-clip)?$/.test(raw.model_id);
		fields.push({
			name,
			...(mixedWan ? { imageOrVideo: true, maxVideoItems: 3, maxItems: 5 } : {}),
			...roleOf(name, p),
			...(isViduScript && { role: "prompt" }),
			...(rows && { rows }),
			type: kind,
			required: required.has(name),
			...(p.default !== undefined && p.default !== null ? { default: p.default } : {}),
			...(options?.length ? { options } : {}),
			...(typeof p.minimum === "number" ? { min: p.minimum } : {}),
			...(typeof p.maximum === "number" ? { max: p.maximum } : {}),
			...(typeof p.maxItems === "number" ? { maxItems: p.maxItems } : {}),
			...(p.description ? { note: p.description } : {}),
		});
	}
	if (!fields.length) return null;
	const named = { ...raw, name: raw.name && raw.name !== raw.model_id ? raw.name : (known?.name ?? raw.name) };
	// first + last frame is its own tab when the last frame is a must
	const mode = place.mode === "image" && fields.some((f) => f.role === "lastImage" && f.required) ? "frames" : place.mode;
	const price = Number(raw.base_price);
	const timed = fields.some((f) => f.role === "duration");
	return {
		id: raw.model_id,
		api: "wavespeed",
		kind: place.kind,
		type,
		...(mode ? { mode } : {}),
		title: titleOf(named),
		maker: MAKERS[raw.model_id.split("/")[0]] ?? words(raw.model_id.split("/")[0]),
		note: String(raw.description ?? known?.description ?? "").trim(),
		usd: Number.isFinite(price) && price > 0 ? price : 0,
		unit: raw.unit ?? known?.unit ?? (place.kind === "video" && timed ? "second" : "run"),
		fields,
		spicy: /spicy|uncensored|nsfw/i.test(`${raw.model_id} ${named.name ?? ""}`),
	};
}

// ───────────────────────── values ─────────────────────────

/** What the form holds for a model: settings by the schema's names; files by the schema's names (ids or links). */
export type WsValues = Record<string, unknown>;

const field = (m: Pick<WsGenModel, "fields">, role: WsRole) => m.fields.find((f) => f.role === role);
const ratio = (s: string): number | null => {
	const p = /^(\d+(?:\.\d+)?)\s*[:x*×]\s*(\d+(?:\.\d+)?)$/.exec(s.trim());
	return p && Number(p[2]) > 0 ? Number(p[1]) / Number(p[2]) : null;
};

/** A «W*H» size of the asked shape inside the model's limits (multiples of 16), or the nearest of its listed sizes. */
export function wsSizeFor(f: Pick<WsField, "options" | "min" | "max" | "default">, shape: string): string | undefined {
	const want = ratio(shape);
	if (want === null) return typeof f.default === "string" ? f.default : undefined;
	if (f.options?.length) {
		const sized = f.options.map(String).filter((o) => ratio(o) !== null);
		if (!sized.length) return undefined;
		return sized.reduce((a, b) => (Math.abs(Math.log((ratio(b) as number) / want)) < Math.abs(Math.log((ratio(a) as number) / want)) ? b : a));
	}
	const top = f.max ?? 1536;
	const low = f.min ?? 256;
	const long = Math.min(top, Math.max(low, Number(String(f.default ?? "").split(/[*x×]/)[0]) > 1024 ? top : 1280));
	const fit = (v: number) => Math.min(top, Math.max(low, Math.round(v / 16) * 16));
	const [w, h] = want >= 1 ? [fit(long), fit(long / want)] : [fit(long * want), fit(long)];
	return `${w}*${h}`;
}

/** Where a model starts: its own defaults, and the project's shape when it offers it. */
export function wsDefaults(m: Pick<WsGenModel, "fields" | "kind" | "mode">, portrait = true): WsValues {
	const out: WsValues = {};
	const shape = portrait ? "9:16" : "16:9";
	for (const f of m.fields) {
		if (f.media || f.role === "prompt" || f.role === "negative" || f.role === "seed" || f.role === "loras") continue;
		if (f.role === "aspect" && f.options?.length) out[f.name] = f.options.includes(shape) && m.mode !== "image" && m.mode !== "frames" ? shape : (f.default ?? (f.options.includes(shape) ? shape : f.options[0]));
		else if (f.role === "size" && m.kind === "image") out[f.name] = wsSizeFor(f, shape) ?? f.default;
		else if (f.default !== undefined) out[f.name] = f.default;
		else if (f.role === "duration") out[f.name] = f.options?.length ? (f.options.includes(5) ? 5 : f.options[0]) : f.min && f.min > 5 ? f.min : f.max && f.max < 5 ? f.max : f.min !== undefined || f.max !== undefined ? 5 : undefined;
		else if (f.role === "resolution" && f.options?.length) out[f.name] = f.options[0];
		if (out[f.name] === undefined) delete out[f.name];
	}
	return out;
}

/** The request as WaveSpeed's schema spells it: only its names, each value in its type, lists and ranges respected. */
export function wsInput(m: WsGenModel, values: WsValues, links: Record<string, string[]> = {}): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const f of m.fields) {
		if (f.rows) {
			const rows = wsRowInput(f.rows, f.name, values[f.name] ?? f.default, links);
			if (rows.length) out[f.name] = rows;
			continue;
		}
		if (f.media) {
			const got = (links[f.name] ?? []).filter(Boolean);
			if (!got.length) continue;
			out[f.name] = f.many ? got.slice(0, f.maxItems ?? got.length) : got[0];
			continue;
		}
		const v = values[f.name] ?? (f.role === "prompt" || f.role === "negative" || f.role === "seed" ? undefined : f.default);
		if (v === undefined || v === null || v === "") continue;
		if (f.type === "boolean") out[f.name] = v === true || v === "true";
		else if (f.type === "integer" || f.type === "number") {
			let n = Number(v);
			if (!Number.isFinite(n)) continue;
			if (f.type === "integer") n = Math.round(n);
			if (f.options?.length) n = (f.options.filter((o): o is number => typeof o === "number").reduce<number | undefined>((a, b) => (a === undefined || Math.abs(b - n) < Math.abs(a - n) ? b : a), undefined) ?? n) as number;
			if (f.min !== undefined) n = Math.max(f.min, n);
			if (f.max !== undefined) n = Math.min(f.max, n);
			if (f.role === "seed" && n < 0) continue;
			out[f.name] = n;
		} else if (f.type === "array") {
			if (!Array.isArray(v)) continue;
			const rows = f.role === "loras" ? v.filter((x) => x && typeof x === "object" && typeof (x as { path?: unknown }).path === "string" && (x as { path: string }).path.trim()).map((x) => ({ path: (x as { path: string }).path.trim(), scale: Number.isFinite(Number((x as { scale?: unknown }).scale)) ? Number((x as { scale?: unknown }).scale) : 1 })) : v;
			if (rows.length) out[f.name] = rows.slice(0, f.maxItems ?? rows.length);
		} else {
			const s = String(v).trim();
			if (!s) continue;
			if (f.options?.length && !f.options.map(String).includes(s)) {
				if (f.default !== undefined) out[f.name] = f.default;
				continue;
			}
			out[f.name] = s;
		}
	}
	if (m.id === PIXVERSE_V6_REFERENCE && out.videos) out.duration = 0;
	return out;
}

/** An English sentence for the page (t() with `vars`) and the server's error, or null when the run can start. */
export type WsProblem = { text: string; vars?: Record<string, string | number> } | null;

/** What is missing before a run: `have` is how many files each file input got. */
export function wsProblem(m: WsGenModel, values: WsValues, have: Record<string, number> = {}): WsProblem {
	for (const f of m.fields) {
		if (f.rows) {
			const problem = wsRowsProblem(f.rows, f.name, f.required, values[f.name] ?? f.default, have);
			if (problem) return problem;
			continue;
		}
		const n = have[f.name] ?? 0;
		if (f.media && f.many && f.maxItems && n > f.maxItems) return { text: f.media === "image" ? "{model} takes {n} pictures at most." : f.media === "video" ? "{model} takes {n} clips at most." : "{model} takes {n} sounds at most.", vars: { model: m.title, n: f.maxItems } };
		if (!f.required) continue;
		if (f.media) {
			if (n > 0) continue;
			if (f.imageOrVideo) return { text: "Pick a reference picture or clip." };
			if (Object.hasOwn(MEDIA_LABELS, f.name)) return { text: "Choose a file for {name}.", vars: { name: wsLabel(f, m) } };
			if (f.role === "lastImage") return { text: "Pick the last frame." };
			if (f.media === "image") return { text: f.many ? "Pick at least one reference picture." : m.kind === "image" ? "Pick the picture to change." : m.mode === "avatar" ? "Pick the photo of the person." : m.mode === "motion" ? "Pick the photo of the character." : "Pick the start frame." };
			if (f.media === "video") return { text: m.mode === "edit" ? "Pick the clip to change." : m.mode === "extend" ? "Pick the clip to continue." : m.mode === "motion" ? "Pick the clip with the motion." : "Pick the clip." };
			return { text: "Pick the sound." };
		}
		const v = values[f.name] ?? f.default;
		if (v === undefined || v === null || String(v).trim() === "") return f.role === "prompt" ? { text: m.kind === "image" ? "Describe what to generate." : m.mode === "edit" ? "Describe what to change." : "Describe what happens in the shot." } : { text: "Set «{name}».", vars: { name: wsLabel(f, m) } };
	}
	if (m.id === PIXVERSE_V6_REFERENCE && !(have.videos > 0) && !(Array.isArray(values.images) && values.images.length)) return { text: "Pick a reference picture or clip." };
	return null;
}

/** The seconds a run is billed for when the price is per second: the length asked, else the clip's or the sound's. */
export function wsSeconds(m: WsGenModel, values: WsValues, mediaSeconds?: number): number {
	const d = field(m, "duration");
	const asked = d ? Number(values[d.name] ?? d.default) : Number.NaN;
	if (Number.isFinite(asked) && asked > 0) return asked;
	if (mediaSeconds && mediaSeconds > 0) return Math.max(1, Math.ceil(mediaSeconds - 0.1));
	return 5;
}

/** WaveSpeed's list price of this run (its own quote is the exact one: this is the «from» and the sort key). */
export function wsListPrice(m: WsGenModel, values: WsValues = {}, mediaSeconds?: number): number {
	if (!m.usd) return 0;
	return Math.round((m.unit === "second" ? m.usd * wsSeconds(m, values, mediaSeconds) : m.usd) * 1e6) / 1e6;
}

/** US dollars per second of video (a per-run model: its run over its default length) or per picture: what lists sort by. */
export function wsRate(m: WsGenModel): number {
	if (m.kind === "image" || m.unit === "second") return m.usd;
	return m.usd / Math.max(1, wsSeconds(m, wsDefaults(m)));
}

/** Whether the price follows the length of a clip or sound that is sent (its link must exist before WaveSpeed can quote it). */
export const wsPricedByMedia = (m: WsGenModel, have: Record<string, number> = {}): boolean => m.fields.some((f) => (f.media === "video" || f.media === "audio") && (f.required || (have[f.name] ?? 0) > 0));

// ───────────────────────── the generic request (Claude's, the kie.ai fallback) ─────────────────────────

/** A request in Gaziyav's own words, whichever API runs it (cloud/server.ts GenerateInput's fields). */
export interface WsGeneric {
	prompt?: string;
	aspect_ratio?: string;
	duration_seconds?: number;
	quality?: string;
	generate_audio?: boolean;
	seed?: number;
	negative_prompt?: string;
	character_orientation?: string;
	keep_sound?: boolean;
	image_asset_ids?: string[];
	end_image_asset_ids?: string[];
	reference_asset_ids?: string[];
	video_asset_ids?: string[];
	audio_asset_ids?: string[];
}

/** Gaziyav's words → this model's own inputs (by role); what the model has no input for is left out. */
export function wsFromGeneric(m: WsGenModel, g: WsGeneric): { values: WsValues; media: Record<string, string[]> } {
	const values: WsValues = {};
	const media: Record<string, string[]> = {};
	const put = (role: WsRole, v: unknown) => {
		const f = field(m, role);
		if (f && v !== undefined && v !== null && v !== "") values[f.name] = v;
	};
	put("prompt", g.prompt?.trim());
	put("negative", g.negative_prompt?.trim());
	put("duration", g.duration_seconds);
	put("resolution", g.quality);
	put("seed", g.seed);
	put("sound", g.generate_audio);
	const aspect = field(m, "aspect");
	const size = field(m, "size");
	if (g.aspect_ratio) {
		if (aspect) values[aspect.name] = g.aspect_ratio;
		else if (size) {
			const s = wsSizeFor(size, g.aspect_ratio);
			if (s) values[size.name] = s;
		}
	}
	const named = (name: string) => m.fields.find((f) => f.name === name);
	if (g.character_orientation && named("character_orientation")) values.character_orientation = g.character_orientation;
	if (g.keep_sound !== undefined) {
		if (named("keep_original_sound")) values.keep_original_sound = g.keep_sound;
		else if (named("audio_setting")) values.audio_setting = g.keep_sound ? "origin" : "auto";
	}
	const candidates = (roles: WsRole[]) => m.fields.filter(f => !f.imageOrVideo && roles.includes(f.role) && (!MEDIA_LABELS[f.name] || f.required || f.name === "start_image" || f.name === "keyframe_images"));
	const fill = (fields: WsField[], source: string[]) => {
		for (const f of fields) {
			if (!source.length) break;
			media[f.name] = source.splice(0, f.many ? f.maxItems ?? source.length : 1);
		}
	};
	const pictures = [...(g.image_asset_ids ?? [])];
	const refs = [...(g.reference_asset_ids ?? [])];
	const singles = candidates(["image"]);
	const lists = candidates(["images"]);
	fill(singles, pictures.length || lists.length ? pictures : refs);
	fill(lists, [...refs, ...pictures]);
	fill(candidates(["lastImage"]), [...(g.end_image_asset_ids ?? [])]);
	fill(candidates(["video", "videos"]), [...(g.video_asset_ids ?? [])]);
	fill(candidates(["audio", "audios"]), [...(g.audio_asset_ids ?? [])]);
	const mixed = m.fields.find(f => f.imageOrVideo);
	if (mixed) fill([mixed], [...refs, ...pictures, ...(g.video_asset_ids ?? []).slice(0, mixed.maxVideoItems)]);
	return { values, media };
}

/** This model's own inputs → Gaziyav's words (the same request for another API's model: the kie.ai fallback). */
export function wsToGeneric(m: WsGenModel, values: WsValues, media: Record<string, string[]>): WsGeneric {
	const of = (role: WsRole) => {
		const f = field(m, role);
		return f ? values[f.name] : undefined;
	};
	const files = (...roles: WsRole[]) => roles.flatMap((r) => m.fields.filter((f) => f.role === r).flatMap((f) => media[f.name] ?? []));
	const size = of("size");
	const shape = typeof of("aspect") === "string" ? (of("aspect") as string) : typeof size === "string" && ratio(size) !== null ? nearestShape(ratio(size) as number) : undefined;
	const out: WsGeneric = {};
	if (typeof of("prompt") === "string") out.prompt = of("prompt") as string;
	if (typeof of("negative") === "string") out.negative_prompt = of("negative") as string;
	if (Number(of("duration")) > 0) out.duration_seconds = Number(of("duration"));
	if (typeof of("resolution") === "string") out.quality = of("resolution") as string;
	if (typeof of("sound") === "boolean") out.generate_audio = of("sound") as boolean;
	if (shape) out.aspect_ratio = shape;
	const first = files("image");
	const more = files("images");
	if (m.mode === "reference" || m.kind === "image") {
		const all = [...more, ...first];
		if (all.length) out[m.kind === "image" ? "image_asset_ids" : "reference_asset_ids"] = all;
	} else if (first.length || more.length) out.image_asset_ids = [first[0] ?? more[0]];
	if (files("lastImage").length) out.end_image_asset_ids = files("lastImage").slice(0, 1);
	if (files("video", "videos").length) out.video_asset_ids = files("video", "videos").slice(0, 1);
	if (files("audio", "audios").length) out.audio_asset_ids = files("audio", "audios").slice(0, 1);
	return out;
}

const SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3", "21:9"];
const nearestShape = (r: number) => SHAPES.reduce((a, b) => (Math.abs(Math.log((ratio(b) as number) / r)) < Math.abs(Math.log((ratio(a) as number) / r)) ? b : a));

/** The limits Claude's tools and price_plan read (the same shape kie.ai's models give). */
export function wsLimits(m: WsGenModel) {
	const d = field(m, "duration");
	const many = field(m, "images");
	const durations = d?.options?.length ? d.options.map(Number) : d && d.min !== undefined && d.max !== undefined && d.max - d.min <= 60 ? Array.from({ length: Math.round(d.max - d.min) + 1 }, (_, i) => (d.min as number) + i).filter((n) => n > 0) : [];
	const size = field(m, "size");
	return {
		max_prompt_characters: 5000,
		max_reference_images: many ? (many.maxItems ?? 4) : field(m, "image") ? 1 : 0,
		supported_aspect_ratios: (field(m, "aspect")?.options ?? (size && !size.options?.length ? SHAPES.slice(0, 6) : [])).map(String).filter((a) => a !== "auto" && a !== "adaptive"),
		supported_durations_seconds: durations,
		supported_qualities: (field(m, "resolution")?.options ?? []).map(String),
	};
}

// ───────────────────────── words ─────────────────────────

// A media kind selects a picker. The field name identifies what the provider actually does with that file.
const MEDIA_LABELS: Record<string, string> = {
	product_image: "Product photo",
	clothes_images: "Clothing references",
	mask_url: "Image mask",
	mask_image: "Image mask",
	mask_video: "Video mask",
	markup_image: "Marked-up image",
	control_image: "Control image",
	presenter_image: "Presenter photo",
	presenter_audio: "Presenter voice",
	guest_image: "Guest photo",
	guest_audio: "Guest voice",
	background_music: "Background music",
	background: "Background image",
	left_audio: "Left speaker audio",
	right_audio: "Right speaker audio",
	keyframe_images: "Keyframe images",
	start_image: "First frame",
};

const OPTION_LABELS: Record<string, string> = {
	shot_type: "Several shots",
	enable_prompt_expansion: "Expand the prompt",
	prompt_optimizer: "Expand the prompt",
	enable_web_search: "Web search",
	enable_image_search: "Picture search",
	output_format: "File format",
	background: "Background",
	num_inference_steps: "Steps",
	guidance_scale: "Prompt strength",
	keep_original_sound: "Keep the clip's sound",
	audio_setting: "Keep the clip's sound",
	character_orientation: "Which way the character faces",
	num_images: "Pictures",
	enable_safety_checker: "Safety check",
	camera_fixed: "Still camera",
	loras: "LoRA",
	high_noise_loras: "LoRA (high noise)",
	low_noise_loras: "LoRA (low noise)",
};

/** The English name of an input on the form (t() translates the known ones; a name never seen stays as WaveSpeed has it). */
export function wsLabel(f: WsField, m: Pick<WsGenModel, "kind" | "mode">): string {
	if (f.rows) return f.rows.title;
	if (f.imageOrVideo) return "Reference pictures or clips";
	if (f.media && Object.hasOwn(MEDIA_LABELS, f.name)) return MEDIA_LABELS[f.name];
	switch (f.role) {
		case "prompt":
			return "Description";
		case "negative":
			return "Avoid: blur, extra fingers, text…";
		case "image":
			return m.kind === "image" ? "Picture to change" : m.mode === "avatar" ? "Photo of the person" : m.mode === "motion" ? "Photo of the character" : m.mode === "frames" ? "First frame" : m.mode === "edit" || m.mode === "reference" ? "Style picture" : "Start frame";
		case "lastImage":
			return "Last frame";
		case "images":
			return "Reference picture";
		case "video":
			return m.mode === "edit" ? "Clip to change" : m.mode === "extend" ? "Clip to continue" : m.mode === "motion" ? "Clip with the motion" : "Reference clip";
		case "videos":
			return "Reference clip";
		case "audio":
			return m.mode === "avatar" ? "Voice or song" : "Reference sound";
		case "audios":
			return "Reference sound";
		case "duration":
			return "Clip length";
		case "aspect":
			return "Frame shape";
		case "size":
			return "Size";
		case "resolution":
			return "Resolution";
		case "seed":
			return "Seed: random";
		case "sound":
			return "Sound";
		default:
			return OPTION_LABELS[f.name] ?? words(f.name);
	}
}

// Modal video models behind the legacy fal-named catalog and form helpers.
// Only modes backed by a real bundled Modal worker are listed; legacy provider ids are types, not routing choices.
import { wsCatalog } from "@/wavespeed/gen-catalog";
import type { GenerationBackend } from "@/ai/generation-backend";
import { wsDefaults, wsFromGeneric, wsInput, wsLimits, type WsGenModel } from "@/wavespeed/schema";

type SharedMode = "text" | "image" | "frames" | "reference" | "motion" | "edit" | "avatar";
export type VideoMode = SharedMode | "extend";

export const VIDEO_MODES: { id: SharedMode; label: string; note: string }[] = [
	{ id: "text", label: "Text", note: "A clip from a description" },
	{ id: "image", label: "Image", note: "A picture comes to life: it is the first frame" },
	{ id: "frames", label: "Frames", note: "From the first frame to the last one" },
	{ id: "reference", label: "Reference", note: "Your subjects or style from pictures, in a new scene" },
	{ id: "motion", label: "Motion", note: "The person in a photo moves like the one in a clip" },
	{ id: "edit", label: "Restyle", note: "The same clip, restyled or changed by a description" },
	{ id: "avatar", label: "Avatar", note: "A photo talks or sings to a sound" },
];

/** Legacy mode metadata; it is not returned unless a real Modal model supports it. */
export const KIE_ONLY_MODES: { id: VideoMode; label: string; note: string }[] = [{ id: "extend", label: "Extend", note: "Your clip goes on: say what happens next" }];

export interface VideoOptions {
	prompt?: string;
	duration?: number;
	aspect?: string;
	resolution?: string;
	audio?: boolean;
	seed?: number;
	negative?: string;
	orientation?: "image" | "video";
	keepSound?: boolean;
	inputSeconds?: number;
	images?: number;
}

export interface VideoUrls {
	image?: string;
	end?: string;
	images?: string[];
	video?: string;
	audio?: string;
}

export interface VideoHave {
	image?: boolean;
	end?: boolean;
	images?: number;
	video?: boolean;
	audio?: boolean;
}

export interface VideoModel {
	id: string;
	mode: VideoMode;
	family: string;
	title: string;
	maker: string;
	note: string;
	rate: Record<string, number>;
	soundRate?: Record<string, number>;
	extraImages?: { free: number; usd: number };
	durations?: number[];
	aspects?: string[];
	resolutions?: string[];
	sound?: { default: boolean };
	seed?: boolean;
	negative?: boolean;
	maxImages?: number;
	refName?: string;
	input?: { min?: number; max?: number; maxAt?: Record<string, number> };
	picture?: boolean;
	keepSound?: boolean;
	orientation?: boolean;
	maxPrompt?: number;
	noPrompt?: boolean;
	api?: "kie" | "argo" | "wavespeed" | "modal";
	priceOf?: (o: VideoOptions) => number;
	clipSeconds?: (o: VideoOptions) => number;
	build: (o: VideoOptions, u: VideoUrls) => Record<string, unknown>;
}

const field = (m: WsGenModel, role: string) => m.fields.find((f) => f.role === role);
const familyOf = (id: string) => id.replace(/\/(?:text|image|frames|reference)$/, "");

function modalInput(model: WsGenModel, o: VideoOptions, u: VideoUrls): Record<string, unknown> {
	const generic = wsFromGeneric(model, {
		prompt: o.prompt,
		duration_seconds: o.duration,
		aspect_ratio: o.aspect,
		quality: o.resolution,
		generate_audio: o.audio,
		seed: o.seed,
		negative_prompt: o.negative,
		character_orientation: o.orientation,
		keep_sound: o.keepSound,
		...(u.image ? { image_asset_ids: [u.image] } : {}),
		...(u.end ? { end_image_asset_ids: [u.end] } : {}),
		...(u.images?.length ? { reference_asset_ids: u.images } : {}),
		...(u.video ? { video_asset_ids: [u.video] } : {}),
		...(u.audio ? { audio_asset_ids: [u.audio] } : {}),
	});
	return wsInput(model, { ...wsDefaults(model), ...generic.values }, generic.media);
}

export function asVideoModel(model: WsGenModel): VideoModel | null {
	if (model.kind !== "video" || !model.mode) return null;
	const limits = wsLimits(model);
	const resolutions = model.api === "modal" ? limits.supported_qualities.filter((value) => value === "480p" || value === "720p") : limits.supported_qualities;
	const durations = limits.supported_durations_seconds.filter((value) => Number.isFinite(value) && value > 0);
	const sound = field(model, "sound");
	const images = field(model, "images");
	const rate = Object.fromEntries(["", ...resolutions].map((resolution) => [resolution, model.usd]));
	return {
		id: model.id,
		mode: model.mode,
		family: familyOf(model.id),
		title: model.title,
		maker: model.maker,
		note: model.note,
		api: model.api ?? "wavespeed",
		rate,
		...(model.unit === "run" && { priceOf: () => model.usd }),
		...(durations.length ? { durations } : {}),
		...(limits.supported_aspect_ratios.length ? { aspects: limits.supported_aspect_ratios } : {}),
		...(resolutions.length ? { resolutions } : {}),
		...(sound ? { sound: { default: sound.default === true } } : {}),
		...(field(model, "seed") ? { seed: true } : {}),
		...(field(model, "negative") ? { negative: true } : {}),
		...(images ? { maxImages: images.maxItems ?? 1 } : {}),
		...(!field(model, "prompt") && { noPrompt: true }),
		maxPrompt: limits.max_prompt_characters,
		build: (options, urls) => modalInput(model, options, urls),
	};
}

const ALL_MODELS = wsCatalog().flatMap((model) => {
	const converted = asVideoModel(model);
	return converted ? [converted] : [];
});
let paidVideoModels: VideoModel[] | undefined;
const waveVideoModels = () => paidVideoModels ??= wsCatalog("wavespeed").flatMap((model) => asVideoModel(model) ?? []);

export const VIDEO_MODELS: VideoModel[] = ALL_MODELS;

const PREFERRED: Partial<Record<VideoMode, string>> = {
	text: "modal/h3-video-quick/text",
	image: "modal/h3-video-quick/image",
	frames: "modal/h3-video-quick/frames",
	reference: "modal/h3-video-ref-quick/reference",
	extend: "modal/h3-video-extend/extend",
};

export const VIDEO_DEFAULTS: Partial<Record<VideoMode, string>> = Object.fromEntries(
	[...VIDEO_MODES, ...KIE_ONLY_MODES].flatMap(({ id }) => {
		const preferred = PREFERRED[id];
		const model = ALL_MODELS.find((m) => m.id === preferred) ?? ALL_MODELS.find((m) => m.mode === id);
		return model ? [[id, model.id]] : [];
	}),
);

/** Legacy provider ids remain in this union so saved projects and old callers still compile. */
export type AiApi = "fal" | "kie" | "argo" | "wavespeed" | "own" | "modal";
export interface Keys {
	backend?: GenerationBackend;
	fal?: boolean;
	kie: boolean;
	argo?: boolean;
	wavespeed?: boolean;
	own?: boolean;
	modal?: boolean;
}

export const onOffer = (keys?: Keys): AiApi[] => [keys?.backend ?? "wavespeed"];
export const manyKeys = (_keys?: Keys): boolean => false;
export const videoCatalog = (keys?: Keys): VideoModel[] => (keys?.backend ?? "wavespeed") === "wavespeed" ? waveVideoModels() : ALL_MODELS;
export const videoDefaultsOf = (keys?: Keys): Partial<Record<VideoMode, string>> =>
	(keys?.backend ?? "wavespeed") === "wavespeed"
		? Object.fromEntries(videoModes(keys).map(({ id }) => [id, videoModelsFor(id, keys)[0]?.id]))
		: { ...VIDEO_DEFAULTS };

/** Unsupported modes have no tab and no substitute model. */
export const videoModes = (keys?: Keys): { id: VideoMode; label: string; note: string }[] => {
	const have = new Set(videoCatalog(keys).map((m) => m.mode));
	return [...VIDEO_MODES, ...KIE_ONLY_MODES].filter((mode) => have.has(mode.id));
};

export const videoModelsFor = (mode: VideoMode, keys?: Keys): VideoModel[] => videoCatalog(keys).filter((m) => m.mode === mode);
export const videoModel = (id: string | undefined): VideoModel | undefined => id?.startsWith("modal/") ? ALL_MODELS.find((m) => m.id === id) : id ? waveVideoModels().find((m) => m.id === id) : undefined;
export const endpointOf = (m: VideoModel): string => m.id;
export const inMode = (m: VideoModel, mode: VideoMode): VideoModel | undefined => (m.mode === mode ? m : (m.api === "wavespeed" ? waveVideoModels() : ALL_MODELS).find((x) => x.family === m.family && x.mode === mode));
export const isVideoMode = (v: unknown): v is VideoMode => VIDEO_MODES.some((m) => m.id === v) || KIE_ONLY_MODES.some((m) => m.id === v);
export const takesPrompt = (m: Pick<VideoModel, "noPrompt">): boolean => !m.noPrompt;

export function videoModelTitle(id: string | undefined): string | undefined {
	if (!id) return undefined;
	return (videoModel(id) ?? ALL_MODELS.find((m) => m.family === id))?.title;
}

export function defaultDuration(m: Pick<VideoModel, "durations">): number {
	const durations = m.durations ?? [];
	if (!durations.length) return 5;
	if (durations.includes(5)) return 5;
	return durations.reduce((a, b) => (Math.abs(b - 5) < Math.abs(a - 5) || (Math.abs(b - 5) === Math.abs(a - 5) && b < a) ? b : a));
}

export function videoDefaults(m: VideoModel, portrait = true): VideoOptions {
	const aspects = m.aspects ?? [];
	const follow = aspects.find((a) => a === "auto" || a === "adaptive");
	const shape = portrait ? "9:16" : "16:9";
	const pictureLed = m.mode === "image" || m.mode === "frames";
	return {
		duration: m.durations ? defaultDuration(m) : undefined,
		aspect: aspects.length ? (pictureLed && follow ? follow : aspects.includes(shape) ? shape : (follow ?? aspects[0])) : undefined,
		resolution: m.resolutions?.[0],
		audio: m.sound?.default ?? false,
		orientation: m.orientation ? "video" : undefined,
		keepSound: m.keepSound ? true : undefined,
	};
}

export function inputMax(m: VideoModel, o: VideoOptions): number | undefined {
	const at = m.input?.maxAt;
	if (at) return at[(m.orientation ? (o.orientation ?? "video") : (o.resolution ?? m.resolutions?.[0])) ?? ""] ?? m.input?.max;
	return m.input?.max;
}

export function cleanVideoOptions(m: VideoModel, o: VideoOptions): VideoOptions {
	const defaults = videoDefaults(m);
	const pick = <T,>(value: T | undefined, list: T[] | undefined, fallback: T | undefined) => (list?.length ? (value !== undefined && list.includes(value) ? value : fallback) : undefined);
	return {
		prompt: takesPrompt(m) ? o.prompt : undefined,
		duration: pick(o.duration, m.durations, defaults.duration),
		aspect: pick(o.aspect, m.aspects, defaults.aspect),
		resolution: pick(o.resolution, m.resolutions, defaults.resolution),
		audio: m.sound ? (o.audio ?? m.sound.default) : undefined,
		seed: m.seed && Number.isInteger(o.seed) && (o.seed as number) >= 0 ? o.seed : undefined,
		negative: m.negative ? o.negative?.trim() || undefined : undefined,
		orientation: m.orientation ? (o.orientation === "image" ? "image" : "video") : undefined,
		keepSound: m.keepSound ? (o.keepSound ?? true) : undefined,
		inputSeconds: o.inputSeconds,
		images: o.images,
	};
}

function urlsFor(m: VideoModel, u: VideoUrls): VideoUrls {
	switch (m.mode) {
		case "text":
			return {};
		case "image":
			return { image: u.image };
		case "frames":
			return { image: u.image, end: u.end };
		case "reference":
			return { images: u.images, video: u.video, audio: u.audio };
		case "motion":
			return { image: u.image, video: u.video };
		case "edit":
			return { video: u.video, image: m.picture ? u.image : undefined };
		case "extend":
			return { video: u.video };
		case "avatar":
			return { image: u.image, audio: u.audio };
	}
}

export const videoInput = (m: VideoModel, o: VideoOptions, u: VideoUrls): Record<string, unknown> => m.build(cleanVideoOptions(m, o), urlsFor(m, u));
export const lengthFromInput = (mode: VideoMode): boolean => mode === "motion" || mode === "edit" || mode === "avatar";

export function videoRate(m: VideoModel, o: VideoOptions = {}): number {
	if (m.priceOf) {
		const clean = cleanVideoOptions(m, o);
		return m.priceOf(clean) / Math.max(1, videoSeconds(m, clean));
	}
	const table = o.audio && m.soundRate ? m.soundRate : m.rate;
	const resolution = o.resolution && o.resolution in table ? o.resolution : (m.resolutions?.find((r) => r in table) ?? "");
	return table[resolution] ?? table[""] ?? Object.values(table)[0] ?? 0;
}

export function videoSeconds(m: VideoModel, o: VideoOptions = {}): number {
	if (lengthFromInput(m.mode)) {
		const seconds = Math.max(1, Math.ceil((o.inputSeconds ?? 5) - 0.1));
		const max = inputMax(m, o);
		return max ? Math.min(seconds, max) : seconds;
	}
	if (m.clipSeconds) return m.clipSeconds(o);
	const duration = o.duration ?? defaultDuration(m);
	return m.durations?.length && !m.durations.includes(duration) ? defaultDuration(m) : duration;
}

export function videoPrice(m: VideoModel, raw: VideoOptions = {}): number {
	const options = cleanVideoOptions(m, raw);
	if (m.priceOf) return m.priceOf(options);
	const extra = m.extraImages ? Math.max(0, (options.images ?? 0) - m.extraImages.free) * m.extraImages.usd : 0;
	return Math.round((videoRate(m, options) * videoSeconds(m, options) + extra) * 10000) / 10000;
}

export type VideoProblem = { text: string; vars?: Record<string, string | number> } | null;

export function videoProblem(m: VideoModel, o: VideoOptions, have: VideoHave): VideoProblem {
	const prompt = takesPrompt(m) ? (o.prompt ?? "").trim() : "";
	const promptOptional = m.mode === "motion" || m.mode === "avatar" || !takesPrompt(m);
	const max = m.maxPrompt ?? 2000;
	if (prompt.length > max) return { text: "The description is too long for {model}: {n} characters, {max} at most.", vars: { model: m.title, n: prompt.length, max } };
	switch (m.mode) {
		case "image":
			if (!have.image) return { text: "Pick the start frame." };
			break;
		case "frames":
			if (!have.image || !have.end) return { text: "Pick the first and the last frame." };
			break;
		case "reference":
			if (!have.images) return { text: "Pick at least one reference picture." };
			if (m.maxImages && have.images && have.images > m.maxImages) return { text: "{model} takes {n} pictures at most.", vars: { model: m.title, n: m.maxImages } };
			break;
		case "motion":
			if (!have.image) return { text: "Pick the photo of the character." };
			if (!have.video) return { text: "Pick the clip with the motion." };
			break;
		case "edit":
			if (!have.video) return { text: "Pick the clip to change." };
			break;
		case "extend":
			if (!have.video) return { text: "Pick the clip to continue." };
			if (prompt.length < 3) return { text: "Describe what happens next." };
			break;
		case "avatar":
			if (!have.image) return { text: "Pick the photo of the person." };
			if (!have.audio) return { text: "Pick the sound." };
			break;
	}
	if (!promptOptional && !prompt) return { text: m.mode === "edit" ? "Describe what to change." : "Describe what happens in the shot." };
	if (lengthFromInput(m.mode) && o.inputSeconds !== undefined) {
		const top = inputMax(m, o);
		const what = m.mode === "avatar" ? "sound" : "clip";
		if (top && o.inputSeconds > top + 0.1) return { text: what === "sound" ? "The sound is {s} s long; {model} takes {max} s at most. Pick a shorter one." : "The clip is {s} s long; {model} takes {max} s at most. Trim it on the timeline and pick the selected clip.", vars: { s: Math.round(o.inputSeconds * 10) / 10, model: m.title, max: top } };
		if (m.input?.min && o.inputSeconds < m.input.min - 0.05) return { text: "{model} needs at least {min} s.", vars: { model: m.title, min: m.input.min } };
	}
	return null;
}

export function priceParts(m: VideoModel, raw: VideoOptions): { rate: number; seconds: number; extra: number; total: number } {
	const options = cleanVideoOptions(m, raw);
	const extra = m.extraImages ? Math.max(0, (options.images ?? 0) - m.extraImages.free) * m.extraImages.usd : 0;
	return { rate: videoRate(m, options), seconds: videoSeconds(m, options), extra, total: videoPrice(m, options) };
}

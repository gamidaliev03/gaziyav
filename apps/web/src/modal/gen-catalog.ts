import type { VideoMode } from "@/fal/video";
import type { FalModel } from "@/fal/models";
import type { WsField, WsGenModel, WsRole } from "@/wavespeed/schema";
import { MODAL_PREFIX, modalEstimateUsd, modalParam, modalRawModels, type ModalRawModel } from "./models";

const ROLE: Record<string, WsRole> = {
	prompt: "prompt",
	negative: "negative",
	duration: "duration",
	duration_max: "duration",
	aspect: "aspect",
	size: "size",
	size_hd: "size",
	resolution: "resolution",
	resolution_max: "resolution",
	seed: "seed",
	audio: "sound",
};

const INPUT_ROLE: Record<string, { role: WsRole; media: "image" | "video" | "audio"; many?: boolean }> = {
	images: { role: "images", media: "image", many: true },
	first_frame: { role: "image", media: "image" },
	last_frame: { role: "lastImage", media: "image" },
	ref_images: { role: "images", media: "image", many: true },
	video: { role: "video", media: "video" },
	ref_videos: { role: "videos", media: "video", many: true },
	audio: { role: "audio", media: "audio" },
	ref_audios: { role: "audios", media: "audio", many: true },
};

function paramsFor(raw: ModalRawModel): WsField[] {
	return (raw.params ?? []).flatMap((name): WsField[] => {
		const p = modalParam(name);
		const type = p.type === "int" || p.type === "seed" ? "integer" : p.type === "float" ? "number" : p.type === "bool" ? "boolean" : "string";
		let options = Array.isArray(p.options) ? p.options.filter((v): v is string | number => typeof v === "string" || typeof v === "number") : undefined;
		// The owner explicitly removed slow MiniMax 1080p/2K generation. 480p/720p are the only video choices.
		if (raw.kind === "video" && (name === "resolution" || name === "resolution_max")) options = (options ?? ["480p", "720p"]).filter((v) => ["480p", "720p"].includes(String(v)));
		const value = raw.defaults?.[name] ?? p.default;
		const safeDefault = raw.kind === "video" && (name === "resolution" || name === "resolution_max") && value && !options?.includes(value as string | number) ? "720p" : value;
		return [{
			name,
			role: ROLE[name] ?? "option",
			type,
			required: !!p.required,
			...(safeDefault !== undefined ? { default: safeDefault } : {}),
			...(options?.length ? { options } : {}),
			...(typeof p.min === "number" ? { min: p.min } : {}),
			...(typeof p.max === "number" ? { max: p.max } : {}),
			...(p.help ? { note: p.help } : {}),
		}];
	});
}

function inputsFor(raw: ModalRawModel, names: string[], forceRequired: boolean): WsField[] {
	return names.flatMap((name): WsField[] => {
		const rule = raw.inputs?.[name];
		const role = INPUT_ROLE[name];
		if (!rule || !role || rule.max === 0) return [];
		return [{
			name,
			role: role.role,
			type: role.many ? "array" : "string",
			required: forceRequired || !!rule.required || Number(rule.min ?? 0) > 0,
			media: role.media,
			...(role.many ? { many: true } : {}),
			...(rule.max !== undefined ? { maxItems: rule.max } : {}),
		}];
	});
}

function videoModes(raw: ModalRawModel): VideoMode[] {
	if (raw.task === "h3_reference" || raw.mode === "r2v") return ["reference"];
	if (raw.task === "h3_extend" || raw.mode === "extend") return ["extend"];
	const modes: VideoMode[] = ["text", "image"];
	if (raw.inputs?.last_frame && raw.mode?.includes("flf2v")) modes.push("frames");
	if (raw.inputs?.video) modes.push("extend");
	return modes;
}

function generator(raw: ModalRawModel, mode?: VideoMode): WsGenModel {
	const isVideo = raw.kind === "video";
	const selected = mode ?? "text";
	const inputNames = !isVideo
		? Object.keys(raw.inputs ?? {})
		: selected === "reference"
			? ["ref_images", "ref_videos", "ref_audios"]
			: selected === "image"
				? ["first_frame"]
				: selected === "frames"
					? ["first_frame", "last_frame"]
					: selected === "extend"
						? ["video"]
						: [];
	const id = `${MODAL_PREFIX}${raw.id}${isVideo ? `/${selected}` : ""}`;
	const estimate = modalEstimateUsd(raw);
	const seconds = Math.max(1, Number(raw.defaults?.duration ?? raw.defaults?.duration_max ?? 5));
	return {
		id,
		api: "modal",
		kind: isVideo ? "video" : "image",
		type: raw.kind === "image_edit" ? "image-to-image" : isVideo ? `${selected}-to-video` : "text-to-image",
		...(isVideo ? { mode: selected } : {}),
		title: raw.title,
		maker: raw.maker ?? "Open source",
		note: raw.description ?? "",
		usd: isVideo ? estimate / seconds : estimate,
		unit: isVideo ? "second" : "run",
		fields: [...paramsFor(raw), ...inputsFor(raw, inputNames, isVideo && selected !== "text" && selected !== "reference")],
		spicy: false,
	};
}

let cached: WsGenModel[] | undefined;
export function modalGenModels(): WsGenModel[] {
	cached ??= modalRawModels().flatMap((raw) => {
		if (raw.kind === "image" || raw.kind === "image_edit") return [generator(raw)];
		if (raw.kind === "video") return videoModes(raw).map((mode) => generator(raw, mode));
		return [];
	});
	return cached;
}

export const modalGenModel = (id: string | undefined) => id ? modalGenModels().find((m) => m.id === id) : undefined;
export const modalGenModelsFor = (kind: "image" | "video", mode?: VideoMode) => modalGenModels().filter((m) => m.kind === kind && (kind === "image" || !mode || m.mode === mode));

export function modalGenAsFal(model: WsGenModel): FalModel {
	return {
		id: model.id,
		api: model.api ?? "wavespeed",
		task: model.kind,
		title: model.title,
		maker: model.maker,
		note: model.note,
		unit: model.kind === "image" ? "image" : model.unit === "run" ? "clip" : "second",
		usd: model.usd,
	};
}

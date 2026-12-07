import type { FalModel } from "@/fal/models";
import catalogJson from "./models.json";

export const MODAL_PREFIX = "modal/";
export const MODAL_TTS = "modal/qwen3-tts";
export const MODAL_CLONE = "modal/qwen3-tts-clone";

export interface ModalParamDef {
	label?: string;
	type?: string;
	default?: unknown;
	options?: unknown[];
	min?: number;
	max?: number;
	max_length?: number;
	step?: number;
	required?: boolean;
	advanced?: boolean;
	help?: string;
}

export interface ModalRawModel {
	id: string;
	title: string;
	maker?: string;
	kind: "image" | "image_edit" | "video" | "tts" | "lipsync" | string;
	task: string;
	mode?: string;
	badge?: string;
	description?: string;
	gpu?: string;
	gpu_options?: string[];
	estimate_seconds?: number;
	benchmark_revision?: string;
	weights?: string[];
	params?: string[];
	defaults?: Record<string, unknown>;
	inputs?: Record<string, { min?: number; max?: number; required?: boolean }>;
	max_input_seconds?: Record<string, number>;
	hidden?: boolean;
	license?: string;
	license_note?: string;
}

interface ModalCatalog {
	gpus: Record<string, { usd_per_sec?: number; vram_gb?: number; label?: string }>;
	planner?: {
		benchmarks?: Record<string, Record<string, { ok: boolean; revision: string; setup_seconds: number; load_seconds: number; generation_seconds: number }>>;
	};
	param_defs: Record<string, ModalParamDef>;
	models: ModalRawModel[];
}

export const modalCatalog = catalogJson as unknown as ModalCatalog;
export const modalRawModels = () => modalCatalog.models.filter((m) => !m.hidden);
export const modalParam = (name: string): ModalParamDef => modalCatalog.param_defs[name] ?? {};
export const modalRawModel = (id: string | undefined) => modalRawModels().find((m) => m.id === id);

/** A conservative bundled estimate. The backend replaces it with measured GPU timings when available. */
export function modalEstimateUsd(model: ModalRawModel): number {
	const rate = Number(modalCatalog.gpus[model.gpu ?? ""]?.usd_per_sec ?? 0);
	return Math.max(0, rate * Number(model.estimate_seconds ?? 0));
}

/** GPU cost estimate with the checkpoint on the Volume and a cold worker. Mirrors the Qwen planner in studio/registry.py. */
export function modalSpeechEstimateUsd(chars: number): number {
	const model = modalRawModel("qwen3-tts");
	const gpu = model?.gpu ?? "";
	const rate = modalCatalog.gpus[gpu]?.usd_per_sec ?? 0;
	const workload = Math.max(1, chars / 80);
	const measured = modalCatalog.planner?.benchmarks?.["qwen3-tts"]?.[gpu];
	if (measured?.ok && measured.revision === model?.benchmark_revision) {
		return rate * (12 + measured.setup_seconds + measured.load_seconds + 1.25 * measured.generation_seconds * workload);
	}
	return rate * (12 + (model?.estimate_seconds ?? 0) * workload);
}

export function modalBaseId(endpoint: string): string {
	let id = endpoint.startsWith(MODAL_PREFIX) ? endpoint.slice(MODAL_PREFIX.length) : endpoint;
	if (id === "qwen3-tts-clone") return "qwen3-tts";
	id = id.replace(/\/(text|image|frames|reference|extend)$/, "");
	return id;
}

function fallbackTask(model: ModalRawModel): FalModel["task"] | null {
	if (model.kind === "tts") return "tts";
	if (model.kind === "lipsync") return "lipsync";
	if (model.kind === "image" || model.kind === "image_edit") return "image";
	if (model.kind === "video") return "video";
	return null;
}

export function modalToFal(model: ModalRawModel, id = `${MODAL_PREFIX}${model.id}`): FalModel | null {
	const task = fallbackTask(model);
	if (!task) return null;
	const estimate = modalEstimateUsd(model);
	const base: FalModel = {
		id,
		api: "modal",
		task,
		title: model.title,
		maker: model.maker ?? "Open source",
		note: model.description ?? "",
		unit: task === "image" ? "image" : model.id === "qwen3-tts" ? "speech" : task === "tts" ? "1k-chars" : task === "lipsync" ? "clip" : "second",
		usd: model.id === "qwen3-tts" ? modalSpeechEstimateUsd(80) : task === "video" ? estimate / Math.max(1, Number(model.defaults?.duration ?? model.defaults?.duration_max ?? 5)) : estimate,
	};
	if (task === "lipsync") {
		base.included = 5;
		base.extra = estimate / 5;
		base.maxSeconds = 60;
	}
	return base;
}

/** Speech, cloning and lipsync. Picture/video variants are supplied by modal/gen-catalog. */
export function modalTableModels(): FalModel[] {
	const out: FalModel[] = [];
	for (const raw of modalRawModels()) {
		// Chatterbox currently requires a sample and has no preset voice-platform contract in Gaziyav.
		if (raw.id === "chatterbox-mtl") continue;
		if (raw.kind === "image" || raw.kind === "image_edit" || raw.kind === "video") continue;
		const model = modalToFal(raw);
		if (model) out.push(model);
	}
	const qwen = modalRawModel("qwen3-tts");
	if (qwen) {
		out.push({
			id: MODAL_CLONE,
			api: "modal",
			task: "clone",
			title: "Qwen3 TTS · voice from a sample",
			maker: qwen.maker ?? "Alibaba",
			note: "The sample is read for this speech; no separate training fee.",
			unit: "voice",
			usd: 0,
		});
	}
	return out;
}

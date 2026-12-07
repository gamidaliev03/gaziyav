// Browser-side migration of saved generative-media model ids. Only ids with a real Modal equivalent are mapped;
// everything else is rejected before an upload or a paid job is submitted.
import { FAL_DEFAULTS, falModel, modelsFor, type FalTask } from "@/fal/models";

const LEGACY_MODELS: Record<string, string> = {
	"fal-ai/qwen-3-tts/text-to-speech/1.7b": "modal/qwen3-tts",
	"fal-ai/qwen-3-tts/clone-voice/1.7b": "modal/qwen3-tts-clone",
	"own/qwen3-tts": "modal/qwen3-tts",
	"own/qwen3-tts-clone": "modal/qwen3-tts-clone",
	"own/qwen3-tts-design": "modal/qwen3-tts",
	"own/qwen-image-21": "modal/qwen-image-2.1",
	"own/h3-image": "modal/h3-image",
	"own/h3-image-quick": "modal/h3-image-quick",
	"own/minimax-h3-t2v": "modal/h3-video/text",
	"own/minimax-h3-t2v-quick": "modal/h3-video-quick/text",
	"modal/h3-video": "modal/h3-video/text",
	"modal/h3-video-quick": "modal/h3-video-quick/text",
	"modal/h3-video-max": "modal/h3-video-max/text",
	"modal/h3-video-turbo": "modal/h3-video-turbo/text",
	"modal/h3-video-ref": "modal/h3-video-ref/reference",
	"modal/h3-video-ref-quick": "modal/h3-video-ref-quick/reference",
	"modal/wan22-a14b": "modal/wan22-a14b/text",
};

const RETIRED_LIPSYNC = new Set(["fal-ai/latentsync", "own/latentsync16", "modal/latentsync-1.6"]);

/** The exact current id for a saved one, or null when this browser cannot run that saved model. */
export function migrateModelId(id: string, task: Exclude<FalTask, "llm">): string | null {
	const saved = id.trim();
	if (!saved) return null;
	// LatentSync was the old browser default. If the bundled registry retires it, use its published Modal lipsync
	// replacement explicitly (FAL_DEFAULTS.lipsync, TBDub Teacher — the desktop's own default) rather than sending a
	// stale id to the server. modelsFor() sorts by price, so "the first Modal row" was TBDub Student: the browser priced
	// and ran a cheaper model than the app's default.
	const migrated = task === "lipsync" && RETIRED_LIPSYNC.has(saved) ? FAL_DEFAULTS.lipsync : LEGACY_MODELS[saved] ?? saved;
	if (!migrated) return null;
	const model = falModel(migrated);
	return model?.task === task && model.api === "modal" ? migrated : null;
}

/** A sample handle issued by the Modal proxy; old hosted embedding/CDN urls are never followed. */
export const isModalFile = (value: unknown): value is string => typeof value === "string" && value.startsWith("modal-file:");

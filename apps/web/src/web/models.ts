// Browser-side model id migration to active WaveSpeed catalog ids.
import { apiOf, FAL_DEFAULTS, falModel, type FalTask } from "@/fal/models";
import { PAID_QWEN_CLONE, PAID_QWEN_TTS, PAID_SYNC_2 } from "@/wavespeed/paid-speech";

const LEGACY_MODELS: Record<string, string> = {
	"fal-ai/qwen-3-tts/text-to-speech/1.7b": PAID_QWEN_TTS,
	"fal-ai/qwen-3-tts/clone-voice/1.7b": PAID_QWEN_CLONE,
	"own/qwen3-tts": PAID_QWEN_TTS,
	"own/qwen3-tts-clone": PAID_QWEN_CLONE,
	"own/qwen3-tts-design": PAID_QWEN_TTS,
	"modal/qwen3-tts": PAID_QWEN_TTS,
	"modal/qwen3-tts-clone": PAID_QWEN_CLONE,
	"modal/latentsync-1.6": PAID_SYNC_2,
	"modal/tbdub-teacher": PAID_SYNC_2,
	"modal/tbdub-student": PAID_SYNC_2,
	"fal-ai/latentsync": PAID_SYNC_2,
	"own/latentsync16": PAID_SYNC_2,
	"own/qwen-image-21": FAL_DEFAULTS.image,
	"modal/qwen-image-2.1": FAL_DEFAULTS.image,
	"modal/h3-image": FAL_DEFAULTS.image,
	"modal/h3-image-quick": FAL_DEFAULTS.image,
	"own/h3-image": FAL_DEFAULTS.image,
	"own/h3-image-quick": FAL_DEFAULTS.image,
	"modal/h3-video": FAL_DEFAULTS.video,
	"modal/h3-video/text": FAL_DEFAULTS.video,
	"modal/h3-video-quick/text": FAL_DEFAULTS.video,
	"own/minimax-h3-t2v": FAL_DEFAULTS.video,
	"own/minimax-h3-t2v-quick": FAL_DEFAULTS.video,
	"modal/wan22-a14b/text": FAL_DEFAULTS.video,
};

/** Resolve a saved model id to its current WaveSpeed model id, or null if unsupported. */
export function migrateModelId(id: string, task: Exclude<FalTask, "llm">): string | null {
	const saved = id.trim();
	if (!saved) return null;
	const migrated = LEGACY_MODELS[saved] ?? saved;
	if (!migrated) return null;
	const model = falModel(migrated);
	return model?.task === task && apiOf(model) === "wavespeed" ? migrated : null;
}

/** An uploaded WaveSpeed HTTPS URL (used to verify cached uploads/clones). */
export const isUploadedUrl = (value: unknown): value is string => typeof value === "string" && /^https:\/\//i.test(value);

/** Legacy alias preserved for callers checking valid remote asset handles. */
export const isModalFile = isUploadedUrl;

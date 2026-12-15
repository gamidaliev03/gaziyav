import type { MediaAsset } from "@/media/types";
import { modes, type CreationIntent, type CreationMode } from "./intent";
import { modelPath, type Model, type Shot } from "./models";

type Controls = Record<string, string | number | boolean>;
export type Recipe = { mode: CreationMode; modelId: string; prompt: string; settings: Controls; at: number };

function controls(model: Model, values?: Record<string,unknown>) {
	const saved: Controls = {};
	for (const f of model.fields) {
		if (f.media || f.role === "prompt" || !values || !Object.hasOwn(values,f.name)) continue;
		const v = values[f.name];
		if ((typeof v === "string" || typeof v === "number" || typeof v === "boolean") &&
			(!f.options || f.options.map(String).includes(String(v)))) saved[f.name] = v;
	}
	return saved;
}
export function recipeFor(shot: Shot): Recipe {
	return { mode: shot.mode, modelId: shot.model.id, prompt: shot.prompt, settings: controls(shot.model,shot.values), at: Date.now() };
}
export function recipeOf(asset: MediaAsset): Recipe | undefined {
	const r = asset.creation;
	if (asset.origin !== "result" || !r || typeof r.mode !== "string" || !Object.hasOwn(modes, r.mode) ||
		typeof r.modelId !== "string" || !modelPath(r.modelId) || typeof r.prompt !== "string" ||
		typeof r.settings !== "object" || !Number.isFinite(r.at)) return;
	return r;
}
export function replay(model: Model, intent: CreationIntent) {
	return intent.modelId === model.id ? controls(model,intent.settings) : {};
}

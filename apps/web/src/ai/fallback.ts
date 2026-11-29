// model nearest to a WaveSpeed one — the same model when kie.ai has it (Seedance 2.0 Mini ↔ Seedance 2.0 Mini), else
// kie.ai's starting model of the same mode. An uncensored model has no twin: kie.ai has nothing of that kind, so its run
// stops on WaveSpeed's own balance sentence instead of quietly becoming another kind of model. Pure.
import { KIE_IMAGES, KIE_VIDEO_DEFAULTS, KIE_VIDEO_MODELS } from "../kie/catalog";
import type { WsGenModel } from "../wavespeed/schema";

/** «Kling V3.0 Std» and «Kling 3.0» are the same model: names compared without versions' «v», tiers' filler and marks. */
export const twinKey = (title: string): string =>
	title
		.toLowerCase()
		.replace(/\bv(?=\d)/g, "")
		.replace(/(\d)\.0\b/g, "$1")
		.replace(/\b(std|standard|video|image|ai|the|text|edit|by|model)\b/g, " ")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

const DEFAULT_PICTURE = "bytedance/seedream-v4-text-to-image";

/** The kie.ai model a WaveSpeed model's request can run on instead, and whether it is the same model or only the nearest. */
export function kieTwin(m: Pick<WsGenModel, "kind" | "mode" | "title" | "spicy">): { id: string; title: string; same: boolean } | undefined {
	if (m.spicy) return undefined;
	const key = twinKey(m.title);
	if (m.kind === "image") {
		const same = KIE_IMAGES.find((k) => twinKey(k.title) === key);
		const pick = same ?? KIE_IMAGES.find((k) => k.id === DEFAULT_PICTURE);
		return pick ? { id: pick.id, title: pick.title, same: !!same } : undefined;
	}
	if (!m.mode) return undefined;
	const list = KIE_VIDEO_MODELS.filter((k) => k.mode === m.mode);
	const same = list.find((k) => twinKey(k.title) === key);
	const pick = same ?? list.find((k) => k.id === KIE_VIDEO_DEFAULTS[m.mode as keyof typeof KIE_VIDEO_DEFAULTS]);
	return pick ? { id: pick.id, title: pick.title, same: !!same } : undefined;
}

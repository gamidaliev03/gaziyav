import { parseEffectParamPath } from "@/animation/param-paths";
import type { ElementAnimations } from "@/animation/types";
import { COLOR_COMPONENT_ENABLED_PARAM, COLOR_EFFECT_TYPE, COLOR_GROUP_KEYS, type ColorGroup, colorEffect, isColorGroupNeutral } from "@/effects/definitions/studio/color";
import { LOOKS } from "@/effects/luts/looks";
import type { Effect } from "@/effects/types";
import type { ParamValues } from "@/params";

const SHORT_FORM_TYPES: Record<string, string> = {
	"studio.zoomPunch": "Camera", "studio.shake": "Camera", "studio.glitch": "Glitch", "studio.zoomBlur": "Blur",
	"studio.rgbSplit": "Glitch", "studio.vhs": "Retro", "studio.lightLeak": "Light", "kadr.effect.oldFilm": "Film",
};

export function effectCategory(type: string, libraryCategory?: string): string {
	return SHORT_FORM_TYPES[type] ?? libraryCategory ?? "Effects";
}

export const CHROMA_KEY_EFFECT_TYPE = "kadr.effect.chromaKey";

export type ClipEffectRow =
	| { kind: "effect" | "adjustment"; effect: Effect }
	| { kind: "filter"; effect: Effect; name: string };

export function lookName(params: ParamValues): string {
	const look = typeof params.look === "string" ? params.look : "none";
	if (look === "custom") return typeof params.lutName === "string" && params.lutName ? params.lutName : "Imported LUT";
	return LOOKS.find((item) => item.id === look)?.name ?? look;
}

const filterKeys = new Set(["look", "lookIntensity", "lutData", "lutName", COLOR_COMPONENT_ENABLED_PARAM.filter]);
const colorGroups = Object.keys(COLOR_GROUP_KEYS) as ColorGroup[];
const adjustmentDefaults = Object.fromEntries(colorEffect.params.filter((param) => !filterKeys.has(param.key)).map((param) => [param.key, param.default]));

export function isFilterParam(key: string): boolean {
	return filterKeys.has(key);
}

export function hasColorLook(params: ParamValues): boolean {
	return typeof params.look === "string" && params.look !== "none";
}

export function withoutFilterParams(params: ParamValues): ParamValues {
	const next: ParamValues = { ...params, look: "none", lookIntensity: 100 };
	delete next.lutData;
	delete next.lutName;
	delete next[COLOR_COMPONENT_ENABLED_PARAM.filter];
	return next;
}

export function withoutAdjustmentParams(params: ParamValues): ParamValues {
	const next = { ...params, ...adjustmentDefaults };
	delete next[COLOR_COMPONENT_ENABLED_PARAM.adjustment];
	return next;
}

export function hasColorAdjustment(params: ParamValues, effectId: string, animations?: ElementAnimations): boolean {
	const graded = withoutFilterParams(params);
	return colorGroups.some((group) => !isColorGroupNeutral(group, graded)) || Object.keys(animations ?? {}).some((propertyPath) => {
		const path = parseEffectParamPath({ propertyPath });
		return path?.effectId === effectId && !isFilterParam(path.paramKey);
	});
}

export function clipEffectRows(effects: readonly Effect[], animations?: ElementAnimations): ClipEffectRow[] {
	const rows: ClipEffectRow[] = [];
	for (const effect of effects) {
		if (effect.type !== COLOR_EFFECT_TYPE) {
			rows.push({ kind: "effect", effect });
			continue;
		}
		const filtered = hasColorLook(effect.params);
		if (!filtered || hasColorAdjustment(effect.params, effect.id, animations)) rows.push({ kind: "adjustment", effect });
		if (filtered) rows.push({ kind: "filter", effect, name: lookName(effect.params) });
	}
	return rows;
}

export function hasListedClipEffects(effects: readonly Effect[] | undefined): boolean {
	return (effects?.length ?? 0) > 0;
}

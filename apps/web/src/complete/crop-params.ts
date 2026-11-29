// Crop as keyframable params of a video or a picture (WISHES 150, the w150 walk: «no Кадрировать row»): the four sides
// of the kept part (timeline/crop.ts keeps it as x / y / width / height, fractions of the source frame) are params of
// the clip like Position and Scale, so each takes keyframes the same way (its ◆ in the inspector, a keyframe lane), and
// the player, the export and the frame's handles read the crop at the clip's own time. The straightening angle stays a
// plain value (the Crop window's Rotate). Pure data and math: the params registry and the renderer import it.
import { hasKeyframesForPath, resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
import { CROP_PARAM_KEYS, type CropRect, isFullFrame, normalizeCrop, readCrop } from "@/timeline/crop";
import { CROP_CHANNELS } from "./crop-param-defs";

export { CROP_CHANNELS, CROP_ELEMENT_PARAMS } from "./crop-param-defs";

/** Whether any side of the crop has keyframes. */
export function cropIsAnimated(animations: ElementAnimations | undefined): boolean {
	return !!animations && CROP_CHANNELS.some((path) => hasKeyframesForPath({ animations, propertyPath: path }));
}

/**
 * The crop at the clip's own time (ticks from its start): its keyframes where it has them, its plain value elsewhere.
 * Undefined when it shows the whole upright frame.
 */
export function cropAtTime({
	base,
	params,
	animations,
	localTime,
}: {
	/** The plain crop (readCrop of the params) when the caller has it. */
	base?: CropRect | null;
	params?: ParamValues;
	animations: ElementAnimations | undefined;
	localTime: number;
}): CropRect | undefined {
	const plain = base !== undefined ? base : readCrop(params);
	if (!cropIsAnimated(animations)) return plain ?? undefined;
	const start = plain ?? { x: 0, y: 0, width: 1, height: 1 };
	const at = (path: string, fallback: number) => Number(resolveAnimationPathValueAtTime({ animations, propertyPath: path, localTime, fallbackValue: fallback }));
	const crop = normalizeCrop({
		x: at(CROP_PARAM_KEYS.x, start.x),
		y: at(CROP_PARAM_KEYS.y, start.y),
		width: at(CROP_PARAM_KEYS.width, start.width),
		height: at(CROP_PARAM_KEYS.height, start.height),
		rotation: plain?.rotation ?? (Number(params?.[CROP_PARAM_KEYS.rotation]) || 0),
	});
	return isFullFrame(crop) ? undefined : crop;
}

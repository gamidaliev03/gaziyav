// Writing a crop to a clip (the Crop window's Confirm, the inspector's Crop rows): as the other transforms are written —
// a crop with keyframes gets a keyframe of all four sides at the playhead, a plain one changes its value. One step.
import { buildParamUpdates } from "@/components/editor/panels/properties/hooks/apply-params";
import { getElementParam } from "@/params/registry";
import { CROP_PARAM_KEYS, type CropRect, normalizeCrop, withCrop } from "@/timeline/crop";
import type { TimelineElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
import { CROP_CHANNELS, cropAtTime, cropIsAnimated } from "./crop-params";

/** The clip's own time at the playhead (ticks, clamped into the clip) and whether the playhead is on it. */
export function clipLocalTime(element: Pick<TimelineElement, "startTime" | "duration">, playhead: number): { localTime: MediaTime; inside: boolean } {
	const local = playhead - element.startTime;
	return { localTime: Math.min(Math.max(0, local), element.duration) as MediaTime, inside: local >= 0 && local <= element.duration };
}

/** The crop the clip shows at the playhead (the whole frame: x 0, y 0, 1 × 1). */
export function cropShownAt(element: TimelineElement, playhead: number): CropRect {
	const { localTime } = clipLocalTime(element, playhead);
	const params = "params" in element ? element.params : undefined;
	return cropAtTime({ params, animations: element.animations, localTime }) ?? { x: 0, y: 0, width: 1, height: 1 };
}

/** The patch that gives the clip this crop at the playhead (a keyframe when its crop is keyframed). */
export function cropPatch(element: TimelineElement, crop: CropRect, playhead: number): Partial<TimelineElement> {
	const params = ("params" in element ? element.params : {}) as Record<string, unknown> as never;
	if (!cropIsAnimated(element.animations)) return { params: withCrop(params, crop) } as Partial<TimelineElement>;
	const kept = normalizeCrop(crop);
	const { localTime, inside } = clipLocalTime(element, playhead);
	const values: Record<string, number> = {
		[CROP_PARAM_KEYS.x]: kept.x,
		[CROP_PARAM_KEYS.y]: kept.y,
		[CROP_PARAM_KEYS.width]: kept.width,
		[CROP_PARAM_KEYS.height]: kept.height,
	};
	const entries = CROP_CHANNELS.flatMap((key) => {
		const param = getElementParam({ element, key });
		return param ? [{ param, value: values[key] }] : [];
	});
	const patch = buildParamUpdates({ element, entries, localTime, isPlayheadWithinElementRange: inside }) as Partial<TimelineElement> & { params?: Record<string, unknown> };
	// the straightening angle is a plain value
	const nextParams: Record<string, unknown> = { ...((patch.params ?? params) as Record<string, unknown>) };
	if (kept.rotation) nextParams[CROP_PARAM_KEYS.rotation] = kept.rotation;
	else delete nextParams[CROP_PARAM_KEYS.rotation];
	return { ...patch, params: nextParams } as Partial<TimelineElement>;
}

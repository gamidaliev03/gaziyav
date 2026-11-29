// The crop's four channels as element params of a video and a picture (complete/crop-params.ts): stored as fractions
// 0–1 of the source frame, absent = the whole frame. No imports beyond the keys: the params registry loads it first.
import type { ParamDefinition } from "@/params";
import { CROP_PARAM_KEYS } from "@/timeline/crop";

export const CROP_ELEMENT_PARAMS: ParamDefinition[] = [
	{ key: CROP_PARAM_KEYS.x, label: "Crop left", type: "number", default: 0, min: 0, max: 1, step: 0.001 },
	{ key: CROP_PARAM_KEYS.y, label: "Crop top", type: "number", default: 0, min: 0, max: 1, step: 0.001 },
	{ key: CROP_PARAM_KEYS.width, label: "Crop width", type: "number", default: 1, min: 0.02, max: 1, step: 0.001 },
	{ key: CROP_PARAM_KEYS.height, label: "Crop height", type: "number", default: 1, min: 0.02, max: 1, step: 0.001 },
];

export const CROP_CHANNELS = [CROP_PARAM_KEYS.x, CROP_PARAM_KEYS.y, CROP_PARAM_KEYS.width, CROP_PARAM_KEYS.height] as const;

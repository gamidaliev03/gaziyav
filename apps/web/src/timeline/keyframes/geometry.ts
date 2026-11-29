/**
 * Where a key sits on a lane and what a point of the lane means: the value scale of a lane (volume as the clip's
 * volume line draws it, a declared range, or the keys' own span), and the curve drawn between the keys.
 * Pure (bun-tested).
 */
import { getScalarChannelValueAtTime, isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import { isLeafChannelData } from "@/animation/channel-data";
import type { AnimationPath, ElementAnimations, ScalarAnimationChannel } from "@/animation/types";
import { getDbFromLinePos, getLinePosFromDb } from "@/timeline/audio-display";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { KEYFRAME_LANE_HEIGHT_PX } from "@/timeline/components/layout";

/** One height for every lane (DESIGN G1: a multiple of 4; the ◆ hit target is the lane's height, G4). */
export const LANE_HEIGHT_PX = KEYFRAME_LANE_HEIGHT_PX;
/** Space above and below the curve: half a ◆ and a pixel, so a key at the top or the bottom is drawn whole. */
export const LANE_PAD_PX = 5;
/** The ◆ as drawn (8–10 px, quiet) and the square that takes a press around it. */
export const DIAMOND_PX = 8;
export const DIAMOND_HIT_PX = 20;
/** A Bezier handle: the dot drawn and the press target around it. */
export const HANDLE_DOT_PX = 6;
export const HANDLE_HIT_PX = 14;
/** A vertical drag of this many pixels runs through the lane's whole scale (⇧ a fifth as fast). */
export const VALUE_TRAVEL_PX = 100;
/** A dragged key snaps to the playhead within this many pixels. */
export const SNAP_PX = 6;
/** A declared range wider than this is not a useful scale for a 24 px lane (position in pixels): the keys' span is. */
const MAX_DECLARED_SPAN = 200;

export interface LaneScale {
	/** volume: the dB of the volume line (audio-display); range: linear between min and max. */
	kind: "volume" | "range";
	min: number;
	max: number;
	/** The parameter's own bounds: a dragged value never leaves them. */
	floor?: number;
	ceiling?: number;
	/** The scale follows the keys (no declared range): a vertical drag may go past it. */
	fitted: boolean;
}

/** The scalar channel of a path, normalized (keys sorted, handles bounded) — null when the lane draws no curve. */
export function scalarChannelOf(
	animations: ElementAnimations | undefined,
	path: AnimationPath,
): ScalarAnimationChannel | null {
	const data = animations?.[path];
	if (!data || !isLeafChannelData(data) || !isScalarChannel(data) || data.keys.length === 0) return null;
	return normalizeScalarChannel({ channel: data });
}

/** Every value the curve reaches at a key or a handle: what a fitted scale has to show. */
function channelExtent(channel: ScalarAnimationChannel): { lo: number; hi: number } {
	let lo = Number.POSITIVE_INFINITY;
	let hi = Number.NEGATIVE_INFINITY;
	for (const key of channel.keys) {
		for (const v of [key.value, key.value + (key.leftHandle?.dv ?? 0), key.value + (key.rightHandle?.dv ?? 0)]) {
			if (v < lo) lo = v;
			if (v > hi) hi = v;
		}
	}
	return { lo, hi };
}

export function laneScaleFor({
	path,
	channel,
	declared,
}: {
	path: AnimationPath;
	channel: ScalarAnimationChannel | null;
	/** The parameter's numeric range in stored units (animation-targets `numericRanges.value`). */
	declared?: { min?: number; max?: number };
}): LaneScale | null {
	if (path === "volume") return { kind: "volume", min: VOLUME_DB_MIN, max: VOLUME_DB_MAX, floor: VOLUME_DB_MIN, ceiling: VOLUME_DB_MAX, fitted: false };
	if (!channel) return null;
	const floor = Number.isFinite(declared?.min) ? (declared?.min as number) : undefined;
	const ceiling = Number.isFinite(declared?.max) ? (declared?.max as number) : undefined;
	const { lo, hi } = channelExtent(channel);
	// a transform's range (position in pixels, scale up to ×100, turns of rotation) dwarfs any move: its keys' span is the scale
	const fits = path.startsWith("transform.") || path.startsWith("background.");
	if (!fits && floor !== undefined && ceiling !== undefined && ceiling > floor && ceiling - floor <= MAX_DECLARED_SPAN && lo >= floor - 1e-9 && hi <= ceiling + 1e-9) {
		return { kind: "range", min: floor, max: ceiling, floor, ceiling, fitted: false };
	}
	const span = hi - lo;
	const pad = span > 1e-9 ? span * 0.15 : Math.max(1, Math.abs(lo) * 0.1);
	return { kind: "range", min: lo - pad, max: hi + pad, floor, ceiling, fitted: true };
}

/** 0 at the bottom of the scale, 1 at the top. */
export function toNorm(scale: LaneScale, value: number): number {
	if (scale.kind === "volume") return 1 - getLinePosFromDb({ db: value }) / 100;
	return scale.max > scale.min ? (value - scale.min) / (scale.max - scale.min) : 0.5;
}

export function fromNorm(scale: LaneScale, norm: number): number {
	if (scale.kind === "volume") return getDbFromLinePos({ percent: (1 - Math.min(1, Math.max(0, norm))) * 100 });
	return scale.min + norm * (scale.max - scale.min);
}

export function clampToScale(scale: LaneScale, value: number): number {
	let v = value;
	if (scale.floor !== undefined) v = Math.max(scale.floor, v);
	if (scale.ceiling !== undefined) v = Math.min(scale.ceiling, v);
	return v;
}

export function valueToY(scale: LaneScale, value: number, height = LANE_HEIGHT_PX): number {
	const norm = Math.min(1, Math.max(0, toNorm(scale, value)));
	return LANE_PAD_PX + (1 - norm) * (height - 2 * LANE_PAD_PX);
}

export function yToValue(scale: LaneScale, y: number, height = LANE_HEIGHT_PX): number {
	const norm = 1 - (y - LANE_PAD_PX) / Math.max(1, height - 2 * LANE_PAD_PX);
	return clampToScale(scale, fromNorm(scale, scale.fitted ? norm : Math.min(1, Math.max(0, norm))));
}

/** A key's value after a vertical drag of `dy` px (down is positive): the same distance on the scale for every key. */
export function draggedValue(scale: LaneScale, start: number, dy: number, fine: boolean): number {
	const norm = toNorm(scale, start) - (dy / VALUE_TRAVEL_PX) * (fine ? 0.2 : 1);
	const next = fromNorm(scale, scale.fitted ? norm : Math.min(1, Math.max(0, norm)));
	return clampToScale(scale, next);
}

/**
 * The curve of a lane as an SVG path, from the clip's start to its end: flat before the first key and after the last,
 * a step for a hold, straight for a linear segment on a linear scale, sampled otherwise (an eased segment, or any
 * segment on the volume's scale, which is not linear in dB).
 */
export function curvePath({
	channel,
	scale,
	duration,
	toX,
	height = LANE_HEIGHT_PX,
}: {
	channel: ScalarAnimationChannel;
	scale: LaneScale;
	duration: number;
	toX: (time: number) => number;
	height?: number;
}): string {
	const keys = channel.keys;
	if (keys.length === 0) return "";
	const y = (v: number) => valueToY(scale, v, height).toFixed(2);
	const x = (t: number) => toX(t).toFixed(2);
	const valueAt = (t: number) => getScalarChannelValueAtTime({ channel, time: t, fallbackValue: keys[0].value });
	const first = keys[0];
	const parts = [`M${x(Math.min(0, first.time))} ${y(first.value)}`, `L${x(first.time)} ${y(first.value)}`];
	for (let i = 0; i < keys.length - 1; i++) {
		const a = keys[i];
		const b = keys[i + 1];
		if (a.segmentToNext === "step") {
			parts.push(`L${x(b.time)} ${y(a.value)}`, `L${x(b.time)} ${y(b.value)}`);
			continue;
		}
		if (a.segmentToNext === "linear" && scale.kind === "range") {
			parts.push(`L${x(b.time)} ${y(b.value)}`);
			continue;
		}
		const px = Math.abs(toX(b.time) - toX(a.time));
		const n = Math.max(2, Math.min(64, Math.round(px / 3)));
		for (let s = 1; s <= n; s++) {
			const t = a.time + ((b.time - a.time) * s) / n;
			parts.push(`L${x(t)} ${y(s === n ? b.value : valueAt(t))}`);
		}
	}
	const last = keys[keys.length - 1];
	parts.push(`L${x(Math.max(duration, last.time))} ${y(last.value)}`);
	return parts.join(" ");
}

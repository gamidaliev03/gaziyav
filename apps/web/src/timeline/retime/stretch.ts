// Rate stretch (Premiere's R, CapCut's speed handle): an edge of a clip dragged to a new place changes the clip's SPEED
// so that the same piece of the source fills the new length — nothing is trimmed. Pure: the clip, the edge, how far it
// went and what bounds it → the clip's new retime, length and start. The drag (stretch-controller.ts) previews and
// commits what this returns; the bar on the clip and the R tool both go through it.
import type { FrameRate } from "opencut-wasm";
import { MAX_CURVE_SPEED, MIN_CURVE_SPEED, getCurveTable } from "@/retime/curve";
import { DEFAULT_RETIME_RATE, MAX_RETIME_RATE } from "@/retime/rate";
import { getRetimeCurveTable } from "@/retime/resolve";
import { averageSpeed } from "@/speed/percent";
import { MIN_SPEED, constantRetimeFrom } from "@/speed/speed-input";
import type { RetimeConfig, TimelineElement } from "@/timeline/types";
import { TICKS_PER_SECOND, roundFrameTicks } from "@/wasm";

export type RetimableClip = Extract<TimelineElement, { type: "video" | "audio" }>;

/** A clip with a speed: video and sound. A photo, a title or a layer has only a length. */
export const isRetimableClip = (element: TimelineElement): element is RetimableClip => element.type === "video" || element.type === "audio";

/**
 * The source the clip plays, in ticks — read as the update pipeline reads it (timeline/update-pipeline.ts), so the
 * length it gives a new speed is the length asked for here.
 */
export function sourceSpanOf(element: RetimableClip): number {
	if (typeof element.sourceDuration === "number") return Math.max(0, element.sourceDuration - element.trimStart - element.trimEnd);
	return Math.max(0, element.duration * averageSpeed(element.retime));
}

export interface StretchArgs {
	element: RetimableClip;
	/** The edge that moves. */
	side: "left" | "right";
	/** How far it is dragged, ticks (later = positive). */
	delta: number;
	fps: FrameRate;
	/** The edge snapped to a clip or the playhead: it keeps that exact time instead of the nearest frame. */
	exact?: boolean;
	/** The end of the clip before it on the track (the left edge stops there); null: the timeline's start. */
	leftBound?: number | null;
	/** The start of the clip after it; null: nothing stops the growth (the magnet moves the clips after it). */
	rightBound?: number | null;
	/** Closer than this to the clip's length at normal speed, it takes that length: 100 % is a stop under the hand. */
	detent?: number;
}

export interface StretchResult {
	/** False: the drag leaves the clip as it is (no step to make). */
	changed: boolean;
	/** The drag asked for more than the clip allows (the slowest or fastest speed, a neighbour, the timeline's start). */
	limited: boolean;
	retime: RetimeConfig | undefined;
	/** The clip's speed after it (a ramp: its average). */
	rate: number;
	/** The length the drag asks for and the start that goes with it (a left edge moves the start, the end stays). */
	duration: number;
	startTime: number;
}

/** A ramp scaled to another average speed: every point of it by the same factor (its shape stays). */
function scaleCurve(retime: RetimeConfig, factor: number): RetimeConfig {
	const curve = retime.curve;
	if (!curve) return retime;
	// to four decimals: the curve tables are cached by their points written so (retime/curve.ts curveKey)
	const points = curve.points.map((p) => ({ x: p.x, y: Math.round(Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, p.y * factor)) * 10000) / 10000 }));
	const scaled = { preset: "custom" as const, points };
	return { ...retime, mode: "curve", curve: scaled, rate: getCurveTable(scaled).rate };
}

export function stretchClip({ element, side, delta, fps, exact = false, leftBound = null, rightBound = null, detent = 0 }: StretchArgs): StretchResult {
	const start = element.startTime as number;
	const length = element.duration as number;
	const end = start + length;
	const rate = averageSpeed(element.retime);
	const same: StretchResult = { changed: false, limited: false, retime: element.retime, rate, duration: length, startTime: start };
	const span = sourceSpanOf(element);
	// an edge that was not moved changes nothing, also when it lies between frames
	if (!(span > 0) || !(length > 0) || !delta) return same;

	// The speeds the clip may take: the inspector's 0.1× … 10× (a clip already outside them keeps what it has); a ramp
	// only as far as its slowest and fastest points stay inside the curve's own bounds.
	const table = getRetimeCurveTable(element.retime);
	const slowest = table ? rate * (MIN_CURVE_SPEED / table.minSpeed) : Math.min(MIN_SPEED, rate);
	const fastest = table ? rate * (MAX_CURVE_SPEED / table.maxSpeed) : Math.max(MAX_RETIME_RATE, rate);
	const frame = Math.max(1, Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator));
	// (the length it has now is always allowed: a drag that goes nowhere changes nothing)
	const shortest = Math.min(length, Math.max(frame, Math.ceil(span / fastest - 1e-6)));
	let longest = Math.max(length, Math.floor(span / slowest + 1e-6));

	// where the dragged edge lands: on a frame, or exactly where it snapped
	const land = (time: number) => (exact ? Math.round(time) : roundFrameTicks({ ticks: Math.round(time), fps }));
	let wanted: number;
	if (side === "right") {
		wanted = land(end + delta) - start;
		if (rightBound !== null) longest = Math.min(longest, rightBound - start);
	} else {
		wanted = end - land(start + delta);
		longest = Math.min(longest, end - Math.max(0, leftBound ?? 0));
	}
	// no room at all (it already lies over its neighbour): nothing to do
	if (longest < shortest) return { ...same, limited: true };
	let duration = Math.min(longest, Math.max(shortest, wanted));
	const limited = duration !== wanted;
	// 100 % under the hand
	const natural = Math.round(span);
	if (!table && detent > 0 && natural >= shortest && natural <= longest && Math.abs(duration - natural) <= detent) duration = natural;
	if (duration === length) return { ...same, limited };

	if (table && element.retime) {
		// the ramp keeps its shape; its points are stored to four decimals, so the length it gives is checked against
		// the room and the ramp made a touch faster when it would not fit
		let scaled = scaleCurve(element.retime, span / duration / rate);
		for (let i = 0; i < 4 && Math.round(span / scaled.rate) > longest; i++) scaled = scaleCurve(scaled, (Math.round(span / scaled.rate) / longest) * 1.0002);
		const scaledLength = Math.round(span / scaled.rate);
		return { changed: scaledLength !== length, limited, retime: scaled, rate: scaled.rate, duration: scaledLength, startTime: side === "left" ? end - scaledLength : start };
	}

	const nextRate = duration === natural ? DEFAULT_RETIME_RATE : span / duration;
	const retime = constantRetimeFrom({ committed: element.retime, rate: nextRate, maintainPitch: element.retime?.maintainPitch ?? false });
	return { changed: true, limited, retime, rate: nextRate, duration, startTime: side === "left" ? end - duration : start };
}

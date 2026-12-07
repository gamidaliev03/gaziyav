import type { RetimeConfig } from "@/timeline";
import { getRetimeCurveTable, getSourceTimeAtClipTime } from "./resolve";
import { sourceFractionAt, subCurve, getCurveTable } from "./curve";

export function getSourceSpanAtClipTime({
	clipTime,
	retime,
	duration,
}: {
	clipTime: number;
	retime?: RetimeConfig;
	/** The clip's duration (same unit): needed for exact spans of a speed ramp. */
	duration?: number;
}): number {
	return Math.max(0, getSourceTimeAtClipTime({ clipTime, retime, duration }));
}

/**
 * Retimes of the two halves of a split: a speed ramp is cut into its two parts.
 *
 * Each half keeps the original's shape and covers exactly the piece of the source the cut falls on. The piece is
 * re-fitted (its points are sampled again), so its own average is not the original's average over the same piece:
 * without the correction the halves cover more source than the whole, and the right one asks the file for frames past
 * its end (0.2 s of a long clip). The cut is at the table's own point — the same one the clip's trim is cut at.
 */
export function splitRetimeAtClipTime({
	retime,
	splitClipTime,
	duration,
}: {
	retime?: RetimeConfig;
	splitClipTime: number;
	duration?: number;
}): {
	left: RetimeConfig | undefined;
	right: RetimeConfig | undefined;
} {
	const table = getRetimeCurveTable(retime);
	if (!retime || !table || !retime.curve || !duration || duration <= 0) return { left: retime, right: retime };
	const leftTime = splitClipTime;
	const rightTime = duration - splitClipTime;
	// a cut at the very edge: one half has no time of its own
	if (leftTime <= 0 || rightTime <= 0) return { left: retime, right: retime };
	const s = Math.min(1, Math.max(0, sourceFractionAt(table, leftTime / duration)));
	const constant = { ...retime, mode: "constant" as const, curve: undefined };
	if (s <= 0) return { left: constant, right: retime };
	if (s >= 1) return { left: retime, right: constant };
	// the source each half covers: the whole clip's source, cut at the cut's point (the trim's own numbers)
	const total = getSourceTimeAtClipTime({ clipTime: duration, retime, duration });
	const leftSpan = getSourceTimeAtClipTime({ clipTime: leftTime, retime, duration });
	const rightSpan = total - leftSpan;
	const leftCurve = subCurve(retime.curve, 0, s, leftSpan / leftTime);
	const rightCurve = subCurve(retime.curve, s, 1, rightSpan / rightTime);
	return {
		left: { ...retime, curve: leftCurve, rate: getCurveTable(leftCurve).rate },
		right: { ...retime, curve: rightCurve, rate: getCurveTable(rightCurve).rate },
	};
}

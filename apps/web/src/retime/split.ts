import type { RetimeConfig } from "@/timeline";
import { getRetimeCurveTable, getSourceTimeAtClipTime } from "./resolve";
import {
	MAX_CURVE_SPEED,
	MIN_CURVE_SPEED,
	getCurveTable,
	normalizeCurvePoints,
	sourceFractionAt,
	subCurve,
} from "./curve";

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

function extendRetimeCurve({
	retime,
	duration,
	side,
	addedClipTime,
}: {
	retime: RetimeConfig;
	duration: number;
	side: "left" | "right";
	addedClipTime: number;
}): RetimeConfig {
	const table = getRetimeCurveTable(retime);
	if (!table || !retime.curve || duration <= 0 || addedClipTime <= 0) return retime;
	const newDuration = duration + addedClipTime;
	const oldSource = getSourceTimeAtClipTime({ clipTime: duration, retime, duration });
	const boundarySpeed = side === "left" ? table.speedStart : table.speedEnd;
	const addedSource = addedClipTime * boundarySpeed;
	const newTotalSource = oldSource + addedSource;
	if (!Number.isFinite(newTotalSource) || newTotalSource <= 0) return retime;

	const origPoints = normalizeCurvePoints(retime.curve.points);
	const sampled: Array<{ x: number; y: number }> = [];
	for (let i = 0; i <= 16; i++) {
		const s = i / 16;
		sampled.push({ x: s, y: table.speed(s) });
	}
	const combinedOrig = normalizeCurvePoints([...origPoints, ...sampled]);

	let rawPoints: Array<{ x: number; y: number }>;
	if (side === "left") {
		const frac = addedSource / newTotalSource;
		rawPoints = [
			{ x: 0, y: boundarySpeed },
			...(frac > 2e-4 ? [{ x: frac * 0.5, y: boundarySpeed }] : []),
			...combinedOrig.map((point) => ({
				x: frac + point.x * (1 - frac),
				y: point.y,
			})),
		];
	} else {
		const frac = oldSource / newTotalSource;
		rawPoints = [
			...combinedOrig.map((point) => ({
				x: point.x * frac,
				y: point.y,
			})),
			...(1 - frac > 2e-4 ? [{ x: frac + (1 - frac) * 0.5, y: boundarySpeed }] : []),
			{ x: 1, y: boundarySpeed },
		];
	}

	const points = normalizeCurvePoints(rawPoints);
	const targetRate = newTotalSource / newDuration;
	const ownRate = getCurveTable({ points }).rate;
	let finalPoints = points;
	if (Number.isFinite(targetRate) && targetRate > 0 && Number.isFinite(ownRate) && ownRate > 0) {
		const fastest = Math.max(...points.map((point) => point.y));
		const slowest = Math.min(...points.map((point) => point.y));
		const factor = Math.max(
			MIN_CURVE_SPEED / slowest,
			Math.min(targetRate / ownRate, MAX_CURVE_SPEED / fastest),
		);
		if (Number.isFinite(factor) && factor > 0) {
			finalPoints = normalizeCurvePoints(
				points.map((point) => ({ x: point.x, y: point.y * factor })),
			);
		}
	}
	const curve = { preset: "custom" as const, points: finalPoints };
	return { ...retime, curve, rate: getCurveTable(curve).rate };
}

/**
 * Derives the retained speed curve for an edge trim of a speed-ramped clip (EDIT-05).
 * Inward trims delegate to `splitRetimeAtClipTime` so head/tail trims agree with splitting
 * at that boundary. Outward trims extend the uncovered handle at the curve's boundary speed.
 * Constant-speed and unretimed clips are returned unchanged.
 */
export function trimRetimeForResize({
	retime,
	duration,
	side,
	deltaTime,
}: {
	retime?: RetimeConfig;
	duration: number;
	side: "left" | "right";
	deltaTime: number;
}): RetimeConfig | undefined {
	if (!retime || !getRetimeCurveTable(retime) || duration <= 0 || deltaTime === 0) {
		return retime;
	}
	if (side === "left") {
		if (deltaTime > 0) {
			return splitRetimeAtClipTime({ retime, splitClipTime: deltaTime, duration }).right;
		}
		return extendRetimeCurve({ retime, duration, side: "left", addedClipTime: -deltaTime });
	}
	if (deltaTime < 0) {
		return splitRetimeAtClipTime({
			retime,
			splitClipTime: duration + deltaTime,
			duration,
		}).left;
	}
	return extendRetimeCurve({ retime, duration, side: "right", addedClipTime: deltaTime });
}

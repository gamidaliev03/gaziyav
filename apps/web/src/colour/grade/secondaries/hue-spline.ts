// The hue curves' points and the curve through them. A hue curve is a DELTA: y = 0.5 changes nothing, an empty text is
// flat. Hue vs Hue / Sat / Lum have a hue on x and wrap around (the points are repeated one turn left and right before
// the same monotone spline as the other curves runs through them, spline.ts), so the curve is continuous across red.
// Lum vs Sat and Sat vs Sat run flat beyond their first and last point.
import { type CurvePoint, formatPoints, MAX_CURVE_POINTS, monotoneCurve } from "../spline";
import { HUE_CURVE_KEYS, type HueCurveKey, PERIODIC_CURVES } from "./params";

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** A sample this close to the middle is the middle: a flat stretch changes nothing at all. */
export const NEUTRAL_SNAP = 1e-4;

/** The points of a hue curve (none for a flat one), sorted, at most 16. */
export function parseDeltaPoints(text: unknown): CurvePoint[] {
	if (typeof text !== "string" || !text.trim()) return [];
	const byX = new Map<number, number>();
	for (const pair of text.split(";")) {
		const [xs, ys] = pair.split(",");
		const x = Number.parseFloat(xs);
		const y = Number.parseFloat(ys);
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		byX.set(Math.round(clamp01(x) * 10000) / 10000, clamp01(y));
	}
	return [...byX.entries()].sort((a, b) => a[0] - b[0]).slice(0, MAX_CURVE_POINTS) as CurvePoint[];
}

export const formatDeltaPoints = (points: readonly CurvePoint[]): string => (points.length === 0 ? "" : formatPoints(points));

export function isFlatCurve(text: unknown): boolean {
	return parseDeltaPoints(text).every(([, y]) => Math.abs(y - 0.5) < 1e-6);
}

/** The curve y(x) of a hue curve (0.5 = no change). */
export function deltaCurve(key: HueCurveKey, points: readonly CurvePoint[]): (x: number) => number {
	if (points.length === 0) return () => 0.5;
	if (!PERIODIC_CURVES.has(key)) {
		if (points.length === 1) return () => points[0][1];
		return monotoneCurve(points);
	}
	// one turn of copies on each side; a point at 1 is the point at 0
	const base = points.filter(([x]) => x < 1 - 1e-9);
	const ring = base.length > 0 ? base : [[0, points[0][1]] as CurvePoint];
	if (ring.length === 1) return () => ring[0][1];
	const extended = [...ring.map(([x, y]) => [x - 1, y] as CurvePoint), ...ring, ...ring.map(([x, y]) => [x + 1, y] as CurvePoint)];
	const curve = monotoneCurve(extended);
	return (x) => curve(((x % 1) + 1) % 1);
}

/** The curve of row 4 + i of the strip from its text (i in HUE_CURVE_KEYS order). */
export function hueRowCurve(index: number, text: unknown): (x: number) => number {
	const key = HUE_CURVE_KEYS[index];
	return deltaCurve(key, parseDeltaPoints(text));
}

/** Three points around a hue picked on the player (x in turns), on what the curve is there now. */
export function pointsAroundHue(points: readonly CurvePoint[], key: HueCurveKey, hue: number, spread = 0.07): CurvePoint[] {
	const curve = deltaCurve(key, points);
	const wrap = (x: number) => (PERIODIC_CURVES.has(key) ? ((x % 1) + 1) % 1 : clamp01(x));
	const add = [wrap(hue - spread), wrap(hue), wrap(hue + spread)].map((x) => [Math.round(x * 10000) / 10000, curve(x)] as CurvePoint);
	const out = [...points];
	for (const p of add) {
		if (out.length >= MAX_CURVE_POINTS) break;
		if (out.some(([x]) => Math.abs(x - p[0]) < 0.01)) continue;
		out.push(p);
	}
	return out.sort((a, b) => a[0] - b[0]);
}

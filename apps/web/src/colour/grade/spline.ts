// Free-point curves of a grade node: points as text ("x,y;x,y", both 0…1) and the curve through them.
//
// The curve is a monotone cubic Hermite spline with Steffen's tangents (M. Steffen, «A simple method for monotonic
// interpolation in one dimension», 1990), ported from d3-shape's curveMonotoneX:
//   d3-shape, Copyright 2010-2022 Mike Bostock, ISC License — «Permission to use, copy, modify, and/or distribute
//   this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and
//   this permission notice appear in all copies.» (https://github.com/d3/d3-shape/blob/main/LICENSE)
// It never overshoots between two points, so a curve pulled up at one point does not ring elsewhere. The curve is
// evaluated here only: the shader reads a baked 256-sample table (textures.ts), so the editor and the picture agree.

export type CurvePoint = [number, number];

export const MAX_CURVE_POINTS = 16;
export const IDENTITY_CURVE = "0,0;1,1";

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Points from their text, sorted by x, clamped to 0…1, one per x (the later wins), at most 16. */
export function parsePoints(text: unknown): CurvePoint[] {
	const source = typeof text === "string" && text.trim() ? text : IDENTITY_CURVE;
	const byX = new Map<number, number>();
	for (const pair of source.split(";")) {
		const [xs, ys] = pair.split(",");
		const x = Number.parseFloat(xs);
		const y = Number.parseFloat(ys);
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		// x on a 1/10000 grid: two points closer than that are one point (and the text stays short)
		byX.set(Math.round(clamp01(x) * 10000) / 10000, clamp01(y));
	}
	const points = [...byX.entries()].sort((a, b) => a[0] - b[0]).slice(0, MAX_CURVE_POINTS) as CurvePoint[];
	return points.length > 0 ? points : [[0, 0], [1, 1]];
}

/** The text of a point list (4 decimals). */
export function formatPoints(points: readonly CurvePoint[]): string {
	return [...points]
		.sort((a, b) => a[0] - b[0])
		.map(([x, y]) => `${+clamp01(x).toFixed(4)},${+clamp01(y).toFixed(4)}`)
		.join(";");
}

/** True when the points lie on y = x (the curve changes nothing). */
export function isIdentityPoints(points: readonly CurvePoint[]): boolean {
	if (points.length < 2) return false;
	return points.every(([x, y]) => Math.abs(x - y) < 1e-6) && points[0][0] <= 1e-6 && points[points.length - 1][0] >= 1 - 1e-6;
}

export function isIdentityCurve(text: unknown): boolean {
	return isIdentityPoints(parsePoints(text));
}

/** A point added at x (refused past 16 points or on an existing x): the new list, or null. */
export function addPoint(points: readonly CurvePoint[], point: CurvePoint): CurvePoint[] | null {
	if (points.length >= MAX_CURVE_POINTS) return null;
	const x = Math.round(clamp01(point[0]) * 10000) / 10000;
	if (points.some(([px]) => Math.abs(px - x) < 0.01)) return null;
	return [...points, [x, clamp01(point[1])] as CurvePoint].sort((a, b) => a[0] - b[0]);
}

const sign = (x: number) => (x < 0 ? -1 : 1);

/** Steffen's tangent at the middle of three points (d3-shape slope3). */
function slope3(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): number {
	const h0 = x1 - x0;
	const h1 = x2 - x1;
	const s0 = (y1 - y0) / (h0 || 1e-12);
	const s1 = (y2 - y1) / (h1 || 1e-12);
	const p = (s0 * h1 + s1 * h0) / (h0 + h1);
	return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
}

/** The end tangent from the neighbour's (d3-shape slope2). */
function slope2(h: number, dy: number, t: number): number {
	return h ? ((3 * dy) / h - t) / 2 : t;
}

/** The curve through the points: y(x) in 0…1; flat beyond the first and the last point. */
export function monotoneCurve(input: readonly CurvePoint[]): (x: number) => number {
	const pts = [...input].sort((a, b) => a[0] - b[0]);
	const n = pts.length;
	if (n === 0) return (x) => clamp01(x);
	if (n === 1) {
		const y = pts[0][1];
		return () => y;
	}
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	const m = new Array<number>(n).fill(0);
	if (n === 2) {
		const s = (ys[1] - ys[0]) / (xs[1] - xs[0] || 1e-12);
		m[0] = s;
		m[1] = s;
	} else {
		for (let i = 1; i < n - 1; i++) m[i] = slope3(xs[i - 1], ys[i - 1], xs[i], ys[i], xs[i + 1], ys[i + 1]);
		m[0] = slope2(xs[1] - xs[0], ys[1] - ys[0], m[1]);
		// (an interior tangent is at most twice the smaller neighbour slope, so these end tangents keep the segment's
		// sign and stay under three times its slope: Fritsch–Carlson's bound, no overshoot)
		m[n - 1] = slope2(xs[n - 1] - xs[n - 2], ys[n - 1] - ys[n - 2], m[n - 2]);
	}
	return (x: number) => {
		if (x <= xs[0]) return clamp01(ys[0]);
		if (x >= xs[n - 1]) return clamp01(ys[n - 1]);
		let i = 0;
		while (i < n - 2 && x > xs[i + 1]) i++;
		const h = xs[i + 1] - xs[i];
		if (h <= 0) return clamp01(ys[i + 1]);
		const t = (x - xs[i]) / h;
		const t2 = t * t;
		const t3 = t2 * t;
		const y = ys[i] * (2 * t3 - 3 * t2 + 1) + h * m[i] * (t3 - 2 * t2 + t) + ys[i + 1] * (-2 * t3 + 3 * t2) + h * m[i + 1] * (t3 - t2);
		return clamp01(y);
	};
}

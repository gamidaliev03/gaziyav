import { getBoundsAabb, getEdgeHandlePosition, type ElementBounds, type Edge, type BoundsPoint } from "./element-bounds";
import type { Transform } from "@/rendering";
import type { FollowOffset } from "@/motion/follow";

export type AffineScaleAxis = "x" | "y";
export function affineEdgeAxis(bounds: ElementBounds, edge: Edge, initialScaleX: number, initialScaleY: number): { axis: AffineScaleAxis; lever: number } | null {
	if (!bounds.textAffine) return null;
	const p = getEdgeHandlePosition({ bounds, edge });
	const dx = (p.x - bounds.cx) / initialScaleX, dy = (p.y - bounds.cy) / initialScaleY;
	// The two authored scales act on canvas axes after the text rotates. Use the
	// edge's larger derivative, including when a 90° rotation exchanges the axes.
	const axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
	const lever = axis === "x" ? dx : dy;
	return Number.isFinite(lever) && Math.abs(lever) >= 1e-6 ? { axis, lever } : null;
}

export function affinePointerAngle(bounds: ElementBounds, p: BoundsPoint): number {
	const x = p.x - bounds.cx, y = p.y - bounds.cy;
	const a = bounds.textAffine;
	return Math.atan2(a ? y / a.scaleY : y, a ? x / a.scaleX : x) * 180 / Math.PI;
}

/** Convert a canvas translation to authored position axes when a tracker carries the layer. */
export function followAuthoredDelta(f: FollowOffset | null | undefined, d: BoundsPoint): BoundsPoint {
	if (!f || f.move === false || f.cx === undefined || f.cy === undefined || f.ax === undefined || f.ay === undefined) return d;
	if (f.scale === 1 && !(f.rotate ?? 0)) return d;
	if (!Number.isFinite(f.scale) || Math.abs(f.scale) < 1e-9) return { x: 0, y: 0 };
	const r = (f.rotate ?? 0) * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
	return { x: (d.x * cos + d.y * sin) / f.scale, y: (-d.x * sin + d.y * cos) / f.scale };
}

export function affineAuthoredDelta(bounds: ElementBounds, d: BoundsPoint): BoundsPoint {
	return followAuthoredDelta(bounds.textAffine?.follow, d);
}

/** For an affine box handle, keep the same visible center when scaling/turning. */
export function keepAffineCenter(bounds: ElementBounds, initial: Transform, next: Transform): Transform {
	const a = bounds.textAffine;
	if (!a) return next;
	const x = a.rect.left + a.rect.width / 2, y = a.rect.top + a.rect.height / 2;
	const r = (bounds.rotation + next.rotate - initial.rotate) * Math.PI / 180;
	const sx = a.scaleX * next.scaleX / initial.scaleX, sy = a.scaleY * next.scaleY / initial.scaleY;
	const after = { x: sx * (x * Math.cos(r) - y * Math.sin(r)), y: sy * (x * Math.sin(r) + y * Math.cos(r)) };
	const d = affineAuthoredDelta(bounds, { x: bounds.cx - a.anchor.x - after.x, y: bounds.cy - a.anchor.y - after.y });
	return { ...next, position: { x: initial.position.x + d.x, y: initial.position.y + d.y } };
}

/** Actual screen-axis width/height per unit of authored scale; snapping may use a non-rotated box. */
export function affineSnapGeometry(bounds: ElementBounds, initial: Transform, canvas: { width: number; height: number }) {
	const aabb = getBoundsAabb(bounds);
	return { center: { x: bounds.cx - canvas.width / 2, y: bounds.cy - canvas.height / 2 }, width: aabb.width, height: aabb.height, baseWidth: aabb.width / Math.abs(initial.scaleX), baseHeight: aabb.height / Math.abs(initial.scaleY) };
}

import { findElementOnTrack } from "@/timeline/element-index";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { croppedSize } from "@/timeline/crop";
import { cropAtTime } from "@/complete/crop-params";
import type { MediaAsset } from "@/media/types";
import { STICKER_INTRINSIC_SIZE_FALLBACK } from "@/stickers/intrinsic-size";
import { DEFAULT_GRAPHIC_SOURCE_SIZE } from "@/graphics";
import { measureTextElement } from "@/text/measure-element";
import {
	getElementLocalTime,
} from "@/animation";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { buildTransformFromParams } from "@/rendering";
import { type FollowOffset, followPlace, makeFollowResolver } from "@/motion/follow";

export type BoundsPoint = { x: number; y: number };

/** Text is drawn in Canvas as T·S·R, so nonuniform/mirrored rotation can shear the box. */
export interface TextAffineBounds {
	anchor: BoundsPoint;
	halfX: BoundsPoint;
	halfY: BoundsPoint;
	rect: { left: number; top: number; width: number; height: number };
	scaleX: number;
	scaleY: number;
	canvas: { width: number; height: number };
	follow?: FollowOffset;
}

export interface ElementBounds {
	cx: number;
	cy: number;
	width: number;
	height: number;
	rotation: number;
	/** Nonuniform, rotated or tracker-carried text uses its actual basis, including the next resize. */
	textAffine?: TextAffineBounds;
}

export interface ElementWithBounds {
	trackId: string;
	elementId: string;
	element: TimelineElement;
	bounds: ElementBounds;
}

function getVisualElementBounds({
	canvasWidth,
	canvasHeight,
	sourceWidth,
	sourceHeight,
	transform,
}: {
	canvasWidth: number;
	canvasHeight: number;
	sourceWidth: number;
	sourceHeight: number;
	transform: {
		scaleX: number;
		scaleY: number;
		position: { x: number; y: number };
		rotate: number;
	};
}): ElementBounds {
	const containScale = Math.min(
		canvasWidth / sourceWidth,
		canvasHeight / sourceHeight,
	);
	const scaledWidth = sourceWidth * containScale * transform.scaleX;
	const scaledHeight = sourceHeight * containScale * transform.scaleY;
	const cx = canvasWidth / 2 + transform.position.x;
	const cy = canvasHeight / 2 + transform.position.y;

	return {
		cx,
		cy,
		width: scaledWidth,
		height: scaledHeight,
		rotation: transform.rotate,
	};
}

function getTransformedRectBounds({
	canvasWidth,
	canvasHeight,
	rect,
	transform,
	follow,
}: {
	canvasWidth: number;
	canvasHeight: number;
	rect: { left: number; top: number; width: number; height: number };
	follow?: FollowOffset | null;
	transform: {
		scaleX: number;
		scaleY: number;
		position: { x: number; y: number };
		rotate: number;
	};
}): ElementBounds {
	const localCenterX = rect.left + rect.width / 2;
	const localCenterY = rect.top + rect.height / 2;
	const scaledCenterX = localCenterX * transform.scaleX;
	const scaledCenterY = localCenterY * transform.scaleY;
	const rotationRad = (transform.rotate * Math.PI) / 180;
	const cos = Math.cos(rotationRad);
	const sin = Math.sin(rotationRad);
	if (follow || Math.abs(transform.scaleX - transform.scaleY) > 1e-9 || Math.abs(sin) > 1e-9) {
		const anchor = { x: canvasWidth / 2 + transform.position.x, y: canvasHeight / 2 + transform.position.y };
		const halfX = { x: transform.scaleX * cos * rect.width / 2, y: transform.scaleY * sin * rect.width / 2 };
		const halfY = { x: -transform.scaleX * sin * rect.height / 2, y: transform.scaleY * cos * rect.height / 2 };
		return {
			cx: anchor.x + transform.scaleX * (localCenterX * cos - localCenterY * sin),
			cy: anchor.y + transform.scaleY * (localCenterX * sin + localCenterY * cos),
			width: rect.width * transform.scaleX,
			height: rect.height * transform.scaleY,
			rotation: transform.rotate,
			textAffine: { anchor, halfX, halfY, rect, scaleX: transform.scaleX, scaleY: transform.scaleY, canvas: { width: canvasWidth, height: canvasHeight }, ...(follow ? { follow } : {}) },
		};
	}
	return {
		cx:
			canvasWidth / 2 +
			transform.position.x +
			scaledCenterX * cos -
			scaledCenterY * sin,
		cy:
			canvasHeight / 2 +
			transform.position.y +
			scaledCenterX * sin +
			scaledCenterY * cos,
		width: rect.width * transform.scaleX,
		height: rect.height * transform.scaleY,
		rotation: transform.rotate,
	};
}

/**
 * Bounds policy: bounds reflect base content geometry (text glyphs + background,
 * sticker/image/video content area) and base transform. Post-effect spill (blur,
 * glow) and mask-clipped regions are intentionally excluded — handles manipulate
 * the canonical element geometry, not visual effect output.
 */
/**
 * An AI Composition layer as it is drawn: Remotion lays it out (its text, shapes and pictures), so its box is measured
 * in the player — the union of what its item shows, in canvas pixels. Null when it isn't on screen now.
 */
function aiLayerBounds({ elementId, canvasWidth, canvasHeight }: { elementId: string; canvasWidth: number; canvasHeight: number }): ElementBounds | null {
	if (typeof document === "undefined") return null;
	const layer = document.querySelector<HTMLElement>("[data-montage-layer]");
	const item = layer?.querySelector<HTMLElement>(`[data-ai-item="${CSS.escape(elementId)}"]`);
	if (!layer || !item) return null;
	const frame = layer.getBoundingClientRect();
	if (frame.width <= 0 || frame.height <= 0) return null;
	let left = Number.POSITIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (const node of item.querySelectorAll<HTMLElement>("*")) {
		const box = node.getBoundingClientRect();
		// What is drawn, not the full-frame boxes that lay it out.
		if (box.width < 1 || box.height < 1 || (box.width >= frame.width - 1 && box.height >= frame.height - 1)) continue;
		if (getComputedStyle(node).visibility === "hidden") continue;
		left = Math.min(left, box.left);
		top = Math.min(top, box.top);
		right = Math.max(right, box.right);
		bottom = Math.max(bottom, box.bottom);
	}
	if (!Number.isFinite(left)) return null;
	const sx = canvasWidth / frame.width;
	const sy = canvasHeight / frame.height;
	return {
		cx: ((left + right) / 2 - frame.left) * sx,
		cy: ((top + bottom) / 2 - frame.top) * sy,
		width: (right - left) * sx,
		height: (bottom - top) * sy,
		rotation: 0,
	};
}

function getElementBounds({
	element,
	canvasSize,
	mediaAsset,
	localTime,
	textFollow,
}: {
	element: TimelineElement;
	canvasSize: { width: number; height: number };
	mediaAsset?: MediaAsset | null;
	localTime: number;
	textFollow?: FollowOffset | null;
}): ElementBounds | null {
	if (element.type === "audio" || element.type === "effect") return null;
	if ("hidden" in element && element.hidden) return null;

	const { width: canvasWidth, height: canvasHeight } = canvasSize;

	if (element.type === "video" || element.type === "image") {
		const transform = resolveTransformAtTime({
			baseTransform: buildTransformFromParams({ params: element.params }),
			animations: element.animations,
			localTime,
		});
		// A cropped clip is fitted by the part it shows (timeline/crop.ts), as the renderer does.
		const { width: sourceWidth, height: sourceHeight } = croppedSize(
			mediaAsset?.width ?? canvasWidth,
			mediaAsset?.height ?? canvasHeight,
			// (its keyframed sides at this time: complete/crop-params.ts)
			cropAtTime({ params: element.params, animations: element.animations, localTime }) ?? null,
		);
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth,
			sourceHeight,
			transform,
		});
	}

	if (element.type === "sticker") {
		const transform = resolveTransformAtTime({
			baseTransform: buildTransformFromParams({ params: element.params }),
			animations: element.animations,
			localTime,
		});
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth: element.intrinsicWidth ?? STICKER_INTRINSIC_SIZE_FALLBACK,
			sourceHeight: element.intrinsicHeight ?? STICKER_INTRINSIC_SIZE_FALLBACK,
			transform,
		});
	}

	if (element.type === "graphic" && element.definitionId.startsWith("ai.") && element.definitionId !== "ai.Composition") {
		const drawn = aiLayerBounds({ elementId: element.id, canvasWidth, canvasHeight });
		if (drawn) return drawn;
	}

	if (element.type === "graphic") {
		const transform = resolveTransformAtTime({
			baseTransform: buildTransformFromParams({ params: element.params }),
			animations: element.animations,
			localTime,
		});
		// a compound clip is a whole frame (its timeline's canvas), not a square shape
		const frame = element.definitionId === "ai.Composition";
		return getVisualElementBounds({
			canvasWidth,
			canvasHeight,
			sourceWidth: frame ? canvasWidth : DEFAULT_GRAPHIC_SOURCE_SIZE,
			sourceHeight: frame ? canvasHeight : DEFAULT_GRAPHIC_SOURCE_SIZE,
			transform,
		});
	}

	if (element.type === "text") {
		const authored = resolveTransformAtTime({
			baseTransform: buildTransformFromParams({ params: element.params }),
			animations: element.animations,
			localTime,
		});
		// The renderer applies a tracker to the authored anchor, before drawing
		// text in T·S·R order. Even an ordinary uniform box needs that basis
		// when following; applying the tracker to its absolute canvas center
		// would scale/rotate around the wrong origin.
		let transform = authored;
		if (textFollow) {
			const p = followPlace({ x: authored.position.x, y: authored.position.y, scaleX: authored.scaleX, scaleY: authored.scaleY, rotate: authored.rotate }, textFollow);
			transform = { ...authored, position: { x: p.x, y: p.y }, scaleX: p.scaleX, scaleY: p.scaleY, rotate: p.rotate };
		}

		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;

		const measured = measureTextElement({
			element,
			canvasHeight,
			canvasWidth,
			localTime,
			ctx,
			includePopSelectionBounds: true,
		});

		return getTransformedRectBounds({
			canvasWidth,
			canvasHeight,
			rect: measured.visualRect,
			transform,
			follow: textFollow,
		});
	}

	return null;
}

export const ROTATION_HANDLE_OFFSET = 18;

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Edge = "right" | "left" | "bottom";

/** Map normalized coordinates in the element's canonical box to the visible canvas. */
export function getBoundsPoint(bounds: ElementBounds, x: number, y: number): BoundsPoint {
	if (bounds.textAffine) {
		const { halfX, halfY } = bounds.textAffine;
		return { x: bounds.cx + x * halfX.x + y * halfY.x, y: bounds.cy + x * halfX.y + y * halfY.y };
	}
	const rad = bounds.rotation * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad), w = x * bounds.width / 2, h = y * bounds.height / 2;
	return { x: bounds.cx + w * cos - h * sin, y: bounds.cy + w * sin + h * cos };
}

export function getCornerPosition({ bounds, corner }: { bounds: ElementBounds; corner: Corner }): BoundsPoint {
	return getBoundsPoint(bounds, corner.endsWith("left") ? -1 : 1, corner.startsWith("top") ? -1 : 1);
}

export function getEdgeHandlePosition({ bounds, edge }: { bounds: ElementBounds; edge: Edge }): BoundsPoint {
	return getBoundsPoint(bounds, edge === "right" ? 1 : edge === "left" ? -1 : 0, edge === "bottom" ? 1 : 0);
}

/** True extents on canvas axes, useful for snapping and safe zones without assuming a rectangle. */
export function getBoundsAabb(bounds: ElementBounds): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
	const p = [-1, 1].flatMap(x => [-1, 1].map(y => getBoundsPoint(bounds, x, y)));
	const left = Math.min(...p.map(a => a.x)), right = Math.max(...p.map(a => a.x)), top = Math.min(...p.map(a => a.y)), bottom = Math.max(...p.map(a => a.y));
	return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** Inverse of the actual two text basis vectors. Forward and inverse use the same box. */
export function affineBoundsContains(bounds: ElementBounds, x: number, y: number): boolean {
	const a = bounds.textAffine;
	if (!a) return false;
	const dx = x - bounds.cx, dy = y - bounds.cy, det = a.halfX.x * a.halfY.y - a.halfY.x * a.halfX.y;
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return false;
	const u = (dx * a.halfY.y - dy * a.halfY.x) / det, v = (a.halfX.x * dy - a.halfX.y * dx) / det;
	return Math.abs(u) <= 1 + 1e-9 && Math.abs(v) <= 1 + 1e-9;
}

/** The handles of a single selection only need its own geometry, even in a densely layered scene. */
export function getVisibleElementWithBounds({
	tracks, selection, currentTime, canvasSize, mediaAssets,
}: {
	tracks: SceneTracks;
	selection: ElementRef;
	currentTime: number;
	canvasSize: { width: number; height: number };
	mediaAssets: MediaAsset[];
}): ElementWithBounds | null {
	const hit = findElementOnTrack({ tracks, ...selection });
	if (!hit || hit.track.type === "audio" || ("hidden" in hit.track && hit.track.hidden)) return null;
	const { track, element } = hit;
	if (currentTime < element.startTime || currentTime >= element.startTime + element.duration) return null;
	const localTime = getElementLocalTime({
		timelineTime: currentTime, elementStartTime: element.startTime, elementDuration: element.duration,
	});
	const mediaAsset = element.type === "video" || element.type === "image" ? mediaAssets.find((asset) => asset.id === element.mediaId) : undefined;
	const offset = element.follow && makeFollowResolver(tracks, canvasSize)(element.follow, currentTime);
	const bounds = getElementBounds({ element, canvasSize, mediaAsset, localTime, textFollow: element.type === "text" ? offset : undefined });
	if (!bounds) return null;
	return { trackId: track.id, elementId: element.id, element, bounds: offset && element.type !== "text" ? followBounds(bounds, offset) : bounds };
}

export function getVisibleElementsWithBounds({
	tracks,
	currentTime,
	canvasSize,
	mediaAssets,
}: {
	tracks: SceneTracks;
	currentTime: number;
	canvasSize: { width: number; height: number };
	mediaAssets: MediaAsset[];
}): ElementWithBounds[] {
	const mediaMap = new Map(mediaAssets.map((m) => [m.id, m]));
	const orderedTracks = [
		...tracks.overlay.filter((track) => !("hidden" in track && track.hidden)),
		...(!tracks.main.hidden ? [tracks.main] : []),
	].reverse();

	const result: ElementWithBounds[] = [];
	const follow = makeFollowResolver(tracks, canvasSize);

	for (const track of orderedTracks) {
		const elements = track.elements
			.filter((element) => !("hidden" in element && element.hidden))
			.filter(
				(element) =>
					currentTime >= element.startTime &&
					currentTime < element.startTime + element.duration,
			)
			.slice()
			.sort((a, b) => {
				if (a.startTime !== b.startTime) return a.startTime - b.startTime;
				return a.id.localeCompare(b.id);
			});

		for (const element of elements) {
			const localTime = getElementLocalTime({
				timelineTime: currentTime,
				elementStartTime: element.startTime,
				elementDuration: element.duration,
			});
			const mediaAsset =
				element.type === "video" || element.type === "image"
					? mediaMap.get(element.mediaId)
					: undefined;
			const off = element.follow ? follow(element.follow, currentTime) : null;
			const bounds = getElementBounds({
				element,
				canvasSize,
				mediaAsset,
				localTime,
				textFollow: element.type === "text" ? off : undefined,
			});
			if (bounds) {
				// A layer that follows a tracker is drawn (and grabbed) where the tracker puts it.
				result.push({
					trackId: track.id,
					elementId: element.id,
					element,
					bounds: off && element.type !== "text" ? followBounds(bounds, off) : bounds,
				});
			}
		}
	}

	return result;
}

/** The existing non-text following layer box policy (text uses its authored basis above). */
function followBounds(bounds: ElementBounds, off: FollowOffset): ElementBounds {
	const p = followPlace({ x: bounds.cx, y: bounds.cy, scaleX: 1, scaleY: 1, rotate: bounds.rotation }, off);
	return { ...bounds, cx: p.x, cy: p.y, width: bounds.width * p.scaleX, height: bounds.height * p.scaleY, rotation: p.rotate };
}

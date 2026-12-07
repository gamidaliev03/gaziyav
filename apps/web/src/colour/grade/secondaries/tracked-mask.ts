import { trackBoxAt } from "@/motion/tracker";
import type { Tracker } from "@/motion/types";
import type { ParamValues } from "@/params";
import { cropFillScale, type CropRect } from "@/timeline/crop";

export const COLOR_MASK_TRACK_KEY = "qTrack";

type Point = { x: number; y: number };
export type MaskRect = [number, number, number, number];
export const colorMaskJob = (elementId: string, nodeId: string): string => `color-mask:${elementId}:${nodeId}`;
type Bounds = { cx: number; cy: number; width: number; height: number; rotation: number };

export interface ColorMaskTrack {
	mediaId: string;
	tracker: Tracker;
}

export interface MaskSourceFrame {
	mediaId: string;
	seconds: number;
	width: number;
	height: number;
	crop?: CropRect;
}

const tracks = new Map<string, ColorMaskTrack | null>();

export function colorMaskTrack(params: ParamValues): ColorMaskTrack | null {
	const raw = params[COLOR_MASK_TRACK_KEY];
	if (typeof raw !== "string" || !raw) return null;
	if (tracks.has(raw)) return tracks.get(raw) ?? null;
	let track: ColorMaskTrack | null = null;
	try {
		const parsed = JSON.parse(raw) as ColorMaskTrack;
		const samples = parsed?.tracker?.samples;
		if (typeof parsed?.mediaId === "string" && Array.isArray(samples) && samples.length > 1 && samples.every((row) => Array.isArray(row) && row.length >= 5 && row.every(Number.isFinite) && row[3] > 0 && row[4] > 0)) track = parsed;
	} catch {
		// Ignore a damaged track when opening old projects.
	}
	if (tracks.size >= 12) tracks.delete(tracks.keys().next().value as string);
	tracks.set(raw, track);
	return track;
}

const rotate = ({ x, y }: Point, angle: number): Point => ({ x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) });
const radians = (degrees: number) => degrees * Math.PI / 180;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Mirrors the compositor's straightened crop and its inverse, in picture fractions. */
export function cropPoint(point: Point, crop: CropRect | undefined, frame: { width: number; height: number }, inverse = false): Point {
	if (!crop) return point;
	const rotation = crop.rotation ?? 0;
	const fill = rotation ? cropFillScale({ rotation, sourceWidth: frame.width, sourceHeight: frame.height }) : 1;
	if (inverse) {
		const { x, y } = rotate({ x: (crop.x + point.x * crop.width - 0.5) * frame.width, y: (crop.y + point.y * crop.height - 0.5) * frame.height }, -radians(rotation));
		return { x: 0.5 + x / (frame.width * fill), y: 0.5 + y / (frame.height * fill) };
	}
	const { x, y } = rotate({ x: (point.x - 0.5) * frame.width, y: (point.y - 0.5) * frame.height }, radians(rotation));
	return { x: (0.5 + x * fill / frame.width - crop.x) / crop.width, y: (0.5 + y * fill / frame.height - crop.y) / crop.height };
}

/** The rectangle drawn in the viewer, projected back to the original video for the local tracker. */
export function trackedRect(a: Point, b: Point, bounds: Bounds, crop: CropRect | undefined, frame: { width: number; height: number }): MaskRect | null {
	if (!(Math.abs(bounds.width) > 1 && Math.abs(bounds.height) > 1 && frame.width && frame.height)) return null;
	const points = [a, { x: a.x, y: b.y }, { x: b.x, y: a.y }, b].map((p) => {
		const { x, y } = rotate({ x: p.x - bounds.cx, y: p.y - bounds.cy }, -radians(bounds.rotation));
		return cropPoint({ x: x / bounds.width + 0.5, y: y / bounds.height + 0.5 }, crop, frame, true);
	});
	const x = clamp01(Math.min(...points.map((p) => p.x)));
	const y = clamp01(Math.min(...points.map((p) => p.y)));
	const w = clamp01(Math.max(...points.map((p) => p.x))) - x;
	const h = clamp01(Math.max(...points.map((p) => p.y))) - y;
	return w >= 0.025 && h >= 0.025 ? [x, y, w, h] : null;
}

/** Centre and two radius vectors in the currently cropped picture. */
export function trackedMaskPose(track: ColorMaskTrack, frame: MaskSourceFrame | undefined): { at: Point; u: Point; v: Point } | null {
	if (!frame || track.mediaId !== frame.mediaId) return null;
	const box = trackBoxAt(track.tracker, frame.seconds);
	if (!box) return null;
	const [width, height] = track.tracker.frame;
	if (!(width > 0 && height > 0)) return null;
	const at = cropPoint({ x: box.cx, y: box.cy }, frame.crop, frame);
	const edge = (x: number, y: number) => {
		const d = rotate({ x, y }, radians(box.angle));
		const p = cropPoint({ x: box.cx + d.x / width, y: box.cy + d.y / height }, frame.crop, frame);
		return { x: p.x - at.x, y: p.y - at.y };
	};
	return { at, u: edge(box.w * width / 2, 0), v: edge(0, box.h * height / 2) };
}

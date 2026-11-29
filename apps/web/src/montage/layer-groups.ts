// Pure rules of the AI-layer clips (layer-proxies.ts on the page, server/render.ts on the server): which motion
// templates are rendered together into one transparent clip, how long a render may take, and how much disk it needs.
// No runtime imports, so the server and the unit tests can use it.
import type { MontageItem } from "./types";

/** Layers on one track closer than this (s) share one render: a browser start costs more than a few empty frames. */
export const CLUSTER_GAP_S = 3;

/** The track key of layers that sit on no known track: their clip goes on top of everything. */
export const TOP_TRACK = "";

export interface PlannedGroup {
	zTrack: string;
	items: MontageItem[];
}

/**
 * Splits each track's layers into stretches (layers that touch or sit within `gap` s of each other), so a title at
 * 0:02 and another at 9:40 are two short clips, not one ten-minute render. The layers keep their order (top first).
 * `all` (export): every stretch; otherwise only the stretches `covered` says have a clip above them (the editor's
 * preview keeps the live overlay for the rest). `order` = the flattened tracks top → main; a stretch on the top track
 * (or none) needs a clip only at export.
 */
export function planGroups({
	items,
	order,
	all,
	covered,
	gap = CLUSTER_GAP_S,
}: {
	items: MontageItem[];
	order: string[];
	all: boolean;
	covered: (stretch: MontageItem[], zTrack: string, index: number) => boolean;
	gap?: number;
}): PlannedGroup[] {
	const byTrack = new Map<string, { it: MontageItem; i: number }[]>();
	items.forEach((it, i) => {
		const z = it.zTrack && order.includes(it.zTrack) ? it.zTrack : TOP_TRACK;
		byTrack.set(z, [...(byTrack.get(z) ?? []), { it, i }]);
	});
	const out: PlannedGroup[] = [];
	for (const [zTrack, list] of byTrack) {
		const index = zTrack === TOP_TRACK ? -1 : order.indexOf(zTrack);
		if (!all && index <= 0) continue; // the top track (or none): the live overlay is already right
		const sorted = [...list].sort((a, b) => a.it.from - b.it.from || a.i - b.i);
		let cur: { it: MontageItem; i: number }[] = [];
		let end = -Infinity;
		const flush = () => {
			if (!cur.length) return;
			const stretch = cur.sort((a, b) => a.i - b.i).map((x) => x.it);
			if (all || covered(stretch, zTrack, index)) out.push({ zTrack, items: stretch });
			cur = [];
		};
		for (const x of sorted) {
			if (cur.length && x.it.from > end + gap) flush();
			cur.push(x);
			end = Math.max(end, x.it.from + Math.max(0, x.it.dur));
		}
		flush();
	}
	return out;
}

/** Pixels of the canvas against 1080p (at least 1). */
const pixelFactor = (width: number, height: number) => Math.max(1, (Math.max(1, width) * Math.max(1, height)) / (1920 * 1080));

/**
 * Time limits (s) that grow with the layer's length instead of a fixed 30 / 10 minutes: the render is allowed 2 frames
 * a second at 1080p (measured ≈ 60), the conversion to the timeline's clip 10 (measured ≥ 30); never under the old limits.
 */
export function layerTimeouts(frames: number, width: number, height: number): { render: number; convert: number } {
	const px = pixelFactor(width, height);
	const n = Math.max(1, frames);
	return { render: Math.max(1800, Math.ceil((n / 2) * px)), convert: Math.max(600, Math.ceil((n / 10) * px)) };
}

/** ProRes 4444 of a full 1080p frame ≈ 0.42 byte a pixel (26 MB a second at 30 fps, PLAN 15.11); its HEVC clip ≈ a tenth. */
const PRORES_BYTES_PER_PIXEL = 0.45;
const CLIP_BYTES_PER_PIXEL = 0.06;

/** The most disk a layer render takes while it runs (ProRes intermediate + its HEVC clip + the copy handed out). */
export function layerDiskBytes(frames: number, width: number, height: number): number {
	const px = Math.max(1, frames) * Math.max(1, width) * Math.max(1, height);
	return Math.ceil(px * (PRORES_BYTES_PER_PIXEL + 2 * CLIP_BYTES_PER_PIXEL));
}

/** Room kept free on the disk beside a render (the project, the export itself, macOS). */
export const DISK_RESERVE_BYTES = 2e9;

/** Whether a render of this size fits on a disk with `free` bytes left. */
export function fitsOnDisk(free: number | null, frames: number, width: number, height: number): boolean {
	if (free == null || !Number.isFinite(free)) return true; // unknown: never block on a guess
	return free - layerDiskBytes(frames, width, height) >= DISK_RESERVE_BYTES;
}

/** Frames the layers cover: [first, last] on the frame grid (nothing is rendered outside them). */
export function coveredFrames(input: { items: { from: number; dur: number }[]; fps: number; durationInFrames: number }): [number, number] {
	const first = Math.max(0, Math.floor(Math.min(...input.items.map((i) => i.from)) * input.fps + 1e-6));
	const end = Math.max(...input.items.map((i) => i.from + i.dur));
	const last = Math.min(input.durationInFrames - 1, Math.max(first, Math.ceil(end * input.fps - 1e-6) - 1));
	return [first, last];
}

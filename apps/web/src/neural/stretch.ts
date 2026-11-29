// How much the project's frame enlarges a clip's own picture, and which frame rate it lacks — pure, type imports only
// (the Picture quality tool's default size, the quiet rows of Project settings, WISHES 98).
//
// A clip is drawn at contain(frame / its picture) × its own scale (the editor's fit rule, production/review.ts): a
// 1080×1920 clip in a 2160×3840 frame is drawn twice its own size, so its file lacks half the pixels it is shown with.

export interface Size {
	width: number;
	height: number;
}

/** A clip whose picture is drawn more than this much bigger than its file is offered the tool (the old offer's bar). */
export const STRETCH_LIMIT = 1.15;
/** The largest size the helper makes (a 4× pass). */
export const MAX_FACTOR = 4;

/** How many times bigger than its file the clip is drawn in the frame. */
export function enlargement(media: Size, canvas: Size, scale = 1): number {
	if (!(media.width > 0 && media.height > 0 && canvas.width > 0 && canvas.height > 0)) return 1;
	const s = Number.isFinite(scale) && scale !== 0 ? Math.abs(scale) : 1;
	return Math.min(canvas.width / media.width, canvas.height / media.height) * s;
}

export type QualitySize = "same" | "2" | "4" | "frame";

/** The size choice that closes a gap of `factor`: as is up to the limit, 2× up to 2.2, else 4×. */
export function sizeFor(factor: number): Exclude<QualitySize, "frame"> {
	if (!(factor > STRETCH_LIMIT)) return "same";
	return factor <= 2.2 ? "2" : "4";
}

/** «To the frame»: the factor that makes the file as big as it is drawn (1…4, two decimals; 1 = nothing to do). */
export function frameFactor(factor: number): number {
	if (!(factor > 1.005)) return 1;
	return Math.min(MAX_FACTOR, Math.round(factor * 100) / 100);
}

/** The pixel size a factor makes of a picture (even sides: what the encoder takes). */
export function scaledSize(media: Size, factor: number): Size {
	if (factor === 2 || factor === 4) return { width: media.width * factor, height: media.height * factor };
	const even = (v: number) => Math.max(2, Math.round((v * factor) / 2) * 2);
	return { width: even(media.width), height: even(media.height) };
}

interface ClipLike {
	id: string;
	type: string;
	mediaId?: string;
	params?: Record<string, unknown>;
}
interface TrackLike {
	id: string;
	elements: readonly unknown[];
}
interface AssetLike {
	id: string;
	type: string;
	width?: number;
	height?: number;
	fps?: number;
}

export interface StretchedClip {
	trackId: string;
	elementId: string;
	factor: number;
	size: Exclude<QualitySize, "frame">;
}

const scaleOf = (clip: ClipLike) => {
	const v = Number(clip.params?.["transform.scaleX"] ?? 1);
	return Number.isFinite(v) && v !== 0 ? v : 1;
};

function pictureClips(tracks: readonly TrackLike[], assets: readonly AssetLike[], types: ReadonlySet<string>) {
	const byId = new Map(assets.map((a) => [a.id, a]));
	const out: Array<{ trackId: string; clip: ClipLike; asset: AssetLike }> = [];
	for (const track of tracks) {
		for (const raw of track.elements) {
			const clip = raw as ClipLike;
			if (!types.has(clip.type) || !clip.mediaId) continue;
			const asset = byId.get(clip.mediaId);
			if (asset) out.push({ trackId: track.id, clip, asset });
		}
	}
	return out;
}

const PICTURES = new Set(["video", "image"]);
const VIDEOS = new Set(["video"]);

/** The video clips and photos the frame draws bigger than their files (each with the size that fixes it). */
export function stretchedClips(tracks: readonly TrackLike[], assets: readonly AssetLike[], canvas: Size): StretchedClip[] {
	return pictureClips(tracks, assets, PICTURES).flatMap(({ trackId, clip, asset }) => {
		if (!asset.width || !asset.height) return [];
		const factor = enlargement({ width: asset.width, height: asset.height }, canvas, scaleOf(clip));
		return factor > STRETCH_LIMIT ? [{ trackId, elementId: clip.id, factor, size: sizeFor(factor) }] : [];
	});
}

export interface SlowClip {
	trackId: string;
	elementId: string;
	fps: number;
}

/** The video clips whose own frame rate is below the project's (half a frame of slack: 29.97 in a 30 project is fine). */
export function slowClips(tracks: readonly TrackLike[], assets: readonly AssetLike[], projectFps: number): SlowClip[] {
	return pictureClips(tracks, assets, VIDEOS).flatMap(({ trackId, clip, asset }) =>
		asset.fps && asset.fps > 0 && asset.fps < projectFps - 0.5 ? [{ trackId, elementId: clip.id, fps: asset.fps }] : [],
	);
}

/**
 * What the «Compact» export measures of the film before the press (wish 118, docs/maps-1127/engine-compact.md §6.2):
 * frame pairs drawn small at times spread over the film (a frame and the next one), and from each pair two numbers —
 * how much moves (the mean luma change between the two frames) and how much detail the picture has (the mean luma
 * step to the neighbour pixel). The same functions read the calibration clips (made by ffmpeg, compact/calibration.ts),
 * so what the page measures and what the predictor was fitted on are one measure.
 */

/** The long side of the frames the analysis draws (px). */
export const PROBE_LONG_SIDE = 192;
/** How many frame pairs are drawn: enough for a short film, never more for a long one (seconds, not minutes). */
export const probeCount = (seconds: number): number =>
	Math.max(6, Math.min(40, Math.round(seconds / 6)));

/** The probe frame size for a canvas: its long side at PROBE_LONG_SIDE, even numbers. */
export function probeSize(canvas: { width: number; height: number }): {
	width: number;
	height: number;
} {
	const scale = PROBE_LONG_SIDE / Math.max(canvas.width, canvas.height);
	const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
	return { width: even(canvas.width), height: even(canvas.height) };
}

/** The sample times (seconds): `count` points spread evenly inside the film, away from its very ends. */
export function probeTimes(
	seconds: number,
	fps: number,
	count = probeCount(seconds),
): number[] {
	const frame = 1 / Math.max(1, fps);
	const usable = Math.max(0, seconds - 2 * frame);
	return Array.from({ length: count }, (_, i) =>
		Math.min(usable, ((i + 0.5) / count) * usable),
	);
}

/** Luma (0…255) of RGBA pixels (a canvas's ImageData). */
export function lumaOfRgba(rgba: Uint8ClampedArray | Uint8Array): Uint8Array {
	const out = new Uint8Array(rgba.length / 4);
	for (let i = 0, j = 0; j < out.length; i += 4, j++)
		out[j] = Math.round(
			0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2],
		);
	return out;
}

/**
 * Luma of a large frame averaged down to a small one (each small pixel the mean of the large pixels under it), as
 * ffmpeg's scaler does for the calibration clips. A frame drawn straight at the small size samples a few pixels
 * and keeps their noise: the page read a still noisy face as a moving one (1.0.74: «needs 216 MB an hour»).
 */
export function boxDown(luma: Uint8Array, width: number, height: number, outWidth: number, outHeight: number): Uint8Array {
	const out = new Uint8Array(outWidth * outHeight);
	const sx = width / outWidth;
	const sy = height / outHeight;
	for (let y = 0; y < outHeight; y++) {
		const y0 = Math.floor(y * sy);
		const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((y + 1) * sy)));
		for (let x = 0; x < outWidth; x++) {
			const x0 = Math.floor(x * sx);
			const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((x + 1) * sx)));
			let sum = 0;
			for (let yy = y0; yy < y1; yy++) {
				const row = yy * width;
				for (let xx = x0; xx < x1; xx++) sum += luma[row + xx];
			}
			out[y * outWidth + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
		}
	}
	return out;
}

/** Mean luma step to the right and lower neighbour (0…255): flat walls ≈ 0.5, a face over a ramp ≈ 2, foliage ≫ 5. */
export function detailOf(
	luma: Uint8Array,
	width: number,
	height: number,
): number {
	let sum = 0;
	let n = 0;
	for (let y = 0; y < height - 1; y++) {
		const row = y * width;
		for (let x = 0; x < width - 1; x++) {
			const v = luma[row + x];
			sum +=
				Math.abs(luma[row + x + 1] - v) + Math.abs(luma[row + width + x] - v);
			n += 2;
		}
	}
	return n ? sum / n : 0;
}

/** Mean luma change between two frames of the same size (0…255): a still shot ≈ 0–1, a fast pan ≫ 10. */
export function motionOf(a: Uint8Array, b: Uint8Array): number {
	const n = Math.min(a.length, b.length);
	let sum = 0;
	for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
	return n ? sum / n : 0;
}

export interface FilmFeatures {
	/** mean motion of the pairs (0…255) */
	motion: number;
	/** mean detail of the frames (0…255) */
	detail: number;
	/** the share of pairs where (almost) nothing moves */
	still: number;
	/** how many pairs were measured */
	samples: number;
}

/** The pairs' numbers as one description of the film. */
export function summarize(
	pairs: Array<{ motion: number; detail: number }>,
): FilmFeatures {
	if (!pairs.length) return { motion: 0, detail: 0, still: 1, samples: 0 };
	const mean = (pick: (p: { motion: number; detail: number }) => number) =>
		pairs.reduce((s, p) => s + pick(p), 0) / pairs.length;
	return {
		motion: mean((p) => p.motion),
		detail: mean((p) => p.detail),
		still: pairs.filter((p) => p.motion < 0.6).length / pairs.length,
		samples: pairs.length,
	};
}

/** One pair's numbers from two luma frames. */
export function pairFeatures(
	a: Uint8Array,
	b: Uint8Array,
	width: number,
	height: number,
): { motion: number; detail: number } {
	return {
		motion: motionOf(a, b),
		detail: (detailOf(a, width, height) + detailOf(b, width, height)) / 2,
	};
}

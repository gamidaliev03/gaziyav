/**
 * The fit behind export/compact.ts PREDICTOR: least squares of ln(ceiling − VMAF) on ln(bits per pixel),
 * ln(motion + 0.5), ln(detail + 0.5), ln(short / 720) and ln(bits per pixel)·ln(motion + 0.5) (moving pictures gain more
 * per bit), over the measured rows below, but those within half a point of
 * their size's ceiling and those where x265 could not go as low as asked (it wrote > 1.3× the rate). The rows were measured on this Mac on 28.11 with the bundled ffmpeg
 * (GaziyavShell/dist/v73): synthetic 8 s 1080p30 clips (no footage of the owner's), x265 10-bit two-pass medium,
 * VMAF vmaf_v0.6.1 every 3rd frame against the clip, the encode upscaled bicubic to 1080. compact.test.ts refits them
 * and checks the constants.
 */

export interface CalibrationRow {
	clip: string;
	motion: number;
	detail: number;
	short: number;
	kbps: number;
	realKbps: number;
	vmaf: number;
	speed: number;
}

const WIDTH: Record<number, number> = { 540: 960, 720: 1280, 1080: 1920 };

export const bppOf = (
	row: Pick<CalibrationRow, "short" | "realKbps">,
	fps = 30,
) => (row.realKbps * 1000) / (WIDTH[row.short] * row.short * fps);

/** Solves the normal equations (Gauss–Jordan with partial pivoting). */
function solve(a: number[][], b: number[]): number[] {
	const n = b.length;
	const m = a.map((row, i) => [...row, b[i]]);
	for (let c = 0; c < n; c++) {
		let pivot = c;
		for (let r = c + 1; r < n; r++)
			if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
		[m[c], m[pivot]] = [m[pivot], m[c]];
		for (let r = 0; r < n; r++) {
			if (r === c || m[c][c] === 0) continue;
			const f = m[r][c] / m[c][c];
			for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
		}
	}
	return m.map((row, i) => row[n] / row[i]);
}

export const regressors = (
	row: Pick<CalibrationRow, "motion" | "detail" | "short" | "realKbps">,
) => {
	const bpp = Math.log(bppOf(row));
	const motion = Math.log(row.motion + 0.5);
	return [
		1,
		bpp,
		motion,
		Math.log(row.detail + 0.5),
		Math.log(row.short / 720),
		bpp * motion,
	];
};

/** a0 … a4 of the predictor from `rows`; `rmse` in VMAF points over the rows used. */
export function fitPredictor(
	rows: CalibrationRow[],
	ceiling: (short: number) => number,
): {
	a0: number;
	a1: number;
	a2: number;
	a3: number;
	a4: number;
	a5: number;
	rmse: number;
	n: number;
} {
	const used = rows.filter(
		(r) => r.vmaf < ceiling(r.short) - 0.5 && r.realKbps <= r.kbps * 1.3,
	);
	const xs = used.map(regressors);
	const ys = used.map((r) => Math.log(ceiling(r.short) - r.vmaf));
	const k = 6;
	const ata = Array.from({ length: k }, (_, i) =>
		Array.from({ length: k }, (_, j) =>
			xs.reduce((s, x) => s + x[i] * x[j], 0),
		),
	);
	const atb = Array.from({ length: k }, (_, i) =>
		xs.reduce((s, x, n) => s + x[i] * ys[n], 0),
	);
	const a = solve(ata, atb);
	const predicted = (x: number[], short: number) =>
		ceiling(short) - Math.exp(x.reduce((t, v, i) => t + v * a[i], 0));
	const rmse = Math.sqrt(
		used.reduce((s, r, n) => s + (r.vmaf - predicted(xs[n], r.short)) ** 2, 0) /
			Math.max(1, used.length),
	);
	return {
		a0: a[0],
		a1: a[1],
		a2: a[2],
		a3: a[3],
		a4: a[4],
		a5: a[5],
		rmse,
		n: used.length,
	};
}

/**
 * The measured rows (28.11). «fractal» (ffmpeg's mandelbrot zoom: every pixel's structure changes while its luma barely
 * does) is kept but left out of the fit: the page's two numbers read it as easy, it is not (VMAF 30–78 where the model
 * says 82–92). Such a film is caught by the check after the encode and encoded again, larger.
 */
export const CALIBRATION_ROWS: CalibrationRow[] = [
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 720,
		kbps: 190,
		realKbps: 194,
		vmaf: 86.72,
		speed: 1.22,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 720,
		kbps: 400,
		realKbps: 398,
		vmaf: 88.19,
		speed: 1.0,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 720,
		kbps: 830,
		realKbps: 818,
		vmaf: 89.09,
		speed: 0.92,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 720,
		kbps: 1700,
		realKbps: 1679,
		vmaf: 89.54,
		speed: 0.61,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 720,
		kbps: 3400,
		realKbps: 3308,
		vmaf: 89.84,
		speed: 0.46,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 1080,
		kbps: 190,
		realKbps: 197,
		vmaf: 91.37,
		speed: 0.85,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 1080,
		kbps: 400,
		realKbps: 400,
		vmaf: 92.39,
		speed: 0.83,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 1080,
		kbps: 830,
		realKbps: 823,
		vmaf: 93.28,
		speed: 0.78,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 1080,
		kbps: 1700,
		realKbps: 1671,
		vmaf: 93.81,
		speed: 0.5,
	},
	{
		clip: "head",
		motion: 0.559,
		detail: 2.787,
		short: 1080,
		kbps: 3400,
		realKbps: 3348,
		vmaf: 94.36,
		speed: 0.38,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 720,
		kbps: 190,
		realKbps: 196,
		vmaf: 82.95,
		speed: 1.0,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 720,
		kbps: 400,
		realKbps: 403,
		vmaf: 84.82,
		speed: 0.91,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 720,
		kbps: 830,
		realKbps: 824,
		vmaf: 85.8,
		speed: 0.83,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 720,
		kbps: 1700,
		realKbps: 1684,
		vmaf: 86.87,
		speed: 0.58,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 720,
		kbps: 3400,
		realKbps: 3331,
		vmaf: 87.64,
		speed: 0.45,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 1080,
		kbps: 190,
		realKbps: 196,
		vmaf: 84.89,
		speed: 0.68,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 1080,
		kbps: 400,
		realKbps: 402,
		vmaf: 86.61,
		speed: 0.62,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 1080,
		kbps: 830,
		realKbps: 823,
		vmaf: 87.66,
		speed: 0.49,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 1080,
		kbps: 1700,
		realKbps: 1668,
		vmaf: 88.57,
		speed: 0.41,
	},
	{
		clip: "headmove",
		motion: 3.664,
		detail: 3.296,
		short: 1080,
		kbps: 3400,
		realKbps: 3351,
		vmaf: 90.07,
		speed: 0.29,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 720,
		kbps: 190,
		realKbps: 198,
		vmaf: 32.87,
		speed: 0.68,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 720,
		kbps: 400,
		realKbps: 400,
		vmaf: 47.32,
		speed: 0.57,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 720,
		kbps: 830,
		realKbps: 831,
		vmaf: 65.58,
		speed: 0.57,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 720,
		kbps: 1700,
		realKbps: 1666,
		vmaf: 80.81,
		speed: 0.5,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 720,
		kbps: 3400,
		realKbps: 3321,
		vmaf: 87.17,
		speed: 0.43,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 1080,
		kbps: 190,
		realKbps: 449,
		vmaf: 15.88,
		speed: 0.56,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 1080,
		kbps: 400,
		realKbps: 408,
		vmaf: 44.13,
		speed: 0.3,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 1080,
		kbps: 830,
		realKbps: 819,
		vmaf: 60.07,
		speed: 0.3,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 1080,
		kbps: 1700,
		realKbps: 1700,
		vmaf: 79.61,
		speed: 0.3,
	},
	{
		clip: "pan",
		motion: 24.117,
		detail: 5.578,
		short: 1080,
		kbps: 3400,
		realKbps: 3335,
		vmaf: 88.96,
		speed: 0.3,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 720,
		kbps: 190,
		realKbps: 194,
		vmaf: 81.15,
		speed: 1.06,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 720,
		kbps: 400,
		realKbps: 400,
		vmaf: 84.34,
		speed: 0.82,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 720,
		kbps: 830,
		realKbps: 830,
		vmaf: 85.49,
		speed: 0.85,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 720,
		kbps: 1700,
		realKbps: 1691,
		vmaf: 86.33,
		speed: 0.72,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 720,
		kbps: 3400,
		realKbps: 3369,
		vmaf: 87.55,
		speed: 0.61,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 1080,
		kbps: 190,
		realKbps: 195,
		vmaf: 79.58,
		speed: 0.71,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 1080,
		kbps: 400,
		realKbps: 402,
		vmaf: 82.87,
		speed: 0.7,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 1080,
		kbps: 830,
		realKbps: 825,
		vmaf: 84.01,
		speed: 0.5,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 1080,
		kbps: 1700,
		realKbps: 1683,
		vmaf: 84.57,
		speed: 0.44,
	},
	{
		clip: "slowpan",
		motion: 1.476,
		detail: 5.151,
		short: 1080,
		kbps: 3400,
		realKbps: 3342,
		vmaf: 84.79,
		speed: 0.37,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 720,
		kbps: 190,
		realKbps: 164,
		vmaf: 88.27,
		speed: 2.21,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 720,
		kbps: 400,
		realKbps: 221,
		vmaf: 88.53,
		speed: 2.09,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 720,
		kbps: 830,
		realKbps: 253,
		vmaf: 88.59,
		speed: 2.16,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 720,
		kbps: 1700,
		realKbps: 266,
		vmaf: 88.58,
		speed: 2.38,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 720,
		kbps: 3400,
		realKbps: 265,
		vmaf: 88.59,
		speed: 2.48,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 1080,
		kbps: 190,
		realKbps: 188,
		vmaf: 95.42,
		speed: 1.5,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 1080,
		kbps: 400,
		realKbps: 292,
		vmaf: 97.02,
		speed: 1.42,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 1080,
		kbps: 830,
		realKbps: 357,
		vmaf: 97.27,
		speed: 1.66,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 1080,
		kbps: 1700,
		realKbps: 409,
		vmaf: 97.36,
		speed: 1.66,
	},
	{
		clip: "slides",
		motion: 0,
		detail: 2.612,
		short: 1080,
		kbps: 3400,
		realKbps: 433,
		vmaf: 97.38,
		speed: 1.65,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 720,
		kbps: 190,
		realKbps: 198,
		vmaf: 37.44,
		speed: 1.83,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 720,
		kbps: 400,
		realKbps: 407,
		vmaf: 51.6,
		speed: 1.72,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 720,
		kbps: 830,
		realKbps: 832,
		vmaf: 61.59,
		speed: 1.48,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 720,
		kbps: 1700,
		realKbps: 1688,
		vmaf: 69.42,
		speed: 1.25,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 720,
		kbps: 3400,
		realKbps: 3361,
		vmaf: 75.81,
		speed: 0.95,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 1080,
		kbps: 190,
		realKbps: 204,
		vmaf: 29.77,
		speed: 1.1,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 1080,
		kbps: 400,
		realKbps: 407,
		vmaf: 45.63,
		speed: 1.04,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 1080,
		kbps: 830,
		realKbps: 833,
		vmaf: 58.34,
		speed: 1.0,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 1080,
		kbps: 1700,
		realKbps: 1685,
		vmaf: 68.86,
		speed: 0.9,
	},
	{
		clip: "fractal",
		motion: 2.169,
		detail: 3.911,
		short: 1080,
		kbps: 3400,
		realKbps: 3390,
		vmaf: 78.01,
		speed: 0.75,
	},
];
/** The rows the predictor is fitted on. */
export const FITTED_ROWS = CALIBRATION_ROWS.filter(
	(row) => row.clip !== "fractal",
);

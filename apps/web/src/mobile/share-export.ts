export type MovieFormat = "mp4" | "webm";

type Size = { width: number; height: number };

/** Scale the short edge on both portrait and landscape videos. Never upscale.
 * The first option is a small render for sharing, with source resolution available. */
export function phoneExportSizes({ width, height }: Size): Size[] {
	const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
	const short = Math.min(width, height);
	return [720, 1080, short]
		.filter((edge, i, all) => edge <= short && all.indexOf(edge) === i)
		.map((edge) => ({ width: even((width * edge) / short), height: even((height * edge) / short) }));
}

export function movieFile(buffer: ArrayBuffer, name: string, format: MovieFormat): File {
	const base = name.replace(/[\\/:*?"<>|]/g, "-").trim().replace(/\.(?:mp4|webm)$/i, "");
	return new File([buffer], (base || "Gaziyav") + "." + format, { type: "video/" + format });
}

export function canShareFiles(file: File): boolean {
	if (typeof navigator === "undefined" || !navigator.share || !navigator.canShare) return false;
	try {
		return navigator.canShare({ files: [file] });
	} catch {
		return false;
	}
}

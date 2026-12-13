import { outputSize } from "@/export/target";

export type MovieFormat = "mp4" | "webm";

type Size = { width: number; height: number };

/** Keep the largest even source frame last. Compare after rounding so e.g. 721px doesn't offer 720 twice. */
function exportSizes(canvas: Size, shortEdges: number[]): Size[] {
	const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
	const source = { width: even(canvas.width), height: even(canvas.height) };
	const short = Math.min(source.width, source.height);
	const smaller = shortEdges.filter(edge => edge < short).map(edge => outputSize(canvas, edge));
	return [...smaller, source];
}

export function phoneExportSizes(canvas: Size): Size[] {
	return exportSizes(canvas, [720, 1080]);
}

export function desktopExportSizes(canvas: Size): Size[] {
	return exportSizes(canvas, [480, 720, 1080]).reverse();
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

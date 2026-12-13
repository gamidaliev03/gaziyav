// Export manifest: what each exported file is (for a batch of ad variants), as <name>.json next to the file and
// one row per export in the folder's exports.csv. Written by the local server (app/api/export/manifest).

export interface ExportManifest {
	file: string;
	project: string;
	platform: string;
	format: string;
	width: number | null;
	height: number | null;
	fps: number | null;
	seconds: number;
	quality: string | null;
	video_kbps: number | null;
	audio: boolean;
	loudness_lufs: number | null;
	captions: boolean;
	range: string;
	bytes: number;
	exported_at: string;
	/** Bits per channel of the file's video stream, and of the picture it carries (a 10-bit file may hold 8-bit content). */
	file_bits?: number | null;
	content_bits?: number | null;
	/** Verification outcome for this written artifact (written-unchecked, verified, inconclusive, or invalid). */
	verification?: "written-unchecked" | "verified" | "inconclusive" | "invalid";
	/** Immutable artifact identifier linking manifest revisions to a single export output. */
	artifact_id?: string;
	/** Monotonically increasing verification attempt revision for this artifact (prevents stale overwrites). */
	verification_attempt?: number;
}

export const MANIFEST_COLUMNS = [
	"file",
	"project",
	"platform",
	"format",
	"width",
	"height",
	"fps",
	"seconds",
	"quality",
	"video_kbps",
	"audio",
	"loudness_lufs",
	"captions",
	"range",
	"bytes",
	"exported_at",
] as const satisfies readonly (keyof ExportManifest)[];

/** Files a manifest may sit next to (the server never writes beside anything else). */
export const MANIFEST_MEDIA = /\.(mp4|mov|webm|wav|mp3|m4a|flac|gif)$/i;

function csvCell(value: unknown): string {
	const text = value === null || value === undefined ? "" : String(value);
	return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function manifestCsvHeader(): string {
	return MANIFEST_COLUMNS.join(",");
}

export function manifestCsvRow(manifest: ExportManifest): string {
	return MANIFEST_COLUMNS.map((column) => csvCell(manifest[column])).join(",");
}

export interface SaveManifestOptions {
	signal?: AbortSignal;
	artifactId?: string;
	attempt?: number;
	fetchImpl?: typeof fetch;
}

/** Saves the manifest beside a file the save dialog just wrote; resolves to false when that didn't work. */
export async function saveManifest(path: string, manifest: ExportManifest, options?: SaveManifestOptions): Promise<boolean> {
	try {
		const fetchFn = options?.fetchImpl ?? fetch;
		const artifactId = options?.artifactId ?? manifest.artifact_id;
		const attempt = options?.attempt ?? manifest.verification_attempt;
		const response = await fetchFn("/api/export/manifest", {
			method: "POST",
			headers: { "content-type": "application/json", "X-Studio": "1" },
			body: JSON.stringify({
				file: path,
				manifest,
				...(artifactId ? { artifactId } : {}),
				...(typeof attempt === "number" ? { attempt } : {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		});
		return response.ok;
	} catch {
		return false;
	}
}

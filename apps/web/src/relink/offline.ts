// Clips whose media file is no longer in the project. The project keeps its own copy of every imported file, so moving,
// renaming or unplugging the user's originals changes nothing; a copy can still be lost (an import cut short by a crash
// or a full disk, a damaged library, an old profile). Such a clip played and exported as black without a word. Now the
// clip says «Offline», the project says so when it opens, the export refuses to render it black, and Relink finds the
// files in the folder the user points at (by verified name/size/stream compatibility, in any sub-folder; a renamed camera
// file by unique start timecode and length across the entire selection) and puts them back under the same clips, trims
// and effects.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { t } from "@/i18n";
import { processMediaAssets } from "@/media/processing";
import { probeMedia, type MediaProbe } from "@/media/probe";
import type { MediaAsset, MediaType } from "@/media/types";
import { storageService } from "@/services/storage/service";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import { usedSourceEndsByMediaId } from "@/timeline/media-used-range";
import { damagedOriginalOf, isDamaged } from "./damaged";
import { startRelinkSession } from "./relink-session";
import { generateUUID } from "@/utils/id";
import { trackMediaReceipt } from "@/media/store-tracker";

export interface OfflineClip {
	trackId: string;
	elementId: string;
	mediaId: string;
	name: string;
	/** A picture (or its detached sound) still identifies its source kind when the media row itself is gone. */
	visualSourceKind?: "video" | "image";
}

/** The media id of a clip that plays a file of the project (not a library sound: those have their own «Missing»). */
export function clipMediaId(element: TimelineElement): string | null {
	if (!("mediaId" in element) || !element.mediaId) return null;
	if ((element as { sourceType?: string }).sourceType === "library") return null;
	return element.mediaId;
}

/**
 * Clips on these tracks whose file is not among the project's media. `rendered`: only what an export would draw or
 * play (a hidden track or clip, a muted sound track, is left out).
 */
export function offlineClips({
	tracks,
	assets,
	rendered = false,
}: {
	tracks: SceneTracks;
	assets: readonly MediaAsset[];
	rendered?: boolean;
}): OfflineClip[] {
	const have = new Set(assets.map((asset) => asset.id));
	const out: OfflineClip[] = [];
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		const off = track as { hidden?: boolean; muted?: boolean; type?: string };
		if (rendered && (off.hidden || (off.type === "audio" && off.muted))) continue;
		for (const element of track.elements as TimelineElement[]) {
			const mediaId = clipMediaId(element);
			if (!mediaId || have.has(mediaId)) continue;
			if (rendered && (element as { hidden?: boolean }).hidden) continue;
			const visualSourceKind = element.type === "image" || element.type === "video"
				? element.type
				: element.type === "audio" && element.sourceType === "upload" && element.detachedFrom
					? "video" as const
					: undefined;
			out.push({ trackId: track.id, elementId: element.id, mediaId, name: element.name, ...(visualSourceKind && { visualSourceKind }) });
		}
	}
	return out;
}

/** Every offline clip of the open project, on all its timelines. */
export function projectOfflineClips(editor: EditorCore): OfflineClip[] {
	const assets = editor.media.getAssets();
	return editor.scenes.getScenes().flatMap((scene) => offlineClips({ tracks: scene.tracks, assets }));
}

/** «Interview A.mp4, B.mp4 +3» */
export function offlineNames(clips: readonly OfflineClip[]): string {
	const names = [...new Set(clips.map((clip) => clip.name))];
	return names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
}

/** The export's answer when clips have no file: it refuses (it rendered them as black before). */
export function offlineExportError(clips: readonly OfflineClip[]): string {
	// a stored file that is there but can't be read says so by name (relink/damaged.ts)
	const bad = clips.filter((clip) => isDamaged(clip.mediaId));
	const lost = clips.filter((clip) => !isDamaged(clip.mediaId));
	const parts: string[] = [];
	if (bad.length)
		parts.push(t("{n} clip(s) have a damaged media file: {names}. Relink a good copy (the ⚠ mark on the clip) or remove them, then export again.", { n: bad.length, names: offlineNames(bad) }));
	if (lost.length)
		parts.push(t("{n} clip(s) have no media file (offline): {names}. Relink them (the ⚠ mark on the clip) or remove them, then export again.", { n: lost.length, names: offlineNames(lost) }));
	return parts.join(" ");
}

/**
 * The clips on these tracks whose media is an editing copy with a damaged original behind it (relink/damaged.ts): the
 * export renders them from the copy. Unique names of the originals.
 */
export function damagedOriginalsIn(tracks: SceneTracks, projectId?: string): string[] {
	const names = new Set<string>();
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		for (const element of track.elements as TimelineElement[]) {
			const mediaId = clipMediaId(element);
			const name = mediaId ? damagedOriginalOf(mediaId, projectId) : null;
			if (name) names.add(name);
		}
	}
	return [...names];
}

/** What the export says when it renders from editing copies because their originals are damaged. */
export function fromCopyNotice(names: readonly string[]): string {
	return t("The original of {names} is damaged: the video is made from its editing copy.", { names: names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "") });
}

/** Said once when a project with offline clips opens. */
export function reportOfflineOnOpen(editor: EditorCore): void {
	const originals = [...new Set(editor.scenes.getScenes().flatMap((scene) => damagedOriginalsIn(scene.tracks, editor.project.getActiveOrNull()?.metadata.id)))];
	if (originals.length) toast.warning(fromCopyNotice(originals), { id: "media-original-damaged", duration: 15_000 });
	const clips = projectOfflineClips(editor);
	if (!clips.length) return;
	const bad = clips.filter((clip) => isDamaged(clip.mediaId));
	if (bad.length) {
		toast.warning(t("{n} clip(s) have a damaged file: {names}", { n: bad.length, names: offlineNames(bad) }), {
			id: "media-offline",
			description: t("The project's copy of the file can't be read. The rest plays; Relink: choose the folder with a good copy."),
			duration: 15_000,
			action: { label: t("Relink…"), onClick: () => pickFolderAndRelink(editor) },
		});
		return;
	}
	toast.warning(t("{n} clip(s) are offline: {names}", { n: clips.length, names: offlineNames(clips) }), {
		id: "media-offline",
		description: t("Their media files are missing from the project. Relink: choose the folder they are in now."),
		duration: 15_000,
		action: { label: t("Relink…"), onClick: () => pickFolderAndRelink(editor) },
	});
}

const stem = (name: string) => name.toLowerCase().replace(/\.[^./]+$/, "");
const extOf = (name: string) => /\.([^./]+)$/.exec(name.toLowerCase())?.[1] ?? "";

const VIDEO_EXTS = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv", "mxf", "mts", "m2ts", "m2t", "dv", "mpg", "mpeg", "ts", "flv", "3gp"]);
const AUDIO_EXTS = new Set(["wav", "mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "aif", "aiff", "wma", "alac"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "heic", "heif", "bmp", "tif", "tiff"]);

export function inferMediaKind(file: Pick<File, "name" | "type">): MediaType | null {
	const mime = (file.type ?? "").toLowerCase();
	if (mime.startsWith("video/")) return "video";
	if (mime.startsWith("audio/")) return "audio";
	if (mime.startsWith("image/")) return "image";
	const ext = extOf(file.name);
	if (VIDEO_EXTS.has(ext)) return "video";
	if (AUDIO_EXTS.has(ext)) return "audio";
	if (IMAGE_EXTS.has(ext)) return "image";
	return null;
}

function normalizeWantKind(type?: string): MediaType | null {
	if (!type) return null;
	if (type === "video" || type.startsWith("video/")) return "video";
	if (type === "audio" || type.startsWith("audio/")) return "audio";
	if (type === "image" || type.startsWith("image/")) return "image";
	return null;
}

function isKindCompatible(file: Pick<File, "name" | "type">, wantKind: MediaType | null): boolean {
	if (!wantKind) return true;
	const candidateKind = inferMediaKind(file);
	return candidateKind === null ? false : candidateKind === wantKind;
}

function relativePathOf(file: File): string {
	return (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
}

export type RelinkMatchStatus = "unique" | "ambiguous" | "incomplete" | "missing";

export interface RelinkCandidateInfo {
	file: File;
	relativePath: string;
	size: number;
	lastModified?: number;
	type: MediaType | null;
	duration?: number;
	width?: number;
	height?: number;
	timecodeStart?: string | null;
	probe?: MediaProbe | null;
}

export interface RelinkMatchResult {
	mediaId: string;
	name: string;
	status: RelinkMatchStatus;
	match: File | null;
	candidates: RelinkCandidateInfo[];
	failedProbes: File[];
	reason?: string;
}

export interface RelinkWant {
	name: string;
	size?: number;
	type?: string;
	duration?: number;
	width?: number;
	height?: number;
	frameRate?: number | null;
	originalName?: string;
	originalSize?: number;
}

/**
 * Finds an unambiguous, media-kind-compatible file match by exact name (+ size) or converted stem (DATA-07).
 * Never substitutes an incompatible media kind (e.g., WAV for missing video), never picks a conflicting-size
 * same-name file automatically, and never guesses between multiple identically named candidates.
 */
export function pickRelinkFile(
	files: readonly File[],
	want: RelinkWant,
): File | null {
	const wantKind = normalizeWantKind(want.type);
	const compatible = files.filter((file) => isKindCompatible(file, wantKind));

	const checkName = (targetName: string, targetSize?: number): { hit: File | null; conflictOrAmbiguous: boolean } => {
		const sameName = compatible.filter((file) => file.name.toLowerCase() === targetName.toLowerCase());
		if (sameName.length === 0) return { hit: null, conflictOrAmbiguous: false };
		if (targetSize !== undefined) {
			const exactSize = sameName.filter((file) => file.size === targetSize);
			if (exactSize.length === 1) return { hit: exactSize[0], conflictOrAmbiguous: false };
			// Known size mismatch or multiple identical matches: refuse automatic selection.
			return { hit: null, conflictOrAmbiguous: true };
		}
		if (sameName.length === 1) return { hit: sameName[0], conflictOrAmbiguous: false };
		return { hit: null, conflictOrAmbiguous: true };
	};

	// Prefer original-source metadata when an import was converted on ingest (e.g., MKV -> MP4).
	if (want.originalName) {
		const orig = checkName(want.originalName, want.originalSize);
		if (orig.hit) return orig.hit;
		if (orig.conflictOrAmbiguous) return null;
	}

	const byName = checkName(want.name, want.size);
	if (byName.hit) return byName.hit;
	if (byName.conflictOrAmbiguous) return null;

	// Converted-import stem match: strictly requires compatible media kind AND a unique candidate.
	const targetStem = stem(want.originalName ?? want.name);
	const sameStem = compatible.filter((file) => {
		if (stem(file.name) !== targetStem) return false;
		if (wantKind) return inferMediaKind(file) === wantKind;
		return true;
	});
	if (sameStem.length === 1) return sameStem[0];
	return null;
}

/** What a lost file is known by besides its name: its first frame's timecode and its length (engine plan E6). */
export interface TimecodeWant {
	timecodeStart: string | null;
	duration?: number;
	frameRate?: number | null;
	type?: MediaType | null;
}

/** Same length: within one frame (and a little for container rounding). */
function sameLength(a: number, b: number, frameRate?: number | null): boolean {
	const frame = frameRate && frameRate > 0 ? 1 / frameRate : 1 / 24;
	return Math.abs(a - b) <= frame + 0.02;
}

function probeMatchesStreamKind(
	probe: Partial<Pick<MediaProbe, "hasVideo" | "hasAudio">>,
	wantType?: MediaType | null,
): boolean {
	if (!wantType) return true;
	if (wantType === "video") return probe.hasVideo !== false;
	if (wantType === "audio") return probe.hasAudio !== false && probe.hasVideo !== true;
	return true;
}

/**
 * The file for a lost one that was renamed: the same start timecode and the same length across ALL candidates.
 * Rejects duplicates AND rejects selections with failed probes where uniqueness cannot be proven (DATA-08).
 */
export function pickRelinkByTimecode(
	candidates: ReadonlyArray<{
		file: File;
		probe: (Pick<MediaProbe, "timecodeStart" | "duration"> & Partial<Pick<MediaProbe, "hasVideo" | "hasAudio">>) | null;
	}>,
	want: TimecodeWant,
): File | null {
	if (!want.timecodeStart || !want.duration) return null;
	// If any eligible candidate failed to probe, uniqueness across the selection cannot be proven.
	if (candidates.some((entry) => entry.probe === null)) return null;
	const duration = want.duration;
	const hits = candidates.filter(
		({ probe }) =>
			!!probe &&
			probe.timecodeStart === want.timecodeStart &&
			sameLength(probe.duration, duration, want.frameRate) &&
			probeMatchesStreamKind(probe, want.type),
	);
	return hits.length === 1 ? hits[0].file : null;
}

/** A file in the folder that could be a camera clip (probing them all is what a timecode search costs). */
const PROBE_CANDIDATE = /\.(mov|mp4|m4v|mxf|mts|m2ts|m2t|mkv|avi|dv|mpg|mpeg|wav|aif|aiff)$/i;
const DEFAULT_PROBE_CONCURRENCY = 6;

export interface RelinkOptions {
	signal?: AbortSignal;
	concurrency?: number;
	probe?: (file: File, options?: { signal?: AbortSignal }) => Promise<MediaProbe | null>;
	onProgress?: (progress: { completed: number; total: number; failed: number }) => void;
	/** Reuse memoized successful probes across retries so completed probes are not repeated. */
	probeCache?: WeakMap<File, MediaProbe>;
	/** When true, also probe uncertain/ambiguous name-matched candidates for distinguishing review metadata. */
	probeAmbiguous?: boolean;
}

export interface FolderProbeScan {
	probed: Array<{ file: File; probe: MediaProbe }>;
	failedProbes: File[];
	cancelled: boolean;
	total: number;
}

/**
 * Let the review stop even if a supplied or older probe ignores cancellation.
 * The native probe additionally receives the signal and aborts its fetch.
 * Late results/rejections settle only this abandoned promise: no cache writes.
 */
function waitForProbe(
	signal: AbortSignal | undefined,
	start: () => Promise<MediaProbe | null>,
): Promise<MediaProbe | null> {
	if (!signal) return start();
	if (signal.aborted) return Promise.resolve(null);
	return new Promise((resolve, reject) => {
		const cleanup = () => signal.removeEventListener("abort", abort);
		const abort = () => { cleanup(); resolve(null); };
		signal.addEventListener("abort", abort, { once: true });
		try {
			start().then(
				value => { cleanup(); resolve(value); },
				error => { cleanup(); reject(error); },
			);
		} catch (error) {
			cleanup();
			reject(error);
		}
	});
}

/**
 * Scans EVERY eligible candidate file in the selection with bounded concurrency and memoization (DATA-08).
 * Never truncates at 400 files and never silently turns probe errors into non-matches.
 */
export async function probeFolderCandidates(
	files: readonly File[],
	options: RelinkOptions = {},
): Promise<FolderProbeScan> {
	const eligible = files.filter((file) => PROBE_CANDIDATE.test(file.name));
	const total = eligible.length;
	const probed: Array<{ file: File; probe: MediaProbe }> = [];
	const failedProbes: File[] = [];
	if (total === 0) {
		options.onProgress?.({ completed: 0, total: 0, failed: 0 });
		return { probed, failedProbes, cancelled: Boolean(options.signal?.aborted), total: 0 };
	}

	const probeFn = options.probe ?? probeMedia;
	const cache = options.probeCache;
	const concurrency = Math.max(1, options.concurrency ?? DEFAULT_PROBE_CONCURRENCY);
	let index = 0;
	let completed = 0;
	let cancelled = Boolean(options.signal?.aborted);

	const worker = async () => {
		while (true) {
			if (options.signal?.aborted) {
				cancelled = true;
				return;
			}
			const current = index++;
			if (current >= total) return;
			const file = eligible[current];
			const cached = cache?.get(file);
			if (cached) {
				probed.push({ file, probe: cached });
				completed++;
				options.onProgress?.({ completed, total, failed: failedProbes.length });
				continue;
			}
			try {
				const result = await waitForProbe(options.signal, () => probeFn(file, { signal: options.signal }));
				if (options.signal?.aborted) {
					cancelled = true;
					return;
				}
				if (result) {
					cache?.set(file, result);
					probed.push({ file, probe: result });
				} else {
					failedProbes.push(file);
				}
			} catch {
				if (options.signal?.aborted) {
					cancelled = true;
					return;
				}
				failedProbes.push(file);
			}
			completed++;
			options.onProgress?.({ completed, total, failed: failedProbes.length });
		}
	};

	await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
	return { probed, failedProbes, cancelled: cancelled || Boolean(options.signal?.aborted), total };
}

function toCandidateInfo(file: File, probe?: MediaProbe | null): RelinkCandidateInfo {
	return {
		file,
		relativePath: relativePathOf(file),
		size: file.size,
		...(typeof file.lastModified === "number" && Number.isFinite(file.lastModified) && file.lastModified > 0
			? { lastModified: file.lastModified }
			: {}),
		type: inferMediaKind(file),
		...(probe ? { duration: probe.duration, width: probe.width, height: probe.height, timecodeStart: probe.timecodeStart, probe } : {}),
	};
}

/**
 * Classifies timecode matches across the full scanned folder into distinct unique, ambiguous,
 * incomplete (failed probe or cancelled), and missing outcomes (DATA-08).
 */
export function classifyRelinkByTimecode(
	scan: FolderProbeScan,
	want: TimecodeWant & { mediaId: string; name: string },
): RelinkMatchResult {
	if (!want.timecodeStart || !want.duration) {
		return { mediaId: want.mediaId, name: want.name, status: "missing", match: null, candidates: [], failedProbes: scan.failedProbes };
	}
	const duration = want.duration;
	const hits = scan.probed.filter(
		({ probe }) =>
			probe.timecodeStart === want.timecodeStart &&
			sameLength(probe.duration, duration, want.frameRate) &&
			probeMatchesStreamKind(probe, want.type),
	);
	const candidates = hits.map(({ file, probe }) => toCandidateInfo(file, probe));

	if (hits.length > 1) {
		return {
			mediaId: want.mediaId,
			name: want.name,
			status: "ambiguous",
			match: null,
			candidates,
			failedProbes: scan.failedProbes,
			reason: "Multiple files share the same start timecode and duration",
		};
	}
	if (scan.cancelled || scan.failedProbes.length > 0) {
		return {
			mediaId: want.mediaId,
			name: want.name,
			status: "incomplete",
			match: null,
			candidates,
			failedProbes: scan.failedProbes,
			reason: scan.cancelled ? "Relink scan was cancelled before all files were checked" : "Some files could not be probed to prove uniqueness",
		};
	}
	if (hits.length === 1) {
		return {
			mediaId: want.mediaId,
			name: want.name,
			status: "unique",
			match: hits[0].file,
			candidates,
			failedProbes: [],
		};
	}
	return {
		mediaId: want.mediaId,
		name: want.name,
		status: "missing",
		match: null,
		candidates: [],
		failedProbes: [],
	};
}

interface WantedAsset {
	mediaId: string;
	name: string;
	size?: number;
	type?: MediaType;
	duration?: number;
	width?: number;
	height?: number;
	origin?: MediaAsset["origin"];
	originalName?: string;
	originalSize?: number;
	timecode: TimecodeWant;
}

/** Verify a processed/probed candidate is stream- and metadata-compatible with the missing asset (DATA-07). */
function verifyProcessedCompatibility(processed: Omit<MediaAsset, "id">, want: WantedAsset): string | null {
	if (want.type && processed.type !== want.type) {
		return `Expected ${want.type}, got ${processed.type}`;
	}
	if (
		(want.type === "video" || want.type === "audio") &&
		want.duration &&
		want.duration > 0 &&
		processed.duration &&
		processed.duration > 0 &&
		!sameLength(processed.duration, want.duration, want.timecode.frameRate)
	) {
		return `Duration mismatch (${processed.duration.toFixed(2)}s vs ${want.duration.toFixed(2)}s)`;
	}
	if (
		want.timecode.timecodeStart &&
		processed.probe?.timecodeStart &&
		processed.probe.timecodeStart !== want.timecode.timecodeStart
	) {
		return `Timecode mismatch (${processed.probe.timecodeStart} vs ${want.timecode.timecodeStart})`;
	}
	if (
		(want.type === "video" || want.type === "image") &&
		want.width &&
		want.height &&
		processed.width &&
		processed.height &&
		(processed.width !== want.width || processed.height !== want.height)
	) {
		return `Dimension mismatch (${processed.width}x${processed.height} vs ${want.width}x${want.height})`;
	}
	return null;
}

/** A manually chosen alternate file may differ in name/format/longer
 * unused tail, but must cover the existing edit. Apply the same tolerance
 * as Replace file for a small container-duration rounding difference. */
function verifyUsedRelinkRange(processed: Omit<MediaAsset, "id">, requiredSeconds: number): string | null {
	if (processed.type === "image" || !(requiredSeconds > 0)) return null;
	const duration = processed.duration ?? processed.probe?.duration;
	if (duration === undefined || !Number.isFinite(duration) || duration <= 0) return t("Selected file could not be read");
	return duration + 0.05 < requiredSeconds
		? t("The new file is shorter than the timeline uses: it needs at least {s} s.", { s: requiredSeconds.toFixed(1) })
		: null;
}

/**
 * Discovers candidate matches for all missing assets in `wanted` without writing any media records (DATA-07, DATA-08).
 * Shares a single folder scan across all missing clips.
 */
export async function discoverRelinkCandidates(
	wanted: readonly WantedAsset[],
	files: readonly File[],
	options: RelinkOptions = {},
): Promise<RelinkMatchResult[]> {
	let scanPromise: Promise<FolderProbeScan> | null = null;
	const getScan = () => (scanPromise ??= probeFolderCandidates(files, options));
	const results: RelinkMatchResult[] = [];

	for (const want of wanted) {
		if (options.signal?.aborted) {
			results.push({
				mediaId: want.mediaId,
				name: want.name,
				status: "incomplete",
				match: null,
				candidates: [],
				failedProbes: [],
				reason: "Cancelled",
			});
			continue;
		}
		const wantKind = normalizeWantKind(want.type);
		const compatible = files.filter((file) => isKindCompatible(file, wantKind));
		const byNameOrStem = pickRelinkFile(files, want);
		if (byNameOrStem) {
			results.push({
				mediaId: want.mediaId,
				name: want.name,
				status: "unique",
				match: byNameOrStem,
				candidates: [toCandidateInfo(byNameOrStem)],
				failedProbes: [],
			});
			continue;
		}

		// Collect ambiguous/conflicting name or stem candidates for manual review if timecode cannot uniquely resolve.
		const sameName = compatible.filter(
			(file) =>
				file.name.toLowerCase() === want.name.toLowerCase() ||
				(want.originalName !== undefined && file.name.toLowerCase() === want.originalName.toLowerCase()),
		);
		const sameStem = compatible.filter(
			(file) => stem(file.name) === stem(want.originalName ?? want.name),
		);

		if (want.timecode.timecodeStart && want.timecode.duration) {
			const scan = await getScan();
			const byTimecode = classifyRelinkByTimecode(scan, {
				...want.timecode,
				type: wantKind,
				mediaId: want.mediaId,
				name: want.name,
			});
			if (byTimecode.status !== "missing") {
				results.push(byTimecode);
				continue;
			}
		}

		const uncertain = sameName.length > 0 ? sameName : sameStem;
		if (uncertain.length > 0) {
			let failedProbes: File[] = [];
			if (options.probeAmbiguous && uncertain.length <= 50 && !options.signal?.aborted) {
				const uncertainScan = await probeFolderCandidates(uncertain, options);
				failedProbes = uncertainScan.failedProbes;
			}
			results.push({
				mediaId: want.mediaId,
				name: want.name,
				status: "ambiguous",
				match: null,
				candidates: uncertain.map((file) => toCandidateInfo(file, options.probeCache?.get(file))),
				failedProbes,
				reason: "Candidate name matched, but size or uniqueness could not be verified automatically",
			});
			continue;
		}

		results.push({
			mediaId: want.mediaId,
			name: want.name,
			status: "missing",
			match: null,
			candidates: [],
			failedProbes: [],
		});
	}

	return results;
}

export interface RelinkResult {
	relinked: string[];
	missing: string[];
	ambiguous: RelinkMatchResult[];
	incomplete: RelinkMatchResult[];
	missingItems?: RelinkMatchResult[];
	failedProbes?: File[];
	cancelled?: boolean;
	staleSession?: boolean;
	refreshFailed?: boolean;
	retryRefresh?: () => Promise<boolean>;
}

export interface RelinkApplyCandidateResult {
	ok: boolean;
	mediaId: string;
	error?: string;
	staleSession?: boolean;
	refreshFailed?: boolean;
	retryRefresh?: () => Promise<boolean>;
}

/**
 * Puts verified files back under the offline clips, bound to the originating editor session (DATA-07, DATA-08, DATA-09).
 * Refuses weak/ambiguous/incomplete matches, verifies decoded compatibility before writing, and discards stale UI
 * refreshes if the user switched or reopened projects while relinking was running.
 */
export async function relinkFromFiles(
	editor: EditorCore,
	files: readonly File[],
	options: RelinkOptions = {},
): Promise<RelinkResult> {
	const project = editor.project.getActiveOrNull();
	if (!project) return { relinked: [], missing: [], ambiguous: [], incomplete: [] };
	const projectId = project.metadata.id;
	const sessionToken = editor.media.getSessionToken();
	const isOwnSession = () =>
		editor.media.getSessionToken() === sessionToken &&
		editor.project.getActiveOrNull()?.metadata.id === projectId;

	let rangeScenes = editor.scenes.getScenes();
	let sourceEnds = usedSourceEndsByMediaId(rangeScenes);
	const requiredSeconds = (id: string) => {
		// A scan may wait for decoding. Re-evaluate edits in its still
		// owning session, never read another project's ranges.
		if (isOwnSession() && editor.scenes.getScenes() !== rangeScenes) {
			rangeScenes = editor.scenes.getScenes();
			sourceEnds = usedSourceEndsByMediaId(rangeScenes);
		}
		return sourceEnds.get(id) ?? 0;
	};
	const clips = projectOfflineClips(editor);
	// An audio-only use of the same ID can occur first in a different scene.
	const visualKinds = new Map(clips.filter((c) => c.visualSourceKind).map((c) => [c.mediaId, c.visualSourceKind]));
	const wantedList: WantedAsset[] = [];
	const seen = new Set<string>();
	for (const clip of clips) {
		if (seen.has(clip.mediaId)) continue;
		seen.add(clip.mediaId);
		const meta = await storageService.loadMediaMetadata({ projectId, id: clip.mediaId });
		const probe = meta?.probe;
		const type = meta?.type ?? visualKinds.get(clip.mediaId);
		const sourceName = meta?.source?.path ? meta.source.path.split(/[\\/]/).pop() : undefined;
		wantedList.push({
			mediaId: clip.mediaId,
			name: meta?.name ?? clip.name,
			size: meta?.size,
			type,
			duration: probe?.duration || meta?.duration,
			width: probe?.width || meta?.width,
			height: probe?.height || meta?.height,
			origin: meta?.origin,
			originalName: sourceName,
			originalSize: meta?.source?.size,
			timecode: {
				timecodeStart: probe?.timecodeStart ?? null,
				duration: probe?.duration || meta?.duration,
				frameRate: probe?.frameRate ?? meta?.fps,
				type: type ?? null,
			},
		});
	}

	const discovered = await discoverRelinkCandidates(wantedList, files, options);
	const wantedById = new Map(wantedList.map((w) => [w.mediaId, w]));

	const relinked: string[] = [];
	const missing: string[] = [];
	const ambiguous: RelinkMatchResult[] = [];
	const incomplete: RelinkMatchResult[] = [];
	const missingItems: RelinkMatchResult[] = [];
	const failedProbesSet = new Set<File>();
	const copiesBehind: string[] = [];

	for (const matchResult of discovered) {
		for (const failed of matchResult.failedProbes) {
			failedProbesSet.add(failed);
		}
		if (options.signal?.aborted) {
			incomplete.push({ ...matchResult, status: "incomplete", match: null });
			continue;
		}
		const want = wantedById.get(matchResult.mediaId);
		if (!want) continue;

		if (matchResult.status === "ambiguous") {
			ambiguous.push(matchResult);
			missing.push(want.name);
			continue;
		}
		if (matchResult.status === "incomplete") {
			incomplete.push(matchResult);
			missing.push(want.name);
			continue;
		}
		if (matchResult.status !== "unique" || !matchResult.match) {
			missing.push(want.name);
			missingItems.push(matchResult);
			continue;
		}

		let ownedTempUrl: string | null = null;
		let ownedTempThumbUrl: string | null = null;
		try {
			const [processed] = await processMediaAssets({ files: [matchResult.match] });
			ownedTempUrl = processed?.url?.startsWith("blob:") ? processed.url : null;
			ownedTempThumbUrl =
				processed?.thumbnailUrl?.startsWith("blob:") && processed.thumbnailUrl !== ownedTempUrl
					? processed.thumbnailUrl
					: null;
			if (options.signal?.aborted) {
				incomplete.push({ ...matchResult, status: "incomplete", match: null });
				missing.push(want.name);
				continue;
			}
			if (!processed) throw new Error("unreadable");
			const incompatibility = verifyProcessedCompatibility(processed, want) ?? verifyUsedRelinkRange(processed, requiredSeconds(want.mediaId));
			if (incompatibility) {
				const enrichedCandidate: RelinkCandidateInfo = {
					...toCandidateInfo(matchResult.match, processed.probe),
					duration: processed.duration ?? processed.probe?.duration,
					width: processed.width ?? processed.probe?.width,
					height: processed.height ?? processed.probe?.height,
					timecodeStart: processed.probe?.timecodeStart,
				};
				ambiguous.push({
					...matchResult,
					status: "ambiguous",
					match: null,
					candidates: [enrichedCandidate],
					reason: incompatibility,
				});
				missing.push(want.name);
				continue;
			}
			const { editingOriginal, copyBehind, ...rest } = processed;
			const asset: MediaAsset = { ...rest, id: matchResult.mediaId, origin: want.origin ?? "source",
				editingOriginalId: editingOriginal ? generateUUID() : null };
			// The accepted replacement and its chosen camera are one close
			// receipt. Closing between these writes can lose the new original
			// even though the editing copy already became durable.
			await trackMediaReceipt((async () => {
				await storageService.saveMediaAsset({ projectId, mediaAsset: asset });
				// Persisted metadata now owns thumbnailUrl; processed.url remains temporary.
				ownedTempThumbUrl = null;
				if (editingOriginal) {
					await editor.media.keepEditingOriginal({ projectId, of: asset, file: editingOriginal, sessionToken, originalId: asset.editingOriginalId ?? undefined });
				}
			})());
			if (copyBehind) copiesBehind.push(matchResult.mediaId);
			relinked.push(matchResult.mediaId);
		} catch (error) {
			if (options.signal?.aborted) {
				incomplete.push({ ...matchResult, status: "incomplete", match: null });
				missing.push(want.name);
				continue;
			}
			console.error("[relink] could not store", want.name, error);
			missing.push(want.name);
			missingItems.push({
				...matchResult,
				status: "missing",
				match: null,
				reason: error instanceof Error ? error.message : "Could not read candidate file",
			});
		} finally {
			if (ownedTempUrl) {
				URL.revokeObjectURL(ownedTempUrl);
				ownedTempUrl = null;
			}
			if (ownedTempThumbUrl) {
				URL.revokeObjectURL(ownedTempThumbUrl);
				ownedTempThumbUrl = null;
			}
		}
	}

	const failedProbes = [...failedProbesSet];
	const cancelled = Boolean(options.signal?.aborted);

	if (!relinked.length) {
		return {
			relinked,
			missing,
			ambiguous,
			incomplete,
			missingItems,
			failedProbes,
			cancelled,
			...(!isOwnSession() ? { staleSession: true } : {}),
		};
	}

	// If the user switched projects or closed/reopened before relink finished, persistence succeeded
	// for projectId (reopening it will load the relinked media), but we must NOT mutate the new session!
	if (!isOwnSession()) {
		return { relinked, missing, ambiguous, incomplete, missingItems, failedProbes, cancelled, staleSession: true };
	}

	const queueCopies = () => {
		if (!isOwnSession()) return;
		for (const assetId of copiesBehind) {
			editor.media.queueEditingCopy({ projectId, assetId, sessionToken });
		}
	};

	try {
		await editor.media.loadProjectMedia({ projectId, sessionToken, throwOnError: true });
		if (!isOwnSession()) {
			return { relinked, missing, ambiguous, incomplete, missingItems, failedProbes, cancelled, staleSession: true };
		}
		queueCopies();
		return { relinked, missing, ambiguous, incomplete, missingItems, failedProbes, cancelled };
	} catch {
		if (!isOwnSession()) {
			return { relinked, missing, ambiguous, incomplete, missingItems, failedProbes, cancelled, staleSession: true };
		}
		// Partial outcome: storage write succeeded, only the in-memory refresh failed.
		// Scoped retry repeats ONLY loadProjectMedia, never storageService.saveMediaAsset.
		const retryRefresh = async (): Promise<boolean> => {
			if (!isOwnSession()) return false;
			try {
				await editor.media.loadProjectMedia({ projectId, sessionToken, throwOnError: true });
				queueCopies();
				return isOwnSession();
			} catch {
				return false;
			}
		};
		return { relinked, missing, ambiguous, incomplete, missingItems, failedProbes, cancelled, refreshFailed: true, retryRefresh };
	}
}

/**
 * Applies a single user-confirmed candidate file to one missing mediaId (DATA-REVIEW-08).
 * Never mutates any other offline item and strictly honors the originating editor session token (DATA-09).
 */
export async function relinkCandidateSelection(
	editor: EditorCore,
	{ mediaId, file }: { mediaId: string; file: File },
): Promise<RelinkApplyCandidateResult> {
	const project = editor.project.getActiveOrNull();
	if (!project) return { ok: false, mediaId, error: t("No active project") };
	const projectId = project.metadata.id;
	const sessionToken = editor.media.getSessionToken();
	const isOwnSession = () =>
		editor.media.getSessionToken() === sessionToken &&
		editor.project.getActiveOrNull()?.metadata.id === projectId;

	const meta = await storageService.loadMediaMetadata({ projectId, id: mediaId }).catch(() => null);
	if (!isOwnSession()) {
		return { ok: false, mediaId, staleSession: true };
	}

	let processed: Awaited<ReturnType<typeof processMediaAssets>>[number] | undefined;
	try {
		[processed] = await processMediaAssets({ files: [file] });
	} catch (error) {
		return {
			ok: false,
			mediaId,
			error: error instanceof Error ? error.message : t("Selected file could not be read"),
		};
	}
	if (!processed) {
		return { ok: false, mediaId, error: t("Selected file could not be read") };
	}

	// Ownership boundary: `processed.url` is always temporary because `storageService.saveMediaAsset`
	// persists file bytes/metadata only and `editor.media.loadProjectMedia` creates fresh active URLs from storage.
	let ownedTempUrl: string | null = processed.url?.startsWith("blob:") ? processed.url : null;
	let ownedTempThumbUrl: string | null =
		processed.thumbnailUrl?.startsWith("blob:") && processed.thumbnailUrl !== ownedTempUrl
			? processed.thumbnailUrl
			: null;

	try {
		if (!isOwnSession()) {
			return { ok: false, mediaId, staleSession: true };
		}
		const expectedKind = meta?.type ?? projectOfflineClips(editor).find((clip) => clip.mediaId === mediaId && clip.visualSourceKind)?.visualSourceKind;
		if (expectedKind && processed.type !== expectedKind) {
			return {
				ok: false,
				mediaId,
				error: t("Selected file type ({got}) does not match expected {expected} clip.", {
					got: processed.type,
					expected: expectedKind,
				}),
			};
		}

		const rangeError = verifyUsedRelinkRange(processed, usedSourceEndsByMediaId(editor.scenes.getScenes()).get(mediaId) ?? 0);
		if (rangeError) return { ok: false, mediaId, error: rangeError };

		const { editingOriginal, copyBehind, ...rest } = processed;
		const asset: MediaAsset = { ...rest, id: mediaId, origin: meta?.origin ?? "source",
			editingOriginalId: editingOriginal ? generateUUID() : null };
		try {
			await trackMediaReceipt((async () => {
				await storageService.saveMediaAsset({ projectId, mediaAsset: asset });
				// Persisted metadata now owns thumbnailUrl; processed.url remains temporary.
				ownedTempThumbUrl = null;
				if (editingOriginal) {
					await editor.media.keepEditingOriginal({ projectId, of: asset, file: editingOriginal, sessionToken, originalId: asset.editingOriginalId ?? undefined });
				}
			})());
		} catch (error) {
			return {
				ok: false,
				mediaId,
				error: error instanceof Error ? error.message : t("Couldn't save the selected media file"),
			};
		}

		if (!isOwnSession()) {
			return { ok: true, mediaId, staleSession: true };
		}

		const queueCopy = () => {
			if (!isOwnSession() || !copyBehind) return;
			editor.media.queueEditingCopy({ projectId, assetId: mediaId, sessionToken });
		};

		try {
			await editor.media.loadProjectMedia({ projectId, sessionToken, throwOnError: true });
			if (!isOwnSession()) {
				return { ok: true, mediaId, staleSession: true };
			}
			queueCopy();
			return { ok: true, mediaId };
		} catch {
			if (!isOwnSession()) {
				return { ok: true, mediaId, staleSession: true };
			}
			const retryRefresh = async (): Promise<boolean> => {
				if (!isOwnSession()) return false;
				try {
					await editor.media.loadProjectMedia({ projectId, sessionToken, throwOnError: true });
					queueCopy();
					return isOwnSession();
				} catch {
					return false;
				}
			};
			return { ok: true, mediaId, refreshFailed: true, retryRefresh };
		}
	} finally {
		if (ownedTempUrl) {
			URL.revokeObjectURL(ownedTempUrl);
			ownedTempUrl = null;
		}
		if (ownedTempThumbUrl) {
			URL.revokeObjectURL(ownedTempThumbUrl);
			ownedTempThumbUrl = null;
		}
	}
}

/** Relink…: the user picks the folder the files are in now (sub-folders included). */
export function pickFolderAndRelink(editor: EditorCore): void {
	if (typeof document === "undefined") return;
	for (const old of document.querySelectorAll("input[data-relink-folder]")) old.remove();
	const input = document.createElement("input");
	input.type = "file";
	input.multiple = true;
	(input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
	input.setAttribute("data-relink-folder", "");
	input.style.display = "none";
	document.body.appendChild(input);
	input.addEventListener(
		"change",
		() => {
			const files = Array.from(input.files ?? []);
			input.remove();
			if (files.length > 0) {
				void startRelinkSession(editor, files);
			}
		},
		{ once: true },
	);
	input.addEventListener("cancel", () => input.remove(), { once: true });
	input.click();
}

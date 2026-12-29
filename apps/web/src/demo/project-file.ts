// The browser and Mac editor share this editable archive. Local originals are opened through project storage and
// embedded as files, so an imported project owns its media on either platform.
import { t } from "@/i18n";
import type { MediaAsset, MediaType } from "@/media/types";
import { immediateOutput, validateBoards } from "@/nodes/model";
import { mediaDependencies, mediaIdsIn } from "@/media/references";
import { isHeldForRemoval } from "@/commands/media/remove-media-asset";
import { storedFileDamaged } from "@/relink/damaged";
import { upgradeProjectSnapshot } from "@/services/storage/migrations";
import { StorageQuotaExceededError } from "@/services/storage/quota";
import { isOpenableProject } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { MediaAssetData, SerializedProject } from "@/services/storage/types";
import { GAP_DISCRIMINATOR_VERSION, isValidIntentionalGapClip, type GapTrackRole } from "@/timeline/gaps";
import { generateUUID } from "@/utils/id";
import { decode, encode, EXTENSION, type Header } from "./project-format";

export { decode, encode, EXTENSION, MAGIC } from "./project-format";

export interface ArchiveErrorLocation {
	sceneId?: string;
	trackId?: string;
	clipId?: string;
}

export class ProjectArchiveValidationError extends Error {
	readonly location?: ArchiveErrorLocation;

	constructor(message: string, location?: ArchiveErrorLocation) {
		super(message);
		this.name = "ProjectArchiveValidationError";
		this.location = location;
	}
}

function formatLocation(location?: ArchiveErrorLocation): string {
	if (!location) return "";
	const parts: string[] = [];
	if (location.sceneId) parts.push(`scene=${location.sceneId}`);
	if (location.trackId) parts.push(`track=${location.trackId}`);
	if (location.clipId) parts.push(`clip=${location.clipId}`);
	return parts.length ? ` (${parts.join(", ")})` : "";
}

function archiveError(message: string, location?: ArchiveErrorLocation): ProjectArchiveValidationError {
	return new ProjectArchiveValidationError(`${t(message)}${formatLocation(location)}`, location);
}

/** Keep the extension within the native dialog's limit and the basename within filesystem byte limits. */
export function projectArchiveName(name: string): string {
	const cleaned = name.replace(/\.gaziyav$/i, "").replace(/[<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "_").trim();
	const encoder = new TextEncoder();
	let basename = "";
	let bytes = 0;
	for (const character of cleaned) {
		const length = encoder.encode(character).length;
		if (bytes + length > 180) break;
		basename += character;
		bytes += length;
	}
	basename = basename.replace(/[. ]+$/g, "") || "Gaziyav";
	if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(basename)) basename = "_" + basename;
	return basename + EXTENSION;
}

type Entry = Header["media"][number];
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isMediaType = (v: unknown): v is MediaType => v === "audio" || v === "image" || v === "video";
const dimension = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 32768;

const privateKeys = new Set([
	"inplace", "apikey", "accesskey", "secretkey", "accesstoken", "refreshtoken", "password",
	"credentials", "authorization", "cookie", "providerconfig", "privatekey", "token", "expectedaccount",
	"accountmark", "accountfingerprint", "localpath", "filepath", "temporarypath", "temppath", "tmppath",
	"proto", "constructor", "prototype",
]);

const localLocator = /^(?:blob:|file:|filesystem:|[a-z]:[\\/]|\\\\|\/(?:Users|home|Volumes|var|private|tmp|mnt|run\/user)\/|https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$))/i;

function scrub<T>(value: T, depth = 0): T {
	if (depth > 80) throw new Error("The project file contains information nested too deeply.");
	if (Array.isArray(value)) return value.map((item) => scrub(item, depth + 1)) as T;
	if (!isRecord(value)) return value;
	const entries = Object.entries(value).filter(([key, item]) => {
		if (privateKeys.has(key.toLowerCase().replace(/[-_]/g, ""))) return false;
		return typeof item !== "string" || !/(?:path|url|uri|source)$/i.test(key) || !localLocator.test(item);
	});
	return Object.fromEntries(entries.map(([key, item]) => [key, scrub(item, depth + 1)])) as T;
}

function portableLibraryUrl(url: unknown): string | undefined {
	if (typeof url !== "string") return undefined;
	// Legacy archives can still refer to a catalog sound they didn't embed.
	const bundled = /^(?:\.?(?:\/))?(?:sounds|sfx)\/[\w./-]+$/;
	if ((/^\/?api\/library\/file\/[\w.-]+$/.test(url) || bundled.test(url)) && !url.split("/").includes("..")) return url;
	if (url === "./sample/music.m4a") return url;
	try {
		const parsed = new URL(url);
		if (parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port
			&& (parsed.hostname === "assets.mixkit.co"
				|| (parsed.hostname === "huggingface.co"
					&& parsed.pathname.startsWith("/datasets/adsfadfadsfadsf/gaziyav-media/resolve/main/")))) {
			return parsed.origin + parsed.pathname;
		}
		const sound = parsed.pathname.match(/(?:^|\/)((?:sounds|sfx)\/[\w./-]+)$/)?.[1];
		if (sound && !sound.split("/").includes("..") && (parsed.origin === globalThis.location?.origin || parsed.hostname.endsWith(".github.io"))) {
			return sound;
		}
	} catch {}
	return undefined;
}

function portableEntry(entry: Entry): Entry {
	const { source: _source, inPlace: _inPlace, thumbnailUrl, librarySourceUrl, ...clean } = scrub(entry.meta);
	if (!isMediaType(clean.type)) throw new Error("The project file contains an unknown media type.");
	for (const size of [clean.width, clean.height]) {
		if (size !== undefined && !(clean.type === "audio" && size === 0) && !dimension(size)) {
			throw new Error("The project file contains invalid media dimensions.");
		}
	}
	for (const amount of [clean.duration, clean.fps]) {
		if (amount !== undefined && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)) {
			throw new Error("The project file contains invalid media properties.");
		}
	}
	const name = entry.name.split(/[\\/]/).pop() || (typeof clean.name === "string" && !localLocator.test(clean.name) ? clean.name : "Media");
	const library = portableLibraryUrl(librarySourceUrl);
	return {
		name,
		type: entry.type,
		size: entry.size,
		meta: {
			...clean,
			name: typeof clean.name === "string" && !localLocator.test(clean.name) ? clean.name : name,
			...(typeof thumbnailUrl === "string" && thumbnailUrl.startsWith("data:image/") && { thumbnailUrl }),
			...(library && { librarySourceUrl: library }),
		},
	};
}

const isSafeNonNegativeTick = (v: unknown): v is number =>
	typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isSafePositiveTick = (v: unknown): v is number =>
	typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.length > 0;

const ALLOWED_OVERLAY_TRACK_TYPES = new Set(["video", "text", "graphic", "effect"]);
const ALLOWED_ELEMENTS_BY_TRACK_TYPE: Record<string, ReadonlySet<string>> = {
	video: new Set(["video", "image", "graphic"]),
	text: new Set(["text"]),
	graphic: new Set(["sticker", "graphic"]),
	effect: new Set(["effect"]),
	audio: new Set(["audio"]),
};

function detectNestedSceneCycle(edges: Map<string, Set<string>>): string | null {
	const visiting = new Set<string>();
	const visited = new Set<string>();
	const dfs = (node: string): string | null => {
		if (visiting.has(node)) return node;
		if (visited.has(node)) return null;
		visiting.add(node);
		for (const next of edges.get(node) ?? []) {
			const cycle = dfs(next);
			if (cycle) return cycle;
		}
		visiting.delete(node);
		visited.add(node);
		return null;
	};
	for (const node of edges.keys()) {
		const cycle = dfs(node);
		if (cycle) return cycle;
	}
	return null;
}

export function portableProject(project: SerializedProject, media: Entry[]): SerializedProject {
	if (
		!isRecord(project) ||
		!isRecord(project.metadata) ||
		!isNonEmptyString(project.metadata.id) ||
		typeof project.metadata.name !== "string" ||
		!isRecord(project.settings) ||
		!isRecord(project.settings.canvasSize) ||
		!isRecord(project.settings.fps) ||
		(project.scenes !== undefined && project.scenes !== null && !Array.isArray(project.scenes))
	) {
		throw archiveError("The project file's timeline or settings are damaged.");
	}
	const { width, height } = project.settings.canvasSize;
	const { numerator, denominator } = project.settings.fps;
	if (!dimension(width) || !dimension(height) || !Number.isSafeInteger(numerator) || numerator <= 0 || !Number.isSafeInteger(denominator) || denominator <= 0) {
		throw archiveError("The project file contains invalid canvas dimensions or frame rate.");
	}
	const { defaults: _defaults, ...settings } = project.settings;
	const { trashedAt: _trashedAt, ...metadata } = project.metadata;
	const originals = new Map(media.filter(({ meta }) => meta.type === "audio" && typeof meta.librarySourceUrl === "string")
		.map(({ meta }) => [meta.librarySourceUrl, meta.id]));
	const mediaById = new Map<string, MediaType>();
	for (const { meta } of media) {
		if (!isMediaType(meta.type)) {
			throw archiveError("The project file contains an unknown media type.");
		}
		mediaById.set(meta.id, meta.type);
	}
	const boards = validateBoards(project.boards);

	const rawScenes = project.scenes ?? [];
	const sceneIds = new Set<string>();
	for (const scene of rawScenes) {
		if (!isRecord(scene) || !isNonEmptyString(scene.id)) {
			throw archiveError("The project file contains a scene with an invalid identifier.");
		}
		if (sceneIds.has(scene.id)) {
			throw archiveError("The project file contains duplicate scene identifiers.", { sceneId: scene.id });
		}
		sceneIds.add(scene.id);
	}
	if (rawScenes.length > 0 && (!isNonEmptyString(project.currentSceneId) || !sceneIds.has(project.currentSceneId))) {
		throw archiveError("The project file references a missing active scene.", {
			sceneId: typeof project.currentSceneId === "string" ? project.currentSceneId : undefined,
		});
	}
	if (rawScenes.length === 0 && typeof project.currentSceneId === "string" && project.currentSceneId.length > 0) {
		throw archiveError("The project file references a missing active scene.", { sceneId: project.currentSceneId });
	}

	const nestedEdges = new Map<string, Set<string>>();

	const scenes = rawScenes.map((scene) => {
		const sceneId = scene.id;
		const trackIds = new Set<string>();
		const elementIds = new Set<string>();

		const cleanTrack = <T extends typeof scene.tracks.main | typeof scene.tracks.audio[number] | typeof scene.tracks.overlay[number]>(
			track: T,
			lane: GapTrackRole,
		): T => {
			if (!isRecord(track) || !Array.isArray(track.elements)) {
				throw archiveError("The project file contains a damaged track.", { sceneId });
			}
			if (!isNonEmptyString(track.id)) {
				throw archiveError("The project file contains a track with an invalid identifier.", { sceneId });
			}
			const trackId = track.id;
			if (trackIds.has(trackId)) {
				throw archiveError("The project file contains duplicate track identifiers.", { sceneId, trackId });
			}
			trackIds.add(trackId);

			const trackType = track.type;
			if (typeof trackType !== "string") {
				throw archiveError("The project file contains a track with an invalid type.", { sceneId, trackId });
			}
			if (lane === "main" && trackType !== "video") {
				throw archiveError("The project file's main track has an incompatible type.", { sceneId, trackId });
			}
			if (lane === "overlay" && !ALLOWED_OVERLAY_TRACK_TYPES.has(trackType)) {
				throw archiveError("The project file contains an incompatible overlay track.", { sceneId, trackId });
			}
			if (lane === "audio" && trackType !== "audio") {
				throw archiveError("The project file contains an incompatible audio track.", { sceneId, trackId });
			}
			const allowedElements = ALLOWED_ELEMENTS_BY_TRACK_TYPE[trackType];
			if (!allowedElements) {
				throw archiveError("The project file contains an unknown track type.", { sceneId, trackId });
			}

			return {
				...track,
				elements: track.elements.map((element) => {
					if (!isRecord(element) || !isNonEmptyString(element.id) || typeof element.type !== "string") {
						throw archiveError("The project file contains a damaged clip.", { sceneId, trackId });
					}
					const clipId = element.id;
					const loc: ArchiveErrorLocation = { sceneId, trackId, clipId };
					if (elementIds.has(clipId)) {
						throw archiveError("The project file contains duplicate clip identifiers.", loc);
					}
					elementIds.add(clipId);

					if (!allowedElements.has(element.type)) {
						throw archiveError("The project file places a clip on an incompatible track.", loc);
					}
					if (!isSafeNonNegativeTick(element.startTime) || !isSafePositiveTick(element.duration)) {
						throw archiveError("The project file contains invalid clip timing.", loc);
					}
					if (element.trimStart !== undefined && !isSafeNonNegativeTick(element.trimStart)) {
						throw archiveError("The project file contains an invalid clip trim start.", loc);
					}
					if (element.trimEnd !== undefined && !isSafeNonNegativeTick(element.trimEnd)) {
						throw archiveError("The project file contains an invalid clip trim end.", loc);
					}
					if (element.sourceDuration !== undefined) {
						if (!isSafePositiveTick(element.sourceDuration)) {
							throw archiveError("The project file contains an invalid clip source duration.", loc);
						}
						if (
							(element.type === "video" || element.type === "audio") &&
							typeof element.trimStart === "number" &&
							element.trimStart >= element.sourceDuration
						) {
							throw archiveError("The project file contains a clip trim past its source duration.", loc);
						}
					}
					if ("retime" in element && element.retime !== undefined) {
						if (!isRecord(element.retime) || typeof element.retime.rate !== "number" || !Number.isFinite(element.retime.rate) || element.retime.rate <= 0) {
							throw archiveError("The project file contains an invalid clip speed.", loc);
						}
					}

					if (element.type === "audio") {
						if (element.sourceType === "library") {
							const id = originals.get(element.sourceUrl);
							if (id) {
								const { sourceUrl: _sourceUrl, ...rest } = element;
								return { ...rest, sourceType: "upload", mediaId: id };
							}
							const sourceUrl = portableLibraryUrl(element.sourceUrl);
							if (!sourceUrl) throw archiveError(`The sound “${element.name}” has no portable copy.`, loc);
							return { ...element, sourceUrl };
						}
						if (element.sourceType === "upload") {
							if (!isNonEmptyString(element.mediaId) || !mediaById.has(element.mediaId)) {
								throw archiveError(`The media for “${element.name}” is unavailable.`, loc);
							}
							const assetType = mediaById.get(element.mediaId);
							// Extracted/detached audio from a video clip legitimately references its video asset.
							if (assetType !== "audio" && assetType !== "video") {
								throw archiveError(`The media for “${element.name}” is not a compatible audio source.`, loc);
							}
							return element;
						}
						throw archiveError("The project file contains an audio clip with an unknown source type.", loc);
					}

					if (element.type === "video") {
						if (!isNonEmptyString(element.mediaId) || !mediaById.has(element.mediaId)) {
							throw archiveError(`The media for “${element.name}” is unavailable.`, loc);
						}
						if (mediaById.get(element.mediaId) !== "video") {
							throw archiveError(`The media for “${element.name}” is not a video asset.`, loc);
						}
						return element;
					}

					if (element.type === "image") {
						const hasGapFlag = isRecord(element.params) && element.params.gap === true;
						if (hasGapFlag) {
							if (!isValidIntentionalGapClip(element, lane)) {
								throw archiveError("The project file contains an invalid magnetic gap clip.", loc);
							}
							return {
								...element,
								params: { ...element.params, gap: true, gapVersion: GAP_DISCRIMINATOR_VERSION },
							};
						}
						if (!isNonEmptyString(element.mediaId) || !mediaById.has(element.mediaId)) {
							throw archiveError(`The media for “${element.name}” is unavailable.`, loc);
						}
						if (mediaById.get(element.mediaId) !== "image") {
							throw archiveError(`The media for “${element.name}” is not an image asset.`, loc);
						}
						return element;
					}

					if (element.type === "graphic" && isRecord(element.params) && typeof element.params.sceneId === "string") {
						const targetSceneId = element.params.sceneId;
						if (!sceneIds.has(targetSceneId)) {
							throw archiveError("The project file references a missing nested scene.", loc);
						}
						if (targetSceneId === sceneId) {
							throw archiveError("The project file contains a self-referencing nested scene.", loc);
						}
						let targets = nestedEdges.get(sceneId);
						if (!targets) {
							targets = new Set<string>();
							nestedEdges.set(sceneId, targets);
						}
						targets.add(targetSceneId);
					}

					if (element.type === "sticker") {
						if (!isNonEmptyString(element.stickerId)) {
							throw archiveError("The project file contains a sticker without an identifier.", loc);
						}
						for (const dim of [element.intrinsicWidth, element.intrinsicHeight]) {
							if (dim !== undefined && (typeof dim !== "number" || !Number.isFinite(dim) || dim <= 0)) {
								throw archiveError("The project file contains invalid sticker dimensions.", loc);
							}
						}
					}

					return element;
				}),
			} as T;
		};
		if (!isRecord(scene.tracks)) {
			throw archiveError("The project file contains a scene with damaged tracks.", { sceneId });
		}
		if (!Array.isArray(scene.tracks.overlay) || !Array.isArray(scene.tracks.audio)) {
			throw archiveError("The project file contains a scene with damaged tracks.", { sceneId });
		}
		return {
			...scene,
			tracks: {
				main: cleanTrack(scene.tracks.main, "main"),
				overlay: scene.tracks.overlay.map((track) => cleanTrack(track, "overlay")),
				audio: scene.tracks.audio.map((track) => cleanTrack(track, "audio")),
			},
		};
	});

	const cycleSceneId = detectNestedSceneCycle(nestedEdges);
	if (cycleSceneId) {
		throw archiveError("The project file contains cyclic nested scene references.", { sceneId: cycleSceneId });
	}

	const normalized = scrub({
		...project,
		metadata: {
			...metadata,
			thumbnail: typeof metadata.thumbnail === "string" && metadata.thumbnail.startsWith("data:image/") ? metadata.thumbnail : undefined,
		},
		settings,
		scenes,
		// An archived board is editable, but importing it must never resume somebody else's in-flight remote job.
		boards: boards && { ...boards, list: boards.list.map((board) => ({
			...board,
			nodes: board.nodes.map(({ job: _job, ...node }) => node),
		})) },
	});
	if (!isOpenableProject(normalized)) {
		throw archiveError("The project file's timeline or settings are damaged.");
	}
	return normalized;
}

/** A library clip can exist before its background copy, or in a browser that has no media-copy watcher. */
async function embedLibrarySounds(project: SerializedProject, media: Entry[], files: Blob[]): Promise<void> {
	const embedded = new Set(media.filter(({ meta }) => meta.type === "audio").map(({ meta }) => meta.librarySourceUrl));
	for (const scene of project.scenes ?? []) {
		for (const track of scene.tracks.audio) {
			for (const clip of track.elements) {
				if (clip.sourceType !== "library" || embedded.has(clip.sourceUrl)) continue;
				const url = portableLibraryUrl(clip.sourceUrl);
				try {
					if (!url) throw new Error("Unknown catalog sound");
					// Retain a known same-origin address when saving; the normalized path is for legacy archive playback.
					const sameOrigin = typeof location !== "undefined" && new URL(clip.sourceUrl, location.href).origin === location.origin;
					const response = await fetch(sameOrigin ? clip.sourceUrl : url, { signal: AbortSignal.timeout(45_000) });
					if (!response.ok) throw new Error("Catalog sound unavailable");
					const blob = await response.blob();
					const type = blob.type || "audio/mpeg";
					const extension = /\.(wav|mp3|m4a|aac|ogg|opus|flac)(?:$|[?#])/i.exec(url)?.[1]
						?? ({ "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/flac": "flac" } as Record<string, string>)[type]
						?? "mp3";
					const name = `${clip.name}.${extension}`;
					const sound = new File([blob], name, { type });
					if (await storedFileDamaged({ file: sound, type: "audio" })) throw new Error("Damaged catalog sound");
					files.push(sound);
					media.push({ meta: { id: generateUUID(), name: clip.name, type: "audio", librarySourceUrl: clip.sourceUrl },
						name, type, size: sound.size });
					embedded.add(clip.sourceUrl);
				} catch {
					throw new Error(`The sound “${clip.name}” could not be included. Restore it before saving the project file.`);
				}
			}
		}
	}
}

/** The latest archive is independent, not a copy of the source's Undo or
 * backup storage. Keep its current pool and actual saved references plus
 * transitive dependencies and exact selected (or legacy reverse) originals. */
function archiveMediaIds(projectId: string, project: SerializedProject, metadata: readonly MediaAssetData[]): string[] {
	const byId = new Map(metadata.map(row => [row.id, row]));
	const unavailable = () => new Error("Some media is missing or damaged. Restore it before saving the project file.");
	if (byId.size !== metadata.length || metadata.some(row => typeof row.id !== "string" || !row.id)) throw unavailable();
	const ids = new Set<string>();
	const reverse = new Map<string, string[]>();
	for (const row of metadata) {
		if (!isHeldForRemoval(projectId, row.id)) ids.add(row.id);
		if (row.editingOriginalOf) {
			const originals = reverse.get(row.editingOriginalOf) ?? [];
			originals.push(row.id);
			reverse.set(row.editingOriginalOf, originals);
		}
	}
	// Generic references include intentional gaps and optional dormant
	// Canvas takes. Keep known ones, letting portableProject validate real
	// timeline clips instead of treating every syntactic ID as a file.
	for (const id of mediaIdsIn([project.scenes, project.boards])) if (byId.has(id)) ids.add(id);
	for (const board of validateBoards(project.boards)?.list ?? []) {
		for (const node of board.nodes) {
			const input = immediateOutput(board, node.id)?.mediaId;
			if (input) ids.add(input); // an effective picked source must be present
		}
	}
	for (const id of ids) {
		const row = byId.get(id);
		if (!row) throw unavailable();
		for (const dep of mediaDependencies(row)) ids.add(dep);
		if (row.editingOriginalId !== undefined && row.editingOriginalId !== null) {
			if (!row.editingOriginalId || byId.get(row.editingOriginalId)?.editingOriginalOf !== row.id) throw unavailable();
			ids.add(row.editingOriginalId);
		} else if (row.editingOriginalId === undefined) {
			for (const original of reverse.get(id) ?? []) ids.add(original);
		}
	}
	return metadata.filter(row => ids.has(row.id)).map(row => row.id);
}

/** Build the file from the saved document and only its current media,
 * including the Mac's linked originals. Never resurrect removed history. */
export async function projectFileBlob(projectId: string): Promise<Blob> {
	const loaded = await storageService.loadProject({ id: projectId });
	if (!loaded) throw new Error("The project could not be opened for saving.");
	const serialized = storageService.serializeProject({ project: loaded.project });
	const inventory = await storageService.listProjectMediaMetadata({ projectId });
	const ids = archiveMediaIds(projectId, serialized, inventory);
	const assets = await storageService.loadSelectedMediaAssets({ projectId, ids });
	try {
		const actual = new Map(assets.map(asset => [asset.id, asset]));
		const expected = new Map(inventory.map(row => [row.id, row]));
		if (assets.length !== ids.length || actual.size !== ids.length || ids.some(id => {
			const a = actual.get(id), row = expected.get(id);
			// Relink can alter the authoritative original while reading the
			// files. An archive must not silently omit that new dependency.
			return !a || !row || a.editingOriginalId !== row.editingOriginalId ||
				a.editingOriginalOf !== row.editingOriginalOf ||
				JSON.stringify(mediaDependencies(a)) !== JSON.stringify(mediaDependencies(row));
		})) throw new Error("Some media is missing or damaged. Restore it before saving the project file.");
		const files: Blob[] = assets.map(({ file }) => file);
		if (files.some(({ size }) => !size)) throw new Error("An empty media file cannot be included.");
		const media: Entry[] = assets.map(({ file, url: _url, ...meta }) => ({ meta, name: file.name, type: file.type, size: file.size }));
		await embedLibrarySounds(serialized, media, files);
		const project = portableProject(serialized, media);
		return encode({ project, media: media.map(portableEntry) }, files);
	} finally {
		for (const { url } of assets) if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
	}
}

/** Open an archive as a fresh project. Publish the project record only after its media has been stored. */
export async function importProjectFile(file: Blob): Promise<string> {
	const { header, files } = await decode(file);
	const id = generateUUID();
	const { id: _storedId, ...project } = header.project as SerializedProject & { id?: string };
	const upgraded = await upgradeProjectSnapshot({ ...project, metadata: { ...project.metadata, id } });
	if (!upgraded) throw new Error("This project file's timeline could not be upgraded.");
	const media = header.media.map(portableEntry);
	const serialized = portableProject(upgraded, media);
	if (!(await storageService.canStoreFile({ size: file.size })).canStore) throw new StorageQuotaExceededError({ requiredBytes: file.size });
	const assets: MediaAsset[] = media.map(({ meta, name, type }, i) => ({ ...meta, file: new File([files[i]], name, { type }) }));
	for (const asset of assets) {
		if (await storedFileDamaged({ file: asset.file, type: asset.type, name: asset.file.name })) {
			throw new Error(`The media file “${asset.name}” is damaged.`);
		}
	}
	let publicationAttempted = false;
	try {
		for (const mediaAsset of assets) await storageService.saveMediaAsset({ projectId: id, mediaAsset });
		publicationAttempted = true;
		await storageService.saveSerializedProject({ serialized });
	} catch (error) {
		if (!publicationAttempted) {
			await Promise.allSettled([storageService.deleteProject({ id }), storageService.deleteProjectMedia({ projectId: id })]);
		} else {
			// The complete archive may have been published before its save
			// receipt failed. Never tombstone that project or erase its media
			// unless a strict raw read proves there is no destination record.
			try {
				if (await storageService.readStoredProject({ id }) === null) {
					await storageService.deleteProjectMedia({ projectId: id });
				}
			} catch { /* An unreadable store is not proof of absence. */ }
		}
		throw error;
	}
	return id;
}

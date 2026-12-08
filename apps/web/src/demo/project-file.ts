// The browser and Mac editor share this editable archive. Local originals are opened through project storage and
// embedded as files, so an imported project owns its media on either platform.
import type { MediaAsset, MediaType } from "@/media/types";
import { validateBoards } from "@/nodes/model";
import { storedFileDamaged } from "@/relink/damaged";
import { CURRENT_PROJECT_VERSION, migrations } from "@/services/storage/migrations";
import { StorageQuotaExceededError } from "@/services/storage/quota";
import { isOpenableProject } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { generateUUID } from "@/utils/id";
import { decode, encode, EXTENSION, type Header } from "./project-format";

export { decode, encode, EXTENSION, MAGIC } from "./project-format";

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
	try {
		const parsed = new URL(url);
		if (parsed.protocol === "https:" && parsed.hostname === "assets.mixkit.co" && !parsed.username && !parsed.password) {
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

function portableProject(project: SerializedProject, media: Entry[]): SerializedProject {
	if (!isOpenableProject(project) || typeof project.metadata.name !== "string" || !isRecord(project.settings) || !isRecord(project.settings.canvasSize) || !isRecord(project.settings.fps)) {
		throw new Error("The project file's timeline or settings are damaged.");
	}
	const { width, height } = project.settings.canvasSize;
	const { numerator, denominator } = project.settings.fps;
	if (!dimension(width) || !dimension(height) || !Number.isSafeInteger(numerator) || numerator <= 0 || !Number.isSafeInteger(denominator) || denominator <= 0) {
		throw new Error("The project file contains invalid canvas dimensions or frame rate.");
	}
	const { defaults: _defaults, ...settings } = project.settings;
	const { trashedAt: _trashedAt, ...metadata } = project.metadata;
	const originals = new Map(media.filter(({ meta }) => meta.type === "audio" && typeof meta.librarySourceUrl === "string")
		.map(({ meta }) => [meta.librarySourceUrl, meta.id]));
	const ids = new Set(media.map(({ meta }) => meta.id));
	const boards = validateBoards(project.boards);
	const scenes = (project.scenes ?? []).map((scene) => {
		const cleanTrack = <T extends typeof scene.tracks.main | typeof scene.tracks.audio[number] | typeof scene.tracks.overlay[number]>(track: T): T => {
			if (!isRecord(track) || !Array.isArray(track.elements)) throw new Error("The project file contains a damaged track.");
			return { ...track, elements: track.elements.map((element) => {
				if (!isRecord(element) || typeof element.id !== "string" || typeof element.type !== "string") throw new Error("The project file contains a damaged clip.");
				if (element.type === "audio" && element.sourceType === "library") {
					const id = originals.get(element.sourceUrl);
					if (id) {
						const { sourceUrl: _sourceUrl, ...rest } = element;
						return { ...rest, sourceType: "upload", mediaId: id };
					}
					const sourceUrl = portableLibraryUrl(element.sourceUrl);
					if (!sourceUrl) throw new Error(`The sound “${element.name}” has no portable copy.`);
					return { ...element, sourceUrl };
				}
				if ((element.type === "video" || element.type === "image" || (element.type === "audio" && element.sourceType === "upload"))
					&& !ids.has(element.mediaId)) throw new Error(`The media for “${element.name}” is unavailable.`);
				return element;
			}) } as T;
		};
		return {
			...scene,
			tracks: {
				main: cleanTrack(scene.tracks.main),
				overlay: scene.tracks.overlay.map(cleanTrack),
				audio: scene.tracks.audio.map(cleanTrack),
			},
		};
	});
	return scrub({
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
}

async function migrateArchive(project: SerializedProject, id: string): Promise<SerializedProject> {
	let version = project.version ?? 0;
	if (!Number.isInteger(version) || version < 0 || version > CURRENT_PROJECT_VERSION) {
		throw new Error("This project file uses an unsupported project version.");
	}
	let serialized: Record<string, unknown> = { ...project, metadata: { ...project.metadata, id } };
	for (const migration of migrations) {
		if (migration.from !== version) continue;
		const result = await migration.run({ projectId: id, project: serialized });
		if (result.skipped) break;
		serialized = result.project;
		version = migration.to;
	}
	if (version !== CURRENT_PROJECT_VERSION || !isOpenableProject(serialized)) {
		throw new Error("The project file's timeline could not be upgraded.");
	}
	return serialized;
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
					const response = await fetch(sameOrigin ? clip.sourceUrl : url);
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

/** Build the file from the stored document and real files, including the Mac's linked originals. */
export async function projectFileBlob(projectId: string): Promise<Blob> {
	const loaded = await storageService.loadProject({ id: projectId });
	if (!loaded) throw new Error("The project could not be opened for saving.");
	const { mediaItems } = await storageService.getProjectStorageInfo({ projectId });
	const assets = await storageService.loadAllMediaAssets({ projectId });
	try {
		if (assets.length !== mediaItems) throw new Error("Some media is missing or damaged. Restore it before saving the project file.");
		const files: Blob[] = assets.map(({ file }) => file);
		if (files.some(({ size }) => !size)) throw new Error("An empty media file cannot be included.");
		const media: Entry[] = assets.map(({ file, url: _url, ...meta }) => ({ meta, name: file.name, type: file.type, size: file.size }));
		const serialized = storageService.serializeProject({ project: loaded.project });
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
	const serialized = portableProject(await migrateArchive(header.project, id), header.media);
	const media = header.media.map(portableEntry);
	const assets: MediaAsset[] = media.map(({ meta, name, type }, i) => ({ ...meta, file: new File([files[i]], name, { type }) }));
	for (const asset of assets) {
		if (await storedFileDamaged({ file: asset.file, type: asset.type, name: asset.file.name })) {
			throw new Error(`The media file “${asset.name}” is damaged.`);
		}
	}
	if (!(await storageService.canStoreFile({ size: file.size })).canStore) throw new StorageQuotaExceededError({ requiredBytes: file.size });
	try {
		for (const mediaAsset of assets) await storageService.saveMediaAsset({ projectId: id, mediaAsset });
		await storageService.saveSerializedProject({ serialized });
	} catch (error) {
		await Promise.allSettled([storageService.deleteProject({ id }), storageService.deleteProjectMedia({ projectId: id })]);
		throw error;
	}
	return id;
}

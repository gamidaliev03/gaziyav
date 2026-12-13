import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { effectiveGraphicDefinitionId } from "@/generators/document";
import { StorageQuotaExceededError } from "@/services/storage/quota";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import type { MediaAsset } from "@/media/types";
import { decode, encode, type Header } from "../project-format";
import { importProjectFile, projectArchiveName, projectFileBlob } from "../project-file";

const fixture = new Date("2026-01-01T00:00:00Z").toISOString();
function timeline(): SerializedProject {
	return {
		metadata: { id: "original-project", name: "Project", duration: 120000 as SerializedProject["metadata"]["duration"], createdAt: fixture, updatedAt: fixture },
		currentSceneId: "cut",
		version: 31,
		settings: { canvasSize: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, background: { type: "color", color: "#000" }, defaults: { tts: "original-provider" } },
		scenes: [{
			id: "cut", name: "Cut", isMain: true, createdAt: fixture, updatedAt: fixture, bookmarks: [],
			tracks: { overlay: [], audio: [], main: { id: "video", name: "Video", type: "video", elements: [], muted: false, hidden: false } },
		}],
	};
}

const video = async (file: string) => new File([await Bun.file(new URL(`../../../scripts/web-demo/sample/${file}`, import.meta.url)).arrayBuffer()], file, { type: "video/mp4" });
const audio = async () => new File([await Bun.file(new URL("../../../scripts/web-demo/sample/voice-en.m4a", import.meta.url)).arrayBuffer()], "voice-en.m4a", { type: "audio/mp4" });
const entry = (id: string, file: File, meta: Partial<Header["media"][number]["meta"]> = {}): Header["media"][number] =>
	({ meta: { id, name: file.name, type: "video", ...meta }, name: file.name, type: file.type, size: file.size });

function storageStubs() {
	const m = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const save = spyOn(storageService, "saveSerializedProject").mockResolvedValue();
	const clear = spyOn(storageService, "deleteProjectMedia").mockResolvedValue();
	const remove = spyOn(storageService, "deleteProject").mockResolvedValue();
	spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" });
	return { m, save, clear, remove };
}

function persisted(project: SerializedProject, assets: MediaAsset[]) {
	spyOn(storageService, "loadProject").mockResolvedValue({ project: {} as never });
	spyOn(storageService, "serializeProject").mockReturnValue(project);
	spyOn(storageService, "getProjectStorageInfo").mockResolvedValue({ mediaItems: assets.length });
	spyOn(storageService, "loadAllMediaAssets").mockResolvedValue(assets);
}

afterEach(() => mock.restore());

test("project archive names retain Unicode and the extension within native limits", () => {
	const name = projectArchiveName(`Ж🎬:/?\u0000${"🎬".repeat(120)}`);
	expect(name.startsWith("Ж🎬")).toBe(true);
	expect(name).not.toMatch(/[:/?\u0000]/);
	expect(name.endsWith(".gaziyav")).toBe(true);
	expect(new TextEncoder().encode(name).byteLength).toBeLessThan(200);
	expect(projectArchiveName("CON.gaziyav")).toBe("_CON.gaziyav");
});

test("the parser checks member coverage, unique IDs and names unsafe for file storage", async () => {
	const file = new File(["ABC"], "still.png", { type: "image/png" });
	const project = timeline();
	const media = [entry("image", file)];
	const packed = encode({ project, media }, [file]);
	await expect(decode(new Blob([packed, "unexplained"]))).rejects.toThrow("extra data");
	await expect(decode(packed.slice(0, -1))).rejects.toThrow("cut short");
	await expect(decode(encode({ project, media: [...media, ...media] }, [file, file]))).rejects.toThrow("media list");
	await expect(decode(encode({ project, media: [entry("../file", file)] }, [file]))).rejects.toThrow("media list");
});

test("an imported v1 archive keeps cut, cue and original IDs but drops links and private state", async () => {
	const proxy = await video("clip-1.mp4");
	const original = await video("clip-2.mp4");
	const project = timeline();
	project.scenes[0].tracks.main.elements.push({
		id: "shot", type: "video", mediaId: "proxy", name: "Shot", startTime: 0, duration: 120000,
		trimStart: 0, trimEnd: 0, params: {}, effects: [{ id: "blur", type: "blur", enabled: true, params: { radius: 5 } }],
	} as never);
	project.scenes[0].tracks.overlay.push({
		id: "words", name: "Captions", type: "text", elements: [{ id: "cue", type: "text", name: "Words", startTime: 0,
			duration: 120000, trimStart: 0, trimEnd: 0, params: { content: "Offline", "caption.source": "shot", "caption.words": "0.000" } }],
	} as never);
	project.boards = { v: 1, shown: "board", list: [{ id: "board", name: "Board", updatedAt: 1, view: { x: 0, y: 0, zoom: 1 }, edges: [],
		nodes: [{ id: "node", kind: "picture", x: 0, y: 0, params: { prompt: "A river", apiKey: "fake-private", filePath: "/tmp/private" },
			job: { api: "cloud", id: "private-job", startedAt: 1, sig: "sig" } }],
	}] };
	const { m, save } = storageStubs();
	const source = { path: "/Users/example/Secret.mov", size: original.size, lastModified: 0 };
	const packed = encode({ project, media: [
		entry("proxy", proxy),
		entry("original", original, { source, inPlace: true, editingOriginalOf: "proxy", thumbnailUrl: "file:///tmp/private" }),
	]}, [proxy, original]);
	const id = await importProjectFile(packed);
	expect(id).not.toBe(project.metadata.id);
	const imported = save.mock.calls[0][0].serialized;
	expect(imported.scenes[0].tracks).toEqual(project.scenes[0].tracks);
	expect(imported.settings.defaults).toBeUndefined();
	expect(imported.boards?.list[0].nodes[0]).toMatchObject({ id: "node", params: { prompt: "A river" } });
	expect(JSON.stringify(imported)).not.toContain("private");
	const importedOriginal = m.mock.calls[1][0].mediaAsset;
	expect(importedOriginal).toMatchObject({ id: "original", editingOriginalOf: "proxy" });
	expect(importedOriginal.source).toBeUndefined();
	expect(importedOriginal.inPlace).toBeUndefined();
	expect(importedOriginal.thumbnailUrl).toBeUndefined();
	expect(Buffer.from(await importedOriginal.file.arrayBuffer())).toEqual(Buffer.from(await original.arrayBuffer()));
});

test("a v1 archive without speech fields keeps plain graphics, silent scenes and the original soundtrack", async () => {
	const project = timeline();
	delete project.settings.defaults;
	const { tracks } = project.scenes[0];
	const zero = 0 as typeof project.metadata.duration;
	const half = 60000 as typeof project.metadata.duration;
	const clip = { type: "graphic" as const, definitionId: "rectangle", duration: half, trimStart: zero, trimEnd: zero };
	tracks.overlay.push({
		id: "art", name: "Art", type: "graphic", hidden: false, elements: [
			{ ...clip, id: "card", name: "Card", startTime: zero, params: { fill: "#fedcba" } },
			{ ...clip, id: "shot", name: "Shot", startTime: half,
				params: { "episode.v": 1, "episode.cast": "stools", "episode.action": "jump", "episode.portrait": false } },
		],
	});
	const sound = await audio();
	tracks.audio.push({ id: "music", name: "Music", type: "audio", muted: false, elements: [
		{ id: "score", type: "audio", sourceType: "upload", mediaId: "original", name: "Score", startTime: zero,
			duration: project.metadata.duration, trimStart: zero, trimEnd: zero, params: {} },
	] });
	const { m, save } = storageStubs();
	const media = [entry("original", sound, { type: "audio", name: "Score" })];
	await importProjectFile(encode({ project, media }, [sound]));
	const opened = storageService.deserializeProject({ serializedProject: save.mock.calls[0][0].serialized });
	const saved = storageService.serializeProject({ project: opened });
	expect(saved.scenes[0].tracks).toEqual(tracks);
	const graphics = saved.scenes[0].tracks.overlay[0].elements.filter(e => e.type === "graphic");
	expect(graphics.map(effectiveGraphicDefinitionId)).toEqual(["rectangle", "ai.episode"]);
	const asset = m.mock.calls[0][0].mediaAsset;
	expect(asset).toMatchObject({ id: "original", name: "Score" });
	expect([asset.file.name, asset.file.type]).toEqual([sound.name, sound.type]);
	expect(await asset.file.arrayBuffer()).toEqual(await sound.arrayBuffer());
});

test("failed copy rolls back media without publishing a partial project", async () => {
	const a = await video("clip-1.mp4");
	const b = await video("clip-2.mp4");
	const { m, save, clear, remove } = storageStubs();
	m.mockResolvedValueOnce({ inPlace: false }).mockRejectedValueOnce(new Error("disk full"));
	await expect(importProjectFile(encode({ project: timeline(), media: [entry("a", a), entry("b", b)] }, [a, b]))).rejects.toThrow("disk full");
	expect(save).not.toHaveBeenCalled();
	const id = m.mock.calls[0][0].projectId;
	expect(clear).toHaveBeenCalledWith({ projectId: id });
	expect(remove).toHaveBeenCalledWith({ id });
});

test("quota errors keep their byte count and explain how to retry before and during import", async () => {
	const a = await video("clip-1.mp4");
	const packed = encode({ project: timeline(), media: [entry("a", a)] }, [a]);
	const { m, save, clear } = storageStubs();
	spyOn(storageService, "canStoreFile").mockResolvedValueOnce({ canStore: false, availableBytes: 0, reason: "insufficient-space" });
	const message = "Free up some disk space and try again.";
	await expect(importProjectFile(packed)).rejects.toMatchObject({ requiredBytes: packed.size, message });
	expect(m).not.toHaveBeenCalled();
	expect(clear).not.toHaveBeenCalled();
	m.mockRejectedValueOnce(new StorageQuotaExceededError({ requiredBytes: a.size }));
	await expect(importProjectFile(packed)).rejects.toMatchObject({ requiredBytes: a.size, message });
	expect(clear).toHaveBeenCalledTimes(1);
	expect(save).not.toHaveBeenCalled();
});

test("archive export embeds both the linked original and editing copy without exporting private paths", async () => {
	const proxy = await video("clip-1.mp4");
	const original = await video("clip-2.mp4");
	const asset = (id: string, file: File, meta: Partial<MediaAsset> = {}): MediaAsset => ({ id, file, name: file.name, type: "video", ...meta });
	const source = { path: "/Users/example/Secret.mov", size: original.size, lastModified: 0 };
	persisted(timeline(), [asset("proxy", proxy), asset("original", original, { source, inPlace: true, editingOriginalOf: "proxy" })]);
	const result = await decode(await projectFileBlob("original-project"));
	expect(result.header.media.map(({ meta }) => meta.id)).toEqual(["proxy", "original"]);
	expect(result.header.media[1].meta.editingOriginalOf).toBe("proxy");
	expect(result.header.media[1].meta.source).toBeUndefined();
	expect(result.header.media[1].meta.inPlace).toBeUndefined();
	expect(Buffer.from(await result.files[0].arrayBuffer())).toEqual(Buffer.from(await proxy.arrayBuffer()));
	expect(Buffer.from(await result.files[1].arrayBuffer())).toEqual(Buffer.from(await original.arrayBuffer()));
	spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([asset("proxy", proxy)]);
	await expect(projectFileBlob("original-project")).rejects.toThrow("missing or damaged");
});

test.each([
	"/api/library/file/b-voice",
	"./sample/music.m4a",
	"https://huggingface.co/datasets/adsfadfadsfadsf/gaziyav-media/resolve/main/Music/Example.m4a",
])("archive export packs an uncopied catalog sound from %s, or names it if unavailable", async (url) => {
	const file = await audio();
	const project = timeline();
	project.scenes[0].tracks.audio.push({ id: "sounds", type: "audio", name: "Audio", elements: [
		{ id: "sound", type: "audio", sourceType: "library", sourceUrl: url, name: "Voice",
			startTime: 0, duration: 120000, trimStart: 0, trimEnd: 0, params: { volume: -2 } },
	] } as never);
	persisted(project, []);
	const get = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(file, { headers: { "content-type": "audio/mp4" } }))
		.mockResolvedValueOnce(new Response(null, { status: 404 }));
	const result = await decode(await projectFileBlob("original-project"));
	expect(get).toHaveBeenCalledWith(url, expect.objectContaining({ signal: expect.any(AbortSignal) }));
	const sound = result.header.project.scenes[0].tracks.audio[0].elements[0];
	expect(sound).toMatchObject({ id: "sound", sourceType: "upload", mediaId: result.header.media[0].meta.id, params: { volume: -2 } });
	expect("sourceUrl" in sound).toBe(false);
	expect(Buffer.from(await result.files[0].arrayBuffer())).toEqual(Buffer.from(await file.arrayBuffer()));
	await expect(projectFileBlob("original-project")).rejects.toThrow("Voice");
});

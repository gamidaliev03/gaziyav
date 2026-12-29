import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { storageService } from "@/services/storage/service";
import type { MediaAssetData, SerializedProject } from "@/services/storage/types";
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
	spyOn(storageService, "listProjectMediaMetadata").mockResolvedValue(assets.map(({ file, url: _url, ...meta }) => ({ ...meta, size: file.size, lastModified: file.lastModified })));
	spyOn(storageService, "loadSelectedMediaAssets").mockImplementation(async ({ ids }) => assets.filter(a => ids.includes(a.id)));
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

test("archive publication receipt failure never clears a committed imported project's media", async () => {
	const proxy = await video("clip-1.mp4");
	const original = await video("clip-2.mp4");
	const project = timeline();
	project.scenes[0].tracks.main.elements.push({
		id: "shot", type: "video", mediaId: "proxy", name: "Shot", startTime: 0, duration: 120000,
		trimStart: 0, trimEnd: 0, params: {}, effects: [],
	} as never);
	const { m, save, clear, remove } = storageStubs();
	const files = new Map<string, Map<string, File>>();
	const rows = new Map<string, SerializedProject>([[project.metadata.id, project]]);
	m.mockImplementation(async ({ projectId, mediaAsset }) => {
		const current = files.get(projectId) ?? new Map<string, File>();
		current.set(mediaAsset.id, mediaAsset.file);
		files.set(projectId, current);
		return { inPlace: false };
	});
	save.mockImplementation(async ({ serialized }) => {
		rows.set(serialized.metadata.id, serialized); // committed before losing its receipt
		throw new Error("publication receipt lost");
	});
	remove.mockImplementation(async () => { throw new Error("deletion could not be recorded"); });
	clear.mockImplementation(async ({ projectId }) => { files.delete(projectId); });
	const raw = spyOn(storageService, "readStoredProject").mockImplementation(async ({ id }) => rows.get(id) ?? null);
	const archive = encode({ project, media: [
		entry("proxy", proxy, { editingOriginalId: "camera" }),
		entry("camera", original, { editingOriginalOf: "proxy" }),
	]}, [proxy, original]);
	await expect(importProjectFile(archive)).rejects.toThrow("publication receipt lost");
	const id = save.mock.calls[0][0].serialized.metadata.id;
	expect(id).not.toBe(project.metadata.id);
	expect(rows.get(id)?.scenes[0].tracks.main.elements[0]).toMatchObject({ mediaId: "proxy" });
	expect(rows.get(project.metadata.id)).toBe(project);
	expect(files.get(id)?.size).toBe(2);
	expect(Buffer.from(await files.get(id)!.get("proxy")!.arrayBuffer())).toEqual(Buffer.from(await proxy.arrayBuffer()));
	expect(Buffer.from(await files.get(id)!.get("camera")!.arrayBuffer())).toEqual(Buffer.from(await original.arrayBuffer()));
	expect(raw).toHaveBeenCalledWith({ id });
	expect(remove).not.toHaveBeenCalled();
	expect(clear).not.toHaveBeenCalled();
});

test.each(["absent", "unreadable", "malformed"] as const)("archive publication rollback checks raw project state: %s", async (state) => {
	const file = await video("clip-1.mp4");
	const { m, save, clear, remove } = storageStubs();
	save.mockRejectedValue(new Error("publication failed"));
	const raw = spyOn(storageService, "readStoredProject");
	if (state === "unreadable") raw.mockImplementation(async () => { throw new Error("storage read failed"); });
	else raw.mockResolvedValue(state === "absent" ? null : {});
	await expect(importProjectFile(encode({ project: timeline(), media: [entry("asset", file)] }, [file]))).rejects.toThrow("publication failed");
	const id = m.mock.calls[0][0].projectId;
	expect(raw).toHaveBeenCalledWith({ id });
	expect(remove).not.toHaveBeenCalled();
	if (state === "absent") expect(clear).toHaveBeenCalledTimes(1), expect(clear).toHaveBeenCalledWith({ projectId: id });
	else expect(clear).not.toHaveBeenCalled();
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
	spyOn(storageService, "loadSelectedMediaAssets").mockResolvedValue([asset("proxy", proxy)]);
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

test("archive roundtrip retains explicit original ownership and both the old and chosen camera files", async () => {
	// Tiny silent synthetic fixtures also used by the Relink regression.
	const red = new File([await Bun.file(new URL("../../relink/__tests__/fixtures/camera-red.mp4", import.meta.url)).arrayBuffer()], "old-camera.mp4", { type: "video/mp4" });
	const green = new File([await Bun.file(new URL("../../relink/__tests__/fixtures/relinked-green.mp4", import.meta.url)).arrayBuffer()], "chosen-camera.mp4", { type: "video/mp4" });
	const project = timeline();
	const media: MediaAsset[] = [
		{ id: "proxy", name: "Editing copy.mp4", type: "video", file: red, editingOriginalId: "chosen" },
		{ id: "old", name: red.name, type: "video", file: red, editingOriginalOf: "proxy" },
		{ id: "chosen", name: green.name, type: "video", file: green, editingOriginalOf: "proxy" },
		{ id: "direct", name: "Direct replacement.mp4", type: "video", file: green, editingOriginalId: null },
	];
	persisted(project, media);
	const decoded = await decode(await projectFileBlob(project.metadata.id));
	expect(decoded.header.media.map(({ meta }) => [meta.id, meta.editingOriginalId])).toEqual([
		["proxy", "chosen"], ["old", undefined], ["chosen", undefined], ["direct", null],
	]);
	const { m } = storageStubs();
	await importProjectFile(encode(decoded.header, decoded.files));
	const imported = m.mock.calls.map(([request]) => request.mediaAsset);
	expect(imported.map(asset => [asset.id, asset.editingOriginalId])).toEqual([
		["proxy", "chosen"], ["old", undefined], ["chosen", undefined], ["direct", null],
	]);
	const { splitEditingOriginals, withExportOriginals } = await import("@/media/editing-originals");
	const { assets, originals } = splitEditingOriginals([...imported].reverse());
	expect(originals.get("proxy")?.id).toBe("chosen");
	const rendered = await withExportOriginals({ assets, originals, canDecode: async () => true });
	expect(Buffer.from(await rendered.find(asset => asset.id === "proxy")!.file.arrayBuffer())).toEqual(Buffer.from(await green.arrayBuffer()));
	expect(Buffer.from(await imported.find(asset => asset.id === "old")!.file.arrayBuffer())).toEqual(Buffer.from(await red.arrayBuffer()));
});

test("current archive excludes backup-only removed media but preserves a held clip's transitive original", async () => {
	const { holdOutOfUseMedia, isHeldForRemoval } = await import("@/commands/media/remove-media-asset");
	const { splitEditingOriginals } = await import("@/media/editing-originals");
	const { isMediaPoolAsset } = await import("@/media/visibility");
	const project = timeline();
	const p = await video("clip-1.mp4"), o = await video("clip-2.mp4");
	project.scenes![0].tracks.main.elements = [{
		id: "saved-cut", name: "Saved cut", type: "video", mediaId: "required",
		startTime: 0, duration: 120000, trimStart: 0, trimEnd: 0, params: {},
	} as never];
	const asset = (id: string, file: File, extra: Partial<MediaAsset> = {}): MediaAsset =>
		({ id, name: file.name, type: "video", file, ...extra });
	const assets = [
		asset("current-visible", p),
		asset("history-only", o),
		asset("required", p, { editingOriginalId: "chosen-camera",
			neural: { effect: "ai.synthetic", scope: "media", key: "x", label: "x", params: {}, sourceId: "derived-source", originalId: "derived-source", offset: 0 } }),
		asset("chosen-camera", o, { editingOriginalOf: "required" }),
		asset("unselected-camera", p, { editingOriginalOf: "required" }),
		asset("derived-source", o, { ephemeral: true }),
	];
	const held = ["history-only", "required", "chosen-camera", "unselected-camera", "derived-source"];
	for (const id of held) holdOutOfUseMedia(project.metadata.id, id, true);
	try {
		persisted(project, assets);
		const archive = await projectFileBlob(project.metadata.id);
		const decoded = await decode(archive);
		expect(decoded.header.media.map(m => m.meta.id)).toEqual(["current-visible", "required", "chosen-camera", "derived-source"]);
		const { m } = storageStubs();
		const imported = await importProjectFile(archive);
		const copied = m.mock.calls.map(([args]) => args.mediaAsset);
		expect(splitEditingOriginals(copied).assets.filter(isMediaPoolAsset).map(a => a.id)).toEqual(["current-visible", "required"]);
		expect(isHeldForRemoval(imported, "history-only")).toBe(false);
		expect(await copied.find(a => a.id === "chosen-camera")!.file.arrayBuffer()).toEqual(await o.arrayBuffer());
	} finally {
		for (const id of held) holdOutOfUseMedia(project.metadata.id, id, false);
	}
});

test("a missing backup-only file is not read, but missing current or selected original media fails closed", async () => {
	const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
	const project = timeline();
	const file = await video("clip-1.mp4");
	const current: MediaAsset = { id: "current", name: file.name, type: "video", file };
	const history: MediaAsset = { id: "old", name: "Removed.mp4", type: "video", file };
	holdOutOfUseMedia(project.metadata.id, history.id, true);
	try {
		persisted(project, [current, history]);
		const selected = spyOn(storageService, "loadSelectedMediaAssets").mockImplementation(async ({ ids }) => {
			expect(ids).toEqual(["current"]);
			return [current];
		});
		const archive = await decode(await projectFileBlob(project.metadata.id));
		expect(archive.header.media.map(m => m.meta.id)).toEqual(["current"]);
		selected.mockResolvedValue([]);
		await expect(projectFileBlob(project.metadata.id)).rejects.toThrow("missing or damaged");
		// A current authoritative original without a row must not be quietly
		// downgraded to the editing copy, even when every visible file exists.
		const inventory: MediaAssetData[] = [
			{ id: current.id, name: current.name, type: current.type, size: file.size, lastModified: file.lastModified, editingOriginalId: "missing-camera" },
		];
		spyOn(storageService, "listProjectMediaMetadata").mockResolvedValue(inventory);
		await expect(projectFileBlob(project.metadata.id)).rejects.toThrow("missing or damaged");
	} finally { holdOutOfUseMedia(project.metadata.id, history.id, false); }
});

test("legacy reverse original held in history still follows a current preview; explicit null does not retain an old held original", async () => {
	const { holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
	const project = timeline();
	const file = await video("clip-1.mp4");
	const assets: MediaAsset[] = [
		{ id: "legacy", name: file.name, type: "video", file },
		{ id: "legacy-original", name: file.name, type: "video", file, editingOriginalOf: "legacy" },
		{ id: "direct", name: file.name, type: "video", file, editingOriginalId: null },
		{ id: "old-original", name: file.name, type: "video", file, editingOriginalOf: "direct" },
	];
	for (const id of ["legacy-original", "old-original"]) holdOutOfUseMedia(project.metadata.id, id, true);
	try {
		persisted(project, assets);
		const archive = await decode(await projectFileBlob(project.metadata.id));
		expect(archive.header.media.map(a => a.meta.id)).toEqual(["legacy", "legacy-original", "direct"]);
	} finally {
		for (const id of ["legacy-original", "old-original"]) holdOutOfUseMedia(project.metadata.id, id, false);
	}
});

test("late Relink changing the chosen original during archive read cannot publish a mismatched camera", async () => {
	const project = timeline(), file = await video("clip-1.mp4");
	const assets: MediaAsset[] = [
		{ id: "proxy", name: file.name, type: "video", file, editingOriginalId: "first" },
		{ id: "first", name: file.name, type: "video", file, editingOriginalOf: "proxy" },
	];
	persisted(project, assets);
	spyOn(storageService, "loadSelectedMediaAssets").mockResolvedValue([{ ...assets[0], editingOriginalId: "changed" }, assets[1]]);
	await expect(projectFileBlob(project.metadata.id)).rejects.toThrow("missing or damaged");
});

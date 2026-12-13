import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { importProjectFile, projectFileBlob } from "@/demo/project-file";
import { decode, encode } from "@/demo/project-format";
import { trackStore, whenStored } from "@/media/store-tracker";
import { storageService } from "@/services/storage/service";
import type { MediaAssetData, SerializedProject } from "@/services/storage/types";
import { speechWav } from "@/web/local/tts-wav";

afterEach(() => mock.restore());

// OPFS stores a file under the media ID and gives it back without a MIME type.
function memoryStore<T>(copy: (key: string, value: T) => T | Promise<T>) {
	const rows = new Map<string, T>();
	return {
		list: async () => [...rows.keys()],
		get: async (key: string) => rows.get(key) ?? null,
		set: async ({ key, value }: { key: string; value: T }) => { rows.set(key, await copy(key, value)); },
	};
}

function adapters() {
	return {
		mediaMetadataAdapter: memoryStore<MediaAssetData>((_, value) => value),
		mediaAssetsAdapter: memoryStore<File>(async (key, file) => new File([await file.arrayBuffer()], key)),
	};
}

function localLibrary() {
	const projects = new Map<string, SerializedProject>();
	const media = new Map<string, ReturnType<typeof adapters>>();
	const service = storageService as unknown as { getProjectMediaAdapters: (p: { projectId: string }) => ReturnType<typeof adapters> };
	spyOn(service, "getProjectMediaAdapters").mockImplementation(({ projectId }) => {
		if (!media.has(projectId)) media.set(projectId, adapters());
		return media.get(projectId)!;
	});
	spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" });
	spyOn(storageService, "saveSerializedProject").mockImplementation(async ({ serialized }) => {
		projects.set(serialized.metadata.id, serialized);
	});
	spyOn(storageService, "loadProject").mockImplementation(async ({ id }) => {
		const serializedProject = projects.get(id);
		return serializedProject ? { project: storageService.deserializeProject({ serializedProject }) } : null;
	});
}

const date = "2026-01-01T00:00:00.000Z";
const voiceId = "same-voice-id";
function voice(level: number) {
	return new File([speechWav([new Float32Array(2400).fill(level)])], "01 Голос.wav", { type: "audio/wav" });
}
async function open(name: string, file: File) {
	const project = {
		metadata: { id: "source", name, duration: 12000, createdAt: date, updatedAt: date },
		version: 31, currentSceneId: "s",
		settings: { canvasSize: { width: 1280, height: 720 }, fps: { numerator: 30, denominator: 1 }, background: { type: "color", color: "#000" } },
		scenes: [{ id: "s", name, isMain: true, createdAt: date, updatedAt: date, bookmarks: [], tracks: {
			main: { id: "m", name: "Main", type: "video", elements: [], muted: false, hidden: false }, overlay: [],
			audio: [{ id: "a", name: "Voice", type: "audio", muted: false, elements: [{
				id: "line", name, mediaId: voiceId, type: "audio", sourceType: "upload", startTime: 0, duration: 12000, trimStart: 0, trimEnd: 0, params: {},
			}] }],
		} }],
	} as SerializedProject;
	return importProjectFile(encode({ project, media: [{
		meta: { id: voiceId, name, type: "audio", origin: "result" },
		name: file.name, type: file.type, size: file.size,
	}] }, [file]));
}

test("opening and resaving a voice keeps its physical name and WAV type apart from the library label", async () => {
	localLibrary();
	const file = voice(0.25);
	const id = await open("Мама", file);
	const { header, files } = await decode(await projectFileBlob(id));
	expect(header.media[0].meta.name).toBe("Мама");
	expect(header.media[0].name).toBe("01 Голос.wav");
	expect(header.media[0].type).toBe("audio/wav");
	expect(await files[0].arrayBuffer()).toEqual(await file.arrayBuffer());
});

test("a pending recording cannot replace another archive's voice with the same ID and length", async () => {
	localLibrary();
	const a = await open("Мама", voice(0.25));
	const b = await open("Сын", voice(0.5));
	expect(a).not.toBe(b);
	const pending = Promise.withResolvers<void>();
	const newTake = voice(0.75);
	trackStore(voiceId, pending.promise, newTake, a);
	try {
		for (const [id, name, file] of [[a, "Мама", newTake], [b, "Сын", voice(0.5)], [a, "Мама", newTake]] as const) {
			const { header, files } = await decode(await projectFileBlob(id));
			expect(header.project.metadata.name).toBe(name);
			expect(header.media[0].meta.name).toBe(name);
			expect(new DataView(await files[0].arrayBuffer()).getInt16(44, true)).toBe(new DataView(await file.arrayBuffer()).getInt16(44, true));
		}
	} finally {
		pending.resolve();
		await whenStored(voiceId);
	}
});

import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import {
	importProjectFile,
	portableProject,
	ProjectArchiveValidationError,
	projectFileBlob,
} from "@/demo/project-file";
import { decode, encode, type Header } from "@/demo/project-format";
import type { MediaAsset } from "@/media/types";
import { offlineClips } from "@/relink/offline";
import { isOpenableProject } from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import {
	GAP_DISCRIMINATOR_VERSION,
	isGapClip,
	isValidIntentionalGapClip,
	liftOrExtractRange,
	makeGapClip,
} from "@/timeline/gaps";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const FIXTURE_ISO = "2026-01-01T00:00:00.000Z";
const sec = (n: number) => mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });

const sampleVideo = async (file = "clip-1.mp4") =>
	new File(
		[await Bun.file(new URL(`../../../../scripts/web-demo/sample/${file}`, import.meta.url)).arrayBuffer()],
		file,
		{ type: "video/mp4" },
	);

const sampleAudio = async () =>
	new File(
		[await Bun.file(new URL("../../../../scripts/web-demo/sample/voice-en.m4a", import.meta.url)).arrayBuffer()],
		"voice-en.m4a",
		{ type: "audio/mp4" },
	);

function makeBaseProject(): SerializedProject {
	return {
		metadata: {
			id: "proj-1",
			name: "Archive Test",
			duration: sec(3),
			createdAt: FIXTURE_ISO,
			updatedAt: FIXTURE_ISO,
		},
		currentSceneId: "main-scene",
		version: 31,
		timelineModel: 1,
		settings: {
			canvasSize: { width: 1920, height: 1080 },
			fps: { numerator: 25, denominator: 1 },
			background: { type: "color", color: "#000000" },
		},
		scenes: [
			{
				id: "main-scene",
				name: "Main",
				isMain: true,
				createdAt: FIXTURE_ISO,
				updatedAt: FIXTURE_ISO,
				bookmarks: [],
				tracks: {
					main: { id: "t-main", name: "Main", type: "video", elements: [], muted: false, hidden: false },
					overlay: [],
					audio: [],
				},
			},
		],
	} as SerializedProject;
}

function makeMediaEntry(
	id: string,
	file: File,
	type: "video" | "audio" | "image",
): Header["media"][number] {
	return {
		meta: { id, name: file.name, type },
		name: file.name,
		type: file.type,
		size: file.size,
	};
}

function stubImportStorage() {
	const saveMedia = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const saveProject = spyOn(storageService, "saveSerializedProject").mockResolvedValue();
	const deleteMedia = spyOn(storageService, "deleteProjectMedia").mockResolvedValue();
	const deleteProject = spyOn(storageService, "deleteProject").mockResolvedValue();
	spyOn(storageService, "canStoreFile").mockResolvedValue({
		canStore: true,
		availableBytes: null,
		reason: "estimate-unavailable",
	});
	return { saveMedia, saveProject, deleteMedia, deleteProject };
}

afterEach(() => {
	mock.restore();
});

describe("DATA-05: preserve intentional magnetic gaps in portable archives", () => {
	test("round-trips a 25 fps timeline with an intentional magnetic gap without allocating fake media or creating offline clips", async () => {
		const vid = await sampleVideo("clip-1.mp4");
		const project = makeBaseProject();
		const gap = makeGapClip({ start: sec(1), duration: sec(1) });
		project.scenes[0].tracks.main.elements = [
			{
				id: "clip-1",
				type: "video",
				mediaId: "m-vid",
				name: "Clip 1",
				startTime: sec(0),
				duration: sec(1),
				trimStart: sec(0),
				trimEnd: sec(0),
				params: {},
			} as never,
			gap,
			{
				id: "clip-3",
				type: "video",
				mediaId: "m-vid",
				name: "Clip 3",
				startTime: sec(2),
				duration: sec(1),
				trimStart: sec(0),
				trimEnd: sec(0),
				params: {},
			} as never,
		];

		const asset: MediaAsset = { id: "m-vid", file: vid, name: vid.name, type: "video" };
		spyOn(storageService, "loadProject").mockResolvedValue({
			project: storageService.deserializeProject({ serializedProject: project }),
		});
		spyOn(storageService, "listProjectMediaMetadata").mockResolvedValue([{ id: asset.id, name: asset.name, type: asset.type, size: vid.size, lastModified: vid.lastModified }]);
		spyOn(storageService, "loadSelectedMediaAssets").mockResolvedValue([asset]);

		// Export to .gaziyav
		const blob = await projectFileBlob("proj-1");
		const decoded = await decode(blob);
		expect(decoded.header.media).toHaveLength(1);
		expect(decoded.header.media[0].meta.id).toBe("m-vid");

		// Reimport into clean storage
		const { saveMedia, saveProject } = stubImportStorage();
		const importedId = await importProjectFile(blob);
		expect(importedId).toBeTruthy();
		expect(saveMedia).toHaveBeenCalledTimes(1);
		expect(saveProject).toHaveBeenCalledTimes(1);

		const saved = saveProject.mock.calls[0][0].serialized;
		const mainEls = saved.scenes[0].tracks.main.elements;
		expect(mainEls).toHaveLength(3);
		expect(mainEls[0].startTime).toBe(sec(0));
		expect(mainEls[0].duration).toBe(sec(1));
		expect(isGapClip(mainEls[1])).toBe(true);
		expect(isValidIntentionalGapClip(mainEls[1], "main")).toBe(true);
		expect(mainEls[1].startTime).toBe(sec(1));
		expect(mainEls[1].duration).toBe(sec(1));
		expect(mainEls[1].params.gapVersion).toBe(GAP_DISCRIMINATOR_VERSION);
		expect(mainEls[2].startTime).toBe(sec(2));
		expect(mainEls[2].duration).toBe(sec(1));

		// No offline placeholders for the intentional gap
		const offline = offlineClips({ tracks: saved.scenes[0].tracks as never, assets: [asset] });
		expect(offline).toEqual([]);
	});

	test("blocks export of an ordinary hidden image with missing media and rejects spoofed gap flags", async () => {
		const project = makeBaseProject();
		project.scenes[0].tracks.main.elements = [
			{
				id: "missing-still",
				type: "image",
				mediaId: "missing-id",
				name: "HeroStill.png",
				hidden: true,
				startTime: sec(0),
				duration: sec(1),
				trimStart: sec(0),
				trimEnd: sec(0),
				params: {},
			} as never,
		];
		expect(() => portableProject(project, [])).toThrow("HeroStill.png");

		// Spoofed visible asset trying to bypass media validation with params.gap: true
		const visibleSpoof = makeBaseProject();
		visibleSpoof.scenes[0].tracks.main.elements = [
			{
				id: "spoof-visible",
				type: "image",
				mediaId: "",
				name: "Spoof",
				hidden: false,
				startTime: sec(0),
				duration: sec(1),
				trimStart: sec(0),
				trimEnd: sec(0),
				params: { gap: true },
			} as never,
		];
		expect(() => portableProject(visibleSpoof, [])).toThrow(ProjectArchiveValidationError);

		// Spoofed gap on overlay track
		const overlaySpoof = makeBaseProject();
		overlaySpoof.scenes[0].tracks.overlay.push({
			id: "t-ov",
			name: "Overlay",
			type: "video",
			muted: false,
			hidden: false,
			elements: [makeGapClip({ start: sec(0), duration: sec(1) })],
		} as never);
		expect(() => portableProject(overlaySpoof, [])).toThrow(ProjectArchiveValidationError);

		// Spoofed gap carrying a real mediaId
		const mediaIdSpoof = makeBaseProject();
		mediaIdSpoof.scenes[0].tracks.main.elements = [
			{
				...makeGapClip({ start: sec(0), duration: sec(1) }),
				mediaId: "non-empty-id",
			} as never,
		];
		expect(() => portableProject(mediaIdSpoof, [])).toThrow(ProjectArchiveValidationError);
	});

	test("lift/extract when all tracks are locked makes no content changes and pushes zero history entries", () => {
		const editor = EditorCore.getInstance();
		const proj = makeBaseProject();
		proj.scenes[0].tracks.main.locked = true;
		proj.scenes[0].tracks.main.elements = [
			{
				id: "c1",
				type: "video",
				mediaId: "m1",
				name: "Shot",
				startTime: sec(0),
				duration: sec(4),
				trimStart: sec(0),
				trimEnd: sec(0),
				params: {},
			} as never,
		];
		const deserialized = storageService.deserializeProject({ serializedProject: proj });
		editor.project.setActiveProject({ project: deserialized });
		editor.scenes.initializeScenes({ scenes: deserialized.scenes, currentSceneId: deserialized.currentSceneId });
		editor.command.clear();

		expect(liftOrExtractRange({ editor, range: { start: sec(1), end: sec(2) }, closeGap: false })).toBe(false);
		expect(liftOrExtractRange({ editor, range: { start: sec(1), end: sec(2) }, closeGap: true })).toBe(false);
		expect(editor.command.depth()).toBe(0);
		expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
		editor.project.closeProject();
	});
});

describe("DATA-06: validate timeline identity and geometry at archive boundary", () => {
	test("rejects duplicate clip IDs, negative durations, incompatible media, broken active scene, and invalid nested scenes with zero writes", async () => {
		const vid = await sampleVideo("clip-1.mp4");
		const aud = await sampleAudio();
		const vidEntry = makeMediaEntry("m-vid", vid, "video");
		const audEntry = makeMediaEntry("m-aud", aud, "audio");

		const runImport = async (mutate: (p: SerializedProject) => void, media = [vidEntry, audEntry], files = [vid, aud]) => {
			const { saveMedia, saveProject } = stubImportStorage();
			const p = makeBaseProject();
			mutate(p);
			const packed = encode({ project: p, media }, files);
			let caught: unknown;
			try {
				await importProjectFile(packed);
			} catch (err) {
				caught = err;
			}
			expect(caught).toBeInstanceOf(ProjectArchiveValidationError);
			expect(saveMedia).not.toHaveBeenCalled();
			expect(saveProject).not.toHaveBeenCalled();
			return caught as ProjectArchiveValidationError;
		};

		// 1. Duplicate clip ID within one track
		const dupErr = await runImport((p) => {
			p.scenes[0].tracks.main.elements = [
				{ id: "dup", type: "video", mediaId: "m-vid", name: "A", startTime: sec(0), duration: sec(1), trimStart: 0, trimEnd: 0, params: {} } as never,
				{ id: "dup", type: "video", mediaId: "m-vid", name: "B", startTime: sec(1), duration: sec(1), trimStart: 0, trimEnd: 0, params: {} } as never,
			];
		});
		expect(dupErr.location).toEqual({ sceneId: "main-scene", trackId: "t-main", clipId: "dup" });

		// 2. Negative duration (-1 tick)
		const negErr = await runImport((p) => {
			p.scenes[0].tracks.main.elements = [
				{ id: "neg", type: "video", mediaId: "m-vid", name: "Neg", startTime: sec(0), duration: -1, trimStart: 0, trimEnd: 0, params: {} } as never,
			];
		});
		expect(negErr.location).toEqual({ sceneId: "main-scene", trackId: "t-main", clipId: "neg" });

		// 3. Incompatible referenced asset (video clip referencing audio-only asset)
		const badRefErr = await runImport((p) => {
			p.scenes[0].tracks.main.elements = [
				{ id: "v-aud", type: "video", mediaId: "m-aud", name: "WrongKind", startTime: sec(0), duration: sec(1), trimStart: 0, trimEnd: 0, params: {} } as never,
			];
		});
		expect(badRefErr.location).toEqual({ sceneId: "main-scene", trackId: "t-main", clipId: "v-aud" });

		// 4. Broken active scene reference
		const badSceneErr = await runImport((p) => {
			p.currentSceneId = "non-existent-scene";
		});
		expect(badSceneErr.location?.sceneId).toBe("non-existent-scene");

		// 5. Missing nested scene reference
		const badNestedErr = await runImport((p) => {
			p.scenes[0].tracks.main.elements = [
				{
					id: "comp-1",
					type: "graphic",
					definitionId: "composition",
					name: "Compound",
					startTime: sec(0),
					duration: sec(1),
					trimStart: 0,
					trimEnd: 0,
					params: { sceneId: "ghost-nested", compound: true },
				} as never,
			];
		});
		expect(badNestedErr.location).toEqual({ sceneId: "main-scene", trackId: "t-main", clipId: "comp-1" });

		// 6. Cyclic nested scene references (A -> B -> A)
		const cycleErr = await runImport((p) => {
			p.scenes.push({
				id: "nested-scene",
				name: "Compound",
				isMain: false,
				nested: true,
				createdAt: FIXTURE_ISO,
				updatedAt: FIXTURE_ISO,
				bookmarks: [],
				tracks: {
					main: {
						id: "t-nested-main",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: [
							{
								id: "back-ref",
								type: "graphic",
								definitionId: "composition",
								name: "Back",
								startTime: sec(0),
								duration: sec(1),
								trimStart: 0,
								trimEnd: 0,
								params: { sceneId: "main-scene", compound: true },
							} as never,
						],
					},
					overlay: [],
					audio: [],
				},
			} as never);
			p.scenes[0].tracks.main.elements = [
				{
					id: "fwd-ref",
					type: "graphic",
					definitionId: "composition",
					name: "Fwd",
					startTime: sec(0),
					duration: sec(1),
					trimStart: 0,
					trimEnd: 0,
					params: { sceneId: "nested-scene", compound: true },
				} as never,
			];
		});
		expect(cycleErr.location?.sceneId).toBeTruthy();

		// 7. Incompatible element/track lane (audio element on video track)
		const laneErr = await runImport((p) => {
			p.scenes[0].tracks.main.elements = [
				{ id: "aud-on-vid", type: "audio", sourceType: "upload", mediaId: "m-aud", name: "Audio", startTime: sec(0), duration: sec(1), trimStart: 0, trimEnd: 0, params: {} } as never,
			];
		});
		expect(laneErr.location).toEqual({ sceneId: "main-scene", trackId: "t-main", clipId: "aud-on-vid" });
	});

	test("allows legal extracted audio from video asset and valid nested scene", async () => {
		const vid = await sampleVideo("clip-1.mp4");
		const vidEntry = makeMediaEntry("m-vid", vid, "video");
		const p = makeBaseProject();
		p.scenes.push({
			id: "nested-ok",
			name: "Compound 1",
			isMain: false,
			nested: true,
			createdAt: FIXTURE_ISO,
			updatedAt: FIXTURE_ISO,
			bookmarks: [],
			tracks: {
				main: {
					id: "t-n-main",
					name: "Main",
					type: "video",
					muted: false,
					hidden: false,
					elements: [
						{ id: "inner-v", type: "video", mediaId: "m-vid", name: "Inner", startTime: sec(0), duration: sec(1), trimStart: 0, trimEnd: 0, params: {} } as never,
					],
				},
				overlay: [],
				audio: [],
			},
		} as never);
		p.scenes[0].tracks.main.elements = [
			{
				id: "comp-ok",
				type: "graphic",
				definitionId: "composition",
				name: "Compound",
				startTime: sec(0),
				duration: sec(1),
				trimStart: 0,
				trimEnd: 0,
				params: { sceneId: "nested-ok", compound: true },
			} as never,
		];
		p.scenes[0].tracks.audio.push({
			id: "t-aud",
			name: "Audio",
			type: "audio",
			muted: false,
			elements: [
				{
					id: "extracted-aud",
					type: "audio",
					sourceType: "upload",
					mediaId: "m-vid",
					detachedFrom: "inner-v",
					name: "Detached Audio",
					startTime: sec(0),
					duration: sec(1),
					trimStart: 0,
					trimEnd: 0,
					params: {},
				} as never,
			],
		} as never);

		const { saveMedia, saveProject } = stubImportStorage();
		const id = await importProjectFile(encode({ project: p, media: [vidEntry] }, [vid]));
		expect(id).toBeTruthy();
		expect(saveMedia).toHaveBeenCalledTimes(1);
		expect(saveProject).toHaveBeenCalledTimes(1);
	});

	test("isOpenableProject rejects negative durations and duplicate element IDs in a track", () => {
		const p = makeBaseProject();
		p.scenes[0].tracks.main.elements = [
			{ id: "a", type: "video", startTime: 0, duration: -1 } as never,
		];
		expect(isOpenableProject(p)).toBe(false);

		const dup = makeBaseProject();
		dup.scenes[0].tracks.main.elements = [
			{ id: "same", type: "video", startTime: 0, duration: 100 } as never,
			{ id: "same", type: "video", startTime: 100, duration: 100 } as never,
		];
		expect(isOpenableProject(dup)).toBe(false);
	});
});

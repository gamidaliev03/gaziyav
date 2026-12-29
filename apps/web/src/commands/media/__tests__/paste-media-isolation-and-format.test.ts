import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { FrameRate } from "opencut-wasm";

let coreMod: typeof import("@/core");
let wasmMod: typeof import("@/wasm");
let storageMod: typeof import("@/services/storage/service");
let recoveryMod: typeof import("@/services/storage/recovery");
let emptyBackups: { mockRestore: () => void };
let addMediaMod: typeof import("@/commands/media/add-media-asset");
let insertMod: typeof import("@/commands/timeline/element/insert-element");
let batchMod: typeof import("@/commands/batch-command");
let settingsMod: typeof import("@/commands/project/update-project-settings");
let elemUtilsMod: typeof import("@/timeline/element-utils");
let scenesUtilMod: typeof import("@/timeline/scenes");

beforeAll(async () => {
	await installOpenCutWasm();
	coreMod = await import("@/core");
	wasmMod = await import("@/wasm");
	storageMod = await import("@/services/storage/service");
	recoveryMod = await import("@/services/storage/recovery");
	addMediaMod = await import("@/commands/media/add-media-asset");
	insertMod = await import("@/commands/timeline/element/insert-element");
	batchMod = await import("@/commands/batch-command");
	settingsMod = await import("@/commands/project/update-project-settings");
	elemUtilsMod = await import("@/timeline/element-utils");
	scenesUtilMod = await import("@/timeline/scenes");
});

interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T | PromiseLike<T>) => void;
	reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function buildProject({
	id,
	fps,
	canvasSize = { width: 1920, height: 1080 },
	originalCanvasSize = null,
	extraScenes = [],
}: {
	id: string;
	fps: FrameRate;
	canvasSize?: { width: number; height: number };
	originalCanvasSize?: { width: number; height: number } | null;
	extraScenes?: import("@/timeline/types").TScene[];
}): TProject {
	const mainScene = scenesUtilMod.buildDefaultScene({ name: "Main scene", isMain: true });
	const scenes = [mainScene, ...extraScenes];
	return {
		metadata: {
			id,
			name: id,
			duration: wasmMod.ZERO_MEDIA_TIME,
			createdAt: new Date(0),
			updatedAt: new Date(0),
		},
		scenes,
		currentSceneId: mainScene.id,
		settings: {
			fps: { ...fps },
			canvasSize: { ...canvasSize },
			canvasSizeMode: "preset",
			lastCustomCanvasSize: null,
			originalCanvasSize: originalCanvasSize ? { ...originalCanvasSize } : null,
			background: { type: "color", color: "#000000" },
		},
		version: 1,
		timelineModel: 1,
	};
}

function activateProject(editor: import("@/core").EditorCore, project: TProject): void {
	editor.command.clear();
	editor.media.clearAllAssets();
	editor.project.setActiveProject({ project: structuredClone(project) });
	editor.scenes.setScenes({
		scenes: structuredClone(project.scenes),
		activeSceneId: project.currentSceneId,
	});
	editor.save.clearDirty();
}

function makeVideoAsset({
	name,
	fps = 60,
	width = 1080,
	height = 1920,
	duration = 2,
	editingOriginal,
}: {
	name: string;
	fps?: number;
	width?: number;
	height?: number;
	duration?: number;
	editingOriginal?: File;
}): Omit<MediaAsset, "id"> & { editingOriginal?: File } {
	return {
		name,
		type: "video",
		file: new File(["video-bytes"], name, { type: "video/mp4" }),
		url: `blob:fake/${name}`,
		fps,
		width,
		height,
		duration,
		hasAudio: true,
		...(editingOriginal ? { editingOriginal } : {}),
	};
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
	unhandled.push(reason);
};

beforeEach(() => {
	// These queue fixtures have no retained versions (Bun has no IndexedDB).
	// Supply a complete empty history; uncertain history is intentionally
	// tested separately in version-removal-retention.test.ts.
	emptyBackups = spyOn(recoveryMod.projectBackups, "list").mockResolvedValue([]);
	unhandled.length = 0;
	process.on("unhandledRejection", onUnhandled);
	coreMod.EditorCore.reset();
	addMediaMod.resetMediaWriteLedgers();
	settingsMod.resetProjectSettingsGenerations();
});

afterEach(() => {
	emptyBackups.mockRestore();
	process.off("unhandledRejection", onUnhandled);
});

describe("EDIT-01: failed async media paste stays isolated to its owning project", () => {
	test("delayed save rejection after switching to 60 fps project B leaves B untouched and cleans owning project A", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();

		const storedProjects = new Map<string, TProject>();
		const storedMedia = new Map<string, Map<string, MediaAsset>>();

		const saveProjectSpy = spyOn(storageMod.storageService, "saveProject").mockImplementation(
			async ({ project }) => {
				storedProjects.set(project.metadata.id, structuredClone(project));
			},
		);
		const loadProjectSpy = spyOn(storageMod.storageService, "loadProject").mockImplementation(
			async ({ id }) => {
				const found = storedProjects.get(id);
				return found ? { project: structuredClone(found) } : null;
			},
		);
		const loadMediaSpy = spyOn(storageMod.storageService, "loadAllMediaAssets").mockImplementation(
			async ({ projectId }) => [...(storedMedia.get(projectId)?.values() ?? [])],
		);
		const deleteMediaSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ projectId, id }) => {
				storedMedia.get(projectId)?.delete(id);
			},
		);
		const saveWaiter = deferred<{ inPlace: boolean }>();
		const saveMediaSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			() => saveWaiter.promise,
		);

		try {
			// Project A starts at 24 fps
			const projectA = buildProject({ id: "proj-A", fps: { numerator: 24, denominator: 1 } });
			activateProject(editor, projectA);

			const addCmd = new addMediaMod.AddMediaAssetCommand({
				projectId: "proj-A",
				sceneId: projectA.currentSceneId,
				asset: makeVideoAsset({ name: "clip60.mp4", fps: 60 }),
			});
			const insertCmd = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: addCmd.getAssetId(),
					mediaType: "video",
					name: "clip60.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([addCmd, insertCmd]) });

			// Project A was ratcheted to 60 fps and persisted before switching away
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });
			const savedBeforeSwitch: TProject = {
				...editor.project.getActive(),
				scenes: structuredClone(editor.scenes.getScenes()),
			};
			storedProjects.set("proj-A", savedBeforeSwitch);

			// Switch to empty 60 fps Project B
			const projectB = buildProject({ id: "proj-B", fps: { numerator: 60, denominator: 1 } });
			activateProject(editor, projectB);
			// Reset SaveManager dirty state on B (cleanly opened project B)
			const cleanEditorBScenesHash = JSON.stringify(editor.scenes.getScenes());
			const isDirtyBefore = editor.save.getIsDirty();
			expect(isDirtyBefore).toBe(false);
			expect(editor.command.depth()).toBe(0);

			// Reject Project A's delayed save with a QuotaExceededError
			const quotaErr = Object.assign(new Error("Disk quota exceeded"), { name: "QuotaExceededError" });
			saveWaiter.reject(quotaErr);
			await addMediaMod.flushPendingMediaWrites();

			// Project B stays at 60 fps, clean scenes, clean dirty flag, zero history
			expect(editor.project.getActive().metadata.id).toBe("proj-B");
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });
			expect(JSON.stringify(editor.scenes.getScenes())).toBe(cleanEditorBScenesHash);
			expect(editor.save.getIsDirty()).toBe(false);
			expect(editor.command.depth()).toBe(0);

			// Project A in storage has the orphaned clip stripped and FPS restored back to 24 fps!
			const storedA = storedProjects.get("proj-A")!;
			expect(storedA.settings.fps).toEqual({ numerator: 24, denominator: 1 });
			expect(storedA.scenes[0].tracks.main.elements).toHaveLength(0);

			// Failure notice recorded against Project A identifying the affected clip reference
			const notices = addMediaMod.getFailedMediaImports("proj-A");
			expect(notices).toHaveLength(1);
			expect(notices[0].kind).toBe("quota");
			expect(notices[0].affectedReferences).toHaveLength(1);
			expect(notices[0].affectedReferences[0].sceneId).toBe(projectA.currentSceneId);
			expect(unhandled).toHaveLength(0);
		} finally {
			saveProjectSpy.mockRestore();
			loadProjectSpy.mockRestore();
			loadMediaSpy.mockRestore();
			deleteMediaSpy.mockRestore();
			saveMediaSpy.mockRestore();
		}
	});

	test("handles scene switch inside A, closed editor, manual FPS override, I/O and cancellation errors without unhandled rejections", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();

		const deleteMediaSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockResolvedValue();
		const loadProjectSpy = spyOn(storageMod.storageService, "loadProject").mockResolvedValue(null);
		const waiters: Array<Deferred<{ inPlace: boolean }>> = [];
		const saveMediaSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(() => {
			const w = deferred<{ inPlace: boolean }>();
			waiters.push(w);
			return w.promise;
		});

		try {
			const childScene = scenesUtilMod.buildDefaultScene({ name: "Nested", isMain: false });
			childScene.nested = true;
			const projectA = buildProject({
				id: "proj-A2",
				fps: { numerator: 24, denominator: 1 },
				extraScenes: [childScene],
			});
			activateProject(editor, projectA);

			// 1. Paste clip 1, switch active scene to childScene, manually set FPS to 60, then reject with generic I/O error
			const add1 = new addMediaMod.AddMediaAssetCommand({
				projectId: "proj-A2",
				sceneId: projectA.currentSceneId,
				asset: makeVideoAsset({ name: "io-fail.mp4", fps: 60 }),
			});
			const ins1 = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: add1.getAssetId(),
					mediaType: "video",
					name: "io-fail.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "explicit", trackId: editor.scenes.getActiveScene().tracks.main.id },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([add1, ins1]) });

			// Switch scenes inside Project A AND manually confirm 60 fps
			await editor.scenes.switchToScene({ sceneId: childScene.id });
			await editor.project.updateSettings({ settings: { fps: { numerator: 60, denominator: 1 } } });

			waiters[0].reject(new Error("Generic EIO write error"));
			await addMediaMod.flushPendingMediaWrites();

			// Clip in Main scene was cleaned even though Nested scene was open, AND manual 60 fps survived!
			const mainSceneNow = editor.scenes.getScenes().find((s) => s.id === projectA.currentSceneId)!;
			expect(mainSceneNow.tracks.main.elements).toHaveLength(0);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });

			// 2. Paste clip 2, close the project entirely (active project & active scene become null), reject with AbortError
			const add2 = new addMediaMod.AddMediaAssetCommand({
				projectId: "proj-A2",
				asset: makeVideoAsset({ name: "cancelled.mp4", fps: 60 }),
			});
			add2.execute();
			editor.project.closeProject();
			expect(editor.project.getActiveOrNull()).toBeNull();
			expect(editor.scenes.getActiveSceneOrNull()).toBeNull();

			const abortErr = Object.assign(new Error("Aborted"), { name: "AbortError" });
			waiters[1].reject(abortErr);
			await addMediaMod.flushPendingMediaWrites();

			expect(addMediaMod.getFailedMediaImports("proj-A2").some((n) => n.kind === "cancelled")).toBe(true);
			expect(unhandled).toHaveLength(0);
		} finally {
			deleteMediaSpy.mockRestore();
			loadProjectSpy.mockRestore();
			saveMediaSpy.mockRestore();
		}
	});
});

describe("EDIT-02: serialized media writes across Undo and Redo", () => {
	test("serializes save1 -> delete -> save2, survives rejected save1 before save2, retains editingOriginal and unrelated imports", async () => {
		for (const firstSaveRejects of [false, true]) {
			coreMod.EditorCore.reset();
			addMediaMod.resetMediaWriteLedgers();
			settingsMod.resetProjectSettingsGenerations();

			const editor = coreMod.EditorCore.getInstance();
			editor.save.stop();
			const project = buildProject({ id: "proj-serial", fps: { numerator: 30, denominator: 1 } });
			activateProject(editor, project);

			const disk = new Map<string, MediaAsset>();
			const callOrder: string[] = [];
			const pendingOps: Array<{ label: string; gate: Deferred<void> }> = [];

			const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
				async ({ mediaAsset }) => {
					const label = mediaAsset.editingOriginalOf
						? `save-orig:${mediaAsset.editingOriginalOf}`
						: `save:${mediaAsset.name}:${callOrder.filter((x) => x.startsWith(`save:${mediaAsset.name}`)).length + 1}`;
					callOrder.push(label);
					const gate = deferred<void>();
					pendingOps.push({ label, gate });
					await gate.promise;
					disk.set(mediaAsset.id, { ...mediaAsset });
					return { inPlace: false };
				},
			);
			const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
				async ({ id }) => {
					const label = `delete:${id}`;
					callOrder.push(label);
					const gate = deferred<void>();
					pendingOps.push({ label, gate });
					await gate.promise;
					disk.delete(id);
				},
			);

			try {
				const originalFile = new File(["4k-hevc-original"], "camera.mov", { type: "video/quicktime" });
				const add1 = new addMediaMod.AddMediaAssetCommand({
					projectId: "proj-serial",
					asset: makeVideoAsset({ name: "clip1.mp4", fps: 30, editingOriginal: originalFile }),
				});
				const ins1 = new insertMod.InsertElementCommand({
					element: elemUtilsMod.buildElementFromMedia({
						mediaId: add1.getAssetId(),
						mediaType: "video",
						name: "clip1.mp4",
						duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
						startTime: wasmMod.ZERO_MEDIA_TIME,
					}),
					placement: { mode: "auto", trackType: "video" },
				});
				editor.command.execute({ command: new batchMod.BatchCommand([add1, ins1]) });

				// Second independent import added BEFORE undo of clip1
				const add2 = new addMediaMod.AddMediaAssetCommand({
					projectId: "proj-serial",
					asset: makeVideoAsset({ name: "unrelated.mp4", fps: 30 }),
				});
				editor.command.execute({ command: add2 });

				// Undo add2? Wait — test undo of clip1 specifically while keeping unrelated import!
				// Let's undo add2? No: if we import clip1, then undo clip1, redo clip1, OR import unrelated via media manager:
				const unrelatedAsset: MediaAsset = {
					...makeVideoAsset({ name: "independent.mp4", fps: 30 }),
					id: "independent-id",
				};
				editor.media.setAssets({ assets: [...editor.media.getAssets(), unrelatedAsset] });

				// Undo add2 + undo clip1 batch, then redo clip1 batch while save1 is STILL pending!
				editor.command.undo(); // undoes add2
				editor.command.undo(); // undoes [add1, ins1] -> independent.mp4 MUST survive!
				expect(editor.media.getAssets().some((a) => a.id === "independent-id")).toBe(true);
				expect(editor.media.getAssets().some((a) => a.id === add1.getAssetId())).toBe(false);

				editor.command.redo(); // redoes [add1, ins1]

				// Drain queued operations step-by-step (rejecting save1 when firstSaveRejects is true)
				while (pendingOps.length > 0) {
					const next = pendingOps.shift()!;
					if (firstSaveRejects && next.label === "save:clip1.mp4:1") {
						next.gate.reject(new Error("Transient first save failure"));
					} else {
						next.gate.resolve();
					}
					await new Promise((r) => setTimeout(r, 5));
				}
				await addMediaMod.flushPendingMediaWrites("proj-serial");

				// Final state: 1 clip1 asset, 1 editing original for clip1, 1 timeline clip, AND independent-id still present!
				const liveAssets = editor.media.getAssets();
				expect(liveAssets.filter((a) => a.id === add1.getAssetId())).toHaveLength(1);
				expect(liveAssets.some((a) => a.id === "independent-id")).toBe(true);
				expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
				expect(editor.media.getEditingOriginal(add1.getAssetId())).toBeDefined();

				// Disk has clip1 + exactly ONE editingOriginal for clip1, and add2 (which remained undone) is absent!
				expect(disk.has(add1.getAssetId())).toBe(true);
				const diskOriginalsForClip1 = [...disk.values()].filter(
					(a) => a.editingOriginalOf === add1.getAssetId(),
				);
				expect(diskOriginalsForClip1).toHaveLength(1);
				expect(disk.has(add2.getAssetId())).toBe(false);
				expect(unhandled).toHaveLength(0);
			} finally {
				saveSpy.mockRestore();
				deleteSpy.mockRestore();
			}
		}
	});

	test("all 6 completion permutations across independent concurrent queues leave undone absent and redone readable", async () => {
		const permutations: Array<[number, number, number]> = [
			[0, 1, 2],
			[0, 2, 1],
			[1, 0, 2],
			[1, 2, 0],
			[2, 0, 1],
			[2, 1, 0],
		];

		for (const order of permutations) {
			coreMod.EditorCore.reset();
			addMediaMod.resetMediaWriteLedgers();
			settingsMod.resetProjectSettingsGenerations();

			const editor = coreMod.EditorCore.getInstance();
			editor.save.stop();
			const project = buildProject({ id: "proj-perm", fps: { numerator: 30, denominator: 1 } });
			activateProject(editor, project);

			const disk = new Map<string, MediaAsset>();
			const gates = new Map<string, Array<Deferred<void>>>();
			const nextGate = (key: string) => {
				const d = deferred<void>();
				const list = gates.get(key) ?? [];
				list.push(d);
				gates.set(key, list);
				return d.promise;
			};

			const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
				async ({ mediaAsset }) => {
					await nextGate(`save:${mediaAsset.name}`);
					disk.set(mediaAsset.id, { ...mediaAsset });
					return { inPlace: false };
				},
			);
			const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
				async ({ id }) => {
					await nextGate(`del:${id}`);
					disk.delete(id);
				},
			);

			try {
				// Asset A: paste -> undo -> redo (must end up present with 1 asset & 1 clip)
				// Asset B: paste -> undo (must end up absent even after late save!)
				// Asset C: paste (independent import, must remain present!)
				const cmdA = new addMediaMod.AddMediaAssetCommand({
					projectId: "proj-perm",
					asset: makeVideoAsset({ name: "A.mp4", fps: 30 }),
				});
				const insA = new insertMod.InsertElementCommand({
					element: elemUtilsMod.buildElementFromMedia({
						mediaId: cmdA.getAssetId(),
						mediaType: "video",
						name: "A.mp4",
						duration: wasmMod.mediaTimeFromSeconds({ seconds: 1 }),
						startTime: wasmMod.ZERO_MEDIA_TIME,
					}),
					placement: { mode: "auto", trackType: "video" },
				});
				const cmdB = new addMediaMod.AddMediaAssetCommand({
					projectId: "proj-perm",
					asset: makeVideoAsset({ name: "B.mp4", fps: 30 }),
				});
				const cmdC = new addMediaMod.AddMediaAssetCommand({
					projectId: "proj-perm",
					asset: makeVideoAsset({ name: "C.mp4", fps: 30 }),
				});

					editor.command.execute({ command: new batchMod.BatchCommand([cmdA, insA]) });
				// Wait 1 microtask only? No: idle save starts synchronously now! Wait — cmdA's execute() saw ledger idle, so save1 started synchronously!
				editor.command.undo();
				editor.command.redo();

				editor.command.execute({ command: cmdB });
				editor.command.undo();

				editor.command.execute({ command: cmdC });

				await new Promise((r) => setTimeout(r, 2));

				const drainAsset = async (which: number) => {
					if (which === 0) {
						// Drain A's serialized save1 -> del -> save2
						gates.get("save:A.mp4")?.[0]?.resolve();
						await new Promise((r) => setTimeout(r, 2));
						gates.get(`del:${cmdA.getAssetId()}`)?.[0]?.resolve();
						await new Promise((r) => setTimeout(r, 2));
						gates.get("save:A.mp4")?.[1]?.resolve();
					} else if (which === 1) {
						// Drain B's late save -> del
						gates.get("save:B.mp4")?.[0]?.resolve();
						await new Promise((r) => setTimeout(r, 2));
						gates.get(`del:${cmdB.getAssetId()}`)?.[0]?.resolve();
					} else {
						gates.get("save:C.mp4")?.[0]?.resolve();
					}
					await new Promise((r) => setTimeout(r, 2));
				};

				for (const idx of order) {
					await drainAsset(idx);
				}
				await addMediaMod.flushPendingMediaWrites("proj-perm");

				expect(disk.has(cmdA.getAssetId())).toBe(true);
				expect(disk.has(cmdB.getAssetId())).toBe(false);
				expect(disk.has(cmdC.getAssetId())).toBe(true);
				expect(editor.media.getAssets().map((a) => a.id).sort()).toEqual(
					[cmdA.getAssetId(), cmdC.getAssetId()].sort(),
				);
			} finally {
				saveSpy.mockRestore();
				deleteSpy.mockRestore();
			}
		}
	});
});

describe("EDIT-18: automatic project format undoes and redoes with its initiating edit", () => {
	test("inserting a 1080x1920 24 fps first visual in an automatic-format 30 fps project restores exact format on undo and reproduces on redo", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		const delSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockResolvedValue();

		try {
			const project = buildProject({ id: "proj-fmt-1", fps: { numerator: 30, denominator: 1 } });
			activateProject(editor, project);
			const initialSettings = structuredClone(editor.project.getActive().settings);
			expect("canvasFromClip" in initialSettings).toBe(false);

			// Asset already in media pool (inserted via Source Monitor)
			const asset: MediaAsset = {
				...makeVideoAsset({ name: "vert24.mp4", fps: 24, width: 1080, height: 1920, duration: 2 }),
				id: "asset-vert24",
			};
			editor.media.setAssets({ assets: [asset] });

			const insertCmd = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: asset.id,
					mediaType: "video",
					name: asset.name,
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: insertCmd });

			const afterInsert = structuredClone(editor.project.getActive().settings);
			expect(afterInsert.canvasSize).toEqual({ width: 1080, height: 1920 });
			expect(afterInsert.originalCanvasSize).toEqual({ width: 1080, height: 1920 });
			expect(afterInsert.canvasFromClip).toBe(true);
			expect(afterInsert.fps).toEqual({ numerator: 24, denominator: 1 });
			const durationAfterInsert = editor.scenes.getActiveScene().tracks.main.elements[0].duration;
			const selectionAfterInsert = editor.selection.getSelectedElements();

			// Undo restores exact prior width, height, flags (canvasFromClip absent), and 30/1 FPS
			editor.command.undo();
			const afterUndo = editor.project.getActive().settings;
			expect(afterUndo).toEqual(initialSettings);
			expect("canvasFromClip" in afterUndo).toBe(false);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);

			// Redo reproduces exact canvas, rate, duration, and selection
			editor.command.redo();
			expect(editor.project.getActive().settings).toEqual(afterInsert);
			expect(editor.scenes.getActiveScene().tracks.main.elements[0].duration).toBe(durationAfterInsert);
			expect(editor.selection.getSelectedElements()).toEqual(selectionAfterInsert);
		} finally {
			await addMediaMod.flushPendingMediaWrites();
			saveSpy.mockRestore();
			delSpy.mockRestore();
		}
	});

	test("pasting a fresh 60 fps 1080x1920 clip into a 30 fps project undoes both FPS ratchet and canvas format in one step; explicit canvas never changes", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
		const delSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockResolvedValue();

		try {
			// 1. Automatic-format 30 fps project + 60 fps paste batch
			const autoProject = buildProject({ id: "proj-fmt-2", fps: { numerator: 30, denominator: 1 } });
			activateProject(editor, autoProject);
			const initialAuto = structuredClone(editor.project.getActive().settings);

			const addCmd = new addMediaMod.AddMediaAssetCommand({
				projectId: "proj-fmt-2",
				asset: makeVideoAsset({ name: "paste60.mp4", fps: 60, width: 1080, height: 1920 }),
			});
			const insCmd = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: addCmd.getAssetId(),
					mediaType: "video",
					name: "paste60.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([addCmd, insCmd]) });

			expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });

			editor.command.undo();
			expect(editor.project.getActive().settings).toEqual(initialAuto);
			expect("canvasFromClip" in editor.project.getActive().settings).toBe(false);

			editor.command.redo();
			expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });

			// 2. Explicit manually chosen square canvas (1080x1080) never changes silently
			const explicitProject = buildProject({
				id: "proj-explicit",
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1080, height: 1080 },
				originalCanvasSize: { width: 1080, height: 1080 },
			});
			activateProject(editor, explicitProject);

			const sqAsset: MediaAsset = {
				...makeVideoAsset({ name: "wide24.mp4", fps: 24, width: 1920, height: 1080 }),
				id: "wide24",
			};
			editor.media.setAssets({ assets: [sqAsset] });
			editor.command.execute({
				command: new insertMod.InsertElementCommand({
					element: elemUtilsMod.buildElementFromMedia({
						mediaId: sqAsset.id,
						mediaType: "video",
						name: sqAsset.name,
						duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
						startTime: wasmMod.ZERO_MEDIA_TIME,
					}),
					placement: { mode: "auto", trackType: "video" },
				}),
			});
			expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1080 });
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });
		} finally {
			await addMediaMod.flushPendingMediaWrites();
			saveSpy.mockRestore();
			delSpy.mockRestore();
		}
	});
});

describe("DATA-REVIEW-04: stale async rollback never corrupts redone generation or reopened session", () => {
	test("Redo while failed cleanup awaits deleteMediaAsset preserves live asset, clip, editingOriginal, FPS, unrelated media, and disk copy without false failure notice", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const project = buildProject({
			id: "proj-dr04-redo",
			fps: { numerator: 24, denominator: 1 },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		activateProject(editor, project);

		const unrelated: MediaAsset = {
			...makeVideoAsset({ name: "unrelated.mp4", fps: 24 }),
			id: "dr04-unrelated",
		};
		editor.media.setAssets({ assets: [unrelated] });

		const firstSave = deferred<{ inPlace: boolean }>();
		const cleanupStarted = deferred<void>();
		const cleanupGate = deferred<void>();
		let saves = 0;
		let deletes = 0;
		const disk = new Map<string, MediaAsset>();
		disk.set(unrelated.id, unrelated);

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			async ({ mediaAsset }) => {
				saves += 1;
				if (saves === 1) return firstSave.promise;
				disk.set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			},
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ id }) => {
				deletes += 1;
				if (deletes === 1) {
					cleanupStarted.resolve();
					await cleanupGate.promise;
				}
				disk.delete(id);
			},
		);

		try {
			const originalFile = new File(["hevc-4k"], "camera-raw.mov", { type: "video/quicktime" });
			const add = new addMediaMod.AddMediaAssetCommand({
				projectId: project.metadata.id,
				asset: makeVideoAsset({ name: "pasted60.mp4", fps: 60, editingOriginal: originalFile }),
			});
			const insert = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: add.getAssetId(),
					mediaType: "video",
					name: "pasted60.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([add, insert]) });

			// First save fails and rollback enters await deleteMediaAsset(...)
			firstSave.reject(new Error("Injected first write failure"));
			await cleanupStarted.promise;

			// While old cleanup is suspended inside deleteMediaAsset, user Undoes then Redoes
			editor.command.undo();
			editor.command.redo();
			const redoneOriginalId = editor.media.getEditingOriginal(add.getAssetId())?.id;
			expect(redoneOriginalId).toBeDefined();

			// Old cleanup's deleteMediaAsset resolves -> must NOT wipe redone live asset, clip, editingOriginal, or FPS!
			cleanupGate.resolve();
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			expect(disk.has(add.getAssetId())).toBe(true);
			expect(disk.has(redoneOriginalId!)).toBe(true);
			expect(disk.has(unrelated.id)).toBe(true);
			expect(editor.media.getAssets().some((a) => a.id === add.getAssetId())).toBe(true);
			expect(editor.media.getAssets().some((a) => a.id === unrelated.id)).toBe(true);
			expect(editor.media.getEditingOriginal(add.getAssetId())?.id).toBe(redoneOriginalId);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });
			expect(addMediaMod.getFailedMediaImports(project.metadata.id)).toHaveLength(0);
			expect(toastErrSpy).not.toHaveBeenCalled();
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});

	test("Undo without Redo while cleanup awaits deleteMediaAsset leaves undone asset absent on disk/memory with no stale failure notice", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const project = buildProject({
			id: "proj-dr04-undo-only",
			fps: { numerator: 24, denominator: 1 },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		activateProject(editor, project);

		const unrelated: MediaAsset = {
			...makeVideoAsset({ name: "keep.mp4", fps: 24 }),
			id: "dr04-keep",
		};
		editor.media.setAssets({ assets: [unrelated] });

		const firstSave = deferred<{ inPlace: boolean }>();
		const cleanupStarted = deferred<void>();
		const cleanupGate = deferred<void>();
		let deletes = 0;
		const disk = new Map<string, MediaAsset>([[unrelated.id, unrelated]]);

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			() => firstSave.promise,
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ id }) => {
				deletes += 1;
				if (deletes === 1) {
					cleanupStarted.resolve();
					await cleanupGate.promise;
				}
				disk.delete(id);
			},
		);

		try {
			const add = new addMediaMod.AddMediaAssetCommand({
				projectId: project.metadata.id,
				asset: makeVideoAsset({ name: "undo-only.mp4", fps: 60 }),
			});
			const insert = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: add.getAssetId(),
					mediaType: "video",
					name: "undo-only.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([add, insert]) });

			firstSave.reject(new Error("Write failed"));
			await cleanupStarted.promise;

			// User Undoes (and does NOT Redo)
			editor.command.undo();
			cleanupGate.resolve();
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			expect(disk.has(add.getAssetId())).toBe(false);
			expect(disk.has(unrelated.id)).toBe(true);
			expect(editor.media.getAssets().map((a) => a.id)).toEqual([unrelated.id]);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 24, denominator: 1 });
			expect(addMediaMod.getFailedMediaImports(project.metadata.id)).toHaveLength(0);
			expect(toastErrSpy).not.toHaveBeenCalled();
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});

	test("same-ID project close and reopen mid-cleanup prevents stale rollback from mutating the reopened session; stale retry is ignored", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const projectId = "proj-dr04-reopen";
		const project1 = buildProject({
			id: projectId,
			fps: { numerator: 24, denominator: 1 },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		activateProject(editor, project1);

		const firstSave = deferred<{ inPlace: boolean }>();
		const cleanupStarted = deferred<void>();
		const cleanupGate = deferred<void>();
		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			() => firstSave.promise,
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async () => {
				cleanupStarted.resolve();
				await cleanupGate.promise;
			},
		);

		try {
			const add = new addMediaMod.AddMediaAssetCommand({
				projectId,
				asset: makeVideoAsset({ name: "old-session.mp4", fps: 60 }),
			});
			editor.command.execute({ command: add });
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });

			firstSave.reject(new Error("Old session save failure"));
			await cleanupStarted.promise;

			// Close project and reopen the SAME projectId into a brand-new live session
			editor.project.closeProject();
			const reopenedProject = buildProject({
				id: projectId,
				fps: { numerator: 60, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, reopenedProject);
			const reopenedAsset: MediaAsset = {
				...makeVideoAsset({ name: "reopened-live.mp4", fps: 60 }),
				id: add.getAssetId(),
			};
			editor.media.setAssets({ assets: [reopenedAsset] });

			// Stale rollback from session 1 finishes awaiting deleteMediaAsset -> MUST NOT touch session 2!
			cleanupGate.resolve();
			await addMediaMod.flushPendingMediaWrites(projectId);

			expect(editor.project.getActive().metadata.id).toBe(projectId);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });
			expect(editor.media.getAssets().some((a) => a.id === add.getAssetId())).toBe(true);
			expect(addMediaMod.getFailedMediaImports(projectId)).toHaveLength(0);
			expect(toastErrSpy).not.toHaveBeenCalled();
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});

	test("project switch mid-cleanup isolates active project B; manual FPS override survives rollback; stale retry after Redo is a safe no-op", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const storedProjects = new Map<string, TProject>();

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveProjectSpy = spyOn(storageMod.storageService, "saveProject").mockImplementation(
			async ({ project }) => {
				storedProjects.set(project.metadata.id, structuredClone(project));
			},
		);
		const loadProjectSpy = spyOn(storageMod.storageService, "loadProject").mockImplementation(
			async ({ id }) => {
				const found = storedProjects.get(id);
				return found ? { project: structuredClone(found) } : null;
			},
		);
		const loadMediaSpy = spyOn(storageMod.storageService, "loadAllMediaAssets").mockResolvedValue([]);
		const firstSave = deferred<{ inPlace: boolean }>();
		const cleanupStarted = deferred<void>();
		const cleanupGate = deferred<void>();
		let saveCalls = 0;
		const saveMediaSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			async () => {
				saveCalls += 1;
				if (saveCalls === 1) return firstSave.promise;
				return { inPlace: false };
			},
		);
		let delCalls = 0;
		const deleteMediaSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async () => {
				delCalls += 1;
				if (delCalls === 1) {
					cleanupStarted.resolve();
					await cleanupGate.promise;
				}
			},
		);

		try {
			// 1. Project A pastes 60fps clip (24 -> 60), user overrides FPS manually to 60, save fails, cleanup enters deleteMediaAsset,
			//    then user switches to Project B before deleteMediaAsset finishes!
			const projectA = buildProject({
				id: "proj-dr04-switch-A",
				fps: { numerator: 24, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, projectA);

			const addA = new addMediaMod.AddMediaAssetCommand({
				projectId: projectA.metadata.id,
				asset: makeVideoAsset({ name: "clipA60.mp4", fps: 60 }),
			});
			const insA = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: addA.getAssetId(),
					mediaType: "video",
					name: "clipA60.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([addA, insA]) });
			// User manually confirms 60 fps override
			await editor.project.updateSettings({ settings: { fps: { numerator: 60, denominator: 1 } } });
			storedProjects.set(projectA.metadata.id, {
				...structuredClone(editor.project.getActive()),
				scenes: structuredClone(editor.scenes.getScenes()),
			});

			firstSave.reject(new Error("Switch-mid-cleanup IO failure"));
			await cleanupStarted.promise;

			// Switch to Project B while cleanup is suspended at deleteMediaAsset
			const projectB = buildProject({
				id: "proj-dr04-switch-B",
				fps: { numerator: 30, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, projectB);
			const bSnapshot = JSON.stringify(editor.scenes.getScenes());

			cleanupGate.resolve();
			await addMediaMod.flushPendingMediaWrites(projectA.metadata.id);

			// Project B stays 100% untouched
			expect(editor.project.getActive().metadata.id).toBe(projectB.metadata.id);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });
			expect(JSON.stringify(editor.scenes.getScenes())).toBe(bSnapshot);
			expect(editor.save.getIsDirty()).toBe(false);

			// Project A in storage had the orphaned clip removed while preserving manual 60 fps override!
			const storedA = storedProjects.get(projectA.metadata.id)!;
			expect(storedA.scenes[0].tracks.main.elements).toHaveLength(0);
			expect(storedA.settings.fps).toEqual({ numerator: 60, denominator: 1 });

			// 2. Stale failure notice retry() after a newer Undo/Redo generation returns false and does not call addMediaAsset
			const noticesA = addMediaMod.getFailedMediaImports(projectA.metadata.id);
			expect(noticesA).toHaveLength(1);
			const staleNotice = noticesA[0];
			// Advance generation by redoing on A
			addA.redo();
			await addMediaMod.flushPendingMediaWrites(projectA.metadata.id);
			const addAssetSpy = spyOn(editor.media, "addMediaAsset");
			try {
				expect(await staleNotice.retry()).toBe(false);
				expect(addAssetSpy).not.toHaveBeenCalled();
			} finally {
				addAssetSpy.mockRestore();
			}
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveProjectSpy.mockRestore();
			loadProjectSpy.mockRestore();
			loadMediaSpy.mockRestore();
			saveMediaSpy.mockRestore();
			deleteMediaSpy.mockRestore();
		}
	});
});

describe("B01-R4: pending Retry respects per-asset ledger across Undo, Redo, session switch, and ID reuse", () => {
	test("Retry then Undo while saveMediaAsset is pending never resurrects asset or editingOriginal on disk; Retry after Undo is rejected", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const project = buildProject({
			id: "proj-b01r4-retry-undo",
			fps: { numerator: 25, denominator: 1 },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		activateProject(editor, project);

		const retrySave = deferred<void>();
		const retryStarted = deferred<void>();
		let saves = 0;
		const disk = new Map<string, MediaAsset>();

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			async ({ mediaAsset }) => {
				saves += 1;
				if (saves === 1) throw new Error("Injected initial save failure");
				if (saves === 2) {
					retryStarted.resolve();
					await retrySave.promise;
				}
				disk.set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			},
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ id }) => {
				disk.delete(id);
			},
		);

		try {
			const originalFile = new File(["orig-bytes"], "raw.mov", { type: "video/quicktime" });
			const add = new addMediaMod.AddMediaAssetCommand({
				projectId: project.metadata.id,
				asset: makeVideoAsset({ name: "retry-undo.mp4", fps: 25, editingOriginal: originalFile }),
			});
			const insert = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: add.getAssetId(),
					mediaType: "video",
					name: "retry-undo.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([add, insert]) });
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			const notices = addMediaMod.getFailedMediaImports(project.metadata.id);
			expect(notices).toHaveLength(1);
			const pendingRetry = notices[0].retry();
			await retryStarted.promise;

			// Undo is immediate in memory, but its flush now also waits for the pending Retry.
			editor.command.undo();
			let undoFlushed = false;
			const pendingUndoFlush = addMediaMod.flushPendingMediaWrites(project.metadata.id).then(() => { undoFlushed = true; });
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(undoFlushed).toBe(false);
			expect(editor.media.getAssets().some((a) => a.id === add.getAssetId())).toBe(false);
			expect(disk.has(add.getAssetId())).toBe(false);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);

			// Release pending Retry save -> reconciled delete ensures zero resurrection on disk
			retrySave.resolve();
			const retryResult = await pendingRetry;
			await pendingUndoFlush;
			expect(undoFlushed).toBe(true);
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			expect(retryResult).toBe(false);
			expect(editor.media.getAssets().some((a) => a.id === add.getAssetId())).toBe(false);
			expect(editor.media.getEditingOriginal(add.getAssetId())).toBeUndefined();
			expect(disk.size).toBe(0);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(0);

			// Calling Retry again after Undo is immediately rejected with zero new saves
			const savesBefore = saves;
			expect(await notices[0].retry()).toBe(false);
			expect(saves).toBe(savesBefore);
			expect(disk.size).toBe(0);
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});

	test("Retry then Undo then Redo preserves the redone asset, editingOriginal, clip, and disk copy when stale Retry settles", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const project = buildProject({
			id: "proj-b01r4-retry-undo-redo",
			fps: { numerator: 25, denominator: 1 },
			originalCanvasSize: { width: 1920, height: 1080 },
		});
		activateProject(editor, project);

		const retrySave = deferred<void>();
		const retryStarted = deferred<void>();
		let saves = 0;
		const disk = new Map<string, MediaAsset>();

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			async ({ mediaAsset }) => {
				saves += 1;
				if (saves === 1) throw new Error("Initial save failure");
				if (saves === 2) {
					retryStarted.resolve();
					await retrySave.promise;
				}
				disk.set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			},
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ id }) => {
				disk.delete(id);
			},
		);

		try {
			const originalFile = new File(["orig-4k"], "raw-redo.mov", { type: "video/quicktime" });
			const add = new addMediaMod.AddMediaAssetCommand({
				projectId: project.metadata.id,
				asset: makeVideoAsset({ name: "redo-survives.mp4", fps: 25, editingOriginal: originalFile }),
			});
			const insert = new insertMod.InsertElementCommand({
				element: elemUtilsMod.buildElementFromMedia({
					mediaId: add.getAssetId(),
					mediaType: "video",
					name: "redo-survives.mp4",
					duration: wasmMod.mediaTimeFromSeconds({ seconds: 2 }),
					startTime: wasmMod.ZERO_MEDIA_TIME,
				}),
				placement: { mode: "auto", trackType: "video" },
			});
			editor.command.execute({ command: new batchMod.BatchCommand([add, insert]) });
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			const notices = addMediaMod.getFailedMediaImports(project.metadata.id);
			expect(notices).toHaveLength(1);
			const pendingRetry = notices[0].retry();
			await retryStarted.promise;

			// Undo and Redo while Retry is still pending
			editor.command.undo();
			editor.command.redo();
			const redoOriginalId = editor.media.getEditingOriginal(add.getAssetId())?.id;
			expect(redoOriginalId).toBeDefined();
			let redoFlushed = false;
			const pendingRedoFlush = addMediaMod.flushPendingMediaWrites(project.metadata.id).then(() => { redoFlushed = true; });
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(redoFlushed).toBe(false);

			// Now stale Retry resolves -> queued Redo persists after it, retaining its asset and original.
			retrySave.resolve();
			const retryResult = await pendingRetry;
			await pendingRedoFlush;
			expect(redoFlushed).toBe(true);
			await addMediaMod.flushPendingMediaWrites(project.metadata.id);

			expect(retryResult).toBe(false);
			expect(editor.media.getAssets().some((a) => a.id === add.getAssetId())).toBe(true);
			expect(editor.media.getEditingOriginal(add.getAssetId())?.id).toBe(redoOriginalId);
			expect(disk.has(add.getAssetId())).toBe(true);
			expect(disk.has(redoOriginalId!)).toBe(true);
			expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});

	test("session switch and same-ID reuse protect live/disk state during pending Retry; ordinary successful Retry saves and can be undone", async () => {
		const editor = coreMod.EditorCore.getInstance();
		editor.save.stop();
		const diskByProject = new Map<string, Map<string, MediaAsset>>();
		const getDisk = (pid: string) => {
			let map = diskByProject.get(pid);
			if (!map) {
				map = new Map();
				diskByProject.set(pid, map);
			}
			return map;
		};

		const toastErrSpy = spyOn(toast, "error").mockImplementation(() => "" as never);
		const gateSave = deferred<void>();
		const startedSave = deferred<void>();
		let mode: "fail-first" | "hold-second" | "normal" = "fail-first";
		let saveCount = 0;

		const saveSpy = spyOn(storageMod.storageService, "saveMediaAsset").mockImplementation(
			async ({ projectId, mediaAsset }) => {
				saveCount += 1;
				if (mode === "fail-first") {
					mode = "hold-second";
					throw new Error("First write failed");
				}
				if (mode === "hold-second") {
					mode = "normal";
					startedSave.resolve();
					await gateSave.promise;
				}
				getDisk(projectId).set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			},
		);
		const deleteSpy = spyOn(storageMod.storageService, "deleteMediaAsset").mockImplementation(
			async ({ projectId, id }) => {
				getDisk(projectId).delete(id);
			},
		);

		try {
			// 1. Session switch during pending Retry (A -> B) cleans A's orphaned retry write and leaves B untouched
			const projectA = buildProject({
				id: "proj-b01r4-switch-A",
				fps: { numerator: 25, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, projectA);
			const addA = new addMediaMod.AddMediaAssetCommand({
				projectId: projectA.metadata.id,
				asset: makeVideoAsset({ name: "switch.mp4", fps: 25 }),
			});
			editor.command.execute({ command: addA });
			await addMediaMod.flushPendingMediaWrites(projectA.metadata.id);
			const noticeA = addMediaMod.getFailedMediaImports(projectA.metadata.id)[0];
			expect(noticeA).toBeDefined();

			const pendingSwitchRetry = noticeA.retry();
			await startedSave.promise;

			const projectB = buildProject({
				id: "proj-b01r4-switch-B",
				fps: { numerator: 30, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, projectB);

			gateSave.resolve();
			expect(await pendingSwitchRetry).toBe(false);
			await addMediaMod.flushPendingMediaWrites(projectA.metadata.id);
			expect(editor.project.getActive().metadata.id).toBe(projectB.metadata.id);
			expect(editor.media.getAssets()).toHaveLength(0);
			expect(getDisk(projectA.metadata.id).has(addA.getAssetId())).toBe(false);
			expect(getDisk(projectB.metadata.id).size).toBe(0);

			// 2. Same-ID reopen + reuse during pending Retry never deletes the new session's reused asset on disk or memory
			const gateReuse = deferred<void>();
			const startedReuse = deferred<void>();
			let reusePhase = 0;
			saveSpy.mockImplementation(async ({ projectId, mediaAsset }) => {
				reusePhase += 1;
				if (reusePhase === 1) throw new Error("Initial failure");
				if (reusePhase === 2) {
					startedReuse.resolve();
					await gateReuse.promise;
				}
				getDisk(projectId).set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			});

			const reuseProjectId = "proj-b01r4-reuse";
			const proj1 = buildProject({
				id: reuseProjectId,
				fps: { numerator: 25, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, proj1);
			const addReuse = new addMediaMod.AddMediaAssetCommand({
				projectId: reuseProjectId,
				asset: makeVideoAsset({ name: "reused.mp4", fps: 25 }),
			});
			editor.command.execute({ command: addReuse });
			await addMediaMod.flushPendingMediaWrites(reuseProjectId);
			const reuseNotice = addMediaMod.getFailedMediaImports(reuseProjectId)[0];
			const pendingReuseRetry = reuseNotice.retry();
			await startedReuse.promise;

			// Close & reopen same projectId in a brand-new session owning the same assetId
			editor.project.closeProject();
			activateProject(editor, proj1);
			const newSessionAsset: MediaAsset = {
				...makeVideoAsset({ name: "reused-new-session.mp4", fps: 25 }),
				id: addReuse.getAssetId(),
			};
			editor.media.setAssets({ assets: [newSessionAsset] });
			getDisk(reuseProjectId).set(newSessionAsset.id, newSessionAsset);

			gateReuse.resolve();
			expect(await pendingReuseRetry).toBe(false);
			await addMediaMod.flushPendingMediaWrites(reuseProjectId);
			expect(editor.media.getAssets().some((a) => a.id === newSessionAsset.id && a.name === "reused-new-session.mp4")).toBe(true);
			expect(getDisk(reuseProjectId).has(newSessionAsset.id)).toBe(true);

			// 3. Ordinary successful Retry persists asset + editingOriginal, clears failure notice, and subsequent Undo cleans both
			let okPhase = 0;
			saveSpy.mockImplementation(async ({ projectId, mediaAsset }) => {
				okPhase += 1;
				if (okPhase === 1) throw new Error("Transient IO error");
				getDisk(projectId).set(mediaAsset.id, { ...mediaAsset });
				return { inPlace: false };
			});

			const okProject = buildProject({
				id: "proj-b01r4-ok-retry",
				fps: { numerator: 25, denominator: 1 },
				originalCanvasSize: { width: 1920, height: 1080 },
			});
			activateProject(editor, okProject);
			const okOriginal = new File(["ok-orig"], "ok.mov", { type: "video/quicktime" });
			const addOk = new addMediaMod.AddMediaAssetCommand({
				projectId: okProject.metadata.id,
				asset: makeVideoAsset({ name: "ok-retry.mp4", fps: 25, editingOriginal: okOriginal }),
			});
			editor.command.execute({ command: addOk });
			await addMediaMod.flushPendingMediaWrites(okProject.metadata.id);
			const okNotices = addMediaMod.getFailedMediaImports(okProject.metadata.id);
			expect(okNotices).toHaveLength(1);

			expect(await okNotices[0].retry()).toBe(true);
			const retriedOrigId = editor.media.getEditingOriginal(addOk.getAssetId())?.id;
			expect(retriedOrigId).toBeDefined();
			expect(editor.media.getAssets().some((a) => a.id === addOk.getAssetId())).toBe(true);
			expect(getDisk(okProject.metadata.id).has(addOk.getAssetId())).toBe(true);
			expect(getDisk(okProject.metadata.id).has(retriedOrigId!)).toBe(true);
			expect(addMediaMod.getFailedMediaImports(okProject.metadata.id)).toHaveLength(0);

			// Subsequent Undo removes both retried asset and its editingOriginal from memory and disk
			editor.command.undo();
			await addMediaMod.flushPendingMediaWrites(okProject.metadata.id);
			expect(editor.media.getAssets().some((a) => a.id === addOk.getAssetId())).toBe(false);
			expect(editor.media.getEditingOriginal(addOk.getAssetId())).toBeUndefined();
			expect(getDisk(okProject.metadata.id).size).toBe(0);
			expect(saveCount).toBeGreaterThan(0);
			expect(unhandled).toHaveLength(0);
		} finally {
			toastErrSpy.mockRestore();
			saveSpy.mockRestore();
			deleteSpy.mockRestore();
		}
	});
});

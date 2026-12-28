import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { TScene } from "@/timeline";

beforeAll(installOpenCutWasm);

async function openProject(editor: EditorCore, id: string) {
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Synthetic", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 120, height: 90 } },
		version: 31,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return scene;
}

// Only the analyser is substituted: it returns known timestamps and never reads or uploads media.
// Resolve it after a normal project/scene change; check the real timeline, history and receipt.
async function source(kind: "video" | "image" = "video") {
	const { EditorCore } = await import("@/core");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTime, TICKS_PER_SECOND } = await import("@/wasm");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	await openProject(editor, "source");
	const file = new File([new Uint8Array([1])], kind === "image" ? "pixel.png" : "silent.mp4", { type: kind === "image" ? "image/png" : "video/mp4" });
	editor.media.setAssets({ assets: [{ id: "placeholder", file, type: kind, name: file.name, hasAudio: true }] });
	editor.timeline.insertElement({
		element: buildElementFromMedia({ mediaId: "placeholder", mediaType: kind, name: file.name,
			duration: mediaTime({ ticks: TICKS_PER_SECOND * 4 }), startTime: mediaTime({ ticks: 0 }) }),
		placement: { mode: "auto" },
	});
	const track = editor.scenes.getActiveScene().tracks.main;
	const target = { trackId: track.id, elementId: track.elements[0].id };
	return { editor, target };
}

async function fixture() {
	const { editor, target } = await source();
	const hear = await import("@/hear/client");
	const { markBeats } = await import("../beat-markers");
	expect(hear.findSounding(target.elementId)).not.toBeNull();
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const analysis = spyOn(hear, "mapClip").mockImplementation(async () => {
		started.resolve();
		await release.promise;
		return { bpm: 120, beats: [0.5, 1] } as Awaited<ReturnType<typeof hear.mapClip>>;
	});
	const run = markBeats(target);
	await started.promise;
	return { editor, target, async finish() { release.resolve(); try { await run; } finally { analysis.mockRestore(); } } };
}

test.each(["project", "scene", "delete"] as const)("late beat markers never land on a different or missing target (%s)", async (changed) => {
	const { editor, target, finish } = await fixture();
	if (changed === "project") {
		editor.project.closeProject();
		await openProject(editor, "destination");
	} else if (changed === "scene") {
		const { buildDefaultScene } = await import("@/timeline/scenes");
		const second = buildDefaultScene({ name: "Other", isMain: false });
		editor.scenes.setScenes({ scenes: [editor.scenes.getActiveScene(), second], activeSceneId: second.id });
	} else {
		editor.selection.setSelectedElements({ elements: [target] });
		const { deleteLiveSelection } = await import("@/actions/delete-selection");
		expect(deleteLiveSelection({ editor })).toBe(1);
	}
	const before = editor.command.getRevision();
	await finish();
	expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(0);
	expect(editor.command.getRevision()).toBe(before);
});

test("Beat markers Undo does not undo a newer edit that left the markers alone", async () => {
	const { editor, finish } = await fixture();
	await finish();
	expect(editor.scenes.getActiveScene().bookmarks).toHaveLength(2);
	const { toast } = await import("sonner");
	const notice = [...toast.getHistory()].reverse().find((t) => "title" in t && typeof t.title === "string" && t.title.includes("120 BPM"));
	if (!notice || !("action" in notice) || !notice.action || typeof notice.action !== "object" || !("onClick" in notice.action)) throw Error("Missing beat Undo");
	const { UpdateProjectSettingsCommand } = await import("@/commands/project/update-project-settings");
	editor.command.execute({ command: new UpdateProjectSettingsCommand({ canvasSize: { width: 220, height: 110 } }) });
	const revision = editor.command.getRevision();
	notice.action.onClick({} as never);
	expect(editor.command.getRevision()).toBe(revision);
	expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 220, height: 110 });
});

// A duplicate project can carry exactly the same scene and clip IDs (and source file).
// This deliberately makes an ID-only guard insufficient.
function switchToDuplicate(editor: EditorCore) {
	const original = editor.project.getActive();
	const scene = structuredClone(editor.scenes.getActiveScene()) as TScene;
	editor.project.setActiveProject({ project: {
		...original, metadata: { ...original.metadata, id: "duplicate" },
		scenes: [scene], currentSceneId: scene.id,
	} });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
}

test("Split scenes does not cut the identically numbered clip in the next project", async () => {
	const { editor, target } = await source();
	const api = await import("@/studio/client/api");
	const { splitScenes } = await import("../scenes");
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const upload = spyOn(api, "uploadOnce").mockResolvedValue({ fileId: "synthetic" } as Awaited<ReturnType<typeof api.uploadOnce>>);
	const syntheticFetch = Object.assign(async (url: Parameters<typeof fetch>[0]) => {
		if (String(url) !== "/api/assist/scenes") throw Error("Unexpected test request");
		return Response.json({ id: "local-fixture" });
	}, { preconnect() { throw Error("Unexpected test preconnect"); } });
	const request = spyOn(globalThis, "fetch").mockImplementation(syntheticFetch);
	const follow = spyOn(api, "followJob").mockImplementation(async () => {
		started.resolve();
		await release.promise;
		return { status: "done", result: { cuts: [1] } } as Awaited<ReturnType<typeof api.followJob>>;
	});
	try {
		const run = splitScenes(target);
		await started.promise;
		switchToDuplicate(editor);
		const rev = editor.command.getRevision();
		release.resolve();
		await run;
		expect(editor.command.getRevision()).toBe(rev);
		expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
	} finally {
		release.resolve(); follow.mockRestore(); request.mockRestore(); upload.mockRestore();
	}
});

test("Auto Color never writes the sampled image into a duplicate project", async () => {
	const { editor, target } = await source("image");
	const { autoColor } = await import("../auto-color");
	const { registerDefaultEffects } = await import("@/effects");
	registerDefaultEffects();
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const canvas = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	const bitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, value: class {
		getContext() { return { drawImage() {}, getImageData() { return { data: new Uint8ClampedArray(64 * 64 * 4).fill(128) }; } }; }
	} });
	Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async () => {
		started.resolve(); await release.promise; return { close() {} };
	} });
	try {
		const run = autoColor(target);
		await started.promise;
		switchToDuplicate(editor);
		const rev = editor.command.getRevision();
		release.resolve();
		await run;
		expect(editor.command.getRevision()).toBe(rev);
		const clip = editor.scenes.getActiveScene().tracks.main.elements[0];
		expect(clip.type === "image" ? clip.effects ?? [] : null).toEqual([]);
	} finally {
		release.resolve();
		if (canvas) Object.defineProperty(globalThis, "OffscreenCanvas", canvas); else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
		if (bitmap) Object.defineProperty(globalThis, "createImageBitmap", bitmap); else Reflect.deleteProperty(globalThis, "createImageBitmap");
	}
});

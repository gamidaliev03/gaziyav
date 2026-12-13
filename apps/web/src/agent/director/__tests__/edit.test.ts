import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
let core: typeof import("@/core");
let director: typeof import("../edit");
let tools: typeof import("@/agent/tools");
let invariants: typeof import("@/timeline/invariants");
let ticks: number;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	director = await import("../edit");
	tools = await import("@/agent/tools");
	invariants = await import("@/timeline/invariants");
	ticks = (await import("@/wasm")).TICKS_PER_SECOND;
	(await import("@/services/storage/service")).storageService.saveProject = async () => {};
});

function setup(liveMedia = false) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id: "a", name: "Demo", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const video = { type: "video" as const, name: "a.mp4", id: "f0a8f0b0-c113", duration: 45, width: 1920, height: 1080, file: new File(["x"], "a.mp4") };
	const assets: MediaAsset[] = [
		video,
		{ ...video, id: "f0c50231-b222", type: "image", name: "b.jpg", file: new File(["y"], "b.jpg") },
		{ type: "audio", id: "aa31989a", duration: 9.15, name: "song.wav", file: new File(["short"], "song.wav") },
		{ ...video, id: "hidden", ephemeral: true },
		{ ...video, id: "offline", file: new File([], "missing.mp4") },
	];
	if (liveMedia) editor.media.setAssets({ assets: assets.slice(0, 2) });
	else editor.media.getAssets = () => assets;
	const controller = new AbortController();
	return { editor, assets, scene, project, controller, signal: controller.signal };
}

describe("Local auto edit and chat", () => {
	test("preview is read-only, commit has one undo, redo restores exact clips, bounds and canvas", async () => {
		const { editor, signal, project } = setup();
		const draft = await director.prepareCut(editor, { brief: 'Рилс 15 сек под музыку, титр «Лето»', signal });
		expect(draft.byId.size).toBe(3);
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		expect(editor.command.canUndo()).toBe(false);
		const result = director.applyCut(editor, draft);
		const tracks = editor.scenes.getActiveScene().tracks;
		expect(result.seconds).toBe(15);
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
		expect(tracks.main.elements.length).toBeGreaterThan(2);
		expect(tracks.audio[0].elements[0].duration).toBeLessThanOrEqual(9.15 * ticks);
		expect(tracks.overlay[0].elements[0].name).toEqual("Лето");
		expect(invariants.checkTimelineInvariants({ tracks, magnet: true })).toEqual([]);
		expect(() => director.applyCut(editor, draft)).toThrow("stale");
		editor.command.undo();
		expect(editor.command.canUndo()).toBe(false);
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		expect(editor.project.getActive().settings.canvasSize).toEqual(project.settings.canvasSize);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(tracks);
	});
	test("project, files and abort are checked at the point of commit", async () => {
		for (const change of ["project", "file", "rename-file", "abort"]) {
			const { editor, assets, project, controller, signal } = setup();
			const draft = await director.prepareCut(editor, { brief: "12s", signal });
			if (change === "project") editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "b" } } });
			if (change === "file") assets[0] = { ...assets[0], file: new File(["x"], "new.mp4") };
			if (change === "rename-file") assets[0].file = new File(["replacement"], "new.mp4");
			if (change === "abort") controller.abort();
			expect(() => director.applyCut(editor, draft)).toThrow("stale");
			expect(editor.command.canUndo()).toBe(false);
		}
	});
	test("chat validates source ids and destination. Append keeps the existing aspect and clips", async () => {
		const { editor, signal } = setup();
		const run = (sources: string[], mode?: string, brief = "12s silent 9:16") => tools.runTool("rough_cut", JSON.stringify({ sources, mode, brief }), signal);
		expect((await run(["f0"])).ok).toBe(false);
		expect((await run(["offline"])).ok).toBe(false);
		expect((await run(["f0a8f0b0"])).ok).toBe(true);
		const before = editor.scenes.getActiveScene().tracks;
		expect(before.main.elements[0]).toMatchObject({ type: "video", isSourceAudioEnabled: false });
		expect((await run(["f0c50231"])).ok).toBe(false);
		expect((await run(["f0c50231"], "append", "4s 1:1")).ok).toBe(true);
		expect(Number(editor.timeline.getTotalDuration())).toBe(16 * ticks);
		expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
		expect(editor.scenes.getActiveScene().tracks.main).toEqual(before.main);
		expect((await run(["f0c50231"], "replace", "1:1 3s")).ok).toBe(true);
		expect(Number(editor.timeline.getTotalDuration())).toBe(3 * ticks);
		editor.command.undo();
		expect(Number(editor.timeline.getTotalDuration())).toBe(16 * ticks);
	});
	test("locked tracks cannot be replaced, appending preserves them, undo restores the previous state", async () => {
		const { editor, signal } = setup();
		const { toggleTrackLock } = await import("@/timeline/track-lock");
		director.applyCut(editor, await director.prepareCut(editor, { brief: "6s 9:16 music", signal }));
		const tracks = editor.scenes.getActiveScene().tracks;
		const pending = await director.prepareCut(editor, { brief: "1s", replace: true, signal });
		toggleTrackLock(editor, tracks.audio[0].id);
		toggleTrackLock(editor, tracks.main.id);
		const locked = editor.scenes.getActiveScene().tracks;
		expect(() => director.applyCut(editor, pending)).toThrow("stale");
		await expect(director.prepareCut(editor, { brief: "20s", replace: true, signal })).rejects.toThrow("locked");
		director.applyCut(editor, await director.prepareCut(editor, { brief: "5s 1:1 music", signal }));
		const appended = editor.scenes.getActiveScene().tracks;
		expect(appended.main).toEqual(locked.main);
		expect(appended.audio[1]).toEqual(locked.audio[0]);
		expect(Number(editor.timeline.getTotalDuration())).toBe(11 * ticks);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(locked);
	});

	test("select a second music track, mix according to original sound, replace, undo and reject stale reuse", async () => {
		const { editor, assets, signal } = setup();
		assets[0].hasAudio = true;
		assets[0].duration = 1.25;
		assets.push({ ...assets[2], id: "second", duration: 0.5 });
		const ids = ["second", assets[0].id, assets[0].id, assets[2].id];
		const first = await director.prepareCut(editor, { ids, brief: "15s with music", musicId: assets[2].id, signal });
		expect(first.plan.frames).toBe(37);
		expect(first.byId.size).toBe(3);
		director.applyCut(editor, first);
		const original = editor.scenes.getActiveScene().tracks;
		expect(original.audio[0].elements[0].params).toMatchObject({ volume: -15, duckUnderVoice: true });
		expect(original.audio[0].elements[0].duration).toBe(original.main.elements[0].duration);
		const next = await director.prepareCut(editor, { ids, brief: "10s mute original with music", replace: true, musicId: "second", signal });
		director.applyCut(editor, next);
		const changed = editor.scenes.getActiveScene().tracks;
		expect(changed.main.elements[0]).toMatchObject({ isSourceAudioEnabled: false });
		expect(changed.audio[0].elements[0]).toMatchObject({ mediaId: "second", params: { volume: -4, duckUnderVoice: false } });
		expect(Number(changed.audio[0].elements[0].duration)).toBe(ticks / 2);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(original);
		expect(() => director.applyCut(editor, next)).toThrow("stale");
		expect(() => director.applyCut(editor, first)).toThrow("stale");
		await expect(director.prepareCut(editor, { ids: ["second"], brief: "with music", signal })).rejects.toThrow("picture");
	});
	test("the assistant requests a distinct cut by name and never applies a substitute", async () => {
		const { editor, assets, signal } = setup();
		const { roughCut } = await import("../agent-cut");
		const options = { brief: "8s film 4:5", sources: [assets[0].id, assets[1].id] };
		await expect(roughCut(editor, { ...options, variant: "unknown" }, signal)).rejects.toThrow("Choose original");
		await expect(roughCut(editor, { ...options, sources: [assets[1].id], variant: "pulse" }, signal)).rejects.toThrow("no distinct cut");
		expect(editor.command.canUndo()).toBe(false);
		for (const variant of ["pulse", "story"]) {
			const output = await roughCut(editor, { ...options, variant }, signal);
			expect(output).toContain("Cut version · " + variant);
			expect(Number(editor.timeline.getTotalDuration())).toBe(8 * ticks);
			editor.command.undo();
			expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		}
	});

	test("MCP exposes ordered media, guards project identity, and runs edit.ops on the active timeline", async () => {
		const { editor, assets, signal } = setup();
		const { runMcp } = await import("@/mcp/run");
		const { registerCutSelection } = await import("../open");
		const off = registerCutSelection(() => [assets[1].id, assets[0].id]);
		const ctx = { page: "editor" as const, signal, agent: tools };
		try {
			const view = await runMcp("get_project", {}, ctx);
			expect(view.content).toContain("Media selection in order (2): f0c50231,f0a8f0b0");
			const ops = [{ op: "rough_cut", brief: "8s film 4:5", sources: ["f0c50231", "f0a8f0b0"] }];
			const wrong = await runMcp("edit", { ops }, { ...ctx, expect: { id: "another-project", name: "Other" } });
			expect(wrong.ok).toBe(false);
			expect(editor.command.canUndo()).toBe(false);
			const result = await runMcp("edit", { ops }, ctx);
			expect(result.content).toContain("rough_cut ✓");
			expect(Number(editor.timeline.getTotalDuration())).toBe(8 * ticks);
			expect(editor.scenes.getActiveScene().tracks.main.elements[0]).toMatchObject({ mediaId: assets[1].id });
			const undone = await runMcp("undo", {}, ctx);
			expect(undone.ok).toBe(true);
			expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		} finally {
			off();
		}
	});

	test("speech review opens exactly the requested take or imported audio without a cut or a transcription", async () => {
		const { editor, assets, signal } = setup();
		const { onOpenCutDirector, registerCutSelection } = await import("../open");
		const { selectedSpeechClip } = await import("@/transcribe/timeline");
		const { runMcp } = await import("@/mcp/run");
		const { EDIT_OPS, SURFACE } = await import("@/mcp/surface");
		expect(EDIT_OPS).toContain("review_speech");
		expect(SURFACE.find((s) => s.name === "edit")?.description).toContain("review_speech");
		assets[0].hasAudio = true;
		director.applyCut(editor, await director.prepareCut(editor, { brief: "12s fast with music", signal }));
		const tracks = editor.scenes.getActiveScene().tracks;
		const videos = tracks.main.elements.filter((clip) => clip.type === "video");
		expect(videos.length).toBeGreaterThan(1);
		videos[0].id = "aabbccdd-1111";
		videos[1].id = "aabbccdd-2222";
		const voice = tracks.audio[0].elements[0];
		const previous = [{ trackId: tracks.main.id, elementId: videos[0].id }];
		editor.selection.setSelectedElements({ elements: previous });
		const revision = editor.command.getRevision();
		const before = JSON.stringify(tracks);
		const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		if (!priorWindow) Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
		const opened: unknown[] = [];
		const off = onOpenCutDirector((ids, brief) => {
			opened.push({ ids, brief, clip: selectedSpeechClip(editor)?.id });
		});
		const offMedia = registerCutSelection(() => [assets[1].id]);
		const ctx = { page: "editor" as const, signal, agent: tools };
		const query = "Убери первый дубль «Мы в парке»";
		const review = { op: "review_speech", id: videos[1].id, query };
		const visual = { op: "rough_cut", sources: [assets[0].id], brief: query, mode: "replace" };
		const remove = { op: "delete", ids: [videos[0].id] };
		try {
			for (const ops of [
				[remove, review], [review, remove], [remove, visual], [visual],
				[{ ...review, id: "aabbccdd" }], [{ ...review, id: assets[0].id }],
				[{ ...review, id: undefined, ids: videos.map((v) => v.id) }],
				[{ ...review, id: tracks.main.elements.find((clip) => clip.type === "image")?.id }],
				[{ ...review, query: "12s 9:16" }], [{ ...review, query: "" }],
			]) {
				expect((await runMcp("edit", { ops }, ctx)).ok).toBe(false);
			}
			expect((await tools.runTool("rough_cut", JSON.stringify(visual), signal)).ok).toBe(false);
			const wrong = await runMcp("edit", { ops: [review] }, { ...ctx, expect: { id: "another", name: "Other" } });
			expect(wrong.ok).toBe(false);
			assets[0].hasAudio = false;
			expect((await runMcp("edit", { ops: [review] }, ctx)).ok).toBe(false);
			assets[0].hasAudio = true;
			const source = assets[0].file;
			assets[0].file = new File([], "missing.mp4");
			expect((await runMcp("edit", { ops: [review] }, ctx)).ok).toBe(false);
			assets[0].file = source;
			const cancelled = new AbortController();
			cancelled.abort();
			await expect(tools.runTool("review_speech", JSON.stringify(review), cancelled.signal)).rejects.toThrow();
			expect(opened).toEqual([]);
			expect(editor.selection.getSelectedElements()).toEqual(previous);

			const result = await runMcp("edit", { ops: [review] }, ctx);
			expect(result.ok).toBe(true);
			expect(result.content).toContain("No recognition or timeline changes");
			expect(editor.selection.getSelectedElements()).toEqual([{ trackId: tracks.main.id, elementId: videos[1].id }]);
			const find = 'find the phrase "welcome back"';
			const sound = await tools.runTool("review_speech", JSON.stringify({ id: voice.id.slice(0, 8), query: find }), signal);
			expect(sound.ok).toBe(true);
			expect(opened).toEqual([
				{ ids: undefined, brief: query, clip: videos[1].id },
				{ ids: undefined, brief: find, clip: voice.id },
			]);
			expect(editor.selection.getSelectedElements()).toEqual([{ trackId: tracks.audio[0].id, elementId: voice.id }]);
			expect(editor.command.getRevision()).toBe(revision);
			expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(before);
		} finally {
			off();
			offMedia();
			if (!priorWindow) Reflect.deleteProperty(globalThis, "window");
		}
	});
});

test("narrated edits fit the spoken words, protect short takes and undo the WAVs together", async () => {
	const { fitNarration, voiceTakes } = await import("../narration");
	const { speechWav } = await import("@/web/local/tts-wav");
	const { storageService } = await import("@/services/storage/service");
	const { flushPendingMediaWrites } = await import("@/commands/media/add-media-asset");
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
	const { editor, signal } = setup(true);
	try {
		const wav = speechWav([new Float32Array(28012).fill(0.1)]);
		const takes = voiceTakes(["Ветер стих.", "Пора домой."], [wav, wav]);
		const short = await director.prepareCut(editor, { brief: "1 сек", signal });
		expect(fitNarration(short, takes)).toBe(short);
		expect(() => director.applyCut(editor, short, takes)).toThrow("too-short");
		expect(editor.media.getAssets()).toHaveLength(2);
		const base = await director.prepareCut(editor, { brief: "9:16", signal });
		const draft = fitNarration(base, takes);
		expect(draft.plan.frames / draft.fps).toBeLessThan(3);
		director.applyCut(editor, draft, takes);
		const tracks = editor.scenes.getActiveScene().tracks;
		expect(invariants.checkTimelineInvariants({ tracks, magnet: true })).toEqual([]);
		expect(tracks.audio[0].elements).toHaveLength(2);
		expect(tracks.overlay[0].elements.map(e => e.params.content)).toEqual(takes.map(t => t.line));
		expect(editor.media.getAssets()).toHaveLength(4);
		editor.command.undo();
		expect(editor.media.getAssets()).toHaveLength(2);
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(tracks);
		expect(editor.media.getAssets()).toHaveLength(4);
	} finally {
		await flushPendingMediaWrites("a");
		save.mockRestore();
		remove.mockRestore();
	}
});

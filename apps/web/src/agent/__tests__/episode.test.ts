import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";

let core: typeof import("@/core");
let agent: typeof import("../tools");
let mcp: typeof import("@/mcp/run");
let storage: typeof import("@/services/storage/service");
let media: typeof import("@/commands/media/add-media-asset");
let ticks: number;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	agent = await import("../tools");
	mcp = await import("@/mcp/run");
	storage = await import("@/services/storage/service");
	media = await import("@/commands/media/add-media-asset");
	ticks = (await import("@/wasm")).TICKS_PER_SECOND;
});

afterEach(async () => {
	await media.flushPendingMediaWrites("episode-test");
	mock.restore();
});

const story = {
	title: "Цена тишины", cast: "cats", portrait: true,
	scenes: [
		{ action: "gather", line: "Сколько стоит тишина?", seconds: 2.1 },
		{ action: "hide", line: "$5", seconds: 1.4 },
		{ action: "home", line: "Мурчание бесплатно.", seconds: 2.5 },
	],
};

function setup() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	spyOn(storage.storageService, "saveProject").mockResolvedValue();
	spyOn(storage.storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	spyOn(storage.storageService, "deleteMediaAsset").mockResolvedValue();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id: "episode-test", name: "Episode", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const controller = new AbortController();
	const ctx = { page: "editor" as const, signal: controller.signal, agent };
	const edit = (...ops: unknown[]) => mcp.runMcp("edit", { ops }, ctx);
	return { editor, scene, project, ctx, controller, edit };
}

test("MCP creates editable animation, text and a real local score in one undoable edit", async () => {
	const { editor, scene, ctx, edit } = setup();
	const { EDIT_OPS, SURFACE } = await import("@/mcp/surface");
	expect(EDIT_OPS).toContain("episode");
	expect(SURFACE.find(t => t.name === "edit")?.description).toContain("episodeRequest");
	const view = await mcp.runMcp("get_project", {}, ctx);
	const request = /episodeRequest: ([\w-]+)/.exec(view.content)?.[1];
	expect(request).toBeTruthy();
	expect(agent.projectData().episodeRequest).toBe(request);
	const op = { op: "episode", request, ...story };
	const result = await edit(op);
	expect(result.content).toContain("episode ✓");
	const tracks = editor.scenes.getActiveScene().tracks;
	expect(tracks.overlay.map(t => t.type)).toEqual(["text", "graphic"]);
	expect(tracks.overlay[0].elements.map(e => e.params.content)).toEqual(story.scenes.map(s => s.line));
	expect(tracks.overlay[1].elements.map(e => e.params["episode.action"])).toEqual(story.scenes.map(s => s.action));
	expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1080, height: 1920 });
	expect(Number(tracks.audio[0].elements[0].duration)).toBe(6 * ticks);
	const [audio] = editor.media.getAssets();
	expect(audio.file.type).toBe("audio/wav");
	expect(await audio.file.slice(0, 4).text()).toBe("RIFF");
	expect(new Int16Array(await audio.file.slice(44).arrayBuffer()).some(v => v !== 0)).toBe(true);
	const { checkTimelineInvariants } = await import("@/timeline/invariants");
	expect(checkTimelineInvariants({ tracks, magnet: true })).toEqual([]);
	expect((await edit(op)).ok).toBe(false);
	expect(agent.projectData().episodeRequest).toBeUndefined();
	expect((await mcp.runMcp("undo", {}, ctx)).ok).toBe(true);
	expect(editor.command.canUndo()).toBe(false);
	expect(editor.scenes.getActiveScene().tracks).toEqual(scene.tracks);
	expect(editor.media.getAssets()).toHaveLength(0);
	expect(editor.project.getActive().settings.canvasSize).toEqual({ width: 1920, height: 1080 });
	expect(agent.projectData().episodeRequest).not.toBe(request);
	expect((await edit(op)).ok).toBe(false);
	editor.command.redo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(tracks);
});

test("invalid plans and mixed batches refuse every step, then a valid silent episode can still run", async () => {
	const { editor, edit } = setup();
	const valid = { op: "episode", request: agent.projectData().episodeRequest, ...story };
	const other = { op: "add_text", text: "Leave this out", start: 0 };
	for (const ops of [[other, valid], [valid, other]]) expect((await edit(...ops)).ok).toBe(false);
	for (const patch of [
		{ request: "old" }, { music: "false" }, { voice: true }, { mode: "replace" }, { cast: "dogs" },
		{ title: "https://example.org" }, { scenes: [] }, { scenes: Array(7).fill({ ...story.scenes[0], seconds: 6 }) },
		{ scenes: [...story.scenes, { ...story.scenes[0], seconds: 2.55 }] },
	]) expect((await edit({ ...valid, ...patch })).ok).toBe(false);
	expect(editor.command.canUndo()).toBe(false);
	expect(editor.media.getAssets()).toHaveLength(0);
	expect((await edit({ ...valid, music: false, portrait: false })).ok).toBe(true);
	expect(editor.media.getAssets()).toHaveLength(0);
	expect(editor.scenes.getActiveScene().tracks.audio.flatMap(t => t.elements)).toEqual([]);
	expect(Number(editor.timeline.getTotalDuration())).toBe(6 * ticks);
});

test("a late response cannot reach a different project, scene, session or revision", async () => {
	for (const change of ["project", "scene", "session", "revision", "locked", "multi", "cancel"]) {
		const { editor, project, scene, controller, edit } = setup();
		const op = { op: "episode", request: agent.projectData().episodeRequest, ...story };
		const { toggleTrackLock } = await import("@/timeline/track-lock");
		if (change === "project") editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other" } } });
		if (change === "session") editor.media.beginSession();
		if (change === "scene" || change === "multi") {
			const other = { ...scene, id: "other" };
			editor.scenes.setScenes({ scenes: change === "scene" ? [other] : [scene, other], activeSceneId: change === "scene" ? other.id : scene.id });
		}
		if (change === "locked" || change === "revision") toggleTrackLock(editor, scene.tracks.main.id);
		if (change === "revision") editor.command.undo();
		const revision = editor.command.getRevision();
		if (change === "cancel") controller.abort();
		expect((await edit(op)).ok).toBe(false);
		expect(editor.command.getRevision()).toBe(revision);
		expect(Number(editor.timeline.getTotalDuration())).toBe(0);
		expect(editor.media.getAssets()).toHaveLength(0);
	}
});

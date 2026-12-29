import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let looping: typeof import("../loop");
let store: typeof import("../store");
let trim: typeof import("../session");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	looping = await import("../loop");
	store = await import("../store");
	trim = await import("../session");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000;
const picture = (id: string, start: number) => ({
	id, name: id, type: "video", mediaId: id, startTime: start * S, duration: 4 * S, trimStart: 2 * S, trimEnd: 4 * S,
	sourceDuration: 10 * S, isSourceAudioEnabled: true, params: {},
}) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = { editor: Editor; aId: string; bId: string; aTracks: SceneTracks; bTracks: SceneTracks };

async function withLoop(run: (f: Fixture) => Promise<void>, { sameIds = true }: { sameIds?: boolean } = {}) {
	// Use the actual PlaybackManager and scene subscriptions. RAF is queued, not executed: the switch must cancel
	// synchronously, before a single later animation frame could touch the newly active timeline.
	const prevRAF = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
	const prevCancel = Object.getOwnPropertyDescriptor(globalThis, "cancelAnimationFrame");
	let next = 1;
	const frames = new Map<number, FrameRequestCallback>();
	Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (fn: FrameRequestCallback) => { const id = next++; frames.set(id, fn); return id; } });
	Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, writable: true, value: (id: number) => frames.delete(id) });
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true });
	const b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [picture("a", 0), picture("b", 4)] } } as SceneTracks;
	// Strong legacy fixture with matching IDs, or the ordinary distinct-ID timeline.
	b.tracks = sameIds ? structuredClone(a.tracks) : { ...b.tracks, main: { ...b.tracks.main, elements: [picture("c", 0), picture("d", 4)] } } as SceneTracks;
	const project = { metadata: { id: "trim-loop-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	try {
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
		editor.command.clear();
		// B has its own remembered playhead and must not be overwritten by A's loop.
		await editor.scenes.switchToScene({ sceneId: b.id });
		editor.playback.seek({ time: 6 * S as never });
		await editor.scenes.switchToScene({ sceneId: a.id });
		const tracks = editor.scenes.getActiveScene().tracks;
		store.useTrimUi.getState().select({ kind: "roll", trackId: tracks.main.id, leftId: "a", rightId: "b" });
		expect(looping.trimLoop.start(editor)).toBe(true);
		expect(looping.trimLoop.on && store.useTrimUi.getState().looping && editor.playback.getIsPlaying()).toBe(true);
		expect(Number(editor.playback.getCurrentTime())).toBe(2 * S);
		await run({ editor, aId: a.id, bId: b.id, aTracks: a.tracks, bTracks: b.tracks });
	} finally {
		looping.trimLoop.stop(editor);
		editor.playback.pause();
		store.useTrimUi.getState().select(null);
		editor.audio.dispose();
		if (prevRAF) Object.defineProperty(globalThis, "requestAnimationFrame", prevRAF);
		else delete (globalThis as unknown as Record<string, unknown>).requestAnimationFrame;
		if (prevCancel) Object.defineProperty(globalThis, "cancelAnimationFrame", prevCancel);
		else delete (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame;
	}
}

for (const sameIds of [false, true]) {
	test(`switching timelines while looping a picked cut stops synchronously (${sameIds ? "same legacy IDs" : "distinct IDs"}), preserves destination playhead, never revives on return`, async () => {
		await withLoop(async ({ editor, aId, bId, aTracks, bTracks }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const switched = { on: looping.trimLoop.on, playing: editor.playback.getIsPlaying(), looping: store.useTrimUi.getState().looping, picked: store.useTrimUi.getState().selection, time: Number(editor.playback.getCurrentTime()) };
			looping.trimLoop.again(editor);
			const afterAgain = Number(editor.playback.getCurrentTime());
			await editor.scenes.switchToScene({ sceneId: aId });
			const returned = { on: looping.trimLoop.on, playing: editor.playback.getIsPlaying(), looping: store.useTrimUi.getState().looping, picked: store.useTrimUi.getState().selection, history: editor.command.depth(), time: Number(editor.playback.getCurrentTime()) };
			expect({ switched, afterAgain, returned, a: editor.scenes.getScenes().find(s => s.id === aId)?.tracks, b: editor.scenes.getScenes().find(s => s.id === bId)?.tracks }).toEqual({
				switched: { on: false, playing: false, looping: false, picked: null, time: 6 * S }, afterAgain: 6 * S,
				returned: { on: false, playing: false, looping: false, picked: null, history: 0, time: 2 * S }, a: aTracks, b: bTracks,
			});
		}, { sameIds });
	});
}

test("opening another project while its scene IDs still match stops the old cut loop", async () => {
	await withLoop(async ({ editor }) => {
		const active = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...active, metadata: { ...active.metadata, id: "new-project" } } });
		expect({ on: looping.trimLoop.on, playing: editor.playback.getIsPlaying(), looping: store.useTrimUi.getState().looping, picked: store.useTrimUi.getState().selection }).toEqual({ on: false, playing: false, looping: false, picked: null });
	});
});

test("same-project metadata changes and real trims within the current scene keep looping; normal stop rests on updated cut", async () => {
	await withLoop(async ({ editor, aTracks }) => {
		const active = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...active, metadata: { ...active.metadata, name: "Renamed" } } });
		expect(looping.trimLoop.on).toBe(true);
		const target = store.useTrimUi.getState().selection!;
		expect(trim.trimOnce(editor, target, .4 * S)?.delta).toBe(.4 * S);
		looping.trimLoop.again(editor);
		expect({ on: looping.trimLoop.on, playing: editor.playback.getIsPlaying(), time: Number(editor.playback.getCurrentTime()), history: editor.command.depth() }).toEqual({ on: true, playing: true, time: 2.4 * S, history: 1 });
		looping.trimLoop.stop(editor);
		expect(Number(editor.playback.getCurrentTime())).toBe(4.4 * S);
		expect(looping.trimLoop.on).toBe(false);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});

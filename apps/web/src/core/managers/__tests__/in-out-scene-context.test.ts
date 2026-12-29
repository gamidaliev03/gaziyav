import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { getInOutRange, useInOutStore } from "@/in-out/store";
import type { EditorCore } from "@/core";

beforeAll(installOpenCutWasm);

async function fixture() {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTime, TICKS_PER_SECOND } = await import("@/wasm");
	const time = (seconds: number) => mediaTime({ ticks: seconds * TICKS_PER_SECOND });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const a = buildDefaultScene({ name: "A", isMain: true });
	const b = buildDefaultScene({ name: "B", isMain: false });
	editor.project.setActiveProject({ project: {
		metadata: { id: "marks-test", name: "Synthetic", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [a, b], currentSceneId: a.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 120, height: 90 }, background: { type: "color", color: "#000000" } },
		version: 31,
	} as never });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	for (const sceneId of [a.id, b.id]) {
		await editor.scenes.switchToScene({ sceneId });
		editor.timeline.insertElement({ element: buildElementFromMedia({ mediaId: "synthetic-" + sceneId, mediaType: "video", name: sceneId, duration: time(6), startTime: time(0) }), placement: { mode: "auto" } });
	}
	await editor.scenes.switchToScene({ sceneId: a.id });
	editor.command.clear();
	useInOutStore.getState().clear();
	const mark = () => useInOutStore.getState().setRange({ start: time(1), end: time(3), projectId: "marks-test" });
	mark();
	return { editor, a, b, time, mark };
}

const range = (editor: EditorCore) => getInOutRange({ duration: editor.timeline.getTotalDuration() });

test("switching timelines cannot allow Extract using marks from another timeline", async () => {
	const { editor, a, b, time } = await fixture();
	const { whyNot } = await import("@/actions/preconditions");
	const { liftOrExtractRange } = await import("@/timeline/gaps");
	const originalA = editor.scenes.getActiveScene().tracks;
	expect(whyNot("extract-in-out")).toBeNull();
	expect(range(editor)).toEqual({ start: time(1), end: time(3) });
	await editor.scenes.switchToScene({ sceneId: b.id });
	const originalB = editor.scenes.getActiveScene().tracks;
	const staleRange = range(editor);
	const blocked = whyNot("extract-in-out");
	// This is the same guarded edit path as the registered Extract action.
	// Demonstrate that with leaked marks the ordinary command can damage B.
	const changed = !blocked && staleRange ? liftOrExtractRange({ editor, range: staleRange, closeGap: true }) : false;
	expect({ changed, blocked, staleRange, duration: editor.timeline.getTotalDuration(), history: editor.command.depth() }).toEqual({
		changed: false, blocked: "Mark In (I) and Out (O) first", staleRange: null, duration: time(6), history: 0,
	});
	expect(editor.scenes.getActiveScene().tracks).toEqual(originalB);
	expect(editor.scenes.getScenes().find((s) => s.id === a.id)?.tracks).toEqual(originalA);
	// Explicit new marks in B are valid, and undo restores exactly B.
	useInOutStore.getState().setRange({ start: time(2), end: time(4), projectId: "marks-test" });
	expect(whyNot("extract-in-out")).toBeNull();
	expect(liftOrExtractRange({ editor, range: range(editor)!, closeGap: true })).toBe(true);
	expect(editor.timeline.getTotalDuration()).toBe(time(4));
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(originalB);
});

test("direct active-scene replacement clears marks, and same-scene updates retain them", async () => {
	const { editor, a, b, time } = await fixture();
	editor.scenes.updateSceneTracks({ tracks: editor.scenes.getActiveScene().tracks });
	editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: a.id });
	await editor.scenes.switchToScene({ sceneId: a.id });
	expect(range(editor)).toEqual({ start: time(1), end: time(3) });
	editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: b.id });
	expect(range(editor)).toBeNull();
});

test("undoing a newly opened timeline cannot transfer its marks to the previous timeline", async () => {
	const { editor, a, mark } = await fixture();
	await editor.scenes.createScene({ name: "New", isMain: false, open: true });
	mark();
	editor.command.undo();
	expect(editor.scenes.getActiveScene().id).toBe(a.id);
	expect(range(editor)).toBeNull();
});

test("returning to the original timeline does not revive another timeline's marks", async () => {
	const { editor, a, b, mark } = await fixture();
	await editor.scenes.switchToScene({ sceneId: b.id });
	mark();
	await editor.scenes.switchToScene({ sceneId: a.id });
	expect(range(editor)).toBeNull();
});

test("closing/reinitializing an editor timeline cannot retain old range marks", async () => {
	const { editor, a } = await fixture();
	const scenes = editor.scenes.getScenes();
	editor.scenes.clearScenes();
	expect(useInOutStore.getState()).toMatchObject({ inPoint: null, outPoint: null });
	editor.scenes.initializeScenes({ scenes, currentSceneId: a.id });
	expect(range(editor)).toBeNull();
});

test("a held range drag cannot write into the new timeline, even after returning to the original", async () => {
	const { editor, a, b, time, mark } = await fixture();
	const contextRevision = useInOutStore.getState().contextRevision;
	editor.scenes.updateSceneTracks({ tracks: editor.scenes.getActiveScene().tracks });
	expect(useInOutStore.getState().contextRevision).toBe(contextRevision);
	await editor.scenes.switchToScene({ sceneId: b.id });
	mark();
	useInOutStore.getState().setRange({ start: time(3), end: time(5), projectId: "marks-test", contextRevision });
	expect(range(editor)).toEqual({ start: time(1), end: time(3) });
	await editor.scenes.switchToScene({ sceneId: a.id });
	useInOutStore.getState().setRange({ start: time(3), end: time(5), projectId: "marks-test", contextRevision });
	expect(range(editor)).toBeNull();
	const activeContext = useInOutStore.getState().contextRevision;
	useInOutStore.getState().setRange({ start: time(3), end: time(5), projectId: "marks-test", contextRevision: activeContext });
	expect(range(editor)).toEqual({ start: time(3), end: time(5) });
});

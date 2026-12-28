import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { CommandResult } from "@/commands/base-command";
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
		metadata: { id: "synthetic", name: "Synthetic", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [a, b], currentSceneId: a.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 120, height: 90 } },
		version: 31,
	} as never });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.timeline.insertElement({ element: buildElementFromMedia({ mediaId: "placeholder", mediaType: "video", name: "A", duration: time(4), startTime: time(0) }), placement: { mode: "auto" } });
	return { editor, a, b, buildDefaultScene, time };
}

const snapshot = (editor: EditorCore) => ({
	scenes: structuredClone(editor.scenes.getScenes()),
	sceneId: editor.scenes.getActiveSceneOrNull()?.id,
	projectSceneId: editor.project.getActive().currentSceneId,
	selection: editor.selection.getSnapshot(),
	magnet: editor.command.isRippleEnabled,
	playhead: editor.playback.getCurrentTime(),
});

test.each(["rejected", "unchanged", "throw"] as const)("redo %s rolls back every scene and rejects the phantom history entry", async (status) => {
	const { editor, b, buildDefaultScene, time } = await fixture();
	const { Command } = await import("@/commands/base-command");
	const { AddScenesCommand } = await import("@/montage/compositions");
	const child = new AddScenesCommand([buildDefaultScene({ name: "Staged", isMain: false })]);
	const failures: string[] = [];
	editor.command.onHistoryFailure(({ kind }) => failures.push(kind));
	class PartiallyFailing extends Command {
		execute(): CommandResult | undefined { return child.execute(); }
		undo(): void { child.undo(); }
		redo(): CommandResult | undefined {
			child.redo();
			editor.selection.clearSelection();
			editor.command.isRippleEnabled = true;
			editor.playback.seek({ time: time(1) });
			if (status === "throw") throw new Error("Injected write failure");
			return { status };
		}
	}
	editor.command.execute({ command: new PartiallyFailing() });
	editor.command.undo();
	// Open another timeline normally. A failed redo must not leave us stranded on A.
	await editor.scenes.switchToScene({ sceneId: b.id });
	const original = snapshot(editor);
	const depth = editor.command.depth(), revision = editor.command.getRevision();
	editor.command.redo();
	expect(snapshot(editor)).toEqual(original);
	expect(failures).toEqual(["redo"]);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.command.canRedo()).toBe(false);
	expect(editor.command.getRevision()).toBe(revision + 1);
	expect(editor.scenes.getScenes().some((s) => s.name === "Staged")).toBe(false);
});

test("a failed Undo invalidates an old receipt and leaves no unsafe earlier snapshot to re-apply", async () => {
	const { editor, buildDefaultScene } = await fixture();
	const { Command } = await import("@/commands/base-command");
	const { undoThisStep } = await import("@/actions/undo-notice");
	const failures: string[] = [];
	editor.command.onHistoryFailure(({ kind }) => failures.push(kind));
	class BrokenUndo extends Command {
		execute() { return undefined; }
		undo() {
			editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), buildDefaultScene({ name: "Partial rollback", isMain: false })] });
			throw new Error("Injected write failure");
		}
	}
	editor.command.execute({ command: new BrokenUndo() });
	const notice = undoThisStep(editor);
	const original = snapshot(editor);
	const revision = editor.command.getRevision();
	editor.command.undo();
	expect(snapshot(editor)).toEqual(original);
	expect(failures).toEqual(["undo"]);
	expect(editor.command.canUndo()).toBe(false);
	expect(editor.command.getRevision()).toBe(revision + 1);
	notice();
	expect(snapshot(editor)).toEqual(original);
});

test("a rejected genuine Paste Over cannot pretend to redo or create another Undo entry", async () => {
	const { editor, time } = await fixture();
	const main = editor.scenes.getActiveScene().tracks.main;
	editor.selection.setSelectedElements({ elements: [{ trackId: main.id, elementId: main.elements[0].id }] });
	editor.clipboard.copy();
	expect(editor.clipboard.paste({ mode: "over", time: time(2) })).toBe(true);
	editor.command.undo();
	// Simulate an external reconciliation of a locked target between undo and redo.
	// This is not a toolbar lock command (which would correctly invalidate redo).
	const tracks = editor.scenes.getActiveScene().tracks;
	editor.timeline.updateTracks({ ...tracks, main: { ...tracks.main, locked: true } });
	const before = snapshot(editor), depth = editor.command.depth();
	const failures: string[] = [];
	editor.command.onHistoryFailure(({ kind }) => failures.push(kind));
	editor.command.redo();
	expect(snapshot(editor)).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.command.canRedo()).toBe(false);
	expect(failures).toEqual(["redo"]);
});

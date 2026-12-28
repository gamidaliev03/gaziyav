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

// Successful edits update the scene's edit timestamp. Failure rollback itself must
// match its immediate baseline exactly; only successful retry/undo/redo compares
// the contents without that intentional new timestamp.
const withoutSceneEditTime = (state: ReturnType<typeof snapshot>) => ({
	...state,
	scenes: state.scenes.map(({ updatedAt: _updatedAt, ...scene }) => scene),
});

function splitMain(editor: EditorCore, time: ReturnType<typeof import("@/wasm").mediaTime>) {
	const main = editor.scenes.getActiveScene().tracks.main;
	return editor.timeline.splitElements({
		elements: [{ trackId: main.id, elementId: main.elements[0].id }],
		splitTime: time,
	});
}

function injectOnePostEditFailure(editor: EditorCore, perturb: () => void) {
	let fail = true;
	editor.command.registerReactor(() => {
		if (!fail) return;
		fail = false;
		perturb();
		throw new Error("Injected post-edit failure");
	});
}

test("a new split whose post-edit reactor fails is rolled back without erasing a legitimate redo", async () => {
	const { editor, time } = await fixture();
	editor.playback.seek({ time: time(1) });
	splitMain(editor, time(2));
	const goodEdit = snapshot(editor);
	editor.command.undo();
	const before = snapshot(editor), depth = editor.command.depth(), revision = editor.command.getRevision();
	expect(editor.command.canRedo()).toBe(true);
	injectOnePostEditFailure(editor, () => {
		editor.selection.clearSelection();
		editor.command.isRippleEnabled = true;
		editor.playback.seek({ time: time(3) });
	});
	expect(() => splitMain(editor, time(3))).toThrow("Injected post-edit failure");
	expect(snapshot(editor)).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.command.getLastCommitStatus()).toBe("rejected");
	expect(editor.command.getRevision()).toBe(revision);
	expect(editor.command.canRedo()).toBe(true);
	editor.command.redo();
	expect(withoutSceneEditTime(snapshot(editor))).toEqual(withoutSceneEditTime(goodEdit));
});

test("a real redo with a failing post-edit reactor cannot leave a split applied without an undo entry", async () => {
	const { editor, time } = await fixture();
	splitMain(editor, time(2));
	editor.command.undo();
	const before = snapshot(editor), depth = editor.command.depth(), revision = editor.command.getRevision();
	const failures: string[] = [];
	editor.command.onHistoryFailure(({ kind }) => failures.push(kind));
	injectOnePostEditFailure(editor, () => {
		editor.selection.clearSelection();
		editor.command.isRippleEnabled = true;
		editor.playback.seek({ time: time(1) });
	});
	expect(() => editor.command.redo()).not.toThrow();
	expect(snapshot(editor)).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(editor.command.canRedo()).toBe(false);
	expect(editor.command.getRevision()).toBe(revision + 1);
	expect(failures).toEqual(["redo"]);
});

test("a selection failure after a real Undo does not abandon history in a partially undone timeline", async () => {
	const { editor, time } = await fixture();
	splitMain(editor, time(2));
	const before = snapshot(editor), revision = editor.command.getRevision();
	const failures: string[] = [];
	editor.command.onHistoryFailure(({ kind }) => failures.push(kind));
	const restore = editor.selection.restoreSnapshot.bind(editor.selection);
	let fail = true;
	editor.selection.restoreSnapshot = (args) => {
		restore(args);
		if (!fail) return;
		fail = false;
		throw new Error("Injected post-undo selection failure");
	};
	try {
		expect(() => editor.command.undo()).not.toThrow();
		expect(snapshot(editor)).toEqual(before);
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.canRedo()).toBe(false);
		expect(editor.command.getRevision()).toBe(revision + 1);
		expect(failures).toEqual(["undo"]);
	} finally {
		editor.selection.restoreSnapshot = restore;
	}
});

test("a rollback selection observer failure does not skip magnet and playhead restoration", async () => {
	const { editor, time } = await fixture();
	editor.playback.seek({ time: time(1) });
	const before = snapshot(editor), depth = editor.command.depth();
	const restore = editor.selection.restoreSnapshot.bind(editor.selection);
	editor.selection.restoreSnapshot = (args) => {
		restore(args);
		throw new Error("Injected rollback observer failure");
	};
	injectOnePostEditFailure(editor, () => {
		editor.command.isRippleEnabled = true;
		editor.playback.seek({ time: time(3) });
	});
	try {
		expect(() => splitMain(editor, time(2))).toThrow("Injected post-edit failure");
		expect(snapshot(editor)).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.command.getLastCommitStatus()).toBe("rejected");
	} finally { editor.selection.restoreSnapshot = restore; }
});

test.each(["execute", "redo", "undo"] as const)("a media-removal %s failure restores the asset and timeline as a pair, without duplicates", async (phase) => {
	const { editor } = await fixture();
	const { RemoveMediaAssetCommand, holdOutOfUseMedia } = await import("@/commands/media/remove-media-asset");
	const projectId = editor.project.getActive().metadata.id;
	const assetId = "placeholder";
	editor.media.setAssets({ assets: [{ id: assetId, name: "Synthetic", type: "video", file: new File(["technical fixture"], "test.mp4") }] });
	const removal = new RemoveMediaAssetCommand({ projectId, assetId });
	const ids = () => editor.media.getAssets().map(a => a.id);
	const beforeEdit = snapshot(editor);
	const initialDepth = editor.command.depth();
	try {
		if (phase === "execute") {
			injectOnePostEditFailure(editor, () => {});
			expect(() => editor.command.execute({ command: removal })).toThrow("Injected post-edit failure");
			expect(ids()).toEqual([assetId]);
			expect(snapshot(editor)).toEqual(beforeEdit);
			expect(editor.command.depth()).toBe(initialDepth);
			// Retry once, and ensure a single normal Undo restores exactly one asset and its clip.
			editor.command.execute({ command: removal });
			expect(ids()).toEqual([]);
			expect(editor.command.depth()).toBe(initialDepth + 1);
			editor.command.undo();
			expect(ids()).toEqual([assetId]);
			expect(withoutSceneEditTime(snapshot(editor))).toEqual(withoutSceneEditTime(beforeEdit));
		} else if (phase === "redo") {
			editor.command.execute({ command: removal });
			editor.command.undo();
			const beforeRedo = snapshot(editor);
			expect(withoutSceneEditTime(beforeRedo)).toEqual(withoutSceneEditTime(beforeEdit));
			injectOnePostEditFailure(editor, () => {});
			expect(() => editor.command.redo()).not.toThrow();
			expect(ids()).toEqual([assetId]);
			expect(snapshot(editor)).toEqual(beforeRedo);
			expect(editor.command.depth()).toBe(initialDepth);
			expect(editor.command.canRedo()).toBe(false);
		} else {
			editor.command.execute({ command: removal });
			const afterRemoval = snapshot(editor);
			const restore = editor.selection.restoreSnapshot.bind(editor.selection);
			let fail = true;
			editor.selection.restoreSnapshot = (args) => {
				restore(args);
				if (fail) { fail = false; throw new Error("Injected post-undo selection failure"); }
			};
			try {
				expect(() => editor.command.undo()).not.toThrow();
				expect(ids()).toEqual([]);
				expect(snapshot(editor)).toEqual(afterRemoval);
				expect(editor.command.canUndo()).toBe(false);
				expect(editor.command.canRedo()).toBe(false);
			} finally { editor.selection.restoreSnapshot = restore; }
		}
	} finally {
		holdOutOfUseMedia(projectId, assetId, false);
	}
});

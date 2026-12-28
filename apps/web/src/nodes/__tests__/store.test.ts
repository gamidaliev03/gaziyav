import { beforeEach, describe, expect, test } from "bun:test";
import { emptyDoc, freshness, nodeSig, validateBoards, type BoardsDoc } from "../model";
import { canRedo, canUndo, shownBoard, useNodesStore } from "../store";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) ?? (() => { throw new Error("no board"); })();

beforeEach(() => {
	// A separate fixture case is a fresh project after the previous case saved.
	const off = S().setSaver(() => true);
	S().unload();
	off();
});

describe("the canvas store", () => {
	test("open a project with no boards: one starter board by the hint", () => {
		S().openFor("p1", undefined, "voice");
		expect(S().open).toBe(true);
		expect(board().nodes.map((n) => n.kind)).toEqual(["text", "voice"]);
		expect(board().edges.length).toBe(1);
		S().close();
		expect(S().open).toBe(false);
		expect(S().doc).not.toBeNull();
	});

	test("every edit is one undo step; typing into one setting merges", () => {
		S().openFor("p1", undefined);
		const id = S().addNode("text", { x: 10, y: 20 });
		S().setParams(id, { text: "H" });
		S().setParams(id, { text: "He" });
		S().setParams(id, { text: "Hey" });
		expect(board().nodes[0].output?.text).toBe("Hey");
		S().moveNodes({ [id]: { x: 50, y: 60 } });
		S().undo();
		expect(board().nodes[0]).toMatchObject({ x: 10, y: 20 });
		S().undo();
		expect(board().nodes[0].params.text).toBeUndefined();
		S().undo();
		expect(board().nodes.length).toBe(0);
		expect(canUndo(S())).toBe(false);
		S().redo();
		S().redo();
		expect(board().nodes[0].params.text).toBe("Hey");
		expect(canRedo(S())).toBe(true);
	});

	test("connect refuses wrong types; a result survives undo", () => {
		S().openFor("p1", undefined);
		const t = S().addNode("text", { x: 0, y: 0 }, { params: { text: "Hi" } });
		const v = S().addNode("voice", { x: 0, y: 0 });
		const a = S().addNode("audio", { x: 0, y: 0 });
		expect(S().connect({ node: a, port: "out" }, { node: v, port: "text" })).toEqual({ ok: false, reason: "type" });
		expect(S().connect({ node: t, port: "out" }, { node: v, port: "text" }).ok).toBe(true);
		const sig = nodeSig(board(), v);
		S().setOutput(v, { type: "audio", mediaId: "m1", madeAt: 1, sig });
		expect(freshness(board(), v)).toBe("fresh");
		S().undo(); // the wire
		S().redo();
		expect(board().nodes.find((n) => n.id === v)?.output?.mediaId).toBe("m1");
		S().setOutput(v, { type: "audio", mediaId: "m2", madeAt: 2, sig });
		expect(board().nodes.find((n) => n.id === v)?.takes?.[0].mediaId).toBe("m1");
		S().pickTake(v, 0);
		expect(board().nodes.find((n) => n.id === v)?.output?.mediaId).toBe("m1");
	});

	test("undoing deletion restores a paid result that finished while the node was hidden", () => {
		S().openFor("p1", undefined);
		const text = S().addNode("text", { x: 0, y: 0 }, { params: { text: "Hello" } });
		const voice = S().addNode("voice", { x: 360, y: 0 });
		S().connect({ node: text, port: "out" }, { node: voice, port: "text" });
		const id = board().id;
		const sig = nodeSig(board(), voice);
		const job = { api: "voice" as const, id: "voice-order", startedAt: 1, sig };
		S().setJob(voice, job, id);
		S().removeNodes([voice]);
		S().setOutput(voice, { type: "audio", mediaId: "paid-voice", madeAt: 1, sig }, id);
		S().setJob(voice, undefined, id);
		expect(board().nodes.map((n) => n.id)).toEqual([text]);
		expect(board().edges).toEqual([]);
		S().undo();
		const restored = board().nodes.find((n) => n.id === voice);
		expect(restored?.output?.mediaId).toBe("paid-voice");
		expect(restored?.job).toBeUndefined();
		expect(board().edges).toHaveLength(1);
		expect(freshness(board(), voice)).toBe("fresh");
	});

	test("a receipt arriving after node creation was undone follows its redo entry", () => {
		S().openFor("p1", undefined);
		const voice = S().addNode("voice", { x: 0, y: 0 });
		const id = board().id;
		const job = { api: "voice" as const, id: "pending-order", startedAt: 1, sig: nodeSig(board(), voice) };
		S().undo();
		S().setJob(voice, job, id);
		expect(board().nodes).toEqual([]);
		S().redo();
		expect(board().nodes[0]?.job).toEqual(job);
	});

	test("picking a source directly on a generated picture preserves the paid take through undo and redo", () => {
		S().openFor("generate-to-picked", undefined);
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		S().setOutput(id, { type: "picture", mediaId: "paid", madeAt: 1, sig: nodeSig(board(), id) });
		S().setSourceWithMode(id, "media", { from: "media", id: "picked" });
		expect(board().nodes[0].output?.mediaId).toBe("picked");
		expect(board().nodes[0].takes?.map((take) => take.mediaId)).toEqual(["paid"]);
		S().undo();
		expect(board().nodes[0].output?.mediaId).toBe("paid");
		S().redo();
		expect(board().nodes[0].takes?.map((take) => take.mediaId)).toEqual(["paid"]);
		S().setSourceWithMode(id, "media", { from: "media", id: "other" });
		expect(board().nodes[0].takes?.map((take) => take.mediaId)).toEqual(["paid"]);
	});

	test("a paid result received after picking a source remains a take, through undo, redo and reload", () => {
		const project = "late-paid-picked-source";
		S().openFor(project, undefined);
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "A lake" } });
		const sig = nodeSig(board(), id);
		const first = { type: "picture" as const, mediaId: "first-paid", madeAt: 1, sig };
		const late = { type: "picture" as const, mediaId: "late-paid", madeAt: 2, sig };
		S().setOutput(id, first);
		S().setSourceWithMode(id, "media", { from: "media", id: "picked-source" });
		S().setOutput(id, late);
		expect(board().nodes[0].output?.mediaId).toBe("picked-source");
		expect(board().nodes[0].takes?.map((o) => o.mediaId)).toEqual(["late-paid", "first-paid"]);
		S().pickTake(id, 0); // source mode may not discard a generated take
		expect(board().nodes[0].output?.mediaId).toBe("picked-source");
		expect(board().nodes[0].takes?.map((o) => o.mediaId)).toEqual(["late-paid", "first-paid"]);
		S().undo();
		expect(board().nodes[0].mode).toBe("generate");
		expect(board().nodes[0].output?.mediaId).toBe("late-paid");
		expect(board().nodes[0].takes?.map((o) => o.mediaId)).toEqual(["first-paid"]);
		S().redo();
		expect(board().nodes[0].mode).toBe("media");
		expect(board().nodes[0].takes?.map((o) => o.mediaId)).toEqual(["late-paid", "first-paid"]);

		const saved = JSON.parse(JSON.stringify(S().doc));
		S().unload();
		S().openFor(project, saved);
		S().setMode(id, "generate");
		expect(board().nodes[0].output).toBeUndefined();
		S().pickTake(id, 0);
		expect(board().nodes[0].output?.mediaId).toBe("late-paid");
		expect(board().nodes[0].takes?.map((o) => o.mediaId)).toEqual(["first-paid"]);
		expect(freshness(board(), id)).toBe("fresh");
	});

	test("a late result cannot become the output of an empty source or typed card", () => {
		S().openFor("late-paid-empty-source", undefined);
		const id = S().addNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const late = { type: "video" as const, mediaId: "paid-video", madeAt: 2, sig: nodeSig(board(), id) };
		S().setMode(id, "file");
		S().setOutput(id, late);
		expect(board().nodes[0].output).toBeUndefined();
		expect(board().nodes[0].takes).toEqual([late]);
		S().setOutput(id, late);
		expect(board().nodes[0].takes).toEqual([late]); // duplicate completion never duplicates the take
		const textId = S().addNode("text", { x: 400, y: 0 }, { mode: "generate", params: { prompt: "Write" } });
		const old = { type: "text" as const, text: "generated words", madeAt: 3, sig: nodeSig(board(), textId) };
		S().setMode(textId, "typed");
		S().setParams(textId, { text: "my typed words" });
		S().setOutput(textId, old);
		const typed = board().nodes.find((n) => n.id === textId);
		expect(typed?.output?.text).toBe("my typed words");
		expect(typed?.takes).toEqual([old]);
	});

	test("a picked Media asset is the node's output; removing it from Media empties the node", () => {
		S().openFor("p1", undefined);
		const id = S().addNode("video", { x: 0, y: 0 }, { mode: "media" });
		S().setSource(id, { from: "media", id: "a1" });
		expect(board().nodes[0].output).toMatchObject({ type: "video", mediaId: "a1" });
		S().pruneMedia((m) => m !== "a1");
		expect(board().nodes[0].output).toBeUndefined();
		expect(board().nodes[0].source).toBeUndefined();
	});

	test("changing the mode drops wires the new mode has no port for", () => {
		S().openFor("p1", undefined);
		const t = S().addNode("text", { x: 0, y: 0 });
		const p = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		S().connect({ node: t, port: "out" }, { node: p, port: "prompt" });
		S().setMode(p, "media");
		expect(board().edges.length).toBe(0);
	});

	test("boards are saved through the saver, delayed, and come back after a reload", () => {
		const saved: unknown[] = [];
		const off = S().setSaver((_p, doc) => {
		saved.push(JSON.parse(JSON.stringify(doc)));
	});
		S().openFor("p1", undefined);
		S().addNode("picture", { x: 1, y: 2 }, { mode: "generate", params: { prompt: "cat" } });
		S().addBoard("Second");
		expect(saved.length).toBe(0);
		S().flushSave();
		expect(saved.length).toBe(1);
		S().flushSave();
		expect(saved.length).toBe(1);
		off();
		S().unload();
		const doc = validateBoards(saved[0]);
		expect(doc?.list.map((b) => b.name)).toEqual(["Board 1", "Second"]);
		S().openFor("p1", saved[0]);
		expect(shownBoard(S())?.name).toBe("Second");
		S().showBoard(doc?.list[0].id ?? "");
		expect(board().nodes[0].params.prompt).toBe("cat");
	});

	test("boards that could not be written when the project was left come back", () => {
		// the project is not the active one any more: the boards cannot be written into it
		const off = S().setSaver(() => false);
		S().openFor("p-kept", undefined);
		S().addNode("picture", { x: 1, y: 2 }, { mode: "generate", params: { prompt: "cat" } });
		S().flushSave();
		S().unload();
		off();
		// the project is opened again: the change is there, not lost
		S().openFor("p-kept", undefined);
		expect(board().nodes[0]?.params.prompt).toBe("cat");
	});

	test("saver detaching after the active project changes cannot discard an unsaved paid result", () => {
		const first = "detach-save-original";
		const second = "detach-save-other";
		let active = first;
		const saved: Record<string, BoardsDoc> = {};
		const writes: string[] = [];
		const installSaver = () => S().setSaver((pid, doc) => {
			// CanvasHost's actual saver refuses any project other than the editor's active one.
			if (pid !== active) return false;
			writes.push(pid);
			saved[pid] = JSON.parse(JSON.stringify(doc)) as BoardsDoc;
			return true;
		});
		const off = installSaver();
		S().openFor(first, undefined);
		const id = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Before" } });
		expect(S().flushSave()).toBe(true);
		S().setParams(id, { prompt: "Unsaved edit" });
		S().setOutput(id, { type: "picture", mediaId: "synthetic-paid-result", sig: nodeSig(board(), id), madeAt: 2 });

		active = second;
		off(); // React cleanup tries to save after the active project has changed, then removes the saver.
		const couldWriteWhileDetached = S().flushSave();
		S().openFor(second, emptyDoc());
		const off2 = installSaver();
		try {
			S().flushSave();
			const unrelatedWrites = writes.filter((pid) => pid === second);
			active = first;
			S().openFor(first, saved[first]); // disk still has the old version, not the unsaved edit/result
			expect(board().nodes[0]?.params.prompt).toBe("Unsaved edit");
			expect(board().nodes[0]?.output?.mediaId).toBe("synthetic-paid-result");
			expect(couldWriteWhileDetached).toBe(false);
			expect(unrelatedWrites).toEqual([]);
			expect(S().flushSave()).toBe(true);
			expect(saved[first].list[0].nodes[0]?.output?.mediaId).toBe("synthetic-paid-result");
		} finally {
			off2();
		}
	});

	test("a dirty board waits for a saver and is written when one is attached", () => {
		const id = "detached-editor-reopen";
		S().openFor(id, undefined);
		S().addNode("text", { x: 0, y: 0 }, { params: { text: "Retain pending words" } });
		const detachedWrite = S().flushSave();
		const writes: string[] = [];
		const off = S().setSaver((pid, doc) => {
			if (pid !== id) return false;
			writes.push(String(doc.list[0].nodes[0]?.params.text));
			return true;
		});
		try {
			expect(detachedWrite).toBe(false);
			expect(writes).toEqual(["Retain pending words"]);
			expect(S().flushSave()).toBe(true);
			expect(writes).toHaveLength(1);
		} finally {
			off();
		}
	});

	test("run statuses", () => {
		S().openFor("p1", undefined);
		S().setRun("n", { status: "running", progress: 0.5 });
		S().setRun("n", { stage: "Uploading" });
		expect(S().runs.n).toEqual({ status: "running", progress: 0.5, stage: "Uploading" });
		S().setRun("n", null);
		expect(S().runs.n).toBeUndefined();
	});
});

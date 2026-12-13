import { beforeEach, describe, expect, test } from "bun:test";
import { type BoardsDoc, emptyDoc, freshness, nodeSig, validateBoards } from "../model";
import { canRedo, canUndo, shownBoard, useNodesStore } from "../store";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) ?? (() => { throw new Error("no board"); })();

beforeEach(() => {
	S().unload();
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

	test("a fresh voice board has the same empty text as after an edit or reload, before the first quote", () => {
		S().openFor("p1", undefined, "voice");
		expect(board().nodes[0].output?.text).toBe("");
		expect(canUndo(S())).toBe(false);
		S().addBoard("Next", "voice");
		const text = board().nodes[0];
		expect(text.output?.text).toBe("");
		S().setParams(text.id, { text: "Hi" });
		expect(board().nodes[0].output?.text).toBe("Hi");
		S().undo();
		expect(board().nodes[0].output?.text).toBe("");
		expect(canUndo(S())).toBe(false);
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
		expect(S().flushSave()).toBe(false); // still waiting for the project's saver
	});

	for (const detach of [false, true]) {
		test(`undo restores both wires across a project switch ${detach ? "after the saver unmounts" : "without marking the next board dirty"}`, () => {
			const a = `switch-a-${detach}`;
			const b = `switch-b-${detach}`;
			let active = a;
			const saved = new Map<string, BoardsDoc>();
			const save = (id: string, doc: BoardsDoc) => {
				if (id !== active) return false;
				saved.set(id, structuredClone(doc));
				return true;
			};
			let release = S().setSaver(save);
			try {
				S().openFor(a, emptyDoc("lipsync"));
				const original = structuredClone(board());
				const voice = original.nodes.find((node) => node.kind === "voice")!;
				expect(original.edges).toHaveLength(3);
				S().removeSelection([voice.id], []);
				expect(board().nodes.some((node) => node.id === voice.id)).toBe(false);
				expect(board().edges).toEqual(original.edges.filter((edge) => edge.to.port === "face"));
				expect(S().flushSave()).toBe(true);
				expect(saved.get(a)?.list[0]).toEqual(board());
				S().undo();
				expect(board()).toEqual(original);

				// The active project changes before the outgoing canvas can publish Undo.
				active = b;
				if (detach) release();
				S().openFor(b, emptyDoc("voice"));
				if (detach) release = S().setSaver(save);
				expect(canRedo(S())).toBe(false);
				expect(canUndo(S())).toBe(false);

				active = a;
				S().openFor(a, saved.get(a));
				expect(board()).toEqual(original);
				expect(S().flushSave()).toBe(true);
				expect(saved.get(a)?.list[0]).toEqual(original);

				// B was only viewed. Its latest saved graph must win on return.
				active = b;
				const latest = emptyDoc("video");
				S().openFor(b, latest);
				expect(board()).toEqual(latest.list[0]);
				// Once Undo has been accepted, A must read subsequent edits from the project too.
				active = a;
				const edited = emptyDoc("dub");
				S().openFor(a, edited);
				expect(board()).toEqual(edited.list[0]);
			} finally {
				release();
				S().unload();
			}
		});
	}

	test("run statuses", () => {
		S().openFor("p1", undefined);
		S().setRun("n", { status: "running", progress: 0.5 });
		S().setRun("n", { stage: "Uploading" });
		expect(S().runs.n).toEqual({ status: "running", progress: 0.5, stage: "Uploading" });
		S().setRun("n", null);
		expect(S().runs.n).toBeUndefined();
	});
});

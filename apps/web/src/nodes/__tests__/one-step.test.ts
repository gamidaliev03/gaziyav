// The window's two-part actions are one undo step each: a node made from a dropped wire (with its wire), deleting a
// selection of nodes and wires, duplicating several nodes.
import { beforeEach, describe, expect, test } from "bun:test";
import { canUndo, shownBoard, useNodesStore } from "../store";

const S = () => useNodesStore.getState();
const board = () => shownBoard(S()) ?? (() => { throw new Error("no board"); })();

beforeEach(() => {
	// A separate fixture case is a fresh project after the previous case saved.
	const off = S().setSaver(() => true);
	S().unload();
	off();
	S().openFor("p1", undefined);
});

describe("one step each", () => {
	test("a node from a dropped wire comes with its wire; one ⌘Z takes both", () => {
		const text = S().addNode("text", { x: 0, y: 0 }, { params: { text: "Hi" } });
		const { id, check } = S().addConnected("voice", { x: 300, y: 0 }, undefined, (v) => ({ from: { node: text, port: "out" }, to: { node: v, port: "text" } }));
		expect(check.ok).toBe(true);
		expect(board().nodes.length).toBe(2);
		expect(board().edges).toHaveLength(1);
		expect(board().edges[0].to).toEqual({ node: id, port: "text" });
		expect(S().selection.nodes).toEqual([id]);
		S().undo();
		expect(board().nodes.map((n) => n.id)).toEqual([text]);
		expect(board().edges).toHaveLength(0);
	});

	test("a wire that does not fit: the node stays without it, the reason is given", () => {
		const text = S().addNode("text", { x: 0, y: 0 });
		const { check } = S().addConnected("lipsync", { x: 300, y: 0 }, undefined, (v) => ({ from: { node: text, port: "out" }, to: { node: v, port: "face" } }));
		expect(check).toEqual({ ok: false, reason: "type" });
		expect(board().nodes.length).toBe(2);
		expect(board().edges).toHaveLength(0);
	});

	test("deleting nodes and wires together is one step", () => {
		const a = S().addNode("text", { x: 0, y: 0 });
		const b = S().addNode("voice", { x: 300, y: 0 });
		const c = S().addNode("audio", { x: 0, y: 300 });
		const l = S().addNode("lipsync", { x: 600, y: 0 });
		S().connect({ node: a, port: "out" }, { node: b, port: "text" });
		S().connect({ node: b, port: "out" }, { node: l, port: "sound" });
		const wire = board().edges.find((e) => e.from.node === b) as { id: string };
		S().removeSelection([c], [wire.id]);
		expect(board().nodes.map((n) => n.id).sort()).toEqual([a, b, l].sort());
		expect(board().edges).toHaveLength(1);
		S().undo();
		expect(board().nodes).toHaveLength(4);
		expect(board().edges).toHaveLength(2);
	});

	test("a deleted node takes its wires with it", () => {
		const a = S().addNode("text", { x: 0, y: 0 });
		const b = S().addNode("voice", { x: 300, y: 0 });
		S().connect({ node: a, port: "out" }, { node: b, port: "text" });
		S().removeSelection([b], []);
		expect(board().edges).toHaveLength(0);
	});

	test("several nodes added at once (a duplicate) are one step, and selected", () => {
		S().addNode("text", { x: 0, y: 0 });
		const ids = S().addNodes([
			{ kind: "text", at: { x: 32, y: 32 }, init: { params: { text: "copy" } } },
			{ kind: "picture", at: { x: 332, y: 32 }, init: { mode: "generate", params: { prompt: "a cat" } } },
		]);
		expect(ids).toHaveLength(2);
		expect(S().selection.nodes).toEqual(ids);
		expect(board().nodes).toHaveLength(3);
		S().undo();
		expect(board().nodes).toHaveLength(1);
		expect(canUndo(S())).toBe(true);
		expect(S().addNodes([])).toEqual([]);
	});
});

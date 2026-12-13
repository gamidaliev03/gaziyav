import { expect, test } from "bun:test";
import { browserStep } from "../browser-step";
import { emptyBoard, makeEdge, makeNode } from "../model";

const at = { x: 0, y: 0 };
test("a wired step reads its own board and never falls back to a hidden prompt", () => {
	const text = makeNode("text", at, { mode: "typed", params: { text: "A\nB" } });
	const voice = makeNode("voice", at, { params: { text: "private draft" } });
	const edge = makeEdge({ node: text.id, port: "out" }, { node: voice.id, port: "text" });
	const board = { ...emptyBoard(), nodes: [text, voice], edges: [edge] };
	expect(browserStep(board, voice)).toEqual({ task: "wavevoice", port: "text", wired: true, prompt: "A\nB" });
	expect(browserStep({ ...board, nodes: [voice] }, voice).prompt).toBe("");
	expect(browserStep({ ...board, edges: [] }, voice).prompt).toBe("private draft");
});
test("studio receives the prompt only, without references or model settings", () => {
	const node = makeNode("picture", at, { mode: "generate", params: { prompt: "sun", fields: { url: "private" } } });
	expect(browserStep(emptyBoard(), node)).toEqual({ task: "image", port: "prompt", wired: false, prompt: "sun" });
	for (const kind of ["video", "lipsync", "dub"] as const) expect(browserStep(emptyBoard(), makeNode(kind, at)).task).toBe(kind);
});

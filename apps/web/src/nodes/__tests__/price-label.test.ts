// The «Make» button's words come from the engine's one price for the press: the sum, the step count, «from» when a step
// is priced before its inputs exist, nothing when the press is free or blocked.
import { describe, expect, test } from "bun:test";
import { makeLabel } from "../components/flow";
import { createEngine } from "../engine";
import { type Board, freshness, makeEdge, makeNode, settle } from "../model";
import type { EngineHooks, NodeRunner, RunnerTable } from "../types";

const t = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])) : s);

const voiceRunner: NodeRunner = {
	price: (_n, inputs) => ({ usd: 0.02, steps: 1, ...(inputs.text && !inputs.text.length && { estimated: true }) }),
	run: async () => ({ type: "audio", mediaId: "m-voice", madeAt: 1, sig: "" }),
};
const lipRunner: NodeRunner = {
	price: () => ({ usd: 0.3, steps: 1 }),
	run: async () => ({ type: "video", mediaId: "m-lip", madeAt: 1, sig: "" }),
};
const TABLE: RunnerTable = { voice: voiceRunner, lipsync: lipRunner, "text:typed": { price: () => ({ usd: 0, steps: 0 }), run: async (n) => ({ type: "text", text: String(n.params.text), madeAt: 1, sig: "" }) } };

function setup(words: string, withVideo = true) {
	const text = makeNode("text", { x: 0, y: 0 }, { params: { text: words } });
	const video = makeNode("video", { x: 0, y: 200 }, { mode: "media", source: { from: "media", id: "m-video" } });
	const voice = makeNode("voice", { x: 300, y: 0 });
	const lip = makeNode("lipsync", { x: 600, y: 100 });
	const edges = [makeEdge({ node: text.id, port: "out" }, { node: voice.id, port: "text" }), makeEdge({ node: voice.id, port: "out" }, { node: lip.id, port: "sound" })];
	if (withVideo) edges.push(makeEdge({ node: video.id, port: "out" }, { node: lip.id, port: "face" }));
	const board: Board = settle({ id: "b", name: "B", nodes: [text, video, voice, lip], edges, view: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
	const hooks: EngineHooks = { board: () => board, setOutput: () => {}, setJob: () => {}, setRun: () => {}, projectId: () => "p" };
	return { board, engine: createEngine(TABLE, hooks), ids: { voice: voice.id, lip: lip.id } };
}

const labelOf = async (words: string, node: "voice" | "lip", withVideo = true) => {
	const { board, engine, ids } = setup(words, withVideo);
	const price = await engine.priceOf(engine.plan(board, ids[node]), board);
	return { price, label: makeLabel(t, price, freshness(board, ids[node])) };
};

describe("the Make button's price", () => {
	test("one node: its own price, no step count", async () => {
		const { label, price } = await labelOf("Hello", "voice");
		expect(price).toMatchObject({ usd: 0.02, steps: 1, estimated: false });
		expect(label).toBe("Make · $0.02");
	});
	test("a chain: the sum of the steps and how many there are; «up to» (an upper bound) when the voice is not made yet", async () => {
		const { label, price } = await labelOf("Hello", "lip");
		expect(price.steps).toBe(2);
		expect(price.usd).toBeCloseTo(0.32, 6);
		expect(price.estimated).toBe(true);
		expect(label).toBe("Make · up to $0.32 for 2 steps");
	});
	test("a press that is blocked shows the bare verb (the reason is said under it)", async () => {
		const { label, price } = await labelOf("Hello", "lip", false);
		expect(price.blocking).toBeTruthy();
		expect(label).toBe("Make");
	});
	test("in Russian the steps are counted with the right word", async () => {
		const i18n = await import("@/i18n");
		const lookup = await import("@/i18n/lookup");
		const before = i18n.useLang.getState();
		i18n.useLang.setState({ lang: "ru", code: "ru" });
		lookup.setLookup("ru", null, {});
		try {
			const { price } = await labelOf("Hello", "lip");
			expect(makeLabel(i18n.t, price, "empty")).toBe("Собрать · до $0.32 за 2 шага");
		} finally {
			lookup.setLookup("en", null, {});
			i18n.useLang.setState(before);
		}
	});
});

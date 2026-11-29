import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline";
import { emptyBoard, makeEdge, makeNode } from "../../model";
import { videoModeOf } from "../../params";
import type { ChainPrice } from "../../types";
import { copyInit, handleType, isRunnable, kindsFeeding, kindsTaking, makeLabel, placeFor, wireFor } from "../flow";

const t = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])) : s);
const price = (usd: number, steps: number, estimated = false): ChainPrice => ({ usd, steps, estimated, perNode: {} });

describe("a wire let go on the ground", () => {
	test("from a text: Text (AI), Picture (AI), Video (AI), Voice — never Audio, Lipsync or Translation", () => {
		expect(kindsTaking("text").map((c) => `${c.kind}:${c.mode ?? ""}:${c.port}`)).toEqual(["text:generate:idea", "picture:generate:prompt", "video:generate:prompt", "voice::text"]);
	});
	test("from a sound: the video generator's sound and the lipsync's sound", () => {
		expect(kindsTaking("audio").map((c) => `${c.kind}:${c.port}`)).toEqual(["video:sound", "lipsync:sound"]);
	});
	test("from a video: the video generator's clip, the lipsync's face, the translation", () => {
		expect(kindsTaking("video").map((c) => `${c.kind}:${c.port}`)).toEqual(["video:clip", "lipsync:face", "dub:video"]);
	});
	test("pulled back from an in-port that takes a sound or a video: everything that makes one", () => {
		expect(kindsFeeding(["audio", "video"]).map((c) => c.kind)).toEqual(["audio", "video", "voice", "lipsync", "dub"]);
	});
	test("the new node is wired the right way round", () => {
		expect(wireFor({ nodeId: "a", id: "out", type: "source" }, "b", { kind: "voice", port: "text" })).toEqual({ from: { node: "a", port: "out" }, to: { node: "b", port: "text" } });
		expect(wireFor({ nodeId: "l", id: "sound", type: "target" }, "v", { kind: "voice", port: "out" })).toEqual({ from: { node: "v", port: "out" }, to: { node: "l", port: "sound" } });
	});
	test("a handle's type: the out-port's, or an in-port's first", () => {
		expect(handleType({ kind: "voice" }, "out")).toBe("audio");
		expect(handleType({ kind: "lipsync" }, "face")).toBe("video");
		expect(handleType({ kind: "video", mode: "generate" }, "start")).toBe("picture");
	});
});

describe("duplicate and place", () => {
	test("a copy keeps settings, source and result, never the job; 32 px off", () => {
		const n = makeNode("picture", { x: 10, y: 20 }, { mode: "generate", params: { prompt: "a cat", fields: { size: "1024" } }, output: { type: "picture", mediaId: "m1", madeAt: 1, sig: "s" }, job: { api: "cloud", id: "j", startedAt: 1, sig: "s" } });
		const { at, init } = copyInit(n);
		expect(at).toEqual({ x: 42, y: 52 });
		expect(init.params).toEqual({ prompt: "a cat", fields: { size: "1024" } });
		expect(init.params).not.toBe(n.params);
		expect(init.output?.mediaId).toBe("m1");
		expect("job" in init).toBe(false);
	});
	test("a new node goes to the right of everything", () => {
		const b = emptyBoard();
		expect(placeFor(b)).toEqual({ x: 0, y: 0 });
		b.nodes.push(makeNode("text", { x: 100, y: 40 }));
		expect(placeFor(b)).toEqual({ x: 100 + 288 + 64, y: 40 });
		expect(placeFor(b, { x: 5.4, y: 6.6 })).toEqual({ x: 5, y: 7 });
	});
});

describe("the Make button", () => {
	test("only made nodes have it: generators and transforms", () => {
		expect(isRunnable({ kind: "voice" })).toBe(true);
		expect(isRunnable({ kind: "video", mode: "generate" })).toBe(true);
		expect(isRunnable({ kind: "video", mode: "media" })).toBe(false);
		expect(isRunnable({ kind: "text" })).toBe(false);
	});
	test("one price for the chain, with its steps", () => {
		expect(makeLabel(t, null, "empty")).toBe("Make");
		expect(makeLabel(t, price(0.34, 3), "empty")).toBe("Make · $0.34 for 3 steps");
		expect(makeLabel(t, price(0.2, 1), "stale")).toBe("Make again · $0.20");
		expect(makeLabel(t, price(0.2, 1, true), "fresh")).toBe("New take · up to $0.20");
		expect(makeLabel(t, { ...price(0.2, 1), blocking: "Connect the inputs first" }, "empty")).toBe("Make");
	});
});

describe("the video generator's tab follows its wires", () => {
	const board = () => {
		const b = emptyBoard();
		const v = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const p = makeNode("picture", { x: 0, y: 0 });
		const p2 = makeNode("picture", { x: 0, y: 0 });
		const s = makeNode("audio", { x: 0, y: 0 });
		const c = makeNode("video", { x: 0, y: 0 });
		b.nodes.push(v, p, p2, s, c);
		return { b, v, p, p2, s, c };
	};
	test("nothing → text; first frame → image; + last → frames; + sound → avatar; refs → reference; clip → edit; clip + first → motion", () => {
		const { b, v, p, p2, s, c } = board();
		expect(videoModeOf(b, v.id)).toBe("text");
		b.edges.push(makeEdge({ node: p.id, port: "out" }, { node: v.id, port: "start" }));
		expect(videoModeOf(b, v.id)).toBe("image");
		b.edges.push(makeEdge({ node: p2.id, port: "out" }, { node: v.id, port: "end" }));
		expect(videoModeOf(b, v.id)).toBe("frames");
		b.edges.pop();
		b.edges.push(makeEdge({ node: s.id, port: "out" }, { node: v.id, port: "sound" }));
		expect(videoModeOf(b, v.id)).toBe("avatar");
		b.edges.push(makeEdge({ node: c.id, port: "out" }, { node: v.id, port: "clip" }));
		expect(videoModeOf(b, v.id)).toBe("motion");
		b.edges.splice(0, 2);
		expect(videoModeOf(b, v.id)).toBe("edit");
		const r = board();
		r.b.edges.push(makeEdge({ node: r.p.id, port: "out" }, { node: r.v.id, port: "refs" }));
		expect(videoModeOf(r.b, r.v.id)).toBe("reference");
	});
});

describe("from the timeline", () => {
	let clipSource: typeof import("../clip-source").clipSource;
	let mediaTimeFromSeconds: typeof import("@/wasm").mediaTimeFromSeconds;
	beforeAll(async () => {
		await installOpenCutWasm();
		({ clipSource } = await import("../clip-source"));
		({ mediaTimeFromSeconds } = await import("@/wasm"));
	});
	const clip = (o: Partial<Record<string, unknown>>) =>
		({ id: "e1", name: "phone.mov", type: "video", mediaId: "m1", trimStart: mediaTimeFromSeconds({ seconds: 2 }), duration: mediaTimeFromSeconds({ seconds: 4 }), startTime: mediaTimeFromSeconds({ seconds: 0 }), trimEnd: mediaTimeFromSeconds({ seconds: 0 }), params: {}, ...o }) as unknown as TimelineElement;
	test("a clip at double speed sends twice its timeline length of the file", () => {
		expect(clipSource(clip({ retime: { rate: 2 } }), "t1", "video")).toEqual({ from: "clip", elementId: "e1", trackId: "t1", mediaId: "m1", name: "phone.mov", type: "video", trim: { from: 2, length: 8 } });
	});
	test("a video's own sound for an Audio node; not for a Picture", () => {
		expect(clipSource(clip({}), "t1", "audio")?.trim).toEqual({ from: 2, length: 4 });
		expect(clipSource(clip({}), "t1", "picture")).toBeNull();
	});
	test("a text clip's words for a Text node", () => {
		expect(clipSource(clip({ type: "text", mediaId: undefined, name: "Title", params: { content: "Hello" } }), "t2", "text")).toEqual({ from: "clip", elementId: "e1", trackId: "t2", mediaId: "", name: "Title", type: "text", text: "Hello" });
	});
});

describe("a new card never lies on another", () => {
	test("free: where asked; taken: the next free place to the right", async () => {
		const { freeSpot } = await import("../flow");
		expect(freeSpot([], { x: 0, y: 0 }, { w: 288, h: 200 })).toEqual({ x: 0, y: 0 });
		expect(freeSpot([{ x: 0, y: 0, w: 288, h: 200 }], { x: 10, y: 10 }, { w: 288, h: 200 })).toEqual({ x: 330, y: 10 });
		expect(freeSpot([{ x: 0, y: 0, w: 288, h: 200 }, { x: 330, y: 0, w: 288, h: 600 }], { x: 10, y: 10 }, { w: 288, h: 200 })).toEqual({ x: 650, y: 10 });
	});
});

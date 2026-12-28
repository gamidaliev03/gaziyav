// The simple canvas (28.11): ready chains, the next steps, wires that cannot go wrong, no card on a card, «Tidy»,
// the board's one «Run», what a card needs — the pure rules under the window.
import { beforeEach, describe, expect, test } from "bun:test";
import { type Board, emptyBoard, freshness, makeEdge, makeNode, nodeSig, planBoard } from "../../model";
import { buildPickChain, buildRecipe, pickChains, RECIPES, runnableChains } from "../../recipes";
import { buildSaved, chainOf, type SavedChain } from "../my-chains";
import { shownBoard, useNodesStore } from "../../store";
import { boxesOf, guessSize, needOf, nextSteps, sayNeed, sayWhy, tidyLayout, wireVerdict } from "../flow";

const t = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => String(v[k])) : s);
const S = () => useNodesStore.getState();
const board = (): Board => shownBoard(S()) as Board;
const overlapping = (b: Board) => {
	const boxes = boxesOf(b);
	const out: string[] = [];
	for (let i = 0; i < boxes.length; i++)
		for (let j = i + 1; j < boxes.length; j++) {
			const a = boxes[i];
			const c = boxes[j];
			if (a.x < c.x + c.w && a.x + a.w > c.x && a.y < c.y + c.h && a.y + a.h > c.y) out.push(`${i}×${j}`);
		}
	return out;
};
const node = (b: Board, kind: Parameters<typeof makeNode>[0], mode?: Parameters<typeof makeNode>[2] extends infer I ? (I extends { mode?: infer M } ? M : never) : never) => {
	const n = makeNode(kind, { x: 0, y: 0 }, mode ? { mode } : {});
	b.nodes.push(n);
	return n;
};

beforeEach(() => {
	const off = S().setSaver(() => true);
	S().unload();
	off();
});

describe("no card on a card", () => {
	test("twenty cards added at the same point never lie on each other", () => {
		S().openFor("p", undefined);
		const kinds = ["text", "picture", "video", "voice", "lipsync", "dub", "audio"] as const;
		for (let i = 0; i < 20; i++) S().addNode(kinds[i % kinds.length], { x: 100, y: 100 });
		expect(board().nodes.length).toBe(20);
		expect(overlapping(board())).toEqual([]);
	});
	test("a duplicate of several cards moves together to a free place", () => {
		S().openFor("p", undefined);
		const a = S().addNode("text", { x: 0, y: 0 });
		const b = S().addNode("voice", { x: 400, y: 0 });
		S().addNodes([a, b].map((id) => board().nodes.find((n) => n.id === id)).map((n) => ({ kind: n?.kind ?? "text", at: { x: (n?.x ?? 0) + 32, y: (n?.y ?? 0) + 32 } })));
		expect(board().nodes.length).toBe(4);
		expect(overlapping(board())).toEqual([]);
	});
	test("a card added after another comes right of it, wired, in one undo step", () => {
		S().openFor("p", undefined);
		const p = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const { id, check } = S().addAfter(p, "video", "start", { mode: "generate" });
		expect(check.ok).toBe(true);
		const v = board().nodes.find((n) => n.id === id);
		expect(v?.x).toBeGreaterThan(288);
		expect(v?.y).toBe(0);
		expect(board().edges).toHaveLength(1);
		S().undo();
		expect(board().nodes).toHaveLength(1);
		expect(board().edges).toHaveLength(0);
	});
});

describe("a card that grows", () => {
	test("its result came: the cards it now lies on move down (and those under them), the ones beside stay; ⌘Z never lays them back on it", () => {
		S().openFor("p", undefined);
		const v = S().addNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const below = S().addNode("voice", { x: 0, y: 1000 });
		const beside = S().addNode("text", { x: 400, y: 0 });
		const vh = board().nodes.find((n) => n.id === v);
		const under = board().nodes.find((n) => n.id === below);
		S().measure({ [v]: { w: 288, h: 400 }, [below]: { w: 288, h: 300 }, [beside]: { w: 288, h: 150 } });
		const y0 = { below: under?.y ?? 0, beside: board().nodes.find((n) => n.id === beside)?.y };
		expect(vh?.y).toBe(0);
		// the video's result: the card grows to 1200 px, over the voice under it
		S().measure({ [v]: { w: 288, h: 1200 } });
		const after = Object.fromEntries(board().nodes.map((n) => [n.id, n.y]));
		expect(after[below]).toBeGreaterThanOrEqual(1200 + 32);
		expect(after[beside]).toBe(y0.beside as number);
		expect(overlapping({ ...board(), nodes: board().nodes })).toEqual([]);
		S().undo(); // the text card
		expect(board().nodes.find((n) => n.id === below)?.y).toBe(after[below]);
	});
	test("a card that comes with its value is guessed with its result under it", () => {
		const bare = guessSize({ kind: "video", mode: "media" });
		const held = guessSize({ kind: "video", mode: "media", source: { from: "media", id: "m" } });
		expect(held.h - bare.h).toBeGreaterThan(200);
	});
});

describe("a wire let go on a card", () => {
	test("goes to the card's fitting port, not only the dot under the pointer", () => {
		const b = emptyBoard();
		const text = node(b, "text");
		const video = node(b, "video", "generate");
		// let go on the video's first-frame (picture) port: the words go to its prompt
		const v = wireVerdict(b, { nodeId: text.id, handleId: "out", type: "source" }, video.id, "start");
		expect(v).toMatchObject({ ok: true, to: { node: video.id, port: "prompt" } });
	});
	test("a video goes to a lipsync's face; a sound to its sound; a second video replaces the face (and says so)", () => {
		const b = emptyBoard();
		const v1 = node(b, "video", "media");
		const v2 = node(b, "video", "media");
		const s = node(b, "voice");
		const l = node(b, "lipsync");
		expect(wireVerdict(b, { nodeId: v1.id, handleId: "out", type: "source" }, l.id)).toMatchObject({ ok: true, to: { port: "face" }, replaces: [] });
		expect(wireVerdict(b, { nodeId: s.id, handleId: "out", type: "source" }, l.id)).toMatchObject({ ok: true, to: { port: "sound" } });
		b.edges.push(makeEdge({ node: v1.id, port: "out" }, { node: l.id, port: "face" }));
		const again = wireVerdict(b, { nodeId: v2.id, handleId: "out", type: "source" }, l.id);
		expect(again).toMatchObject({ ok: true, to: { port: "face" } });
		expect(again.ok && again.replaces).toEqual([b.edges[0].id]);
	});
	test("a wire that cannot fit says why in plain words", () => {
		const b = emptyBoard();
		const s = node(b, "voice");
		const d = node(b, "dub");
		const pic = node(b, "picture", "file");
		const text = node(b, "text");
		const no = wireVerdict(b, { nodeId: s.id, handleId: "out", type: "source" }, d.id);
		expect(no.ok).toBe(false);
		if (!no.ok) expect(sayWhy(t, no)).toBe("«Translation» takes a video, not a sound");
		const mode = wireVerdict(b, { nodeId: text.id, handleId: "out", type: "source" }, pic.id);
		if (!mode.ok) expect(sayWhy(t, mode)).toBe("Switch «Picture» to AI first — then it takes a text");
		const audio = node(b, "audio", "file");
		const none = wireVerdict(b, { nodeId: text.id, handleId: "out", type: "source" }, audio.id);
		if (!none.ok) expect(sayWhy(t, none)).toBe("«Audio» takes nothing in");
		b.edges.push(makeEdge({ node: text.id, port: "out" }, { node: s.id, port: "text" }));
		const same = wireVerdict(b, { nodeId: text.id, handleId: "out", type: "source" }, s.id);
		if (!same.ok) expect(sayWhy(t, same)).toBe("Already connected");
		expect(mode.ok || none.ok || same.ok).toBe(false);
	});
});

describe("the chain picks up the next step", () => {
	test("a card with a result and nothing after it offers its natural next steps", () => {
		const b = emptyBoard();
		const p = node(b, "picture", "generate");
		expect(nextSteps(b, p)).toEqual([]);
		p.output = { type: "picture", mediaId: "m", madeAt: 1, sig: "" };
		expect(nextSteps(b, p).map((s) => s.kind)).toEqual(["video", "lipsync"]);
		const v = node(b, "video", "generate");
		b.edges.push(makeEdge({ node: p.id, port: "out" }, { node: v.id, port: "start" }));
		expect(nextSteps(b, p)).toEqual([]);
	});
});

describe("what a card needs", () => {
	test("in plain words, pointing at the port", () => {
		const b = emptyBoard();
		const l = node(b, "lipsync");
		const need = needOf(b, l.id);
		expect(need?.port).toBe("face");
		expect(sayNeed(t, need as NonNullable<typeof need>)).toBe("Connect a video or a picture to «Video or picture»");
		const c = node(b, "video", "media");
		expect(sayNeed(t, needOf(b, c.id) as NonNullable<ReturnType<typeof needOf>>)).toBe("Pick a video from Media");
	});
});

describe("«Tidy»", () => {
	test("a talking-video chain: columns left to right, nothing on anything, straight where it can be", () => {
		const built = buildRecipe(RECIPES.find((r) => r.id === "talking") as (typeof RECIPES)[number], { x: 0, y: 0 }, () => false);
		const b: Board = { ...emptyBoard(), nodes: built.nodes, edges: built.edges };
		const at = Object.fromEntries(b.nodes.map((n) => [n.kind, n]));
		expect(at.picture.x).toBeLessThan(at.video.x);
		expect(at.video.x).toBe(at.voice.x);
		expect(at.video.x).toBeLessThan(at.lipsync.x);
		expect(overlapping(b)).toEqual([]);
		// a messy board: everything at one point, then tidied
		for (const n of b.nodes) Object.assign(n, { x: 500, y: 500 });
		const places = tidyLayout(b);
		for (const n of b.nodes) Object.assign(n, places[n.id]);
		expect(overlapping(b)).toEqual([]);
	});
	test("two chains get two bands; a wire that jumps a column keeps a lane, so no card stands on its way", () => {
		const b = emptyBoard();
		const words = node(b, "text");
		const p = node(b, "picture", "generate");
		const v = node(b, "video", "generate");
		const other = node(b, "voice");
		b.edges.push(makeEdge({ node: words.id, port: "out" }, { node: p.id, port: "prompt" }));
		b.edges.push(makeEdge({ node: p.id, port: "out" }, { node: v.id, port: "start" }));
		b.edges.push(makeEdge({ node: words.id, port: "out" }, { node: v.id, port: "prompt" }));
		const places = tidyLayout(b);
		for (const n of b.nodes) Object.assign(n, places[n.id]);
		expect(overlapping(b)).toEqual([]);
		expect(words.x < p.x && p.x < v.x).toBe(true);
		// the words' wire to the video runs between their middles: the picture is not on that line
		const mid = (n: typeof words) => n.y + guessSize(n).h / 2;
		const lo = Math.min(mid(words), mid(v));
		const hi = Math.max(mid(words), mid(v));
		expect(p.y > hi || p.y + guessSize(p).h < lo).toBe(true);
		// the card on its own sits under the chain
		expect(other.y).toBeGreaterThan(Math.max(...[words, p, v].map((n) => n.y + guessSize(n).h)));
	});
	test("the store's «Tidy» is one undo step", () => {
		S().openFor("p", undefined);
		for (let i = 0; i < 4; i++) S().addNode("text", { x: i * 7, y: 0 });
		const before = JSON.stringify(board().nodes.map((n) => [n.x, n.y]));
		S().tidy();
		S().undo();
		expect(JSON.stringify(board().nodes.map((n) => [n.x, n.y]))).toBe(before);
	});
});

describe("the board's one «Run»", () => {
	test("makes what is not made or out of date, once; a chain that waits for the person does not hold the others", () => {
		const b = emptyBoard();
		const text = node(b, "text");
		text.params.text = "Hi";
		const voice = node(b, "voice");
		b.edges.push(makeEdge({ node: text.id, port: "out" }, { node: voice.id, port: "text" }));
		const lip = node(b, "lipsync");
		b.edges.push(makeEdge({ node: voice.id, port: "out" }, { node: lip.id, port: "sound" }));
		const pic = node(b, "picture", "generate");
		text.output = { type: "text", text: "Hi", madeAt: 1, sig: nodeSig(b, text.id) };
		const plan = planBoard(b);
		expect(plan.steps.map((s) => s.nodeId).sort()).toEqual([voice.id, pic.id].sort());
		expect(plan.blocked).toEqual([{ nodeId: lip.id, reason: "input", ports: ["face"] }]);
		// once made, nothing runs again; a changed input makes only what comes after it stale
		voice.output = { type: "audio", mediaId: "v", madeAt: 1, sig: nodeSig(b, voice.id) };
		pic.output = { type: "picture", mediaId: "p", madeAt: 1, sig: nodeSig(b, pic.id) };
		voice.output.sig = nodeSig(b, voice.id);
		expect(planBoard(b).steps).toEqual([]);
		text.params.text = "Hello";
		text.output = { type: "text", text: "Hello", madeAt: 2, sig: nodeSig(b, text.id) };
		expect(freshness(b, voice.id)).toBe("stale");
		expect(freshness(b, pic.id)).toBe("fresh");
		expect(planBoard(b).steps.map((s) => s.nodeId)).toEqual([voice.id]);
	});
});

describe("ready chains", () => {
	test("each builds wired, laid out, nothing on anything, in one step of the store", () => {
		for (const r of RECIPES) {
			S().unload();
			S().openFor("p", undefined);
			const built = buildRecipe(r, { x: 0, y: 0 }, (kind) => kind === "video");
			S().addGraph(built.nodes, built.edges);
			expect(board().nodes.length).toBe(r.nodes.length);
			expect(board().edges.length).toBe(r.wires.length);
			expect(overlapping(board())).toEqual([]);
			S().undo();
			expect(board().nodes.length).toBe(0);
		}
		const dub = buildRecipe(RECIPES.find((r) => r.id === "dub") as (typeof RECIPES)[number], { x: 0, y: 0 }, () => true);
		expect(dub.nodes[0].mode).toBe("media");
		const anim = buildRecipe(RECIPES.find((r) => r.id === "animate") as (typeof RECIPES)[number], { x: 0, y: 0 }, () => false);
		expect(anim.nodes[0].mode).toBe("file");
	});
});

describe("«В канве»: the chain for what is chosen", () => {
	const pic = (id: string) => ({ mediaId: id, type: "image" as const });
	const clip = { mediaId: "c", type: "video" as const, clip: { elementId: "e", trackId: "t", trim: { from: 1, length: 3 } } };
	test("one picture → animation or lipsync; two → first and last frame; several → references; a clip → four chains", () => {
		expect(pickChains([pic("a")])).toEqual(["animate", "clip-lipsync"]);
		expect(pickChains([pic("a"), pic("b")])).toEqual(["frames", "refs"]);
		expect(pickChains([pic("a"), pic("b"), pic("c")])).toEqual(["refs"]);
		expect(pickChains([clip])).toEqual(["extend", "clip-lipsync", "motion", "restyle"]);
		expect(pickChains([clip, clip])).toEqual([]);
		const two = buildPickChain("frames", [pic("a"), pic("b")], { x: 0, y: 0 }, () => true);
		const v = two.nodes.find((n) => n.kind === "video");
		expect(two.edges.map((e) => e.to.port).sort()).toEqual(["end", "start"]);
		expect(v?.mode).toBe("generate");
		const refs = buildPickChain("refs", [pic("a"), pic("b"), pic("c")], { x: 0, y: 0 }, () => true);
		expect(refs.edges.filter((e) => e.to.port === "refs")).toHaveLength(3);
		const b: Board = { ...emptyBoard(), nodes: refs.nodes, edges: refs.edges };
		expect(overlapping(b)).toEqual([]);
	});
	test("a photo and the timeline prompt open a ready Voice and Lipsync graph", () => {
		const graph = buildPickChain("clip-lipsync", [pic("a")], { x: 0, y: 0 }, () => false, "Hello from the photo");
		const voice = graph.nodes.find((node) => node.id === graph.first);
		const photo = graph.nodes.find((node) => node.kind === "picture");
		expect(voice).toMatchObject({ kind: "voice", params: { text: "Hello from the photo" } });
		expect(photo?.source).toEqual({ from: "media", id: "a" });
		expect(graph.edges.find((edge) => edge.to.port === "face")?.from.node).toBe(photo?.id);
		expect(graph.edges.find((edge) => edge.to.port === "sound")?.from.node).toBe(voice?.id);
	});
	test("a selected recording goes straight into Lipsync without an unnecessary Voice job", () => {
		const items = [pic("a"), { mediaId: "recording", type: "audio" as const }];
		expect(pickChains(items)).toEqual(["clip-lipsync"]);
		const graph = buildPickChain("clip-lipsync", items, { x: 0, y: 0 }, () => false);
		expect(graph.nodes.map((node) => node.kind)).toEqual(["picture", "audio", "lipsync"]);
		const audio = graph.nodes.find((node) => node.kind === "audio");
		expect(audio?.source).toEqual({ from: "media", id: "recording" });
		expect(graph.edges.find((edge) => edge.to.port === "sound")).toMatchObject({ from: { node: audio?.id }, to: { node: graph.first } });
	});
	test("a timeline clip keeps its piece; each clip chain is wired with the field to fill first", () => {
		const ext = buildPickChain("extend", [clip], { x: 0, y: 0 }, () => false);
		const held = ext.nodes.find((n) => n.kind === "video" && n.mode === "timeline");
		expect(held?.source).toMatchObject({ from: "clip", elementId: "e", trim: { from: 1, length: 3 } });
		expect(ext.nodes.find((n) => n.id === ext.first)?.params.mode).toBe("extend");
		const talk = buildPickChain("clip-lipsync", [clip], { x: 0, y: 0 }, () => false);
		expect(talk.nodes.find((n) => n.id === talk.first)?.kind).toBe("voice");
		expect(talk.edges.map((e) => e.to.port).sort()).toEqual(["face", "sound"]);
		const motion = buildPickChain("motion", [clip], { x: 0, y: 0 }, () => false);
		expect(motion.nodes.find((n) => n.id === motion.first)).toMatchObject({ kind: "picture", mode: "file" });
		expect(motion.nodes.find((n) => n.kind === "video" && n.mode === "generate")?.params.mode).toBe("reference");
		expect(motion.edges.map((e) => e.to.port).sort()).toEqual(["clip", "refs"]);
		const restyle = buildPickChain("restyle", [clip], { x: 0, y: 0 }, () => false);
		expect(restyle.nodes.find((n) => n.id === restyle.first)?.kind).toBe("text");
		expect(restyle.nodes.find((n) => n.kind === "video" && n.mode === "generate")?.params.mode).toBe("reference");
	});
	test("motion and restyle recipes are offered only when their Reference worker is available", () => {
		const have = (mode: string) => ["image", "frames", "reference", "extend"].includes(mode);
		expect(runnableChains(pickChains([clip]), have)).toEqual(["extend", "clip-lipsync", "motion", "restyle"]);
		expect(runnableChains(pickChains([clip]), (mode) => mode === "extend")).toEqual(["extend", "clip-lipsync"]);
		expect(runnableChains(pickChains([clip]), () => true)).toEqual(["extend", "clip-lipsync", "motion", "restyle"]);
		expect(runnableChains(pickChains([pic("a")]), () => false)).toEqual(["clip-lipsync"]);
		expect(runnableChains(pickChains([pic("a"), pic("b")]), (mode) => mode === "frames")).toEqual(["frames"]);
	});
});

describe("for pros: branch, copy a chain, own chains", () => {
	test("«Try another model»: a copy fed by the same wires, under it, nothing made; one undo step", () => {
		S().openFor("p", undefined);
		const p = S().addNode("picture", { x: 0, y: 0 }, { mode: "generate" });
		const { id: v } = S().addAfter(p, "video", "start", { mode: "generate", params: { model: "m1" } });
		const copy = S().branchNode(v) as string;
		const c = board().nodes.find((n) => n.id === copy);
		expect(c?.params.model).toBe("m1");
		expect(board().edges.filter((e) => e.to.node === copy).map((e) => e.from.node)).toEqual([p]);
		expect(overlapping(board())).toEqual([]);
		S().undo();
		expect(board().nodes.some((n) => n.id === copy)).toBe(false);
	});
	test("a chain copied (⌥-drag) keeps its inner wires and its feeds; a saved chain builds again", () => {
		S().openFor("p", undefined);
		const t0 = S().addNode("text", { x: 0, y: 0 }, { params: { text: "Hi" } });
		const { id: voice } = S().addAfter(t0, "voice", "text");
		const { id: lip } = S().addAfter(voice, "lipsync", "sound");
		const copies = S().copyChain([voice, lip]);
		expect(copies).toHaveLength(2);
		const inner = board().edges.filter((e) => copies.includes(e.from.node) && copies.includes(e.to.node));
		const fed = board().edges.filter((e) => e.from.node === t0);
		expect(inner).toHaveLength(1);
		expect(fed).toHaveLength(2);
		expect(overlapping(board())).toEqual([]);
		const saved: SavedChain = { id: "c1", name: "Voice → Lipsync", nodes: [{ key: "a", kind: "voice", params: { text: "x" }, x: 0, y: 0 }, { key: "b", kind: "lipsync", params: {}, x: 400, y: 0 }], wires: [["a", "b", "sound"]] };
		const built = buildSaved(saved, { x: 0, y: 0 });
		expect(built.nodes.map((n) => n.kind)).toEqual(["voice", "lipsync"]);
		expect(built.edges[0].to.port).toBe("sound");
		expect(chainOf(board(), t0).sort()).toEqual([t0, voice, lip, ...copies].sort());
	});
});

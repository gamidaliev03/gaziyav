// videos make, each one press away, already wired and laid out by «Tidy», the first field to fill named. Pure: the
// board's window builds the chain with the store's addGraph (one ⌘Z takes it back).
import type { VideoMode } from "@/fal/video";
import { guessSize, tidyLayout } from "./components/flow";
import { type Board, type BoardEdge, type BoardNode, emptyBoard, makeEdge, makeNode, type NodeKind, type NodeMode } from "./model";

export type RecipeId = "picture" | "talking" | "dub" | "animate";

export interface Recipe {
	id: RecipeId;
	/** English, shown through t(). */
	title: string;
	line: string;
	/** The steps; a «pick» node takes its value from Media when Media has one of its kind, else from a file. */
	nodes: Array<{ key: string; kind: NodeKind; mode?: NodeMode | "pick" }>;
	/** [from, to, the port of `to`]. */
	wires: Array<[string, string, string]>;
	/** The node whose field is filled first (it gets the focus). */
	first: string;
}

export const RECIPES: readonly Recipe[] = [
	{ id: "picture", title: "Picture from an idea", line: "Describe it — get a picture", nodes: [{ key: "p", kind: "picture", mode: "generate" }], wires: [], first: "p" },
	{
		id: "talking",
		title: "Talking video",
		line: "A picture comes alive and says your words",
		nodes: [
			{ key: "p", kind: "picture", mode: "generate" },
			{ key: "v", kind: "video", mode: "generate" },
			{ key: "s", kind: "voice" },
			{ key: "l", kind: "lipsync" },
		],
		wires: [
			["p", "v", "start"],
			["v", "l", "face"],
			["s", "l", "sound"],
		],
		first: "p",
	},
	{
		id: "dub",
		title: "Dub a clip",
		line: "Your clip speaks another language",
		nodes: [
			{ key: "c", kind: "video", mode: "pick" },
			{ key: "d", kind: "dub" },
		],
		wires: [["c", "d", "video"]],
		first: "c",
	},
	{
		id: "animate",
		title: "Clip from a picture",
		line: "Your picture starts to move",
		nodes: [
			{ key: "p", kind: "picture", mode: "pick" },
			{ key: "v", kind: "video", mode: "generate" },
		],
		wires: [["p", "v", "start"]],
		first: "p",
	},
];

export const recipeById = (id: string): Recipe | undefined => RECIPES.find((r) => r.id === id);

/**
 * The chain's nodes and wires, laid out from `at` (board units). `hasMedia(kind)`: Media holds something of that kind
 * (then a «pick» node picks from Media, else it asks for a file).
 */
export function buildRecipe(recipe: Recipe, at: { x: number; y: number }, hasMedia: (kind: NodeKind) => boolean): { nodes: BoardNode[]; edges: BoardEdge[]; first: string } {
	const board: Board = emptyBoard();
	const byKey = new Map<string, BoardNode>();
	for (const s of recipe.nodes) {
		const mode: NodeMode | undefined = s.mode === "pick" ? (hasMedia(s.kind) ? "media" : "file") : s.mode;
		const n = makeNode(s.kind, { x: at.x, y: at.y }, mode ? { mode } : {});
		byKey.set(s.key, n);
		board.nodes.push(n);
	}
	for (const [a, b, port] of recipe.wires) {
		const from = byKey.get(a);
		const to = byKey.get(b);
		if (from && to) board.edges.push(makeEdge({ node: from.id, port: "out" }, { node: to.id, port }));
	}
	const sizes = Object.fromEntries(board.nodes.map((n) => [n.id, guessSize(n)]));
	const places = tidyLayout(board, sizes, { origin: at });
	const nodes = board.nodes.map((n) => ({ ...n, ...(places[n.id] ?? {}) }));
	return { nodes, edges: board.edges, first: byKey.get(recipe.first)?.id ?? nodes[0].id };
}

// ─── «В канве»: a chain for what is chosen (a result card, Media, the timeline) ──────────────────────────────────

/** One chosen item: a Media item, or a timeline clip's piece (then the card takes that piece, as «From the timeline»). */
export interface PickItem {
	mediaId: string;
	type: "image" | "video" | "audio";
	name?: string;
	clip?: { elementId: string; trackId: string; trim?: { from: number; length: number } };
}

export type PickChainId = "animate" | "frames" | "refs" | "extend" | "clip-lipsync" | "motion" | "restyle";

/** The chains offered for a choice, by English title for t() (the first is the one a plain «В канве» builds). */
export const PICK_CHAINS: Record<PickChainId, { title: string; line: string }> = {
	animate: { title: "Video from the picture", line: "The picture starts to move" },
	frames: { title: "Video between two frames", line: "From the first picture to the second" },
	refs: { title: "Video from these pictures", line: "All of them as references" },
	extend: { title: "Continue the clip", line: "More of the same shot, from its last frame" },
	"clip-lipsync": { title: "Make it talk", line: "The clip says your words" },
	motion: { title: "Use as a motion reference", line: "Generate from a picture and a reference clip" },
	restyle: { title: "New video from this clip", line: "The clip as the reference, your words for the rest" },
};

/** What can be made of a choice: pictures (one, two, several) or one clip. Anything else: nothing. */
export function pickChains(items: readonly PickItem[]): PickChainId[] {
	const pictures = items.filter((i) => i.type === "image");
	const clips = items.filter((i) => i.type === "video");
	const sounds = items.filter((i) => i.type === "audio");
	if (sounds.length) return sounds.length === 1 && pictures.length + clips.length === 1 ? ["clip-lipsync"] : [];
	if (clips.length === 1 && !pictures.length) return ["extend", "clip-lipsync", "motion", "restyle"];
	if (clips.length) return [];
	if (pictures.length === 1) return ["animate", "clip-lipsync"];
	if (pictures.length === 2) return ["frames", "refs"];
	return pictures.length > 2 ? ["refs"] : [];
}

/** The video tab a chain's generated clip runs on: with the Modal catalog there may be no worker for it at all. */
export const PICK_CHAIN_MODE: Partial<Record<PickChainId, VideoMode>> = {
	animate: "image",
	frames: "frames",
	refs: "reference",
	extend: "extend",
	motion: "reference",
	restyle: "reference",
};

/**
 * The choices that can really run: a chain whose generated clip needs a video tab with no Modal worker is never offered
 * in a menu (a menu item is a promise of a real run — the same rule generate/handover.ts follows). Built chains stay
 * buildable, so a saved board with one is still read.
 */
export function runnableChains(ids: readonly PickChainId[], hasMode: (mode: VideoMode) => boolean): PickChainId[] {
	return ids.filter((id) => {
		const mode = PICK_CHAIN_MODE[id];
		return !mode || hasMode(mode);
	});
}

/** A card holding a chosen item: the Media item, or the timeline clip's piece. */
function heldNode(item: PickItem, at: { x: number; y: number }): BoardNode {
	const kind: NodeKind = item.type === "image" ? "picture" : item.type;
	if (item.clip)
		return makeNode(kind, at, {
			mode: "timeline",
			source: { from: "clip", elementId: item.clip.elementId, trackId: item.clip.trackId, mediaId: item.mediaId, name: item.name ?? "", type: item.type, ...(item.clip.trim && { trim: item.clip.trim }) },
		});
	return makeNode(kind, at, { mode: "media", source: { from: "media", id: item.mediaId } });
}

/** The chain for a choice, wired and laid out from `at`; `first`: the card whose field is filled first. */
export function buildPickChain(id: PickChainId, items: readonly PickItem[], at: { x: number; y: number }, hasMedia: (kind: NodeKind) => boolean, voiceText?: string): { nodes: BoardNode[]; edges: BoardEdge[]; first: string; name: string } {
	const nodes: BoardNode[] = [];
	const edges: BoardEdge[] = [];
	const add = (n: BoardNode) => {
		nodes.push(n);
		return n;
	};
	const wire = (a: BoardNode, b: BoardNode, port: string) => {
		edges.push(makeEdge({ node: a.id, port: "out" }, { node: b.id, port }));
	};
	const pictures = items.filter((i) => i.type === "image").map((i) => add(heldNode(i, at)));
	const clip = items.find((i) => i.type === "video");
	const held = clip ? add(heldNode(clip, at)) : undefined;
	const video = (mode?: string) => add(makeNode("video", at, { mode: "generate", params: mode ? { mode } : {} }));
	let first: BoardNode;
	switch (id) {
		case "animate":
		case "frames": {
			const v = video();
			for (const [i, p] of pictures.slice(0, 2).entries()) wire(p, v, i === 0 ? "start" : "end");
			first = v;
			break;
		}
		case "refs": {
			const v = video();
			for (const p of pictures) wire(p, v, "refs");
			first = v;
			break;
		}
		case "extend": {
			const v = video("extend");
			if (held) wire(held, v, "clip");
			first = v;
			break;
		}
		case "clip-lipsync": {
			const selectedSound = items.find((item) => item.type === "audio");
			const sound = add(selectedSound ? heldNode(selectedSound, at) : makeNode("voice", at, voiceText ? { params: { text: voiceText } } : undefined));
			const lip = add(makeNode("lipsync", at));
			const face = held ?? pictures[0];
			if (face) wire(face, lip, "face");
			wire(sound, lip, "sound");
			first = selectedSound ? lip : sound;
			break;
		}
		case "motion": {
			const pic = add(makeNode("picture", at, { mode: hasMedia("picture") ? "media" : "file" }));
			const v = video("reference");
			wire(pic, v, "refs");
			if (held) wire(held, v, "clip");
			first = pic;
			break;
		}
		case "restyle": {
			const words = add(makeNode("text", at));
			const v = video("reference");
			wire(words, v, "prompt");
			if (held) wire(held, v, "clip");
			first = words;
			break;
		}
	}
	const board: Board = { ...emptyBoard(), nodes, edges };
	const sizes = Object.fromEntries(nodes.map((n) => [n.id, guessSize(n)]));
	const places = tidyLayout(board, sizes, { origin: at });
	return { nodes: nodes.map((n) => ({ ...n, ...(places[n.id] ?? {}) })), edges, first: first.id, name: PICK_CHAINS[id].title };
}

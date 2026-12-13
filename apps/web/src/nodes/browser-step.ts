import { type Board, type BoardNode, edgesInto, modeOf, nodeById } from "./model";

/** The browser opens one editable step. Media files are selected separately in Studio. */
export function browserStep(board: Board, node: BoardNode) {
	const task = node.kind === "voice" ? "wavevoice" : node.kind === "picture" ? "image"
		: node.kind === "audio" || node.kind === "text" ? null : node.kind;
	const port = node.kind === "voice" ? "text" : node.kind === "text" ? "idea" : "prompt";
	const edge = edgesInto(board, node.id).find((item) => item.to.port === port);
	const source = edge && nodeById(board, edge.from.node);
	const inline = port === "text" ? node.params.text : node.params.prompt;
	// A connected but empty input must never send a previous inline prompt.
	const words = edge ? (source && modeOf(source) === "typed" ? source.params.text : source?.output?.text) : inline;
	const prompt = typeof words === "string" ? words : "";
	const extra = port === "idea" && edge && typeof inline === "string" ? inline : "";
	return { task, port, wired: !!edge, prompt: [prompt, extra].filter(Boolean).join("\n") } as const;
}

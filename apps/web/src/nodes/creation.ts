import type { EditorCore } from "@/core";
import type { CreationIntent, CreationMode } from "@/creation/intent";
import { resultScope } from "@/web/result-scope";
import { type Board, type BoardNode, edgesInto, nodeById, nodeSig, modeOf, OUT_TYPE } from "./model";
import { boardOf, useNodesStore } from "./store";

export async function nodeCreation(editor: EditorCore, board: Board, node: BoardNode, prompt: string): Promise<CreationIntent> {
	const scope = resultScope(editor);
	const project = editor.project.getActiveOrNull();
	const sig = nodeSig(board,node.id);
	const files: Record<string,File[]> = {};
	const assets: Record<string,string[]> = {};
	const pool = editor.media.getAssets();
	const unchanged = () => {
		const state = useNodesStore.getState();
		const current = boardOf(state,board.id);
		return !!scope && !!current && state.projectId === project?.metadata.id &&
			resultScope(editor) === scope && nodeSig(current,node.id) === sig;
	};
	for (const edge of edgesInto(board,node.id)) {
		const from = nodeById(board,edge.from.node);
		const port = edge.to.port;
		if (!from || port === "prompt" || port === "text" || port === "idea") continue;
		const source = modeOf(from) === "generate" ? undefined : from.source;
		const id = source?.from === "media" ? source.id : source?.from === "clip" ? source.mediaId : from.output?.mediaId;
		const asset = pool.find(a => a.id === id);
		if (!asset) throw Error("missing");
		const trim = source?.from === "clip" ? source.trim : from.output?.trim;
		const audio = port === "sound";
		const role = port === "end" ? "lastImage" : port === "refs" ? "images" : audio ? "audio" : asset.type;
		if (trim || (audio && asset.type === "video")) {
			// Do not send the rest of the source when only a segment was wired.
			const { prepareSpan, voiceSample } = await import("@/web/lipsync/media");
			const start = trim?.from ?? 0;
			const duration = trim?.length ?? asset.duration;
			if (!duration || !unchanged()) throw Error("missing");
			const { file } = await (audio ? voiceSample : prepareSpan)(asset.file,start,duration);
			(files[role] ??= []).push(new File([file],audio ? "speech.wav" : "shot.mp4",{type:audio ? "audio/wav" : "video/mp4"}));
		} else (assets[role] ??= []).push(asset.id);
	}
	if (!unchanged()) throw Error("stale");
	const have = (key:string) => !!(assets[key]?.length || files[key]?.length);
	const mode: CreationMode = node.kind === "voice" ? "speech" : node.kind === "picture" ? have("images") ? "retouch" : "picture" :
		node.kind === "lipsync" ? have("image") ? "avatar" : "sync" :
		have("lastImage") ? "frames" : have("image") && have("audio") ? "avatar" :
		have("image") && have("video") ? "motion" : have("video") ? node.params.mode === "extend" ? "extend" : "edit" :
		have("images") || have("audio") ? "reference" : have("image") ? "image" : "text";
	const type = OUT_TYPE[node.kind];
	const outputType = type === "picture" ? "image" : type === "text" ? undefined : type;
	return {
		mode, prompt, assets, files, outputType,
		modelId: typeof node.params.model === "string" ? node.params.model : undefined,
		onTake: asset => {
			if (!unchanged() || asset.type !== outputType || !editor.media.getAssets().some(a => a.id === asset.id)) return false;
			useNodesStore.getState().setOutput(node.id, {
				type, mediaId: asset.id, name: asset.name, seconds:asset.duration, model:asset.creation?.modelId, madeAt:Date.now(), sig,
			}, board.id);
			return true;
		},
	};
}

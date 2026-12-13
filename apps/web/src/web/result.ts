import { AddMediaAssetCommand, AddTrackCommand, BatchCommand, type Command, InsertElementCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { processMediaAssets, type ProcessedMediaAsset } from "@/media/processing";
import { stillDuration } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { endOnFrame } from "@/timeline/frame-grid";
import { mediaTime, mediaTimeFromSeconds } from "@/wasm";

export type ResultKind = "audio" | "image" | "video";

export function resultScope(editor: EditorCore) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	return project && scene ? JSON.stringify([project.metadata.id, scene.id, editor.project.getSessionRevision(), editor.media.getSessionToken()]) : null;
}

// The preview belongs to the workspace that received it, even if Apply runs after a switch.
export async function placeResult(
	editor: EditorCore, result: File | File[], kind: ResultKind, signal: AbortSignal,
	progress: (n: number) => void, scope: string | null,
) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	const revision = editor.command.getRevision();
	const start = editor.playback.getCurrentTime();
	const files = Array.isArray(result) ? result : [result];
	if (!project || !scene || !scope) throw new Error("stale");
	if (!files.length || (files.length > 1 && kind !== "image")) throw new Error("format");
	function check() {
		signal.throwIfAborted();
		if (scope !== resultScope(editor) || editor.command.getRevision() !== revision ||
			(files.length > 1 && editor.playback.getCurrentTime() !== start)) throw new Error("stale");
	}
	const assets: ProcessedMediaAsset[] = [];
	let committed = false;
	try {
		for (const file of files) {
			check();
			const [asset] = await processMediaAssets({ files: [file] });
			if (!asset) throw new Error("format");
			assets.push(asset);
			check();
			if (asset.type !== kind || (kind !== "image" && !(asset.duration && asset.duration > 0))) throw new Error("format");
			progress(assets.length / files.length);
		}
		check();
		const commands: Command[] = [];
		let trackId: string | undefined;
		if (files.length > 1) {
			// One contiguous row. Leave any existing edit untouched under the transparent photos.
			const { main, overlay } = scene.tracks;
			if (!start && !main.elements.length && !main.hidden && !main.locked && !overlay.length) trackId = main.id;
			else {
				const row = new AddTrackCommand({ type: "video", index: 0 });
				commands.push(row);
				trackId = row.getTrackId();
			}
		}
		let startTime = start;
		for (const asset of assets) {
			const add = new AddMediaAssetCommand({ projectId: project.metadata.id, sceneId: scene.id, asset: { ...asset, origin: "result" } });
			const element = buildElementFromMedia({
				mediaId: add.getAssetId(), mediaType: kind, name: asset.name, startTime,
				duration: asset.duration ? mediaTimeFromSeconds({ seconds: asset.duration }) : stillDuration(),
			});
			if (trackId) {
				element.duration = endOnFrame({ ...element, id: add.getAssetId() }, project.settings.fps).duration;
				startTime = mediaTime({ ticks: startTime + element.duration });
			}
			commands.push(add, new InsertElementCommand({
				element, placement: trackId ? { mode: "explicit", trackId } :
					{ mode: "auto", trackType: kind === "audio" ? "audio" : "video" },
			}));
		}
		committed = editor.command.executeWithStatus({ command: new BatchCommand(commands) }).status === "committed";
		if (!committed) throw new Error("placement");
	} finally {
		if (!committed) for (const asset of assets) {
			for (const url of [asset.url, asset.thumbnailUrl]) if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
		}
	}
}

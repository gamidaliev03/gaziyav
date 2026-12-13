// The demo's sample project: three seascape clips on the main track, a voice line and a music bed under them, a
// title over the start — made by script/web-demo.sh (ffmpeg and the Mac's `say`), shipped with the site in sample/.
// The project is built with the editor's own commands, as the user would build it, then kept in the browser (the demo's
// own IndexedDB / OPFS names): each explicit sample request builds an independent project.
import { EditorCore } from "@/core";
import { importToMedia, placeOnTimeline } from "@/studio/client/editor-bridge";

import { TEXT_PRESETS } from "@/text/presets";
import { buildPresetElement } from "@/text/insert-preset";

import { downloadSample, SAMPLE_FILES } from "./sample-download";

export async function buildSample({ ru, onStep, signal, onLoaded }: {
	ru: boolean;
	onStep: (done: number, total: number, label?: string) => void;
	signal?: AbortSignal;
	onLoaded?: () => void;
}): Promise<string> {
	const files = await downloadSample({ ru, onStep, signal });
	signal?.throwIfAborted();
	onLoaded?.();
	const editor = EditorCore.getInstance();
	const total = files.length * 2 + 1;
	const preparing = ru ? "Собираем дорожки…" : "Building tracks…";
	onStep(files.length, total, preparing);
	const id = await editor.project.createNewProject({ name: ru ? "Пример" : "Sample", canvasSize: { width: 1280, height: 720 } });
	let at = 0;
	let done = files.length;
	for (const [index, file] of files.entries()) {
		const asset = await importToMedia(editor, file, undefined, "source");
		const spec = SAMPLE_FILES[index];
		if (spec.kind === "video") {
			placeOnTimeline(editor, asset, at);
			at += asset.duration ?? 4;
		} else {
			placeOnTimeline(editor, asset, spec.file.startsWith("voice") ? 0.6 : 0);
		}
		onStep(++done, total, preparing);
	}
	const preset = TEXT_PRESETS.find((p) => p.id === "title-sub") ?? TEXT_PRESETS[0];
	if (preset) {
		const { element } = await buildPresetElement({ editor, preset, content: ru ? "Последний свет" : "Last light", at: 0 });
		editor.timeline.insertElement({ element, placement: { mode: "auto" } });
	}
	// the sample is where the visitor starts: its building is not an undo step of theirs
	editor.command.clear();
	editor.selection.clearSelection();
	await editor.project.saveCurrentProject();
	onStep(total, total);
	return id;
}

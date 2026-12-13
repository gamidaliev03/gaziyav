// Captions from speech with the local recognizer (default engine of the Captions tab).
// Returns null when whisper-cli or its model is not installed, so the panel can fall back to in-browser Whisper.
import { t as translate } from "@/i18n";
import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline";
import type { CaptionChunk } from "@/transcription/types";
import { engineStatus } from "./client";
import { selectedSpeechClip, transcribeTimeline, wordsToCaptionChunks } from "./timeline";

export async function generateLocalCaptions({
	editor,
	language = "auto",
	target,
	wholeTimeline,
	signal,
	onStep,
	maxWords,
}: {
	editor: EditorCore;
	language?: string;
	target?: ElementRef;
	wholeTimeline?: boolean;
	signal?: AbortSignal;
	onStep?: (step: string) => void;
	/** Words per caption line (the panel's «Words per line»). */
	maxWords?: number;
}): Promise<CaptionChunk[] | null> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const selection = editor.selection.getSelectedElements();
	const source = wholeTimeline ? undefined : target ?? (selectedSpeechClip(editor) ? selection[0] : undefined);
	const status = await engineStatus();
	signal?.throwIfAborted();
	if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
		throw new Error("The open timeline changed before speech recognition could start.");
	}
	// Not installed yet: the one-click install of the speech model (in place) instead of a silent in-browser download.
	if (!status.available && !status.needsDownload) return null;
	const t = await transcribeTimeline({
		editor,
		language,
		target: source,
		wholeTimeline: !source,
		signal,
		title: "Captions from speech",
		onProgress: (stage, progress) => {
			const label = translate(stage).replace(/(?:\.{3}|…)+$/, "");
			onStep?.(progress != null && progress > 0 && progress < 1 ? `${label} ${Math.round(progress * 100)}%` : `${label}…`);
		},
	});
	if (t.words.length === 0) throw new Error("No speech found. Check that the clip has a voice and its sound is on.");
	// A caption never runs past the speech it was heard in (the clip, or the end of the timeline).
	return wordsToCaptionChunks(t.words, maxWords)
		.filter((c) => c.startTime < t.to - 0.01)
		.map((c) => (c.startTime + c.duration > t.to ? { ...c, duration: Math.max(0.05, t.to - c.startTime) } : c));
}

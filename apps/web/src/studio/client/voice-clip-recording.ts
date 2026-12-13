// A picked timeline recording is its audible source span, never the complete source asset.
// Materialize the trimmed/retimed WAV in Media so retries and restored drafts re-upload the same sound.
import type { Source } from "@/cloud/components/source-pick";
import type { EditorCore } from "@/core";
import { getSourceTimeAtClipTime, getTimelineDurationForSourceSpan } from "@/retime/resolve";
import { renderRetimedBuffer } from "@/retime/audio-stretch";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { useStudioStore, type Speech } from "./studio-store";
import { uploadOnce } from "./api";
import { processMediaAssets } from "@/media/processing";

type ClipSource = Extract<Source, { from: "clip" }>;
const SAMPLE_RATE = 44100;

function encodeRecording(buffer: AudioBuffer): ArrayBuffer {
	const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
	const bytes = new ArrayBuffer(44 + buffer.length * 2);
	const view = new DataView(bytes);
	const text = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
	};
	text(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true); text(8, "WAVE");
	text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
	view.setUint16(22, 1, true); view.setUint32(24, buffer.sampleRate, true);
	view.setUint32(28, buffer.sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
	text(36, "data"); view.setUint32(40, buffer.length * 2, true);
	for (let i = 0; i < buffer.length; i++) {
		let sample = 0;
		for (const channel of channels) sample += channel[i] / channels.length;
		view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
	}
	return bytes;
}

export async function renderClipRecording(editor: EditorCore, picked: ClipSource, signal?: AbortSignal): Promise<{
	file: File;
	seconds: number;
	recordingSource: NonNullable<Speech["recordingSource"]>;
}> {
	signal?.throwIfAborted();
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const element = tracks && [tracks.main, ...tracks.overlay, ...tracks.audio]
		.filter((track) => !picked.trackId || track.id === picked.trackId)
		.flatMap((track) => track.elements as TimelineElement[])
		.find((item) => item.id === picked.elementId && "mediaId" in item && item.mediaId === picked.mediaId);
	const asset = editor.media.getAssets().find((item) => item.id === picked.mediaId);
	if (!element || (element.type !== "audio" && element.type !== "video") || !asset?.file) {
		throw new Error("This audio file is not available any more. Import it again.");
	}
	const retime = element.retime;
	const clipSeconds = element.duration / TICKS_PER_SECOND;
	const from = picked.trim?.from ?? element.trimStart / TICKS_PER_SECOND;
	const length = picked.trim?.length ?? getSourceTimeAtClipTime({ clipTime: clipSeconds, duration: clipSeconds, retime });
	if (!Number.isFinite(from) || from < 0 || !Number.isFinite(length) || length <= 0) {
		throw new Error("This clip has no sound of its own.");
	}
	const seconds = getTimelineDurationForSourceSpan({ sourceSpan: length, retime });
	const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
	const bytes = await asset.file.arrayBuffer();
	signal?.throwIfAborted();
	const decoded = await context.decodeAudioData(bytes);
	signal?.throwIfAborted();
	// Do not silently pad a stale/out-of-bounds pick with silence.
	if (from + length > decoded.duration + 1 / SAMPLE_RATE) throw new Error("This clip has no sound of its own.");
	const rendered = await renderRetimedBuffer({
		audioContext: context,
		sourceBuffer: decoded,
		trimStart: from,
		clipDuration: seconds,
		retime,
		maintainPitch: retime?.maintainPitch,
	});
	signal?.throwIfAborted();
	const name = asset.name.replace(/\.[^.]+$/, "") + " (clip).wav";
	return {
		file: new File([encodeRecording(rendered)], name, { type: "audio/wav" }),
		seconds: rendered.duration,
		recordingSource: { elementId: element.id, mediaId: asset.id, name: asset.name, from, length },
	};
}

export async function setVoiceFromClip(editor: EditorCore, key: string, picked: ClipSource, signal?: AbortSignal): Promise<void> {
	const projectId = key.split("|")[0];
	const ensureCurrent = () => {
		signal?.throwIfAborted();
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId) {
			throw new DOMException("Project changed", "AbortError");
		}
	};
	ensureCurrent();
	const rendered = await renderClipRecording(editor, picked, signal);
	ensureCurrent();
	const file = rendered.file;
	const up = await uploadOnce(["voiceclip", projectId, picked.mediaId, file.size, file.lastModified].join(":"), file);
	ensureCurrent();
	if (!up.hasAudio) throw new Error("This file has no sound");
	const [processed] = await processMediaAssets({ files: [file] });
	ensureCurrent();
	if (!processed) throw new Error("This audio file is not available any more. Import it again.");
	const saved = await editor.media.addMediaAsset({ projectId, asset: processed });
	ensureCurrent();
	if (!saved) throw new Error("This audio file is not available any more. Import it again.");
	useStudioStore.getState().patch(key, {
		voice: "file",
		voiceName: file.name,
		speech: {
			fileId: up.fileId,
			mediaId: saved.id,
			name: file.name,
			seconds: rendered.seconds,
			text: "",
			voiceId: "file",
			recordingSource: rendered.recordingSource,
		},
	});
}

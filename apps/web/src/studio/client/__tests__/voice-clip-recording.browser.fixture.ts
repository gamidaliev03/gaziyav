import { renderClipRecording, setVoiceFromClip } from "@/studio/client/voice-clip-recording";
import { getTimelineDurationForSourceSpan } from "@/retime/resolve";
import type { EditorCore } from "@/core";
import type { RetimeConfig } from "@/timeline";

function wavFile() {
	const rate = 16000;
	const data = new ArrayBuffer(44 + rate * 8 * 2);
	const v = new DataView(data);
	const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
	put(0, "RIFF"); v.setUint32(4, data.byteLength - 8, true); put(8, "WAVE");
	put(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
	v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
	put(36, "data"); v.setUint32(40, data.byteLength - 44, true);
	for (let i = 0; i < rate * 8; i++) {
		const level = i < rate * 2 ? 0.1 : i < rate * 5 ? 0.6 : 0.9;
		v.setInt16(44 + 2 * i, level * 32767, true);
	}
	return new File([data], "original.wav", { type: "audio/wav", lastModified: 123 });
}
async function inspect(file: File) {
	const v = new DataView(await file.arrayBuffer());
	const rate = v.getUint32(24, true);
	const samples = v.getUint32(40, true) / 2;
	const at = (seconds: number) => v.getInt16(44 + 2 * Math.min(samples - 1, Math.round(rate * seconds)), true) / 32767;
	return { duration: samples / rate, bytes: v.byteLength, rate, first: at(0.2), middle: at((samples / rate) / 2), last: at(samples / rate - 0.2) };
}
const original = wavFile();
const sourceAsset = { id: "source-audio", name: original.name, type: "audio", file: original, duration: 8 };
const key = "project-a|target-video";
const picked = { from: "clip" as const, elementId: "audio-clip", trackId: "audio-track", mediaId: sourceAsset.id, name: original.name, type: "audio" as const, trim: { from: 2, length: 3 } };
let assets: any[] = [];
let active = "project-a";
let retime: RetimeConfig | undefined;
let duration = 3;
const state: any = {
	uploads: [], patches: [], imports: [],
	reset() {
		assets = [sourceAsset]; active = "project-a"; retime = undefined; duration = 3;
		this.uploads = []; this.patches = []; this.imports = []; this.draft = {};
		this.onUpload = undefined; this.onProcess = undefined;
	},
	async upload(file: File) {
		this.uploads.push({ name: file.name, ...(await inspect(file)) });
		this.onUpload?.();
		return { fileId: "upload-" + this.uploads.length, hasAudio: true, duration: this.uploads.at(-1).duration };
	},
	async process(file: File) {
		this.onProcess?.();
		return [{ type: "audio", file, name: file.name, duration: (await inspect(file)).duration }];
	},
	patch(draftKey: string, patch: any) {
		this.patches.push({ key: draftKey, patch }); this.draft = { ...this.draft, ...patch };
	},
};
const editor = {
	project: { getActiveOrNull: () => ({ metadata: { id: active } }) },
	scenes: { getActiveSceneOrNull: () => ({ tracks: {
		main: { id: "video-track", elements: [] }, overlay: [],
		audio: [{ id: "audio-track", elements: [{
			id: picked.elementId, mediaId: picked.mediaId, type: "audio",
			duration: duration * 120000, trimStart: 2 * 120000, retime,
		}] }],
	} }) },
	media: {
		getAssets: () => assets,
		async addMediaAsset({ projectId, asset }: any) {
			const made = { ...asset, id: "derived-" + state.imports.length };
			state.imports.push({ projectId, name: asset.name }); assets.push(made); return made;
		},
	},
} as unknown as EditorCore;

async function rejectName(run: () => Promise<unknown>) {
	try { await run(); return null; } catch (e) { return e instanceof Error ? e.name : String(e); }
}

(window as any).__recordingQA = state;
(window as any).__recordingRun = async () => {
	const result: Record<string, any> = {};
	state.reset();
	const before = await original.arrayBuffer();
	await setVoiceFromClip(editor, key, picked);
	result.trim = {
		upload: state.uploads[0], speech: structuredClone(state.draft.speech),
		imports: state.imports.length, patches: state.patches.length,
		originalKept: assets[0] === sourceAsset && original.size === before.byteLength &&
			new Uint8Array(await original.arrayBuffer()).every((x, i) => x === new Uint8Array(before)[i]),
	};
	// Round-trip the persisted speech metadata, then resolve the exact Media file that
	// production speechFile() re-uploads after panel/window restart.
	const restored = JSON.parse(JSON.stringify(state.draft.speech));
	result.restore = {
		metadata: restored.recordingSource,
		file: await inspect(assets.find((a) => a.id === restored.mediaId).file),
		sourceIsDerived: restored.mediaId !== sourceAsset.id,
	};

	state.reset(); retime = { rate: 2, maintainPitch: false }; duration = 3;
	const fast = await renderClipRecording(editor, { ...picked, trim: { from: 2, length: 6 } });
	result.fast = { seconds: fast.seconds, file: await inspect(fast.file), range: fast.recordingSource };

	state.reset(); retime = { rate: 0.5, maintainPitch: false }; duration = 6;
	const slow = await renderClipRecording(editor, picked);
	result.slow = { seconds: slow.seconds, file: await inspect(slow.file) };

	state.reset(); retime = { rate: 2, maintainPitch: true }; duration = 3;
	const pitch = await renderClipRecording(editor, { ...picked, trim: { from: 2, length: 6 } });
	result.pitch = { seconds: pitch.seconds, file: await inspect(pitch.file) };

	state.reset();
	retime = { rate: 2, mode: "curve", maintainPitch: false, curve: { preset: "custom", points: [{ x: 0, y: 1 }, { x: 1, y: 3 }] } };
	duration = getTimelineDurationForSourceSpan({ sourceSpan: 6, retime });
	const curve = await renderClipRecording(editor, { ...picked, trim: { from: 2, length: 6 } });
	result.curve = { seconds: curve.seconds, expected: duration, file: await inspect(curve.file) };

	state.reset(); retime = { rate: 2, maintainPitch: false }; duration = 3;
	const noPickerTrim = { ...picked, trim: undefined };
	const fallback = await renderClipRecording(editor, noPickerTrim);
	result.fallback = { seconds: fallback.seconds, range: fallback.recordingSource };

	state.reset(); const pre = new AbortController(); pre.abort();
	result.preAbort = { name: await rejectName(() => setVoiceFromClip(editor, key, picked, pre.signal)), uploads: state.uploads.length, imports: state.imports.length, patches: state.patches.length };

	state.reset(); const during = new AbortController(); state.onUpload = () => during.abort();
	result.uploadAbort = { name: await rejectName(() => setVoiceFromClip(editor, key, picked, during.signal)), uploads: state.uploads.length, imports: state.imports.length, patches: state.patches.length };

	state.reset(); state.onUpload = () => { active = "project-b"; };
	result.projectDuringUpload = { name: await rejectName(() => setVoiceFromClip(editor, key, picked)), imports: state.imports.length, patches: state.patches.length };

	state.reset(); state.onProcess = () => { active = "project-b"; };
	result.projectDuringImport = { name: await rejectName(() => setVoiceFromClip(editor, key, picked)), imports: state.imports.length, patches: state.patches.length };

	state.reset();
	result.missing = { name: await rejectName(() => setVoiceFromClip(editor, key, { ...picked, elementId: "deleted" })), uploads: state.uploads.length, patches: state.patches.length };
	state.reset();
	result.outOfBounds = { name: await rejectName(() => setVoiceFromClip(editor, key, { ...picked, trim: { from: 7, length: 2 } })), uploads: state.uploads.length, patches: state.patches.length };
	state.reset();
	result.empty = { name: await rejectName(() => setVoiceFromClip(editor, key, { ...picked, trim: { from: 2, length: 0 } })), uploads: state.uploads.length, patches: state.patches.length };
	return result;
};

(window as any).__ready = true;

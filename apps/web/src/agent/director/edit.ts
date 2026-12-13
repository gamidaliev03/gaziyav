import type { Command } from "@/commands/base-command";
import { AddMediaAssetCommand } from "@/commands/media/add-media-asset";
import { lineFile } from "@/episode/speech";
import { narrationTiming, type Narration } from "./narration";
import { BatchCommand } from "@/commands/batch-command";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { frameRateToFloat } from "@/fps/utils";
import { markedRange } from "@/media/source-marks";
import type { MediaAsset } from "@/media/types";
import { isMediaPoolAsset } from "@/media/visibility";
import { coverTransform } from "@/production/framing";
import type { SceneTracks } from "@/timeline";
import { buildElementFromMedia, buildTextElement } from "@/timeline/element-utils";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { lockedTrackIds } from "@/timeline/track-lock";
import { generateUUID } from "@/utils/id";
import { mediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { FORMATS, planShots, readCutBrief, sourceFrames } from "./plan";

export function inputs(assets: MediaAsset[], ids?: readonly string[]) {
	const eligible = assets.filter((asset) => isMediaPoolAsset(asset) && asset.file?.size > 0);
	if (!ids) return eligible;
	const byId = new Map(eligible.map((asset) => [asset.id, asset]));
	return Array.from(new Set(ids)).flatMap((id) => byId.get(id) ?? []);
}

function context(editor: EditorCore) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene) throw new Error("project");
	return {
		projectId: project.metadata.id,
		session: editor.media.getSessionToken(),
		revision: editor.command.getRevision(),
		sceneId: scene.id,
		tracks: scene.tracks,
		canvas: { ...project.settings.canvasSize },
		fps: frameRateToFloat(project.settings.fps),
	};
}

export type Draft = Awaited<ReturnType<typeof prepareCut>>;
export async function prepareCut(editor: EditorCore, args: {
	brief: string;
	ids?: readonly string[];
	musicId?: string;
	replace?: boolean;
	signal: AbortSignal;
	progress?: (fraction: number) => void;
}) {
	const { signal, brief } = args;
	const ids = args.ids?.slice();
	signal.throwIfAborted();
	const scope = context(editor);
	const assets = inputs(editor.media.getAssets(), ids);
	if (ids && assets.length !== new Set(ids).size) throw new Error("source");
	const sources = assets.map((asset) => ({
		id: asset.id, type: asset.type, duration: asset.duration, range: markedRange({ asset }),
	}));
	const intent = readCutBrief(brief);
	const { fps } = scope;
	const at = args.replace ? 0 : editor.timeline.getTotalDuration();
	if ((args.replace || at === 0) && lockedTrackIds(scope.tracks).size) throw new Error("locked");
	const canvas = intent.aspect && !at ? FORMATS[intent.aspect] : scope.canvas;
	let plan = planShots(sources, intent, fps);
	if (!plan.frames) throw new Error("picture");
	const soundtrack = intent.music && sources.find(
		(a) => a.type === "audio" && (!args.musicId || args.musicId === a.id) && sourceFrames(a, fps).count > 0,
	);
	const byId = new Map(assets.map((a) => [a.id, { ...a }]));
	const music = soundtrack ? {
		asset: byId.get(soundtrack.id)!,
		...sourceFrames(soundtrack, fps),
	} : null;
	let bpm: number | null = null;
	let beats: number[] = [];
	if (music) {
		const seconds = Math.min(music.count, plan.frames) / fps;
		const grid = await import("./music")
			.then(({ musicGrid }) => musicGrid(music.asset.file, music.start / fps, seconds, signal, args.progress))
			.catch(() => null);
		signal.throwIfAborted();
		if (grid) {
			bpm = Math.round(grid.bpm);
			beats = grid.beats.slice();
			plan = planShots(sources, intent, fps, grid.beats);
		}
	}
	return { ...scope, intent, at, format: canvas, plan, byId, music, bpm, beats, sources, ids, signal };
}

export function currentCut(editor: EditorCore, draft: Draft): boolean {
	if (draft.signal.aborted || !editor.project.getActiveOrNull() || !editor.scenes.getActiveSceneOrNull()) return false;
	const now = context(editor);
	if (now.session !== draft.session || now.projectId !== draft.projectId || now.sceneId !== draft.sceneId ||
		now.revision !== draft.revision || now.tracks !== draft.tracks || now.fps !== draft.fps ||
		now.canvas.width !== draft.canvas.width || now.canvas.height !== draft.canvas.height) return false;
	const current = inputs(editor.media.getAssets(), draft.ids);
	return current.length === draft.sources.length && current.every((asset, i) => {
		const prev = draft.sources[i];
		const range = markedRange({ asset });
		return prev.id === asset.id && prev.type === asset.type && draft.byId.get(asset.id)?.file === asset.file && prev.duration === asset.duration &&
			prev.range?.start === range?.start && prev.range?.end === range?.end;
	});
}

// The plan is a snapshot of one project and scene. It cannot land on a newly opened project
// or overwrite work done while the audio decoder was running. A repeated click is stale too.
export function applyCut(editor: EditorCore, draft: Draft, narration?: Narration) {
	if (!currentCut(editor, draft)) throw new Error("stale");
	const { at, plan, tracks, fps, byId, format, music, intent } = draft;
	const voice = narration?.length ? narrationTiming(narration, fps) : null;
	if (voice && voice.frames > plan.frames) throw new Error("too-short");
	const commands: Command[] = [];
	const ticks = (frame: number) => Math.round(frame * TICKS_PER_SECOND / fps);
	const time = (frame: number) => mediaTime({ ticks: at + ticks(frame) });
	const pictures = buildEmptyTrack({ id: at ? generateUUID() : tracks.main.id, type: "video" });
	const after: SceneTracks = at
		? { ...tracks, overlay: [pictures, ...tracks.overlay] }
		: { main: pictures, overlay: [], audio: [] };
	for (const shot of plan.shots) {
		const asset = byId.get(shot.id)!;
		const duration = mediaTime({ ticks: ticks(shot.at + shot.frames) - ticks(shot.at) });
		const sourceDuration = asset.type === "video" ? mediaTimeFromSeconds({ seconds: asset.duration! }) : duration;
		const clip = buildElementFromMedia({ mediaId: shot.id, name: asset.name, mediaType: asset.type, duration: sourceDuration, startTime: time(shot.at) });
		if (clip.type !== "video" && clip.type !== "image") throw new Error("source");
		const scale = intent.fit ? 1 : coverTransform(asset, format).scale;
		clip.params = { ...clip.params, "transform.scaleX": scale, "transform.scaleY": scale };
		if (clip.type === "video") {
			clip.duration = duration;
			clip.trimStart = mediaTime({ ticks: Math.max(0, Math.min(ticks(shot.from), sourceDuration - duration)) });
			clip.trimEnd = mediaTime({ ticks: Math.max(0, sourceDuration - duration - clip.trimStart) });
			clip.isSourceAudioEnabled = !intent.mute;
			if (voice && !intent.mute) clip.params.volume = -18;
			const fade = Math.min(0.025, duration / TICKS_PER_SECOND / 3);
			Object.assign(clip.params, { fadeIn: fade, fadeOut: fade });
		}
		pictures.elements.push({ ...clip, id: generateUUID() });
	}
	if (music) {
		const track = buildEmptyTrack({ id: generateUUID(), type: "audio" });
		const { asset, count, start } = music;
		const total = mediaTimeFromSeconds({ seconds: asset.duration! });
		const clip = buildElementFromMedia({ mediaId: asset.id, mediaType: "audio", name: asset.name, duration: total, startTime: time(0) });
		if (clip.type !== "audio") throw new Error("source");
		clip.trimStart = mediaTime({ ticks: ticks(start) });
		clip.duration = mediaTime({ ticks: Math.min(ticks(Math.min(plan.frames, count)), total - clip.trimStart) });
		clip.trimEnd = mediaTime({ ticks: total - clip.duration - clip.trimStart });
		const fade = Math.min(0.75, clip.duration / TICKS_PER_SECOND / 3);
		const underSpeech = !intent.mute && plan.shots.some((shot) => byId.get(shot.id)?.hasAudio);
		clip.params = { ...clip.params, volume: voice ? -19 : underSpeech ? -15 : -4, fadeIn: Math.min(0.12, fade), fadeOut: fade, duckUnderVoice: underSpeech };
		track.elements.push({ ...clip, id: generateUUID() });
		after.audio = [track, ...after.audio];
	}
	if (intent.title) {
		const track = buildEmptyTrack({ id: generateUUID(), type: "text" });
		const lines = intent.title.match(/.{1,18}(?:\s|$)|.{1,18}/gu)?.map((s) => s.trim()) ?? [intent.title];
		const title = buildTextElement({
			startTime: time(0),
			raw: {
				name: intent.title,
				duration: mediaTime({ ticks: ticks(Math.min(plan.frames, Math.round(fps * 2.5))) }),
				params: {
					content: lines.join("\n"), fontWeight: "bold", fontSize: format.width < format.height ? 3.6 : 5,
					color: "#ffffff", "stroke.enabled": true, "stroke.color": "#101014",
					"anim.in": "fade", "anim.inDuration": 0.18, "anim.out": "fade", "anim.outDuration": 0.18,
				},
			},
		});
		if (title.type !== "text") throw new Error("source");
		track.elements.push({ ...title, id: generateUUID() });
		after.overlay = [track, ...after.overlay];
	}
	if (voice) {
		const audio = buildEmptyTrack({ type: "audio", id: generateUUID() });
		const captions = buildEmptyTrack({ type: "text", id: generateUUID() });
		const portrait = format.height > format.width;
		for (const [i, { line, wav, seconds, start, frames }] of voice.cues.entries()) {
			const file = new File([wav], lineFile(i, line), { type: "audio/wav" });
			const add = new AddMediaAssetCommand({
				projectId: draft.projectId, sceneId: draft.sceneId, skipFpsRatchet: true,
				asset: { type: "audio", name: file.name, file, duration: seconds, hasAudio: true, origin: "result" },
			});
			const startTime = time(start);
			const clip = buildElementFromMedia({
				mediaId: add.getAssetId(), mediaType: "audio", name: line,
				duration: mediaTimeFromSeconds({ seconds }), startTime,
			});
			const label = buildTextElement({
				startTime, raw: {
					name: line, duration: mediaTime({ ticks: ticks(start + frames) - ticks(start) }),
					params: {
						content: line, fontSize: portrait ? 3.2 : 4.5, fontWeight: "700", fontFamily: "Golos Text",
						"box.width": 82, "box.autoFit": true, "box.maxLines": portrait ? 4 : 3,
						"transform.positionY": Math.round(format.height * 0.26),
						textAlign: "center", color: "#ffffff", "stroke.enabled": true,
						"stroke.color": "#101014", "stroke.width": 5,
					},
				},
			});
			if (clip.type !== "audio" || label.type !== "text") throw new Error("source");
			clip.params = { ...clip.params, volume: -1.5 };
			audio.elements.push({ ...clip, id: generateUUID() });
			captions.elements.push({ ...label, id: generateUUID() });
			commands.push(add);
		}
		after.audio = [audio, ...after.audio];
		after.overlay = [captions, ...after.overlay];
	}
	const output = new TracksSnapshotCommand({ before: tracks, after, sceneId: draft.sceneId, selection: [] });
	if (intent.aspect && at === 0) commands.unshift(new UpdateProjectSettingsCommand({
		canvasSize: format, originalCanvasSize: format, canvasSizeMode: "preset", canvasFromClip: false,
	}, { projectId: draft.projectId }));
	const command = commands.length ? new BatchCommand([...commands, output]) : output;
	if (editor.command.executeWithStatus({ command }).status !== "committed") throw new Error("failed");
	return { revision: editor.command.getRevision(), start: time(0), seconds: plan.frames / fps };
}

import { FORMATS } from "@/agent/director/plan";
import type { Command } from "@/commands/base-command";
import { BatchCommand } from "@/commands/batch-command";
import { AddMediaAssetCommand } from "@/commands/media/add-media-asset";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { frameRateToFloat } from "@/fps/utils";
import { CARRIER_DEFINITION, fullFrameScale } from "@/generators/document";
import { buildElementFromMedia, buildGraphicElement, buildTextElement } from "@/timeline/element-utils";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { lockedTrackIds } from "@/timeline/track-lock";
import { generateUUID } from "@/utils/id";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { Episode } from "./plan";
import { actor, lineFile, type Take } from "./speech";
import { episodeScore } from "./score";

export function episodeScope(editor: EditorCore) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || !project || editor.scenes.getScenes().length !== 1) return null;
	const { tracks } = scene;
	if (tracks.main.elements.length || tracks.overlay.some(t => t.elements.length)
		|| tracks.audio.some(t => t.elements.length) || lockedTrackIds(tracks).size) return null;
	return {
		projectId: project.metadata.id,
		sceneId: scene.id,
		revision: editor.command.getRevision(),
		session: editor.media.getSessionToken(),
		fps: frameRateToFloat(project.settings.fps),
	};
}

type Scope = NonNullable<ReturnType<typeof episodeScope>>;

// Round cumulative boundaries once so the score, text and drawings end on the same frame.
export function episodeTiming(scenes: Episode["scenes"], fps: number) {
	let elapsed = 0;
	let ticks = 0;
	return scenes.map(scene => {
		const start = ticks;
		elapsed += Math.round(scene.seconds * 10);
		ticks = Math.round(Math.round(elapsed * fps / 10) * TICKS_PER_SECOND / fps);
		return {
			...scene, seconds: (ticks - start) / TICKS_PER_SECOND,
			startTime: mediaTime({ ticks: start }),
			duration: mediaTime({ ticks: ticks - start }),
		};
	});
}

export function addEpisode(editor: EditorCore, scope: Scope | null, film: Episode, music: boolean, voices: Take[] = []) {
	const current = episodeScope(editor);
	if (!scope || !current || current.projectId !== scope.projectId || current.sceneId !== scope.sceneId
		|| current.revision !== scope.revision || current.session !== scope.session || current.fps !== scope.fps) {
		throw new Error("stale");
	}
	const { projectId, sceneId, fps } = scope;
	const before = editor.scenes.getActiveScene().tracks;
	const format = FORMATS[film.portrait ? "9:16" : "16:9"];
	const { scaleX, scaleY } = fullFrameScale(format);
	const artwork = buildEmptyTrack({ type: "graphic", id: generateUUID() });
	const dialogue = buildEmptyTrack({ type: "text", id: generateUUID() });
	// Local voice output is mono 24 kHz PCM16 with a 44-byte header. Give
	// each line two frames of lead and leave its ending intact.
	const secondsOf = (wav: Blob) => (wav.size - 44) / 48_000;
	const timed = film.scenes.map((scene, i) => {
		const wav = voices[i]?.wav;
		return wav ? { ...scene, seconds: Math.max(scene.seconds, Math.ceil((secondsOf(wav) + 4 / fps) * 10) / 10) } : scene;
	});
	const scenes = episodeTiming(timed, fps);
	for (const [i, scene] of scenes.entries()) {
		const { startTime, duration } = scene;
		const take = voices[i];
		const picture = buildGraphicElement({
			definitionId: CARRIER_DEFINITION,
			name: `${film.title} · ${i + 1}`,
			startTime,
			params: {
				...(take ? {
					"episode.actor": actor[take.role], "episode.energy": take.energy, "episode.lead": 2 / fps,
				} : {}),
				"episode.v": 1, "episode.cast": film.cast, "episode.action": scene.action,
				"episode.portrait": film.portrait, "transform.scaleX": scaleX, "transform.scaleY": scaleY,
				fill: "#92d9e0", strokeWidth: 0, cornerRadius: 0,
			},
		});
		artwork.elements.push({ ...picture, id: generateUUID(), duration });
		const label = buildTextElement({
			startTime,
			raw: {
				name: scene.line, duration,
				params: {
					content: scene.line, fontSize: film.portrait ? 3.2 : 5.5, fontWeight: "800",
					fontFamily: "Golos Text", "box.width": 84, "box.autoFit": true,
					"box.maxLines": film.portrait ? 3 : 2, textAlign: "center",
					"transform.positionY": Math.round(format.height * (film.portrait ? -0.31 : -0.36)),
					color: "#fff9ef", "stroke.enabled": true, "stroke.color": "#162337", "stroke.width": 6,
					"anim.in": "fade", "anim.inDuration": 0.1, "anim.out": "fade", "anim.outDuration": 0.08,
				},
			},
		});
		if (label.type !== "text") throw new Error("text");
		dialogue.elements.push({ ...label, id: generateUUID() });
	}
	const after = { ...before, overlay: [dialogue, artwork, ...before.overlay] };
	const commands: Command[] = [new UpdateProjectSettingsCommand({
		canvasSize: format, originalCanvasSize: format, canvasFromClip: false, canvasSizeMode: "preset",
	}, { projectId })];
	if (voices.length) {
		if (voices.length !== scenes.length) throw new Error("audio");
		const voice = buildEmptyTrack({ type: "audio", id: generateUUID() });
		for (const [i, { wav }] of voices.entries()) {
			const file = new File([wav], lineFile(i, scenes[i].line), { type: "audio/wav" });
			const duration = secondsOf(wav);
			const add = new AddMediaAssetCommand({
				projectId, sceneId, skipFpsRatchet: true,
				asset: { type: "audio", file, name: file.name, duration, hasAudio: true, origin: "result" },
			});
			const clip = buildElementFromMedia({
				mediaId: add.getAssetId(), mediaType: "audio", name: scenes[i].line,
				duration: mediaTime({ ticks: Math.round(duration * TICKS_PER_SECOND) }),
				startTime: mediaTime({ ticks: scenes[i].startTime + Math.round(2 * TICKS_PER_SECOND / fps) }),
			});
			if (clip.type !== "audio") throw new Error("audio");
			clip.params = { ...clip.params, volume: -1.5 };
			voice.elements.push({ ...clip, id: generateUUID() });
			commands.push(add);
		}
		after.audio = [voice, ...after.audio];
	}
	if (music) {
		const duration = mediaTime({ ticks: scenes.reduce((total, s) => total + s.duration, 0) });
		const name = film.title.replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Score";
		const file = new File([episodeScore(scenes)], `${name}.wav`, { type: "audio/wav" });
		const media = new AddMediaAssetCommand({
			projectId, sceneId, skipFpsRatchet: true,
			asset: { type: "audio", file, name: file.name, duration: duration / TICKS_PER_SECOND, hasAudio: true, origin: "result" },
		});
		const score = buildElementFromMedia({
			mediaId: media.getAssetId(), mediaType: "audio", name: file.name, duration, startTime: mediaTime({ ticks: 0 }),
		});
		if (score.type !== "audio") throw new Error("audio");
		const track = buildEmptyTrack({ type: "audio", id: generateUUID() });
		if (voices.length) score.params = { ...score.params, volume: -9 };
		track.elements.push({ ...score, id: generateUUID() });
		after.audio = [...after.audio, track];
		commands.push(media);
	}
	commands.push(new TracksSnapshotCommand({ before, after, sceneId, selection: [] }));
	if (editor.command.executeWithStatus({ command: new BatchCommand(commands) }).status !== "committed") throw new Error("failed");
	return editor.command.getRevision();
}

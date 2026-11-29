// What a preset press does to the project: ONE step (sound/actions.ts commitTracks → one ⌘Z).
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { isVoiceElement } from "@/sounds/mix/envelope";
import type { AudioCapableElement } from "@/timeline/audio-state";
import type { SceneTracks } from "@/timeline/types";
import { commitTracks } from "../actions";
import { stripsOf } from "../mixer/levels";
import { usePresetLibrary, newPresetId } from "./library";
import { type MixPreset, type StripRef, applyConsolePreset, applyStripPreset, captureConsole, captureStrip, withProjectPreset } from "./model";

const tracksOf = (editor: EditorCore) => editor.scenes.getActiveSceneOrNull()?.tracks ?? null;

/** The mixer's track strips in its order, each with whether it carries a voice (envelope.ts isVoiceElement). */
export function stripRefs(tracks: SceneTracks, assets: readonly MediaAsset[]): StripRef[] {
	const byId = new Map(assets.map((a) => [a.id, a]));
	return stripsOf(tracks, assets).map((strip) => ({
		id: strip.trackId,
		voice: strip.clips.some((clip: AudioCapableElement) => isVoiceElement({ element: clip, mediaAsset: "mediaId" in clip && typeof clip.mediaId === "string" ? (byId.get(clip.mediaId) ?? null) : null })),
	}));
}

/** A preset onto the open timeline: a strip preset on `stripId`, a console preset on the whole mixer. */
export function applyPreset(editor: EditorCore, preset: MixPreset, stripId?: string): boolean {
	if (preset.kind === "strip" && preset.strip && stripId) return commitTracks(editor, (t) => applyStripPreset(t, stripId, preset.strip as NonNullable<MixPreset["strip"]>));
	if (preset.kind === "console" && preset.console) {
		const body = preset.console;
		return commitTracks(editor, (t) => applyConsolePreset(t, stripRefs(t, editor.media.getAssets()), body));
	}
	return false;
}

/** The strip's chain (or the whole mixer) saved under `name`: in the library and with the project. */
export function savePreset(editor: EditorCore, kind: MixPreset["kind"], name: string, stripId?: string): MixPreset | null {
	const tracks = tracksOf(editor);
	const clean = name.trim().slice(0, 60);
	if (!tracks || !clean) return null;
	const base = { id: newPresetId(), name: clean, at: Date.now() };
	let preset: MixPreset | null = null;
	if (kind === "strip" && stripId) {
		const strip = captureStrip(tracks, stripId);
		if (strip) preset = { ...base, kind: "strip", strip };
	} else if (kind === "console") {
		const order = stripsOf(tracks, editor.media.getAssets()).map((s) => s.trackId);
		preset = { ...base, kind: "console", console: captureConsole(tracks, order) };
	}
	if (!preset) return null;
	usePresetLibrary.getState().save(preset);
	const kept = preset;
	commitTracks(editor, (t) => withProjectPreset(t, kept));
	return preset;
}

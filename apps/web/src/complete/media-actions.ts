// A Media item's own edits (WISHES 150, the w150 walk: «Media's menu has no Show in Finder, Rename, Replace file»), as
// Final Cut's browser and DaVinci's media pool do them, each one undo step:
//   Show in Finder — the user's own file where it is on this Mac (a file the app made lives inside the project: none)
//   Rename         — the item's name; the clips that still carry its old name take the new one with it
//   Replace file…  — another file under every use of this one, on every timeline: the same clips, trims, effects and
//                    keyframes, only the picture / sound comes from the new file. A shorter file than the timeline uses
//                    is refused (the cut would lose frames). The old file stays while ⌘Z can bring it back.
import { Command, type CommandResult } from "@/commands/base-command";
import { holdOutOfUseMedia } from "@/commands/media/remove-media-asset";
import type { EditorCore } from "@/core";
import { t } from "@/i18n";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

type StudioApp = { reveal?: (file: string) => void; platform?: string };
const studio = (): StudioApp | undefined => (globalThis as unknown as { studioApp?: StudioApp }).studioApp;

/** The place on this Mac Finder can show (the user's own file), or null (a file the app made, the browser edition). */
export function revealablePath(asset: MediaAsset): string | null {
	if (!studio()?.reveal) return null;
	return asset.source?.path ?? null;
}

export const revealLabel = (): string => (studio()?.platform === "win32" ? "Show in Explorer" : "Show in Finder");

export function revealInFinder(asset: MediaAsset): boolean {
	const path = revealablePath(asset);
	if (!path) return false;
	studio()?.reveal?.(path);
	return true;
}

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const usesMedia = (element: TimelineElement, id: string) =>
	"mediaId" in element && element.mediaId === id && (element as { sourceType?: string }).sourceType !== "library";

/** Every clip of every timeline that plays this file. */
export function usesOf(editor: EditorCore, id: string): TimelineElement[] {
	return editor.scenes.getScenes().flatMap((scene) => tracksOf(scene.tracks).flatMap((track) => (track.elements as TimelineElement[]).filter((e) => usesMedia(e, id))));
}

/** The scenes with each clip of `id` changed by `change` (the same objects where nothing changed). */
function mapUses(scenes: readonly TScene[], id: string, change: (element: TimelineElement) => TimelineElement): TScene[] {
	return scenes.map((scene) => {
		let touched = false;
		const track = <T extends TimelineTrack>(tr: T): T => {
			if (!(tr.elements as TimelineElement[]).some((e) => usesMedia(e, id))) return tr;
			touched = true;
			return { ...tr, elements: (tr.elements as TimelineElement[]).map((e) => (usesMedia(e, id) ? change(e) : e)) } as T;
		};
		const tracks: SceneTracks = { overlay: scene.tracks.overlay.map(track), main: track(scene.tracks.main), audio: scene.tracks.audio.map(track) };
		return touched ? { ...scene, tracks } : scene;
	});
}

/** The scenes in place: the open one through the timeline (its views follow), the others as they are listed. */
function putScenes(editor: EditorCore, scenes: TScene[]): void {
	const activeId = editor.scenes.getActiveSceneOrNull()?.id;
	const active = scenes.find((scene) => scene.id === activeId);
	const current = editor.scenes.getActiveSceneOrNull();
	if (scenes.some((scene, i) => scene !== editor.scenes.getScenes()[i] && scene.id !== activeId)) {
		editor.scenes.setScenes({ scenes: scenes.map((scene) => (scene.id === activeId && current ? current : scene)) });
	}
	if (active && current && active.tracks !== current.tracks) editor.timeline.updateTracks(active.tracks);
}

class MediaEditCommand extends Command {
	constructor(
		private readonly editor: EditorCore,
		private readonly change: {
			assetsBefore: MediaAsset[];
			assetsAfter: MediaAsset[];
			scenesBefore: TScene[];
			scenesAfter: TScene[];
			onDo?: () => void;
			onUndo?: () => void;
		},
	) {
		super();
	}
	execute(): CommandResult | undefined {
		const editor = this.editor;
		editor.media.setAssets({ assets: this.change.assetsAfter });
		putScenes(editor, this.change.scenesAfter);
		this.change.onDo?.();
		return undefined;
	}
	undo(): void {
		const editor = this.editor;
		editor.media.setAssets({ assets: this.change.assetsBefore });
		putScenes(editor, this.change.scenesBefore);
		this.change.onUndo?.();
	}
}

function run(editor: EditorCore, change: ConstructorParameters<typeof MediaEditCommand>[1]): void {
	editor.command.execute({ command: new MediaEditCommand(editor, change) });
}

/** Rename (one ⌘Z): the item, and the clips that still carry its old name. False when nothing changed. */
export function renameMedia(editor: EditorCore, id: string, name: string): boolean {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const assets = editor.media.getAssets();
	const asset = assets.find((a) => a.id === id);
	const next = name.replace(/\s+/g, " ").trim().slice(0, 200);
	if (!projectId || !asset || !next || next === asset.name) return false;
	const old = asset.name;
	const scenesBefore = editor.scenes.getScenes();
	const write = (to: string) => void storageService.renameMediaAsset({ projectId, id, name: to }).catch((error) => console.error("[media rename]", error));
	run(editor, {
		assetsBefore: assets,
		assetsAfter: assets.map((a) => (a.id === id ? { ...a, name: next } : a)),
		scenesBefore,
		scenesAfter: mapUses(scenesBefore, id, (e) => (e.name === old ? ({ ...e, name: next } as TimelineElement) : e)),
		onDo: () => write(next),
		onUndo: () => write(old),
	});
	return true;
}

/** Where the timeline's clips end in the file (seconds): the new file must be at least this long. */
function usedSeconds(element: TimelineElement): number {
	const e = element as TimelineElement & { trimStart: number; trimEnd: number; sourceDuration?: number };
	const end = e.sourceDuration != null ? e.sourceDuration - e.trimEnd : e.trimStart + e.duration;
	return end / TICKS_PER_SECOND;
}

/** Picks one file (of the item's kind) with the system's Open window; null when the window was closed. */
export function pickFile(kind: MediaAsset["type"]): Promise<File | null> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = kind === "image" ? "image/*" : kind === "audio" ? "audio/*,.mp3,.wav,.m4a,.aac,.aif,.aiff,.flac" : "video/*,.mov,.mp4,.m4v,.mkv,.avi,.mxf";
		input.setAttribute("data-replace-file", kind);
		input.style.display = "none";
		document.body.appendChild(input);
		input.addEventListener("change", () => {
			const file = input.files?.[0] ?? null;
			input.remove();
			resolve(file);
		}, { once: true });
		input.addEventListener("cancel", () => {
			input.remove();
			resolve(null);
		}, { once: true });
		input.click();
	});
}

const PICK_ANOTHER: Record<MediaAsset["type"], string> = {
	video: "Pick a video to replace this one.",
	image: "Pick a picture to replace this one.",
	audio: "Pick a sound to replace this one.",
};

/**
 * Replace file (one ⌘Z): `file` under every clip of item `id`, on every timeline. Throws with the reason in words when it
 * can't be (another kind of file, shorter than the timeline uses it, unreadable).
 */
export async function replaceMediaFile(editor: EditorCore, id: string, file: File): Promise<MediaAsset> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const old = editor.media.getAssets().find((a) => a.id === id);
	if (!projectId || !old) throw new Error(t("This file is no longer in Media."));
	const [processed] = await processMediaAssets({ files: [file] });
	if (!processed) throw new Error(t("This file can't be read."));
	if (processed.type !== old.type) throw new Error(t(PICK_ANOTHER[old.type]));
	const uses = usesOf(editor, id);
	const needs = uses.length && old.type !== "image" ? Math.max(...uses.map(usedSeconds)) : 0;
	const has = processed.duration ?? 0;
	if (needs > 0 && has + 0.05 < needs) {
		throw new Error(t("The new file is shorter than the timeline uses: it needs at least {s} s.", { s: needs.toFixed(1) }));
	}
	// stored as a new item first (its editing copy, its original behind it, as an import), then put in the old one's place
	const added = await editor.media.addMediaAsset({ projectId, asset: { ...processed, origin: old.origin ?? "source" } });
	if (!added) throw new Error(t("Couldn't store the new file."));
	const now = editor.media.getAssets();
	const assetsBefore = now.filter((a) => a.id !== added.id);
	const assetsAfter = assetsBefore.map((a) => (a.id === id ? added : a));
	const scenesBefore = editor.scenes.getScenes();
	const newTicks = Math.round(has * TICKS_PER_SECOND);
	const scenesAfter = mapUses(scenesBefore, id, (e) => {
		const next = { ...e, mediaId: added.id, ...(e.name === old.name ? { name: added.name } : {}) } as TimelineElement & { trimEnd: number; sourceDuration?: number };
		if (old.type !== "image" && newTicks > 0) {
			// the same piece of the file: the start stays, the end is counted from the new file's end
			const usedEnd = Math.round(usedSeconds(e) * TICKS_PER_SECOND);
			next.sourceDuration = newTicks as MediaTime;
			next.trimEnd = Math.max(0, newTicks - usedEnd) as MediaTime;
		}
		return next as TimelineElement;
	});
	const original = editor.media.getEditingOriginal(id);
	const hold = (asset: string, held: boolean) => holdOutOfUseMedia(projectId, asset, held);
	run(editor, {
		assetsBefore,
		assetsAfter,
		scenesBefore,
		scenesAfter,
		onDo: () => {
			hold(id, true);
			if (original) hold(original.id, true);
			hold(added.id, false);
		},
		onUndo: () => {
			hold(id, false);
			if (original) hold(original.id, false);
			hold(added.id, true);
		},
	});
	return added;
}

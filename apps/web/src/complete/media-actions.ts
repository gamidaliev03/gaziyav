// A Media item's own edits (WISHES 150, the w150 walk: «Media's menu has no Show in Finder, Rename, Replace file»), as
// Final Cut's browser and DaVinci's media pool do them, each one undo step:
//   Show in Finder — the user's own file where it is on this Mac (a file the app made lives inside the project: none)
//   Rename         — the item's name; the clips that still carry its old name take the new one with it
//   Replace file…  — another file under every use of this one, on every timeline: the same clips, trims, effects and
//                    keyframes, only the picture / sound comes from the new file. A shorter file than the timeline uses
//                    is refused (the cut would lose frames). The old file stays while ⌘Z can bring it back.
import { Command, type CommandResult } from "@/commands/base-command";
import { holdOutOfUseMedia } from "@/commands/media/remove-media-asset";
import { mediaDependencies, mediaIdsIn } from "@/media/references";
import { whenStored } from "@/media/store-tracker";
import type { EditorCore } from "@/core";
import { t } from "@/i18n";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { replaceBoardsMedia } from "@/nodes/model";
import { useNodesStore } from "@/nodes/store";
import { getSourceSpanAtClipTime } from "@/retime";
import { storageService } from "@/services/storage/service";
import { isRetimableElement } from "@/timeline";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { toast } from "sonner";

type StudioApp = { reveal?: (file: string) => void; platform?: string };
const studio = (): StudioApp | undefined => (globalThis as unknown as { studioApp?: StudioApp }).studioApp;

/** The place on this Mac Finder can show (the user's own file), or null (a file the app made, the browser edition). */
export function revealablePath(asset: MediaAsset): string | null {
	if (!studio()?.reveal) return null;
	return asset.source?.path ?? null;
}

/** A converted editing copy can use a different format from the user's file. */
export function mediaOriginal(editor: EditorCore, asset: MediaAsset): MediaAsset {
	return editor.media.getEditingOriginal(asset.id) ?? asset;
}

export function mediaCopy(editor: EditorCore, asset: MediaAsset): { file: File; name: string } {
	const original = mediaOriginal(editor, asset);
	const file = original.file;
	const extensionOf = (name: string | undefined) => name && /\.[a-z0-9]+$/i.exec(name)?.[0];
	const extension = extensionOf(original.source?.path.split(/[\\/]/).at(-1)) || extensionOf(file.name) || extensionOf(original.name);
	if (!extension || asset.name.toLowerCase().endsWith(extension.toLowerCase())) return { file, name: asset.name };
	return { file, name: asset.name.replace(/\.[a-z0-9]+$/i, "") + extension };
}

export const revealLabel = (): string => (studio()?.platform === "win32" ? "Show in Explorer" : "Show in Finder");

export function revealInFinder(asset: MediaAsset): boolean {
	const path = revealablePath(asset);
	if (!path) return false;
	studio()?.reveal?.(path);
	return true;
}

/** The renames on disk, one after another: the last name typed is the one that stays. */
let mediaMetadataWrites: Promise<unknown> = Promise.resolve();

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
	// The name on disk follows the presses in their order (two renames in a row, or a rename and its ⌘Z, could land the
	// other way round), and a write that fails says so instead of leaving the new name to vanish at the next launch.
	const write = (to: string) => {
		// A Redo may be visible before its queued file write starts. Keep this later user edit
		// after that write as well as after earlier renames.
		const stored = whenStored(id, projectId);
		mediaMetadataWrites = mediaMetadataWrites
			.then(() => stored)
			.then(() => storageService.renameMediaAsset({ projectId, id, name: to }))
			.catch((error: unknown) => {
				console.error("[media rename]", error);
				toast.error(t("Couldn't save the new name: {reason}", { reason: error instanceof Error ? error.message : String(error) }));
			});
	};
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

/**
 * Where the timeline's clips end in the file (seconds): the new file must be at least this long. A clip that never
 * remembered its file's length is measured by what it plays, speed included (a 2× clip of 5 s plays 10 s of the file).
 */
export function usedSeconds(element: TimelineElement): number {
	const e = element as TimelineElement & { trimStart: number; trimEnd: number; sourceDuration?: number };
	const retime = isRetimableElement(element) ? element.retime : undefined;
	const end = e.sourceDuration != null ? e.sourceDuration - e.trimEnd : e.trimStart + getSourceSpanAtClipTime({ clipTime: e.duration, retime, duration: e.duration });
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

function remapCanvasMedia(editor: EditorCore, projectId: string, from: MediaAsset, to: MediaAsset): void {
	const project = editor.project.getActiveOrNull();
	if (project?.metadata.id !== projectId) return;
	const canvas = useNodesStore.getState();
	const boards = canvas.replaceMedia(projectId, from, to)
		?? (project.boards && replaceBoardsMedia(project.boards, from, to));
	if (!boards || project.boards === boards) return;
	editor.project.setActiveProject({ project: { ...project, boards } });
	editor.save.markDirty();
}

function replacementFits(editor: EditorCore, asset: MediaAsset, duration: number): void {
	if (asset.type === "image") return;
	const uses = usesOf(editor, asset.id);
	const needs = uses.reduce((end, element) => Math.max(end, usedSeconds(element)), 0);
	if (needs > 0 && duration + 0.05 < needs) {
		throw new Error(t("The new file is shorter than the timeline uses: it needs at least {s} s.", { s: needs.toFixed(1) }));
	}
}

/** Replace a source on every timeline and board with one undo step. */
export async function replaceMediaFile(editor: EditorCore, id: string, file: File, projectId = editor.project.getActiveOrNull()?.metadata.id): Promise<MediaAsset> {
	const old = editor.media.getAssets().find((a) => a.id === id);
	const current = () => editor.project.getActiveOrNull()?.metadata.id === projectId && editor.media.getAssets().some((a) => a.id === id && a.file === old?.file);
	const unavailable = () => new Error(t("This file is no longer in Media."));
	if (!projectId || !old || !current()) throw unavailable();
	const [processed] = await processMediaAssets({ files: [file] });
	if (!current()) throw unavailable();
	if (!processed) throw new Error(t("This file can't be read."));
	if (processed.type !== old.type) throw new Error(t(PICK_ANOTHER[old.type]));
	const has = processed.duration ?? 0;
	replacementFits(editor, old, has);

	const added = await editor.media.addMediaAsset({ projectId, asset: { ...processed, origin: old.origin ?? "source" } });
	if (!added) throw new Error(t("Couldn't store the new file."));
	const hold = (asset: string, held: boolean) => holdOutOfUseMedia(projectId, asset, held);
	try {
		if (!current()) throw unavailable();
		replacementFits(editor, old, has);
	} catch (error) {
		hold(added.id, true);
		if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
			const original = editor.media.getEditingOriginal(added.id);
			if (original) hold(original.id, true);
			editor.media.setAssets({ assets: editor.media.getAssets().filter((a) => a !== added) });
		}
		throw error;
	}
	const assetsBefore = editor.media.getAssets().filter((a) => a !== added);
	const previous = assetsBefore.find((asset) => asset.id === id) ?? old;
	// Already rendered results still depend on the exact file used to make them. Keep that historical source
	// available to their AI-effect switches and to export after the replacement.
	const keepPrevious = assetsBefore.some((asset) => asset.id !== id && mediaDependencies(asset).includes(id))
		|| editor.scenes.getScenes().some((scene) => tracksOf(scene.tracks).some((track) =>
			(track.elements as TimelineElement[]).some((element) => !usesMedia(element, id) && mediaIdsIn(element).has(id))));
	const assetsAfter = assetsBefore.flatMap((a) => {
		if (a.id !== id) return [a];
		return keepPrevious ? [{ ...a, ephemeral: true }, added] : [added];
	});
	const scenesBefore = editor.scenes.getScenes();
	const newTicks = Math.round(has * TICKS_PER_SECOND);
	const scenesAfter = mapUses(scenesBefore, id, (e) => {
		const next = {
			...e,
			mediaId: added.id,
			...(e.name === previous.name ? { name: added.name } : {}),
			...("aiOff" in e ? { aiOff: undefined } : {}),
		} as TimelineElement & { trimEnd: number; sourceDuration?: number };
		if (old.type !== "image" && newTicks > 0) {
			const usedEnd = Math.round(usedSeconds(e) * TICKS_PER_SECOND);
			next.sourceDuration = newTicks as MediaTime;
			next.trimEnd = Math.max(0, newTicks - usedEnd) as MediaTime;
		}
		return next;
	});
	const original = editor.media.getEditingOriginal(id);
	const addedOriginal = editor.media.getEditingOriginal(added.id);
	const setPreviousVisibility = (ephemeral?: boolean) => {
		mediaMetadataWrites = mediaMetadataWrites
			.then(() => storageService.setMediaEphemeral({ projectId, id, ephemeral }))
			.catch(() => toast.error(t("Couldn't save the project")));
	};
	run(editor, {
		assetsBefore,
		assetsAfter,
		scenesBefore,
		scenesAfter,
		onDo: () => {
			if (keepPrevious) setPreviousVisibility(true);
			else {
				hold(id, true);
				if (original) hold(original.id, true);
			}
			hold(added.id, false);
			if (addedOriginal) hold(addedOriginal.id, false);
			remapCanvasMedia(editor, projectId, previous, added);
		},
		onUndo: () => {
			if (keepPrevious) setPreviousVisibility(previous.ephemeral);
			else {
				hold(id, false);
				if (original) hold(original.id, false);
			}
			hold(added.id, true);
			if (addedOriginal) hold(addedOriginal.id, true);
			remapCanvasMedia(editor, projectId, added, previous);
		},
	});
	return added;
}

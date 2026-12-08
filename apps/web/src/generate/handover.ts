// переносит тебя в раздел ИИ-видео, где она уже вшита как кадр … если выделил несколько генераций — «Использовать как
// референсы»»; and for a clip: «Для липсинка», «Для моушн-контроля», «Как референс-видео»). ONE list of choices for what
// is selected — a result card, a Media item, a timeline clip — and one hand-over: AI video opens where it was used last
// (the left panel or its own window) on the tab the choice names, the inputs already set, the words field focused. The
// service of the job stays the one chosen for video (Settings → Services). «In the canvas» is the node canvas's (a ready
// chain with the inputs wired: src/nodes, its engineer).
import { create } from "zustand";
import { activePointBackend } from "@/cloud/client";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { switchAiWindow, useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { EditorCore, type EditorCore as Editor } from "@/core";
import { videoModelsFor, type VideoMode } from "@/fal/video";
import { t } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { clipSource } from "@/nodes/components/clip-source";
import { VideoCache } from "@/services/video-cache/service";
import { importToMedia } from "@/studio/client/editor-bridge";

export type HandAction = "animate" | "frames" | "refs" | "extend" | "last-frame" | "motion" | "ref-video" | "talk";

export interface HandOption {
	action: HandAction;
	/** English; t() translates. */
	label: string;
}

/** What is selected, by its kind only. */
export interface HandKindOf {
	type: "image" | "video" | "audio" | string;
}

/** The choices for what is selected (empty: nothing to hand on — a sound, or nothing). */
export function handOptions(items: readonly HandKindOf[]): HandOption[] {
	const pics = items.filter((x) => x.type === "image").length;
	const clips = items.filter((x) => x.type === "video").length;
	const sounds = items.filter((x) => x.type === "audio").length;
	let options: HandOption[] = [];
	// a picture and a sound together: the picture says it (the checker, 28.11, M2)
	if (pics === 1 && sounds === 1 && items.length === 2) options = [{ action: "talk", label: "Make it talk" }];
	else if (pics + clips !== items.length || !items.length) return [];
	else if (items.length === 1 && pics === 1)
		options = [
			{ action: "animate", label: "Animate" },
			{ action: "talk", label: "Make it talk" },
			{ action: "refs", label: "As a reference" },
		];
	else if (items.length === 1 && clips === 1)
		options = [
			{ action: "extend", label: "Extend clip" },
			{ action: "last-frame", label: "From the last frame" },
			{ action: "motion", label: "For motion control" },
			{ action: "ref-video", label: "As a reference video" },
		];
	else if (items.length === 2 && pics === 2)
		options = [
			{ action: "frames", label: "First and last frame" },
			{ action: "refs", label: "As references" },
		];
	else options = [{ action: "refs", label: "As references" }];
	// A menu item is a promise of a real run. Do not offer a mode with no compatible Modal worker.
	return options.filter((option) => videoModelsFor(HAND_MODE[option.action], { kie: false, backend: activePointBackend() }).length > 0);
}

/** The tab each choice opens. */
export const HAND_MODE: Record<HandAction, VideoMode> = {
	animate: "image",
	frames: "frames",
	refs: "reference",
	extend: "extend",
	"last-frame": "image",
	motion: "motion",
	"ref-video": "reference",
	talk: "avatar",
};

/** What AI video takes on opening: the tab and the Media items in their places (read once by the form). */
export interface Handed {
	projectId: string;
	mode: VideoMode;
	pictures: string[];
	clips: string[];
	/** A voice or a song (the avatar's sound). */
	sounds?: string[];
	at: number;
	/** The clips' own pieces of their files (a clip's trim): the form takes the clip, not the whole file. */
	clipRanges?: Record<string, HandRange>;
}

/** A clip's own piece of the file (its trim), in seconds of the source. */
export interface HandRange {
	/** Where the clip's piece starts in the file. */
	from: number;
	/** Where it ends (the clip's length × its speed, as the nodes' canvas computes it). */
	to: number;
	/** The source time actually sampled for the final frame of a timeline clip. */
	lastFrameAt?: number;
}

export const useHandover = create<{
	pending: Handed | null;
	schema: Handed | null;
	lipsyncAudio: { projectId: string; mediaId: string } | null;
}>(() => ({ pending: null, schema: null, lipsyncAudio: null }));

export function handAudioToLipsync(asset: MediaAsset, fromWindow: string): void {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId || asset.type !== "audio" || !editor.media.getAssets().some((item) => item.id === asset.id)) return;
	useHandover.setState({ lipsyncAudio: { projectId, mediaId: asset.id } });
	switchAiWindow(fromWindow, "photo");
}

/**
 * The item's own piece of the file: what the caller said, else the selected clip's (the timeline's right-click hands
 * over the clip, not the file it came from). Null when the item is a whole file.
 */
export function handRange({
	mediaId,
	given,
	editor,
}: {
	mediaId: string;
	given?: Readonly<Record<string, HandRange>>;
	editor: Editor;
}): HandRange | undefined {
	if (given) return given[mediaId];
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return undefined;
	const picked = new Set(editor.selection.getSelectedElements().map((s) => s.elementId));
	if (!picked.size) return undefined;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		for (const element of track.elements as Parameters<typeof clipSource>[0][]) {
			if (!picked.has(element.id)) continue;
			const ref = clipSource(element, track.id, "video");
			if (!ref || ref.mediaId !== mediaId || !ref.trim) continue;
			return { from: ref.trim.from, to: ref.trim.from + ref.trim.length };
		}
	}
	return undefined;
}

/** The last frame of a clip as a picture in Media (for «From the last frame»). */
async function lastFrameOf(editor: EditorCore, projectId: string, asset: MediaAsset, at?: number): Promise<MediaAsset> {
	const cache = new VideoCache();
	try {
		const last = Math.max(0, (asset.duration ?? 0) - 0.001);
		const time = Math.max(0, asset.duration ? Math.min(at ?? last, last) : at ?? 0);
		const frame = await cache.getFrameAt({ mediaId: asset.id, file: asset.file, time });
		if (!frame) throw new Error(t("The clip can't be read"));
		const canvas = frame.canvas;
		const blob = "convertToBlob" in canvas
			? await canvas.convertToBlob({ type: "image/png" })
			: await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error(t("The frame can't be taken")))), "image/png"));
		const file = new File([blob], `${asset.name.replace(/\.[^.]+$/, "")} · last frame.png`, { type: "image/png" });
		return await importToMedia(editor, file, projectId, "result");
	} finally {
		cache.clearAll();
	}
}

/** Hands the items (in their order) to AI video for the choice. */
export async function handOver(
	action: HandAction,
	items: readonly MediaAsset[],
	sounds: readonly MediaAsset[] = [],
	/** The items' own pieces of their files (a clip's trim), when the caller knows them. */
	ranges?: Readonly<Record<string, HandRange>>,
	fromWindow?: string,
): Promise<void> {
	const backend = activePointBackend();
	if (!videoModelsFor(HAND_MODE[action], { kie: false, backend }).length) throw new Error(t(backend === "modal" ? "This AI mode is not available in the connected Modal catalog yet." : "This AI mode is not available in the selected catalog yet."));
	// a sound among the items is the avatar's sound
	if (!sounds.length) sounds = items.filter((a) => a.type === "audio");
	let pictures = items.filter((a) => a.type === "image").map((a) => a.id);
	const clips = items.filter((a) => a.type === "video").map((a) => a.id);
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error(t("Open a project first."));
	if (fromWindow) {
		const available = new Set(editor.media.getAssets().map((asset) => asset.id));
		if (items.some((item) => !available.has(item.id))) throw new Error(t("Reference unavailable. Replace or remove it."));
	}
	const rangeOf = (asset: MediaAsset) => handRange({ mediaId: asset.id, given: ranges ?? {}, editor });
	if (action === "last-frame" && items[0]) {
		const range = rangeOf(items[0]);
		pictures = [(await lastFrameOf(editor, projectId, items[0], range?.lastFrameAt ?? range?.to)).id];
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
	}
	// the clips' own pieces of their files: the form takes the clip, not the whole file
	const clipRanges: Record<string, HandRange> = {};
	for (const item of items) {
		const range = rangeOf(item);
		if (range) clipRanges[item.id] = range;
	}
	const handed: Handed = {
		projectId,
		mode: HAND_MODE[action],
		pictures,
		clips: action === "last-frame" ? [] : clips,
		sounds: sounds.map((a) => a.id),
		at: Date.now(),
		...(Object.keys(clipRanges).length ? { clipRanges } : {}),
	};
	useHandover.setState({ pending: handed, schema: handed });
	// A take used inside a generator continues in an AI window. The Media and timeline menus keep their original behavior.
	if (fromWindow) switchAiWindow(fromWindow, "ai-video");
	else if (useAiWindows.getState().open.includes("ai-video")) useAiWindows.getState().show("ai-video");
	else {
		const panel = useAssetsPanelStore.getState();
		panel.setActiveTab("avatar");
		panel.setSection("avatar", "ai-video");
	}
}

// переносит тебя в раздел ИИ-видео, где она уже вшита как кадр … если выделил несколько генераций — «Использовать как
// референсы»»; and for a clip: «Для липсинка», «Для моушн-контроля», «Как референс-видео»). ONE list of choices for what
// is selected — a result card, a Media item, a timeline clip — and one hand-over: AI video opens where it was used last
// (the left panel or its own window) on the tab the choice names, the inputs already set, the words field focused. The
// service of the job stays the one chosen for video (Settings → Services). «In the canvas» is the node canvas's (a ready
// chain with the inputs wired: src/nodes, its engineer).
import { create } from "zustand";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { EditorCore } from "@/core";
import type { VideoMode } from "@/fal/video";
import type { MediaAsset } from "@/media/types";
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
	// a picture and a sound together: the picture says it (the checker, 28.11, M2)
	if (pics === 1 && sounds === 1 && items.length === 2) return [{ action: "talk", label: "Make it talk" }];
	if (pics + clips !== items.length || !items.length) return [];
	if (items.length === 1 && pics === 1)
		return [
			{ action: "animate", label: "Animate" },
			{ action: "talk", label: "Make it talk" },
			{ action: "refs", label: "As a reference" },
		];
	if (items.length === 1 && clips === 1)
		return [
			// one name everywhere: the clip menu's «Extend clip» (M3)
			{ action: "extend", label: "Extend clip" },
			{ action: "last-frame", label: "From the last frame" },
			{ action: "motion", label: "For motion control" },
			{ action: "ref-video", label: "As a reference video" },
		];
	if (items.length === 2 && pics === 2)
		return [
			{ action: "frames", label: "First and last frame" },
			{ action: "refs", label: "As references" },
		];
	return [{ action: "refs", label: "As references" }];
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
	mode: VideoMode;
	pictures: string[];
	clips: string[];
	/** A voice or a song (the avatar's sound). */
	sounds?: string[];
	at: number;
}

export const useHandover = create<{ pending: Handed | null; schema: Handed | null }>(() => ({ pending: null, schema: null }));

/** The last frame of a clip as a picture in Media (for «From the last frame»). */
async function lastFrameOf(asset: MediaAsset): Promise<MediaAsset> {
	const url = asset.url ?? (asset.file ? URL.createObjectURL(asset.file) : "");
	const video = document.createElement("video");
	video.muted = true;
	video.preload = "auto";
	video.src = url;
	await new Promise<void>((ok, fail) => {
		video.onloadedmetadata = () => ok();
		video.onerror = () => fail(new Error("The clip can't be read"));
	});
	await new Promise<void>((ok) => {
		video.onseeked = () => ok();
		video.currentTime = Math.max(0, (video.duration || 0) - 0.05);
	});
	const canvas = document.createElement("canvas");
	canvas.width = video.videoWidth;
	canvas.height = video.videoHeight;
	canvas.getContext("2d")?.drawImage(video, 0, 0);
	const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("The frame can't be taken"))), "image/png"));
	const editor = EditorCore.getInstance();
	const file = new File([blob], `${asset.name.replace(/\.[^.]+$/, "")} · last frame.png`, { type: "image/png" });
	return importToMedia(editor, file, editor.project.getActiveOrNull()?.metadata.id, "result");
}

/** Hands the items (in their order) to AI video for the choice. */
export async function handOver(action: HandAction, items: readonly MediaAsset[], sounds: readonly MediaAsset[] = []): Promise<void> {
	// a sound among the items is the avatar's sound
	if (!sounds.length) sounds = items.filter((a) => a.type === "audio");
	let pictures = items.filter((a) => a.type === "image").map((a) => a.id);
	const clips = items.filter((a) => a.type === "video").map((a) => a.id);
	if (action === "last-frame" && items[0]) pictures = [(await lastFrameOf(items[0])).id];
	const handed: Handed = { mode: HAND_MODE[action], pictures, clips: action === "last-frame" ? [] : clips, sounds: sounds.map((a) => a.id), at: Date.now() };
	useHandover.setState({ pending: handed, schema: handed });
	// where AI video was used last: its own window when it is open, else the left panel's AI tab
	if (!useAiWindows.getState().open.includes("ai-video")) {
		const panel = useAssetsPanelStore.getState();
		panel.setActiveTab("avatar");
		panel.setSection("avatar", "ai-video");
	}
}

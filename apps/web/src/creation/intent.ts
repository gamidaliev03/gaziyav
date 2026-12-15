import { create } from "zustand";
import type { VideoMode } from "@/fal/video";
import type { MediaAsset } from "@/media/types";

export type CreationMode = VideoMode | "picture" | "retouch" | "speech" | "sync" | "product";
export type Shape = "16:9" | "9:16" | "1:1";
export interface CreationIntent {
	mode: CreationMode;
	story?: boolean | "circus";
	prompt?: string;
	shape?: Shape;
	modelId?: string;
	settings?: Record<string, string | number | boolean>;
	files?: Record<string, File[]>;
	// Edges on the board use asset ids. Resolve them only in the owning project.
	assets?: Record<string, string[]>;
	outputType?: MediaAsset["type"];
	onTake?: (asset: MediaAsset) => boolean;
}

export const modes = {
	text: "From a prompt", image: "Animate a photo", frames: "First and last frame",
	reference: "Use references", motion: "Transfer motion", edit: "Change a video",
	extend: "Extend a shot", avatar: "Talking portrait", picture: "Make an image",
	retouch: "Edit an image", speech: "Voice-over", sync: "Lip sync", product: "Product film",
} satisfies Record<CreationMode, string>;
export const videoModes = ["text", "image", "frames", "reference", "motion", "edit", "extend", "avatar"] as const;
export const isPicture = (mode: CreationMode) => mode === "picture" || mode === "retouch";

// A one-project handoff, deliberately outside both the undo stack and persisted state.
interface Opening {
	projectId: string;
	intent: CreationIntent;
}
export const useCreation = create<{ opening?: Opening }>(() => ({}));
export function openCreation(projectId: string, intent: CreationIntent = { mode: "text" }) {
	if (projectId) useCreation.setState({ opening: { projectId, intent } });
}
export function closeCreation(opening: Opening) {
	if (useCreation.getState().opening === opening) useCreation.setState({ opening: undefined });
}

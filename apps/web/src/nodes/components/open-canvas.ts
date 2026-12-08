import { isMediaPoolAsset } from "@/media/visibility";
// The way in (the AI hub's «Canvas», ⌘K): opens the canvas on the open project's boards. Light on purpose — no React
// Flow, no window code — so the hub and the tool list never pull the canvas chunk in.
import { activePointBackend } from "@/cloud/client";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { EditorCore } from "@/core";
import { videoModelsFor } from "@/fal/video";
import type { StarterHint } from "../model";
import { buildPickChain, PICK_CHAINS, type PickChainId, type PickItem, pickChains, runnableChains } from "../recipes";
import { useNodesStore } from "../store";
import { useCanvasFocus } from "./canvas-state";

export type { PickChainId, PickItem };

/** The AI hub's section → the nodes an empty board starts with. */
export const HINT_OF_SECTION: Record<string, StarterHint> = {
	"ai-image": "image",
	"ai-video": "video",
	voice: "voice",
	photo: "lipsync",
	translator: "dub",
};

export function hintOfSection(section: string | undefined): StarterHint | undefined {
	return section ? HINT_OF_SECTION[section] : undefined;
}

/** Opens the canvas for the open project. false when no project is open. */
export function openCanvas(hint?: StarterHint): boolean {
	const project = EditorCore.getInstance().project.getActiveOrNull();
	if (!project) return false;
	const section = useAssetsPanelStore.getState().sections.avatar;
	useNodesStore.getState().openFor(project.metadata.id, project.boards, hint ?? hintOfSection(section));
	return true;
}

export function closeCanvas(): void {
	useNodesStore.getState().close();
}

// ─── «В канве» (the right-click menu of a result card, Media and the timeline) ───────────────────────────────────

/** Whether the selected catalog has a video model for this tab (the rule generate/handover.ts follows). */
const hasVideoMode = (mode: Parameters<typeof videoModelsFor>[0]): boolean => videoModelsFor(mode, { kie: false, backend: activePointBackend() }).length > 0;

/** The chains a choice offers, for the menu: ids and English titles (shown through t()). Empty: no «В канве» for it.
 * Only chains whose generated clip has a provider model are listed: a menu item must not open a board that cannot run. */
export function canvasChoicesFor(items: readonly PickItem[]): Array<{ id: PickChainId; title: string; line: string }> {
	return runnableChains(pickChains(items), hasVideoMode).map((id) => ({ id, ...PICK_CHAINS[id] }));
}

/**
 * Opens the canvas on a new board with the chain for the choice, its inputs already wired; the cursor goes to the
 * field to fill. `chain`: one of canvasChoicesFor's ids (none: the first). false: no project, or nothing for it.
 */
export function openCanvasWith(items: readonly PickItem[], chain?: PickChainId, voiceText?: string): boolean {
	const ids = runnableChains(pickChains(items), hasVideoMode);
	const id = chain ? ids.find((id) => id === chain) : ids[0];
	if (!id || !openCanvas()) return false;
	const assets = EditorCore.getInstance().media.getAssets().filter(isMediaPoolAsset);
	const built = buildPickChain(id, items, { x: 0, y: 0 }, (kind) => assets.some((a) => (kind === "picture" ? a.type === "image" : a.type === kind)), voiceText);
	const s = useNodesStore.getState();
	s.addBoard(built.name);
	s.addGraph(built.nodes, built.edges);
	useCanvasFocus.setState({ id: built.first });
	return true;
}

// The built app's harness opens it the way the right-click menu does (test/node-canvas-simple.mjs).
if (typeof window !== "undefined") (window as unknown as { __gzCanvasOpen?: unknown }).__gzCanvasOpen = { canvasChoicesFor, openCanvasWith };

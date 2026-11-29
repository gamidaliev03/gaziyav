// The way in (the AI hub's «Canvas», ⌘K): opens the canvas on the open project's boards. Light on purpose — no React
// Flow, no window code — so the hub and the tool list never pull the canvas chunk in.
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { EditorCore } from "@/core";
import type { StarterHint } from "../model";
import { buildPickChain, PICK_CHAINS, type PickChainId, type PickItem, pickChains } from "../recipes";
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

/** The chains a choice offers, for the menu: ids and English titles (shown through t()). Empty: no «В канве» for it. */
export function canvasChoicesFor(items: readonly PickItem[]): Array<{ id: PickChainId; title: string; line: string }> {
	return pickChains(items).map((id) => ({ id, ...PICK_CHAINS[id] }));
}

/**
 * Opens the canvas on a new board with the chain for the choice, its inputs already wired; the cursor goes to the
 * field to fill. `chain`: one of canvasChoicesFor's ids (none: the first). false: no project, or nothing for it.
 */
export function openCanvasWith(items: readonly PickItem[], chain?: PickChainId): boolean {
	const ids = pickChains(items);
	const id = chain && ids.includes(chain) ? chain : ids[0];
	if (!id || !openCanvas()) return false;
	const assets = EditorCore.getInstance().media.getAssets().filter((a) => !a.ephemeral);
	const built = buildPickChain(id, items, { x: 0, y: 0 }, (kind) => assets.some((a) => (kind === "picture" ? a.type === "image" : a.type === kind)));
	const s = useNodesStore.getState();
	s.addBoard(built.name);
	s.addGraph(built.nodes, built.edges);
	useCanvasFocus.setState({ id: built.first });
	return true;
}

// The built app's harness opens it the way the right-click menu does (test/node-canvas-simple.mjs).
if (typeof window !== "undefined") (window as unknown as { __gzCanvasOpen?: unknown }).__gzCanvasOpen = { canvasChoicesFor, openCanvasWith };

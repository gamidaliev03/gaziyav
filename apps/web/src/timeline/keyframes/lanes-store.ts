/**
 * The keyframe lanes' own UI state (timeline/keyframes/**):
 * - `extra`: lanes added with «+» for a parameter that has no keys yet (per clip);
 * - `focus`: the lane last pressed — ⌥K («toggle-keyframe») keys only that parameter while it is under the playhead;
 * - the open clips (timeline-store `expandedElementIds`) and the extra lanes are remembered across launches.
 */
import { create } from "zustand";
import type { AnimationPath } from "@/animation/types";
import { EditorCore } from "@/core";
import { useTimelineStore } from "@/timeline/timeline-store";

export interface FocusedLane {
	trackId: string;
	elementId: string;
	propertyPath: AnimationPath;
}

interface LanesState {
	extra: Record<string, AnimationPath[]>;
	focus: FocusedLane | null;
	addLane: (elementId: string, path: AnimationPath) => void;
	removeLane: (elementId: string, path: AnimationPath) => void;
	setFocus: (focus: FocusedLane | null) => void;
}

const NO_LANES: AnimationPath[] = [];
const MEMORY_KEY = "gaziyav.keyframeLanes.v1";
const MEMORY_MAX = 300;

/** Track heights are laid out from `expandedElementIds`: a new Set makes the rows measure the lanes again. */
function relayout(): void {
	const store = useTimelineStore.getState();
	useTimelineStore.setState({ expandedElementIds: new Set(store.expandedElementIds) });
}

let focusIsCurrent: (() => boolean) | undefined;
let stopFocusWatching: (() => void) | undefined;

export const useKeyframeLanesStore = create<LanesState>()((set, get) => ({
	extra: {},
	focus: null,
	addLane: (elementId, path) => {
		const current = get().extra[elementId] ?? NO_LANES;
		if (current.includes(path)) return;
		set({ extra: { ...get().extra, [elementId]: [...current, path] } });
		relayout();
	},
	removeLane: (elementId, path) => {
		const current = get().extra[elementId];
		if (!current?.includes(path)) return;
		const next = current.filter((p) => p !== path);
		const extra = { ...get().extra };
		if (next.length) extra[elementId] = next;
		else delete extra[elementId];
		set({ extra });
		relayout();
	},
	setFocus: (focus) => {
		const now = get().focus;
		if (focus && focusIsCurrent?.() && now?.trackId === focus.trackId && now.elementId === focus.elementId && now.propertyPath === focus.propertyPath) return;
		stopFocusWatching?.();
		stopFocusWatching = undefined;
		focusIsCurrent = undefined;
		if (focus) {
			const editor = EditorCore.peekInstance();
			const projectId = editor?.project.getActiveOrNull()?.metadata.id;
			const sceneId = editor?.scenes.getActiveSceneOrNull()?.id;
			if (!editor || !projectId || !sceneId) {
				if (now) set({ focus: null });
				return;
			}
			const sessionRevision = editor.project.getSessionRevision();
			// Duplicate projects and legacy sibling scenes may reuse clip IDs.
			// A transient lane pick belongs to this editor session and timeline,
			// unlike remembered expanded rows. Leaving and returning releases it.
			const valid = () =>
				EditorCore.peekInstance() === editor &&
				editor.project.getActiveOrNull()?.metadata.id === projectId &&
				editor.project.getSessionRevision() === sessionRevision &&
				editor.scenes.getActiveSceneOrNull()?.id === sceneId;
			focusIsCurrent = valid;
			const clearIfChanged = () => { if (!valid()) get().setFocus(null); };
			const stopProject = editor.project.subscribe(clearIfChanged);
			const stopScenes = editor.scenes.subscribe(clearIfChanged);
			stopFocusWatching = () => { stopProject(); stopScenes(); };
		}
		if (now !== focus) set({ focus });
	},
}));

export function getExtraLanes(elementId: string): AnimationPath[] {
	return useKeyframeLanesStore.getState().extra[elementId] ?? NO_LANES;
}

export function useExtraLanes(elementId: string): AnimationPath[] {
	return useKeyframeLanesStore((s) => s.extra[elementId] ?? NO_LANES);
}

export function getFocusedLane(): FocusedLane | null {
	const state = useKeyframeLanesStore.getState();
	if (state.focus && !focusIsCurrent?.()) {
		state.setFocus(null);
		return null;
	}
	return state.focus;
}

// ── memory: which clips were open, and their extra lanes ──
let remembered = false;

/** Reads the open clips back once, then writes every change (the newest first, at most MEMORY_MAX clips). */
export function rememberKeyframeLanes(): void {
	if (remembered || typeof window === "undefined") return;
	remembered = true;
	try {
		const raw = window.localStorage.getItem(MEMORY_KEY);
		const saved = raw ? (JSON.parse(raw) as { open?: unknown; extra?: unknown }) : null;
		const open = Array.isArray(saved?.open) ? saved.open.filter((id): id is string => typeof id === "string") : [];
		const extra =
			saved?.extra && typeof saved.extra === "object" ? (saved.extra as Record<string, AnimationPath[]>) : {};
		if (open.length) {
			const ids = new Set(useTimelineStore.getState().expandedElementIds);
			for (const id of open) ids.add(id);
			useTimelineStore.setState({ expandedElementIds: ids });
		}
		if (Object.keys(extra).length) useKeyframeLanesStore.setState({ extra });
	} catch {
		// a damaged entry: start with every clip closed
	}
	const save = () => {
		try {
			const open = [...useTimelineStore.getState().expandedElementIds].slice(-MEMORY_MAX);
			const keep = new Set(open);
			const extra = Object.fromEntries(
				Object.entries(useKeyframeLanesStore.getState().extra).filter(([id]) => keep.has(id)),
			);
			window.localStorage.setItem(MEMORY_KEY, JSON.stringify({ open, extra }));
		} catch {
			// storage full or blocked: the lanes still work, only not across launches
		}
	};
	useTimelineStore.subscribe((state, previous) => {
		if (state.expandedElementIds !== previous.expandedElementIds) save();
	});
	useKeyframeLanesStore.subscribe((state, previous) => {
		if (state.extra !== previous.extra) save();
	});
}

// The open clips come back with the editor (outside any render: the timeline store is set before the clips draw).
if (typeof window !== "undefined") rememberKeyframeLanes();

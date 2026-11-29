// The grading window's stills: a frame as it looked (PNG) with the grade that made it, kept per project on this Mac
// (IndexedDB, beside the project, not in the project file). A still is a reference to wipe against and a grade to
// put on another clip. Grabbing one is «Grab still»; the row of them is stills-row.tsx.
import { create } from "zustand";
import { EditorCore } from "@/core";
import { tracksNow } from "@/effects/components/adjustment-view";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND } from "@/wasm";
import { type CopiedGrade, gradeOf } from "../clipboard";
import type { GradeTarget } from "../edit";
import { renderFrame, thumbnailOf } from "./snapshot";

export interface Still {
	/** `<project id>:<still id>` (the store's key). */
	id: string;
	projectId: string;
	createdAt: number;
	/** The frame as it looked, at the project's size. */
	png: Blob;
	width: number;
	height: number;
	/** A small JPEG for the row. */
	thumb: string;
	/** The grade of the clip or layer it was grabbed from. */
	grade: CopiedGrade;
	/** Where it was grabbed (timeline seconds). */
	seconds: number;
	sourceName: string;
}

const adapter = new IndexedDBAdapter<Still>({ dbName: "gaziyav-grade-stills", storeName: "stills" });

interface StillsState {
	projectId: string | null;
	stills: Still[];
	loading: boolean;
}

export const useStills = create<StillsState>(() => ({ projectId: null, stills: [], loading: false }));

const activeProjectId = () => EditorCore.getInstance().project.getActive()?.metadata.id ?? null;

/** Reads the stills of the open project (again when the project changed). */
export async function loadStills(): Promise<Still[]> {
	const projectId = activeProjectId();
	if (!projectId) {
		useStills.setState({ projectId: null, stills: [] });
		return [];
	}
	if (useStills.getState().projectId === projectId && !useStills.getState().loading) return useStills.getState().stills;
	useStills.setState({ projectId, stills: [], loading: true });
	try {
		const keys = (await adapter.list()).filter((key) => key.startsWith(`${projectId}:`));
		const stills = (await Promise.all(keys.map((key) => adapter.get(key)))).filter((s): s is Still => !!s).sort((a, b) => a.createdAt - b.createdAt);
		if (activeProjectId() === projectId) useStills.setState({ stills, loading: false });
		return stills;
	} catch {
		useStills.setState({ loading: false });
		return [];
	}
}

/** The frame the player shows now, with the target's grade, kept as a still. */
export async function grabStill(target: GradeTarget): Promise<Still | null> {
	const projectId = activeProjectId();
	const tracks = tracksNow();
	if (!projectId || !tracks) return null;
	const editor = EditorCore.getInstance();
	editor.playback.pause();
	const frame = await renderFrame(tracks);
	if (!frame) return null;
	const still: Still = {
		id: `${projectId}:${generateUUID()}`,
		projectId,
		createdAt: Date.now(),
		png: frame.blob,
		width: frame.width,
		height: frame.height,
		thumb: await thumbnailOf(frame.blob),
		grade: gradeOf(target, tracks),
		seconds: frame.time / TICKS_PER_SECOND,
		sourceName: target.element.name,
	};
	await adapter.set({ key: still.id, value: still });
	if (useStills.getState().projectId === projectId) useStills.setState((s) => ({ stills: [...s.stills, still] }));
	return still;
}

export async function deleteStill(id: string) {
	await adapter.remove(id);
	useStills.setState((s) => ({ stills: s.stills.filter((x) => x.id !== id) }));
}

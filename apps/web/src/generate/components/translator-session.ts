"use client";

import { useCallback } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { EditorCore } from "@/core";
import { scopedStorageKey } from "@/demo/flag";
import { makeAttachmentUid } from "@/cloud/components/attachment-roles";

export type TranslatorTake = { assetId: string; meta: string[] };
export const EMPTY_TRANSLATOR_TAKES: TranslatorTake[] = [];

/** Persist only references: project Media owns the File, object URL and durable asset data. */
export const useTranslatorResults = create<{
	byProject: Record<string, TranslatorTake[]>;
	add: (projectId: string, take: TranslatorTake) => void;
	remove: (projectId: string, assetId: string) => void;
}>()(persist((set) => ({
	byProject: {},
	add: (projectId, take) => set((state) => ({ byProject: {
		...state.byProject,
		[projectId]: [take, ...(state.byProject[projectId] ?? []).filter((item) => item.assetId !== take.assetId)],
	} })),
	remove: (projectId, assetId) => set((state) => ({ byProject: {
		...state.byProject,
		[projectId]: (state.byProject[projectId] ?? []).filter((item) => item.assetId !== assetId),
	} })),
}), {
	name: scopedStorageKey("gaziyav.translator-results"),
	partialize: (state) => ({ byProject: state.byProject }),
}));

// Keep one live Computer source per project across panel/window remounts. Replacing/removing a source
// releases the old File, while other projects (including a duplicated draft) retain their own source.
const translatorFiles = new Map<string, File>();
const fileOwners = new Map<string, string>();

export function registerTranslatorFile(file: File, uid = makeAttachmentUid()): string {
	translatorFiles.set(uid, file);
	return uid;
}

export function getTranslatorFile(uid: string): File | undefined {
	return translatorFiles.get(uid);
}

export function retainTranslatorFileSource(projectId: string, uid: string | null) {
	if (!projectId) return;
	const previous = fileOwners.get(projectId);
	if (uid) fileOwners.set(projectId, uid);
	else fileOwners.delete(projectId);
	if (previous && previous !== uid && !Array.from(fileOwners.values()).includes(previous)) translatorFiles.delete(previous);
}

if (typeof window !== "undefined") {
	window.addEventListener("gz:project-duplicated", (event) => {
		const detail = (event as CustomEvent<{ from: string; to: string }>).detail;
		const uid = detail?.from && fileOwners.get(detail.from);
		if (uid && detail.to) fileOwners.set(detail.to, uid);
	});
}

type TranslatorActivity = { stage: string | null; mediaDubStage: string | null; error: string | null; dubbing: boolean };
const EMPTY_ACTIVITY: TranslatorActivity = { stage: null, mediaDubStage: null, error: null, dubbing: false };
const useTranslatorActivityStore = create<{ byProject: Record<string, TranslatorActivity>; patch: (projectId: string, patch: Partial<TranslatorActivity>) => void }>((set) => ({
	byProject: {},
	patch: (projectId, patch) => set((state) => ({ byProject: { ...state.byProject, [projectId]: { ...EMPTY_ACTIVITY, ...state.byProject[projectId], ...patch } } })),
}));

/** Runtime-only activity belongs to the project, not the panel/window displaying it. */
export function useTranslatorActivityField<K extends keyof TranslatorActivity>(projectId: string, field: K): [TranslatorActivity[K], (value: TranslatorActivity[K]) => void] {
	const value = useTranslatorActivityStore((state) => (state.byProject[projectId] ?? EMPTY_ACTIVITY)[field]);
	const set = useCallback((value: TranslatorActivity[K]) => useTranslatorActivityStore.getState().patch(projectId, { [field]: value }), [projectId, field]);
	return [value, set];
}

type TranslatorControls = {
	translation: { current: AbortController | null }; dub: { current: AbortController | null };
	context: { current: string }; intent: { current: string };
	translationStarted: string; dubStarted: string;
};
const controlsByProject = new Map<string, TranslatorControls>();
export function translatorControls(projectId: string): TranslatorControls {
	let controls = controlsByProject.get(projectId);
	if (!controls) {
		controls = { translation: { current: null }, dub: { current: null }, context: { current: "" }, intent: { current: "" }, translationStarted: "", dubStarted: "" };
		controlsByProject.set(projectId, controls);
	}
	return controls;
}

/** A real project switch stops old work. A panel/window remount does not. */
export function activateTranslatorProject(projectId: string) {
	for (const [id, controls] of controlsByProject) {
		if (id === projectId) continue;
		controls.translation.current?.abort();
		controls.dub.current?.abort();
		controls.translation.current = null;
		controls.dub.current = null;
		useTranslatorActivityStore.getState().patch(id, { stage: null, mediaDubStage: null, dubbing: false });
	}
}

/** Observe only this live run, even with no view mounted. Abort and finally both release the subscription. */
export function watchTranslatorProject(projectId: string, controller: AbortController): () => void {
	if (controller.signal.aborted) return () => {};
	const project = EditorCore.getInstance().project;
	let listening = true;
	let unsubscribe = () => {};
	const cleanup = () => {
		if (!listening) return;
		listening = false;
		unsubscribe();
		controller.signal.removeEventListener("abort", cleanup);
	};
	const checkProject = () => {
		const current = project.getActiveOrNull()?.metadata.id ?? "";
		if (current === projectId) return;
		controller.abort();
		activateTranslatorProject(current);
	};
	unsubscribe = project.subscribe(checkProject);
	controller.signal.addEventListener("abort", cleanup, { once: true });
	checkProject();
	return cleanup;
}

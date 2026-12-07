"use client";

// A project's own defaults (Project settings → Services, and a model picked in a list inside the project): kept in the
// project (TProjectSettings.defaults, saved with it, not a step of the undo history) and announced to the server while
// the project is open, so every job of that project runs on them. A project without picks follows Settings.
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useFal } from "@/fal/client";
import { cleanPicks, type JobId, type ProjectPicks, voiceForClone } from "./jobs";
import { servicesCall, type ServicesState, useServices } from "./services-store";

const EMPTY: ProjectPicks = {};

/** The open project's picks ({} outside a project). */
export function useProjectDefaults(): ProjectPicks {
	return useEditor((e) => (e.project.getActiveOrNull()?.settings.defaults as ProjectPicks | undefined) ?? EMPTY, ["project"]);
}

const activeProject = () => EditorCore.getInstance().project.getActiveOrNull();
let queuedAnnouncement: { key: string; result: Promise<void> } | undefined;

/** Tells the server which project is open and its picks (null: none), then reads the lists and the models again. */
function announce(projectId: string | null, picks: ProjectPicks) {
	const key = JSON.stringify([projectId, picks]);
	const previous = queuedAnnouncement;
	if (previous?.key === key) return previous.result;
	const result = (previous?.result.catch(() => {}) ?? Promise.resolve()).then(async () => {
		if (queuedAnnouncement?.key !== key) return;
		const state = await servicesCall<ServicesState>("/project", { projectId, picks });
		if (queuedAnnouncement?.key === key) {
			useServices.getState().set(state);
			void useFal.getState().refresh();
		}
	});
	queuedAnnouncement = { key, result };
	void result.finally(() => {
		if (queuedAnnouncement?.result === result) queuedAnnouncement = undefined;
	}).catch(() => {});
	return result;
}

/**
 * Sets (option) or clears (null) the open project's pick of a job. A clone pick is its voice model's (an added voice
 * speaks only on its own platform), so it sets the project's Voice.
 */
export async function setProjectDefault(job: JobId, option: string | null) {
	const project = activeProject();
	if (!project) return;
	const next: ProjectPicks = { ...cleanPicks(project.settings.defaults) };
	if (job === "clone") {
		if (option === null) delete next.tts;
		else {
			const rows = useServices.getState().state?.jobs ?? [];
			const tts = rows.find((r) => r.id === "tts");
			const voice = voiceForClone(option, next.tts ?? tts?.app, tts?.options.map((o) => o.id) ?? []);
			if (!voice) return;
			next.tts = voice;
		}
	} else if (option === null) delete next[job];
	else next[job] = option;
	await EditorCore.getInstance().project.updateSettings({ settings: { defaults: next }, pushHistory: false });
	await announce(project.metadata.id, next);
}

/** A model picked in a list inside the editor: the open project's, else (no project open) Settings'. */
export async function chooseHere(job: JobId, id: string): Promise<void> {
	if (activeProject()) return setProjectDefault(job, id);
	await setAppDefault(job, id);
}

/** Changes Settings' default of a job (the app-wide one). */
export async function setAppDefault(job: JobId, option: string): Promise<void> {
	useServices.getState().set(await servicesCall<ServicesState>("/default", { job, option }));
	await useFal.getState().refresh();
}

/** No markup: keeps the server told which project is open and what it picked (mounted once, with Settings). */
export function ProjectDefaultsSync() {
	const path = usePathname() ?? "";
	const inEditor = path.startsWith("/editor");
	const id = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null, ["project"]);
	const picks = useProjectDefaults();
	const key = inEditor && id ? `${id}:${JSON.stringify(picks)}` : "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: the key holds the project and its picks
	useEffect(() => {
		const projectId = key ? id : null;
		const selected = key ? picks : EMPTY;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let disposed = false;
		void announce(projectId, selected).catch(() => {
			if (!disposed) retry = setTimeout(() => void announce(projectId, selected).catch(() => {}), 1000);
		});
		return () => {
			disposed = true;
			clearTimeout(retry);
		};
	}, [key]);
	return null;
}

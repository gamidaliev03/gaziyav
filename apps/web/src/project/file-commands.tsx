"use client";

import { useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { EXTENSION, importProjectFile, projectArchiveName, projectFileBlob } from "@/demo/project-file";
import { useEditor } from "@/editor/use-editor";
import { saveToFolder } from "@/export/deliver";
import { t } from "@/i18n";
import { flushPendingDiskCopy } from "@/services/storage/disk-copies";
import { downloadBlob } from "@/utils/browser";

export const isProjectFile = (file: File): boolean => file.name.toLowerCase().endsWith(EXTENSION);
const editorPath = (id: string) => `/editor/${id}`;
const currentId = (editor: EditorCore) => editor.project.getActiveOrNull()?.metadata.id;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : t("Please try again");

/** Wait for the active project's last edit before taking a portable copy or leaving it. */
async function saveBeforeProjectFile(editor: EditorCore, id: string): Promise<void> {
	do {
		if (currentId(editor) !== id) throw new Error(t("The open project changed. Try again."));
		if (!(await editor.save.flush())) throw new Error(t("Couldn't save the project"));
	} while (editor.save.getIsDirty());
	await flushPendingDiskCopy(id);
	if (currentId(editor) !== id) throw new Error(t("The open project changed. Try again."));
}

export function useOpenProjectFile(beforeImport?: () => Promise<void>) {
	const editor = useEditor();
	const router = useRouter();
	const input = useRef<HTMLInputElement>(null);
	const opening = useRef(false);

	async function openProjectFile(file: File) {
		if (opening.current) return;
		const from = window.location.pathname;
		const previous = currentId(editor);
		const stillHere = () => window.location.pathname === from && currentId(editor) === previous;
		opening.current = true;
		const notice = toast.loading(t("Opening project file…"));
		let imported: string | undefined;
		try {
			await beforeImport?.();
			if (!stillHere()) return;
			if (previous) await saveBeforeProjectFile(editor, previous);
			imported = await importProjectFile(file);
			if (stillHere() && previous && editor.save.getIsDirty()) await saveBeforeProjectFile(editor, previous);
			if (stillHere()) {
				router.push(editorPath(imported));
				return;
			}
		} catch (error) {
			toast.error(imported ? t("The project file is in your library. Save the current project before switching.") : t("This file couldn't be opened"), {
				description: errorMessage(error),
			});
		} finally {
			opening.current = false;
			toast.dismiss(notice);
		}
		if (imported) {
			void editor.project.loadAllProjects();
			if (!stillHere()) toast.success(t("Project file added to your library."));
		}
	}

	const picker = (
		<input
			ref={input}
			type="file"
			accept={EXTENSION}
			hidden
			data-testid="open-project-archive-input"
			onChange={(event) => {
				const file = event.currentTarget.files?.[0];
				event.currentTarget.value = "";
				if (file) void openProjectFile(file);
			}}
		/>
	);
	return { picker, openProjectFile, pickProjectFile: () => { if (!opening.current) input.current?.click(); } };
}

const saving = new WeakSet<EditorCore>();

/** Save a self-contained copy without changing the original project's links. */
export async function saveProjectFile(editor: EditorCore): Promise<void> {
	const project = editor.project.getActiveOrNull();
	if (!project || saving.has(editor)) return;
	const id = project.metadata.id;
	const app = (window as Window & { studioApp?: {
		pickFolder?: (title: string) => Promise<string | null>;
		reveal?: (path: string) => void;
	} }).studioApp;
	let notice: ReturnType<typeof toast.loading> | undefined;
	saving.add(editor);
	try {
		const folder = await app?.pickFolder?.(t("Choose where to save the project"));
		if (app?.pickFolder && !folder) return;
		notice = toast.loading(t("Saving project file…"));
		await saveBeforeProjectFile(editor, id);
		const name = editor.project.getActiveOrNull()?.metadata.name || project.metadata.name;
		const filename = projectArchiveName(name);
		const data = await projectFileBlob(id);
		if (folder) {
			const file = await saveToFolder({ data, folder, name: filename });
			const reveal = app?.reveal;
			toast.success(t("Project file saved."), {
				description: file,
				...(reveal && { action: { label: t("Show in Finder"), onClick: () => reveal(file) } }),
			});
		} else {
			downloadBlob({ blob: data, filename });
			toast.success(t("Project file saved."));
		}
	} catch (error) {
		toast.error(t("Couldn't save the project file"), { description: errorMessage(error) });
	} finally {
		saving.delete(editor);
		if (notice !== undefined) toast.dismiss(notice);
	}
}

"use client";

// A Media item's file rows in its right-click menu (assets.tsx): Show in Finder · Rename… · Replace file… — Final Cut's
// and DaVinci's media items (complete/media-actions.ts). Shown for one item (with several selected, the file rows of
// the one under the pointer).
import { toast } from "sonner";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { t as tr, useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { mediaOriginal, renameMedia, pickFile, replaceMediaFile, revealablePath, revealInFinder, revealLabel } from "./media-actions";
import { openNameDialog } from "./name-dialog";

export function MediaFileRows({ item }: { item: MediaAsset }) {
	const t = useT();
	const editor = useEditor();
	const original = mediaOriginal(editor, item);
	const reveal = original.source ? original : item;
	const path = revealablePath(reveal);
	const desktop = !!(globalThis as unknown as { studioApp?: { reveal?: unknown } }).studioApp?.reveal;
	return (
		<>
			<ContextMenuSeparator />
			{desktop && (
				<ContextMenuItem
					disabled={!path}
					title={path ? path : t("The app made this file: it is kept inside the project (Save a copy… puts it in a folder)")}
					data-media-menu="reveal"
					onSelect={() => revealInFinder(reveal)}
				>
					{t(revealLabel())}
				</ContextMenuItem>
			)}
			<ContextMenuItem
				data-media-menu="rename"
				onSelect={() =>
					openNameDialog({ title: "Rename", value: item.name, kind: "media", onSave: (name) => renameMedia(editor, item.id, name) })
				}
			>
				{t("Rename…")}
			</ContextMenuItem>
			<ContextMenuItem data-media-menu="replace" onSelect={() => void replaceFrom(editor, item)}>
				{t("Replace file…")}
			</ContextMenuItem>
		</>
	);
}

async function replaceFrom(editor: EditorCore, item: MediaAsset): Promise<void> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return;
	const file = await pickFile(item.type);
	if (!file) return;
	const id = toast.loading(tr("Replacing the file…"));
	try {
		await replaceMediaFile(editor, item.id, file, projectId);
		toast.dismiss(id);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : tr("Couldn't replace the file."), { id });
	}
}

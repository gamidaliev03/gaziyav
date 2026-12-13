"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { processMediaAssets } from "@/media/processing";
import { placeAssetsInRow } from "@/timeline/placement/row-place";
import { importFiles, type ImportProgress } from "../import-files";

/** Kept for the browser's shared File menu, whose paste handler owns placement. */
export function importThroughPaste(files: readonly File[]): boolean {
	if (!files.length) return true;
	try {
		const dt = new DataTransfer();
		for (const file of files) dt.items.add(file);
		const event = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
		if (!event.clipboardData?.files.length || !files.some((file) => /^(video|image|audio)\//.test(file.type))) return false;
		(document.activeElement as HTMLElement | null)?.blur?.();
		document.dispatchEvent(event);
		return event.defaultPrevented;
	} catch {
		return false;
	}
}

/** Mounted once per project so progress survives switching tools. */
export function usePhoneImport() {
	const editor = useEditor();
	const t = useT();
	const input = useRef<HTMLInputElement>(null);
	const locked = useRef(false);
	const [progress, setProgress] = useState<ImportProgress | null>(null);
	const add = async (files: File[]) => {
		if (locked.current || !files.length) return;
		locked.current = true;
		setProgress({ completed: 0, count: files.length, name: files[0].name });
		try {
			editor.playback.pause();
			const revision = editor.command.getRevision();
			let placed = false;
			const count = await importFiles({
				editor,
				files,
				report: setProgress,
				read: async (file) => (await processMediaAssets({ files: [file] }))[0],
				place: (assets) => {
					// A long import must not cut into a timeline edited while it ran.
					const scene = editor.scenes.getActiveSceneOrNull();
					if (!scene || editor.command.getRevision() !== revision) return;
					if (scene.tracks.main.locked && assets.some((asset) => asset.type !== "audio")) return;
					const { commands } = placeAssetsInRow({ editor, assets });
					placed = commands > 0 && editor.command.getLastCommitStatus() === "committed";
				},
			});
			if (count && placed) toast.success(t("Added to the timeline"));
			else if (count) toast.info(t("Saved in Media. The timeline was left unchanged."));
			else if (count === 0) toast.error(t("Couldn't import the files"));
		} catch (error) {
			toast.error(t("Couldn't import the files"), { description: error instanceof Error ? error.message : undefined });
		} finally {
			setProgress(null);
			locked.current = false;
		}
	};
	return {
		progress,
		pick: () => !locked.current && input.current?.click(),
		picker: (
			<input
				ref={input}
				type="file"
				data-phone-picker=""
				accept="video/*,image/*,audio/*"
				multiple
				hidden
				onChange={(event) => {
					const files = Array.from(event.currentTarget.files ?? []);
					event.currentTarget.value = "";
					void add(files);
				}}
			/>
		),
	};
}

export function PhotosButton({ pick, busy }: { pick: () => void; busy: boolean }) {
	const t = useT();
	return (
		<button type="button" disabled={busy} className="gz-hit gz-import" data-phone-import="" onClick={pick}>
			<HugeiconsIcon icon={Add01Icon} className="size-5" aria-hidden="true" />
			{busy ? t("Adding media…") : t("Add photos or videos")}
		</button>
	);
}

"use client";

import { HugeiconsIcon } from "@/components/ui/icon";
import { TranslateIcon, VoiceIcon } from "@hugeicons/core-free-icons";
import { openClipTool } from "@/extend/clip-tools";
import { ContextMenuItem, ContextMenuShortcut } from "@/components/ui/context-menu";
import type { TimelineElement } from "@/timeline/types";
import { EditorCore } from "@/core";
import { takesOf } from "@/studio/client/takes";
import { flipSelectedTake } from "./clip-lipsync";

/** Right-click a video clip → «Lipsync…»: the same as ⌥L — the Lipsync window on this clip, the caret in the words. */
export function LipsyncMenuItem({ trackId, element }: { trackId: string; element: TimelineElement | null }) {
	if (!element || element.type !== "video") return null;
	const item = (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={VoiceIcon} />}
			data-lipsync-menu
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				// the clip's small Lipsync window (extend/clip-tools.tsx: the model, the words, the button) — it drives the big
				// tool; ⌥L and its «More settings» open the big one
				openClipTool("lipsync", trackId, element.id);
			}}
		>
			Lipsync…
		</ContextMenuItem>
	);
	const translate = (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={TranslateIcon} />}
			data-clip-menu="translate"
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				openClipTool("translate", trackId, element.id);
			}}
		>
			Translate…
		</ContextMenuItem>
	);
	// lip3: a clip with takes flips original ↔ the newest lipsynced take here too (the same as ⇧⌥L)
	const editor = EditorCore.getInstance();
	const takes = takesOf(editor, editor.project.getActiveOrNull()?.metadata.id ?? "", element.id);
	if (!takes)
		return (
			<>
				{item}
				{translate}
			</>
		);
	return (
		<>
			{item}
			{translate}
			<ContextMenuItem
				data-lipsync-take-flip
				onClick={(event: React.MouseEvent) => {
					event.stopPropagation();
					editor.selection.setSelectedElements({ elements: [{ trackId, elementId: element.id }] });
					flipSelectedTake();
				}}
			>
				{takes.shown === 0 ? "Show the lipsynced take" : "Show the original"}
				<ContextMenuShortcut>⇧⌥L</ContextMenuShortcut>
			</ContextMenuItem>
		</>
	);
}

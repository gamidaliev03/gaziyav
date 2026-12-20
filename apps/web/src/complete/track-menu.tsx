"use client";

// The track header's menu (right-click on any header; the same rows head the main track's ⋯): the track's name, Rename…,
// Add track, Solo / Mute / Hide / Lock as switches, Delete track (never the main track). Each row is one undo step
// (complete/track-actions.ts); Solo is the mixer's own. The header's S button (TrackSoloButton) sits after its sound.
import {
	ContextMenuCheckboxItem,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
} from "@/components/ui/context-menu";
import {
	DropdownMenuCheckboxItem,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { canTrackBeHidden, canTrackHaveAudio } from "@/timeline";
import { toggleTrackLock } from "@/timeline/track-lock";
import type { TimelineTrack } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { openNameDialog } from "./name-dialog";
import { addTrackBeside, deleteTrack, isTrackSoloed, renameTrack, soloTrack, trackLabel } from "./track-actions";

type Kind = "context" | "dropdown";

const PARTS = {
	context: { Item: ContextMenuItem, Check: ContextMenuCheckboxItem, Label: ContextMenuLabel, Separator: ContextMenuSeparator },
	dropdown: { Item: DropdownMenuItem, Check: DropdownMenuCheckboxItem, Label: DropdownMenuLabel, Separator: DropdownMenuSeparator },
} as const;

/** «Rename track» for a header: the window with its name (the default name, in the interface's words, when it has none). */
export function askRenameTrack(trackId: string, shown: string, editor: EditorCore) {
	const track = editor.timeline.getTrackById({ trackId });
	const own = track ? trackLabel(track) : null;
	openNameDialog({
		title: "Rename track",
		value: own ?? shown,
		kind: "track",
		onSave: (name) => {
			// the default name left as it was changes nothing; an emptied name gives the default back
			if (!own && name.trim() === shown) return;
			renameTrack(editor, trackId, name);
		},
	});
}

/** «Video 2», «Main», «Audio» in the interface's words (a name the person gave stays as typed). */
export function shownTrackName(name: string, own: boolean, t: (s: string) => string): string {
	if (own) return name;
	const m = /^(Main|Video|Text|Audio|Graphic|Effect)( \d+)?$/.exec(name);
	return m ? `${t(m[1])}${m[2] ?? ""}` : name;
}

export function TrackMenuItems({ kind, track, shown: name, isMain }: { kind: Kind; track: TimelineTrack; shown: string; isMain: boolean }) {
	const t = useT();
	const editor = useEditor();
	const { Item, Check, Label, Separator } = PARTS[kind];
	const shown = shownTrackName(name, !!trackLabel(track), t);
	const sound = canTrackHaveAudio(track);
	const hideable = canTrackBeHidden(track);
	const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
	return (
		<>
			<Label className="text-muted-foreground max-w-56 truncate text-xs font-normal" data-track-menu-name="" title={shown}>
				{shown}
			</Label>
			<Item data-track-menu="rename" onClick={stop} onSelect={() => askRenameTrack(track.id, shown, editor)}>
				{t("Rename track…")}
			</Item>
			<Item data-track-menu="add" onClick={stop} onSelect={() => addTrackBeside(editor, track.id)}>
				{t("Add track")}
			</Item>
			<Separator />
			{sound && (
				<Check data-track-menu="solo" checked={isTrackSoloed(track)} onClick={stop} onSelect={() => soloTrack(editor, track.id)}>
					{t("Solo")}
				</Check>
			)}
			{sound && (
				<Check data-track-menu="mute" checked={"muted" in track && track.muted} onClick={stop} onSelect={() => editor.timeline.toggleTrackMute({ trackId: track.id })}>
					{t("Mute track")}
				</Check>
			)}
			{hideable && (
				<Check data-track-menu="hide" checked={"hidden" in track && track.hidden} onClick={stop} onSelect={() => editor.timeline.toggleTrackVisibility({ trackId: track.id })}>
					{t("Hide track")}
				</Check>
			)}
			<Check data-track-menu="lock" checked={track.locked === true} onClick={stop} onSelect={() => toggleTrackLock(editor, track.id)}>
				{t("Lock track")}
			</Check>
			<Separator />
			<Item
				variant="destructive"
				disabled={isMain}
				title={isMain ? t("The main track stays") : undefined}
				data-track-menu="delete"
				onClick={stop}
				onSelect={() => deleteTrack(editor, track.id)}
			>
				{t("Delete track")}
			</Item>
		</>
	);
}

/** The header's S: the track's Solo, the mixer's own (⌥-click: only this one); after its sound button. */
export function TrackSoloButton({ track }: { track: TimelineTrack }) {
	const t = useT();
	const editor = useEditor();
	const on = isTrackSoloed(track);
	const title = on ? t("Solo off") : t("Solo: hear only this track (⌥-click: only this one)");
	return (
		<button
			type="button"
			aria-label={t("Solo")}
			aria-pressed={on}
			title={title}
			data-track-button="Solo"
			className={cn(
				"focus-visible:ring-ring flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-[11px] leading-none font-semibold outline-none transition-colors focus-visible:ring-2",
				on ? "bg-caution/25 text-caution" : "text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
			)}
			onClick={(event) => soloTrack(editor, track.id, event.altKey)}
		>
			S
		</button>
	);
}

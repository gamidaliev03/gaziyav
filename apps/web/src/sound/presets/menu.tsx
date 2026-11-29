"use client";

// The mixer's preset menus: «Presets» on a strip (the + of its inserts and the inserts' right-click menu) and in the
// Mixer window's header (the whole console). A press applies (one ⌘Z); «Save as preset…» names the strip's chain or
// the console and keeps it in the library and with the project.
import { useMemo, useState } from "react";
import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { WsTextButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { create } from "zustand";
import { applyPreset, savePreset } from "./actions";
import { presetsFor, usePresetLibrary } from "./library";
import { type MixPreset, projectPresetsOf } from "./model";

/** The «Save as preset» dialog's request (one dialog for the window, PresetSaveDialog). */
const useSaving = create<{ saving: { kind: MixPreset["kind"]; stripId?: string } | null; open(kind: MixPreset["kind"], stripId?: string): void; close(): void }>()((set) => ({
	saving: null,
	open: (kind, stripId) => set({ saving: { kind, stripId } }),
	close: () => set({ saving: null }),
}));

function usePresetList(kind: MixPreset["kind"]) {
	const library = usePresetLibrary((s) => s.presets);
	// the stored list itself (a stable reference): a freshly cleaned list each read never equals the last one, and
	// the selector would make the menu render without end (1.0.75 first round: the Mixer fell to its error boundary)
	const stored = useEditor((e) => (e.scenes.getActiveSceneOrNull()?.tracks?.main as { mixPresets?: unknown } | undefined)?.mixPresets, ["timeline", "scenes"]);
	const project = useMemo(() => projectPresetsOf({ main: { mixPresets: stored } } as never), [stored]);
	return presetsFor(kind, library, project);
}

type Parts = {
	Item: typeof DropdownMenuItem | typeof ContextMenuItem;
	Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
	Sub: typeof DropdownMenuSub | typeof ContextMenuSub;
	SubTrigger: typeof DropdownMenuSubTrigger | typeof ContextMenuSubTrigger;
	SubContent: typeof DropdownMenuSubContent | typeof ContextMenuSubContent;
};
const DROPDOWN: Parts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator, Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent };
const CONTEXT: Parts = { Item: ContextMenuItem, Separator: ContextMenuSeparator, Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent };

function PresetRows({ parts, kind, stripId, canSave }: { parts: Parts; kind: MixPreset["kind"]; stripId?: string; canSave: boolean }) {
	const editor = useEditor();
	const t = useT();
	const { builtIn, own } = usePresetList(kind);
	const { Item, Separator } = parts;
	const row = (preset: MixPreset) => (
		<Item key={preset.id} data-mixer-preset={preset.id} title={preset.hint ? t(preset.hint) : undefined} onSelect={() => applyPreset(editor, preset, stripId)}>
			{preset.builtIn ? t(preset.name) : preset.name}
		</Item>
	);
	return (
		<>
			{builtIn.map(row)}
			{own.length > 0 && <Separator />}
			{own.map(row)}
			<Separator />
			<Item data-mixer-preset-save={kind} disabled={!canSave} onSelect={() => {
					// after the menu has closed: a dialog opened while a menu closes leaves the page unclickable (the
					// menu's and the dialog's pointer-events lock on the body undo each other out of order)
					window.setTimeout(() => useSaving.getState().open(kind, stripId), 0);
				}}>
				{t("Save as preset…")}
			</Item>
		</>
	);
}

/** «Presets ▸» inside a strip's menus (`menu`: which menu it sits in). */
export function StripPresetsSub({ stripId, menu, canSave }: { stripId: string; menu: "dropdown" | "context"; canSave: boolean }) {
	const t = useT();
	const parts = menu === "dropdown" ? DROPDOWN : CONTEXT;
	const { Sub, SubTrigger, SubContent } = parts;
	return (
		<Sub>
			<SubTrigger data-mixer-presets-strip={stripId}>{t("Presets")}</SubTrigger>
			<SubContent className="min-w-44 text-xs">
				<PresetRows parts={parts} kind="strip" stripId={stripId} canSave={canSave} />
			</SubContent>
		</Sub>
	);
}

/** The header tool of the Mixer window: the console presets. */
export function ConsolePresetsButton() {
	const t = useT();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<WsTextButton data-mixer-presets="">{t("Presets")}</WsTextButton>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" collisionPadding={8} className="min-w-52 text-xs">
				<PresetRows parts={DROPDOWN} kind="console" canSave />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The same rows for the header's «⋯» overflow menu. */
export function ConsolePresetsMenuRows() {
	const t = useT();
	return (
		<>
			<DropdownMenuLabel className="text-muted-foreground text-[11px]">{t("Presets")}</DropdownMenuLabel>
			<PresetRows parts={DROPDOWN} kind="console" canSave />
			<DropdownMenuSeparator />
		</>
	);
}

/** «Save as preset»: the name, then Save. Mounted once by the Mixer window. */
export function PresetSaveDialog() {
	const editor = useEditor();
	const t = useT();
	const saving = useSaving((s) => s.saving);
	const close = useSaving((s) => s.close);
	const [name, setName] = useState("");
	const save = () => {
		if (!saving || !name.trim()) return;
		savePreset(editor, saving.kind, name, saving.stripId);
		setName("");
		close();
	};
	return (
		<Dialog
			open={saving !== null}
			onOpenChange={(open) => {
				if (!open) {
					setName("");
					close();
				}
			}}
		>
			<DialogContent inset="compact" className="max-w-sm" data-mixer-preset-dialog="">
				<DialogHeader>
					<DialogTitle>{saving?.kind === "console" ? t("Save the mixer as a preset") : t("Save the chain as a preset")}</DialogTitle>
				</DialogHeader>
				<Input
					autoFocus
					value={name}
					maxLength={60}
					placeholder={t("Preset name")}
					data-mixer-preset-name=""
					onChange={(event) => setName(event.target.value)}
					onKeyDown={(event) => {
						event.stopPropagation();
						if (event.key === "Enter") save();
					}}
				/>
				<DialogFooter>
					<Button variant="outline" onClick={() => close()}>
						{t("Cancel")}
					</Button>
					<Button disabled={!name.trim()} onClick={save} data-mixer-preset-confirm="">
						{t("Save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

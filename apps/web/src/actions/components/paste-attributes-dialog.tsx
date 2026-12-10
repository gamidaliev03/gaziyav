"use client";

import { type FormEvent, type KeyboardEvent, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { pasteAttributes, setPasteAttributeGroups, useAttributesClipboard } from "../attributes-clipboard";
import { ATTRIBUTE_GROUPS, type AttributeGroup } from "../timeline-edits";

const INTERACTIVE_SELECTOR = [
	"button",
	"a[href]",
	"input",
	"select",
	"textarea",
	"[role='button']",
	"[role='checkbox']",
	"[role='switch']",
	"[role='menuitem']",
	"[data-slot='dialog-close']",
].join(",");

/**
 * Pure guard for dialog-level Enter confirmation (EDIT-07):
 * - Excludes defaultPrevented, IME composition, held-key repeats, and modified chords.
 * - Excludes any interactive descendant (Cancel button, Close icon, checkboxes, etc.) so
 *   pressing Enter on Cancel or Close dismisses with zero mutations and a checkbox never submits.
 */
export function shouldConfirmPasteAttributesKeyDown(
	event: Pick<
		KeyboardEvent,
		"key" | "defaultPrevented" | "repeat" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "target"
	> & {
		isComposing?: boolean;
		nativeEvent?: { isComposing?: boolean; keyCode?: number };
	},
	groupCount: number,
): boolean {
	if (groupCount <= 0) return false;
	if (event.defaultPrevented || event.repeat) return false;
	if (event.isComposing || event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return false;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
	if (event.key !== "Enter") return false;
	const target = event.target as HTMLElement | null;
	if (target && typeof target.closest === "function" && target.closest(INTERACTIVE_SELECTOR)) {
		return false;
	}
	return true;
}

/**
 * ⌥⌘V: which parts of the copied clip's look go onto the selected clips (FCP's Paste Attributes). The checkboxes
 * are remembered; ↵ pastes (when not focused on Cancel/Close/checkboxes), one ⌘Z undoes it.
 */
export function PasteAttributesDialog() {
	const editor = useEditor();
	const t = useT();
	const { dialogOpen, groups, sourceName } = useAttributesClipboard();
	const submittedRef = useRef(false);
	const close = () => {
		submittedRef.current = false;
		useAttributesClipboard.setState({ dialogOpen: false });
	};
	// From the store, not this render's `groups`: two quick clicks must not undo each other.
	const toggle = (id: AttributeGroup, on: boolean) => {
		const current = useAttributesClipboard.getState().groups.filter((group) => group !== id);
		setPasteAttributeGroups(on ? [...current, id] : current);
	};
	const targets = dialogOpen ? editor.selection.getSelectedElements().length : 0;

	const paste = () => {
		if (submittedRef.current) return;
		const currentGroups = useAttributesClipboard.getState().groups;
		if (currentGroups.length === 0) return;
		submittedRef.current = true;
		const changed = pasteAttributes(editor, currentGroups);
		close();
		if (changed === 0) {
			toast.info(t("Nothing to paste: the clips already match"));
		} else {
			toast.success(
				changed === 1
					? t("Pasted attributes onto 1 clip")
					: t("Pasted attributes onto {n} clips", { n: changed }),
			);
		}
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		paste();
	};

	return (
		<Dialog
			open={dialogOpen}
			onOpenChange={(open) => {
				if (!open) close();
				else submittedRef.current = false;
			}}
		>
			<DialogContent
				data-paste-attributes=""
				className="max-w-sm"
				restoreFocus
				onKeyDown={(event) => {
					if (shouldConfirmPasteAttributesKeyDown(event, groups.length)) {
						event.preventDefault();
						paste();
					}
				}}
			>
				<form onSubmit={handleSubmit} className="flex flex-col gap-4">
					<DialogHeader>
						<DialogTitle>{t("Paste Attributes")}</DialogTitle>
						<DialogDescription>
							{targets === 1
								? t("From “{name}” onto the selected clip", { name: sourceName })
								: t("From “{name}” onto {n} selected clips", { name: sourceName, n: targets })}
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-2.5">
						{ATTRIBUTE_GROUPS.map((group) => (
							<div key={group.id} className="flex items-start gap-2.5">
								<Checkbox
									id={`paste-attribute-${group.id}`}
									data-attribute-group={group.id}
									checked={groups.includes(group.id)}
									onCheckedChange={(checked) => toggle(group.id, checked === true)}
									className="mt-0.5"
								/>
								<label htmlFor={`paste-attribute-${group.id}`} className="flex cursor-pointer flex-col">
									<span className="text-sm">{t(group.label)}</span>
									<span className="text-muted-foreground text-xs">{t(group.hint)}</span>
								</label>
							</div>
						))}
					</div>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={close} data-paste-attributes-cancel="">
							{t("Cancel")}
						</Button>
						<Button type="submit" disabled={groups.length === 0} data-paste-attributes-ok="">
							{t("Paste")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

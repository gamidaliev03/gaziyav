// «Paste Attributes…» (⌥⌘V): the clip whose look is pasted, and the checkboxes the user left last time.
import { registerProjectClipboard } from "@/clipboard/project";
import { create } from "zustand";
import { toast } from "sonner";
import { UpdateElementsCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { effectsRegistry } from "@/effects/registry";
import type { Effect } from "@/effects/types";
import { t } from "@/i18n";
import type { TimelineElement } from "@/timeline";
import {
	ALL_ATTRIBUTE_GROUPS,
	type AttributeGroup,
	buildAttributesPatch,
	captureAttributes,
	type ElementAttributes,
	hasCompatibleAttributes,
} from "./timeline-edits";

const STORAGE_KEY = "gaziyav.pasteAttributes.groups";

function storedGroups(): AttributeGroup[] {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
		if (Array.isArray(raw)) return raw.filter((id): id is AttributeGroup => ALL_ATTRIBUTE_GROUPS.has(id));
	} catch {}
	return [...ALL_ATTRIBUTE_GROUPS];
}

interface AttributesClipboard {
	source: ElementAttributes | null;
	sourceName: string;
	dialogOpen: boolean;
	groups: AttributeGroup[];
}

export const useAttributesClipboard = create<AttributesClipboard>()(() => ({
	source: null,
	sourceName: "",
	dialogOpen: false,
	groups: typeof window === "undefined" ? [...ALL_ATTRIBUTE_GROUPS] : storedGroups(),
}));

/** ⌘C / ⌘X / ⌥⌘C: the copied clip is also the source of «Paste Attributes…». */
export function rememberAttributes(element: TimelineElement): void {
	useAttributesClipboard.setState({ source: captureAttributes(element), sourceName: element.name });
}

export function setPasteAttributeGroups(groups: AttributeGroup[]): void {
	useAttributesClipboard.setState({ groups });
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(groups));
	} catch {}
}

export function isColorEffect(effect: Effect): boolean {
	try {
		return effectsRegistry.get(effect.type).category === "Color";
	} catch {
		return false;
	}
}

export type PasteAttributesOutcomeReason =
	| "applied"
	| "already-matching"
	| "unsupported"
	| "no-source"
	| "no-targets";

export interface PasteAttributesReport {
	changedCount: number;
	compatibleCount: number;
	reason: PasteAttributesOutcomeReason;
}

export function pasteAttributesWithReport(
	editor: EditorCore,
	groups: readonly AttributeGroup[],
): PasteAttributesReport {
	const { source } = useAttributesClipboard.getState();
	if (!source) {
		return { changedCount: 0, compatibleCount: 0, reason: "no-source" };
	}
	const targets = editor.timeline.getElementsWithTracks({
		elements: editor.selection.getSelectedElements(),
	});
	if (targets.length === 0) {
		return { changedCount: 0, compatibleCount: 0, reason: "no-targets" };
	}
	const include = new Set(groups);
	let compatibleCount = 0;
	const updates = targets.flatMap(({ track, element }) => {
		if (hasCompatibleAttributes({ source, target: element, include, isColorEffect })) {
			compatibleCount += 1;
		}
		const patch = buildAttributesPatch({ source, target: element, include, isColorEffect });
		return patch ? [{ trackId: track.id, elementId: element.id, patch }] : [];
	});
	if (updates.length > 0) {
		editor.command.execute({ command: new UpdateElementsCommand({ updates }) });
		return { changedCount: updates.length, compatibleCount, reason: "applied" };
	}
	if (compatibleCount === 0) {
		toast.info(t("Selected attributes aren't supported on the target clip"), {
			id: "paste-attributes-unsupported",
		});
		return { changedCount: 0, compatibleCount: 0, reason: "unsupported" };
	}
	return { changedCount: 0, compatibleCount, reason: "already-matching" };
}

/** Pastes the checked groups onto the selected clips: one ⌘Z. Returns how many clips changed. */
export function pasteAttributes(editor: EditorCore, groups: readonly AttributeGroup[]): number {
	return pasteAttributesWithReport(editor, groups).changedCount;
}

registerProjectClipboard(() => {
	const { source, sourceName, dialogOpen } = useAttributesClipboard.getState();
	if (source || sourceName || dialogOpen) useAttributesClipboard.setState({ source: null, sourceName: "", dialogOpen: false });
});

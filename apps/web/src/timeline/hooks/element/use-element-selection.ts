import { useMemo } from "react";
import { useEditor } from "@/editor/use-editor";
import type { EditorCore } from "@/core";
import type { ElementRef, TimelineTrack } from "@/timeline/types";
import { type ClickKeys, clickSelection } from "@/timeline/selection-click";
import { expandToGroups } from "@/timeline/groups";

const isSameRef = (a: ElementRef, b: ElementRef) =>
	a.trackId === b.trackId && a.elementId === b.elementId;

/** The selection after a click on `target` with these keys (one rule for every place a clip can be clicked). */
export function clickSelect(editor: EditorCore, target: ElementRef, keys: ClickKeys): void {
	const tracks = editor.scenes.getActiveScene().tracks;
	const next = clickSelection({ tracks, current: editor.selection.getSelectedElements(), anchor: editor.selection.getSelectionAnchor(), target, keys });
	// A grouped clip (⌘G) never comes alone: the rest of its group joins the selection.
	editor.selection.setSelectedElements({ elements: expandToGroups({ tracks, elements: next.elements }), anchor: next.anchor });
}

/** The same selection whether the track is activated by its header or by keyboard. */
export function selectTrackClips(editor: EditorCore, track: TimelineTrack, additive: boolean): void {
	if (track.locked || track.elements.length === 0) return;
	const current = additive ? editor.selection.getSelectedElements() : [];
	const seen = new Set(current.map((ref) => ref.elementId));
	const added = track.elements
		.filter((element) => !seen.has(element.id))
		.map((element) => ({ trackId: track.id, elementId: element.id }));
	editor.selection.setSelectedElements({ elements: [...current, ...added] });
}

/**
 * Selection actions that read the LIVE selection when called. Their identities never change, and using
 * them does not subscribe to the selection.
 */
export function buildSelectionActions(editor: EditorCore) {
	const getSelectedElements = () => editor.selection.getSelectedElements();
	const getTracks = () => editor.scenes.getActiveScene().tracks;
	// A grouped clip (⌘G) never comes alone: the rest of its group joins the selection.
	const setElementSelection = ({ elements }: { elements: ElementRef[] }) => {
		editor.selection.setSelectedElements({ elements: expandToGroups({ tracks: getTracks(), elements }) });
	};
	/** The clip and the other members of its group. */
	const groupOf = (ref: ElementRef) => expandToGroups({ tracks: getTracks(), elements: [ref] });
	const isElementSelected = (ref: ElementRef) =>
		getSelectedElements().some((element) => isSameRef(element, ref));
	const selectElement = ({ trackId, elementId }: ElementRef) => {
		setElementSelection({ elements: [{ trackId, elementId }] });
	};
	const addElementToSelection = ({ trackId, elementId }: ElementRef) => {
		if (isElementSelected({ trackId, elementId })) return;
		setElementSelection({
			elements: [...getSelectedElements(), { trackId, elementId }],
		});
	};
	const removeElementFromSelection = (ref: ElementRef) => {
		const group = new Set(groupOf(ref).map((member) => member.elementId));
		editor.selection.setSelectedElements({
			elements: getSelectedElements().filter(
				(element) => !group.has(element.elementId),
			),
		});
	};
	const toggleElementSelection = (ref: ElementRef) => {
		if (isElementSelected(ref)) {
			removeElementFromSelection(ref);
		} else {
			addElementToSelection(ref);
		}
	};
	const clearElementSelection = () => {
		editor.selection.clearSelection();
	};
	/**
	 * Merges elements into the current selection, deduplicating by identity.
	 * Used for additive box-select where the pre-drag selection is preserved.
	 */
	const mergeElementsIntoSelection = ({
		elements,
	}: {
		elements: ElementRef[];
	}) => {
		// The box may cover thousands of clips on every pointer move. Index incoming refs once rather than
		// scanning that box for every already-selected clip. Preserve the previous order and full track+clip identity.
		const incomingByTrack = new Map<string, Set<string>>();
		for (const ref of elements) {
			let ids = incomingByTrack.get(ref.trackId);
			if (!ids) incomingByTrack.set(ref.trackId, ids = new Set());
			ids.add(ref.elementId);
		}
		const merged = [
			...getSelectedElements().filter((ref) => !incomingByTrack.get(ref.trackId)?.has(ref.elementId)),
			...elements,
		];
		setElementSelection({ elements: merged });
	};
	/**
	 * A click on a clip, wherever it lands (body, edge, beside a cut; either tool): one rule — timeline/selection-click.ts.
	 * Plain: that clip; ⌘: toggle it; ⇧: from the anchor to it in timeline order across the tracks they span.
	 */
	const handleElementClick = ({
		trackId,
		elementId,
		isMultiKey,
		isRangeKey = false,
	}: ElementRef & { isMultiKey: boolean; isRangeKey?: boolean }) => {
		clickSelect(editor, { trackId, elementId }, { range: isRangeKey, toggle: isMultiKey && !isRangeKey });
	};
	return {
		getSelectedElements,
		isElementSelected,
		groupOf,
		selectElement,
		setElementSelection,
		mergeElementsIntoSelection,
		addElementToSelection,
		removeElementFromSelection,
		toggleElementSelection,
		clearElementSelection,
		handleElementClick,
		clearSubselection: () => {
			const kind = editor.selection.getActiveSelectionKind();
			// A body click leaves the owning clip selected but exits its key/vertex editing scope.
			if (kind === "keyframes" || kind === "mask-points") editor.selection.clearMostSpecificSelection();
		},
	};
}

/**
 * The selection actions only. A component that just acts on the selection (the timeline shell, its
 * drag/resize/box-select controllers) does not re-render when the selection changes.
 */
export function useElementSelectionActions() {
	const editor = useEditor();
	return useMemo(() => buildSelectionActions(editor), [editor]);
}

/** The selected elements (re-renders when they change) plus the selection actions. */
export function useElementSelection() {
	const selectedElements = useEditor(
		(e) => e.selection.getSelectedElements(),
		["selection"],
	);
	const actions = useElementSelectionActions();
	return { selectedElements, ...actions };
}

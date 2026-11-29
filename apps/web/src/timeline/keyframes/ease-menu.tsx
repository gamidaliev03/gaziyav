"use client";

/**
 * The interpolation of keys — Linear, Hold, Ease in, Ease out, Ease in-out, Bezier — in the right-click menu of a ◆ on
 * the timeline and of the inspector's ◆ (the same rows, the same data). One ⌘Z for the whole choice.
 */
import type { ReactNode } from "react";
import { getActionShortcutLabel } from "@/actions/keybindings-store";
import type { TActionWithOptionalArgs } from "@/actions/types";
import type { SelectedKeyframeRef } from "@/animation/types";
import {
	ContextMenu,
	ContextMenuCheckboxItem,
	ContextMenuContent,
	ContextMenuLabel,
	ContextMenuShortcut,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { EditorCore } from "@/core";
import { applyInterpolation, commonInterpolation, KEY_INTERPOLATIONS, type KeyInterpolation } from "./edit";

const ACTION_OF: Partial<Record<KeyInterpolation, TActionWithOptionalArgs>> = {
	linear: "keyframe-linear",
	hold: "keyframe-hold",
	"ease-in": "keyframe-ease-in",
	"ease-out": "keyframe-ease-out",
	"ease-in-out": "keyframe-ease",
};

/** Sets the interpolation of keys of one or more clips: one undo step. */
export function setKeysInterpolation(refs: readonly SelectedKeyframeRef[], kind: KeyInterpolation): void {
	const ed = EditorCore.getInstance();
	const owners = [...new Map(refs.map((ref) => [ref.elementId, { trackId: ref.trackId, elementId: ref.elementId }])).values()];
	const updates = ed.timeline.getElementsWithTracks({ elements: owners }).map(({ track, element }) => ({
		trackId: track.id,
		elementId: element.id,
		patch: {
			animations: applyInterpolation({
				animations: element.animations,
				keys: refs.filter((ref) => ref.elementId === element.id),
				kind,
			}),
		},
	}));
	if (updates.length) ed.timeline.updateElements({ updates });
}

function currentOf(refs: readonly SelectedKeyframeRef[]): KeyInterpolation | null {
	const ed = EditorCore.getInstance();
	const owners = [...new Map(refs.map((ref) => [ref.elementId, { trackId: ref.trackId, elementId: ref.elementId }])).values()];
	let common: KeyInterpolation | null = null;
	for (const { element } of ed.timeline.getElementsWithTracks({ elements: owners })) {
		const kind = commonInterpolation(element.animations, refs.filter((ref) => ref.elementId === element.id));
		if (!kind || (common && common !== kind)) return null;
		common = kind;
	}
	return common;
}

/** The six rows (a tick on the one every key has). */
export function KeyframeInterpolationItems({ refs }: { refs: readonly SelectedKeyframeRef[] }) {
	const current = currentOf(refs);
	return (
		<>
			<ContextMenuLabel className="text-muted-foreground text-xs font-normal">Interpolation</ContextMenuLabel>
			{KEY_INTERPOLATIONS.map(({ id, label }) => {
				const action = ACTION_OF[id];
				const shortcut = action ? getActionShortcutLabel({ action }) : "";
				return (
					<ContextMenuCheckboxItem key={id} data-kf-interpolation={id} checked={current === id} onSelect={() => setKeysInterpolation(refs, id)}>
						{label}
						{shortcut && <ContextMenuShortcut>{shortcut}</ContextMenuShortcut>}
					</ContextMenuCheckboxItem>
				);
			})}
		</>
	);
}

/** The inspector's ◆ with the same menu on a right-click, while a key sits under the playhead. */
export function KeyframeInterpolationMenu({ refs, children }: { refs: readonly SelectedKeyframeRef[] | undefined; children: ReactNode }) {
	if (!refs || refs.length === 0) return <>{children}</>;
	return (
		<ContextMenu>
			{/* the row's own right-click menu (copy / paste the value) stays for the rest of the row */}
			<ContextMenuTrigger className="contents" data-kf-interpolation-trigger="" onContextMenu={(event) => event.stopPropagation()}>
				{children}
			</ContextMenuTrigger>
			<ContextMenuContent className="w-56" data-kf-interpolation-menu="">
				<KeyframeInterpolationItems refs={refs} />
			</ContextMenuContent>
		</ContextMenu>
	);
}

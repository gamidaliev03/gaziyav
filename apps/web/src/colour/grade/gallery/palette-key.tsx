"use client";

// The ◆ of a palette in the grading window (the inspector's own KeyframeToggle): keys the palette's numbers at the
// playhead, or takes those keys away. Clips only; on an adjustment layer it is not drawn.
import { KeyframeToggle } from "@/components/editor/panels/properties/components/keyframe-toggle";
import { useEditor } from "@/editor/use-editor";
import { GRADE_GROUP_KEYS } from "@/effects/definitions/studio/grade";
import { useT } from "@/i18n";
import type { GradeTarget } from "../edit";
import { paletteKeyState, togglePaletteKey } from "./keys";

const PALETTE_KEYS = {
	primaries: GRADE_GROUP_KEYS.primaries,
} as const;
export type KeyedPalette = keyof typeof PALETTE_KEYS;

export function PaletteKey({ target, nodeId, palette }: { target: GradeTarget; nodeId: string; palette: KeyedPalette }) {
	const t = useT();
	const keys = PALETTE_KEYS[palette];
	const state = useEditor(
		() => {
			const s = paletteKeyState(target, nodeId, keys);
			return `${s.enabled ? 1 : 0}${s.animated ? 1 : 0}${s.keyed ? 1 : 0}`;
		},
		["playback", "timeline", "scenes"],
	);
	if (target.kind !== "clip") return null;
	return (
		<span className="inline-flex" data-grade-key={palette} data-grade-key-state={state}>
			<KeyframeToggle
				isActive={state[2] === "1"}
				isAnimated={state[1] === "1"}
				isDisabled={state[0] !== "1"}
				title={state[2] === "1" ? t("Remove keyframe") : t("Add keyframe")}
				onToggle={() => togglePaletteKey(target, nodeId, keys)}
			/>
		</span>
	);
}

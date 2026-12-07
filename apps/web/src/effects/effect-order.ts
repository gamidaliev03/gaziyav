// The order of a clip's effect chain. The colour correction (studio.color) comes before the grade nodes
// (studio.grade): the colourist's window shows Color as the first fixed row and the grade nodes after it (the grade
// definition says the same). Every path that adds the colour correction — the Color tab, Auto color, a look dropped on
// the clip — puts it in the same place, so the order never depends on which one the user came through.
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import type { Effect } from "@/effects/types";

/** The chain with `color` in it: before the first grade node, at the end when there is none. */
export function withColorEffect(effects: readonly Effect[], color: Effect): Effect[] {
	const firstGrade = effects.findIndex((effect) => effect.type === GRADE_EFFECT_TYPE);
	return firstGrade >= 0
		? [...effects.slice(0, firstGrade), color, ...effects.slice(firstGrade)]
		: [...effects, color];
}

/**
 * Whether the effect is the colour correction (the one a look belongs to). Only it merges with what the clip already
 * has: a look dropped on a clip that is already graded changes that grade's look instead of stacking a second one.
 * Every other effect is its own link — a second one of the same kind is a second link, never a silent change of the
 * first.
 */
export function isColorEffect(effect: Pick<Effect, "type">): boolean {
	return effect.type === COLOR_EFFECT_TYPE;
}

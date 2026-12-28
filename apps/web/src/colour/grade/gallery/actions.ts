// What the grading window's gallery buttons do with the editor: «Export .cube» (the whole grade at the playhead, baked
// from the JS mirror), «Export .cdl» / «Import .cdl» (one node), «Save as look» (into the Color section's My looks)
// and putting a saved look back as a grade. The maths is exchange.ts; the grade's shape is clipboard.ts's.
import { toast } from "sonner";
import { resolveEffectParamsAtTime } from "@/animation";
import { getElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { EditorCore } from "@/core";
import { buildDefaultEffectInstance, effectsRegistry } from "@/effects";
import {
	formatLookStackApplyToast,
	isAsyncLookOperationCurrent,
	markLookTargetsMutated,
	tracksNow,
	type AsyncTargetContext,
	type LookApplyTransactionResult,
} from "@/effects/components/adjustment-view";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { formatCube } from "@/effects/luts/cube";
import { saveLook, type StudioLook } from "@/effects/luts/kadr-preset";
import type { Effect } from "@/effects/types";
import { t } from "@/i18n";
import type { ParamValues } from "@/params";
import type { TimelineElement } from "@/timeline";
import { findElementOnTrack } from "@/timeline/element-index";
import { isTrackLocked } from "@/timeline/track-lock";
import { downloadBlob } from "@/utils/browser";
import { generateUUID } from "@/utils/id";
import { type CopiedGrade, withGrade } from "../clipboard";
import { applyNodes, findElement, type GradeTarget, MAX_NODES, newNode, withEffects } from "../edit";
import { useGrading } from "../store";
import { type BakeInput, bakeGrade, cdlLosses, cdlToNodeParams, formatCdl, nodeToCdl, parseCdl } from "./exchange";
import { keyedNodeParams } from "./keys";

const fileName = (name: string) => name.replace(/[<>:"/\\|?*\n\r\t]/g, "-").trim() || "grade";

/** The target's grade as the picture has it at the playhead: the Color effect if on, the nodes that are on. */
export function bakeInputOf(target: GradeTarget): BakeInput {
	const element: TimelineElement = findElement(tracksNow(), target) ?? target.element;
	const effects: Effect[] = ("effects" in element ? element.effects : undefined) ?? [];
	const animations = element.animations;
	const localTime = getElementPlayhead({ playheadTime: EditorCore.getInstance().playback.getCurrentTime(), startTime: element.startTime, duration: element.duration }).localTime;
	const at = (e: Effect): ParamValues => (animations ? resolveEffectParamsAtTime({
		effectId: e.id,
		params: e.params,
		animations,
		localTime,
		paramDefinitions: effectsRegistry.has(e.type) ? effectsRegistry.get(e.type).params : undefined,
	}) : e.params);
	const defaults = buildDefaultEffectInstance({ effectType: GRADE_EFFECT_TYPE }).params;
	const colourEffect = effects.find((e) => e.type === COLOR_EFFECT_TYPE);
	const color = target.kind === "layer"
		? (element.type === "effect" && element.effectType && element.primaryEffectEnabled !== false ? at({ id: element.id, type: element.effectType, enabled: true, params: element.params }) : null)
		: colourEffect?.enabled ? at(colourEffect) : null;
	return { color, nodes: effects.filter((e) => e.type === GRADE_EFFECT_TYPE && e.enabled).map((e) => ({ ...defaults, ...at(e) })) };
}

/** «Export .cube»: the whole grade as a 33³ cube file; says what a LUT cannot hold. */
export function exportCube(target: GradeTarget) {
	const name = target.element.name;
	const { cube, skipped, vignette } = bakeGrade(bakeInputOf(target));
	downloadBlob({ blob: new Blob([formatCube(cube, name)], { type: "text/plain" }), filename: `${fileName(name)}.cube` });
	if (skipped > 0) toast.info(t("{n} nodes with a qualifier or a window are not in the LUT", { n: skipped }));
	if (vignette) toast.info(t("The vignette is not in the LUT"));
}

/** «Export .cdl»: one node's slope, offset, power and saturation. */
export function exportCdl(target: GradeTarget, nodeId: string) {
	const params = keyedNodeParams(target, nodeId);
	if (!params) return;
	const label = typeof params.label === "string" && params.label ? params.label : target.element.name;
	const id = fileName(label).replace(/\s+/g, "_");
	downloadBlob({ blob: new Blob([formatCdl(nodeToCdl(params, id), target.element.name)], { type: "application/xml" }), filename: `${fileName(label)}.cdl` });
	if (cdlLosses(params).length > 0) toast.info(t("A CDL holds slope, offset, power and saturation only"));
}

/** «Import .cdl»: each colour correction in the file becomes a node, after the selected one. */
export async function importCdl(target: GradeTarget, file: File, afterId: string | null): Promise<void> {
	try {
		const list = parseCdl(await file.text());
		const room = MAX_NODES - currentNodeCount(target);
		const added = list.slice(0, Math.max(0, room)).map((cdl) => newNode(cdlToNodeParams(cdl)));
		if (added.length === 0) return;
		applyNodes(target, (nodes) => {
			const at = afterId ? nodes.findIndex((n) => n.id === afterId) : -1;
			return at >= 0 ? [...nodes.slice(0, at + 1), ...added, ...nodes.slice(at + 1)] : [...nodes, ...added];
		});
		useGrading.getState().setRow(added[0].id);
	} catch (error) {
		toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: error instanceof Error ? error.message : t("unknown format") }));
	}
}

function currentNodeCount(target: GradeTarget): number {
	const element = findElement(tracksNow(), target) ?? target.element;
	return (("effects" in element ? element.effects : undefined) ?? []).filter((e) => e.type === GRADE_EFFECT_TYPE).length;
}

/** «Save as look»: the grade (the Color effect and the nodes that are on) into My looks, named after the clip. */
export function saveGradeLook(target: GradeTarget): StudioLook | null {
	const { color, nodes } = bakeInputOfStill(target);
	if (!color && nodes.length === 0) return null;
	const look: StudioLook = {
		id: `grade-${generateUUID()}`,
		name: target.element.name,
		effects: [...(color ? [{ type: COLOR_EFFECT_TYPE, params: color }] : []), ...nodes.map((params) => ({ type: GRADE_EFFECT_TYPE, params }))],
		skipped: [],
	};
	saveLook(look);
	toast.success(t("Saved to My looks"));
	return look;
}

/** The grade with its still values (a look keeps no keyframes). */
function bakeInputOfStill(target: GradeTarget): BakeInput {
	const element: TimelineElement = findElement(tracksNow(), target) ?? target.element;
	const effects: Effect[] = ("effects" in element ? element.effects : undefined) ?? [];
	const colourEffect = effects.find((e) => e.type === COLOR_EFFECT_TYPE);
	const color = target.kind === "layer"
		? (element.type === "effect" && element.effectType && element.primaryEffectEnabled !== false ? { ...element.params } : null)
		: colourEffect?.enabled ? { ...colourEffect.params } : null;
	return { color, nodes: effects.filter((e) => e.type === GRADE_EFFECT_TYPE && e.enabled).map((e) => ({ ...e.params })) };
}

/** True when a saved look holds grade nodes (it then replaces the grade instead of adding effects). */
export function isGradeLook(look: StudioLook): boolean {
	return look.effects.some((e) => e.type === GRADE_EFFECT_TYPE);
}

/**
 * Applies a saved/imported look containing grade nodes (and optionally Color plus any other
 * supported effects such as Grain) in ONE atomic undo step (RF-09):
 * - Replaces the target's grade (`studio.color` + `studio.grade` nodes) via `withGrade`.
 * - Preserves and appends all additional supported non-grade effects (never silently dropping them).
 * - Reports exact applied and skipped/unknown effect counts in EN/RU via `formatLookStackApplyToast`.
 */
export function applyGradeLook(
	target: GradeTarget,
	look: StudioLook,
	options?: { asyncContext?: AsyncTargetContext; silent?: boolean },
): LookApplyTransactionResult {
	const editor = EditorCore.getInstance();
	const targetRef = { trackId: target.trackId, elementId: target.element.id };
	if (options?.asyncContext) {
		if (!isAsyncLookOperationCurrent(options.asyncContext)) {
			const projectId = editor.project.getActiveOrNull()?.metadata.id ?? null;
			const sceneId = editor.scenes.getActiveSceneOrNull()?.id ?? null;
			const sessionChanged =
				projectId !== options.asyncContext.projectId ||
				sceneId !== options.asyncContext.sceneId ||
				editor.project.getSessionRevision() !== options.asyncContext.sessionRevision;
			return {
				status: sessionChanged ? "context-changed" : "stale",
				changed: 0,
				skipped: 0,
				rejected: 0,
				appliedRefs: [],
				skippedNames: [],
			};
		}
	}

	const supported = look.effects.filter((e) => effectsRegistry.has(e.type));
	const unsupportedNames = look.effects.filter((e) => !effectsRegistry.has(e.type)).map((e) => e.type);
	const skippedNames = [...look.skipped, ...unsupportedNames];

	if (supported.length === 0) {
		if (!options?.silent) {
			toast.error(
				t("“{name}” has no effects we support ({skipped}).", {
					name: look.name,
					skipped: skippedNames.join(", ") || "empty",
				}),
			);
		}
		return {
			status: "empty",
			changed: 0,
			skipped: skippedNames.length,
			rejected: 0,
			appliedRefs: [],
			skippedNames,
		};
	}

	const before = tracksNow();
	const found = before
		? findElementOnTrack({ tracks: before, trackId: target.trackId, elementId: target.element.id })
		: null;
	if (!before || !found || isTrackLocked(found.track)) {
		if (!options?.silent) {
			toast.info(t("Target clip is no longer available or is locked."));
		}
		return {
			status: "empty",
			changed: 0,
			skipped: skippedNames.length,
			rejected: 1,
			appliedRefs: [],
			skippedNames,
		};
	}

	const colorEntry = supported.find((e) => e.type === COLOR_EFFECT_TYPE) ?? null;
	const gradeEntries = supported.filter((e) => e.type === GRADE_EFFECT_TYPE);
	const extraEntries = supported.filter(
		(e) => e.type !== COLOR_EFFECT_TYPE && e.type !== GRADE_EFFECT_TYPE,
	);
	const grade: CopiedGrade = {
		color: colorEntry ? { ...colorEntry.params } : null,
		nodes: gradeEntries.map((e) => ({ params: { ...e.params }, enabled: true })),
	};

	let after = withGrade(before, target, grade);
	const addedExtras: Effect[] = extraEntries.map((e) => ({
		id: generateUUID(),
		type: e.type,
		params: { ...e.params },
		enabled: true,
	}));
	if (addedExtras.length > 0) {
		after = withEffects(after, target, (effects) => [...effects, ...addedExtras]);
	}

	if (after === before) {
		return {
			status: "empty",
			changed: 0,
			skipped: skippedNames.length,
			rejected: 1,
			appliedRefs: [],
			skippedNames,
		};
	}

	editor.command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	if (!options?.asyncContext) {
		markLookTargetsMutated([targetRef]);
	}

	const appliedCount = (colorEntry ? 1 : 0) + gradeEntries.length + addedExtras.length;
	if (!options?.silent) {
		toast.success(formatLookStackApplyToast(look.name, appliedCount, skippedNames));
	}
	return {
		status: "applied",
		changed: appliedCount,
		skipped: skippedNames.length,
		rejected: 0,
		appliedRefs: [targetRef],
		skippedNames,
	};
}

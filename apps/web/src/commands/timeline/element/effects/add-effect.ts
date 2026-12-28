import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { usesPrimaryColorSlot, isEffectTarget, type EffectTarget } from "@/effects/targets";
import { buildDefaultEffectInstance } from "@/effects";
import { isColorEffect, withColorEffect } from "@/effects/effect-order";
import {
	COLOR_EFFECT_TYPE,
	isLookPatch,
	replaceLookParams,
	resolveLookSelection,
	type LookSelection,
} from "@/effects/definitions/studio/color";
import type { ParamValues } from "@/params";

const LOOK_RESERVED_KEYS = new Set(["look", "lutData", "lutName", "lutDigest", "lookIntensity"]);

/**
 * Centralized look replacement for both clips and adjustment layers.
 * Preserves effect IDs, grade node order, animations, and effective bypass of sibling adjustments.
 */
export function replaceLookOnElement({
	element,
	selection,
	extraParams,
}: {
	element: EffectTarget;
	selection: LookSelection;
	extraParams?: ParamValues;
}): { element: EffectTarget; effectId: string } {
	const defaults = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
	const cleanExtra = extraParams
		? Object.fromEntries(Object.entries(extraParams).filter(([key]) => !LOOK_RESERVED_KEYS.has(key)))
		: undefined;

	const currentEffects = element.effects ?? [];
	const existing = currentEffects.find((effect) => effect.type === COLOR_EFFECT_TYPE);
	// A removed primary can leave a keyed color effect in the stack. Reuse its ID and position
	// rather than filling the empty primary as well and applying two looks to the same picture.
	if (usesPrimaryColorSlot(element)) {
		const isColorPrimary = element.effectType === COLOR_EFFECT_TYPE;
		const baseParams = isColorPrimary ? { ...defaults, ...element.params, ...cleanExtra } : { ...defaults, ...cleanExtra };
		const enclosingEnabled = isColorPrimary ? element.primaryEffectEnabled !== false : true;
		const replaced = replaceLookParams({ existingParams: baseParams, enclosingEnabled, selection });
		return {
			element: {
				...element,
				effectType: COLOR_EFFECT_TYPE,
				primaryEffectEnabled: replaced.enclosingEnabled,
				params: replaced.params,
			},
			effectId: element.id,
		};
	}

	if (existing) {
		const baseParams = { ...defaults, ...existing.params, ...cleanExtra };
		const replaced = replaceLookParams({
			existingParams: baseParams,
			enclosingEnabled: existing.enabled !== false,
			selection,
		});
		const merged = { ...existing, params: replaced.params, enabled: replaced.enclosingEnabled };
		return {
			element: { ...element, effects: currentEffects.map((effect) => (effect.id === existing.id ? merged : effect)) },
			effectId: merged.id,
		};
	}

	const instance = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE });
	const replaced = replaceLookParams({
		existingParams: { ...instance.params, ...cleanExtra },
		enclosingEnabled: true,
		selection,
	});
	const added = { ...instance, params: replaced.params, enabled: replaced.enclosingEnabled };
	return { element: { ...element, effects: withColorEffect(currentEffects, added) }, effectId: added.id };
}

function resolveCommandLookSelection(params: ParamValues | undefined): LookSelection | null {
	if (!isLookPatch(params)) return null;
	const hasDigest = typeof params.lutDigest === "string" && params.lutDigest.length > 0;
	return resolveLookSelection(params, { strictCustomDecode: hasDigest });
}

function addEffectToElement({
	element,
	effectType,
	params,
}: {
	element: EffectTarget;
	effectType: string;
	params?: ParamValues;
}): { element: EffectTarget; effectId: string | null } {
	if (isColorEffect({ type: effectType }) && isLookPatch(params)) {
		const selection = resolveCommandLookSelection(params);
		if (!selection) return { element, effectId: null };
		return replaceLookOnElement({ element, selection, extraParams: params });
	}
	const currentEffects = element.effects ?? [];
	// A filter dropped on a clip that is already graded changes that grade's look: no second grade stacked on top. Only
	// the colour correction merges: every other effect is its own link, so a second one of the same kind is a second
	// link and never a silent change of the first one (the set's Light Leak on a clip that has its own).
	const existing = params && isColorEffect({ type: effectType }) ? currentEffects.find((effect) => effect.type === effectType) : undefined;
	if (existing) {
		const merged = { ...existing, params: { ...existing.params, ...params } };
		return {
			element: { ...element, effects: currentEffects.map((effect) => (effect.id === existing.id ? merged : effect)) },
			effectId: merged.id,
		};
	}
	const instance = buildDefaultEffectInstance({ effectType });
	const added = params ? { ...instance, params: { ...instance.params, ...params } } : instance;
	// the colour correction goes before the grade nodes (the colourist's window shows it as their first row)
	const effects = isColorEffect(added) ? withColorEffect(currentEffects, added) : [...currentEffects, added];
	return { element: { ...element, effects }, effectId: added.id };
}

export class AddClipEffectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private effectId: string | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectType: string;
	private readonly params?: ParamValues;

	constructor({
		trackId,
		elementId,
		effectType,
		params,
	}: {
		trackId: string;
		elementId: string;
		effectType: string;
		params?: ParamValues;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectType = effectType;
		this.params = params;
	}

	execute(): CommandResult | undefined {
		if (isColorEffect({ type: this.effectType }) && isLookPatch(this.params) && !resolveCommandLookSelection(this.params)) {
			this.effectId = null;
			return undefined;
		}
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isEffectTarget,
			update: (element) => {
				const updated = addEffectToElement({
					element: element as EffectTarget,
					effectType: this.effectType,
					params: this.params,
				});
				this.effectId = updated.effectId;
				return updated.element;
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}

	getEffectId(): string | null {
		return this.effectId;
	}
}

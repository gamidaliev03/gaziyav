"use client";

// The clip's effects in the inspector's one list, Premiere's way: each effect a section of its own in the order they
// apply — fx (off keeps it), its settings with ◆ keys, ↺ (back to its defaults), ⋯ (onto other clips, copy; ⌘V pastes
// onto selected clips), × (one ⌘Z brings it back) — dragged by its header to reorder.
import { Fragment, useMemo, useState, useSyncExternalStore } from "react";
import { useT } from "@/i18n";
import {
	buildEffectParamPath,
	filterSelectedKeyframesForRemovedPaths,
	hasChannelKeyframes,
} from "@/animation/effect-param-channel";
import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { keyStepper } from "@/components/editor/panels/properties/hooks/apply-params";
import { removeAnimationPaths } from "@/components/editor/panels/properties/hooks/reset-params";
import { EditorCore } from "@/core";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { updateElementInSceneTracks } from "@/timeline";
import type { ParamDefinition } from "@/params";
import { toast } from "sonner";
import { applyEffect } from "@/actions/apply-to-all";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import type { ParamValues } from "@/params";
import type { Effect } from "@/effects/types";
import type { EffectTarget } from "@/effects/targets";
import type { EffectElement, ElementRef, VisualElement } from "@/timeline";
import { effectsRegistry } from "@/effects";
import { useEditor } from "@/editor/use-editor";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { InspectorGroup } from "@/components/editor/panels/properties/components/inspector-ui";
import { HugeiconsIcon } from "@/components/ui/icon";
import type { IconSvgElement } from "@/components/ui/icon";
import {
	ArrowDown01Icon,
	Cancel01Icon,
	MoreHorizontalIcon,
	ClipboardPaste,
	ArrowTurnBackwardIcon,
	ViewIcon,
	ViewOffIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/utils/ui";
import { COLOR_EFFECT_TYPE, colorComponentEnabled } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { ColorControls, resolveElementColorTarget } from "./adjustment-view";
import { FxSwitch } from "./fx-switch";
import { QuickAddEffectPopover, categoryRank } from "./quick-add-effect";
import { CHROMA_KEY_EFFECT_TYPE, clipEffectRows, effectCategory, isFilterParam } from "../clip-effect-list";
import { aiStepsOf, removeAiStep, toggleAiResult } from "@/neural/apply";
import { familyOf, neuralEffect } from "@/neural/catalog";
import { soundStepHome, soundStepPreset } from "@/neural/sound-steps";
import { clipSettingEffects, removeClipSettingEffect } from "../clip-setting-effects";
import { openInspectorGroups } from "@/components/editor/panels/properties/components/inspector-ui";
import { useMotionStore } from "@/motion/store";
import { DEMO } from "@/demo/flag";
import { worksInABrowser } from "@/components/editor/panels/properties/layout-places";
import { removeTracker } from "@/motion/commands";
import { REVERSE_EFFECT, STABILIZE_EFFECT } from "@/motion/stabilization";
import { revealInspectorSection } from "@/components/editor/panels/properties/reveal";
import { useGrading } from "@/colour/grade/store";
import { isAdjustmentLayer } from "@/effects/targets";

/** The small icon buttons at the right of an item's name (eye, ⋯, ⧉, ×), each with its tooltip. A menu trigger's
 * props (⋯ under DropdownMenuTrigger asChild) arrive in `data` and land on the button itself. */
function ItemButton({
	icon,
	label,
	title,
	on = false,
	disabled,
	onClick,
	...data
}: {
	icon: IconSvgElement;
	label: string;
	title?: string;
	"aria-pressed"?: boolean;
	/** Drawn as pressed (the eye of an effect that is on). */
	on?: boolean;
	disabled?: boolean;
	onClick?: () => void;
} & Record<`data-${string}`, string>) {
	return (
		<Hint label={title ?? label}>
			<button
				type="button"
				aria-label={label}
				onClick={onClick}
				disabled={disabled}
				{...data}
				className={cn(
					"hover:bg-[var(--gz-hover)] focus-visible:ring-[var(--ring)] flex size-6 shrink-0 items-center justify-center rounded-sm outline-none transition-colors focus-visible:ring-2 disabled:opacity-40",
					on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
				)}
			>
				<HugeiconsIcon icon={icon} className="size-3.5" />
			</button>
		</Hint>
	);
}

/** Abort the pending effect edit, including any key inserted during the drag. */
export function discardEffectPreview() {
	EditorCore.getInstance().timeline.discardPreview();
}

/** An effect layer on the timeline: its settings under its name (a filter or adjustment layer: the Color section). */
export function StandaloneEffectTab({ element, trackId }: { element: EffectElement; trackId: string }) {
	const t = useT();
	const editor = useEditor();
	const { renderElement, previewUpdates, commit } = useElementPreview({ trackId, elementId: element.id, fallback: element });
	if (element.effectType === null || element.effectType === COLOR_EFFECT_TYPE) {
		return (
			<div className="pt-2" data-adjust-color data-color-layer>
				<ColorControls key={element.id} target={resolveElementColorTarget(trackId, element)!} />
			</div>
		);
	}
	const effect: Effect = { id: element.id, type: element.effectType, params: element.params, enabled: element.primaryEffectEnabled !== false };
	const definition = effectsRegistry.has(effect.type) ? effectsRegistry.get(effect.type) : undefined;
	const name = definition?.name ?? effect.type;
	const previewParam = (key: string) => (value: number | string | boolean) => {
		previewUpdates({ params: { ...(renderElement as EffectElement).params, [key]: value } });
	};
	return (
		<InspectorGroup
			id="effect"
			title={t(name)}
			muted={!effect.enabled}
			sectionProps={{ "data-effect-layer": effect.type }}
			leading={<FxSwitch on={effect.enabled} name={t(name)} onToggle={() => editor.timeline.toggleClipEffect({ trackId, elementId: element.id, effectId: element.id })} />}
			trailing={<ItemButton icon={Cancel01Icon} label={t("Remove {effect}", { effect: t(name) })} data-remove-effect="" onClick={() => editor.timeline.removeClipEffect({ trackId, elementId: element.id, effectId: element.id })} />}
		>
			{definition && <div className="flex flex-col gap-2">
				{definition.params.map((param) => (
					<EffectParamRow
						key={param.key}
						element={element}
						trackId={trackId}
						effectId={effect.id}
						param={param}
						base={(renderElement as EffectElement).params[param.key] ?? param.default}
						renderAnimations={renderElement.animations}
						onPreviewBase={previewParam(param.key)}
						onCommit={commit}
					/>
				))}
			</div>}
		</InspectorGroup>
	);
}

/** A single clip has a paste icon in Effects. The multiselection inspector shows an explicit paste button. */
export function PasteEffectButton({ target }: { target?: ElementRef }) {
	const editor = useEditor();
	const t = useT();
	const hasCopiedEffect = useSyncExternalStore(
		(listener) => editor.clipboard.subscribe(listener),
		() => editor.clipboard.getEntry()?.type === "effect",
		() => false,
	);
	if (!hasCopiedEffect) return null;

	const label = t("Paste effect");
	const pasteEffect = () => {
		if (target) editor.selection.setSelectedElements({ elements: [target] });
		const pasted = editor.clipboard.paste();
		if (!target && pasted) toast.success(t("Effect pasted to the selected clips"));
	};
	return target ? (
		<ItemButton icon={ClipboardPaste} label={label} data-paste-effect="" onClick={pasteEffect} />
	) : (
		<Button variant="secondary" size="sm" data-paste-effect="" onClick={pasteEffect}>
			<HugeiconsIcon icon={ClipboardPaste} />
			{label}
		</Button>
	);
}

/** «Paste effect» (when one is copied) and categorized «+» picker on the list's heading. */
export function EffectsHeaderButtons({ element, trackId }: { element: { id: string }; trackId: string }) {
	return (
		<div className="flex items-center">
			<PasteEffectButton target={{ trackId, elementId: element.id }} />
			<QuickAddEffectPopover triggerVariant="icon" />
		</div>
	);
}

export function ClipEffectsTab({ element, trackId }: { element: EffectTarget; trackId: string }) {
	const t = useT();
	const [dragId, setDragId] = useState<string | null>(null);
	const [dropId, setDropId] = useState<string | null>(null);
	const [categoryFilter, setCategoryFilter] = useState<string>("All");
	const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
	const editor = useEditor();
	const { renderElement, previewUpdates, commit } = useElementPreview({ trackId, elementId: element.id, fallback: element });

	const effects: Effect[] = element.effects ?? [];
	const rows = clipEffectRows(effects, element.animations).map((row) => {
		const definition = effectsRegistry.has(row.effect.type) ? effectsRegistry.get(row.effect.type) : undefined;
		const category = row.kind === "filter" ? "Filters" : row.kind === "adjustment" || row.effect.type === GRADE_EFFECT_TYPE ? "Color" : effectCategory(row.effect.type, definition?.category);
		return { ...row, definition, category };
	});
	const groupedRows = useMemo(() => {
		const groups = new Map<string, typeof rows>();
		for (const row of rows) {
			const list = groups.get(row.category) ?? [];
			list.push(row);
			groups.set(row.category, list);
		}
		return [...groups.entries()]
			.sort(([a], [b]) => categoryRank(a) - categoryRank(b) || a.localeCompare(b))
			.map(([category, items]) => ({ category, items }));
	}, [rows]);
	const activeFilter = categoryFilter === "All" || groupedRows.some((g) => g.category === categoryFilter) ? categoryFilter : "All";
	// Group consecutive effects of the same category while strictly preserving non-destructive GPU execution order.
	const visibleRuns = useMemo(() => {
		const filtered = activeFilter === "All" ? rows : rows.filter((row) => row.category === activeFilter);
		const runs: Array<{ key: string; category: string; items: typeof rows }> = [];
		for (const row of filtered) {
			const last = runs.at(-1);
			if (last && last.category === row.category) {
				last.items.push(row);
			} else {
				runs.push({ key: `${row.category}:${runs.length}`, category: row.category, items: [row] });
			}
		}
		return runs;
	}, [rows, activeFilter]);
	const compactStack = rows.length > 3;
	const primaryColorId = element.type !== "effect" ? effects.find((effect) => effect.type === COLOR_EFFECT_TYPE)?.id : undefined;
	const primaryChromaId = element.type === "video" || element.type === "image" ? effects.find((effect) => effect.type === CHROMA_KEY_EFFECT_TYPE)?.id : undefined;
	const dragIndex = effects.findIndex((effect) => effect.id === dragId);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const aiSteps = element.type === "video" || element.type === "image" ? aiStepsOf(assets, element) : [];
	const settings = clipSettingEffects(element);
	const trackers = element.type === "video" ? element.trackers ?? [] : [];

	const renderParamsOf = (effectId: string): ParamValues =>
		(renderElement as EffectTarget).effects?.find((ef) => ef.id === effectId)?.params ?? effects.find((ef) => ef.id === effectId)?.params ?? {};
	const previewParamOf = (effectId: string) => (key: string) => (value: number | string | boolean) => {
		previewUpdates({
			effects: ((renderElement as EffectTarget).effects ?? []).map((existing) =>
				existing.id !== effectId ? existing : { ...existing, params: { ...existing.params, [key]: value } },
			),
		});
	};
	/** ↺ of an effect: every setting back to its default and its keys gone — one ⌘Z. */
	const resetEffect = (effect: Effect) => {
		const definition = effectsRegistry.get(effect.type);
		const defaults = Object.fromEntries(definition.params.map((param) => [param.key, param.default]));
		const paths = definition.params.map((param) => buildEffectParamPath({ effectId: effect.id, paramKey: param.key }));
		const before = editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!before) return;
		const after = updateElementInSceneTracks({
			tracks: before,
			trackId,
			elementId: element.id,
			update: (current) => ({
				...current,
				effects: effects.map((existing) => (existing.id === effect.id ? { ...existing, params: { ...existing.params, ...defaults } } : existing)),
				animations: removeAnimationPaths({ animations: current.animations, paths }),
			}),
		});
		if (after === before) return;
		const pruned = filterSelectedKeyframesForRemovedPaths({
			selectedKeyframes: editor.selection.getSelectedKeyframes(),
			anchorKeyframe: editor.selection.getKeyframeSelectionAnchor(),
			trackId,
			elementId: element.id,
			removedPaths: paths,
		});
		editor.command.execute({
			command: new TracksSnapshotCommand({
				before,
				after,
				selectionPatch: pruned.changed
					? {
							selectedKeyframes: pruned.selectedKeyframes,
							keyframeSelectionAnchor: pruned.anchorKeyframe,
						}
					: undefined,
			}),
		});
	};
	const isEffectAnimated = (effect: Effect) => {
		const definition = effectsRegistry.get(effect.type);
		return definition.params.some((param) =>
			hasChannelKeyframes(element.animations?.[buildEffectParamPath({ effectId: effect.id, paramKey: param.key })]),
		);
	};
	const isDefaultEffect = (effect: Effect) => {
		const definition = effectsRegistry.get(effect.type);
		return definition.params.every((param) => {
			const value = effect.params[param.key] ?? param.default;
			const animated = hasChannelKeyframes(element.animations?.[buildEffectParamPath({ effectId: effect.id, paramKey: param.key })]);
			return !animated && (param.type === "number" ? Math.abs(Number(value) - param.default) < 1e-9 : value === param.default);
		});
	};

	const drop = (effectId: string) => {
		const toIndex = effects.findIndex((effect) => effect.id === effectId);
		if (dragIndex >= 0 && toIndex >= 0 && dragIndex !== toIndex) {
			editor.timeline.reorderClipEffects({ trackId, elementId: element.id, fromIndex: dragIndex, toIndex });
		}
		setDragId(null);
		setDropId(null);
	};

	if (!rows.length && !aiSteps.length && !trackers.length && !settings.length) {
		if (element.type === "effect" && element.effectType) return null;
		return (
			<div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--gz-divider)] bg-[var(--gz-s2)]/70 px-3 py-2" data-effects-empty>
				<p className="text-muted-foreground min-w-0 text-xs leading-snug">
					{t("No effects applied to this clip.")}
				</p>
				<QuickAddEffectPopover triggerVariant="button" />
			</div>
		);
	}
	return (
		<div className="flex flex-col" data-effect-list="">
			{(element.type === "video" || element.type === "image") && <AiEffectRows trackId={trackId} element={element} steps={aiSteps} sourceName={aiSteps.length ? assets.find((asset) => asset.id === aiSteps[0].neural?.sourceId)?.name : undefined} />}
			{settings.length > 0 && (
				<>
					<EffectSectionLabel label={t("Clip settings in use")} />
					{settings.map((setting) => {
						const name = setting.detail ? t(setting.label) + " · " + t(setting.detail) : t(setting.label);
						return <div key={setting.id} data-applied-setting={setting.id} className="flex min-h-8 items-center gap-2 border-b border-white/[.05] pl-4 pr-2">
							<span className="min-w-0 flex-1 truncate text-xs" title={name}>{name}</span>
							{(!DEMO || worksInABrowser(setting.section)) && <button type="button" className="text-primary px-1 text-[11px] hover:underline" onClick={() => {
								if (setting.group) openInspectorGroups([setting.group]);
								revealInspectorSection(setting.section, { trackId, elementId: element.id });
							}}>{t("Open")}</button>}
							<ItemButton icon={Cancel01Icon} label={t("Remove {effect}", { effect: name })} title={t("Remove this effect")} data-remove-effect="" onClick={() => removeClipSettingEffect(editor, trackId, element.id, setting.id)} />
						</div>;
					})}
				</>
			)}
			{trackers.length > 0 && (
				<>
					<EffectSectionLabel label={t("Tracking")} />
					{trackers.map((tracker) => (
						<InspectorGroup
							key={tracker.id}
							id={`tracker-step.${tracker.id}`}
							title={tracker.name}
							sectionProps={{ "data-tracker-effect": tracker.id }}
							trailing={
								<>
									<button type="button" className="text-primary px-1 text-[11px] hover:underline" onClick={() => { useMotionStore.getState().select(element.id, tracker.id); revealInspectorSection("motion.tracker", { trackId, elementId: element.id }); }}>
										{t("Open")}
									</button>
									<ItemButton icon={Cancel01Icon} label={`Remove ${tracker.name}`} title={t("Remove")} data-remove-effect="" onClick={() => removeTracker(editor, element.id, tracker.id)} />
								</>
							}
						/>
					))}
				</>
			)}
			{rows.length > 0 && (
				<div className="flex flex-col" data-effect-section={t("Live effects")} data-live-effects-categorized="">
					{groupedRows.length > 1 && (
						<div className="scrollbar-hidden flex items-center gap-1 overflow-x-auto border-b border-[var(--gz-divider)] px-4 py-1.5" role="tablist" aria-label={t("Categories")} data-applied-effect-filters="">
							<button
								type="button"
								role="tab"
								aria-selected={activeFilter === "All"}
								data-applied-category-chip="All"
								onClick={() => setCategoryFilter("All")}
								className={cn(
									"focus-visible:ring-ring shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2",
									activeFilter === "All"
										? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
										: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
								)}
							>
								{t("All")} <span className="ml-0.5 tabular-nums opacity-70">{rows.length}</span>
							</button>
							{groupedRows.map(({ category, items }) => {
								const selected = activeFilter === category;
								return (
									<button
										key={category}
										type="button"
										role="tab"
										aria-selected={selected}
										data-applied-category-chip={category}
										onClick={() => setCategoryFilter(selected ? "All" : category)}
										className={cn(
											"focus-visible:ring-ring shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2",
											selected
												? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
												: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
										)}
									>
										{t(category)} <span className="ml-0.5 tabular-nums opacity-70">{items.length}</span>
									</button>
								);
							})}
						</div>
					)}
					{visibleRuns.map(({ key: runKey, category, items }) => {
						const collapsed = Boolean(collapsedCategories[runKey]);
						const toggleCategory = () => setCollapsedCategories((prev) => ({ ...prev, [runKey]: !prev[runKey] }));
						return (
							<div key={runKey} className="flex flex-col" data-effect-category-group={category}>
								<button
									type="button"
									aria-expanded={!collapsed}
									onClick={toggleCategory}
									data-effect-section={t(category)}
									className="border-border/70 bg-[var(--gz-s1)]/60 text-muted-foreground hover:text-foreground flex h-7 w-full items-center justify-between gap-2 border-b px-4 text-left text-[11px] font-medium transition-colors"
								>
									<span className="flex min-w-0 items-center gap-1.5">
										<span className="truncate">{t(category)}</span>
										<span className="bg-[var(--gz-s2)] text-muted-foreground rounded-full px-1.5 py-px text-[10px] tabular-nums">{items.length}</span>
									</span>
									<HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-3 shrink-0 transition-transform duration-150", collapsed && "-rotate-90")} />
								</button>
								{!collapsed && items.map((row, itemIndex) => {
									const index = effects.indexOf(row.effect);
									const { effect, definition } = row;
									const name = row.kind === "filter" ? t("Filter") + " · " + t(row.name) : row.kind === "adjustment" ? t("Color adjustment") : t(definition?.name ?? effect.type);
									const enabled = effect.enabled !== false && (row.kind === "effect" || colorComponentEnabled(effect.params, row.kind));
									const opensGrading = effect.type === GRADE_EFFECT_TYPE && (element.type !== "effect" || isAdjustmentLayer(element));
									const settingsSection = effect.id === primaryColorId ? "adjust.color" : effect.id === primaryChromaId ? "cutout.chroma" : undefined;
									const params = settingsSection || opensGrading ? [] : (definition?.params ?? []).filter((param) => row.kind === "effect" || (row.kind === "filter") === isFilterParam(param.key));
									const isDropTarget = dropId === effect.id && dragIndex >= 0 && dragIndex !== index;
									const applyToTrack = () => {
										const changed = applyEffect(editor, { trackId, elementId: element.id, effectId: effect.id }, "track");
										if (changed > 0) {
											toast.success(`${name} added to ${changed} ${changed === 1 ? "clip" : "clips"}`);
										} else {
											toast.info(t("No other clips on this track"));
										}
									};
									return (
										<Fragment key={`${effect.id}:${row.kind}`}>
											<InspectorGroup
												id={row.kind === "effect" ? `effect.${effect.id}` : `effect.${effect.id}.${row.kind}`}
												title={name}
												defaultOpen={!compactStack || itemIndex === items.length - 1}
												muted={!enabled}
												leading={<FxSwitch on={enabled} name={name} onToggle={() => editor.timeline.toggleClipEffect({ trackId, elementId: element.id, effectId: effect.id, scope: row.kind })} />}
												sectionProps={{
													"data-clip-effect": effect.type,
													"data-clip-effect-id": effect.id,
													"data-clip-effect-kind": row.kind,
													"data-effect-category": category,
													onDragOver: (event: React.DragEvent) => {
														if (dragIndex < 0) return;
														event.preventDefault();
														if (effect.id !== dropId) setDropId(effect.id);
													},
													onDrop: (event) => {
														if (!dragId) return;
														event.preventDefault();
														drop(effect.id);
													},
													className: cn(
														dragIndex === index && "opacity-40",
														isDropTarget && index < dragIndex && "border-t-2 border-t-primary",
														isDropTarget && index > dragIndex && "border-b-2 border-b-primary",
													),
												}}
												headerProps={{
													draggable: true,
													onDragStart: (event) => {
														event.dataTransfer.effectAllowed = "move";
														setDragId(effect.id);
													},
													onDragEnd: () => {
														setDragId(null);
														setDropId(null);
													},
													className: "cursor-grab active:cursor-grabbing @max-[20rem]/insp:gap-1 @max-[20rem]/insp:pl-2",
												}}
												trailing={
													<>
														{row.kind === "effect" && !settingsSection && !opensGrading && definition && !isDefaultEffect(effect) && (
															<ItemButton
																icon={ArrowTurnBackwardIcon}
																label={isEffectAnimated(effect) ? t("Reset {effect} and clear keyframes", { effect: name }) : t("Reset {effect}", { effect: name })}
																title={isEffectAnimated(effect) ? t("Reset & clear keys") : t("Reset")}
																data-reset-effect=""
																onClick={() => resetEffect(effect)}
															/>
														)}
														{(settingsSection || opensGrading) && (
															<button type="button" className="text-primary px-1 text-[11px] hover:underline" onClick={() => {
																if (settingsSection) revealInspectorSection(settingsSection, { trackId, elementId: element.id });
																else {
																	const grading = useGrading.getState();
																	grading.setRow(effect.id);
																	grading.setOpen(true);
																}
															}}>{t("Open")}</button>
														)}
														{row.kind === "effect" && <DropdownMenu>
															<DropdownMenuTrigger asChild>
																<ItemButton icon={MoreHorizontalIcon} label={`Apply ${name} to other clips`} title="More" data-effect-apply-menu="" />
															</DropdownMenuTrigger>
															<DropdownMenuContent align="end">
																<DropdownMenuItem data-effect-apply="track" onSelect={applyToTrack}>
																	{t("Apply to all clips on the track")}
																</DropdownMenuItem>
																<DropdownMenuItem
																	data-copy-effect={effect.type}
																	onSelect={() => {
																		if (editor.clipboard.copyEffect({ element, effectId: effect.id })) toast.success(`${name} copied: select clips and press ⌘V`);
																	}}
																>
																	{t("Copy effect")}
																</DropdownMenuItem>
															</DropdownMenuContent>
														</DropdownMenu>}
														<ItemButton icon={Cancel01Icon} label={t("Remove {effect}", { effect: name })} title={t("Remove")} data-remove-effect="" onClick={() => editor.timeline.removeClipEffect({ trackId, elementId: element.id, effectId: effect.id, scope: row.kind })} />
													</>
												}
											>
												{params.length > 0 && <div className={cn("flex flex-col gap-2", !enabled && "opacity-50")}>
													{params.map((param) => (
														<EffectParamRow
															key={param.key}
															element={element}
															trackId={trackId}
															effectId={effect.id}
															param={param}
															base={renderParamsOf(effect.id)[param.key] ?? param.default}
															renderAnimations={renderElement.animations}
															onPreviewBase={previewParamOf(effect.id)(param.key)}
															onCommit={commit}
														/>
													))}
												</div>}
											</InspectorGroup>
										</Fragment>
									);
								})}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}

function EffectSectionLabel({ label }: { label: string }) {
	return <div className="border-border text-muted-foreground border-b px-4 pt-2 pb-1 text-[11px] font-medium" data-effect-section={label}>{label}</div>;
}

/**
 * One setting of a clip's effect, keyable like the clip's own properties: ◆ keys it at the playhead (the model's effect
 * keys, timeline.upsertEffectParamKeyframe), ‹ › step between its keys, ↺ takes the keys and the value back. A setting
 * without keys writes exactly what it always wrote (the effect's params, previewed while dragged, one ⌘Z on release).
 */
function EffectParamRow({
	element,
	trackId,
	effectId,
	param,
	base,
	renderAnimations,
	onPreviewBase,
	onCommit,
}: {
	element: EffectTarget;
	trackId: string;
	effectId: string;
	param: ParamDefinition;
	base: ParamValues[string];
	renderAnimations: ElementAnimations | undefined;
	onPreviewBase: (value: number | string | boolean) => void;
	onCommit: () => void;
}) {
	const numeric = param.type === "number" && param.keyframable !== false;
	const color = param.type === "color" && param.keyframable !== false;
	const keyable = numeric || color;
	const path = buildEffectParamPath({ effectId, paramKey: param.key });
	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime, duration: element.duration, animated: keyable && !!element.animations?.[path],
	});
	// A saved RGBA effect curve is resolved with the same color channels as
	// rendering. During a color-picker drag, show the tentative key value, but
	// keep the committed channel as the transaction's starting snapshot.
	const resolved = keyable
		? resolveAnimationPathValueAtTime({ animations: color ? renderAnimations : element.animations, propertyPath: path, localTime, fallbackValue: base })
		: base;
	const keyed = useKeyframedParamProperty({
		param,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: path as never,
		localTime,
		isPlayheadWithinElementRange,
		resolvedValue: resolved as number | string | boolean,
		buildBaseUpdates: ({ value }) =>
			element.type === "effect" && element.id === effectId
				? { params: { ...element.params, [param.key]: value } }
				: {
					effects: (element.effects ?? []).map((existing) => (existing.id === effectId ? { ...existing, params: { ...existing.params, [param.key]: value } } : existing)),
				},
	});
	const animated = keyable && keyed.hasAnimatedKeyframes;
	const editor = EditorCore.getInstance();
	const toggle = () => {
		if (!isPlayheadWithinElementRange) return;
		if (color) {
			keyed.toggleKeyframe();
			return;
		}
		if (keyed.keyframeIdAtTime) {
			editor.timeline.removeEffectParamKeyframe({ trackId, elementId: element.id, effectId, paramKey: param.key, keyframeId: keyed.keyframeIdAtTime });
			return;
		}
		editor.timeline.upsertEffectParamKeyframe({ trackId, elementId: element.id, effectId, paramKey: param.key, time: localTime, value: Number(resolved) });
	};
	return (
		<PropertyParamField
			param={param}
			value={resolved}
			onPreview={(value) => (animated && isPlayheadWithinElementRange ? keyed.onPreview(value as number | string | boolean) : onPreviewBase(value as number | string | boolean))}
			onCommit={onCommit}
			onScrubCancel={discardEffectPreview}
			keyframe={
				keyable
					? {
							isActive: keyed.isKeyframedAtTime,
							isAnimated: keyed.hasAnimatedKeyframes,
							isDisabled: !isPlayheadWithinElementRange,
							onToggle: toggle,
							onReset: keyed.resetParam,
							...(animated ? keyStepper({ editor, element, paths: [path], localTime }) : {}),
						}
					: undefined
			}
		/>
	);
}

/** Where each AI step of a clip is switched on / off and set up (docs/EDITOR-MAP.md). */
const AI_STEP_HOME: Partial<Record<string, string>> = {
	background: "cutout.remove",
	deflicker: "video.deflicker",
	// Picture quality (WISHES 98), and the old Enhance / Reduce noise / Upscale steps it shows
	quality: "quality.picture",
	enhance: "quality.picture",
	denoise: "quality.picture",
	upscale: "quality.picture",
	retouch: "retouch.face",
	autoColor: "adjust.autoColor",
	colorMatch: "adjust.colorMatch",
};

/**
 * The AI steps on the clip (a new file made from it: Remove background, Remove flickers…), listed so nothing changes
 * the clip unseen; each leads to its own section, where its switch turns it off (the clip as it was) and back on.
 */
function AiEffectRows({ trackId, element, steps, sourceName }: { sourceName?: string; trackId: string; element: Extract<VisualElement, { type: "video" | "image" }>; steps: ReturnType<typeof aiStepsOf> }) {
	const t = useT();
	const [updating, setUpdating] = useState(false);
	if (steps.length === 0) return null;
	const remove = async (stepId: string) => {
		setUpdating(true);
		try { await removeAiStep(trackId, element.id, stepId); }
		finally { setUpdating(false); }
	};
	return (
		<>
			<EffectSectionLabel label={t("Processed on this Mac")} />
			{sourceName && <p className="text-muted-foreground truncate px-4 pt-1 text-[11px]" title={sourceName}>{t("Original file · {name}", { name: sourceName })}</p>}
			{steps.map((step, index) => {
				const last = index === steps.length - 1;
				const off = element.aiOff === step.id;
				const effectId = step.neural?.effect;
				const soundHome = soundStepHome(effectId, element.type);
				const preset = soundStepPreset(effectId, step.neural?.params);
				const baseName = soundHome && effectId ? familyOf(effectId)?.name : undefined;
				const title = t(baseName ?? step.neural?.label ?? step.name);
				const name = preset ? title + " · " + t(preset) : title;
				const family = step.neural ? neuralEffect(step.neural.effect)?.family : undefined;
				const stabilization = step.neural?.effect === STABILIZE_EFFECT;
				const reverse = step.neural?.effect === REVERSE_EFFECT;
				const section = soundHome ?? (stabilization ? "stabilize" : reverse ? "speed" : effectId === "ai.cleanup" ? "cleanup" : family ? AI_STEP_HOME[family] : undefined);
				const home = section && (!DEMO || worksInABrowser(section)) ? section : undefined;
				return (
					<InspectorGroup
						key={step.id}
						id={`ai-step.${step.id}`}
						title={
							<span className="flex min-w-0 items-center gap-1.5">
								<span className="truncate">{name}</span>
								{off && <span className="text-muted-foreground shrink-0 text-[10px]">{t("Off")}</span>}
							</span>
						}
						muted={last && off}
						leading={last ? <ItemButton icon={off ? ViewOffIcon : ViewIcon} label={`Toggle ${name}`} title={t(off ? "Enable" : "Disable")} aria-pressed={!off} on={!off} disabled={updating} onClick={() => toggleAiResult(trackId, element.id)} /> : undefined}
						sectionProps={{ "data-ai-effect": step.neural?.effect ?? "", "data-step-state": off ? "off" : "on" }}
						trailing={
							<>
								{home && (
									<button
										type="button"
										className="text-primary px-1 text-[11px] hover:underline"
										data-ai-step-open={home}
										title={name}
										onClick={() => revealInspectorSection(home, { trackId, elementId: element.id })}
									>
										{t("Open")}
									</button>
								)}
								<ItemButton
									icon={Cancel01Icon}
									label={t("Remove {effect}", { effect: name })}
									title={t(last ? "Remove this effect" : "Remove and recalculate later effects")}
									data-remove-effect=""
									disabled={updating}
									onClick={() => void remove(step.id)}
								/>
							</>
						}
					/>
				);
			})}
		</>
	);
}

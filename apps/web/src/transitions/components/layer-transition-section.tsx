"use client";

// The transition dropped on an adjustment layer (transitions/layer.ts), where it is edited: the inspector's
// «Transition» panel — the same one a clicked cut opens — reached by a click on the transition's chip on the layer
// (transitions/layer-selection.ts). Its name and kind, its length (the layer's: trim the layer to change it), where its
// middle falls, its options, a swap for another one and Remove. Every change is one ⌘Z.
//
// The layer's own inspector has NO «Transition» section (the owner, 27.11): a layer shows «Color» or «Effects» like any
// clip. A transition is put on a layer by dropping a tile from Effects → Transitions on it (or applying a tile with the
// layer selected, or pasting); it is taken off here, by ⌫ while its chip is picked, or by «Remove transition» in the
// layer's right-click menu (LayerTransitionMenuItem below).
import { ArrowLeftRightIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { getTransitionDefinition, LIBRARY_TRANSITIONS, TRANSITION_CATEGORY_ORDER } from "../definitions";
import { layerTransitionMode, layerTransitionWindow, tracksBelowLayer } from "../layer";
import { applyLayerTransition, type LayerRef, removeLayerTransition } from "../layer-commands";
import { layerWithTransition, useSelectedLayerTransition } from "../layer-selection";
import { TransitionParameterFields } from "./parameter-fields";
import { useRef } from "react";
import { EditorCore } from "@/core";
import { snapshotTracks, commitTransitionEdit } from "../commands";
import { withLayerTransition } from "../layer-commands";

const byCategory = () => {
	const groups = new Map<string, typeof LIBRARY_TRANSITIONS>();
	for (const definition of LIBRARY_TRANSITIONS) {
		const list = groups.get(definition.category) ?? [];
		list.push(definition);
		groups.set(definition.category, list);
	}
	const rank = (c: string) => {
		const i = TRANSITION_CATEGORY_ORDER.indexOf(c);
		return i < 0 ? 99 : i;
	};
	return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
};

/** The picked layer's transition in the «Transition» panel. Nothing when the layer or its transition is gone. */
export function LayerTransitionSettings({ layer }: { layer: LayerRef }) {
	const t = useT();
	const beforeEdit = useRef<SceneTracks | null>(null);
	const tracks = useEditor((editor) => editor.timeline.getPreviewTracks()) as SceneTracks | null;
	const element = layerWithTransition(tracks, layer);
	const transition = element?.transition;
	const definition = transition ? getTransitionDefinition(transition.type) : undefined;
	if (!tracks || !element || !transition || !definition) return null;

	const window = layerTransitionWindow({ layer: element, tracksBelow: tracksBelowLayer(tracks, layer.trackId) });
	const seconds = element.duration / TICKS_PER_SECOND;
	const single = layerTransitionMode(transition.type) === "single";
	const where =
		window.cut != null
			? t("Its middle is on the cut at {s} s", { s: (window.cut / TICKS_PER_SECOND).toFixed(2) })
			: t("No cut under the layer: it runs across the layer");
	return (
		<div data-layer-transition-section={transition.type} className="border-[var(--gz-line)] bg-[var(--gz-s2)] flex min-w-0 flex-col gap-2 rounded-md border p-2.5">
			<div className="flex min-w-0 items-center justify-between gap-2">
				<span className="min-w-0 truncate text-xs font-medium" data-layer-transition-name="">
					{t(definition.name)}
				</span>
				<span className="text-muted-foreground shrink-0 text-[11px]" title={t(single ? "One picture: the composite under the layer is warped" : "Two pictures: the composite under the layer before the cut and after it")}>
					{t(single ? "One picture" : "Before → after")}
				</span>
			</div>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5" title={t("Trim the layer to change its length.")}>
				<span className="text-muted-foreground shrink-0 text-[11px]">{t("Duration")}</span>
				<span className="min-w-0 text-[11px] tabular-nums" data-layer-transition-duration={seconds.toFixed(2)}>
					{t("{s} s — the layer's length", { s: seconds.toFixed(2) })}
				</span>
			</div>
			<div className="text-muted-foreground text-[11px] leading-snug" data-layer-transition-where={window.cut != null ? "cut" : "span"}>
				{where}
			</div>
			{definition.params?.map((param) => (
				<div key={param.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
					<span className="text-muted-foreground shrink-0 text-[11px]">{t(param.label)}</span>
					<div className="flex min-w-0 flex-1 flex-wrap gap-1">
						{param.options.map((option) => (
							<Button
								key={option.value}
								size="sm"
								variant={(transition.params?.[param.key] ?? param.default) === option.value ? "default" : "outline"}
								className="h-6 min-w-[2.75rem] flex-1 px-1.5 text-[11px]"
								onClick={() => applyLayerTransition({ layer, type: transition.type, params: { ...transition.params, [param.key]: option.value } })}
							>
								{t(option.label)}
							</Button>
						))}
					</div>
				</div>
			))}
			<TransitionParameterFields key={transition.id + transition.type} definition={definition} values={transition.params}
				onPreview={(key, value) => {
					const current = snapshotTracks();
					const item = current && layerWithTransition(current, layer)?.transition;
					if (!current || current.overlay.some((track) => track.id === layer.trackId && track.locked) || !item || item.id !== transition.id || item.type !== transition.type) return;
					beforeEdit.current ??= current;
					EditorCore.getInstance().timeline.updateTracks(withLayerTransition(current, layer, {
						...item, params: { ...item.params, [key]: value },
					}));
				}}
				onCommit={() => queueMicrotask(() => {
					commitTransitionEdit(beforeEdit.current);
					beforeEdit.current = null;
				})}
			/>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<span className="text-muted-foreground shrink-0 text-[11px]">{t("Swap for")}</span>
				<select
					data-layer-transition-swap=""
					aria-label={t("Swap for")}
					className="border-[var(--gz-input-border)] bg-[var(--gz-well)] focus-visible:ring-[var(--ring)] h-7 min-w-[8rem] flex-1 rounded-md border px-1.5 text-[11px] outline-none focus-visible:ring-2"
					value={transition.type}
					onChange={(event) => {
						if (event.target.value) applyLayerTransition({ layer, type: event.target.value });
					}}
				>
					{!LIBRARY_TRANSITIONS.some((d) => d.type === transition.type) && <option value={transition.type}>{t(definition.name)}</option>}
					{byCategory().map(([category, list]) => (
						<optgroup key={category} label={t(category)}>
							{list.map((d) => (
								<option key={d.type} value={d.type}>
									{t(d.name)}
								</option>
							))}
						</optgroup>
					))}
				</select>
			</div>
			<Button
				size="sm"
				variant="outline"
				className="h-auto min-h-7 py-1 text-center whitespace-normal"
				data-layer-transition-remove=""
				onClick={() => {
					// as ⌫ does: the transition comes off and the pick lets go (the project's details come back)
					removeLayerTransition(layer);
					useSelectedLayerTransition.getState().setLayer(null);
				}}
			>
				{t("Remove transition")}
			</Button>
		</div>
	);
}

/**
 * Right-click an adjustment layer that carries a transition → «Remove transition» (one ⌘Z). Nothing for any other
 * element, or a layer without one. One line in the element menu (timeline/components/timeline-element.tsx).
 */
export function LayerTransitionMenuItem({ trackId, element }: { trackId: string; element: TimelineElement | null }) {
	if (!element || element.type !== "effect" || !element.transition) return null;
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={ArrowLeftRightIcon} />}
			data-layer-transition-menu-remove=""
			onClick={(event: React.MouseEvent) => {
				event.stopPropagation();
				const layer = { trackId, elementId: element.id };
				removeLayerTransition(layer);
				const picked = useSelectedLayerTransition.getState().layer;
				if (picked?.elementId === element.id) useSelectedLayerTransition.getState().setLayer(null);
			}}
		>
			Remove transition
		</ContextMenuItem>
	);
}

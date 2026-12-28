"use client";

import { TILE_LABEL, TileAddButton } from "@/components/editor/panels/assets/material-grid";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/editor/use-editor";
import { TransitionParameterFields } from "./parameter-fields";
import { EditorCore } from "@/core";
import type { EffectPass, EffectTimeContext } from "@/effects/types";
import { FxThumbnail } from "@/effects/components/fx-thumbnail";
import { TICKS_PER_SECOND } from "@/wasm";
import { cn } from "@/utils/ui";
import { DEFAULT_TRANSITION_PARAMS, getTransitionDefinition, LIBRARY_TRANSITIONS, TRANSITION_CATEGORY_ORDER } from "../definitions";
import { FxBrowser } from "@/effects/components/fx-browser";
import { tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { TileHint } from "@/effects/components/tile-selection";
import {
	applyTransition,
	clampTransitionTicks,
	findCut,
	findNearestCut,
	transitionDurationLimit,
	MIN_TRANSITION_SECONDS,
	previewTransitionPatch,
	removeTransition,
	type CutRef,
	useSelectedCut,
	type CutInfo,
	listTrackCuts,
} from "../commands";
import type { TransitionDefinition } from "../types";
import { beginTransitionEdit, cancelTransitionEdit, commitTransitionEdit, type TransitionEdit } from "../edit-session";
import { applyLayerTransition } from "../layer-commands";
import { transitionPasteLayers } from "@/commands/timeline/clipboard/paste-transition";
import { applyTransitionToCuts } from "@/actions/apply-to-all";
import { warmShader } from "@/services/renderer/compositor/pipeline-warmup";
import { wasmCompositor } from "@/services/renderer/compositor/wasm-compositor";
import { topicSearchWords } from "@/components/editor/panels/assets/topics";
import { themeName } from "@/montage/mograph";
import { previewPhotoFor, type Theme, THEMES, themesOf } from "@/effects/themes";
import { t, useT } from "@/i18n";
import { ru } from "@/i18n/ru";

export const TRANSITION_DRAG_MIME = "application/x-studio-transition";


/** Applies a transition to the clicked cut, else the cut nearest the playhead. */
/**
 * The cut of the selected clip nearer to the playhead (its start or its end), when one video clip is selected: a
 * double-click on a tile put the transition on the cut under the playhead, not on the selected clip's (final-A A6).
 */
function cutOfSelectedClip(): CutInfo | null {
	const editor = EditorCore.getInstance();
	const refs = editor.selection.getSelectedElements();
	if (refs.length !== 1) return null;
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const track = [tracks.main, ...tracks.overlay].find((t) => t.id === refs[0].trackId);
	if (!track || track.type !== "video") return null;
	const cuts = listTrackCuts(track).filter((cut) => cut.fromElementId === refs[0].elementId || cut.toElementId === refs[0].elementId);
	const at = currentTime();
	return cuts.sort((a, b) => Math.abs(a.time - at) - Math.abs(b.time - at))[0] ?? null;
}

export function applyTransitionFromPanel(type: string): void {
	const selected = useSelectedCut.getState().cut;
	// A selected adjustment layer takes it (transitions/layer.ts): it transitions everything under the layer.
	const editor = EditorCore.getInstance();
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const layers = !selected && tracks ? transitionPasteLayers({ tracks, selectedElementIds: editor.selection.getSelectedElements().map((ref) => ref.elementId) }) : [];
	if (layers.length > 0) {
		const definition = getTransitionDefinition(type);
		let applied = 0;
		for (const layer of layers) if (applyLayerTransition({ layer, type })) applied++;
		if (applied > 0 && definition) toast.success(t("{name} applied", { name: t(definition.name) }), { duration: 1500 });
		return;
	}
	const target = (selected && findCut(selected)) || cutOfSelectedClip() || findNearestCut(currentTime());
	const definition = getTransitionDefinition(type);
	if (!target || !definition) {
		toast.info(t("Put two clips side by side first"));
		return;
	}
	if (applyTransition({ cut: target, type })) {
		useSelectedCut.getState().setCut({
			trackId: target.trackId,
			fromElementId: target.fromElementId,
			toElementId: target.toElementId,
		});
		toast.success(t("{name} applied", { name: t(definition.name) }), { duration: 1500 });
	}
}

function applyTransitionEverywhere(cut: CutRef, scope: "track" | "all"): void {
	const changed = applyTransitionToCuts(EditorCore.getInstance(), cut, scope);
	toast[changed > 0 ? "success" : "info"](changed > 0 ? t("Transition put on {n} more cuts", { n: changed }) : t("No other cuts to put it on"));
}

function currentTime(): number {
	return EditorCore.getInstance().playback.getCurrentTime();
}

export function TransitionsView() {
	const t = useT();
	// One subscription for the whole grid (not one per tile): which transition the selected cut has.
	const selected = useSelectedCut((state) => state.cut);
	useEditor((editor) => editor.timeline.getPreviewTracks());
	const activeType = selected ? (findCut(selected)?.transition?.type ?? null) : null;
	const themes = useMemo(() => new Map(LIBRARY_TRANSITIONS.map((d) => [d.type, themesOf({ name: d.name, category: d.category })])), []);
	return (
		<PanelView title="Transitions">
			<TileHint hint="Double-click to add it" />
			<SelectedCutSection />
			{/* no row of topic chips (the owner, 27.11): the topics are headings inside the list, each over its transitions */}
			<FxBrowser
				groupLabel="Transitions"
				items={LIBRARY_TRANSITIONS}
				getKey={(d) => d.type}
				getName={(d) => t(d.name)}
				// by name and category in both languages, and by any of its topics («wedding» finds what suits a wedding)
				getKeywords={(d) => [d.name, ru(d.name), d.category, ru(d.category), ...topicSearchWords(themes.get(d.type) ?? [], (topic) => themeName(topic as Theme), ru)]}
				getCategory={(d) => d.category}
				categoryOrder={TRANSITION_CATEGORY_ORDER}
				getTopic={(d) => themes.get(d.type)?.[0]}
				topicOrder={THEMES}
				topicLabel={(topic) => themeName(topic as Theme)}
				placeholder={`Search ${LIBRARY_TRANSITIONS.length} transitions`}
				renderTile={(definition) => (
					<TransitionTile
						definition={definition}
						active={activeType === definition.type}
						// over the photo of its own topic — the one whose heading it stands under
						photo={previewPhotoFor(themes.get(definition.type) ?? [], null)}
					/>
				)}
			/>
		</PanelView>
	);
}

function transitionPasses(definition: TransitionDefinition, time: EffectTimeContext): EffectPass[] {
	return [
		{
			shader: definition.type,
			uniforms: {
				u_time: time.time,
				u_progress: time.progress,
				u_frame: time.frame,
				u_params: (definition.pack?.(DEFAULT_TRANSITION_PARAMS(definition)) ?? [0]).slice(0, 32),
			},
		},
	];
}

function readReducedMotion(): boolean {
	if (typeof document !== "undefined" && document.documentElement.getAttribute("data-gz-motion") === "reduced") return true;
	if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
		return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	}
	return false;
}

const reducedMotionListeners = new Set<() => void>();
let reducedMotionTeardown: (() => void) | null = null;

function subscribeReducedMotion(listener: () => void): () => void {
	reducedMotionListeners.add(listener);
	if (!reducedMotionTeardown) {
		const notify = () => {
			for (const fn of reducedMotionListeners) fn();
		};
		const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(prefers-reduced-motion: reduce)")
			: null;
		mq?.addEventListener?.("change", notify);
		const obs = typeof MutationObserver !== "undefined" && typeof document !== "undefined"
			? new MutationObserver(notify)
			: null;
		if (obs && typeof document !== "undefined") {
			obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-gz-motion"] });
		}
		reducedMotionTeardown = () => {
			mq?.removeEventListener?.("change", notify);
			obs?.disconnect();
		};
	}
	return () => {
		reducedMotionListeners.delete(listener);
		if (reducedMotionListeners.size === 0 && reducedMotionTeardown) {
			reducedMotionTeardown();
			reducedMotionTeardown = null;
		}
	};
}

function useReducedMotion(): boolean {
	return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

export const TransitionTile = memo(function TransitionTile({
	definition,
	active,
	photo,
}: {
	definition: TransitionDefinition;
	active: boolean;
	photo: string;
}) {
	const t = useT();
	const [hovered, setHovered] = useState(false);
	const reducedMotion = useReducedMotion();
	const buildPasses = useCallback((time: EffectTimeContext) => transitionPasses(definition, time), [definition]);

	const label = t(definition.name);

	return (
		<div className="group relative flex flex-col gap-1">
			<button
				type="button"
				draggable
				data-transition-tile={definition.type}
				data-active={active ? "true" : undefined}
				aria-pressed={active}
				onDragStart={(event) => {
					event.dataTransfer.setData(TRANSITION_DRAG_MIME, definition.type);
					event.dataTransfer.effectAllowed = "copy";
					warmShader(definition.type, wasmCompositor.getOwnerDevice());
				}}
				{...tileActivation(() => {
					if (!useSelectedCut.getState().cut) applyTransitionFromPanel(definition.type);
				})}
				// A cut picked with «+» says «Pick a transition below»: one click puts it there (a double-click did nothing more).
				onClick={(event) => {
					if (event.detail <= 1 && useSelectedCut.getState().cut) applyTransitionFromPanel(definition.type);
				}}
				title={t("{name} — double-click to apply", { name: label })}
				// Hovered or dragged, its shader starts compiling in the background: by the drop it is ready.
				onMouseEnter={() => {
					setHovered(true);
					warmShader(definition.type, wasmCompositor.getOwnerDevice());
				}}
				onMouseLeave={() => setHovered(false)}
				onFocus={() => setHovered(true)}
				onBlur={() => setHovered(false)}
				aria-label={t("Apply {name}", { name: label })}
				className={cn(
					"bg-[var(--gz-s2)] focus-visible:ring-[var(--ring)] relative aspect-square w-full cursor-pointer overflow-hidden rounded-md border-2 p-0 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-offset-1",
					active
						? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] ring-1 ring-inset ring-[var(--gz-accent-border)]"
						: "border-[var(--gz-line)] hover:border-[var(--gz-input-border-hover)]",
				)}
			>
				<FxThumbnail
					cacheKey={definition.type}
					buildPasses={buildPasses}
					twoInputs
					restTime={definition.defaultDuration * (definition.previewProgress ?? (definition.numberParams?.some((p) => p.type === "color") ? 0.25 : 0.45))}
					loopSeconds={definition.defaultDuration}
					hovered={!reducedMotion && hovered}
					photo={photo}
				/>
				{active && (
					<span
						data-applied-badge=""
						aria-hidden="true"
						className="bg-primary text-primary-foreground pointer-events-none absolute top-1 left-1 z-10 grid size-4 place-items-center rounded-full shadow-sm"
					>
						<svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
							<path d="M2.5 6.2 5 8.7 9.5 3.5" />
						</svg>
					</span>
				)}
			</button>
			<TileAddButton onAdd={() => applyTransitionFromPanel(definition.type)} label="Apply at the nearest cut" />
			<span className={cn("min-h-[2.4em]", TILE_LABEL, active && "text-foreground font-medium")}>{label}</span>
		</div>
	);
});

export function SelectedCutSection() {
	const t = useT();
	const selected = useSelectedCut((state) => state.cut);
	const setCut = useSelectedCut((state) => state.setCut);
	const tracks = useEditor((editor) => editor.timeline.getPreviewTracks());
	const info: CutInfo | null = selected ? findCut(selected, tracks) : null;
	// Every drag owns a render-only transaction; its final event cannot commit another scene or gesture.
	const before = useRef<TransitionEdit | null>(null);
	useEffect(() => () => {
		cancelTransitionEdit(before.current);
		before.current = null;
	}, [selected?.trackId, selected?.fromElementId, selected?.toElementId]);
	const startEdit = () => {
		before.current ??= beginTransitionEdit();
		return before.current;
	};
	const cancelEdit = () => {
		cancelTransitionEdit(before.current);
		before.current = null;
	};
	const endEdit = () => {
		const edit = before.current;
		queueMicrotask(() => {
			if (before.current === edit) before.current = null;
			commitTransitionEdit(edit);
		});
	};

	if (!selected || !info) return null;
	const transition = info.transition;
	const definition = transition ? getTransitionDefinition(transition.type) : undefined;
	const seconds = transition ? transition.duration / TICKS_PER_SECOND : 0;

	return (
		<div className="border-[var(--gz-line)] bg-[var(--gz-s2)] mb-3 flex min-w-0 flex-col gap-2 rounded-md border p-2.5" data-selected-cut-section>
			<div className="flex min-w-0 items-center justify-between gap-2">
				<span className="min-w-0 truncate text-xs font-medium">
					{definition ? t(definition.name) : t("Cut selected")}
					<span className="text-muted-foreground tabular-nums"> {t("· at {s} s", { s: (info.time / TICKS_PER_SECOND).toFixed(2) })}</span>
				</span>
				<button type="button" className="text-muted-foreground hover:text-foreground focus-visible:ring-[var(--ring)] shrink-0 rounded-sm px-1 text-[11px] outline-none focus-visible:ring-2" onClick={() => setCut(null)}>
					{t("Done")}
				</button>
			</div>
			{transition && definition ? (
				<>
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
						<span className="text-muted-foreground shrink-0 text-[11px]">{t("Duration")}</span>
						<Slider
							className="min-w-[4.5rem] flex-1"
							min={MIN_TRANSITION_SECONDS}
							max={transitionDurationLimit(info) / TICKS_PER_SECOND}
							aria-label={t("Duration")}
							resetValue={clampTransitionTicks(definition.defaultDuration * TICKS_PER_SECOND, info) / TICKS_PER_SECOND}
							step={0.05}
							value={[seconds]}
							onPointerUp={endEdit}
								onPointerCancel={cancelEdit}
							onValueChange={([value]) => {
								previewTransitionPatch(info, {
									duration: clampTransitionTicks(value * TICKS_PER_SECOND, info),
								}, startEdit());
							}}
							onValueCommit={endEdit}
						/>
						<span className="shrink-0 text-right text-[11px] whitespace-nowrap tabular-nums">{t("{n} s", { n: seconds.toFixed(2) })}</span>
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
										onClick={() => {
											const edit = beginTransitionEdit();
											previewTransitionPatch(info, {
												params: { ...transition.params, [param.key]: option.value },
											}, edit);
											commitTransitionEdit(edit);
										}}
									>
										{t(option.label)}
									</Button>
								))}
							</div>
						</div>
					))}
					<TransitionParameterFields key={transition.id + transition.type} definition={definition} values={transition.params}
						onPreview={(key, value) => {
							previewTransitionPatch(info, { params: { ...transition.params, [key]: value } }, startEdit());
						}} onCommit={endEdit} onCancel={cancelEdit} />
					{definition.credit && <span className="text-muted-foreground text-[0.65rem]">{definition.credit}</span>}
					{/* «Apply to all»: this transition (kind, length, settings) on other cuts, one ⌘Z. */}
					<div className="flex flex-wrap gap-1.5">
						<Button size="sm" variant="secondary" className="h-auto min-h-7 py-1 text-center whitespace-normal" data-transition-apply="track" onClick={() => applyTransitionEverywhere(info, "track")}>
							{t("To all cuts on this track")}
						</Button>
						<Button size="sm" variant="secondary" className="h-auto min-h-7 py-1 text-center whitespace-normal" data-transition-apply="all" onClick={() => applyTransitionEverywhere(info, "all")}>
							{t("To every cut")}
						</Button>
					</div>
					<Button size="sm" variant="outline" className="h-auto min-h-7 py-1 text-center whitespace-normal" onClick={() => {
						// As ⌫ does: the cut lets go too (its gold «+» stayed lit after the transition came off).
						removeTransition(info);
						useSelectedCut.getState().setCut(null);
					}}>
						{t("Remove transition")}
					</Button>
				</>
			) : (
				<span className="text-muted-foreground text-[11px]">{t("Pick a transition below.")}</span>
			)}
		</div>
	);
}

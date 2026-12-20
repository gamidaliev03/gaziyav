"use client";

// Properties panel (the inspector): five named TABS for the selected element — the element itself, its sound, speed,
// colour, effects (./layout-places.ts: one system for a clip, a photo, a sound, a text, a layer; no «AI» tab) — each a
// short list of rows in captioned groups, the thing a group holds added on its caption's row. Sections come from
// ./slots — the panel's own ones (./sections/builtin) and any feature's (./plugins). Nothing selected: the project's
// own settings. A clicked transition — on a cut, or the chip of an adjustment layer — shows the «Transition» panel.
import {
	Activity,
	Component,
	memo,
	startTransition,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
	type CSSProperties,
	type ReactNode,
} from "react";
import { cn } from "@/utils/ui";
import { PanelHeader } from "@/components/ui/panel-header";
import { useT, t as translate } from "@/i18n";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import type { ElementRef } from "@/timeline/types";
import { EditorCore } from "@/core";
import { findTrackInSceneTracks } from "@/timeline/track-element-update";
import { isEffectTarget } from "@/effects/targets";
import { onlyPlacementChanged, onlyTypedTextChanged, typingInInspector } from "./hooks/placement";
import { currentTabId, elementKind, kindLabel } from "./registry";
import { usePropertiesStore } from "./stores/properties-store";
import { revealInspectorSection } from "./reveal";
import { useInspectorTab } from "./inspector-tab";
import {
	getInspectorSectionsVersion,
	shownTabOf,
	subscribeInspectorSections,
	type InspectorSection,
} from "./slots";
import { registerBuiltInSections } from "./sections/builtin";
import { GroupDefaultsContext, InspectorGroup } from "./components/inspector-ui";
import { InspectorTabs } from "./components/inspector-tabs";
import { GROUP_TITLE, type GroupId, inspectorBlocks, type InspectorBlockSpec } from "./layout";
import { EffectsHeaderButtons, PasteEffectButton } from "@/effects/components/effects-tab";
import { AudioEffectsAdd } from "@/sounds/components/audio-effects";
import { DetailsView } from "./details-view";
import { findCut, useSelectedCut } from "@/transitions/commands";
import { SelectedCutSection } from "@/transitions/components/assets-view";
import { LayerTransitionSettings } from "@/transitions/components/layer-transition-section";
import { removeLayerTransition } from "@/transitions/layer-commands";
import { layerWithTransition, useSelectedLayerTransition } from "@/transitions/layer-selection";
import { registerCapcutSections } from "./sections/capcut";
import { MultiParamsTab } from "./components/multi-params-tab";
import "./plugins";

registerBuiltInSections();
registerCapcutSections();

// A sphere asked for from elsewhere by its old tab id (the timeline's fx badge "effects", ⌘R "speed", the motion menu
// "animation" — usePropertiesStore.setActiveTab): the first section registered under that id for the selected clip
// opens (its tab comes forward, its row unfolds and scrolls into view). Read a frame later: the caller usually
// selects the clip in the same breath.
if (typeof window !== "undefined") {
	usePropertiesStore.subscribe((state, previous) => {
		const request = state.tabRequest;
		if (!request || request === previous.tabRequest) return;
		requestAnimationFrame(() => {
			const editor = EditorCore.getInstance();
			const selected = editor.selection.getSelectedElements();
			if (selected.length !== 1) return;
			const [found] = editor.timeline.getElementsWithTracks({ elements: selected });
			if (!found) return;
			const tab = currentTabId(request.tabId);
			const first = inspectorBlocks(found.element)
				.flatMap((block) => block.sections)
				.find(({ section }) => shownTabOf(section) === tab);
			if (first) revealInspectorSection(first.section.id);
		});
	});
}

// Wide enough for two-word labels («Fade out», «Padding X») on one line at the default panel width.
const SHELL_STYLE = { "--insp-label": "clamp(4rem, 32%, 7rem)" } as CSSProperties;

function Shell({ children }: { children: ReactNode }) {
	return (
		<div
			data-inspector
			data-handles-escape
			style={SHELL_STYLE}
			className="panel bg-background @container/insp flex h-full min-w-0 flex-col overflow-hidden rounded-sm border"
		>
			{children}
		</div>
	);
}

/**
 * The one scroll of the panel. A new `scrollKey` builds it again; a new `scrollResetKey` only scrolls a reused
 * body back to the top (another clip starts at the top, as it did when the body was rebuilt).
 */
function Body({
	children,
	scrollKey,
	scrollResetKey,
}: {
	children: ReactNode;
	scrollKey?: string;
	scrollResetKey?: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	// Known from scroll events: reading scrollTop here would force a layout on every selection.
	const scrolledRef = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: listens again when another panel's content mounts (scrollKey)
	useEffect(() => {
		scrolledRef.current = false;
		const element = ref.current;
		if (!element) return;
		const onScroll = () => {
			scrolledRef.current = element.scrollTop > 0;
		};
		element.addEventListener("scroll", onScroll, { passive: true });
		return () => element.removeEventListener("scroll", onScroll);
	}, [scrollKey]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: scrolls back to the top when the selection changes (scrollResetKey)
	useLayoutEffect(() => {
		if (!scrolledRef.current || !ref.current) return;
		ref.current.scrollTop = 0;
		scrolledRef.current = false;
	}, [scrollResetKey]);
	return (
		// scrollbar-gutter: a classic scrollbar (the Mac set to always show them) took its 15 px from the rows, so a long
		// tab's ◆, ↺ and group chevrons sat under it and a click at their right edge went to the scrollbar
		<div key={scrollKey} ref={ref} data-inspector-body className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
			{children}
		</div>
	);
}

/**
 * The selected clips as they are right now. A slider or a number scrub writes a preview while the pointer moves
 * (committed on release); the inspector must show that preview, or the slider stays frozen under the pointer and,
 * its value never changing, the release commits nothing.
 */
function livePairs(editor: EditorCore, selected: { trackId: string; elementId: string }[]): Array<{ track: TimelineTrack; element: TimelineElement }> {
	const pairs = editor.timeline.getElementsWithTracks({ elements: selected });
	const preview = editor.timeline.getPreviewTracks();
	if (!preview) return pairs;
	return pairs.map((pair) => {
		const track = findTrackInSceneTracks({ tracks: preview, trackId: pair.track.id }) ?? pair.track;
		const element = (track.elements as TimelineElement[]).find((e) => e.id === pair.element.id) ?? pair.element;
		return { track, element };
	});
}

const sameSelection = (a: ElementRef[], b: ElementRef[]) =>
	a === b || (a.length === b.length && a.every((ref, i) => ref.elementId === b[i].elementId && ref.trackId === b[i].trackId));

export function PropertiesPanel() {
	const { selectedElements } = useElementSelection();
	// The panel follows a new selection once the timeline's frame is on screen. Building it for the clip that a click or
	// an undo just selected (and detaching / re-attaching the panels' effects) ran ahead of that frame: a ⌘Z on a
	// 10-track project waited 18–30 ms for the inspector (perf-tracks10). Now the edit's frame shows the timeline and the
	// player, and the panel catches up right after (a frame later, unseen), in a deferred pass React can interrupt.
	const [shown, setShown] = useState(selectedElements);
	useEffect(() => {
		if (sameSelection(shown, selectedElements)) return;
		let timer = 0;
		const frame = requestAnimationFrame(() => {
			timer = window.setTimeout(() => startTransition(() => setShown(selectedElements)), 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			window.clearTimeout(timer);
		};
	}, [selectedElements, shown]);
	return <PanelForSelection selectedElements={shown} />;
}

type Pair = { element: TimelineElement; track: TimelineTrack };


const PanelForSelection = memo(function PanelForSelection({ selectedElements }: { selectedElements: ElementRef[] }) {
	const editor = useEditor();
	const shownRef = useRef<{ element: TimelineElement; snapshot: unknown[] } | null>(null);
	// Re-render only when the selected element (or its media) changes, not on
	// every edit anywhere on the timeline.
	useEditor(
		(e) => {
			const selected = selectedElements;
			if (selected.length !== 1) {
				shownRef.current = null;
				return [selected.length, ...livePairs(e, selected).map((p) => p.element)];
			}
			const pair = livePairs(e, selected)[0];
			// The selected clip dragged or trimmed on the timeline: a preview that only moves it. The panel keeps showing it
			// as it was and catches up on the drop — it re-rendered on every pointer move (877 component renders for three
			// 20-step drags on a 264-clip project) while nobody could touch it.
			const shown = shownRef.current;
			// The same for words typed into the panel's own text field (perf, 13.11): the field shows them, the player and
			// the timeline draw the preview, the panel follows when the field is left (one ⌘Z step either way).
			if (
				shown &&
				pair &&
				shown.element.id === pair.element.id &&
				e.timeline.isPreviewActive() &&
				(onlyPlacementChanged(shown.element, pair.element) || (onlyTypedTextChanged(shown.element, pair.element) && typingInInspector()))
			) {
				return shown.snapshot;
			}
			const mediaId =
				pair && "mediaId" in pair.element ? pair.element.mediaId : null;
			const snapshot = [
				pair?.element ?? null,
				pair?.track.id ?? null,
				mediaId
					? (e.media.getAssets().find((asset) => asset.id === mediaId) ?? null)
					: null,
			];
			shownRef.current = pair ? { element: pair.element, snapshot } : null;
			return snapshot;
		},
		["scenes", "timeline", "media"],
	);
	useSyncExternalStore(subscribeInspectorSections, getInspectorSectionsVersion, getInspectorSectionsVersion);
	// A deleted clip can still be the shown selection for that one render: show the project panel then too.
	const pairs = selectedElements.length === 0 ? [] : livePairs(editor, selectedElements);
	const single = pairs.length === 1 ? pairs[0] : null;
	// The last clip's panel stays mounted, hidden, while nothing or several clips are selected. ⌫, ⌘Z and ⇧⌘Z switch
	// between a clip and nothing: tearing its ~260 nodes down and building them again was a quarter of each edit on a
	// big timeline (timeline9: delete 32 → 24 ms, undo 22 → 18 ms with the panel out of the way). Hidden, it keeps the
	// props it was last shown with and its subscriptions are off, so it costs nothing until it is shown again.
	// CapCut: a transition clicked on the timeline shows its settings here (no clip is selected then). It stays only while
	// that cut exists and nothing else was chosen: a clip picked, Esc, or the cut gone (a clip deleted) brings back the
	// project's details instead of an empty «Transition» panel.
	const picked = useSelectedCut((state) => state.cut);
	// A cut whose clips were deleted or moved apart is no cut any more: the project shows, not «Transition».
	const cut = picked && findCut(picked) ? picked : null;
	// The transition of an adjustment layer, picked by a click on its chip on the layer (transitions/layer-selection.ts):
	// the same panel. The layer's own inspector has no Transition section.
	const pickedLayer = useSelectedLayerTransition((state) => state.layer);
	const layerPick = pickedLayer && layerWithTransition(editor.scenes.getActiveSceneOrNull()?.tracks, pickedLayer) ? pickedLayer : null;
	useEffect(() => {
		if (pairs.length === 0) return;
		if (useSelectedCut.getState().cut) useSelectedCut.getState().setCut(null);
		if (useSelectedLayerTransition.getState().layer) useSelectedLayerTransition.getState().setLayer(null);
	}, [pairs.length]);
	useEffect(() => {
		if (!cut && !layerPick) return;
		const inField = (event: KeyboardEvent) => !!(event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=listbox], [role=menu]");
		const onEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || inField(event)) return;
			useSelectedCut.getState().setCut(null);
			useSelectedLayerTransition.getState().setLayer(null);
		};
		// ⌫ / Delete take the picked layer's transition off, as they take a clicked cut's. The editor's own Delete knows
		// cuts and clips only (with nothing selected it would answer «select a clip»), so the key is answered here, before it.
		const onDelete = (event: KeyboardEvent) => {
			if (!layerPick || (event.key !== "Backspace" && event.key !== "Delete") || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || inField(event)) return;
			if (EditorCore.getInstance().selection.getActiveSelectionKind() !== null) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			removeLayerTransition(layerPick);
			useSelectedLayerTransition.getState().setLayer(null);
		};
		window.addEventListener("keydown", onEscape);
		window.addEventListener("keydown", onDelete, true);
		return () => {
			window.removeEventListener("keydown", onEscape);
			window.removeEventListener("keydown", onDelete, true);
		};
	}, [cut, layerPick]);
	const lastSingle = useRef<Pair | null>(null);
	if (single) lastSingle.current = single;
	const kept = single ?? lastSingle.current;

	return (
		<Shell>
			<Activity mode={pairs.length === 0 && !cut && !layerPick ? "visible" : "hidden"}>
				<DetailsView />
			</Activity>
			{pairs.length === 0 && (cut || layerPick) && <TransitionPanel />}
			{pairs.length > 1 && <MultiPanel pairs={pairs} />}
			{kept && (
				<Activity mode={single ? "visible" : "hidden"}>
					<ClipPanel element={kept.element} track={kept.track} />
				</Activity>
			)}
		</Shell>
	);
});

const ClipPanel = memo(function ClipPanel({ element, track }: Pair) {
	const panelId = useId();
	const blocks = inspectorBlocks(element);
	// the open tab, or the clip's own first tab when it has no such one (a text has no «Audio»)
	const wanted = useInspectorTab((state) => state.tab);
	const active = blocks.find((block) => block.id === wanted) ?? blocks[0];

	// Clicking from clip to clip of the same kind reuses the open properties (Transform, Opacity, Speed, Color: no
	// per-clip state) with the new clip's values instead of building the list again — that rebuild was most of the cost
	// of selecting a clip. The tools that keep state per clip (a picked face, a tick, a drawn mark) start fresh for each
	// clip: ./layout-places.ts marks them `fresh`.
	const bodyKey = element.type === "video" || element.type === "image" ? element.type : element.id;
	if (!active) return null;
	return (
		// Keep the tab rail outside the keyed body: selecting a tab resets content scroll, but preserves tab focus.
		// This shared wrapper also keeps Tab navigation inside the Inspector's controls (keyboard/navigation.ts).
		<div data-inspector-tab="list" data-inspector-list={elementKind(element)} className="flex min-h-0 flex-1 flex-col">
			<InspectorTabs blocks={blocks} active={active.id} panelId={panelId} onTabChange={useInspectorTab.getState().setTab} />
			<Body scrollKey={`${bodyKey}:${active.id}`} scrollResetKey={`${element.id}:${active.id}`}>
				<BlockView key={active.id} block={active} element={element} trackId={track.id} panelId={panelId} />
			</Body>
		</div>
	);
});

/**
 * One tab: its sections in order, each named group under its caption (./layout-places.ts GROUP_TITLE). The thing a
 * group holds is added on the caption's own row — an effect on «Applied effects», a sound effect on «Audio effects» —
 * so there is one place to look for «+», right over the list it adds to.
 */
function BlockView({ block, element, trackId, panelId }: { block: InspectorBlockSpec; element: TimelineElement; trackId: string; panelId: string }) {
	const t = useT();
	const [effectCategory, setEffectCategory] = useState<GroupId | "all">("all");
	useEffect(() => {
		if (block.id !== "effects") return;
		const reset = () => setEffectCategory("all");
		window.addEventListener("gz-inspector-reset-effect-filter", reset);
		return () => window.removeEventListener("gz-inspector-reset-effect-filter", reset);
	}, [block.id]);

	const availableGroups: GroupId[] = [];
	if (block.id === "effects") {
		for (const item of block.sections) {
			if (item.group && !availableGroups.includes(item.group)) availableGroups.push(item.group);
		}
	}
	const activeGroup = effectCategory === "all" || availableGroups.includes(effectCategory) ? effectCategory : "all";
	const appliedCount = isEffectTarget(element) ? (element.effects?.length ?? 0) : 0;

	const visibleSections =
		block.id === "effects" && activeGroup !== "all"
			? block.sections.filter((item) => item.group === activeGroup)
			: block.sections;

	const rows: ReactNode[] = [];
	let group: GroupId | undefined;
	for (const { section, folded, fresh, group: own } of visibleSections) {
		if (own && own !== group) rows.push(<GroupCaption key={`group:${own}`} group={own} element={element} trackId={trackId} />);
		group = own;
		rows.push(
			<SectionBoundary key={fresh ? `${section.id}:${element.id}` : section.id} title={section.title} resetKey={element.id}>
				{/* A revealed section keeps a little breathing room within the content scroll. The tab rail sits outside it. */}
				<div data-inspector-section={section.id} data-inspector-element={element.id} data-inspector-in-group={own} className="scroll-mt-2 transition-colors duration-[var(--gz-dur-base)] ease-[var(--gz-ease-out)] data-[revealed]:bg-[var(--gz-accent-soft)] motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none">
					<SectionView section={section} element={element} trackId={trackId} folded={folded} />
				</div>
			</SectionBoundary>,
		);
	}
	return (
		<div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-tab-${block.id}`} data-inspector-block={block.id} data-gz-tab-panel="">
			{block.id === "effects" && availableGroups.length > 1 && (
				<div
					role="tablist"
					aria-label={t("Effect categories")}
					data-inspector-effect-categories=""
					className="bg-background/95 scrollbar-hidden sticky top-0 z-10 flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-[var(--gz-divider)] px-3 py-1.5 backdrop-blur-xs"
				>
					<button
						type="button"
						role="tab"
						aria-selected={activeGroup === "all"}
						data-inspector-effect-cat="all"
						onClick={() => setEffectCategory("all")}
						className={cn(
							"focus-visible:ring-ring shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2",
							activeGroup === "all"
								? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
								: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
						)}
					>
						{t("All")}
					</button>
					{availableGroups.map((gid) => {
						const selected = activeGroup === gid;
						return (
							<button
								key={gid}
								type="button"
								role="tab"
								aria-selected={selected}
								data-inspector-effect-cat={gid}
								onClick={() => setEffectCategory(selected ? "all" : gid)}
								className={cn(
									"focus-visible:ring-ring flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2",
									selected
										? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
										: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
								)}
							>
								<span>{t(gid === "applied" ? "Applied" : GROUP_TITLE[gid])}</span>
								{gid === "applied" && appliedCount > 0 && (
									<span className="bg-primary/15 text-primary rounded-full px-1 text-[10px] leading-3.5 tabular-nums">{appliedCount}</span>
								)}
							</button>
						);
					})}
				</div>
			)}
			<GroupDefaultsContext.Provider value={foldedIds(block)}>{rows}</GroupDefaultsContext.Provider>
		</div>
	);
}

/**
 * A group's caption: a quiet small line over its rows, with the group's «+» at its right. The words lie directly in
 * the row (no element of their own), so a caption is never mistaken for a section's title.
 */
function GroupCaption({ group, element, trackId }: { group: GroupId; element: TimelineElement; trackId: string }) {
	const t = useT();
	const add =
		group === "applied" ? (
			<EffectsHeaderButtons element={element} trackId={trackId} />
		) : group === "audiofx" ? (
			<AudioEffectsAdd element={element} trackId={trackId} />
		) : null;
	return (
		<div
			data-inspector-subhead={group}
			className="text-muted-foreground flex h-8 items-end justify-between gap-2 pr-2 pb-1 pl-4 text-[10px] leading-4 font-semibold tracking-[0.08em] uppercase select-none"
		>
			{t(GROUP_TITLE[group])}
			{add && <div className="-mb-1 flex shrink-0 items-center tracking-normal normal-case">{add}</div>}
		</div>
	);
}

/** The ids of the folded sections of a part (and the group a bare one draws: its id without «@tab»). */
function foldedIds(block: InspectorBlockSpec): Record<string, boolean> {
	const ids: Record<string, boolean> = {};
	for (const { section, folded } of block.sections) {
		if (!folded) continue;
		ids[section.id] = false;
		ids[section.id.replace(/@[a-z]+$/, "")] = false;
	}
	return ids;
}

/**
 * The clicked transition: at a cut — its duration, options and «apply to all», as in CapCut's Transition tab; on an
 * adjustment layer (its chip clicked) — its options, a swap and Remove. One panel for both.
 */
function TransitionPanel() {
	const t = useT();
	// the cut or the layer's transition is gone (a clip deleted, an undo): let go of it, the project's details come back
	const tracks = useEditor((e) => e.timeline.getPreviewTracks());
	const selected = useSelectedCut((state) => state.cut);
	const layer = useSelectedLayerTransition((state) => state.layer);
	const cutExists = Boolean(selected && findCut(selected));
	const layerExists = Boolean(layer && layerWithTransition(tracks, layer));
	useEffect(() => {
		if (selected && !cutExists) useSelectedCut.getState().setCut(null);
	}, [selected, cutExists]);
	useEffect(() => {
		if (layer && !layerExists) useSelectedLayerTransition.getState().setLayer(null);
	}, [layer, layerExists]);
	if (!cutExists && !(layer && layerExists)) return null;
	return (
		<>
			<PanelHeader data-inspector-header title={<span data-transition-panel={cutExists ? "cut" : "layer"}>{t("Transition")}</span>} />
			<div data-inspector-body data-transition-inspector className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
				{cutExists ? <SelectedCutSection /> : layer && <LayerTransitionSettings layer={layer} />}
			</div>
		</>
	);
}

function MultiPanel({ pairs }: { pairs: Pair[] }) {
	const t = useT();
	const counts = new Map<string, number>();
	for (const { element } of pairs) {
		const translated = t(kindLabel(element));
		const label = translated.startsWith("AI") || translated.startsWith("ИИ") ? translated : translated.toLowerCase();
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}
	const summary = [...counts.entries()].map(([label, n]) => `${n} ${label}`).join(", ");
	return (
		<>
			{/* what is selected, by kind, on hover: the panel itself shows only what they share */}
			<PanelHeader
				data-inspector-header
				actions={pairs.some(({ element }) => isEffectTarget(element)) ? <PasteEffectButton /> : undefined}
				title={
					<span data-testid="multi-properties" title={summary}>
						{t("{n} clips selected", { n: pairs.length })}
					</span>
				}
			/>
			<Body>
				<MultiParamsTab items={pairs.map(({ track, element }) => ({ trackId: track.id, element }))} />
			</Body>
		</>
	);
}

/** Full-width tools that draw no header of their own: the panel gives them one (a layer's Color like a clip's Color). */
const NEEDS_HEADER = new Set(["masks", "adjust.color", "layer.color"]);

type SectionViewProps = { section: InspectorSection; element: TimelineElement; trackId: string; folded?: boolean };

/**
 * Per-section re-render (perfb, 14.11): a committed edit of the selected clip re-rendered every section (550 components
 * on a drop or its ⌘Z, ~1 100 on ⌘B). A section that shows nothing of the clip's place (slots.ts placementFree) now
 * skips an edit that only moved or trimmed it; everything else of the clip changing renders it as before.
 */
const SectionView = memo(SectionViewInner, (a: SectionViewProps, b: SectionViewProps) =>
	a.section === b.section &&
	a.trackId === b.trackId &&
	a.folded === b.folded &&
	(a.element === b.element || (b.section.placementFree === true && a.element.id === b.element.id && onlyPlacementChanged(a.element, b.element))),
);

function SectionViewInner({ section, element, trackId, folded = false }: SectionViewProps) {
	const content = section.render({ element, trackId });
	if (section.bare && NEEDS_HEADER.has(section.id)) {
		return (
			<InspectorGroup id={section.id} title={section.title} defaultOpen={!folded} flush>
				{content}
			</InspectorGroup>
		);
	}
	if (section.bare) return <>{content}</>;
	return (
		<InspectorGroup id={section.id} title={section.title} defaultOpen={folded ? false : (section.defaultOpen ?? true)}>
			{content}
		</InspectorGroup>
	);
}

/** One broken group (a plug-in, say) shows a line instead of taking the whole panel down. */
class SectionBoundary extends Component<
	{ title: string; resetKey?: string; children: ReactNode },
	{ failed: boolean; resetKey?: string }
> {
	state: { failed: boolean; resetKey?: string } = { failed: false, resetKey: this.props.resetKey };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	// Another clip: try again (the body may be reused instead of rebuilt).
	static getDerivedStateFromProps(
		props: { resetKey?: string },
		state: { failed: boolean; resetKey?: string },
	) {
		return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
	}
	componentDidCatch(error: unknown) {
		console.error("[inspector] section failed", this.props.title, error);
	}
	render() {
		if (this.state.failed) {
			return (
				<p className="text-muted-foreground border-border/70 border-b px-4 py-3 text-xs">
					{translate("{title} couldn't be shown. Select the clip again to retry.", { title: translate(this.props.title) })}
				</p>
			);
		}
		return this.props.children;
	}
}

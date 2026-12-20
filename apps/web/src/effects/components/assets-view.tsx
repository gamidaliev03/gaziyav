"use client";

import { useCallback, useMemo, useState } from "react";
import { topicSearchWords } from "@/components/editor/panels/assets/topics";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import {
	effectsRegistry,
	resolveEffectPasses,
} from "@/effects";
import { EFFECT_STACK_TARGET_TYPES } from "@/effects/targets";
import { buildDefaultParamValues } from "@/params/registry";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { ru } from "@/i18n/ru";
import { buildEffectElement } from "@/timeline/element-utils";
import type { EffectDefinition } from "@/effects/types";
import { FxThumbnail, thumbnailModeFor } from "./fx-thumbnail";
import { EFFECT_CATEGORY_ORDER, EFFECT_TRENDING } from "@/effects/definitions";
import { FxBrowser } from "./fx-browser";
import { applyEffectToSelection } from "./apply-effect";
import { TileHint } from "./tile-selection";
import type { NeuralEffect } from "@/neural/catalog";
import { AI_CATEGORY, AiEffectTile } from "@/neural/components/ai-tiles";
import { EFFECT_SETS, type EffectSet } from "@/effects/sets/catalog";
import { SetTile } from "@/effects/sets/set-tile";
import { MOGRAPH_BY_KIND, themeName } from "@/montage/mograph";
import { previewPhotoFor, type Theme, THEMES, themesOf } from "@/effects/themes";

/** Effects → Sets: shaders and a graphic over the clip in one tile (VHS, camcorder REC, film, TV, glitch, dreams). */
const SETS_CATEGORY = "Sets";

// Trending → Sets → the rest
const CATEGORY_ORDER = [EFFECT_TRENDING, SETS_CATEGORY, ...EFFECT_CATEGORY_ORDER.filter((name) => name !== EFFECT_TRENDING)];

/** Idle still: the most telling moment of each effect (seconds). */
const REST_TIME: Record<string, number> = {
	"studio.flash": 0.04,
	"studio.shake": 0.08,
	"studio.handheld": 0.9,
	// the punch is done (no motion blur): the same still as the clip's own 0.12 s punch
	"studio.zoomPunch": 0.6,
	"studio.kenBurns": 1.4,
	"studio.glitch": 0.27,
	// the pro pack's moving ones: a flash while it is lit, a sweep mid-frame, weather and party once their particles
	// and lights have come in (at 0.3 s the tile was the untouched photo)
	"pro.fx.cameraFlash": 0.06,
	"pro.fx.lightSweep": 0.5,
	"pro.fx.flickerLight": 0.2,
	"pro.fx.rainbowLeak": 0.6,
	"pro.fx.cornerBurn": 0.6,
	"pro.fx.rain": 2,
	"pro.fx.snow": 2,
	"pro.fx.dust": 2,
	"pro.fx.sparkles": 2,
	"pro.fx.bokehLights": 2,
	"pro.fx.fog": 2,
	"pro.fx.disco": 0.7,
	"pro.fx.neonPulse": 0.7,
	"pro.fx.colorCycle": 0.7,
	"pro.fx.lasers": 0.7,
	// A strobe is lit for the second half of each half-second at its default speed.
	"pro.fx.colorStrobe": 0.38,
	"pro.fx.heartbeat": 0.12,
	"pro.fx.beatPulse": 0.1,
	"pro.fx.zoomBounce": 0.15,
	"pro.fx.bounce": 0.15,
	"pro.fx.stepShake": 0.08,
	"pro.fx.drunk": 0.6,
	"pro.fx.gateWeave": 0.4,
};

type Item = { kind: "fx"; effect: EffectDefinition } | { kind: "ai"; effect: NeuralEffect } | { kind: "set"; set: EffectSet };

const setKeywords = (set: EffectSet) => [set.family, ...set.themes, ...set.layers.map((layer) => MOGRAPH_BY_KIND.get(layer.kind)?.label ?? "")];
const itemKey = (i: Item) => (i.kind === "set" ? `set:${i.set.id}` : i.kind === "ai" ? i.effect.id : i.effect.type);
const itemThemes = (i: Item): Theme[] =>
	i.kind === "set"
		? i.set.themes
		: i.kind === "ai"
			? themesOf({ name: i.effect.name, category: "AI" })
			: themesOf({ name: i.effect.name, category: i.effect.category ?? "Style", keywords: i.effect.keywords });

export function EffectsView() {
	const t = useT();
	const effects = useMemo(() => effectsRegistry.getAll().filter((effect) => !effect.hidden), []);
	// On-device video AI (Remove Background, Enhance, Denoise, Upscale) and the shader effects; CATEGORY_ORDER sorts them.
	const items = useMemo<Item[]>(
		// The AI tools (Remove background, Enhance, Remove flickers…) change the selected clip: they live in its inspector
		// (Cutout, Fix, Retouch, AI) and ⌘K finds them; the library holds what is added — effects and sets.
		() => [
			...EFFECT_SETS.map((set) => ({ kind: "set" as const, set })),
			...effects.map((effect) => ({ kind: "fx" as const, effect })),
		],
		[effects],
	);
	const themes = useMemo(() => new Map(items.map((i) => [itemKey(i), itemThemes(i)])), [items]);
	const themesOfItem = (i: Item) => themes.get(itemKey(i)) ?? [];
	// each tile over the photo of its own topic — the one whose heading it stands under
	const photoOf = (i: Item) => previewPhotoFor(themesOfItem(i), null);
	return (
		<PanelView title="Effects" contentClassName="flex min-h-full flex-col">
			{/*
			    are headings inside the list — «Music» and its effects, below it «Fitness» and its effects */}
			<TileHint hint="Double-click to add at the playhead, or drag onto the timeline" />
			<div className="min-h-0 flex-1">
				<FxBrowser
					groupLabel="Video effects"
					items={items}
					getKey={itemKey}
					getName={(i) => t(i.kind === "set" ? i.set.name : i.effect.name)}
					getCategory={(i) => (i.kind === "set" ? SETS_CATEGORY : i.kind === "ai" ? AI_CATEGORY : (i.effect.category ?? "Style"))}
					// the search finds a tile by its English and its Russian name, whatever the interface language — and by any
					// of its topics («fitness» finds what suits fitness, wherever it stands)
					getKeywords={(i) => [
						...(i.kind === "set" ? [i.set.name, ru(i.set.name), ...setKeywords(i.set)] : [i.effect.name, ru(i.effect.name), ...(i.effect.keywords ?? [])]),
						...topicSearchWords(themesOfItem(i), (topic) => themeName(topic as Theme), ru),
					]}
					categoryOrder={CATEGORY_ORDER}
					getTopic={(i) => themesOfItem(i)[0]}
					topicOrder={THEMES}
					topicLabel={(topic) => themeName(topic as Theme)}
					placeholder={t("Search {n} effects", { n: items.length })}
					renderTile={(i) =>
						i.kind === "set" ? (
							<SetTile set={i.set} photo={photoOf(i)} />
						) : i.kind === "ai" ? (
							<AiEffectTile effect={i.effect} />
						) : (
							<EffectItem effect={i.effect} photo={photoOf(i)} />
						)
					}
				/>
			</div>
		</PanelView>
	);
}

function EffectItem({ effect, photo }: { effect: EffectDefinition; photo: string }) {
	const t = useT();
	const editor = useEditor();
	const [hovered, setHovered] = useState(false);
	const defaults = useMemo(
		() => ({ ...buildDefaultParamValues(effect.params), ...(effect.thumbnailParams ?? {}) }),
		[effect],
	);

	const addAsLayer = useCallback(() => {
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: editor.playback.getCurrentTime(),
		});
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: { ...element, name: effect.name },
		});
	}, [editor, effect]);

	const apply = useCallback(() => {
		const applied = applyEffectToSelection({ effectType: effect.type });
		if (applied > 0) {
			toast.success(t("{name} applied", { name: t(effect.name) }), { duration: 1500 });
			return;
		}
		if (editor.selection.getSelectedElements().length) {
			toast.info(t("Select an unlocked picture clip or effect layer."));
			return;
		}
		addAsLayer();
		toast.success(t("{name} added as an effect layer at the playhead", { name: t(effect.name) }), { duration: 2000 });
	}, [effect, addAsLayer, editor, t]);

	// time-based effects play on hover; static ones (grades, styles) show a before → after wipe
	const mode = useMemo(() => thumbnailModeFor((effect.shaders ?? []).map((shader) => shader.wgsl)), [effect]);

	const buildPasses = useCallback(
		(time: Parameters<typeof resolveEffectPasses>[0]["time"]) =>
			resolveEffectPasses({ definition: effect, effectParams: defaults, width: 160, height: 160, time }),
		[effect, defaults],
	);

	return (
		<DraggableItem
			name={t(effect.name)}
			preview={
				// biome-ignore lint: tile is a gesture surface; the label is the accessible name
				<div
					role="button"
					tabIndex={-1}
					aria-label={t("Apply {name}", { name: t(effect.name) })}
					className="size-full cursor-pointer"
					onMouseEnter={() => setHovered(true)}
					onMouseLeave={() => setHovered(false)}
				>
					<FxThumbnail
						cacheKey={effect.type}
						buildPasses={buildPasses}
						restTime={REST_TIME[effect.type] ?? 0.3}
						loopSeconds={1.5}
						hovered={hovered}
						mode={effect.type === "blur" ? "wipe" : mode}
						photo={photo}
					/>
				</div>
			}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: EFFECT_STACK_TARGET_TYPES,
			}}
			onAddToTimeline={apply}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}

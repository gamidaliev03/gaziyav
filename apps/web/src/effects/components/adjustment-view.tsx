"use client";
import { materialGrid, TILE_LABEL, TileAddButton } from "@/components/editor/panels/assets/material-grid";
import type { MediaTime } from "@/wasm";

import { tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { registerCanceller } from "@/editor/cancel-interaction";
import { TracksSnapshotCommand } from "@/commands/timeline";
import { buildDefaultEffectInstance } from "@/effects";
import {
	COLOR_EFFECT_TYPE,
	colorComponentEnabled,
	type ColorGroup,
	isColorGroupNeutral,
	resetColorGroup,
} from "@/effects/definitions/studio/color";
import { InspectorGroup } from "@/components/editor/panels/properties/components/inspector-ui";
import { t, useT } from "@/i18n";
import { ChangedDot, type ColorEdit, ColorSlider, CurvesEditor, HslControls, WheelsControls } from "./color-controls";
import { readCubeFile } from "@/effects/luts/import-cube";
import { getLutStrip, LOOKS, lookTextureId } from "@/effects/luts/looks";
import type { ColorComponent, Effect } from "@/effects/types";
import type { ParamValues } from "@/params";
import { updateElementInSceneTracks, type SceneTracks, type TimelineElement } from "@/timeline";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { isVisualElement } from "@/timeline/element-utils";
import { buildEffectElement } from "@/timeline/element-utils";
import { cn } from "@/utils/ui";
import { generateUUID } from "@/utils/id";
import { EFFECT_TARGET_ELEMENT_TYPES, effectsRegistry, resolveEffectPasses } from "@/effects";
import { loadSavedLooks, parseKadrPreset, saveLook, type StudioLook } from "@/effects/luts/kadr-preset";
import { FxThumbnail } from "./fx-thumbnail";
import type { EffectPass, EffectTimeContext } from "@/effects/types";
import { whenScrollIdle } from "@/utils/scroll-idle-queue";
import { onMemoryPressure } from "@/platform/memory-pressure";
import { ScopesButton } from "@/colour/components/scopes-button";
import { GradingButton } from "@/colour/components/grading-button";
import { withColorEffect } from "@/effects/effect-order";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { hasColorAdjustment } from "@/effects/clip-effect-list";
import { isAdjustmentLayer } from "@/effects/targets";
import { FxSwitch } from "./fx-switch";

export type Target =
	| { kind: "clip"; trackId: string; element: TimelineElement; effect: Effect | null }
	| { kind: "layer"; trackId: string; element: TimelineElement & { params: ParamValues } };

export function tracksNow(): SceneTracks | null {
	return EditorCore.getInstance().scenes.getActiveSceneOrNull()?.tracks ?? null;
}

export function resolveTarget(): Target | null {
	const editor = EditorCore.getInstance();
	const [first] = editor.timeline.getElementsWithTracks({
		elements: editor.selection.getSelectedElements(),
	});
	if (!first) return null;
	const { track, element } = first;
	if (isAdjustmentLayer(element)) {
		return { kind: "layer", trackId: track.id, element: element as TimelineElement & { params: ParamValues } };
	}
	if (!isVisualElement(element)) return null;
	const effect = (element.effects ?? []).find((e) => e.type === COLOR_EFFECT_TYPE) ?? null;
	return { kind: "clip", trackId: track.id, element, effect };
}

export function targetParams(target: Target): ParamValues {
	const defaults = buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;
	if (target.kind === "layer") return { ...defaults, ...target.element.params };
	return { ...defaults, ...(target.effect?.params ?? {}) };
}

function colorParamPatch(element: TimelineElement, target: Target, params: ParamValues): Partial<TimelineElement> {
	if (target.kind === "layer") return { effectType: COLOR_EFFECT_TYPE, params };
	if (!isVisualElement(element)) return {};
	const effects = element.effects ?? [];
	const existing = effects.find((effect) => effect.type === COLOR_EFFECT_TYPE);
	return { effects: existing
		? effects.map((effect) => effect.id === existing.id ? { ...effect, params, enabled: true } : effect)
		: withColorEffect(effects, { ...buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }), params }) };
}

/** Returns new tracks with the target's color params replaced. */
export function withParams(tracks: SceneTracks, target: Target, params: ParamValues): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId: target.trackId,
		elementId: target.element.id,
		update: (element) => ({ ...element, ...colorParamPatch(element, target, params) }) as TimelineElement,
	});
}

/** Live update without history (during a slider drag). */
export function previewParams(target: Target, params: ParamValues) {
	const tracks = tracksNow();
	if (!tracks) return;
	EditorCore.getInstance().timeline.updateTracks(withParams(tracks, target, params));
}

/** One undo step from `before` to the current tracks. */
export function commitFrom(before: SceneTracks | null) {
	const after = tracksNow();
	if (!before || !after || before === after) return;
	EditorCore.getInstance().command.push({ command: new TracksSnapshotCommand({ before, after }) });
}

export function applyParams(target: Target, params: ParamValues) {
	const before = tracksNow();
	if (!before) return;
	EditorCore.getInstance().command.execute({
		command: new TracksSnapshotCommand({ before, after: withParams(before, target, params) }),
	});
}

/** Hold a comparison frame without writing the project or restoring a stale scene on release. */
export function holdColorPreview(before: SceneTracks, tracks: SceneTracks): () => void {
	const { timeline } = EditorCore.getInstance();
	timeline.previewTrackLayout({ before, tracks });
	const release = () => {
		unregister();
		if (timeline.getPreviewTrackLayout() === tracks) timeline.discardPreview();
	};
	const unregister = registerCanceller({ fn: release });
	return release;
}

export function withColorBypassed(tracks: SceneTracks, target: Target): SceneTracks {
	return updateElementInSceneTracks({
		tracks,
		trackId: target.trackId,
		elementId: target.element.id,
		update: (element) => {
			if (element.type === "effect" && element.effectType === COLOR_EFFECT_TYPE) {
				return { ...element, primaryEffectEnabled: false };
			}
			if (!isVisualElement(element) || !element.effects) return element;
			return { ...element, effects: element.effects.map((effect) => effect.type === COLOR_EFFECT_TYPE ? { ...effect, enabled: false } : effect) };
		},
	});
}

/** CapCut's «Custom adjustment»: a color layer at `at` (the playhead by default) that grades everything under it. */
export function addColorLayer(at?: MediaTime) {
	const editor = EditorCore.getInstance();
	if (!editor.project.getActiveOrNull()) return;
	const element = buildEffectElement({
		effectType: COLOR_EFFECT_TYPE,
		startTime: at ?? editor.playback.getCurrentTime(),
	});
	editor.timeline.insertElement({
		placement: { mode: "auto", trackType: "effect", newTrack: true },
		element: { ...element, name: "Adjustment" },
	});
}

type GroupSpec = { id: ColorGroup; title: string };
const GROUPS: GroupSpec[] = [
	{ id: "basic", title: "Basic" },
	{ id: "balance", title: "Balance" },
	{ id: "saturation", title: "Saturation and vibrance" },
	{ id: "curves", title: "Curves" },
	{ id: "hsl", title: "HSL" },
	{ id: "wheels", title: "Color wheels" },
	{ id: "look", title: "LUT and looks" },
];

const NEUTRAL = (): ParamValues => buildDefaultEffectInstance({ effectType: COLOR_EFFECT_TYPE }).params;

export function ColorControls({ target }: { target: Target }) {
	const t = useT();
	const { renderElement, previewUpdates, commit } = useElementPreview({ trackId: target.trackId, elementId: target.element.id, fallback: target.element });
	const startingParams = useRef<ParamValues | null>(null);
	const committedParams = targetParams(target);
	const params = startingParams.current
		? target.kind === "layer"
			? { ...NEUTRAL(), ...renderElement.params }
			: { ...NEUTRAL(), ...(isVisualElement(renderElement) ? renderElement.effects?.find((effect) => effect.type === COLOR_EFFECT_TYPE)?.params : undefined) }
		: committedParams;
	const latest = useRef(params);
	latest.current = params;
	const edit: ColorEdit = {
		start: () => {
			startingParams.current ??= committedParams;
		},
		preview: (patch) => {
			latest.current = { ...latest.current, ...patch };
			previewUpdates(colorParamPatch(renderElement, target, latest.current));
		},
		end: () => {
			const initial = startingParams.current;
			startingParams.current = null;
			if (!initial) return;
			if (Object.keys(initial).every((key) => initial[key] === latest.current[key])) {
				EditorCore.getInstance().timeline.discardPreview();
			} else {
				commit();
			}
		},
		apply: (patch) => applyParams(target, { ...latest.current, ...patch }),
	};
	const releaseHeld = useRef<(() => void) | null>(null);
	const holdBefore = () => {
		if (releaseHeld.current) return;
		const before = tracksNow();
		if (before) releaseHeld.current = holdColorPreview(before, withColorBypassed(before, target));
	};
	const releaseBefore = () => {
		releaseHeld.current?.();
		releaseHeld.current = null;
	};
	useEffect(() => () => releaseHeld.current?.(), []);
	const dirty = GROUPS.some((g) => !isColorGroupNeutral(g.id, params));

	const fileRef = useRef<HTMLInputElement>(null);
	const look = String(params.look ?? "none");
	const adjustmentId = target.kind === "layer"
		? isAdjustmentLayer(target.element) && target.element.effectType ? target.element.id : undefined
		: target.effect?.id;
	const canRemoveAdjustment = adjustmentId && (look === "none" || hasColorAdjustment(params, adjustmentId, target.element.animations));
	const enabled = target.kind === "layer"
		? isAdjustmentLayer(target.element) && target.element.primaryEffectEnabled !== false
		: target.effect?.enabled !== false;
	const removeColor = (scope: ColorComponent) => {
		if (!adjustmentId) return;
		EditorCore.getInstance().timeline.removeClipEffect({ trackId: target.trackId, elementId: target.element.id, effectId: adjustmentId, scope });
	};
	const toggleColor = (scope: ColorComponent) => {
		if (!adjustmentId) return;
		EditorCore.getInstance().timeline.toggleClipEffect({ trackId: target.trackId, elementId: target.element.id, effectId: adjustmentId, scope });
	};
	const presetRef = useRef<HTMLInputElement>(null);
	const [savedLooks, setSavedLooks] = useState<StudioLook[]>(() => loadSavedLooks());
	const onImportPreset = async (file: File) => {
		try {
			const look = parseKadrPreset(await file.text(), file.name.replace(/\.kadrpreset$/i, ""));
			if (look.effects.length === 0) {
				toast.error(t("“{name}” has no effects we support ({skipped}).", { name: look.name, skipped: look.skipped.join(", ") || "empty" }));
				return;
			}
			setSavedLooks(saveLook(look));
			applyLookStack(target, look);
		} catch (error) {
			toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: error instanceof Error ? error.message : t("unknown format") }));
		}
	};
	const onImport = async (file: File) => {
		try {
			const lutData = await readCubeFile(file);
			edit.apply({ look: "custom", lutData, lutName: file.name.replace(/\.cube$/i, ""), lookIntensity: 100 });
			toast.success(t("LUT “{name}” applied", { name: file.name }));
		} catch (error) {
			toast.error(t("Couldn't import {file}: {reason}", { file: file.name, reason: error instanceof Error ? error.message : t("unknown format") }));
		}
	};

	const slider = (key: string, label: string, extra?: { min?: number; max?: number; step?: number }) => (
		<ColorSlider key={key} label={t(label)} paramKey={key} params={params} edit={edit} {...extra} />
	);
	const body: Record<ColorGroup, React.ReactNode> = {
		basic: (
			<>
				{slider("exposure", "Exposure", { min: -3, max: 3, step: 0.05 })}
				{slider("contrast", "Contrast")}
				{slider("highlights", "Highlights")}
				{slider("shadows", "Shadows")}
				{slider("whites", "Whites")}
				{slider("blacks", "Blacks")}
			</>
		),
		balance: (
			<>
				{slider("temperature", "Temperature")}
				{slider("tint", "Tint")}
			</>
		),
		saturation: (
			<>
				{slider("saturation", "Saturation")}
				{slider("vibrance", "Vibrance")}
			</>
		),
		curves: <CurvesEditor params={params} edit={edit} />,
		hsl: <HslControls params={params} edit={edit} />,
		wheels: <WheelsControls params={params} edit={edit} />,
		look: (
			<div className="flex flex-col gap-2 px-4 pb-2">
				<div className="flex gap-3">
					<button type="button" className="text-primary text-xs" onClick={() => fileRef.current?.click()}>
						{t("Import .cube")}
					</button>
					<button type="button" className="text-primary text-xs" onClick={() => presetRef.current?.click()}>
						{t("Import look")}
					</button>
					<input
						ref={presetRef}
						type="file"
						accept=".kadrpreset,application/json"
						className="hidden"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) void onImportPreset(file);
						}}
					/>
					<input
						ref={fileRef}
						type="file"
						accept=".cube"
						className="hidden"
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) void onImport(file);
						}}
					/>
				</div>
				<div style={materialGrid()} data-material-grid>
					<LookTile id="none" name={t("None")} active={look === "none"} onPick={() => edit.apply({ look: "none" })} />
					{LOOKS.map((item) => (
						<LookTile key={item.id} id={item.id} name={item.name} active={look === item.id} onPick={() => edit.apply({ look: item.id })} />
					))}
					{typeof params.lutData === "string" && params.lutData && (
						<LookTile
							id="custom"
							name={String(params.lutName ?? t("Imported"))}
							active={look === "custom"}
							onPick={() => edit.apply({ look: "custom" })}
						/>
					)}
				</div>
				{savedLooks.length > 0 && (
					<>
						<h4 className="pt-1 text-xs font-medium">{t("My looks")}</h4>
						<div style={materialGrid()} data-material-grid>
							{savedLooks.map((item) => (
								<StackLookTile key={item.id} look={item} onPick={() => applyLookStack(target, item)} />
							))}
						</div>
					</>
				)}
				{/* (the applied filter's Intensity is at the top of the section, with its name — below) */}
				<div className="-mx-4">{slider("vignette", "Vignette", { min: 0, max: 100 })}</div>
			</div>
		),
	};

	return (
		<div className="flex flex-col pb-4" data-color-section>
			<div className="flex flex-wrap items-center gap-2 px-4 pb-2">
				<button
					type="button"
					data-color-before
					title={target.kind === "layer" ? t("Hold to see the picture without this layer's grading") : t("Hold to see the clip without its grading")}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						event.currentTarget.setPointerCapture(event.pointerId);
						holdBefore();
					}}
					onPointerUp={releaseBefore}
					onPointerCancel={releaseBefore}
					onLostPointerCapture={releaseBefore}
					onKeyDown={(event) => {
						if (event.key === " " || event.key === "Enter") holdBefore();
					}}
					onKeyUp={releaseBefore}
					onBlur={releaseBefore}
					className="bg-foreground/[0.07] hover:bg-foreground/[0.1] active:bg-primary/30 h-7 rounded-full px-3 text-xs font-medium"
				>
					{t("Before / after")}
				</button>
				{/* the colour scopes under the player (src/colour/scopes) */}
				<ScopesButton />
				{/* the grading window (colour/grade) on this clip or layer */}
				<GradingButton />
				<span className="min-w-0 flex-1" />
				{canRemoveAdjustment && (
					<div className="flex items-center gap-2" data-color-adjustment-controls="">
						<FxSwitch on={enabled && colorComponentEnabled(params, "adjustment")} name={t("Color adjustment")} onToggle={() => toggleColor("adjustment")} />
						<button type="button" data-color-remove className="text-muted-foreground hover:text-foreground text-xs" onClick={() => removeColor("adjustment")}>
							{t("Remove adjustment")}
						</button>
					</div>
				)}
				{dirty && (
					<button type="button" data-color-reset-all className="text-muted-foreground hover:text-foreground text-xs" onClick={() => applyParams(target, NEUTRAL())}>
						{t("Reset all")}
					</button>
				)}
			</div>
			{/* The filter on this clip, where it is edited: its name, its strength, «Remove» (the owner, 14.11: «куда
			    фильтры применяются при перетаскивании и редачатся» — it sat in the closed last group of this section). */}
			{look !== "none" && (
				<div className="pb-1" data-applied-filter={look}>
					<div className="flex items-center gap-2 px-4 pb-1">
						<FxSwitch on={enabled && colorComponentEnabled(params, "filter")} name={t("Filter")} onToggle={() => toggleColor("filter")} />
						<span className="min-w-0 flex-1 truncate text-xs font-medium">
							{t("Filter")} · {look === "custom" ? String(params.lutName ?? t("Imported")) : t(LOOKS.find((item) => item.id === look)?.name ?? look)}
						</span>
						<button type="button" data-filter-remove className="text-muted-foreground hover:text-foreground text-xs" onClick={() => removeColor("filter")}>
							{t("Remove")}
						</button>
					</div>
					{slider("lookIntensity", "Intensity", { min: 0, max: 100 })}
				</div>
			)}
			{GROUPS.map((group) => {
				const changed = !isColorGroupNeutral(group.id, params);
				return (
					<InspectorGroup
						key={group.id}
						id={`color.${group.id}`}
						title={t(group.title)}
						// the everyday sliders (exposure, contrast, highlights…) are open; the rest unfold (the owner, 14.11:
						// «где обычная цветокоррекция» — it was a closed row under the fold)
						defaultOpen={group.id === "basic"}
						trailing={
							<span className="flex items-center gap-2" data-color-group={group.id}>
								<ChangedDot on={changed} />
								{changed && (
									<button
										type="button"
										data-color-reset={group.id}
										className="text-muted-foreground hover:text-foreground text-xs"
										onClick={(event) => {
											event.stopPropagation();
											applyParams(target, resetColorGroup(group.id, latest.current));
										}}
									>
										{t("Reset")}
									</button>
								)}
							</span>
						}
					>
						{body[group.id]}
					</InspectorGroup>
				);
			})}
		</div>
	);
}

const lookThumbCache = new Map<string, string>();
const baseImages = new Map<string, Promise<ImageData | null>>();
const pendingThumbnails = new Map<string, Set<(url: string) => void>>();
onMemoryPressure(() => {
	lookThumbCache.clear();
	baseImages.clear();
});
let encodeCanvas: HTMLCanvasElement | null = null;
const LOOK_PREVIEW_PHOTO = "/effects/preview.jpg";

function loadLookPhoto(photo: string): Promise<ImageData | null> {
	const cached = baseImages.get(photo);
	if (cached) return cached;
	const pending = new Promise<ImageData | null>((resolve) => {
		const image = new Image();
		image.onload = () => {
			try {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 80;
				const ctx = canvas.getContext("2d", { willReadFrequently: true });
				const side = Math.min(image.naturalWidth, image.naturalHeight);
				ctx?.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 80, 80);
				resolve(ctx?.getImageData(0, 0, 80, 80) ?? null);
			} catch {
				resolve(null);
			}
		};
		image.onerror = () => resolve(null);
		image.src = photo;
	});
	baseImages.set(photo, pending);
	void pending.then((data) => {
		if (!data && baseImages.get(photo) === pending) baseImages.delete(photo);
	});
	return pending;
}

function encodeLookThumbnail(id: string, base: ImageData): string {
	const out = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
	const look = LOOKS.find((item) => item.id === id);
	if (look) {
		const d = out.data;
		for (let i = 0; i < d.length; i += 4) {
			const [r, g, b] = look.fn([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
			d[i] = r * 255;
			d[i + 1] = g * 255;
			d[i + 2] = b * 255;
		}
	}
	encodeCanvas ??= document.createElement("canvas");
	encodeCanvas.width = out.width;
	encodeCanvas.height = out.height;
	encodeCanvas.getContext("2d", { willReadFrequently: true })?.putImageData(out, 0, 0);
	return encodeCanvas.toDataURL("image/jpeg", 0.85);
}

function useLookThumbnail(id: string, photo: string = LOOK_PREVIEW_PHOTO): string | null {
	const key = `${photo}|${id}`;
	const [url, setUrl] = useState<string | null>(lookThumbCache.get(key) ?? null);
	useEffect(() => {
		const cached = lookThumbCache.get(key);
		setUrl(cached ?? null);
		if (cached) return;
		const subscribers = pendingThumbnails.get(key) ?? new Set<(url: string) => void>();
		subscribers.add(setUrl);
		if (!pendingThumbnails.has(key)) {
			pendingThumbnails.set(key, subscribers);
			void loadLookPhoto(photo).then((base) => {
				if (!base || !subscribers.size) {
					pendingThumbnails.delete(key);
					return;
				}
				whenScrollIdle(() => {
					pendingThumbnails.delete(key);
					if (!subscribers.size) return;
					const thumbnail = encodeLookThumbnail(id, base);
					lookThumbCache.set(key, thumbnail);
					for (const show of subscribers) show(thumbnail);
				});
			});
		}
		return () => { subscribers.delete(setUrl); };
	}, [id, key, photo]);
	return url;
}

/** The look's colour table made while the pointer rests on its tile, so applying it is only the upload. */
function warmLook(id: string) {
	if (id === "none" || id === "custom") return;
	const make = () => getLutStrip(lookTextureId(id));
	if (typeof requestIdleCallback === "function") requestIdleCallback(make, { timeout: 300 });
	else setTimeout(make, 0);
}

/** A look's name under its tile: up to two lines (the tiles are 80 px wide; «Tungsten 800 Night» was cut). */
const LOOK_LABEL = TILE_LABEL;

const WIPE_KEYFRAMES = `@keyframes studio-look-wipe { 0%, 10% { clip-path: inset(0 100% 0 0); } 45%, 60% { clip-path: inset(0 0 0 0); } 95%, 100% { clip-path: inset(0 100% 0 0); } }`;

export function LookTile({
	id,
	name,
	active,
	onPick,
	photo,
}: {
	id: string;
	name: string;
	active: boolean;
	onPick: () => void;
	/** The photo it is graded on (a theme's), else the default portrait. */
	photo?: string;
}) {
	const url = useLookThumbnail(id, photo);
	const original = useLookThumbnail("none", photo);
	const [hovered, setHovered] = useState(false);
	return (
		<div className="group relative">
			<button
				type="button"
				{...tileActivation(onPick)}
				// which look (for tests and tools; its spoken name is the aria-label below)
				data-look-tile={id}
				data-no-translate
				// Dragged onto a clip it grades that clip with this look; onto empty space it becomes a filter layer.
				draggable={id !== "none"}
				onDragStart={(event) =>
					EditorCore.getInstance().timeline.dragSource.begin({
						dataTransfer: event.dataTransfer,
						dragData: { id: `look:${id}`, type: "effect", name, effectType: COLOR_EFFECT_TYPE, targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES, params: { look: id } },
					})
				}
				onDragEnd={() => EditorCore.getInstance().timeline.dragSource.end()}
				onMouseEnter={() => {
					setHovered(true);
					warmLook(id);
				}}
				onMouseLeave={() => setHovered(false)}
				className="flex w-full min-w-0 flex-col gap-1 text-left"
				aria-label={t("Apply {name}", { name })}
				title={t("{name} — double-click to apply", { name })}
			>
				<div
					className={cn(
						"bg-accent relative aspect-square w-full overflow-hidden rounded-sm border-2",
						active ? "border-primary" : "border-transparent",
					)}
				>
					{/* idle: graded still; hover: before → after wipe (CSS only, stops on leave) */}
					{hovered && original && id !== "none" ? (
						<>
							<style>{WIPE_KEYFRAMES}</style>
							<img src={original} alt="" className="absolute inset-0 size-full object-cover" />
							{url && (
								<img
									src={url}
									alt=""
									className="absolute inset-0 size-full object-cover"
									style={{ animation: "studio-look-wipe 1.6s ease-in-out infinite" }}
								/>
							)}
						</>
					) : (
						url && <img src={url} alt="" className="size-full object-cover" />
					)}
				</div>
				<span className={LOOK_LABEL}>{name}</span>
			</button>
			<TileAddButton onAdd={onPick} label="Apply" />
		</div>
	);
}

/** Adds a saved look (an effect stack) to the selected clip — one ⌘Z. */
function applyLookStack(target: Target, look: StudioLook) {
	// a look saved from the grading window («Save as look») replaces the grade, on a clip or a layer
	if (look.effects.some((e) => e.type === GRADE_EFFECT_TYPE)) {
		void import("@/colour/grade/gallery/actions").then((m) => m.applyGradeLook(target, look));
		return;
	}
	if (target.kind !== "clip") {
		toast.info("Select a clip to apply a look stack.");
		return;
	}
	const before = tracksNow();
	if (!before) return;
	const patch = (element: TimelineElement): TimelineElement => {
		if (element.id !== target.element.id || !isVisualElement(element)) return element;
		const added = look.effects
			.filter((e) => effectsRegistry.has(e.type))
			.map((e) => ({ id: generateUUID(), type: e.type, params: { ...e.params }, enabled: true }));
		return { ...element, effects: [...(element.effects ?? []), ...added] } as TimelineElement;
	};
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === target.trackId ? ({ ...track, elements: track.elements.map(patch) } as T) : track;
	const after: SceneTracks = {
		...before,
		main: patchTrack(before.main),
		overlay: before.overlay.map((t) => patchTrack(t as never)) as SceneTracks["overlay"],
	};
	EditorCore.getInstance().command.execute({ command: new TracksSnapshotCommand({ before, after }) });
	toast.success(
		`Look "${look.name}" applied (${look.effects.length} effect${look.effects.length === 1 ? "" : "s"})` +
			(look.skipped.length ? ` · skipped: ${look.skipped.join(", ")}` : ""),
	);
}

function StackLookTile({ look, onPick }: { look: StudioLook; onPick: () => void }) {
	const [hovered, setHovered] = useState(false);
	const buildPasses = (time: EffectTimeContext): EffectPass[] =>
		look.effects
			.filter((e) => effectsRegistry.has(e.type))
			.flatMap((e) =>
				resolveEffectPasses({ definition: effectsRegistry.get(e.type), effectParams: e.params, width: 160, height: 160, time }),
			);
	return (
		<div className="group relative">
			<button
				type="button"
				{...tileActivation(onPick)}
				data-no-translate
				onMouseEnter={() => setHovered(true)}
				onMouseLeave={() => setHovered(false)}
				className="flex w-full min-w-0 flex-col gap-1 text-left"
				aria-label={t("Apply {name}", { name: look.name })}
				title={look.skipped.length ? t("{name} — double-click to apply. Not supported: {list}", { name: look.name, list: look.skipped.join(", ") }) : t("{name} — double-click to apply", { name: look.name })}
			>
				<div className="bg-accent aspect-square w-full overflow-hidden rounded-sm border-2 border-transparent">
					<FxThumbnail cacheKey={`look:${look.id}`} buildPasses={buildPasses} restTime={0.3} loopSeconds={1.5} hovered={hovered} />
				</div>
				<span className={LOOK_LABEL}>{look.name}</span>
			</button>
			<TileAddButton onAdd={onPick} label="Apply" />
		</div>
	);
}

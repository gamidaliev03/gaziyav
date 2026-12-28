"use client";

// The grading workspace («Цветокоррекция», WISHES 106 / 126): a full window over the editor laid out for grading, on
// the selected clip or adjustment layer (it follows the selection).
//   ┌ header: title · Before / after · Copy grade · Paste grade · Reset all · Grab still · Looks & LUTs …  ⋯ ⤢ × ┐
//   │ [gallery] │ viewer: the graded frame under the playhead (Graded / Original / Split / Wipe) │ scopes    │
//   │           │ transport: ‹ ▶ › timecode · clip name · modes                                  │ (a column │
//   │ clip strip: the timeline's clips and adjustment layers — a click hops there                │  that     │
//   │ node strip                                                                                 │  widens)  │
//   │ palettes: wheels + numbers | curves, hue curves, qualifier, windows, LUTs (tabs when narrow)│           │
//   └────────────────────────────────────────────────────────────────────────────────────────────┴───────────┘
// Keys: Space plays, ← / → step frames, ⌘Z undoes (the editor's own keys), D held shows the picture without the grade.
// Loaded only when opened (dock.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ScopesPanel } from "@/colour/scopes/strip";
import { useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/ui/segmented";
import { WorkspaceTransport, WorkspaceViewer } from "@/components/ui/workspace-viewer";
import { type WorkspaceTool, WorkspaceWindow, WsTextButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { addColorLayer, resolveTarget } from "@/effects/components/adjustment-view";
import { ColorSlider, CurvesEditor, HslControls, WheelsControls } from "@/effects/components/color-controls";
import { COLOR_GROUP_KEYS, type ColorGroup, isColorGroupNeutral } from "@/effects/definitions/studio/color";
import { t as tt, useT } from "@/i18n";
import { isTextEntryElement } from "@/keyboard/navigation";
import { useSoundUi } from "@/sound/ui-store";
import type { SceneTracks } from "@/timeline";
import { cn } from "@/utils/ui";
import { copyGrade, type CopiedGrade, gradeOf, pasteGrade, selectedTargets, useGradeClipboard } from "./clipboard";
import { CurveEditor } from "./components/curve-editor";
import { GradeLut } from "./components/lut";
import { NodeStrip } from "./components/node-strip";
import { Primaries } from "./components/primaries";
import { activeGradeRow, colourEdit, colourParamsAtPlayhead, discardColourPreview, firstNodeId, type GradeTarget, gradeNodes, holdOriginal, isColourAnimated } from "./edit";
import { CompareLayer, ReferencePicture, useCompare, useReference } from "./gallery/compare";
import { useKeyedNode } from "./gallery/keys";
import { PaletteKey } from "./gallery/palette-key";
import { StillsRow } from "./gallery/stills-row";
import { useCdlImport, useGalleryTools, ViewerModes } from "./gallery/toolbar";
import { type GradePalette, useGrading } from "./store";
// stages 3–5: the secondaries' palettes
import { HueCurves } from "./secondaries/hue-curves";
import { GradePlayerOverlay } from "./secondaries/overlay";
import { useSecondaries } from "./secondaries/view";
import { Qualifier } from "./secondaries/qualifier";
import { WindowsPalette } from "./secondaries/windows-palette";
import { ClipStrip } from "./workspace/clip-strip";
import { hostOf, useDisplays } from "@/displays/store";
import { useDisplayHost } from "@/displays/host";

/** Under this width of the palettes the two palette slots become one with tabs. */
const TWO_SLOTS_FROM = 900;
const MIN = { w: 900, h: 540 };
const SCOPES_MIN = 240;
/** Under the primaries in their slot: the keyframe row. */
const KEY_ROW_H = 36;

export default function GradingWindow() {
	const t = useT();
	const close = () => useGrading.getState().setOpen(false);
	const target = useEditor(() => resolveTarget(), ["selection", "timeline", "scenes"]);
	const row = useGrading((s) => s.row);
	const nodes = target ? gradeNodes(target) : [];
	const activeRow = target ? activeGradeRow(target, row) : "colour";
	const copied = useGradeClipboard((s) => s.grade);
	const cdl = useCdlImport(target);

	// one workspace at a time; the Media source player (it would take the frame keys) closes under it
	useEffect(() => {
		// (the mixer living on a second display — «Звук», src/displays — stays: it is not over the editor)
		if (useSoundUi.getState().mixerOpen && !hostOf(useDisplays.getState(), "mixer")) useSoundUi.getState().setMixerOpen(false);
		if (useSourceStore.getState().assetId) useSourceStore.getState().close();
	}, []);

	const tools = useHeaderTools(target, copied, cdl.open);
	// the scopes are on a second display («Цвет», src/displays): the controls get their column
	const scopesOut = !!useDisplayHost("scopes");
	return (
		<WorkspaceWindow
			id="grading"
			title={t("Color grading")}
			tools={tools}
			minSize={MIN}
			onClose={close}
			onEscape={() => {
				// a picker on the picture ends first
				if (useSecondaries.getState().pick) {
					useSecondaries.getState().setPick(null);
					return true;
				}
				return false;
			}}
		>
			{cdl.field}
			<div className="flex min-h-0 flex-1" data-grade-body="workspace" data-grade-target={target?.kind ?? ""} data-grade-target-name={target?.element.name ?? ""}>
				<div className="flex min-w-0 flex-1 flex-col">
					<div className="flex min-h-[160px] flex-[1_1_0]">
						{target && <StillsRow target={target} />}
						<div className="flex min-w-0 flex-1 flex-col">
							<GradeViewer target={target} />
							<WorkspaceTransport name={target?.element.name ?? null} extra={<ViewerModes />} />
						</div>
					</div>
					<ClipStrip current={target?.element.id ?? null} />
					{target ? (
						<>
							<NodeStrip target={target} nodes={nodes} row={activeRow} />
							{/* the palettes: 400 px when there is room, never under 240 (the viewer gives way first, down to 160) */}
							<div className="flex min-h-[240px] border-t" style={{ flex: "0 1 400px" }} data-grade-palettes-area="">
								<Palettes target={target} row={activeRow} />
							</div>
						</>
					) : (
						<div className="flex h-[180px] shrink-0 flex-col items-center justify-center gap-3 border-t" data-grade-empty>
							<span className="text-muted-foreground text-[13px]">{t("Select a clip or an adjustment layer to grade")}</span>
							<WsTextButton data-grade-add-layer className="bg-foreground/[0.07] hover:bg-foreground/[0.12]" onClick={() => addColorLayer()}>
								{t("Add adjustment layer")}
							</WsTextButton>
						</div>
					)}
				</div>
				{!scopesOut && <ScopesColumn />}
			</div>
			<HoldKey target={target} />
		</WorkspaceWindow>
	);
}

/** The viewer with the comparison of the moment laid in or beside it. */
function GradeViewer({ target }: { target: GradeTarget | null }) {
	const { mode, src, reference } = useReference(target);
	return (
		<WorkspaceViewer
			name="grading"
			beside={mode === "split" ? <ReferencePicture src={src} reference={reference} /> : undefined}
			overlay={(box) => <CompareLayer mode={mode} src={src} reference={reference} box={box} />}
			interaction={<GradePlayerOverlay inWorkspace />}
		/>
	);
}

/** D held: the picture without the target's grade until it is let go (Before / after). */
function HoldKey({ target }: { target: GradeTarget | null }) {
	const release = useRef<(() => void) | null>(null);
	const targetRef = useRef(target);
	targetRef.current = target;
	useEffect(() => {
		const down = (event: KeyboardEvent) => {
			if (event.code !== "KeyD" || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
			if (isTextEntryElement(document.activeElement)) return;
			const t = targetRef.current;
			if (!t) return;
			event.preventDefault();
			release.current ??= holdOriginal(t);
		};
		const up = (event: KeyboardEvent) => {
			if (event.code !== "KeyD") return;
			release.current?.();
			release.current = null;
		};
		const blur = () => {
			release.current?.();
			release.current = null;
		};
		window.addEventListener("keydown", down);
		window.addEventListener("keyup", up);
		window.addEventListener("blur", blur);
		return () => {
			window.removeEventListener("keydown", down);
			window.removeEventListener("keyup", up);
			window.removeEventListener("blur", blur);
			blur();
		};
	}, []);
	return null;
}

/** The header's tools, in the order they fold from the end into «⋯». */
function useHeaderTools(target: GradeTarget | null, copied: CopiedGrade | null, openCdl: () => void): WorkspaceTool[] {
	const t = useT();
	const release = useRef<(() => void) | null>(null);
	const hold = () => {
		if (target) release.current ??= holdOriginal(target);
	};
	const letGo = () => {
		release.current?.();
		release.current = null;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: let go once, when the workspace closes
	useEffect(() => () => letGo(), []);
	const gallery = useGalleryTools(target, openCdl);
	if (!target) return [];
	const own = gradeOf(target);
	const colour = own.color;
	const graded = own.nodes.length > 0 || (colour !== null && (Object.keys(COLOR_GROUP_KEYS) as ColorGroup[]).some((group) => !isColorGroupNeutral(group, colour)));
	const copy = () => {
		copyGrade(target);
		toast.success(tt("Grade copied"));
	};
	const paste = () => {
		const targets = selectedTargets();
		const n = pasteGrade(targets.length > 0 ? targets : [target]);
		if (n > 1) toast.success(tt("Grade pasted on {n} clips", { n }));
	};
	const reset = () => pasteGrade([target], { color: null, nodes: [] });
	const mask = () => {
		const state = useGrading.getState();
		state.setRow(state.row === "colour" ? gradeNodes(target)[0]?.id ?? firstNodeId(target) : activeGradeRow(target, state.row));
		state.setPalette("qualifier");
	};
	const tools: WorkspaceTool[] = [
		{
			id: "color-mask",
			node: <WsTextButton data-grade-color-mask onClick={mask}>{t("Color Mask")}</WsTextButton>,
			menu: <DropdownMenuItem onSelect={mask}>{t("Color Mask")}</DropdownMenuItem>,
		},
		{
			id: "before-after",
			node: (
				<WsTextButton
					data-grade-before
					className="active:bg-primary/30"
					hint={t("Hold to see the picture without the grade")}
					shortcut="D"
					onPointerDown={(event) => {
						event.currentTarget.setPointerCapture(event.pointerId);
						hold();
					}}
					onPointerUp={letGo}
					onPointerCancel={letGo}
					onLostPointerCapture={letGo}
					onKeyDown={(event) => {
						if (event.key === " " || event.key === "Enter") {
							event.stopPropagation();
							hold();
						}
					}}
					onKeyUp={letGo}
					onBlur={letGo}
				>
					{t("Before / after")}
				</WsTextButton>
			),
			menu: (
				<DropdownMenuItem data-grade-before-menu onSelect={() => useCompare.getState().set({ mode: "original", reference: "original" })}>
					{t("Show the original")}
				</DropdownMenuItem>
			),
		},
		{
			id: "copy",
			node: (
				<WsTextButton data-grade-copy onClick={copy}>
					{t("Copy grade")}
				</WsTextButton>
			),
			menu: (
				<DropdownMenuItem data-grade-copy-menu onSelect={copy}>
					{t("Copy grade")}
				</DropdownMenuItem>
			),
		},
		{
			id: "paste",
			node: (
				<WsTextButton data-grade-paste disabled={!copied} onClick={paste}>
					{t("Paste grade")}
				</WsTextButton>
			),
			menu: (
				<DropdownMenuItem data-grade-paste-menu disabled={!copied} onSelect={paste}>
					{t("Paste grade")}
				</DropdownMenuItem>
			),
		},
		...gallery,
	];
	if (graded)
		tools.push({
			id: "reset-all",
			node: (
				<WsTextButton data-grade-reset-all onClick={reset}>
					{t("Reset all")}
				</WsTextButton>
			),
			menu: (
				<>
					<DropdownMenuSeparator />
					<DropdownMenuItem data-grade-reset-all-menu onSelect={reset}>
						{t("Reset all")}
					</DropdownMenuItem>
				</>
			),
		});
	return tools;
}

/** The scopes in a column on the right; its left edge drags it wider (double-click: back to 360 px). */
function ScopesColumn() {
	const t = useT();
	const width = useGrading((s) => s.scopesW);
	const setWidth = useGrading((s) => s.setScopesW);
	const column = useRef<HTMLDivElement>(null);
	const drag = useRef<{ x: number; w: number; max: number } | null>(null);
	const [max, setMax] = useState(720);
	useLayoutEffect(() => {
		const body = column.current?.parentElement;
		if (!body) return;
		// the palettes keep at least 620 px
		const fit = () => setMax(Math.max(SCOPES_MIN, Math.min(body.clientWidth * 0.5, body.clientWidth - 620)));
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(body);
		return () => observer.disconnect();
	}, []);
	const shown = Math.round(Math.min(max, Math.max(SCOPES_MIN, width)));
	return (
		<div ref={column} className="relative flex shrink-0 flex-col border-l" style={{ width: shown }} data-grade-scopes="" data-grade-scopes-w={shown}>
			{/* biome-ignore lint/a11y/useSemanticElements: a resize edge for the pointer */}
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label={t("Drag to widen the scopes")}
				tabIndex={-1}
				data-grade-scopes-resize=""
				className="hover:bg-primary/40 absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none"
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					event.currentTarget.setPointerCapture(event.pointerId);
					drag.current = { x: event.clientX, w: shown, max };
				}}
				onPointerMove={(event) => {
					const d = drag.current;
					if (!d) return;
					setWidth(Math.min(d.max, Math.max(SCOPES_MIN, d.w + (d.x - event.clientX))));
				}}
				onPointerUp={() => {
					drag.current = null;
				}}
				onPointerCancel={() => {
					drag.current = null;
				}}
				onDoubleClick={() => setWidth(360)}
			/>
			<ScopesPanel />
		</div>
	);
}

/** The selected row's palettes: two slots side by side when there is room, else one with tabs. */
function Palettes({ target, row }: { target: GradeTarget; row: string }) {
	const area = useRef<HTMLDivElement>(null);
	const [wide, setWide] = useState(true);
	useLayoutEffect(() => {
		const el = area.current;
		if (!el) return;
		const fit = () => setWide(el.clientWidth >= TWO_SLOTS_FROM);
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return (
		<div ref={area} className="flex min-h-0 min-w-0 flex-1" data-grade-palettes={wide ? "two" : "one"}>
			{row === "colour" ? <ColourRow target={target} wide={wide} /> : <NodeRow target={target} nodeId={row} wide={wide} />}
		</div>
	);
}

type NodeTab = "wheels" | GradePalette;

function NodeRow({ target, nodeId, wide }: { target: GradeTarget; nodeId: string; wide: boolean }) {
	const t = useT();
	const before = useRef<SceneTracks | null>(null);
	const { params, edit } = useKeyedNode(target, nodeId, before);
	const palette = useGrading((s) => s.palette);
	const setPalette = useGrading((s) => s.setPalette);
	const [tab, setTab] = useState<NodeTab>(() => palette === "qualifier" ? palette : "wheels");
	useEffect(() => { if (palette === "qualifier") setTab(palette); }, [palette]);
	const tabs = (
		<Segmented<NodeTab>
			aria-label={t("Palette")}
			size="md"
			value={wide ? palette : tab}
			onValueChange={(v) => {
				if (!wide) setTab(v);
				if (v !== "wheels") setPalette(v);
			}}
			items={[
				...(wide ? [] : [{ value: "wheels" as NodeTab, label: t("Wheels") }]),
				{ value: "curves", label: t("Curves") },
				{ value: "hue", label: t("Hue curves") },
				{ value: "qualifier", label: t("Color Mask") },
				{ value: "windows", label: t("Windows") },
				{ value: "lut", label: t("LUTs") },
			]}
			itemProps={(v) => ({ "data-grade-palette": v })}
		/>
	);
	const body = (which: NodeTab) =>
		which === "wheels" ? (
			<>
				<Primaries params={params} edit={edit} reserve={KEY_ROW_H} />
				<div className="flex justify-end px-3 pb-2">
					<PaletteKey target={target} nodeId={nodeId} palette="primaries" />
				</div>
			</>
		) : which === "curves" ? (
			<CurveEditor params={params} edit={edit} />
		) : which === "hue" ? (
			<HueCurves params={params} edit={edit} />
		) : which === "qualifier" ? (
			<Qualifier target={target} nodeId={nodeId} params={params} edit={edit} />
		) : which === "windows" ? (
			<WindowsPalette params={params} edit={edit} />
		) : (
			<GradeLut params={params} edit={edit} />
		);
	if (wide) {
		return (
			<>
				<div className="scrollbar-thin min-h-0 min-w-0 flex-[1.35] overflow-y-auto border-r" data-grade-slot="wheels">
					{body("wheels")}
				</div>
				<div className="flex min-h-0 min-w-0 flex-1 flex-col" data-grade-slot={palette}>
					<div className="min-w-0 shrink-0 px-3 pt-2">{tabs}</div>
					<div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">{body(palette)}</div>
				</div>
			</>
		);
	}
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col" data-grade-slot={tab}>
			<div className="min-w-0 shrink-0 px-3 pt-2">{tabs}</div>
			<div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">{body(tab)}</div>
		</div>
	);
}

type ColourTab = "basic" | "curves" | "hsl";

/** «Clip adjust» / «Layer adjust»: the Color section's controls, large. */
function ColourRow({ target, wide }: { target: GradeTarget; wide: boolean }) {
	const t = useT();
	const before = useRef<SceneTracks | null>(null);
	useEditor((editor) => isColourAnimated(target) ? editor.playback.getCurrentTime() : -1, ["playback", "timeline", "scenes"]);
	useEditor((editor) => editor.timeline.getPreviewTracks(), ["timeline", "scenes"]);
	useEffect(() => () => discardColourPreview(before), [target.trackId, target.element.id]);
	const params = colourParamsAtPlayhead(target);
	const edit = colourEdit(target, before);
	const [tab, setTab] = useState<ColourTab>("basic");
	const [side, setSide] = useState<Exclude<ColourTab, "basic">>("curves");
	const slider = (key: string, label: string, extra?: { min?: number; max?: number; step?: number }) => (
		<ColorSlider key={key} label={t(label)} paramKey={key} params={params} edit={edit} {...extra} />
	);
	const basic = (
		<div className="flex flex-col gap-2 py-2">
			<WheelsControls params={params} edit={edit} />
			<div className="grid grid-cols-2 gap-x-2">
				{slider("exposure", "Exposure", { min: -3, max: 3, step: 0.05 })}
				{slider("contrast", "Contrast")}
				{slider("highlights", "Highlights")}
				{slider("shadows", "Shadows")}
				{slider("whites", "Whites")}
				{slider("blacks", "Blacks")}
				{slider("temperature", "Temperature")}
				{slider("tint", "Tint")}
				{slider("saturation", "Saturation")}
				{slider("vibrance", "Vibrance")}
			</div>
		</div>
	);
	const body = (which: ColourTab) =>
		which === "basic" ? (
			basic
		) : which === "curves" ? (
			<div className="py-2">
				<CurvesEditor params={params} edit={edit} />
			</div>
		) : (
			<div className="py-2">
				<HslControls params={params} edit={edit} />
			</div>
		);
	const items = (withBasic: boolean) => [
		...(withBasic ? [{ value: "basic" as ColourTab, label: t("Basic") }] : []),
		{ value: "curves" as ColourTab, label: t("Curves") },
		{ value: "hsl" as ColourTab, label: "HSL" },
	];
	if (wide) {
		return (
			<>
				<div className="scrollbar-thin min-h-0 min-w-0 flex-[1.35] overflow-y-auto border-r" data-grade-slot="basic">
					{basic}
				</div>
				<div className="flex min-h-0 min-w-0 flex-1 flex-col" data-grade-slot={side}>
					<div className="shrink-0 px-3 pt-2">
						<Segmented<ColourTab> aria-label={t("Palette")} size="md" value={side} onValueChange={(v) => setSide(v as "curves" | "hsl")} items={items(false)} itemProps={(v) => ({ "data-grade-palette": v })} />
					</div>
					<div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{body(side)}</div>
				</div>
			</>
		);
	}
	return (
		<div className={cn("flex min-h-0 min-w-0 flex-1 flex-col")} data-grade-slot={tab}>
			<div className="shrink-0 px-3 pt-2">
				<Segmented<ColourTab> aria-label={t("Palette")} size="md" value={tab} onValueChange={setTab} items={items(true)} itemProps={(v) => ({ "data-grade-palette": v })} />
			</div>
			<div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{body(tab)}</div>
		</div>
	);
}

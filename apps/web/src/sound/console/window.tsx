"use client";

// The mixer workspace (WISHES 105 / 126): a full window over the editor laid out for mixing against the picture.
//   ┌ header: title · + Bus …                                                                           ⋯ ⤢ × ┐
//   │ track strips → (they scroll sideways, never squeeze) │ bus strips │ master │ viewer + transport      │
//   │ full-height faders and meters                                              │ Loudness / Spectrum /   │
//   │                                                                            │ Phase                   │
//   │ the processor panel of the selected insert, large (the EQ with its spectrum wide)                    │
//   └──────────────────────────────────────────────────────────────────────────────────────────────────────┘
// The editor keeps its keys (Space, ←/→, ⌘Z); the workspace takes Esc. Opened by the timeline bar's mixer button, the
// loudness number and ⌘K (sound/ui-store.ts `mixerOpen`).
import { Add01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo } from "react";
import { useGrading } from "@/colour/grade/store";
import { hostOf, useDisplays } from "@/displays/store";
import { useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { WorkspaceTransport, WorkspaceViewer } from "@/components/ui/workspace-viewer";
import { type WorkspaceTool, WorkspaceWindow, WsTextButton } from "@/components/ui/workspace-window";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { LoudnessTools } from "../meter/loudness";
import { stripsOf } from "../mixer/levels";
import { useMeters } from "../mixer/mixer";
import { resolve as silencedOf } from "../solo";
import { useSoundUi } from "../ui-store";
import { ConsolePresetsButton, ConsolePresetsMenuRows, PresetSaveDialog } from "../presets/menu";
import { addBus } from "./actions";
import { MASTER_STRIP, MAX_BUSES, busOf, busesOf, findTrack, insertOf, mixOf } from "./model";
import { ProcessorPanel } from "./panels/panel";
import { PhaseScope, SpectrumScope } from "./scopes";
import { type MasterTab, useConsole } from "./store";
import { BusStrip, MasterStrip, TrackStrip } from "./strip";

/** Below this the workspace cannot hold (a 1024 × 640 app window gives it 1004 × 584). */
const MIN = { w: 860, h: 520 };
/** The strips keep this height; a shorter room scrolls them (their faders are never squeezed to nothing). */
const STRIPS_MIN_H = 440;
const SIDE_W = 340;

export default function ConsoleWindow() {
	const editor = useEditor();
	const t = useT();
	const close = () => useSoundUi.getState().setMixerOpen(false);
	const tab = useConsole((s) => s.tab);
	const setTab = useConsole((s) => s.setTab);
	const selected = useConsole((s) => s.selected);
	const select = useConsole((s) => s.select);

	const tracks = useEditor((e) => e.timeline.getPreviewTracks() ?? e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["timeline", "scenes"]);
	const own = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["timeline", "scenes"]);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const strips = useMemo(() => (tracks ? stripsOf(tracks, assets) : []), [tracks, assets]);
	const silenced = useMemo(() => (tracks ? silencedOf(tracks, tracks, []) : new Set<string>()), [tracks]);
	const buses = busesOf(own);
	const registerMeter = useMeters();

	// one workspace at a time; the Media source player (it would take the transport keys) closes under it
	useEffect(() => {
		// (on a second display — «Звук», src/displays — the mixer is beside the grading, not over it: both stay)
		if (useGrading.getState().open && !hostOf(useDisplays.getState(), "mixer")) useGrading.getState().setOpen(false);
		if (useSourceStore.getState().assetId) useSourceStore.getState().close();
	}, []);

	const insert = selected && own ? insertOf(own, selected.strip, selected.insert) : null;
	const stripName = (id: string) => {
		if (id === MASTER_STRIP) return t("Master");
		const bus = busOf(own, id);
		if (bus) return t(bus.name);
		const strip = strips.find((s) => s.trackId === id);
		return strip?.name ?? (strip?.kind === "main" ? t("Main") : t(strip?.kind === "video" ? "Video" : "Audio"));
	};

	const full = buses.length >= MAX_BUSES;
	const busItems = (
		<>
			<DropdownMenuItem data-console-add-bus-kind="group" disabled={full} onSelect={() => addBus(editor, "group")}>
				{t("Group bus")}
			</DropdownMenuItem>
			<DropdownMenuItem data-console-add-bus-kind="reverb" disabled={full} onSelect={() => addBus(editor, "reverb")}>
				{t("Reverb bus")}
			</DropdownMenuItem>
			<DropdownMenuItem data-console-add-bus-kind="delay" disabled={full} onSelect={() => addBus(editor, "delay")}>
				{t("Delay bus")}
			</DropdownMenuItem>
		</>
	);
	const tools: WorkspaceTool[] = [
		{ id: "presets", node: <ConsolePresetsButton />, menu: <ConsolePresetsMenuRows /> },
		{
			id: "add-bus",
			node: (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<WsTextButton data-console-add-bus="" disabled={full} className="flex items-center gap-1.5 pl-2">
							<HugeiconsIcon icon={Add01Icon} className="size-4" />
							{t("Bus")}
						</WsTextButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" collisionPadding={8} className="min-w-40">
						{busItems}
					</DropdownMenuContent>
				</DropdownMenu>
			),
			menu: (
				<>
					<DropdownMenuLabel className="text-muted-foreground text-[11px]">{t("Add a bus")}</DropdownMenuLabel>
					{busItems}
					<DropdownMenuSeparator />
				</>
			),
		},
	];

	return (
		<WorkspaceWindow id="mixer" title={t("Mixer")} tools={tools} minSize={MIN} onClose={close}>
			<PresetSaveDialog />
			{/* the processor panel (EQ, dynamics) runs under the strips AND the side column: the window's whole width, so an
			    EQ is wide enough to work on at any size the window allows (it was the strips' width: 392 px at 1440 × 900) */}
			<div className="flex min-h-0 flex-1 flex-col" data-console="">
			<div className="flex min-h-0 flex-1">
				<div className="flex min-w-0 flex-1 flex-col">
					<div className="scrollbar-thin flex min-h-0 flex-1 overflow-y-auto" data-console-strips-area="">
						<div className="flex min-w-0 flex-1" style={{ minHeight: STRIPS_MIN_H }}>
							<div className="scrollbar-thin flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden" data-console-strips="">
								{strips.length === 0 && <div className="text-muted-foreground flex flex-1 items-center justify-center text-[12px]">{t("No sound on the timeline yet.")}</div>}
								{strips.map((strip) => (
									<TrackStrip key={strip.trackId} strip={strip} mix={mixOf(findTrack(own, strip.trackId))} buses={buses} silenced={silenced.has(strip.trackId)} registerMeter={registerMeter} />
								))}
								{buses.length > 0 && <div className="bg-border w-px shrink-0" />}
								{buses.map((bus) => (
									<BusStrip key={bus.id} bus={bus} registerMeter={registerMeter} />
								))}
							</div>
							<div className="flex shrink-0 border-l">
								<MasterStrip registerMeter={registerMeter} />
							</div>
						</div>
					</div>
				</div>
				{/* the side column gives way in a narrow window (the app's 720 px): never under 264 px, a third of the window at most */}
				<div className="flex shrink-0 flex-col border-l" style={{ width: `clamp(264px, 34%, ${SIDE_W}px)` }} data-console-side="">
					<div className="flex h-[230px] shrink-0 flex-col">
						<WorkspaceViewer name="mixer" />
						<WorkspaceTransport />
					</div>
					<div className="shrink-0 border-t px-3 py-2">
						<Segmented<MasterTab>
							aria-label={t("Master")}
							size="md"
							value={tab}
							onValueChange={setTab}
							items={[
								{ value: "loudness", label: t("Loudness") },
								{ value: "spectrum", label: t("Spectrum") },
								{ value: "phase", label: t("Phase") },
							]}
							itemProps={(id) => ({ "data-console-tab": id })}
						/>
					</div>
					<div className={cn("scrollbar-thin min-h-0 flex-1", tab === "loudness" ? "overflow-y-auto" : "px-3 pb-3")}>
						{tab === "loudness" ? <LoudnessTools /> : tab === "spectrum" ? <SpectrumScope /> : <PhaseScope />}
					</div>
				</div>
			</div>
				{insert && selected && (
					<div className="shrink-0 border-t" style={{ height: "clamp(220px, 40%, 380px)" }} data-console-panel-area="">
							<ProcessorPanel stripId={selected.strip} stripName={stripName(selected.strip)} insert={insert} onClose={() => select(null)} />
						</div>
					)}
			</div>
		</WorkspaceWindow>
	);
}

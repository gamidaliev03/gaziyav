"use client";

// What each mode draws on its second display. The editor's own panels (player, inspector, timeline) are MOVED there —
// the very elements, with their state (the player keeps its frame, the timeline its scroll and zoom) — and come back
// when the mode ends. The mixer, the AI tool windows and the node canvas draw themselves into the display's window
// (they ask ./host.ts useDisplayHost); these surfaces only open them and show a quiet line while they are closed.
import { useEffect, useLayoutEffect, useRef } from "react";
import { openAiWindow, useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { ScopesPanel } from "@/colour/scopes/strip";
import { type PanelKey, usePanelStore } from "@/editor/panel-store";
import { useT } from "@/i18n";
import { openCanvas } from "@/nodes/components/open-canvas";
import { useNodesStore } from "@/nodes/store";
import { useSoundUi } from "@/sound/ui-store";
import { panelHost } from "./host";
import { ProgramOutput, type OutputReport } from "./program-output";
import { openPlacements, useDisplays } from "./store";
import type { DisplayFact, Placement } from "./types";

/** An editor panel's element, taken into this window while the slot is drawn. */
function PanelHere({ panel, hidden = false }: { panel: PanelKey; hidden?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const slot = ref.current;
		const host = panelHost(panel);
		if (!slot || !host) return;
		slot.appendChild(host);
		return () => {
			if (host.parentElement === slot) slot.removeChild(host);
		};
	}, [panel]);
	return <div ref={ref} className="size-full min-h-0 min-w-0" data-display-panel={panel} style={hidden ? { visibility: "hidden", pointerEvents: "none" } : undefined} />;
}

function Quiet({ line, action, onAction }: { line: string; action?: string; onAction?: () => void }) {
	return (
		<div className="text-muted-foreground absolute inset-0 flex flex-col items-center justify-center gap-3 text-[13px]" data-display-quiet="">
			<span>{line}</span>
			{action && (
				<button type="button" className="bg-foreground/[0.07] hover:bg-foreground/[0.12] text-foreground h-7 rounded-md px-3 text-[12px] font-medium" onClick={onAction}>
					{action}
				</button>
			)}
		</div>
	);
}

/** «Монтаж»: the player large and the inspector beside it (under it on an upright screen). */
function EditingSurface({ portrait }: { portrait: boolean }) {
	return (
		<div className="absolute inset-0 grid gap-[5px] p-2" style={portrait ? { gridTemplateRows: "minmax(0,1fr) minmax(280px,38%)" } : { gridTemplateColumns: "minmax(0,1fr) minmax(320px,26%)" }} data-display-surface="editing">
			<div className="min-h-0 min-w-0">
				<PanelHere panel="player" />
			</div>
			<div className="min-h-0 min-w-0">
				<PanelHere panel="details" />
			</div>
		</div>
	);
}

/** «Таймлайн»: the whole timeline; on the main screen Media and the inspector fold to the left edge. */
function TimelineSurface() {
	useEffect(() => {
		const before = usePanelStore.getState().compactFolded;
		usePanelStore.getState().setCompactFolded(true);
		return () => usePanelStore.getState().setCompactFolded(before);
	}, []);
	return (
		<div className="absolute inset-0 p-2" data-display-surface="timeline">
			<PanelHere panel="timeline" />
		</div>
	);
}

/**
 * «Монитор»: the clean picture. The player itself (its compositor) lies hidden behind it at this screen's size, so
 */
function MonitorSurface({ placement, display, report }: { placement: Placement; display: DisplayFact | null; report: (r: OutputReport) => void }) {
	const parks = useDisplays((s) => {
		const open = openPlacements(s.state);
		return !open.some((p) => p.mode === "editing" && s.windows[p.key]) && open.find((p) => p.mode === "monitor")?.key === placement.key;
	});
	const scopes = placement.settings.scopes;
	return (
		<div className="absolute inset-0 flex bg-black" data-display-surface="monitor">
			{parks && (
				<div className="absolute inset-0" aria-hidden>
					<PanelHere panel="player" hidden />
				</div>
			)}
			<div className="relative min-w-0 flex-1">
				<ProgramOutput placement={placement} display={display} settings={placement.settings} onReport={report} />
			</div>
			{scopes && (
				<div className="bg-background relative flex w-[34%] min-w-[320px] flex-col" data-display-scopes="">
					<ScopesPanel />
				</div>
			)}
		</div>
	);
}

/** «Цвет»: the picture in this screen's standard, the scopes beside it (under it on an upright screen). */
function ColorSurface({ placement, display, portrait, report }: { placement: Placement; display: DisplayFact | null; portrait: boolean; report: (r: OutputReport) => void }) {
	return (
		<div className={portrait ? "absolute inset-0 flex flex-col bg-black" : "absolute inset-0 flex bg-black"} data-display-surface="color">
			<div className="relative min-h-0 min-w-0 flex-1">
				<ProgramOutput placement={placement} display={display} settings={placement.settings} onReport={report} />
			</div>
			<div className={portrait ? "bg-background relative flex h-[36%] flex-col" : "bg-background relative flex w-[36%] min-w-[340px] flex-col"} data-display-scopes="">
				<ScopesPanel />
			</div>
		</div>
	);
}

/** «Звук»: the mixer opens here (sound/console draws itself into this window) and stays until the mode ends. */
function SoundSurface() {
	const t = useT();
	const open = useSoundUi((s) => s.mixerOpen);
	useEffect(() => {
		useSoundUi.getState().setMixerOpen(true);
		return () => useSoundUi.getState().setMixerOpen(false);
	}, []);
	return open ? null : <Quiet line={t("The mixer is closed")} action={t("Open the mixer")} onAction={() => useSoundUi.getState().setMixerOpen(true)} />;
}

const AI_KEYS: Array<[string, string]> = [
	["ai-image", "AI image"],
	["ai-video", "AI video"],
	["voice", "Voice-over"],
	["photo", "Lipsync"],
	["translator", "Translator"],
];
/** «ИИ»: the AI tools' windows open here; with none open, the tools to open. */
function AiSurface() {
	const t = useT();
	const open = useAiWindows((s) => s.open.length);
	if (open) return null;
	return (
		<div className="text-muted-foreground absolute inset-0 flex flex-col items-center justify-center gap-4 text-[13px]" data-display-surface="ai">
			<span>{t("AI tools open on this screen")}</span>
			<div className="flex flex-wrap justify-center gap-2">
				{AI_KEYS.map(([key, label]) => (
					<button key={key} type="button" className="bg-foreground/[0.07] hover:bg-foreground/[0.12] text-foreground h-8 rounded-md px-3 text-[12px] font-medium" data-display-ai-open={key} onClick={() => openAiWindow(key)}>
						{t(label)}
					</button>
				))}
			</div>
		</div>
	);
}

/** «Канвас»: the canvas opens with the project and stays (nodes/components/canvas-host.tsx draws it into this window). */
function CanvasSurface() {
	const t = useT();
	const open = useNodesStore((s) => s.open);
	useEffect(() => {
		openCanvas();
		return () => useNodesStore.getState().close();
	}, []);
	// «Back to the editor» on this screen: the canvas stays (it lives here); it comes back at once
	useEffect(() => {
		if (!open) {
			const timer = setTimeout(() => openCanvas(), 0);
			return () => clearTimeout(timer);
		}
	}, [open]);
	return open ? null : <Quiet line={t("Opening the canvas…")} />;
}

export function DisplaySurfaceView({ placement, display, report }: { placement: Placement; display: DisplayFact | null; report: (r: OutputReport) => void }) {
	const portrait = !!display?.portrait;
	switch (placement.mode) {
		case "editing":
			return <EditingSurface portrait={portrait} />;
		case "timeline":
			return <TimelineSurface />;
		case "monitor":
			return <MonitorSurface placement={placement} display={display} report={report} />;
		case "color":
			return <ColorSurface placement={placement} display={display} portrait={portrait} report={report} />;
		case "sound":
			return <SoundSurface />;
		case "ai":
			return <AiSurface />;
		case "canvas":
			return <CanvasSurface />;
		default:
			return null;
	}
}

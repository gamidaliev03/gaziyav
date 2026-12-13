"use client";

import { Activity, lazy, memo, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { invokeAction } from "@/actions";
import { onOpenCutDirector } from "@/agent/director/open";
import { canvasIsChosen } from "@/canvas/first-clip";
import { AssetsPanel } from "@/components/editor/panels/assets";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { PropertiesPanel } from "@/components/editor/panels/properties";
import { HugeiconsIcon } from "@/components/ui/icon";
import { presentPlan } from "@/demo/pending-plan";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { isTextEntryElement } from "@/keyboard/navigation";
import { usePasteMedia } from "@/media/use-paste-media";
import { applyBudgetCeilings } from "@/platform/memory-budget";
import { formatOf } from "@/preview/canvas-format";
import { PreviewPanel } from "@/preview/components";
import { PanelErrorBoundary } from "@/reliability/panel-error-boundary";
import { Timeline } from "@/timeline/components";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { attachPlayerTouch } from "../gestures/player-gestures";
import { attachTimelineTouch } from "../gestures/timeline-bridge";
import { phoneBudget } from "../memory-tier";
import { BottomBar, ICONS } from "./bottom-bar";
import { FormatSheet } from "./format-sheet";
import { MovieExport } from "./movie-export";
import { PhotosButton, usePhoneImport } from "./photos-button";
import { Sheet } from "./sheet";
import { EDIT_ACTIONS, type SheetId, TOP_ACTIONS } from "./tools";
import "./mobile.css";

const CutDirector = lazy(() => import("@/agent/director/cut-director").then(({ CutDirector }) => ({ default: CutDirector })));
const PhoneTimeline = memo(Timeline);
const Player = memo(function Player() {
	return <PreviewPanel overlayControls={[]} overlayInstances={[]} onOverlayVisibilityChange={() => {}} />;
});
const TITLES: Record<SheetId, string> = {
	media: "Media",
	director: "Auto edit",
	edit: "Edit",
	text: "Text",
	audio: "Audio",
	filters: "Effects",
	format: "Format",
};
const PANEL_TABS = { media: "media", text: "text", audio: "sounds", filters: "effects" } as const;
type Props = { tablet: boolean; projectMenu: ReactNode };

export function PhoneEditor(props: Props) {
	const id = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	useEffect(() => applyBudgetCeilings(phoneBudget()), []);
	// A new project clears the previous sheet, export file and director selection.
	return id ? <ProjectEditor key={id} {...props} /> : null;
}

function ProjectEditor({ tablet, projectMenu }: Props) {
	const t = useT();
	const editor = useEditor();
	usePasteMedia();
	const { progress, pick, picker } = usePhoneImport();
	const [sheet, setSheet] = useState<SheetId | null>(null);
	const [director, setDirector] = useState<{ ids?: readonly string[]; brief?: string } | null>(null);
	const [exportOpen, setExportOpen] = useState(false);
	const timelineRef = useRef<HTMLDivElement>(null);
	const playerRef = useRef<HTMLDivElement>(null);
	const root = useRef<HTMLDivElement>(null);
	const returnFocus = useRef<string | null>(null);
	const projectName = useEditor((e) => e.project.getActiveOrNull()?.metadata.name, ["project"]);
	const hasSelection = useEditor((e) => e.selection.getSelectedElements().length > 0, ["selection"]);
	const empty = useEditor((e) => e.timeline.getTotalDuration() <= 0, ["timeline", "scenes"]);
	const poolEmpty = useEditor((e) => e.media.getAssets().length === 0, ["media"]);
	const source = useSourceStore((s) => s.assetId);
	const [speed, setSpeed] = useState(false);

	// Open a requested edit before the empty timeline paints. On slow phones the
	// previous frame could show the import controls underneath a late sheet.
	useLayoutEffect(() => {
		const off = onOpenCutDirector((ids, brief) => {
			useSourceStore.getState().close();
			setDirector({ ids, brief });
			returnFocus.current = "[data-tool=director]";
			setSheet("director");
		});
		const project = editor.project.getActiveOrNull();
		if (project) presentPlan(project.metadata.id);
		return off;
	}, [editor]);

	useEffect(() => {
		if (!speed || sheet !== "edit") return;
		// Open the inspector first. Never fire into another project or selection.
		const id = requestAnimationFrame(() => {
			if (hasSelection) invokeAction("speed-duration");
			setSpeed(false);
		});
		return () => cancelAnimationFrame(id);
	}, [speed, sheet, hasSelection]);

	useEffect(() => {
		const tl = timelineRef.current;
		const pl = playerRef.current;
		if (!tl || !pl) return;
		const offTimeline = attachTimelineTouch(tl, {
			isSelected: (id) => editor.selection.getSelectedElements().some((item) => item.elementId === id),
			isLocked: (trackId) => !!editor.timeline.getTrackById({ trackId })?.locked,
			tick: () => navigator.vibrate?.(8),
		});
		const offPlayer = attachPlayerTouch(pl, {
			hasSelection: () => editor.selection.getSelectedElements().length > 0,
			scrub: (frames) => {
				const fps = editor.project.getActiveOrNull()?.settings.fps;
				if (!fps) return;
				if (editor.playback.getIsPlaying()) editor.playback.pause();
				const delta = Math.round((frames * TICKS_PER_SECOND * fps.denominator) / fps.numerator);
				editor.playback.seek({ time: mediaTime({ ticks: Math.max(0, editor.playback.getCurrentTime() + delta) }) });
			},
		});
		return () => {
			offTimeline();
			offPlayer();
		};
	}, [editor]);

	// Safari taps needn't focus buttons. Welcome and quick actions remount
	// after closing, so find the opener again once the layout has changed.
	useLayoutEffect(() => {
		const container = root.current;
		if (!container) return;
		if (sheet) {
			container.querySelector<HTMLElement>("[data-phone-close]")?.focus({ preventScroll: true });
		} else if (returnFocus.current) {
			container.querySelector<HTMLElement>(returnFocus.current)?.focus({ preventScroll: true });
			returnFocus.current = null;
		}
	}, [sheet]);

	// Safari's keyboard covers the layout viewport. Recheck the field after
	// the tray has resized, leaving page zoom alone.
	useEffect(() => {
		const viewport = window.visualViewport;
		const container = root.current;
		if (!viewport || !container) return;
		let frame = 0;
		const reveal = () => {
			const field = document.activeElement;
			if (!field?.closest(".gz-sheet") || !container.contains(field) || !isTextEntryElement(field)) return;
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				if (viewport.scale === 1 && document.activeElement === field) {
					field.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
				}
			});
		};
		const resize = () => {
			if (viewport.scale !== 1) return;
			container.style.setProperty("--phone-height", viewport.height + "px");
			container.style.setProperty("--phone-top", viewport.offsetTop + "px");
			// Some browsers resize both viewports. Keep these short layouts
			// stable through blur so tapping Close or Preview still lands.
			const compact = viewport.height < 300 || (viewport.height <= 520 && viewport.width <= 520);
			container.toggleAttribute("data-keyboard", compact || window.innerHeight - viewport.height > 100);
			reveal();
		};
		resize();
		container.addEventListener("focusin", reveal);
		viewport.addEventListener("resize", resize);
		viewport.addEventListener("scroll", resize);
		return () => {
			cancelAnimationFrame(frame);
			container.removeEventListener("focusin", reveal);
			viewport.removeEventListener("resize", resize);
			viewport.removeEventListener("scroll", resize);
		};
	}, []);

	const select = (next: SheetId | null, opener?: string) => {
		setSpeed(false);
		if (next) returnFocus.current = opener ?? (next === "format" ? ".gz-ratio" : `[data-tool="${next === "media" ? "import" : next}"]`);
		if (next === "director") {
			if (sheet === "media" && source) setDirector({ ids: [source] });
			else if (!director) setDirector({});
		} else if (sheet === "director") {
			// Keep only an unfinished request in this project. Hiding an active
			// job or its plan would retain a cancelled operation on return.
			const form = root.current?.querySelector("[data-cut-director]");
			const text = form?.querySelector<HTMLTextAreaElement>("[data-cut-brief]")?.value;
			if (!text?.trim() || form?.querySelector('[data-cut-action="cancel"], [role="status"]')) setDirector(null);
		}
		if (next && next in PANEL_TABS) useAssetsPanelStore.getState().setActiveTab(PANEL_TABS[next as keyof typeof PANEL_TABS]);
		if (source && next !== "media") useSourceStore.getState().close();
		setSheet(next);
	};
	const toggle = (next: SheetId) => select(next === sheet ? null : next);
	const quick = (action: (typeof EDIT_ACTIONS)[number]["action"]) => {
		if (action === "speed-duration" && sheet !== "edit") {
			select("edit", '[data-phone-action="speed-duration"], [data-tool=edit]');
			setSpeed(true);
		} else invokeAction(action);
	};
	const add = <PhotosButton pick={pick} busy={!!progress} />;
	// Undoing the first creation can remove both footage and soundtrack. Keep
	// playback controls reachable until the redo stack has been cleared.
	const canRedo = useSyncExternalStore(
		(listener) => editor.command.subscribeHistory(listener),
		() => editor.command.canRedo(),
		() => false,
	);
	const welcome = empty && poolEmpty && !sheet && !source && !canRedo;
	return (
		<div
			ref={root}
			className="gz-mobile bg-background text-foreground"
			data-editor-root=""
			data-device={tablet ? "tablet" : "phone"}
			data-sheet={sheet ?? undefined}
			data-empty={empty || undefined}
		>
			{picker}
			<header className="gz-top gz-safe-top">
				{projectMenu}
				<div className="gz-project">
					<span data-no-translate="">Gaziyav</span>
					<strong translate="no" title={projectName}>{projectName}</strong>
				</div>
				<button
					type="button"
					className="gz-hit gz-export"
					disabled={!!progress || empty}
					data-demo-export=""
					onClick={(event) => {
						event.currentTarget.focus({ preventScroll: true });
						if (source) useSourceStore.getState().close();
						editor.playback.pause();
						setExportOpen(true);
					}}
				>
					{t("Export")}
				</button>
			</header>
			{progress && (
				<div className="gz-import-progress" role="status">
					<span>{t("Adding media…")} {progress.completed + 1}/{progress.count}</span>
					<span className="truncate" translate="no">{progress.name}</span>
					<progress max={progress.count} value={progress.completed || undefined} aria-label={t("Adding media…")} />
				</div>
			)}
			<div className="gz-workspace">
				<div className="gz-viewer-stage">
					<div className="gz-player" ref={playerRef}>
						<PanelErrorBoundary name="Preview">
							<Player />
						</PanelErrorBoundary>
					</div>
					{welcome && (
						<div className="gz-welcome">
							{add}
							<p>{t("Your originals stay on this device.")}</p>
						</div>
					)}
				</div>
				<Transport empty={empty} formatActive={sheet === "format"} onFormat={() => toggle("format")} />
				<div className="gz-timeline" ref={timelineRef} inert={welcome || (!!sheet && !tablet)}>
					<PanelErrorBoundary name="Timeline">
						<PhoneTimeline />
					</PanelErrorBoundary>
				</div>
				{welcome && (
					<div className="gz-start-formats">
						<h2>{t("Choose a frame")}</h2>
						<FormatSheet />
					</div>
				)}
				{sheet && sheet !== "director" && (
					<Sheet key={sheet} title={t(TITLES[sheet])} onClose={() => select(null)}>
						<PanelErrorBoundary name={TITLES[sheet]}>
							{sheet === "format" ? (
								<FormatSheet />
							) : sheet === "edit" ? (
								<>
									{hasSelection ? <QuickActions onAction={quick} /> : (
										<button type="button" className="gz-help" onClick={() => select(null)}>{t("Tap a clip to edit it")}</button>
									)}
									<div className="min-h-0 flex-1"><PropertiesPanel /></div>
								</>
							) : (
								<>
									{sheet === "media" && add}
									<div className="min-h-0 flex-1"><AssetsPanel /></div>
								</>
							)}
						</PanelErrorBoundary>
					</Sheet>
				)}
				{director && (
					<Activity mode={sheet === "director" ? "visible" : "hidden"}>
						<Sheet title={t(TITLES.director)} onClose={() => select(null)}>
							<PanelErrorBoundary name={TITLES.director}>
								<Suspense fallback={<div className="gz-busy" role="status">{t("Opening auto edit…")}</div>}>
									<CutDirector mobile sourceIds={director.ids} initialBrief={director.brief} onDone={() => select(null)} />
								</Suspense>
							</PanelErrorBoundary>
						</Sheet>
					</Activity>
				)}
			</div>
			{hasSelection && !sheet && <QuickActions onAction={quick} />}
			<BottomBar active={sheet} onPick={toggle} />
			{exportOpen && <MovieExport onClose={() => setExportOpen(false)} />}
		</div>
	);
}

function QuickActions({ onAction }: { onAction: (id: (typeof EDIT_ACTIONS)[number]["action"]) => void }) {
	const t = useT();
	const types = useEditor((e) => e.timeline.getElementsWithTracks({ elements: e.selection.getSelectedElements() }).map(({ element }) => element.type), ["timeline", "selection", "scenes"]);
	const video = types.includes("video");
	const sound = types.includes("audio");
	return (
		<div className="gz-quick" data-phone-quick="">
			{EDIT_ACTIONS.map(({ action, label, icon }) => {
				if (!video && (action === "freeze-frame" || action === "reverse-selected")) return null;
				if (!(video || sound) && (action === "speed-duration" || action === "toggle-elements-muted-selected")) return null;
				return (
					<button key={action} type="button" className="gz-tool" aria-label={t(label)} onClick={() => onAction(action)} data-phone-action={action}>
						<HugeiconsIcon icon={ICONS[icon]} className="size-5" aria-hidden="true" />
						<span>{t(label)}</span>
					</button>
				);
			})}
		</div>
	);
}

function Transport({ empty, formatActive, onFormat }: { empty: boolean; formatActive: boolean; onFormat: () => void }) {
	const t = useT();
	const playing = useEditor((e) => e.playback.getIsPlaying(), ["playback"]);
	const settings = useEditor((e) => e.project.getActiveOrNull()?.settings, ["project"]);
	const ratio = settings && (!empty || canvasIsChosen(settings)) ? formatOf(settings.canvasSize) : null;
	return (
		<div className="gz-transport" data-phone-transport="">
			<PhoneTime />
			<div className="flex items-center justify-center">
				{TOP_ACTIONS.map(({ action, label, icon }) => {
					const play = action === "toggle-play";
					return (
						<button
							key={action}
							type="button"
							className="gz-hit"
							aria-label={t(play && playing ? "Pause" : label)}
							disabled={play && empty}
							data-phone-action={action}
							onClick={() => {
								if (useSourceStore.getState().assetId) useSourceStore.getState().close();
								invokeAction(action);
							}}
						>
							<HugeiconsIcon icon={play && playing ? ICONS.PauseIcon : ICONS[icon]} className="size-5" aria-hidden="true" />
						</button>
					);
				})}
			</div>
			<button type="button" className="gz-hit gz-ratio" aria-label={t("Format")} aria-expanded={formatActive} onClick={onFormat}>
				<HugeiconsIcon icon={ICONS.CropIcon} className="size-4" aria-hidden="true" />
				{ratio ?? (empty ? t("Auto") : null)}
			</button>
		</div>
	);
}

const clock = (seconds: number) => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

function PhoneTime() {
	const editor = useEditor();
	const t = useT();
	const slider = useRef<HTMLInputElement>(null);
	const total = useEditor((e) => e.timeline.getTotalDuration(), ["timeline", "scenes"]);
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps, ["project"]);
	const frame = fps ? Math.max(1, Math.round(TICKS_PER_SECOND * fps.denominator / fps.numerator)) : 1;
	const [seconds, setSeconds] = useState(() => Math.floor(editor.playback.getCurrentTime() / TICKS_PER_SECOND));
	useEffect(() => {
		const update = (ticks: number) => {
			if (slider.current) slider.current.value = String(ticks);
			setSeconds(Math.floor(ticks / TICKS_PER_SECOND));
		};
		update(editor.playback.getCurrentTime());
		const offUpdate = editor.playback.onUpdate(update);
		const offSeek = editor.playback.onSeek(update);
		return () => {
			offUpdate();
			offSeek();
		};
	}, [editor.playback]);
	return (
		<span data-phone-time="">
			<strong>{clock(seconds)}</strong>
			<span>{clock(Math.floor(total / TICKS_PER_SECOND))}</span>
			<input
				ref={slider}
				type="range"
				min={0}
				max={Math.max(frame, total)}
				step={frame}
				disabled={!total}
				aria-label={t("Seek through video")}
				aria-valuetext={clock(seconds)}
				onInput={(event) => {
					if (useSourceStore.getState().assetId) useSourceStore.getState().close();
					if (editor.playback.getIsPlaying()) editor.playback.pause();
					editor.playback.seek({ time: mediaTime({ ticks: event.currentTarget.valueAsNumber }) });
				}}
			/>
		</span>
	);
}

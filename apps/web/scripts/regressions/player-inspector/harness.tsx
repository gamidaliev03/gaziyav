import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { EditorCore } from "@/core";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { PropertiesPanel } from "@/components/editor/panels/properties";
import { useInspectorTab } from "@/components/editor/panels/properties/inspector-tab";
import { PreviewToolbar } from "@/preview/components/toolbar";
import { PreviewViewportProvider } from "@/preview/components/preview-viewport";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useKeybindingsListener } from "@/actions/use-keybindings";
import { tabStaysInPanelControls } from "@/keyboard/navigation";
import { setLanguage } from "@/i18n";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { MediaAsset } from "@/media/types";

const query = new URLSearchParams(location.search);
const language = query.get("lang") === "ru" ? "ru" : "en";
const scale = Number(query.get("scale") ?? 100);
document.documentElement.classList.toggle(
	"dark",
	query.get("theme") !== "light",
);
document.documentElement.dataset.gzMotion = query.get("motion") ?? "full";
document.documentElement.style.fontSize = `${(16 * scale) / 100}px`;
setLanguage(language);
const sec = (value: number) =>
	mediaTime({ ticks: Math.round(value * TICKS_PER_SECOND) });
const editor = EditorCore.getInstance();
editor.save.stop();
const scene = buildDefaultScene({
	name: "Isolated Inspector fixture",
	isMain: true,
});
editor.project.setActiveProject({
	project: {
		metadata: {
			id: "qa-player-inspector-119",
			name: "Long project name / Очень длинное название проекта",
			createdAt: new Date(0),
			updatedAt: new Date(0),
			duration: sec(0),
		},
		scenes: [scene],
		currentSceneId: scene.id,
		settings: {
			fps: { numerator: 30, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" },
		},
		version: 31,
	},
});
editor.scenes.initializeScenes({ scenes: [scene], currentSceneId: scene.id });
const trackId = editor.scenes.getActiveScene().tracks.main.id;
const mediaId = "fixture-video";
editor.media.setAssets({
	assets: [
		{
			id: mediaId,
			name: "Long clip name / Очень длинное название исходного видеоклипа.mp4",
			type: "video",
			file: new File([], "fixture.mp4", { type: "video/mp4" }),
			url: "",
			width: 1920,
			height: 1080,
			duration: sec(12),
		},
	] as MediaAsset[],
});
editor.timeline.insertElement({
	element: buildElementFromMedia({
		mediaId,
		mediaType: "video",
		name: "Long clip name / Очень длинное название исходного видеоклипа.mp4",
		duration: sec(12),
		startTime: sec(0),
	}),
	placement: { mode: "explicit", trackId },
});
const elementId = editor.scenes.getActiveScene().tracks.main.elements[0].id;
editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
editor.command.clear();
editor.save.stop();

const viewport = {
	canPan: false,
	isAtFit: true,
	isAtActualSize: false,
	isPanning: false,
	sceneHeight: 270,
	sceneLeft: 0,
	sceneTop: 0,
	sceneWidth: 480,
	viewportHeight: 270,
	zoomPercent: 100,
	canvasToOverlay: ({
		canvasX,
		canvasY,
	}: {
		canvasX: number;
		canvasY: number;
	}) => ({ x: canvasX, y: canvasY }),
	fitToScreen: () => {},
	getDisplayScale: () => ({ x: 1, y: 1 }),
	handlePanPointerDown: () => false,
	handlePanPointerMove: () => false,
	handlePanPointerUp: () => false,
	positionToOverlay: ({
		positionX,
		positionY,
	}: {
		positionX: number;
		positionY: number;
	}) => ({ x: positionX, y: positionY }),
	panByScreenDelta: () => {},
	resetPan: () => {},
	scaleZoom: () => {},
	screenPixelsToLogicalThreshold: ({
		screenPixels,
	}: {
		screenPixels: number;
	}) => ({ x: screenPixels, y: screenPixels }),
	screenToCanvas: () => null,
	setActualSize: () => {},
	setViewportPercent: () => {},
	zoomIn: () => {},
	zoomOut: () => {},
};

function Harness() {
	useKeybindingsListener();
	const [inspectorWidth, setInspectorWidth] = useState(
		Number(query.get("inspectorWidth") ?? 240),
	);
	const [playerWidth, setPlayerWidth] = useState(
		Number(query.get("playerWidth") ?? 360),
	);
	useEffect(() => {
		(window as any).__PLAYER_INSPECTOR_QA__ = {
			setInspectorWidth,
			setPlayerWidth,
			setLanguage,
			setTab: (tab: "main" | "audio" | "speed" | "color" | "effects") =>
				useInspectorTab.getState().setTab(tab),
			clearSelection: () =>
				editor.selection.setSelectedElements({ elements: [] }),
			selectClip: () =>
				editor.selection.setSelectedElements({
					elements: [{ trackId, elementId }],
				}),
			// Two synthetic clips, opacity 100% and 25%. Only called by the mixed-selection scenario.
			selectMixedOpacity: () => {
				const second = buildElementFromMedia({
					mediaId, mediaType: "video", name: "Opacity fixture B",
					duration: sec(4), startTime: sec(12),
				});
				editor.timeline.insertElement({
					element: { ...second, params: { ...second.params, opacity: 0.25 } },
					placement: { mode: "explicit", trackId },
				});
				editor.selection.setSelectedElements({
					elements: editor.scenes.getActiveScene().tracks.main.elements.map((clip) => ({
						trackId, elementId: clip.id,
					})),
				});
				editor.command.clear();
			},
			selectClipAt: (index: number) => {
				const clip = editor.scenes.getActiveScene().tracks.main.elements[index];
				if (!clip) throw new Error("Fixture clip not found");
				editor.selection.setSelectedElements({ elements: [{ trackId, elementId: clip.id }] });
			},
			maskState: () => {
				const clip = editor.scenes.getActiveScene().tracks.main.elements[0];
				const mask = clip && "masks" in clip ? clip.masks?.[0] : undefined;
				return { params: mask?.params ?? null, history: editor.command.depth(), preview: editor.timeline.isPreviewActive() };
			},
			draftState: () => ({
				previewActive: editor.timeline.isPreviewActive(),
				history: editor.command.depth(),
				active: editor.selection.getSelectedElements().map((ref) => ref.elementId),
				committed: editor.scenes.getActiveScene().tracks.main.elements.map((clip) => clip.params.opacity ?? 1),
			}),
			undo: () => editor.command.undo(),
			redo: () => editor.command.redo(),
			snapshot: () => ({
				tab: useInspectorTab.getState().tab,
				currentTime: editor.playback.getCurrentTime(),
				canvasSize: editor.project.getActive().settings.canvasSize,
				clips: editor.scenes
					.getActiveScene()
					.tracks.main.elements.map((item) => ({
						id: item.id,
						startTime: item.startTime,
						duration: item.duration,
						params: item.params,
					})),
				panelControlsOwnTab: tabStaysInPanelControls(
					new KeyboardEvent("keydown", {
						key: "Tab",
						bubbles: true,
						cancelable: true,
					}),
				),
			}),
		};
		(window as any).__ready = true;
	}, []);
	return (
		<TooltipProvider>
			<main
				data-qa-ready="inspector"
				className="flex h-screen items-start gap-3 overflow-hidden bg-background p-3"
			>
				<section
					data-qa-player=""
					className="panel flex min-w-0 shrink-0 flex-col rounded-sm border"
					style={{ width: playerWidth }}
				>
					<div className="flex min-h-48 items-center justify-center p-4 text-xs text-muted-foreground">
						Player controls fixture
					</div>
					<PreviewViewportProvider value={viewport}>
						<PreviewToolbar onToggleFullscreen={() => {}} />
					</PreviewViewportProvider>
				</section>
				<aside
					data-qa-inspector=""
					className="h-full shrink-0"
					style={{ width: inspectorWidth }}
				>
					<PropertiesPanel />
				</aside>
			</main>
		</TooltipProvider>
	);
}
createRoot(document.getElementById("root")!).render(<Harness />);

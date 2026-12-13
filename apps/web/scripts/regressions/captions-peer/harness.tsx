import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { EditorCore } from "@/core";
import {
	AddTrackCommand,
	BatchCommand,
	InsertElementCommand,
} from "@/commands";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { setLanguage } from "@/i18n";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useKeybindingsListener } from "@/actions/use-keybindings";
import { CaptionsTab } from "@/subtitles/components/captions-tab";
import { TabBar, SubTabs } from "@/components/editor/panels/assets/tabbar";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { PanelSectionTabsContext } from "@/components/editor/panels/assets/views/base-panel";
import { selectedSpeechClip, speechTargetLabel } from "@/transcribe/timeline";
import { hasMusic } from "@/subtitles/lyrics";
import type { MediaAsset } from "@/media/types";

const query = new URLSearchParams(location.search);
const language = query.get("lang") === "en" ? "en" : "ru";
const scale = Number(query.get("scale") ?? 100);
const theme = query.get("theme") ?? "dark";
const style = document.createElement("style");
style.textContent = themeCss(DEFAULT_STATE);
document.head.appendChild(style);
document.documentElement.dataset.gzTheme = DEFAULT_STATE.family;
document.documentElement.dataset.gzMaterial = "minimal";
document.documentElement.dataset.gzMotion = query.get("motion") ?? "system";
document.documentElement.classList.toggle("dark", theme === "dark");
document.documentElement.style.fontSize = `${(16 * scale) / 100}px`;
setLanguage(language);

const sec = (n: number) =>
	mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });
const editor = EditorCore.getInstance();
editor.save.stop();
const scene = buildDefaultScene({
	name: "Independent captions review",
	isMain: true,
});
editor.project.setActiveProject({
	project: {
		metadata: {
			id: "peer-captions-119",
			name: "Isolated review project",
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
const mainId = editor.scenes.getActiveScene().tracks.main.id;
const names = [
	"Интервью — первый очень длинный исходный файл.mp4",
	"Second selected speech clip with a long filename.mp4",
	"Review music track.wav",
];
editor.media.setAssets({
	assets: names.map((name, index) => ({
		id: `media-${index}`,
		name,
		type: index === 2 ? "audio" : "video",
		file: new File([], name, { type: index === 2 ? "audio/wav" : "video/mp4" }),
		url: "",
		width: 1920,
		height: 1080,
		duration: sec(12),
		hasAudio: true,
	})) as MediaAsset[],
});
for (const index of [0, 1])
	editor.timeline.insertElement({
		element: buildElementFromMedia({
			mediaId: `media-${index}`,
			mediaType: "video",
			name: names[index],
			duration: sec(6),
			startTime: sec(index * 6),
		}),
		placement: { mode: "explicit", trackId: mainId },
	});
const audio = new AddTrackCommand({ type: "audio", index: 0 });
editor.command.execute({
	command: new BatchCommand([
		audio,
		new InsertElementCommand({
			element: buildElementFromMedia({
				mediaId: "media-2",
				mediaType: "audio",
				name: names[2],
				duration: sec(12),
				startTime: sec(0),
			}),
			placement: { mode: "explicit", trackId: audio.getTrackId() },
		}),
	]),
});
const refs = editor.scenes
	.getActiveScene()
	.tracks.main.elements.map((element) => ({
		trackId: mainId,
		elementId: element.id,
	}));
editor.selection.setSelectedElements({ elements: [refs[0]] });
editor.playback.seek({ time: sec(2) });
editor.command.clear();
editor.save.stop();
useAssetsPanelStore.setState({
	activeTab: "captions",
	sections: { captions: "auto" },
});

const snapshot = () => {
	const tracks = editor.scenes.getActiveScene().tracks;
	return {
		selected: editor.selection.getSelectedElements(),
		selectedSpeech: selectedSpeechClip(editor)?.id ?? null,
		targetLabel: speechTargetLabel(editor),
		hasMusic: hasMusic(editor),
		currentTime: editor.playback.getCurrentTime(),
		ticksPerSecond: TICKS_PER_SECOND,
		main: tracks.main.elements.map((item) => ({
			id: item.id,
			name: item.name,
			startTime: item.startTime,
			duration: item.duration,
			params: item.params,
		})),
		audio: tracks.audio.map((track) => ({
			id: track.id,
			elements: track.elements.map((item) => ({
				id: item.id,
				startTime: item.startTime,
				duration: item.duration,
				params: item.params,
			})),
		})),
		text: tracks.overlay
			.filter((track) => track.type === "text")
			.map((track) => ({
				id: track.id,
				elements: track.elements.map((item) => ({
					id: item.id,
					startTime: item.startTime,
					duration: item.duration,
					params: item.params,
				})),
			})),
	};
};

function Harness() {
	useKeybindingsListener();
	useEffect(() => {
		(window as any).__PEER_CAPTIONS__ = {
			snapshot,
			refs,
			setLanguage,
			select: (index: number | "both" | "none") =>
				editor.selection.setSelectedElements({
					elements:
						index === "none" ? [] : index === "both" ? refs : [refs[index]],
				}),
			setSection: (section: string) =>
				useAssetsPanelStore.getState().setSection("captions", section),
			undo: () => editor.command.undo(),
		};
		(window as any).__ready = true;
	}, []);
	return (
		<TooltipProvider>
			<div
				data-assets-panel
				data-qa-ready="captions"
				className="panel bg-background relative flex h-screen flex-col overflow-hidden rounded-sm border"
			>
				<TabBar />
				<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
					<PanelSectionTabsContext.Provider value={<SubTabs />}>
						<div className="relative min-h-0 flex-1 overflow-hidden">
							<CaptionsTab />
						</div>
					</PanelSectionTabsContext.Provider>
				</div>
			</div>
		</TooltipProvider>
	);
}
(window as any).__PEER_BACKEND__ = {
	starts: [],
	aborts: [],
	stage: null,
	finish: null,
};
createRoot(document.getElementById("root")!).render(<Harness />);

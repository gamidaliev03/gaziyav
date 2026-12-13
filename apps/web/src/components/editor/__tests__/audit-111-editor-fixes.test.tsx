import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { setLanguage, t } from "@/i18n";
import { RU } from "@/i18n/ru";
import {
	InspectorBlock,
	InspectorGroup,
	InspectorRow,
	Split,
} from "../panels/properties/components/inspector-ui";
import { InspectorTabs } from "../panels/properties/components/inspector-tabs";
import { DetailsView } from "../panels/properties/details-view";
import { MultiParamsTab } from "../panels/properties/components/multi-params-tab";
import { PropertiesPanel } from "../panels/properties";
import { PreviewViewportProvider } from "@/preview/components/preview-viewport";
import { PreviewToolbar } from "@/preview/components/toolbar";
import { formatEmptyPreviewLabel } from "@/preview/components";
import { placeRotationHandle, ROTATION_HANDLE_RADIUS } from "@/preview/rotation-handle";
import { ROTATION_HANDLE_OFFSET } from "@/preview/element-bounds";
import { TIMELINE_TRACK_LABELS_COLUMN_WIDTH_REM } from "@/timeline/components/layout";
import { TimelineTrackContent } from "@/timeline/components/timeline-track";
import { TimelineToolbar } from "@/timeline/components/timeline-toolbar";
import { useTimelineStore } from "@/timeline/timeline-store";
import { useRateStretchTool } from "@/timeline/retime/tool";
import { TextAnimationTab } from "@/text/components/animation-tab";
import { pressTile, TileHint } from "@/effects/components/tile-selection";
import { SoundRowView } from "@/sounds/components/sound-row-view";
import { formatSoundDuration, SoundsPanel } from "@/sounds/components/library-view";
import { ReadyChains } from "@/nodes/components/ready-chains";
import { RECIPES } from "@/nodes/recipes";
import { ShareSettings } from "@/share/components/share-settings";
import { useShare } from "@/share/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AudioTrack, TextTrack, TimelineElement, TimelineTrack } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

/** Zustand v5 uses getInitialState() during renderToStaticMarkup; patch + restore cleanly for SSR assertions. */
function withServerSnapshot<T extends object, R>(store: { getInitialState: () => T }, patch: Partial<T>, run: () => R): R {
	const initial = store.getInitialState();
	const backup: Partial<T> = {};
	for (const key of Object.keys(patch) as Array<keyof T>) {
		backup[key] = initial[key];
		initial[key] = patch[key] as T[keyof T];
	}
	try {
		return run();
	} finally {
		for (const key of Object.keys(backup) as Array<keyof T>) {
			initial[key] = backup[key] as T[keyof T];
		}
	}
}

let core: typeof import("@/core");
let buildDefaultScene: typeof import("@/timeline/scenes").buildDefaultScene;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	({ buildDefaultScene } = await import("@/timeline/scenes"));
});

const readRepoFile = (relFromHere: string) =>
	readFileSync(fileURLToPath(new URL(relFromHere, import.meta.url)), "utf8");

function setupProject(opts?: {
	width?: number;
	height?: number;
	fps?: { numerator: number; denominator: number };
	elements?: Array<{ track: "main" | "text" | "audio"; element: TimelineElement }>;
}) {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	if (opts?.elements) {
		for (const item of opts.elements) {
			if (item.track === "main") {
				scene.tracks.main.elements.push(item.element as never);
			} else if (item.track === "text") {
				let track = scene.tracks.overlay.find((tr): tr is TextTrack => tr.type === "text");
				if (!track) {
					track = {
						id: "track-text-1",
						name: "Text track",
						type: "text",
						elements: [],
						hidden: false,
					} as unknown as TextTrack;
					scene.tracks.overlay.push(track);
				}
				track.elements.push(item.element as never);
			} else {
				let track: AudioTrack | undefined = scene.tracks.audio[0];
				if (!track) {
					track = {
						id: "track-audio-1",
						name: "Audio track",
						type: "audio",
						elements: [],
						muted: false,
					} as unknown as AudioTrack;
					scene.tracks.audio.push(track);
				}
				track.elements.push(item.element as never);
			}
		}
	}
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-audit-111", name: "Audit 111 Project", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: opts?.fps ?? { numerator: 30, denominator: 1 },
				canvasSize: { width: opts?.width ?? 1920, height: opts?.height ?? 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return { editor, scene };
}

function makeVideoElement(id: string): TimelineElement {
	return {
		id,
		type: "video",
		name: `${id}.mp4`,
		mediaId: `media-${id}`,
		startTime: 0 as MediaTime,
		duration: 1_000_000 as MediaTime,
		trimStart: 0 as MediaTime,
		trimEnd: 0 as MediaTime,
		params: {
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			opacity: 1,
			volume: 0,
		},
	} as unknown as TimelineElement;
}

function makeTextElement(id: string): TimelineElement {
	return {
		id,
		type: "text",
		name: "Title",
		content: "Hello",
		startTime: 0 as MediaTime,
		duration: 1_000_000 as MediaTime,
		trimStart: 0 as MediaTime,
		trimEnd: 0 as MediaTime,
		params: {
			content: "Hello",
			"transform.positionX": 0,
			"transform.positionY": 0,
			"transform.scaleX": 1,
			"transform.scaleY": 1,
			"transform.rotate": 0,
			opacity: 1,
			"anim.in": "none",
			"anim.out": "none",
			"anim.loop": "none",
		},
	} as unknown as TimelineElement;
}

function makeAudioElement(id: string): TimelineElement {
	return {
		id,
		type: "audio",
		sourceType: "library",
		sourceUrl: "/api/library/file/test",
		name: "Audio Clip",
		startTime: 0 as MediaTime,
		duration: 1_000_000 as MediaTime,
		trimStart: 0 as MediaTime,
		trimEnd: 0 as MediaTime,
		params: { volume: 0, muted: false },
	} as unknown as TimelineElement;
}

const TEST_VIEWPORT: React.ComponentProps<typeof PreviewViewportProvider>["value"] = {
	canPan: false,
	isAtFit: true,
	isAtActualSize: false,
	isPanning: false,
	sceneHeight: 300,
	sceneLeft: 10,
	sceneTop: 30,
	sceneWidth: 533,
	viewportHeight: 360,
	zoomPercent: 100,
	canvasToOverlay: ({ canvasX, canvasY }) => ({ x: canvasX, y: canvasY }),
	fitToScreen: () => {},
	getDisplayScale: () => ({ x: 1, y: 1 }),
	handlePanPointerDown: () => false,
	handlePanPointerMove: () => false,
	handlePanPointerUp: () => false,
	positionToOverlay: ({ positionX, positionY }) => ({ x: positionX, y: positionY }),
	panByScreenDelta: () => {},
	resetPan: () => {},
	scaleZoom: () => {},
	screenPixelsToLogicalThreshold: ({ screenPixels }) => ({ x: screenPixels, y: screenPixels }),
	screenToCanvas: () => null,
	setActualSize: () => {},
	setViewportPercent: () => {},
	zoomIn: () => {},
	zoomOut: () => {},
};

afterEach(() => {
	setLanguage("en");
	pressTile(null);
	useTimelineStore.getState().setTool("select");
	useRateStretchTool.setState({ on: false });
});

describe("1. DEF-01: Scale input expansion & high-scale InspectorRow stacking", () => {
	test("Split(slider) expands numeric input to full width when slider hides on narrow/150% widths and gives 5.25rem wide column for 4-digit percentages", () => {
		const html = renderToStaticMarkup(
			<Split slider>
				<div data-slider-mock="" />
				<input value="1000" readOnly />
			</Split>,
		);
		expect(html).toContain("@container/split w-full min-w-0");
		expect(html).toContain("grid-cols-[minmax(0,1fr)_5.25rem]");
		expect(html).toContain("@max-[17.5rem]/insp:flex");
		expect(html).toContain("@max-[17.5rem]/insp:[&amp;&gt;*]:w-full");
		expect(html).toContain("@max-[17.5rem]/insp:[&amp;&gt;*]:min-w-0");
		expect(html).toContain("@max-[17.5rem]/insp:[&amp;&gt;*]:flex-1");
	});

	test("InspectorRow stacks standard numeric rows at @max-[15rem]/insp, animated stepping rows at @max-[17.5rem]/insp (14.1rem..16.5rem), while inline rows remain single-line", () => {
		const scaleRow = renderToStaticMarkup(
			<InspectorRow rowId="scale" label="Scale">
				<input value="100" readOnly />
			</InspectorRow>,
		);
		expect(scaleRow).toContain("@max-[15rem]/insp:[grid-template-areas:&#x27;label_actions&#x27;_&#x27;control_control&#x27;]");
		expect(scaleRow).toContain("@max-[15rem]/insp:[grid-area:control]");
		expect(scaleRow).toContain("min-w-10");
		expect(scaleRow).not.toContain("@max-[17.5rem]/insp:[grid-area:control]");

		// Animated row with ‹ ◆ › stepping widens actions to 4.25rem -> must stack below @max-[17.5rem]/insp so Scale never spills % over ↺
		const animatedScaleRow = renderToStaticMarkup(
			<InspectorRow
				rowId="scale"
				label="Scale"
				onReset={() => {}}
				isDefault={false}
				keyframe={{
					isActive: true,
					isAnimated: true,
					isDisabled: false,
					onToggle: () => {},
					onPrev: () => {},
					onNext: () => {},
				}}
			>
				<input value="1000" readOnly />
			</InspectorRow>,
		);
		expect(animatedScaleRow).toContain("min-w-[4.25rem]");
		expect(animatedScaleRow).toContain("@max-[17.5rem]/insp:[grid-template-areas:&#x27;label_actions&#x27;_&#x27;control_control&#x27;]");
		expect(animatedScaleRow).toContain("@max-[17.5rem]/insp:[grid-area:control]");

		// Counterexample: inline boolean rows stay on one horizontal line even if keyframed
		const inlineRow = renderToStaticMarkup(
			<InspectorRow
				rowId="muted"
				label="Mute"
				inline
				keyframe={{
					isActive: true,
					isAnimated: true,
					isDisabled: false,
					onToggle: () => {},
					onPrev: () => {},
					onNext: () => {},
				}}
			>
				<input type="checkbox" readOnly />
			</InspectorRow>,
		);
		expect(inlineRow).not.toContain("@max-[15rem]/insp:[grid-area:control]");
		expect(inlineRow).not.toContain("@max-[17.5rem]/insp:[grid-area:control]");
	});
});

describe("2. DEF-02, DEF-21 part 2 & Empty Preview Format Pill", () => {
	test("PreviewToolbar sizes EditableTimecode cleanly for display AND click-to-edit without w-auto! expanding <input> over Play", () => {
		setupProject();
		const html = renderToStaticMarkup(
			<PreviewViewportProvider value={TEST_VIEWPORT}>
				<PreviewToolbar onToggleFullscreen={() => {}} />
			</PreviewViewportProvider>,
		);
		expect(html).toContain('data-player-timecode=""');
		expect(html).toContain("flex min-w-0 shrink-0 items-center");
		expect(html).not.toContain('class="flex min-w-0 items-center overflow-hidden"');
		// Must NOT pass w-auto! (which overrides <input class="w-full"> in edit mode and lets it expand to 146px over Play)
		expect(html).not.toContain("w-auto!");
		expect(html).toContain("data-[editable-timecode=display]:w-[calc(11ch+0.75rem)]!");
		expect(html).toContain("[&amp;_[data-editable-timecode=editing]]:w-[calc(11ch+0.75rem)]!");
		expect(html).toContain("[&amp;_[data-editable-timecode=editing]]:mx-0!");
		// Markup folded at 24rem (1280x800 @ 150%), Quality folded at 20rem
		expect(html).toContain("@max-[24rem]/ptb:hidden");
		expect(html).toContain("@max-[20rem]/ptb:hidden");
		expect(html).toContain('data-player-bar-overflow=""');
	});

	test("rotation handle stays above frame in compact Fit viewport (30px inset) and clamps inside viewport when zoomed in", () => {
		expect(ROTATION_HANDLE_OFFSET).toBe(18);
		// Compact 1024x600 viewport (~290px tall) with 30px vertical Fit inset: handle sits cleanly above top edge
		const compactPoint = placeRotationHandle({
			up: { x: 260, y: 30 },
			down: { x: 260, y: 260 },
			angleRad: 0,
			viewportHeight: 290,
		});
		expect(compactPoint).toEqual({ x: 260, y: 30 - ROTATION_HANDLE_OFFSET });
		expect(compactPoint.y).toBeLessThan(30);
		expect(compactPoint.y - ROTATION_HANDLE_RADIUS).toBeGreaterThanOrEqual(0);

		// Counterexample: zoomed-in clip whose top edge is off-screen above viewport (-40) clamps cleanly inside viewport
		const zoomedPoint = placeRotationHandle({
			up: { x: 260, y: -40 },
			down: { x: 260, y: 520 },
			angleRad: 0,
			viewportHeight: 300,
		});
		expect(zoomedPoint.y).toBeGreaterThanOrEqual(ROTATION_HANDLE_RADIUS);
		expect(zoomedPoint.y).toBeLessThanOrEqual(300 - ROTATION_HANDLE_RADIUS);
	});

	test("formatEmptyPreviewLabel formats standard and NTSC project specs cleanly", () => {
		expect(
			formatEmptyPreviewLabel({
				canvasSize: { width: 1920, height: 1080 },
				fps: { numerator: 30, denominator: 1 },
			}),
		).toBe("16:9 · 1920×1080 · 30 fps");
		expect(
			formatEmptyPreviewLabel({
				canvasSize: { width: 1080, height: 1920 },
				fps: { numerator: 30000, denominator: 1001 },
			}),
		).toBe("9:16 · 1080×1920 · 29.97 fps");
		expect(
			formatEmptyPreviewLabel({
				canvasSize: { width: 1080, height: 1080 },
				fps: { numerator: 24000, denominator: 1001 },
			}),
		).toBe("1:1 · 1080×1080 · 23.976 fps");

		// Contract check: empty preview pill is pointer-events-none, clamps inside narrow 9:16 frames, and has zero blur/transition over [data-preview-frame]
		const previewSrc = readRepoFile("../../../preview/components/index.tsx");
		const pillMatch = previewSrc.match(/data-preview-empty-format=""[\s\S]*?maxWidth: sceneWidth > 16 \? sceneWidth - 16 : undefined/);
		expect(pillMatch).not.toBeNull();
		const pillBlock = pillMatch?.[0] ?? "";
		expect(pillBlock).toContain("pointer-events-none");
		expect(pillBlock).toContain("max-w-[calc(100%-1rem)]");
		expect(pillBlock).toContain("truncate");
		expect(pillBlock).not.toContain("backdrop-blur");
		expect(pillBlock).not.toContain("transition");
	});
});

describe("3. DEF-03, DEF-17 & Timeline Polish", () => {
	test("track header column scales in rem (11rem) so Solo (S) and Track options (…) stay reachable at 150% UI scale", () => {
		expect(TIMELINE_TRACK_LABELS_COLUMN_WIDTH_REM).toBe(11);
		const timelineSrc = readRepoFile("../../../timeline/components/index.tsx");
		expect(timelineSrc).toContain("width: `${TIMELINE_TRACK_LABELS_COLUMN_WIDTH_REM}rem`");
		expect(timelineSrc).toContain("minWidth: `${TIMELINE_TRACK_LABELS_COLUMN_WIDTH_REM}rem`");
		expect(timelineSrc).not.toContain("width: `${TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX}px`");
	});

	test("TimelineTrackContent localizes default track names in RU aria-label, preserves custom names, layers track-select cleanly, and renders/hides empty-timeline prompt", () => {
		setupProject();
		const noop = () => {};
		const emptyMainTrack = {
			id: "track-main",
			name: "Main Track",
			type: "video",
			elements: [],
			isMain: true,
			muted: false,
			hidden: false,
		} as unknown as TimelineTrack;

		// Empty timeline in RU -> localized prompt + localized Main Track aria-label
		setLanguage("ru");
		const emptyRu = renderToStaticMarkup(
			<TimelineTrackContent
				track={emptyMainTrack}
				zoomLevel={1}
				dragView={{ kind: "idle" }}
				onResizeStart={noop}
				onElementMouseDown={noop}
				onElementClick={noop}
				selectedElementIds={new Set()}
				mediaById={new Map()}
				duplicateMarks={new Map()}
				renderWindow={null}
				isMain
				showEmptyPrompt
			/>,
		);
		expect(emptyRu).toContain('data-timeline-empty-prompt=""');
		expect(emptyRu).toContain("Перетащите видео, фото или аудио сюда — либо откройте ИИ-студию");
		expect(emptyRu).toContain("Выделить клипы на дорожке «Главная дорожка»");
		expect(emptyRu).not.toContain("Main Track");
		expect(emptyRu).toContain("sticky top-0 left-0");
		expect(emptyRu).toContain("z-index:11");
		expect(emptyRu).toContain("pointer-events-auto");

		// Text track in RU -> localized "Текстовая дорожка", zero "Text track" leak
		const populatedTextTrack = {
			id: "track-text",
			name: "Text track",
			type: "text",
			elements: [makeTextElement("txt-1")],
			hidden: false,
		} as unknown as TimelineTrack;
		const textRu = renderToStaticMarkup(
			<TimelineTrackContent
				track={populatedTextTrack}
				zoomLevel={1}
				dragView={{ kind: "idle" }}
				onResizeStart={noop}
				onElementMouseDown={noop}
				onElementClick={noop}
				selectedElementIds={new Set()}
				mediaById={new Map()}
				duplicateMarks={new Map()}
				renderWindow={null}
				showEmptyPrompt={false}
			/>,
		);
		expect(textRu).toContain("Выделить клипы на дорожке «Текстовая дорожка»");
		expect(textRu).not.toContain("Text track");
		expect(textRu).not.toContain("data-timeline-empty-prompt");

		// Counterexample: custom user-renamed track keeps its custom name verbatim
		const customTrack = {
			...populatedTextTrack,
			id: "track-custom",
			name: "Interview A",
		} as unknown as TimelineTrack;
		const customRu = renderToStaticMarkup(
			<TimelineTrackContent
				track={customTrack}
				zoomLevel={1}
				dragView={{ kind: "idle" }}
				onResizeStart={noop}
				onElementMouseDown={noop}
				onElementClick={noop}
				selectedElementIds={new Set()}
				mediaById={new Map()}
				duplicateMarks={new Map()}
				renderWindow={null}
			/>,
		);
		expect(customRu).toContain("Выделить клипы на дорожке «Interview A»");
	});

	test("ToolSelector localizes aria-label and title for all 4 tools in RU", () => {
		setupProject();
		setLanguage("ru");

		const selectHtml = withServerSnapshot(useTimelineStore, { tool: "select" }, () =>
			renderToStaticMarkup(<TimelineToolbar zoomLevel={1} minZoom={0.1} setZoomLevel={() => {}} />),
		);
		expect(selectHtml).toContain('aria-label="Инструмент выделения"');
		expect(selectHtml).not.toContain('aria-label="Select tool"');

		const splitHtml = withServerSnapshot(useTimelineStore, { tool: "split" }, () =>
			renderToStaticMarkup(<TimelineToolbar zoomLevel={1} minZoom={0.1} setZoomLevel={() => {}} />),
		);
		expect(splitHtml).toContain('aria-label="Лезвие"');
		expect(splitHtml).toContain("Лезвие: щёлкните клип, чтобы разрезать");

		const trimHtml = withServerSnapshot(useTimelineStore, { tool: "trim" }, () =>
			renderToStaticMarkup(<TimelineToolbar zoomLevel={1} minZoom={0.1} setZoomLevel={() => {}} />),
		);
		expect(trimHtml).toContain('aria-label="Подрезка"');

		const rateHtml = withServerSnapshot(useRateStretchTool, { on: true }, () =>
			renderToStaticMarkup(<TimelineToolbar zoomLevel={1} minZoom={0.1} setZoomLevel={() => {}} />),
		);
		expect(rateHtml).toContain('aria-label="Растягивание по скорости"');
	});

	test("KeyframeLanes marquee handles pointercancel, blur, pointerId filtering, and unmount teardown", () => {
		const lanesSrc = readRepoFile("../../../timeline/keyframes/lanes.tsx");
		expect(lanesSrc).toContain("marqueeCleanupRef");
		expect(lanesSrc).toContain('window.addEventListener("pointercancel", cancel, true)');
		expect(lanesSrc).toContain('window.removeEventListener("pointercancel", cancel, true)');
		expect(lanesSrc).toContain('window.addEventListener("blur", onBlur)');
		expect(lanesSrc).toContain('window.removeEventListener("blur", onBlur)');
		expect(lanesSrc).toContain("marqueeCleanupRef.current?.()");
		expect(lanesSrc).toContain("if (e.pointerId !== pointerId) return;");
	});
});

describe("4. DEF-04, DEF-18 & Inspector Consistency", () => {
	test("ICU Russian pluralization for '{n} clips selected' handles one / few / many accurately", () => {
		setLanguage("en");
		expect(t("{n} clips selected", { n: 2 })).toBe("2 clips selected");

		setLanguage("ru");
		expect(t("{n} clips selected", { n: 1 })).toBe("Выделен 1 клип");
		expect(t("{n} clips selected", { n: 2 })).toBe("Выделено 2 клипа");
		expect(t("{n} clips selected", { n: 4 })).toBe("Выделено 4 клипа");
		expect(t("{n} clips selected", { n: 5 })).toBe("Выделено 5 клипов");
		expect(t("{n} clips selected", { n: 11 })).toBe("Выделено 11 клипов");
		expect(t("{n} clips selected", { n: 21 })).toBe("Выделен 21 клип");
		expect(t("{n} clips selected", { n: 22 })).toBe("Выделено 22 клипа");
	});

	test("MultiPanel renders localized single-node heading and localized kind summary tooltip in RU", () => {
		const v1 = makeVideoElement("v1");
		const v2 = makeVideoElement("v2");
		const { editor, scene } = setupProject({
			elements: [
				{ track: "main", element: v1 },
				{ track: "main", element: v2 },
			],
		});
		editor.selection.setSelectedElements({
			elements: [
				{ trackId: scene.tracks.main.id, elementId: v1.id },
				{ trackId: scene.tracks.main.id, elementId: v2.id },
			],
		});
		setLanguage("ru");
		const html = renderToStaticMarkup(<PropertiesPanel />);
		expect(html).toContain('data-testid="multi-properties"');
		expect(html).toContain("Выделено 2 клипа");
		expect(html).toContain('title="2 видео"');
		expect(html).not.toContain("clips selected");
		expect(html).not.toContain('title="2 video"');
	});

	test("MultiParamsTab renders laconic empty-state card instead of null when selected clips share no common parameters", () => {
		setupProject();
		const textEl = makeTextElement("txt-a");
		const audioEl = makeAudioElement("aud-a");

		setLanguage("en");
		const enHtml = renderToStaticMarkup(
			<MultiParamsTab
				items={[
					{ trackId: "t1", element: textEl },
					{ trackId: "t2", element: audioEl },
				]}
			/>,
		);
		expect(enHtml).toContain('data-multi-empty=""');
		expect(enHtml).toContain("Selected clips have no common parameters");

		setLanguage("ru");
		const ruHtml = renderToStaticMarkup(
			<MultiParamsTab
				items={[
					{ trackId: "t1", element: textEl },
					{ trackId: "t2", element: audioEl },
				]}
			/>,
		);
		expect(ruHtml).toContain('data-multi-empty=""');
		expect(ruHtml).toContain("У выделенных клипов нет общих параметров");
	});

	test("DEF-18: Inspector TabStrip stays on a single horizontal rail (no flex-wrap) and uses light-theme-visible borders", () => {
		const propsIndex = readRepoFile("../panels/properties/index.tsx");
		const inspUi = readRepoFile("../panels/properties/components/inspector-ui.tsx");

		const tabs = renderToStaticMarkup(
			<InspectorTabs blocks={[{ id: "main", title: "Video" }, { id: "audio", title: "Audio" }]}
				active="audio" panelId="clip-controls" onTabChange={() => {}} />,
		);
		expect(tabs).toContain('role="tablist"');
		expect(tabs).toContain('aria-orientation="horizontal"');
		expect(tabs.match(/aria-selected="true"/g)).toHaveLength(1);
		expect(tabs).toContain("flex-nowrap");
		expect(tabs).toContain("overflow-x-auto");
		expect(tabs).toContain("scrollbar-hidden");
		expect(tabs).not.toContain("flex-wrap");
		expect(tabs).not.toContain("border-white/[.07]");
		expect(tabs).toContain("border-border");
		expect(propsIndex).toContain('t("Transition")');

		expect(inspUi).not.toContain("border-white/[.07]");
		expect(inspUi).not.toContain("border-white/[.05]");

		const groupHtml = renderToStaticMarkup(
			<InspectorGroup id="g1" title="Transform">
				<InspectorGroup id="g2" title="Inner">
					<div>body</div>
				</InspectorGroup>
			</InspectorGroup>,
		);
		expect(groupHtml).toContain("border-border/70");
		expect(groupHtml).toContain("border-foreground/[0.08]");

		const blockHtml = renderToStaticMarkup(
			<InspectorBlock id="b1" title="Video">
				<div>content</div>
			</InspectorBlock>,
		);
		expect(blockHtml).toContain("border-border/70");
	});

	test("DetailsView unifies tab strip pill styling with focus-visible ring and clarifies Floating-point in RU", () => {
		setupProject({
			elements: [{ track: "main", element: makeVideoElement("v-details") }],
		});
		setLanguage("ru");
		const html = renderToStaticMarkup(
			<TooltipProvider>
				<DetailsView />
			</TooltipProvider>,
		);
		expect(html).toContain("focus-visible:ring-2");
		expect(html).toContain("bg-[var(--gz-accent-soft)]");
		expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
		expect(html.match(/data-inspector-tab-indicator=/g)).toHaveLength(1);
		expect(html).toContain("32-бит цвет");
		expect(html).not.toContain("С плавающей точкой");
		expect(RU["Floating-point"]).toBe("32-бит цвет");
	});
});

describe("5. DEF-05: Russian Text Animation Preset Chips & Duration Row", () => {
	test("TextAnimationTab raises 2-column breakpoint to 23rem, truncates labels with localized title tooltips, and never clips 'Длительность' into the Duration slider", () => {
		setupProject();
		setLanguage("ru");
		const animatedText = {
			...makeTextElement("txt-anim"),
			params: {
				...makeTextElement("txt-anim").params,
				"anim.in": "fade",
				"anim.inDuration": 0.5,
			},
		} as unknown as TimelineElement;
		const html = renderToStaticMarkup(
			<TextAnimationTab element={animatedText} trackId="track-text-1" />,
		);
		expect(html).toContain("@max-[23rem]/insp:grid-cols-2");
		expect(html).not.toContain("@max-[17.5rem]/insp:grid-cols-2");
		expect(html).toContain("block min-w-0 max-w-full truncate");
		expect(html).toContain('title="Плавный подъём"');
		expect(html).toContain('title="Печатная машинка"');
		expect(html).toContain('title="Буквы с пружиной"');
		expect(html).toContain('title="Сдвиг вправо"');
		expect(html).toContain('title="Из-под маски"');
		// Duration row: no fixed w-14 crushing "Длительность", responsive stack below 16rem, localized slider aria-label
		expect(html).toContain('data-anim-duration="true"');
		expect(html).not.toContain("w-14");
		expect(html).toContain("grid-cols-[auto_minmax(0,1fr)_auto]");
		expect(html).toContain("@max-[16rem]/insp:col-span-2");
		expect(html).toContain('aria-label="Длительность появления"');
		expect(html).not.toContain('aria-label="In duration"');
		expect(html).toContain("0.5 с");
		expect(RU["Combo duration"]).toBe("Длительность комбо");
	});
});

describe("6. DEF-06: Effects Double-Click Hint Clearance", () => {
	test("TileHint uses shrink-0 and pb-3 clearance, and EffectsView wraps FxBrowser in min-h-0 flex-1", () => {
		pressTile({ style: { boxShadow: "" } });
		const html = renderToStaticMarkup(
			<TileHint hint="Double-click to add at the playhead, or drag onto the timeline" />,
		);
		expect(html).toContain("shrink-0");
		expect(html).toContain("pb-3");

		const effectsViewSrc = readRepoFile("../../../effects/components/assets-view.tsx");
		expect(effectsViewSrc).toContain('contentClassName="flex min-h-full flex-col"');
		expect(effectsViewSrc).toContain('<div className="min-h-0 flex-1">');
	});
});

describe("7. DEF-10 & DEF-15: Audio Mine Empty State & SFX Duration Localization", () => {
	test("Mine tab renders visible studio empty-state card in EN and RU instead of a lone star icon", () => {
		setupProject();
		setLanguage("en");
		const enHtml = renderToStaticMarkup(<SoundsPanel section="mine" />);
		expect(enHtml).toContain('data-sounds-mine-empty=""');
		expect(enHtml).toContain("No saved sounds yet");
		expect(enHtml).toContain("Star any track or add a sound to the timeline to see it here");

		setLanguage("ru");
		const ruHtml = renderToStaticMarkup(<SoundsPanel section="mine" />);
		expect(ruHtml).toContain('data-sounds-mine-empty=""');
		expect(ruHtml).toContain("Сохранённых звуков пока нет");
		expect(ruHtml).toContain("Отметьте трек звёздочкой или добавьте звук на таймлайн, чтобы он появился здесь");
	});

	test("SoundRowView puts data-no-translate on title only (not parent/sub) and formatSoundDuration localizes 's' to 'с' in RU", () => {
		setLanguage("en");
		expect(formatSoundDuration(0.5, t)).toBe("0.5 s");
		expect(formatSoundDuration(125, t)).toBe("2:05");

		setLanguage("ru");
		expect(formatSoundDuration(0.5, t)).toBe("0.5 с");
		expect(formatSoundDuration(125, t)).toBe("2:05");

		const rowHtml = renderToStaticMarkup(
			<SoundRowView
				name="Whoosh Soft"
				sub={<span>{formatSoundDuration(0.5, t)}</span>}
				playing={false}
				onPlay={() => {}}
				playLabel="Preview"
				peaks={null}
			/>,
		);
		expect(rowHtml).toMatch(/<div class="min-w-\[6rem\] flex-\[1\.6\] basis-0"><div class="truncate text-xs[^"]*" data-sound-row-name="true" data-no-translate="true">Whoosh Soft<\/div>/);
		expect(rowHtml).not.toMatch(/<div class="min-w-\[6rem\][^>]*data-no-translate/);
		expect(rowHtml).not.toMatch(/data-sound-row-sub="true"[^>]*data-no-translate/);
		expect(rowHtml).toContain("0.5 с");
	});
});

describe("8. StrictMode Object URLs, Lipsync Preflight Gate, ReadyChains & Share Settings", () => {
	test("tile-media, media-clip-tools, post-dialog, and compare allocate & revoke object URLs strictly inside useEffect (zero useMemo/setState-updater leaks)", () => {
		const tileMedia = readRepoFile("../panels/assets/source/tile-media.tsx");
		const mediaClipTools = readRepoFile("../../../generate/components/media-clip-tools.tsx");
		const postDialog = readRepoFile("../../../share/components/post-dialog.tsx");
		const compare = readRepoFile("../../../colour/grade/gallery/compare.tsx");

		for (const [name, src] of [
			["tile-media.tsx", tileMedia],
			["media-clip-tools.tsx", mediaClipTools],
			["post-dialog.tsx", postDialog],
			["compare.tsx", compare],
		] as const) {
			expect(src, `${name} must not allocate object URLs inside useMemo`).not.toMatch(/useMemo\([^)]*createObjectURL/);
			expect(src, `${name} must not allocate/revoke object URLs inside setState updater`).not.toMatch(/set\w+\(\s*\([^)]*\)\s*=>\s*\{[\s\S]{0,160}(?:createObjectURL|revokeObjectURL)/);
			expect(src, `${name} must allocate & revoke inside useEffect`).toContain("URL.createObjectURL(");
			expect(src, `${name} must revoke object URLs`).toContain("URL.revokeObjectURL(");
		}
	});

	test("Lipsync view skips /api/studio/preflight when text is empty, draft.speech is absent, and ladderOpen is false", () => {
		const lipsyncSrc = readRepoFile("../../../studio/components/lipsync-view.tsx");
		expect(lipsyncSrc).toContain("const hasPreflightInput = Boolean(text.trim() || draft.speech || ladderOpen);");
		expect(lipsyncSrc).toContain("!hasPreflightInput");
		// Verify ladderOpen is declared BEFORE hasPreflightInput so there is no TDZ error
		const ladderDecl = lipsyncSrc.indexOf("const [ladderOpen, setLadderOpen] = useState(false);");
		const inputDecl = lipsyncSrc.indexOf("const hasPreflightInput = Boolean(");
		expect(ladderDecl).toBeGreaterThan(0);
		expect(ladderDecl).toBeLessThan(inputDecl);
	});

	test("ReadyChains places arrow icons AFTER step i (never leading line 2), puts step count in title row, and keeps valid HTML5 inside buttons", () => {
		setLanguage("ru");
		const html = renderToStaticMarkup(
			<ReactFlowProvider>
				<ReadyChains />
			</ReactFlowProvider>,
		);
		const recipeButtons = html.match(/<button[^>]*data-canvas-recipe="[^"]+"[\s\S]*?<\/button>/g) ?? [];
		expect(recipeButtons).toHaveLength(RECIPES.length);

		for (let rIdx = 0; rIdx < RECIPES.length; rIdx++) {
			const btn = recipeButtons[rIdx]!;
			const recipe = RECIPES[rIdx]!;
			// Valid HTML5: no <div> inside <button>
			expect(btn).not.toContain("<div");
			// Step count badge exists cleanly in the title block after the steps row
			const stepsEnd = btn.indexOf("data-canvas-recipe-steps");
			const countPos = btn.indexOf("data-canvas-recipe-count");
			expect(stepsEnd).toBeGreaterThan(-1);
			expect(countPos).toBeGreaterThan(stepsEnd);
			// Every step span puts pill FIRST and arrow AFTER (only for i < len - 1)
			const stepMatches = [...btn.matchAll(/data-canvas-recipe-step="(\d+)"[^>]*>([\s\S]*?)<\/span>(?=<span[^>]*data-canvas-recipe-step|<\/span>)/g)];
			expect(stepMatches.length).toBeGreaterThan(0);
			// Last step must NOT have a trailing arrow icon after its pill
			const lastStepAttr = `data-canvas-recipe-step="${recipe.nodes.length - 1}"`;
			const lastStepStart = btn.indexOf(lastStepAttr);
			const nextBlock = btn.indexOf("data-canvas-recipe-count", lastStepStart);
			const lastStepSection = btn.slice(lastStepStart, nextBlock);
			// Only 1 SVG icon (the kind icon inside the pill), NOT 2 (no trailing arrow)
			expect(lastStepSection.match(/<svg/g)?.length).toBe(1);
		}
	});

	test("ShareSettings includes period after Late portal link and uses Russian 'API-ключи'", () => {
		const mockShareState = {
			late: { key: false, hint: "", accounts: [] },
		} as unknown as ReturnType<typeof useShare.getState>["state"];
		withServerSnapshot(useShare, { state: mockShareState }, () => {
			setLanguage("en");
			const enHtml = renderToStaticMarkup(<ShareSettings />);
			expect(enHtml).toContain("Open Late&#x27;s dashboard</button>. It is stored encrypted");

			setLanguage("ru");
			const ruHtml = renderToStaticMarkup(<ShareSettings />);
			expect(ruHtml).toContain("Ключ берётся в кабинете Late → API-ключи.");
			expect(ruHtml).toContain("Открыть кабинет Late</button>. Он хранится");
			expect(ruHtml).not.toContain("API keys");
		});
	});
});

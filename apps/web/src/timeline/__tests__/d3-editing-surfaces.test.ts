import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { setLanguage } from "@/i18n";
import { MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
import { MaterialsLayout, type NavItem } from "@/components/editor/panels/assets/materials-nav";
import { ToolHub, ToolRow } from "@/components/editor/panels/assets/ai-hub";
import { AI_TOOLS } from "@/components/editor/panels/assets/capcut-tabs";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { PropertiesPanel } from "@/components/editor/panels/properties";
import { InspectorGroup, InspectorMore, InspectorBlock } from "@/components/editor/panels/properties/components/inspector-ui";
import { DetailsView } from "@/components/editor/panels/properties/details-view";
import { PreviewViewportProvider } from "@/preview/components/preview-viewport";
import { PreviewToolbar } from "@/preview/components/toolbar";
import { DropGhost, MoveLanding } from "@/timeline/components/drop-ghost";
import { TimelineTrackContent } from "@/timeline/components/timeline-track";
import { TimelineTick } from "@/timeline/components/timeline-tick";
import { TimelineToolbar } from "@/timeline/components/timeline-toolbar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useInspectorTab } from "@/components/editor/panels/properties/inspector-tab";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
import type { TimelineElement, TimelineTrack } from "@/timeline/types";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

const WEB_SRC = join(import.meta.dir, "../..");
const WEB_ROOT = join(WEB_SRC, "..");
const readSrc = (rel: string) => readFileSync(join(WEB_SRC, rel), "utf8");

let core: typeof import("@/core");
let buildDefaultScene: typeof import("@/timeline/scenes").buildDefaultScene;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	({ buildDefaultScene } = await import("@/timeline/scenes"));
});

function setupProject(elements: TimelineElement[] = []) {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	for (const element of elements) {
		scene.tracks.main.elements.push(element as never);
	}
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p-d3-test", name: "D3 Editing Craft", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return { editor, scene };
}

function makeVideoClip(id: string, startTicks: number, durationTicks: number): TimelineElement {
	return {
		id,
		type: "video",
		name: `${id}.mp4`,
		mediaId: `media-${id}`,
		startTime: startTicks as MediaTime,
		duration: durationTicks as MediaTime,
		trimStart: 0 as MediaTime,
		trimEnd: 0 as MediaTime,
		sourceDuration: 10_000_000 as MediaTime,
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

function makeViewport(overrides?: Partial<React.ComponentProps<typeof PreviewViewportProvider>["value"]>): React.ComponentProps<typeof PreviewViewportProvider>["value"] {
	return {
		canPan: false,
		isAtFit: true,
		isAtActualSize: false,
		isPanning: false,
		sceneHeight: 360,
		sceneLeft: 10,
		sceneTop: 30,
		sceneWidth: 640,
		viewportHeight: 420,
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
		...overrides,
	};
}

const origSections = { ...useAssetsPanelStore.getInitialState().sections };

afterEach(() => {
	setLanguage("en");
	useSourceStore.setState({ assetId: null, playing: false });
	useAssetsPanelStore.getInitialState().sections = { ...origSections };
	useAssetsPanelStore.setState({ sections: { ...origSections } });
});

describe("D3-1: Zero-overhead precision contract on Timeline tracks & Preview stage", () => {
	test("zero transitions, blurs, shadows, boxShadow, ring shadows, or gradients inside [data-timeline-tracks-scroll] components", () => {
		const trackFiles = [
			"timeline/components/timeline-element.tsx",
			"timeline/components/timeline-track.tsx",
			"timeline/components/drop-ghost.tsx",
			"timeline/components/drag-line.tsx",
			"timeline/components/snap-indicator.tsx",
			"timeline/components/audio-volume-line.tsx",
			"timeline/components/timeline-playhead.tsx",
		];

		for (const rel of trackFiles) {
			const src = readSrc(rel);
			// Strip comments and portal tooltips (which render into document.body outside [data-timeline-tracks-scroll])
			const bodyOnly = src
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/\/\/[^\n]*/g, "")
				.replace(/createPortal\([\s\S]*?document\.body,?\s*\)/g, "");
			expect({
				file: rel,
				hasCssTransition: /\btransition-(?:all|colors|opacity|shadow|transform|none|\[)|\btransition\s*:/.test(bodyOnly),
			}).toEqual({
				file: rel,
				hasCssTransition: false,
			});
			expect({ file: rel, hasBackdropBlur: /backdrop-blur/.test(bodyOnly) }).toEqual({
				file: rel,
				hasBackdropBlur: false,
			});
			expect({ file: rel, hasGradient: /bg-gradient/.test(bodyOnly) }).toEqual({
				file: rel,
				hasGradient: false,
			});
			expect({ file: rel, hasShadow: /\bshadow-(?:xs|sm|md|lg|xl|2xl|\[)|\bboxShadow\b|\bring-[1248]\b/.test(bodyOnly) }).toEqual({
				file: rel,
				hasShadow: false,
			});
		}

		// Fade handles (excluding its createPortal tooltip rendered on document.body) must also be zero-transition & zero-shadow
		const fadeSrc = readSrc("timeline/components/fade-handles.tsx")
			.replace(/createPortal\([\s\S]*?document\.body,?\s*\)/g, "");
		expect(fadeSrc).not.toMatch(/\btransition-|\bshadow-/);

		// TimelineTrackRows wrapper inside [data-timeline-tracks-scroll] must have zero transition-colors
		const timelineIndex = readSrc("timeline/components/index.tsx");
		const rowMatch = timelineIndex.match(/data-timeline-track-row=\{track\.id\}[\s\S]{0,160}/);
		expect(rowMatch).not.toBeNull();
		expect(rowMatch?.[0]).not.toContain("transition");
	});

	test("[data-preview-frame] and [data-source-media] stay strictly opaque matte with zero blur/transition/shadow over video, preserving 1.0.114 fixes", () => {
		const previewSrc = readSrc("preview/components/index.tsx");
		const frameBlock = previewSrc.match(/data-preview-frame=""[\s\S]{0,260}/)?.[0] ?? "";
		expect(frameBlock).toContain('data-preview-frame=""');
		expect(frameBlock).not.toMatch(/backdrop-blur|transition|shadow-|animation/);
		expect(previewSrc).not.toContain("backdrop-blur");

		const sourceSrc = readSrc("components/editor/panels/assets/source/source-monitor.tsx");
		const sourceStoreSrc = readSrc("components/editor/panels/assets/source/source-store.ts");
		const timelineIndexSrc = readSrc("timeline/components/index.tsx");
		const cropSrc = readSrc("timeline/components/crop-dialog.tsx");
		const pasteSrc = readSrc("timeline/components/paste-over-preview.tsx");

		expect(sourceSrc).toContain("bg-[var(--gz-stage)]");
		expect(sourceSrc).not.toContain("backdrop-blur");
		// ChatGPT 1.0.114 fixes preserved 100%
		expect(sourceSrc).toContain("closest?.('section[data-timeline-panel]')");
		expect(sourceStoreSrc).toContain("closest('section[data-timeline-panel]')");
		expect(timelineIndexSrc).toContain('data-timeline-panel=""');
		expect(cropSrc).toContain('data-dialog-confirm=""');
		expect(pasteSrc).toContain("isKeyboardOverlayOpen()");
	});
});

describe("D3-2: Distinct Selected vs Hover vs Keyboard :focus-visible states on Timeline clips & Media tiles", () => {
	test("TimelineElement and LiteClip render distinct structural cues for Selected vs Hover vs Keyboard Focus with zero transitions/shadows", () => {
		const wideClip = makeVideoClip("clip-wide", 0, 4 * TICKS_PER_SECOND);
		const narrowClip = makeVideoClip("clip-narrow", 5 * TICKS_PER_SECOND, Math.round(0.2 * TICKS_PER_SECOND)); // 10px at zoomLevel=1 -> LiteClip (< 24px)
		setupProject([wideClip, narrowClip]);

		const track = {
			id: "track-main",
			name: "Main Track",
			type: "video",
			elements: [wideClip, narrowClip],
			isMain: true,
			muted: false,
			hidden: false,
		} as unknown as TimelineTrack;
		const noop = () => {};

		// Unselected render: hover hairline + dashed focus-visible ring, NO selected rail or 2px primary outline
		const unselectedHtml = renderToStaticMarkup(
			React.createElement(TimelineTrackContent, {
				track,
				zoomLevel: 1,
				dragView: { kind: "idle" },
				onResizeStart: noop,
				onElementMouseDown: noop,
				onElementClick: noop,
				selectedElementIds: new Set<string>(),
				mediaById: new Map(),
				duplicateMarks: new Map(),
				renderWindow: null,
				isMain: true,
			}),
		);
		expect(unselectedHtml).toContain("group-hover/clip:outline-1");
		expect(unselectedHtml).toContain("focus-visible:outline-dashed");
		expect(unselectedHtml).toContain("focus-visible:outline-ring");
		expect(unselectedHtml).not.toContain('data-selected="true"');
		expect(unselectedHtml).not.toContain("data-clip-selected-rail");
		expect(unselectedHtml).not.toContain("transition");
		expect(unselectedHtml).not.toContain("box-shadow");

		// Selected render (both wide full clip & narrow LiteClip) with duplicate source marks on both
		const duplicateMarks = new Map([
			["clip-wide", { color: "#e8a33d", kind: "video" as const, segments: [{ from: 0, to: 1 }] }],
			["clip-narrow", { color: "#e8a33d", kind: "video" as const, segments: [{ from: 0, to: 1 }] }],
		]);
		const selectedHtml = renderToStaticMarkup(
			React.createElement(TimelineTrackContent, {
				track,
				zoomLevel: 1,
				dragView: { kind: "idle" },
				onResizeStart: noop,
				onElementMouseDown: noop,
				onElementClick: noop,
				selectedElementIds: new Set(["clip-wide", "clip-narrow"]),
				mediaById: new Map(),
				duplicateMarks,
				renderWindow: null,
				isMain: true,
			}),
		);
		// Both wide and lite clips expose selected attributes, top rail, solid 2px primary outline, and matching 3px duplicate bar height
		expect(selectedHtml).toContain('data-lite=""');
		expect(selectedHtml.match(/data-selected="true"/g)?.length).toBe(2);
		expect(selectedHtml.match(/data-clip-selected="true"/g)?.length).toBe(2);
		expect(selectedHtml.match(/data-clip-selected-rail=""/g)?.length).toBe(2);
		expect(selectedHtml.match(/data-duplicate-line="#e8a33d"[^>]*style="height:3px[;"]/g)?.length).toBe(2);
		expect(selectedHtml).toContain("outline:2px solid var(--primary)");
		expect(selectedHtml).toContain('data-trim-bar="left" data-selected=""');
		expect(selectedHtml).toContain('data-trim-bar="right" data-selected=""');
		expect(selectedHtml).toContain("focus-visible:outline-dashed");
		expect(selectedHtml).not.toContain("box-shadow");
		expect(selectedHtml).not.toContain("transition");
	});

	test("Media tiles and calm empty state distinguish Hover, Selected (fill + border + checkmark), and Keyboard Focus using D1 tokens", () => {
		const assetsSrc = readSrc("components/editor/panels/assets/views/assets.tsx");
		expect(assetsSrc).toContain("hover:border-[var(--gz-line)]");
		expect(assetsSrc).toContain("hover:bg-[var(--gz-hover)]");
		expect(assetsSrc).toContain("aria-selected:border-[var(--gz-accent-border)]");
		expect(assetsSrc).toContain("aria-selected:bg-[var(--gz-accent-soft)]");
		expect(assetsSrc).toContain("focus-visible:outline-dashed");
		expect(assetsSrc).toContain("data-media-selected-indicator");
		expect(assetsSrc).toContain("[[data-gz-motion=reduced]_&]:transition-none");

		// Calm empty state & processing card keep stable min-height, D1 surfaces, zero infinite idle animation
		const emptyHtml = renderToStaticMarkup(
			React.createElement(MediaDragOverlay, { isVisible: true, onClick: () => {} }),
		);
		expect(emptyHtml).toContain('data-gz-empty=""');
		expect(emptyHtml).toContain("bg-[var(--gz-s2)]");
		expect(emptyHtml).toContain("min-h-[11rem]");
		expect(emptyHtml).not.toContain("animate-bounce");
		expect(emptyHtml).not.toContain("animate-pulse");

		const progressHtml = renderToStaticMarkup(
			React.createElement(MediaDragOverlay, { isVisible: true, isProcessing: true, progress: 64, onClick: () => {} }),
		);
		expect(progressHtml).toContain("64%");
		expect(progressHtml).toContain("tabular-nums");
		expect(progressHtml).toContain("min-h-[11rem]");
	});
});

describe("D3-3: Exact timeline coordinates (drop/split/trim/Undo-Redo) unaffected by UI styling", () => {
	test("DropGhost and MoveLanding render exact snapping pixel coordinates with zero transitions or box-shadows", () => {
		const mainTrack = {
			id: "track-main",
			name: "Main Track",
			type: "video",
			elements: [makeVideoClip("c1", 0, 2 * TICKS_PER_SECOND)],
			isMain: true,
			muted: false,
			hidden: false,
		} as unknown as TimelineTrack;

		// At zoomLevel = 2, BASE_TIMELINE_PIXELS_PER_SECOND (50) * 2 = 100 px/s
		// xPosition = 1.5 s -> left = 150px, insert cut bar = 147px (150 - 3); duration = 2.0 s -> width = 200px
		const ghostHtml = renderToStaticMarkup(
			React.createElement(DropGhost, {
				dropTarget: {
					trackIndex: 0,
					isNewTrack: false,
					insertPosition: null,
					targetElement: null,
					xPosition: Math.round(1.5 * TICKS_PER_SECOND) as MediaTime,
					insertOnMain: true,
				},
				ghost: { duration: (2 * TICKS_PER_SECOND) as MediaTime, count: 3 },
				cut: null,
				tracks: [mainTrack],
				zoomLevel: 2,
				rowTop: () => 24,
			}),
		);
		expect(ghostHtml).toContain('data-drop-insert=""');
		expect(ghostHtml).toContain("left:147px;top:21px;width:6px");
		expect(ghostHtml).toContain('data-drop-ghost=""');
		expect(ghostHtml).toContain("left:150px;top:24px;width:200px");
		expect(ghostHtml).toContain("tabular-nums");
		expect(ghostHtml).toContain(">3<");
		expect(ghostHtml).not.toMatch(/transition|shadow-|ring-[0-9]/);

		const landingHtml = renderToStaticMarkup(
			React.createElement(MoveLanding, {
				landing: [
					{
						elementId: "c1",
						trackId: "track-main",
						startTime: Math.round(2.5 * TICKS_PER_SECOND) as MediaTime,
						duration: (1 * TICKS_PER_SECOND) as MediaTime,
					},
				],
				tracks: [mainTrack],
				zoomLevel: 2,
				rowTop: () => 24,
			}),
		);
		expect(landingHtml).toContain('data-move-landing="c1"');
		expect(landingHtml).toContain("left:250px;top:24px;width:100px");
		expect(landingHtml).not.toMatch(/transition|shadow-|ring-[0-9]/);
	});

	test("Real EditorCore split, trim, move, and Undo/Redo keep exact ticks, zero extra history entries, and zero playhead drift", () => {
		const sec = (s: number) => Math.round(s * TICKS_PER_SECOND) as MediaTime;
		const clip = makeVideoClip("clip-1", 0, sec(4));
		const { editor, scene } = setupProject([clip]);
		const trackId = scene.tracks.main.id;

		editor.playback.seek({ time: sec(1.5) });
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.playback.getCurrentTime()).toBe(sec(1.5));

		// UI tab switches must NEVER push command history entries
		useInspectorTab.getState().setTab("color");
		useInspectorTab.getState().setTab("main");
		expect(editor.command.canUndo()).toBe(false);

		// 1. Split at exact 1.5 s -> 1 history entry
		const splitIds = editor.timeline.splitElements({
			elements: [{ trackId, elementId: clip.id }],
			splitTime: sec(1.5),
		});
		expect(splitIds).toHaveLength(1);
		const afterSplit = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterSplit).toHaveLength(2);
		expect(afterSplit[0]?.startTime).toBe(0 as MediaTime);
		expect(afterSplit[0]?.duration).toBe(sec(1.5));
		expect(afterSplit[1]?.startTime).toBe(sec(1.5));
		expect(afterSplit[1]?.duration).toBe(sec(2.5));
		expect(editor.playback.getCurrentTime()).toBe(sec(1.5));

		// 2. Trim right half duration to exact 2.0 s -> 1 history entry
		const rightClip = afterSplit[1]!;
		editor.timeline.updateElementTrim({
			elementId: rightClip.id,
			trimStart: rightClip.trimStart,
			trimEnd: (rightClip.trimEnd + sec(0.5)) as MediaTime,
			duration: sec(2.0),
		});
		const afterTrim = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterTrim[1]?.duration).toBe(sec(2.0));
		expect(afterTrim[1]?.startTime).toBe(sec(1.5));

		// 3. Move right half forward to exact 2.0 s -> 1 history entry
		editor.timeline.moveElements({
			moves: [
				{
					sourceTrackId: trackId,
					targetTrackId: trackId,
					elementId: rightClip.id,
					newStartTime: sec(2.0),
				},
			],
		});
		const afterMove = editor.scenes.getActiveScene().tracks.main.elements;
		const movedRight = afterMove.find((el) => el.id === rightClip.id);
		expect(movedRight?.startTime).toBe(sec(2.0));
		expect(movedRight?.duration).toBe(sec(2.0));

		// 4. Undo move -> exact 1.5 s start restored, playhead unchanged
		editor.command.undo();
		const afterUndoMove = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterUndoMove[1]?.startTime).toBe(sec(1.5));
		expect(afterUndoMove[1]?.duration).toBe(sec(2.0));
		expect(editor.playback.getCurrentTime()).toBe(sec(1.5));

		// 5. Undo trim -> exact 2.5 s duration restored, playhead unchanged
		editor.command.undo();
		const afterUndoTrim = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterUndoTrim).toHaveLength(2);
		expect(afterUndoTrim[1]?.duration).toBe(sec(2.5));
		expect(editor.playback.getCurrentTime()).toBe(sec(1.5));

		// 6. Undo split -> single original 4.0 s clip restored, undo stack empty (zero stray history entries)
		editor.command.undo();
		const afterUndoSplit = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterUndoSplit).toHaveLength(1);
		expect(afterUndoSplit[0]?.startTime).toBe(0 as MediaTime);
		expect(afterUndoSplit[0]?.duration).toBe(sec(4.0));
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.canRedo()).toBe(true);
		expect(editor.playback.getCurrentTime()).toBe(sec(1.5));

		// 7. Redo all three -> exact split + trim + move coordinates restored cleanly
		editor.command.redo();
		editor.command.redo();
		editor.command.redo();
		const afterRedo = editor.scenes.getActiveScene().tracks.main.elements;
		expect(afterRedo).toHaveLength(2);
		expect(afterRedo[0]?.duration).toBe(sec(1.5));
		const redoneRight = afterRedo.find((el) => el.id === rightClip.id);
		expect(redoneRight?.startTime).toBe(sec(2.0));
		expect(redoneRight?.duration).toBe(sec(2.0));
		expect(editor.command.canRedo()).toBe(false);
	});
});

describe("D3-4: Preview Toolbar, MaterialsNav narrow Russian adaptation, AI Hub calm D1 palette & Inspector Shell", () => {
	test("PreviewToolbar renders instant play/pause state swap, tabular-nums timecodes, and active Zoom/Fit/Aspect indicators", () => {
		const clip = makeVideoClip("p1", 0, 3_000_000);
		setupProject([clip]);

		const fitPausedHtml = renderToStaticMarkup(
			React.createElement(PreviewViewportProvider, {
				value: makeViewport({ isAtFit: true, zoomPercent: 50 }),
				children: React.createElement(PreviewToolbar, { onToggleFullscreen: () => {} }),
			}),
		);
		expect(fitPausedHtml).toContain('data-play-state="paused"');
		expect(fitPausedHtml).toContain("transition-none");
		expect(fitPausedHtml).toContain('data-zoom-active="false"');
		expect(fitPausedHtml).toContain('data-zoom-value="fit"');
		expect(fitPausedHtml).toContain('data-format-value="16:9"');
		expect(fitPausedHtml).toContain('data-format-readout=""');
		expect(fitPausedHtml).toContain(">16:9<");
		expect(fitPausedHtml).toContain('data-timecode=""');

		// Positive control: zoomed to 150% + playing reflects active zoom badge and active playing pill immediately
		useSourceStore.setState({ assetId: "src-live", playing: true });
		const zoomedPlayingHtml = renderToStaticMarkup(
			React.createElement(PreviewViewportProvider, {
				value: makeViewport({ isAtFit: false, zoomPercent: 150 }),
				children: React.createElement(PreviewToolbar, { onToggleFullscreen: () => {} }),
			}),
		);
		expect(zoomedPlayingHtml).toContain('data-play-state="playing"');
		expect(zoomedPlayingHtml).toContain('aria-pressed="true"');
		expect(zoomedPlayingHtml).toContain('data-zoom-active="true"');
		expect(zoomedPlayingHtml).toContain('data-zoom-value="150"');
		expect(zoomedPlayingHtml).toContain(">150%<");
		expect(zoomedPlayingHtml).toContain("bg-[var(--gz-accent-soft)]");
	});

	test("MaterialsLayout adapts cleanly to narrow panels without clipping Russian labels, and AI Hub uses calm D1 --gz-ai surfaces", () => {
		setLanguage("ru");
		const navItems: NavItem[] = [
			{ key: "trending", label: "Trending" },
			{ key: "animated", label: "Animated", badge: "AI" },
		];
		const navHtml = renderToStaticMarkup(
			React.createElement(MaterialsLayout, {
				tab: "text",
				items: navItems,
				render: (section) => React.createElement("div", { "data-section": section }),
			}),
		);
		expect(navHtml).toContain("@container/mat");
		expect(navHtml).toContain("@max-[20rem]/mat:flex-col");
		expect(navHtml).toContain("@max-[20rem]/mat:flex-row");
		expect(navHtml).toContain("@max-[20rem]/mat:whitespace-nowrap");
		expect(navHtml).toContain('data-nav-active-bar=""');
		expect(navHtml).toContain("border-[var(--gz-accent-border)]");
		expect(navHtml).toContain("bg-[var(--gz-ai-soft)]");

		// AI Hub: calm D1 --gz-ai surfaces (zero rose error hue, zero backdrop-blur, readable wrapped Russian tool titles)
		const hubHtml = renderToStaticMarkup(
			React.createElement(ToolHub, {
				tab: "avatar",
				tools: AI_TOOLS,
				render: () => React.createElement("div"),
			}),
		);
		expect(hubHtml).toContain("bg-[var(--gz-ai-soft)]");
		expect(hubHtml).toContain("border-[var(--gz-ai-border)]");
		expect(hubHtml).toContain("bg-[var(--gz-s2)]");
		expect(hubHtml).not.toContain("rose-500");
		expect(hubHtml).not.toContain("bg-gradient-to-br");
		expect(hubHtml).not.toContain("backdrop-blur");
		expect(hubHtml).toContain("break-words hyphens-auto");

		// Audio ToolRow uses crisp D1 accent border/fill for active tab
		const rowHtml = renderToStaticMarkup(
			React.createElement(ToolRow, {
				tab: "sounds",
				tools: AI_TOOLS.slice(0, 2),
				render: () => React.createElement("div"),
			}),
		);
		expect(rowHtml).toContain("border-[var(--gz-accent-border)]");
		expect(rowHtml).toContain("bg-[var(--gz-accent-soft)]");
	});

	test("Inspector TabStrip, DetailsView, TimelineTick, and TimelineToolbar expose primary accent cues, tabular-nums, and reduced-motion parity", async () => {
		const clip = makeVideoClip("insp-1", 0, 3_000_000);
		const { editor, scene } = setupProject([clip]);
		editor.selection.setSelectedElements({
			elements: [{ trackId: scene.tracks.main.id, elementId: clip.id }],
		});

		const inspectorHtml = renderToStaticMarkup(
			React.createElement(TooltipProvider, null, React.createElement(PropertiesPanel)),
		);
		// Primary accent tab indicator matches themes.css:170 ([data-inspector-tabs] [role="tab"][aria-selected="true"] > span.bg-primary)
		expect(inspectorHtml).toContain('data-inspector-tab-indicator=""');
		expect(inspectorHtml).toContain("bg-primary");
		expect(inspectorHtml).toContain('data-gz-tab-panel=""');
		expect(inspectorHtml).toContain("tabular-nums");

		// InspectorGroup disclosure uses --gz-dur-fast & --gz-ease-out and respects BOTH OS & in-app reduced motion
		const groupHtml = renderToStaticMarkup(
			React.createElement(
				InspectorGroup,
				{ id: "d3-motion-group", title: "Transform", defaultOpen: true },
				React.createElement("div", null, "body"),
			),
		);
		expect(groupHtml).toContain("var(--gz-dur-fast)");
		expect(groupHtml).toContain("var(--gz-ease-out)");
		expect(groupHtml).toContain("motion-reduce:[transition:none]");
		expect(groupHtml).toContain("[[data-gz-motion=reduced]_&amp;]:[transition:none]");

		// Closed group renders without leaking mounted focusable body
		const closedGroupHtml = renderToStaticMarkup(
			React.createElement(
				InspectorGroup,
				{ id: "d3-closed-group", title: "Advanced", defaultOpen: false },
				React.createElement("button", { type: "button" }, "hidden control"),
			),
		);
		expect(closedGroupHtml).not.toContain("hidden control");

		// InspectorMore & InspectorBlock chevrons respect in-app reduced motion
		const moreHtml = renderToStaticMarkup(
			React.createElement(InspectorMore, {
				id: "d3-more",
				children: React.createElement("div", null, "extra"),
			}),
		);
		expect(moreHtml).toContain("[[data-gz-motion=reduced]_&amp;]:transition-none");

		const blockHtml = renderToStaticMarkup(
			React.createElement(InspectorBlock, {
				id: "d3-block",
				title: "Video",
				collapsible: true,
				children: React.createElement("div", null, "content"),
			}),
		);
		expect(blockHtml).toContain("[[data-gz-motion=reduced]_&amp;]:transition-none");

		// DetailsView carries primary tab indicator and tabular-nums project readouts
		const detailsHtml = renderToStaticMarkup(
			React.createElement(TooltipProvider, null, React.createElement(DetailsView)),
		);
		expect(detailsHtml).toContain('data-inspector-tab-indicator=""');
		expect(detailsHtml).toContain("tabular-nums");

		// Ruler tick uses tabular-nums + data-timecode
		const tickHtml = renderToStaticMarkup(
			React.createElement(TimelineTick, {
				time: 1_000_000,
				timeInSeconds: 1,
				zoomLevel: 1,
				fps: { numerator: 30, denominator: 1 },
				showLabel: true,
			}),
		);
		expect(tickHtml).toContain('data-timecode=""');
		expect(tickHtml).toContain("tabular-nums");

		// TimelineToolbar highlights active toggle modes (Magnet / Snapping / Linkage) with inset accent ring + soft fill,
		// while idle & disabled toolbar buttons stay borderless so themes.css:355 does not box them into heavy pills.
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(TimelineToolbar, { zoomLevel: 1, minZoom: 0.1, setZoomLevel: () => {} }),
		);
		expect(toolbarHtml).toContain("ring-1 ring-inset ring-[var(--gz-accent-border)]");
		expect(toolbarHtml).toContain("bg-[var(--gz-accent-soft)]");
		const toolbarButtons = toolbarHtml.match(/<button\b[^>]*data-toolbar-button="[^"]+"[^>]*>/g) ?? [];
		expect(toolbarButtons.length).toBeGreaterThan(3);
		for (const btnTag of toolbarButtons) {
			const classAttr = btnTag.match(/class="([^"]*)"/)?.[1] ?? "";
			const classes = classAttr.split(/\s+/);
			// None of the toolbar buttons may carry standalone `.border` + `bg-transparent` (themes.css:355 pill selector)
			expect(classes).not.toContain("border");
			expect(classes).not.toContain("border-transparent");
		}

		// Real PostCSS + Tailwind v4 compilation check for D3 focus-outline & reduced-motion utilities
		const req = createRequire(join(WEB_ROOT, "package.json"));
		const postcss = req("postcss") as (plugins: unknown[]) => {
			process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
		};
		const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
		const sample = `@import "tailwindcss" source(none);
@source inline("outline-none focus-visible:outline-2 focus-visible:outline-solid motion-safe:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:scale-[1.03] motion-reduce:translate-x-0 motion-reduce:translate-y-0 motion-reduce:scale-100 [[data-gz-motion=reduced]_&]:[transition:none] [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:translate-x-0 [[data-gz-motion=reduced]_&]:translate-y-0 [[data-gz-motion=reduced]_&]:scale-100 [[data-gz-motion=reduced]_&]:group-hover:translate-x-0 [[data-gz-motion=reduced]_&]:group-hover:translate-y-0 [[data-gz-motion=reduced]_&]:group-hover:scale-100 motion-reduce:[transition:none]");
`;
		const compiled = (
			await postcss([tw({ base: WEB_ROOT })]).process(sample, {
				from: join(WEB_SRC, "app/d3-check.css"),
				to: join(WEB_ROOT, "dist-d3-check.css"),
			})
		).css;
		expect(compiled).toContain("[data-gz-motion=reduced]");
		expect(compiled).toContain("transition: none");
		expect(compiled).toContain("prefers-reduced-motion: no-preference");
		expect(compiled).toContain("prefers-reduced-motion: reduce");
		expect(compiled).toContain("--tw-outline-style: solid");
		expect(compiled).toContain("outline-style: solid");
		expect(compiled).toContain("translate: var(--tw-translate-x) var(--tw-translate-y)");
		expect(compiled).toContain("scale: var(--tw-scale-x) var(--tw-scale-y)");
	});
});

describe("D3-5: Chromium QA regression guards (outline-solid, borderless toolbar, Tailwind v4 reduced-motion, InspectorGroup unmount & single tile ring)", () => {
	test("source invariants prevent Tailwind v4 outline-none trap, motion-reduce:transform-none no-op, and double-rimmed media selection", () => {
		// 1. Every element combining `outline-none` with `focus-visible:outline-2` in D3 surfaces must restore outline-solid or outline-dashed
		const outlineFiles = [
			"timeline/components/timeline-playhead.tsx",
			"timeline/components/timeline-element.tsx",
			"timeline/components/timeline-track.tsx",
			"components/editor/panels/assets/views/assets.tsx",
		];
		for (const rel of outlineFiles) {
			const src = readSrc(rel);
			const lines = src.split("\n").filter((l) => l.includes("outline-none") && l.includes("focus-visible:outline-2"));
			expect(lines.length).toBeGreaterThan(0);
			for (const line of lines) {
				expect(line).toMatch(/focus-visible:outline-(?:solid|dashed)/);
			}
		}

		// 2. Playhead explicitly specifies focus-visible:outline-solid
		const playheadSrc = readSrc("timeline/components/timeline-playhead.tsx");
		expect(playheadSrc).toContain("focus-visible:outline-2 focus-visible:outline-solid");

		// 3. AI Hub & DragOverlay never use Tailwind v4 no-op `motion-reduce:transform-none` for individual translate/scale properties
		const aiHubSrc = readSrc("components/editor/panels/assets/ai-hub.tsx");
		const dragOverlaySrc = readSrc("components/editor/panels/assets/drag-overlay.tsx");
		expect(aiHubSrc).not.toContain("motion-reduce:transform-none");
		expect(dragOverlaySrc).not.toContain("motion-reduce:transform-none");
		expect(aiHubSrc).toContain("motion-reduce:translate-x-0");
		expect(aiHubSrc).toContain("motion-reduce:scale-100");
		expect(dragOverlaySrc).toContain("motion-reduce:translate-y-0");
		expect(dragOverlaySrc).toContain("motion-safe:-translate-y-0.5");

		// 4. Media tiles neutralize SelectableItem's default ring-1 when selected so only one crisp border renders
		const assetsSrc = readSrc("components/editor/panels/assets/views/assets.tsx");
		expect(assetsSrc).toContain("aria-selected:ring-0");
		expect(assetsSrc).toContain("aria-selected:border-[var(--gz-accent-border)]");

		// 5. InspectorGroup handles both onTransitionCancel and fallback unmount timer
		const inspectorUiSrc = readSrc("components/editor/panels/properties/components/inspector-ui.tsx");
		expect(inspectorUiSrc).toContain("onTransitionCancel");
		expect(inspectorUiSrc).toContain("setTimeout");
	});

	test.skipIf(!findChromeExecutable())(
		"live headless Chromium verifies playhead focus ring, quiet minimal toolbar buttons, reduced-motion zero-shift, InspectorGroup display:none unmount, and single-rim selected media tile",
		async () => {
			const themesCss = `${themeCss(DEFAULT_STATE)}\n${readSrc("themes/themes.css")}`;
			const assetsSrc = readSrc("components/editor/panels/assets/views/assets.tsx");
			const tileClassMatch = assetsSrc.match(/"(rounded-xl border border-transparent[^"]+aria-selected:ring-0[^"]+)"/);
			expect(tileClassMatch?.[1]).toBeTruthy();
			const tileClassName = tileClassMatch![1]!;

			const result = await withBrowserFixture(
				{
					width: 1024,
					height: 768,
					bodyHtml: `<style>${themesCss}</style><div id="root"></div>`,
					stubs: {
						"@/components/ui/icon": `
							import React from "react";
							export const fold = (open) => open ? "rotate-0 transition-transform" : "-rotate-90 transition-transform";
							export const HugeiconsIcon = ({ className, icon, ...rest }) =>
								React.createElement("span", { className, "data-icon": "1", ...rest });
						`,
						"./keyframe-toggle": `export const KeyframeToggle = () => null;`,
						"./row-value-menu": `export const RowValueMenu = ({ children }) => children;`,
						"@/timeline/keyframes/ease-menu": `export const KeyframeInterpolationMenu = ({ children }) => children;`,
						"@hugeicons/core-free-icons": `
							export const MoreHorizontalIcon = null, Cancel01Icon = null, Maximize01Icon = null, Minimize01Icon = null,
								Tick02Icon = null, ArrowDown01Icon = null, ArrowUp01Icon = null, ArrowRight01Icon = null,
								ArrowLeft01Icon = null, ArrowShrink02Icon = null, CircleIcon = null, Upload04Icon = null,
								Search01Icon = null, Settings01Icon = null, SparklesIcon = null, SquareArrowUpRight02Icon = null,
								WorkflowSquare03Icon = null, ViewIcon = null, ViewOffSlashIcon = null, UserAiIcon = null,
								ArrowRightDoubleIcon = null, ClosedCaptionIcon = null, Folder01Icon = null, HeadphonesIcon = null,
								MagicWand05Icon = null, TextIcon = null, FilterIcon = null, KeyframeIcon = null,
								ArrowTurnBackwardIcon = null, TextAlignCenterIcon = null, TextAlignLeftIcon = null, TextAlignRightIcon = null;
						`,
						"@/editor/use-editor": `
							export const useEditor = () => ({
								playback: { getCurrentTime: () => 0, seek: () => {} },
								timeline: { getTotalDuration: () => 1200000 },
								project: { getActive: () => ({ settings: { fps: { numerator: 30, denominator: 1 } } }) },
							});
						`,
						"@/timeline/hooks/use-timeline-playhead": `
							export const useTimelinePlayhead = () => ({
								playheadPosition: 0,
								handlePlayheadMouseDown: () => {},
								isDraggingPlayhead: false,
							});
						`,
						"@/timeline/hooks/use-scroll-position": `
							export const useScrollPosition = () => ({ scrollLeft: 0 });
						`,
						"@/hooks/use-container-size": `
							export const useContainerSize = () => ({ width: 800, height: 120 });
						`,
						"@/timeline": `
							export const TIMELINE_INDICATOR_LINE_WIDTH_PX = 2;
							export const getCenteredLineLeft = ({ x }) => x;
							export const timelineTimeToSnappedPixels = () => 40;
						`,
						"@/wasm": `
							export const TICKS_PER_SECOND = 120000;
							export const ZERO_MEDIA_TIME = 0;
							export const addMediaTime = (a, b) => a + b;
							export const subMediaTime = (a, b) => a - b;
							export const maxMediaTime = (a, b) => Math.max(a, b);
							export const mediaTime = (n) => n;
							export const mediaTimeFromSeconds = (s) => Math.round(s * 120000);
							export const mediaTimeToSeconds = (t) => t / 120000;
						`,
						"@/fal/client": `
							export const openFalSettings = () => {};
							export const useFal = Object.assign(() => ({ status: { ok: true } }), {
								getState: () => ({ status: { ok: true }, refresh: async () => {} }),
							});
							export const useKeys = () => ({ backend: null, wavespeed: false, modal: false });
						`,
						"@/cloud/client": `
							export const usePoint = Object.assign((sel) => (sel ? sel({ status: null }) : { status: null }), {
								getState: () => ({ status: null }),
							});
						`,
						"@/demo/flag": `export const DEMO = false; export const scopedStorageKey = (k) => k;`,
						"@/nodes/components/open-canvas": `
							export const openCanvas = () => {};
						`,
					},
					entrySource: `
						import React, { useRef, useState } from "react";
						import { createRoot } from "react-dom/client";
						import { Button } from "@/components/ui/button";
						import { TooltipProvider } from "@/components/ui/tooltip";
						import { TimelinePlayhead } from "@/timeline/components/timeline-playhead";
						import { MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
						import { ToolHub } from "@/components/editor/panels/assets/ai-hub";
						import { InspectorGroup } from "@/components/editor/panels/properties/components/inspector-ui";
						import { SelectableSurface, SelectableItem } from "@/selection";

						document.documentElement.classList.add("dark");
						document.documentElement.dataset.gzTheme = "minimal";
						document.documentElement.dataset.gzMaterial = "minimal";

						const TEST_TOOLS = [
							{ key: "video-gen", label: "Video generator", line: "Generate clips", chip: "AI", accent: "violet", icon: null },
						];

						function Fixture() {
							const dummyRef = useRef(null);
							const [hideInspector, setHideInspector] = useState(false);
							window.__setHideInspector = setHideInspector;
							return (
								<TooltipProvider>
									<div className="p-4 flex flex-col gap-4">
										{/* 1. Production TimelinePlayhead */}
										<div className="relative h-12 w-64" data-test-playhead-wrap>
											<TimelinePlayhead
												zoomLevel={1}
												hasHorizontalScrollbar={false}
												rulerRef={dummyRef}
												rulerScrollRef={dummyRef}
												tracksScrollRef={dummyRef}
												timelineRef={dummyRef}
											/>
										</div>

										{/* 2. TimelineToolbar buttons inside .panel under data-gz-material="minimal" */}
										<section className="panel flex items-center gap-2 p-2" data-test-toolbar>
											<Button variant="text" size="icon" data-tb-idle="" aria-pressed={false} className="size-7 rounded-sm">I</Button>
											<Button variant="text" size="icon" data-tb-disabled="" disabled aria-pressed={false} className="size-7 rounded-sm cursor-not-allowed opacity-40">D</Button>
											<Button variant="text" size="icon" data-tb-active="" aria-pressed={true} className="size-7 rounded-sm bg-[var(--gz-accent-soft)] text-primary ring-1 ring-inset ring-[var(--gz-accent-border)]">A</Button>
										</section>

										{/* 3. Production MediaDragOverlay (isDragOver) & ToolHub */}
										<div className="w-80" data-test-drag-wrap>
											<MediaDragOverlay isVisible={true} isDragOver={true} onClick={() => {}} />
										</div>
										<div className="w-80 h-64" data-test-hub-wrap>
											<ToolHub tab="avatar" tools={TEST_TOOLS} render={() => null} />
										</div>

										{/* 4. Production InspectorGroup inside toggleable display:none host */}
										<div style={{ display: hideInspector ? "none" : "block" }} data-test-inspector-host>
											<InspectorGroup id="qa-transition-cancel" title="Position" defaultOpen={true}>
												<button type="button" data-group-cancel-btn>Cancel control</button>
											</InspectorGroup>
											<InspectorGroup id="qa-collapse-cancel" title="Transform" defaultOpen={true}>
												<button type="button" data-group-inner-btn>Inner control</button>
											</InspectorGroup>
											<InspectorGroup id="qa-reopen-cancel" title="Opacity" defaultOpen={true}>
												<button type="button" data-group-reopen-btn>Reopen control</button>
											</InspectorGroup>
										</div>

										{/* 5. Production SelectableSurface + SelectableItem with views/assets.tsx classes */}
										<SelectableSurface orderedIds={["asset-1"]} className="w-40">
											<SelectableItem id="asset-1" data-media-tile="asset-1" className=${JSON.stringify(tileClassName)}>
												<div className="h-16">Clip</div>
											</SelectableItem>
										</SelectableSurface>
									</div>
								</TooltipProvider>
							);
						}

						createRoot(document.getElementById("root")).render(<Fixture />);
						window.__ready = true;
					`,
				},
				async (session) => {
					// 1. Focus TimelinePlayhead via real Tab key -> must show solid 2px outline
					await session.pressKey("Tab", "Tab", 9, 40);
					const playheadOutline = await session.evaluate<{
						activeRole: string | null;
						outlineStyle: string;
						outlineWidth: string;
					}>(`(() => {
						const el = document.activeElement;
						const cs = getComputedStyle(el);
						return {
							activeRole: el?.getAttribute("role"),
							outlineStyle: cs.outlineStyle,
							outlineWidth: cs.outlineWidth,
						};
					})()`);

					// 2. Check TimelineToolbar buttons inside .panel under minimal material + real themes.css
					const toolbarStyles = await session.evaluate<{
						idleBg: string;
						idleBorderTop: string;
						idleShadow: string;
						disabledBg: string;
						disabledBorderTop: string;
						activeBg: string;
						activeShadow: string;
					}>(`(() => {
						const idle = getComputedStyle(document.querySelector("[data-tb-idle]"));
						const disabled = getComputedStyle(document.querySelector("[data-tb-disabled]"));
						const active = getComputedStyle(document.querySelector("[data-tb-active]"));
						return {
							idleBg: idle.backgroundColor,
							idleBorderTop: idle.borderTopWidth,
							idleShadow: idle.boxShadow,
							disabledBg: disabled.backgroundColor,
							disabledBorderTop: disabled.borderTopWidth,
							activeBg: active.backgroundColor,
							activeShadow: active.boxShadow,
						};
					})()`);

					// 3. Motion check: positive control (normal motion) vs in-app reduced motion (`data-gz-motion="reduced"`)
					const cardRect = await session.evaluate<{ x: number; y: number }>(`(() => {
						const r = document.querySelector('[data-hub-card="video-gen"]').getBoundingClientRect();
						return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
					})()`);
					await session.moveMouse(cardRect.x, cardRect.y);
					await session.wait(180);
					const normalMotion = await session.evaluate<{
						dragIconTranslate: string;
						hubIconScale: string;
						hubArrowTranslate: string;
					}>(`(() => {
						const dragIcon = document.querySelector("[data-media-empty] > span");
						const card = document.querySelector('[data-hub-card="video-gen"]');
						const iconBadge = card.children[0];
						const arrow = card.lastElementChild;
						return {
							dragIconTranslate: getComputedStyle(dragIcon).translate,
							hubIconScale: getComputedStyle(iconBadge).scale,
							hubArrowTranslate: getComputedStyle(arrow).translate,
						};
					})()`);

					await session.evaluate(`document.documentElement.dataset.gzMotion = "reduced"`);
					await session.wait(60);
					const reducedMotion = await session.evaluate<{
						dragIconTranslate: string;
						dragIconTransitionProp: string;
						hubIconScale: string;
						hubArrowTranslate: string;
						hubArrowTransitionProp: string;
					}>(`(() => {
						const dragIcon = document.querySelector("[data-media-empty] > span");
						const card = document.querySelector('[data-hub-card="video-gen"]');
						const iconBadge = card.children[0];
						const arrow = card.lastElementChild;
						return {
							dragIconTranslate: getComputedStyle(dragIcon).translate,
							dragIconTransitionProp: getComputedStyle(dragIcon).transitionProperty,
							hubIconScale: getComputedStyle(iconBadge).scale,
							hubArrowTranslate: getComputedStyle(arrow).translate,
							hubArrowTransitionProp: getComputedStyle(arrow).transitionProperty,
						};
					})()`);
					await session.evaluate(`delete document.documentElement.dataset.gzMotion`);

					// 4a. InspectorGroup onTransitionCancel unmounts immediately (< 60ms, well before 220ms fallback timer)
					await session.evaluate(`(() => {
						const sec = document.querySelector('[data-inspector-group="qa-transition-cancel"]');
						sec.querySelector('button[aria-expanded]').click();
					})()`);
					await session.wait(20);
					await session.evaluate(`(() => {
						const body = document.querySelector('[data-inspector-group="qa-transition-cancel"] [data-inspector-group-body]');
						body?.dispatchEvent(new TransitionEvent("transitioncancel", { bubbles: true, propertyName: "grid-template-rows" }));
					})()`);
					await session.wait(30);
					const cancelledImmediatelyMounted = await session.evaluate<boolean>(
						`Boolean(document.querySelector('[data-inspector-group="qa-transition-cancel"] [data-inspector-group-body]'))`,
					);

					// 4b. InspectorGroup: collapse then immediately set ancestor display:none -> must unmount cleanly via fallback timer
					await session.evaluate(`(() => {
						const sec = document.querySelector('[data-inspector-group="qa-collapse-cancel"]');
						sec.querySelector('button[aria-expanded]').click();
						window.__setHideInspector(true);
					})()`);
					await session.wait(300);
					const collapsedHiddenMounted = await session.evaluate<boolean>(
						`Boolean(document.querySelector('[data-inspector-group="qa-collapse-cancel"] [data-inspector-group-body]'))`,
					);

					// 4c. Positive control: show inspector again, collapse & immediately reopen third group before 220ms -> stays mounted
					await session.evaluate(`window.__setHideInspector(false)`);
					await session.wait(40);
					await session.evaluate(`(() => {
						const btn = document.querySelector('[data-inspector-group="qa-reopen-cancel"] button[aria-expanded]');
						btn.click();
					})()`);
					await session.wait(40);
					await session.evaluate(`(() => {
						const btn = document.querySelector('[data-inspector-group="qa-reopen-cancel"] button[aria-expanded]');
						btn.click();
					})()`);
					await session.wait(300);
					const reopenedState = await session.evaluate<string | null>(
						`document.querySelector('[data-inspector-group="qa-reopen-cancel"] [data-inspector-group-body]')?.getAttribute("data-state") ?? null`,
					);

					// 5. Select the real SelectableItem via click, then verify single crisp border and NO double-rim 1px ring box-shadow
					await session.evaluate(`document.querySelector('[data-media-tile="asset-1"]').click()`);
					await session.wait(40);
					const tileStyles = await session.evaluate<{
						ariaSelected: string | null;
						borderTopWidth: string;
						boxShadow: string;
					}>(`(() => {
						const tile = document.querySelector('[data-media-tile="asset-1"]');
						const cs = getComputedStyle(tile);
						return {
							ariaSelected: tile.getAttribute("aria-selected"),
							borderTopWidth: cs.borderTopWidth,
							boxShadow: cs.boxShadow,
						};
					})()`);

					return {
						playheadOutline,
						toolbarStyles,
						normalMotion,
						reducedMotion,
						cancelledImmediatelyMounted,
						collapsedHiddenMounted,
						reopenedState,
						tileStyles,
					};
				},
			);

			// 1. Playhead keyboard focus ring is solid 2px (not "none")
			expect(result.playheadOutline.activeRole).toBe("slider");
			expect(result.playheadOutline.outlineStyle).toBe("solid");
			expect(result.playheadOutline.outlineWidth).toBe("2px");

			// 2. Idle & disabled TimelineToolbar buttons remain quiet/borderless under minimal material + themes.css, while active has inset ring
			expect(result.toolbarStyles.idleBg).toBe("rgba(0, 0, 0, 0)");
			expect(result.toolbarStyles.idleBorderTop).toBe("0px");
			expect(result.toolbarStyles.idleShadow).toBe("none");
			expect(result.toolbarStyles.disabledBg).toBe("rgba(0, 0, 0, 0)");
			expect(result.toolbarStyles.disabledBorderTop).toBe("0px");
			expect(result.toolbarStyles.activeBg).not.toBe("rgba(0, 0, 0, 0)");
			expect(result.toolbarStyles.activeShadow).toContain("inset");

			// 3. Normal motion animates hover/drag-over, whereas in-app reduced motion zeros translate, scale & transitionProperty
			expect(result.normalMotion.dragIconTranslate).not.toBe("0px");
			expect(result.normalMotion.hubIconScale).toBe("1.03");
			expect(result.normalMotion.hubArrowTranslate).toContain("2px");
			expect(result.reducedMotion.dragIconTranslate).toMatch(/^(none|0px( 0px)?)$/);
			expect(result.reducedMotion.dragIconTransitionProp).toBe("none");
			expect(result.reducedMotion.hubIconScale).toMatch(/^(none|1( 1)?)$/);
			expect(result.reducedMotion.hubArrowTranslate).toMatch(/^(none|0px( 0px)?)$/);
			expect(result.reducedMotion.hubArrowTransitionProp).toBe("none");

			// 4. InspectorGroup unmounts immediately on transitioncancel AND cleanly via fallback timer when ancestor hides mid-collapse; rapid reopen cancels fallback timer
			expect(result.cancelledImmediatelyMounted).toBe(false);
			expect(result.collapsedHiddenMounted).toBe(false);
			expect(result.reopenedState).toBe("open");

			// 5. Selected media tile shows single 1px border without a 1px ring box-shadow double rim
			expect(result.tileStyles.ariaSelected).toBe("true");
			expect(result.tileStyles.borderTopWidth).toBe("1px");
			expect(result.tileStyles.boxShadow).not.toMatch(/0px 0px 0px 1px/);
		},
		30_000,
	);
});

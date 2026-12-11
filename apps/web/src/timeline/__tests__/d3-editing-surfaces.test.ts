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

		// Selected render (both wide full clip & narrow LiteClip): solid 2px primary outline + structural top rail + side trim bars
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
				duplicateMarks: new Map(),
				renderWindow: null,
				isMain: true,
			}),
		);
		// Both wide and lite clips expose selected attributes, top rail, and solid 2px primary outline (zero box-shadow)
		expect(selectedHtml).toContain('data-lite=""');
		expect(selectedHtml.match(/data-selected="true"/g)?.length).toBe(2);
		expect(selectedHtml.match(/data-clip-selected="true"/g)?.length).toBe(2);
		expect(selectedHtml.match(/data-clip-selected-rail=""/g)?.length).toBe(2);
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

		// TimelineToolbar highlights active toggle modes (Magnet / Snapping / Linkage) with accent border + soft fill
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(TimelineToolbar, { zoomLevel: 1, minZoom: 0.1, setZoomLevel: () => {} }),
		);
		expect(toolbarHtml).toContain("border-[var(--gz-accent-border)]");
		expect(toolbarHtml).toContain("bg-[var(--gz-accent-soft)]");

		// Real PostCSS + Tailwind v4 compilation check for D3 reduced-motion selectors
		const req = createRequire(join(WEB_ROOT, "package.json"));
		const postcss = req("postcss") as (plugins: unknown[]) => {
			process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
		};
		const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
		const sample = `@import "tailwindcss";
@source inline("[[data-gz-motion=reduced]_&]:[transition:none] [[data-gz-motion=reduced]_&]:transition-none [[data-gz-motion=reduced]_&]:translate-y-0 [[data-gz-motion=reduced]_&]:scale-100 motion-reduce:[transition:none]");
`;
		const compiled = (
			await postcss([tw({ base: WEB_ROOT })]).process(sample, {
				from: join(WEB_SRC, "app/d3-check.css"),
				to: join(WEB_ROOT, "dist-d3-check.css"),
			})
		).css;
		expect(compiled).toContain("[data-gz-motion=reduced]");
		expect(compiled).toContain("transition: none");
		expect(compiled).toContain("prefers-reduced-motion: reduce");
	});
});

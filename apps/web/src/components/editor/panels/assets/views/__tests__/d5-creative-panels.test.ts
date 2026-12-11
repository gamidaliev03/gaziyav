import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import { ru } from "@/i18n/ru";

const WEB_ROOT = path.resolve(import.meta.dir, "../../../../../../..");
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");
const hasChrome = Boolean(findChromeExecutable());

const COMMON_STUBS: Record<string, string> = {
	"@/components/ui/icon": 'export const HugeiconsIcon = () => null; export const fold = (open) => (open ? "" : "-rotate-90");',
	"@hugeicons/core-free-icons": `
		const noop = null;
		export const MoreHorizontalIcon=noop,Cancel01Icon=noop,Maximize01Icon=noop,Minimize01Icon=noop,Tick02Icon=noop,
		ArrowDown01Icon=noop,ArrowUp01Icon=noop,ArrowRight01Icon=noop,CircleIcon=noop,ViewIcon=noop,ViewOffSlashIcon=noop,
		ArrowTurnBackwardIcon=noop,PauseIcon=noop,PlayIcon=noop,Add01Icon=noop,Search01Icon=noop,StarIcon=noop,
		CheckmarkCircle02Icon=noop,ArrowLeftRightIcon=noop,Loading03Icon=noop,ColorPickerIcon=noop;
	`,
	"@/components/ui/tooltip": "export const Hint = ({ children }) => children;",
	"@/editor/use-editor": `
		export function useEditor(sel) {
			const fake = {
				scenes: {
					getActiveSceneOrNull: () => ({
						id: "s1",
						tracks: {
							main: { id: "t1", elements: [{ id: "c1", type: "text", params: { "caption.style": "hormozi", content: "Один два три" } }] },
							overlay: [],
							audio: [],
						},
					}),
				},
				timeline: {
					getTrackById: () => ({
						id: "t1",
						elements: [
							{ id: "c1", type: "text", name: "c1", startTime: 0, duration: 1000000, trimStart: 0, params: { content: "Первый субтитр на русском", "caption.style": "hormozi" } },
							{ id: "c2", type: "text", name: "c2", startTime: 1000000, duration: 1000000, trimStart: 0, params: { content: "Второй длинный субтитр", "caption.style": "hormozi" } },
						],
					}),
					updateElements: () => {},
					getPreviewTracks: () => null,
					setPreviewTracks: () => {},
					clearPreviewTracks: () => {},
				},
				selection: { getSelectedElements: () => [], setSelectedElements: () => {} },
				playback: { getCurrentTime: () => 0, seek: () => {}, pause: () => {}, play: () => {} },
				diagnostics: { getActive: () => [{ id: "no-speech" }] },
				project: { getActiveOrNull: () => ({ metadata: { id: "p1" }, settings: { canvasSize: { width: 1080, height: 1920 } } }), getSessionRevision: () => 1 },
				command: { execute: () => {}, subscribeHistory: () => () => {}, latestCommand: () => null },
				media: { getAssets: () => [] },
			};
			return sel ? sel(fake) : fake;
		}
	`,
	"@/core": `
		const tracks = { main: { id: "t1", type: "video", elements: [{ id: "v1", type: "video", name: "Clip", startTime: 0, duration: 1000000, trimStart: 0, effects: [] }] }, overlay: [], audio: [] };
		let previewLayout = null;
		export const EditorCore = {
			getInstance: () => ({
				scenes: { getActiveSceneOrNull: () => ({ id: "s1", tracks }) },
				selection: { getSelectedElements: () => [] },
				timeline: {
					dragSource: { begin: () => {}, end: () => {} },
					getElementsWithTracks: () => [],
					previewTrackLayout: ({ tracks: next }) => { previewLayout = next; window.__previewCalls = (window.__previewCalls || 0) + 1; },
					getPreviewTrackLayout: () => previewLayout,
					discardPreview: () => { previewLayout = null; window.__discardCalls = (window.__discardCalls || 0) + 1; },
					updateElements: () => {},
				},
				project: { getActiveOrNull: () => ({ metadata: { id: "p1" } }), getSessionRevision: () => 1 },
			}),
		};
	`,
	"@/demo/flag": "export const DEMO = false; export const scopedStorageKey = (k) => k;",
	"@/settings/settings-store": "export const openSettings = () => {};",
	"@/silence/components/remove-pauses": "export const RemovePauses = () => null;",
	"@/transcribe/captions": "export const generateLocalCaptions = async () => null;",
	"@/transcribe/prefs": 'export const loadLanguage = () => "ru"; export const loadWordsPerLine = () => 3; export const MAX_WORDS_PER_LINE = 6; export const saveLanguage = () => {}; export const saveWordsPerLine = () => {};',
	"@/transcribe/timeline": 'export const selectedSpeechClip = () => null; export const speechTargetLabel = () => "";',
	"@/media/mediabunny": "export const extractTimelineAudio = async () => new Blob();",
	"@/media/audio": "export const decodeAudioToFloat32 = async () => ({ samples: new Float32Array() }); export const useAudioFxStatus = (s) => s({ applying: {}, error: {} });",
	"@/services/transcription/service": "export const transcriptionService = { transcribe: async () => ({ segments: [] }) };",
	"@/subtitles/translate": 'export const TRANSLATE_LANGUAGES = ["English", "Russian", "Spanish"]; export const translateCaptionTrack = async () => 0;',
	"../translate": 'export const TRANSLATE_LANGUAGES = ["English", "Russian", "Spanish"]; export const translateCaptionTrack = async () => 0;',
	"@/subtitles/insert": "export const insertCaptionChunksAsTextTrack = () => null;",
	"@/subtitles/chunk": "export const spreadPhraseWords = () => [];",
	"@/subtitles/export-file": "export const captionCues = () => [];",
	"@/subtitles/apply-style": 'export const isCaptionElement = (e) => e?.type === "text"; export const applyCaptionStyle = async () => 1;',
	"../apply-style": 'export const isCaptionElement = (e) => e?.type === "text"; export const applyCaptionStyle = async () => 1;',
	"@/subtitles/styles": `
		export const CAPTION_STYLES = [
			{ id: "hormozi", name: "Yellow pop", params: { color: "#ffd60a" } },
			{ id: "clean", name: "Minimal", params: { color: "#ffffff" } },
			{ id: "karaoke", name: "Glow karaoke", params: { color: "#ffffff" } },
		];
		export const getCaptionStyle = () => CAPTION_STYLES[0];
		export const captionStylesFor = () => CAPTION_STYLES;
		export const useCaptionStyleStore = (s) => s({ styleId: "hormozi", setStyleId: () => {} });
	`,
	"@/text/insert-preset": "export const buildPresetElement = async () => ({});",
	"@/text/presets": "export const TEXT_PRESETS = []; export const PACK_RU = {};",
	"@/wasm": "export const TICKS_PER_SECOND = 1000000; export const ZERO_MEDIA_TIME = 0; export const mediaTime = ({ ticks }) => ticks; export const mediaTimeFromSeconds = ({ seconds }) => Math.round(seconds * 1000000); export const roundMediaTime = (x) => x; export const subMediaTime = (a, b) => a - b; export const addMediaTime = (a, b) => a + b;",
	"@/commands": "export class AddTrackCommand {}; export class BatchCommand {}; export class DeleteElementsCommand {}; export class InsertElementCommand {}; export class UpdateElementsCommand {};",
	"@/platform/memory-pressure": "export const onMemoryPressure = () => () => {};",
	"@/utils/scroll-idle-queue": "export const whenScrollIdle = (fn) => fn();",
	"@/effects/luts/looks": 'export const LOOKS = [{ id: "tealOrange", name: "Teal & Orange", fn: (rgb) => rgb }]; export const customLutTextureId = () => ""; export const getCubeForTextureId = () => null; export const getLutStrip = () => null; export const lookTextureId = () => "";',
	"@/effects/luts/cube": "export const sampleCube = () => [0,0,0];",
	"@/effects/luts/import-cube": 'export const readCubeFile = async () => "";',
	"@/effects/luts/kadr-preset": "export const loadSavedLooks = () => []; export const parseKadrPreset = () => ({}); export const saveLook = () => [];",
	"@/effects": 'export const EFFECT_TARGET_ELEMENT_TYPES = ["video"]; export const effectsRegistry = { has: () => false, get: () => ({ params: [] }) }; export const resolveEffectPasses = () => []; export const buildDefaultEffectInstance = () => ({ params: { look: "tealOrange", lookIntensity: 100 } });',
	"@/effects/definitions/studio/color": 'export const COLOR_EFFECT_TYPE = "color"; export const ALL_COLOR_PARAM_KEYS = []; export const COLOR_GROUP_KEYS = {}; export const buildLookDragParams = () => ({}); export const colorComponentEnabled = () => true; export const isColorGroupAnimated = () => false; export const isColorGroupDirty = () => false; export const replaceLookParams = () => ({ params: {} }); export const resetAllColorParams = () => ({}); export const resetColorGroup = () => ({}); export const resolveLookSelection = () => ({ kind: "builtin", lookId: "tealOrange" });',
	"@/effects/definitions/studio/grade": 'export const GRADE_EFFECT_TYPE = "grade"; export const resetGrade = () => ({});',
	"@/colour/grade/gallery/actions": "export const applyGradeLook = async () => null;",
	"@/effects/effect-order": "export const withColorEffect = (e) => e;",
	"@/effects/clip-effect-list": "export const hasColorAdjustment = () => false;",
	"@/effects/targets": "export const isAdjustmentLayer = () => false; export const isEffectTarget = () => true;",
	"./color-controls": "export const ChangedDot = () => null; export const ColorSlider = () => null; export const CurvesEditor = () => null; export const HslControls = () => null; export const WheelsControls = () => null;",
	"@/effects/components/color-controls": "export const ChangedDot = () => null; export const ColorSlider = () => null; export const CurvesEditor = () => null; export const HslControls = () => null; export const WheelsControls = () => null;",
	"./fx-thumbnail": "export const FxThumbnail = () => null;",
	"@/effects/components/fx-thumbnail": "export const FxThumbnail = () => null;",
	"@/colour/components/scopes-button": "export const ScopesButton = () => null;",
	"@/colour/components/grading-button": "export const GradingButton = () => null;",
	"@/animation/effect-param-channel": "export const filterSelectedKeyframesForRemovedPaths = () => ({ changed: false }); export const removeEffectParamAnimations = () => ({});",
	"@/commands/timeline": "export class TracksSnapshotCommand {}; export class UpdateElementsCommand {}; export class BatchCommand {};",
	"@/commands/timeline/element/effects/add-effect": "export const replaceLookOnElement = () => {};",
	"@/timeline": "export const updateElementInSceneTracks = (x) => x.tracks;",
	"@/timeline/element-index": "export const findElementOnTrack = () => null; export const findElementById = () => null;",
	"@/timeline/track-lock": "export const isTrackLocked = () => false;",
	"@/timeline/hooks/use-element-preview": "export const useElementPreview = ({ fallback }) => ({ renderElement: fallback, previewUpdates: () => {}, commit: () => {} });",
	"@/timeline/element-utils": "export const isVisualElement = () => true; export const buildEffectElement = () => ({});",
	"@/editor/cancel-interaction": "export const registerCanceller = () => () => {};",
	"@/components/editor/panels/assets/tile-activation": "export const stopTileDoubleClick = () => {}; export const tileActivation = () => ({});",
	"@/components/editor/panels/properties/components/inspector-ui": "export const InspectorGroup = ({ children }) => children; export const InspectorRow = ({ children }) => children; export const InspectorSlider = () => null; export const Split = ({ children }) => children;",
	"@/components/editor/panels/assets/views/base-panel": "export const PanelView = ({ children }) => children;",
	"@/services/renderer/compositor/pipeline-warmup": "export const warmShader = () => {};",
	"@/services/renderer/compositor/wasm-compositor": "export const wasmCompositor = { getOwnerDevice: () => null };",
	"@/transitions/commands": `
		export const applyTransition = () => true;
		export const clampTransitionTicks = (x) => x;
		export const commitTransitionEdit = () => {};
		export const findCut = () => ({ trackId: "t1", fromElementId: "a", toElementId: "b", time: 2000000, transition: { id: "tr1", type: "crossfade", duration: 500000, params: {} } });
		export const findNearestCut = () => null;
		export const transitionDurationLimit = () => 2000000;
		export const MIN_TRANSITION_SECONDS = 0.1;
		export const previewTransitionPatch = () => {};
		export const removeTransition = () => {};
		export const snapshotTracks = () => null;
		export const useSelectedCut = (sel) => sel({ cut: { trackId: "t1", fromElementId: "a", toElementId: "b" }, setCut: () => {} });
		export const listTrackCuts = () => [];
	`,
	"../commands": `
		export const applyTransition = () => true;
		export const clampTransitionTicks = (x) => x;
		export const commitTransitionEdit = () => {};
		export const findCut = () => ({ trackId: "t1", fromElementId: "a", toElementId: "b", time: 2000000, transition: { id: "tr1", type: "crossfade", duration: 500000, params: {} } });
		export const findNearestCut = () => null;
		export const transitionDurationLimit = () => 2000000;
		export const MIN_TRANSITION_SECONDS = 0.1;
		export const previewTransitionPatch = () => {};
		export const removeTransition = () => {};
		export const snapshotTracks = () => null;
		export const useSelectedCut = (sel) => sel({ cut: { trackId: "t1", fromElementId: "a", toElementId: "b" }, setCut: () => {} });
		export const listTrackCuts = () => [];
	`,
	"../definitions": `
		export const DEFAULT_TRANSITION_PARAMS = () => ({});
		export const getTransitionDefinition = () => ({
			type: "crossfade",
			name: "Cross Dissolve",
			category: "Overlay",
			defaultDuration: 0.5,
			params: [{ key: "dir", label: "Direction", default: "left", options: [{ value: "left", label: "Left" }, { value: "right", label: "Right" }, { value: "up", label: "Up" }, { value: "down", label: "Down" }] }],
		});
		export const LIBRARY_TRANSITIONS = [];
		export const TRANSITION_CATEGORY_ORDER = [];
	`,
	"../layer-commands": "export const applyLayerTransition = () => true;",
	"@/commands/timeline/clipboard/paste-transition": "export const transitionPasteLayers = () => [];",
	"@/actions/apply-to-all": "export const applyTransitionToCuts = () => 0;",
	"@/components/editor/panels/assets/topics": "export const topicSearchWords = () => [];",
	"@/montage/mograph": "export const themeName = (x) => x;",
	"@/effects/themes": 'export const previewPhotoFor = () => ""; export const THEMES = []; export const themesOf = () => [];',
	"@/effects/components/fx-browser": "export const FxBrowser = () => null;",
	"@/effects/components/tile-selection": "export const TileHint = () => null;",
	"sonner": "export const toast = Object.assign(() => {}, { success: () => {}, error: () => {}, info: () => {} });",
	"./wave-strip": "export const WaveStrip = () => null;",
	"@/sounds/components/wave-strip": "export const WaveStrip = () => null;",
};

describe("Package D5 — Text, Captions, Effects/LUT, Transitions & Audio creative panels", () => {
	test("Russian dictionary includes D5 caption labels (no broken pattern fallback)", () => {
		expect(ru("Apply to all captions")).toBe("Применить ко всем субтитрам");
		expect(ru("Translating...")).toBe("Переводим…");
		expect(ru("Follows a face in “{name}”, tracked on this Mac")).toBe("Следует за лицом в «{name}», отслеживается на этом Mac");
	});

	test("disjoint ownership guard: zero unintended edits to ChatGPT or other D-package files", () => {
		const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
			cwd: REPO_ROOT,
			encoding: "utf8",
		}).trim();

		if (branch === "dev/design-d5-creative") {
			const diffFiles = execFileSync("git", ["diff", "--name-only", "f7d6cf9b"], {
				cwd: REPO_ROOT,
				encoding: "utf8",
			})
				.trim()
				.split("\n")
				.filter(Boolean);

			const forbidden = [
				"apps/web/src/effects/components/color-controls.tsx",
				"apps/web/src/speed/components/speed-tab.tsx",
				"apps/web/src/montage/components/compound-speed-section.tsx",
				"apps/web/src/app/globals.css",
			];
			const forbiddenPrefixes = [
				"apps/web/src/components/ui/",
				"apps/web/src/generate/",
				"apps/web/src/nodes/",
				"apps/web/src/cloud/",
				"apps/web/src/export/",
				"apps/web/src/jobs/",
				"apps/web/src/share/",
				"apps/web/src/settings/",
				"apps/web/src/timeline/",
				"apps/web/src/relink/",
				"apps/web/src/keyboard/",
				"apps/web/src/themes/",
			];
			for (const file of diffFiles) {
				expect(forbidden).not.toContain(file);
				for (const prefix of forbiddenPrefixes) {
					expect(file.startsWith(prefix)).toBe(false);
				}
			}
			return;
		}

		// Integrated D1-D6 branch: verify ChatGPT 1.0.114 protected files remain untouched relative to b9e3c9e
		const integratedDiff = execFileSync("git", ["diff", "--name-only", "b9e3c9e"], {
			cwd: REPO_ROOT,
			encoding: "utf8",
		})
			.trim()
			.split("\n")
			.filter(Boolean);
		const protected114 = [
			"apps/web/src/effects/components/color-controls.tsx",
			"apps/web/src/speed/components/speed-tab.tsx",
			"apps/web/src/montage/components/compound-speed-section.tsx",
			"apps/web/src/settings/parts.tsx",
		];
		const protected114Prefixes = [
			"apps/web/src/keyboard/",
			"apps/web/src/relink/",
		];
		for (const file of integratedDiff) {
			expect(protected114).not.toContain(file);
			for (const prefix of protected114Prefixes) {
				expect(file.startsWith(prefix)).toBe(false);
			}
		}
	});

	test("source contracts: reduced-motion hooks honor html[data-gz-motion='reduced'], audio readouts use tabular-nums, and no invalid/duplicate data-asset-tile", () => {
		const adj = readFileSync(path.join(WEB_ROOT, "src/effects/components/adjustment-view.tsx"), "utf8");
		expect(adj).toContain('data-gz-motion');
		expect(adj).toContain("MutationObserver");
		expect(adj).toContain("aria-pressed={holdingBefore}");
		expect(adj).toContain("data-applied-badge");

		const animPreview = readFileSync(path.join(WEB_ROOT, "src/text/components/anim-preview.tsx"), "utf8");
		expect(animPreview).toContain('data-gz-motion');
		expect(animPreview).toContain("MutationObserver");
		expect(animPreview).toContain('addEventListener?.("change"');

		const loudness = readFileSync(path.join(WEB_ROOT, "src/sound/meter/loudness.tsx"), "utf8");
		expect(loudness).toContain("motion-reduce:transition-none");
		expect(loudness).toContain("[[data-gz-motion=reduced]_&]:transition-none");

		const soundRow = readFileSync(path.join(WEB_ROOT, "src/sounds/components/sound-row-view.tsx"), "utf8");
		expect(soundRow).toContain('data-playing={playing ? "true" : undefined}');
		expect(soundRow).toContain("var(--gz-accent-soft)");
		expect(soundRow).toContain("var(--gz-accent-border)");

		const audioFx = readFileSync(path.join(WEB_ROOT, "src/sounds/components/audio-effects.tsx"), "utf8");
		expect(audioFx).toContain("data-compressor-readout");
		expect(audioFx).toContain("tabular-nums");

		// QA #1: no data-asset-tile on single-click onClick buttons, and no duplicate literal data-asset-tile alongside tileActivation()
		const captionStyles = readFileSync(path.join(WEB_ROOT, "src/subtitles/components/caption-styles.tsx"), "utf8");
		expect(captionStyles).not.toContain("data-asset-tile");

		const filtersView = readFileSync(path.join(WEB_ROOT, "src/effects/components/filters-view.tsx"), "utf8");
		expect(filtersView).not.toContain("data-asset-tile");

		const textAssets = readFileSync(path.join(WEB_ROOT, "src/text/components/assets-view.tsx"), "utf8");
		expect(textAssets).not.toContain("data-asset-tile");

		const captionsTab = readFileSync(path.join(WEB_ROOT, "src/subtitles/components/captions-tab.tsx"), "utf8");
		expect(captionsTab).not.toContain("data-asset-tile");
	});

	test.if(hasChrome)(
		"Chromium 720×600 narrow-panel Russian layout, applied badges, keyboard before/after & zero-jump audio playback",
		async () => {
			const res = await withBrowserFixture(
				{
					width: 720,
					height: 600,
					stubs: COMMON_STUBS,
					entrySource: `
						import React from "react";
						import { createRoot } from "react-dom/client";
						import { setLanguage } from "@/i18n";
						import { CaptionsForm, CaptionsField, FooterCheck } from "@/subtitles/components/captions-form";
						import { CaptionEditor } from "@/subtitles/components/caption-editor";
						import { WordArtSection, CaptionTemplateSection } from "@/components/editor/panels/properties/sections/text-looks";
						import { AiTitlesButton } from "@/text/components/ai-titles-button";
						import { ColorControls, LookTile } from "@/effects/components/adjustment-view";
						import { SelectedCutSection } from "@/transitions/components/assets-view";
						import { SoundRowView } from "@/sounds/components/sound-row-view";
						import { Button } from "@/components/ui/button";

						// Apply D1 surface/accent tokens + in-app reduced motion + Russian locale
						document.documentElement.setAttribute("data-gz-theme", "minimal");
						document.documentElement.setAttribute("data-gz-material", "minimal");
						document.documentElement.setAttribute("data-gz-motion", "reduced");
						document.documentElement.classList.add("dark");
						document.documentElement.style.setProperty("--gz-s2", "#1b2029");
						document.documentElement.style.setProperty("--gz-line", "rgba(255,255,255,0.09)");
						document.documentElement.style.setProperty("--gz-divider", "rgba(255,255,255,0.08)");
						document.documentElement.style.setProperty("--gz-input-border", "rgba(255,255,255,0.14)");
						document.documentElement.style.setProperty("--gz-input-border-hover", "rgba(255,255,255,0.24)");
						document.documentElement.style.setProperty("--gz-hover", "rgba(255,255,255,0.06)");
						document.documentElement.style.setProperty("--gz-well", "#11151b");
						document.documentElement.style.setProperty("--gz-accent-soft", "rgba(232,163,61,0.18)");
						document.documentElement.style.setProperty("--gz-accent-border", "rgba(232,163,61,0.48)");
						document.documentElement.style.setProperty("--gz-ai-soft", "rgba(112,88,230,0.16)");
						document.documentElement.style.setProperty("--gz-ai-border", "rgba(155,135,245,0.36)");
						setLanguage("ru");

						const captionEl = {
							id: "c1", type: "text", name: "c1", startTime: 0, duration: 1000000, trimStart: 0,
							params: {
								content: "Привет мир",
								color: "#ffd60a",
								"stroke.enabled": true,
								"stroke.color": "#000000",
								"stroke.width": 8,
								"shadow.enabled": true,
								"shadow.color": "#00000099",
								"shadow.blur": 14,
								"shadow.offsetX": 0,
								"shadow.offsetY": 5,
								"gradient.enabled": false,
								"caption.style": "hormozi",
							},
						};
						const colorTarget = {
							kind: "clip",
							trackId: "t1",
							element: { id: "v1", type: "video", name: "Clip", startTime: 0, duration: 1000000, trimStart: 0, effects: [] },
							effect: { id: "fx1", type: "color", enabled: true, params: { look: "tealOrange", lookIntensity: 100 } },
						};

						function App() {
							return (
								<div style={{ display: "flex", gap: 12, padding: 8, alignItems: "flex-start" }}>
									{/* Narrow 180px captions pane + AI titles button */}
									<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
										<div id="narrow-captions-form" style={{ width: 180, height: 220, overflow: "hidden", border: "1px solid gray" }}>
											<CaptionsForm
												footer={
													<>
														<FooterCheck id="rep" checked={false} onChange={() => {}}>Удалить текущие субтитры</FooterCheck>
														<div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
															<Button size="sm" data-captions-generate>Сгенерировать</Button>
														</div>
													</>
												}
											>
												<CaptionsField label="Язык речи"><div>Русский</div></CaptionsField>
											</CaptionsForm>
										</div>
										<div id="narrow-ai-titles" style={{ width: 180, overflow: "hidden", border: "1px solid gray", padding: 8 }}>
											<AiTitlesButton />
										</div>
									</div>

									{/* Narrow 240px inspector: CaptionEditor + WordArt + CaptionTemplate + ColorControls */}
									<div id="narrow-inspector" className="@container/insp" style={{ width: 240, overflow: "hidden", border: "1px solid gray", padding: "8px 16px" }}>
										<CaptionEditor element={captionEl} trackId="t1" />
										<div style={{ margin: "0 -16px" }}>
											<WordArtSection element={captionEl} trackId="t1" />
											<CaptionTemplateSection element={captionEl} />
											<ColorControls target={colorTarget} />
										</div>
									</div>

									{/* Narrow 240px: LookTile + SelectedCutSection + SoundRowView playing vs idle */}
									<div id="narrow-right" style={{ width: 240, overflow: "hidden", border: "1px solid gray", padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
										<div style={{ width: 76 }}>
											<LookTile id="tealOrange" name="Бирюза и оранжевый кинематограф" active={true} onPick={() => {}} />
										</div>
										<div id="cut-240">
											<SelectedCutSection />
										</div>
										<div id="sound-playing">
											<SoundRowView name="Cinematic Whoosh Impact" sub={<span className="shrink-0 tabular-nums">0:04</span>} playing={true} onPlay={() => {}} playLabel="Стоп" peaks={null} />
										</div>
										<div id="sound-idle">
											<SoundRowView name="Cinematic Whoosh Impact" sub={<span className="shrink-0 tabular-nums">0:04</span>} playing={false} onPlay={() => {}} playLabel="Прослушать" peaks={null} />
										</div>
									</div>
								</div>
							);
						}

						createRoot(document.getElementById("root")).render(<App />);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(250);
					// Test keyboard hold on Before / after button (Space down -> active, Space up -> released)
					const beforeAfterKeyboard = await session.evaluate<{
						initialPressed: string | null;
						heldPressed: string | null;
						heldActiveAttr: string | null;
						heldHasBadge: boolean;
						heldBgDifferent: boolean;
						releasedPressed: string | null;
						previewCalls: number;
						discardCalls: number;
					}>(`(() => {
						const btn = document.querySelector("[data-color-before]");
						const initialPressed = btn.getAttribute("aria-pressed");
						const idleBg = getComputedStyle(btn).backgroundColor;
						btn.focus();
						btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
						return new Promise((resolve) => setTimeout(() => {
							const heldPressed = btn.getAttribute("aria-pressed");
							const heldActiveAttr = btn.getAttribute("data-active");
							const heldHasBadge = Boolean(btn.querySelector("[data-applied-badge]"));
							const heldBg = getComputedStyle(btn).backgroundColor;
							btn.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
							setTimeout(() => {
								resolve({
									initialPressed,
									heldPressed,
									heldActiveAttr,
									heldHasBadge,
									heldBgDifferent: heldBg !== idleBg,
									releasedPressed: btn.getAttribute("aria-pressed"),
									previewCalls: window.__previewCalls || 0,
									discardCalls: window.__discardCalls || 0,
								});
							}, 40);
						}, 40));
					})()`);

					const metrics = await session.evaluate<{
						captionsFooter: { checkboxLabelW: number; genBtnOverflows: boolean };
						aiTitles: { btnText: string; btnOverflows: boolean };
						captionEditor: {
							findInputW: number;
							replaceInputW: number;
							replaceBtnOverflows: boolean;
							translateLangW: number;
							translateModeW: number;
							translateBtnOverflows: boolean;
							translateBtnText: string;
							activeLineHasBadge: boolean;
							activeLineAriaCurrent: string | null;
						};
						textLooks: {
							wordArtTileW: number;
							activeTileHasBadge: boolean;
							activeTileAriaPressed: string | null;
							applyAllText: string;
							applyAllOverflows: boolean;
						};
						lookTile: {
							hasAppliedBadge: boolean;
							ariaPressed: string | null;
							dataActive: string | null;
							hasWipeAnimationUnderReducedMotion: boolean;
						};
						selectedCut: {
							durLabelText: string;
							doneBtnText: string;
							anyButtonOverflows: boolean;
						};
						soundRows: {
							playingDataAttr: string | null;
							playingHasBadge: boolean;
							playBtnPressed: string | null;
							bgDistinctFromIdle: boolean;
							heightDeltaPx: number;
							widthDeltaPx: number;
							subTabularNums: string;
						};
					}>(`(() => {
						const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right) }; };

						// 1. CaptionsForm footer at 180px
						const cf = document.getElementById("narrow-captions-form");
						const cfLabel = cf.querySelector("label");
						const cfGen = cf.querySelector("[data-captions-generate]");

						// 2. AI titles at 180px
						const aiWrap = document.getElementById("narrow-ai-titles");
						const aiBtn = aiWrap.querySelector("[data-ai-titles-generate]");

						// 3. CaptionEditor at 240px
						const insp = document.getElementById("narrow-inspector");
						const inspRight = box(insp).r;
						const ceFind = insp.querySelector("[data-caption-find]");
						const ceRepl = insp.querySelector("[data-caption-replace]");
						const ceReplBtn = insp.querySelector("[data-caption-replace-all]");
						const ceLang = insp.querySelector("[data-caption-translate-language]");
						const ceMode = insp.querySelector("[data-caption-translate-mode]");
						const ceTransBtn = insp.querySelector("[data-caption-translate]");
						const activeLine = insp.querySelector('[data-caption-line="c1"]');

						// 4. TextLooks at 240px
						const wordArtTiles = [...insp.querySelectorAll("[data-word-art-tile]")];
						const activeWordArt = insp.querySelector('[data-word-art-tile][aria-pressed="true"]');
						const applyAllBtn = insp.querySelector("[data-caption-template-all]");

						// 5. LookTile under data-gz-motion="reduced"
						const lookTile = document.querySelector('[data-look-tile="tealOrange"]');
						lookTile.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
						const hasWipe = Boolean(document.querySelector("style")?.textContent?.includes("studio-look-wipe"));

						// 6. SelectedCutSection at 240px
						const cutWrap = document.getElementById("cut-240");
						const cutRight = box(cutWrap).r;
						const durLabel = [...cutWrap.querySelectorAll("span")].find(s => s.textContent?.trim() === "Длительность");
						const doneBtn = [...cutWrap.querySelectorAll("button")].find(b => b.textContent?.trim() === "Готово");
						const cutBtns = [...cutWrap.querySelectorAll("button")];

						// 7. SoundRowView playing vs idle
						const sp = document.querySelector("#sound-playing [data-sound-row]");
						const si = document.querySelector("#sound-idle [data-sound-row]");
						const spRect = sp.getBoundingClientRect();
						const siRect = si.getBoundingClientRect();
						const spSub = sp.querySelector("[data-sound-row-sub]");

						return {
							captionsFooter: {
								checkboxLabelW: box(cfLabel).w,
								genBtnOverflows: box(cfGen).r > box(cf).r,
							},
							aiTitles: {
								btnText: aiBtn.textContent?.trim() ?? "",
								btnOverflows: box(aiBtn).r > box(aiWrap).r,
							},
							captionEditor: {
								findInputW: box(ceFind).w,
								replaceInputW: box(ceRepl).w,
								replaceBtnOverflows: box(ceReplBtn).r > inspRight,
								translateLangW: box(ceLang).w,
								translateModeW: box(ceMode).w,
								translateBtnOverflows: box(ceTransBtn).r > inspRight,
								translateBtnText: ceTransBtn.textContent?.trim() ?? "",
								activeLineHasBadge: Boolean(activeLine?.querySelector("[data-applied-badge]")),
								activeLineAriaCurrent: activeLine?.getAttribute("aria-current") ?? null,
							},
							textLooks: {
								wordArtTileW: wordArtTiles[0] ? box(wordArtTiles[0]).w : 0,
								activeTileHasBadge: Boolean(activeWordArt?.querySelector("[data-applied-badge]")),
								activeTileAriaPressed: activeWordArt?.getAttribute("aria-pressed") ?? null,
								applyAllText: applyAllBtn?.textContent?.trim() ?? "",
								applyAllOverflows: box(applyAllBtn).r > inspRight,
							},
							lookTile: {
								hasAppliedBadge: Boolean(lookTile?.querySelector("[data-applied-badge]")),
								ariaPressed: lookTile?.getAttribute("aria-pressed") ?? null,
								dataActive: lookTile?.getAttribute("data-active") ?? null,
								hasWipeAnimationUnderReducedMotion: hasWipe,
							},
							selectedCut: {
								durLabelText: durLabel?.textContent?.trim() ?? "",
								doneBtnText: doneBtn?.textContent?.trim() ?? "",
								anyButtonOverflows: cutBtns.some(b => box(b).r > cutRight),
							},
							soundRows: {
								playingDataAttr: sp.getAttribute("data-playing"),
								playingHasBadge: Boolean(sp.querySelector("[data-applied-badge]")),
								playBtnPressed: sp.querySelector("[data-sound-row-play]")?.getAttribute("aria-pressed") ?? null,
								bgDistinctFromIdle: getComputedStyle(sp).backgroundColor !== getComputedStyle(si).backgroundColor,
								heightDeltaPx: Math.abs(Math.round(spRect.height - siRect.height)),
								widthDeltaPx: Math.abs(Math.round(spRect.width - siRect.width)),
								subTabularNums: getComputedStyle(spSub).fontVariantNumeric,
							},
						};
					})()`);

					return { beforeAfterKeyboard, metrics };
				},
			);

			// 1. CaptionsForm narrow Russian footer
			expect(res.metrics.captionsFooter.checkboxLabelW).toBeGreaterThanOrEqual(110);
			expect(res.metrics.captionsFooter.genBtnOverflows).toBe(false);

			// 2. AI titles narrow Russian button wraps cleanly
			expect(res.metrics.aiTitles.btnText).toBe("Добавить ИИ-титры по субтитрам");
			expect(res.metrics.aiTitles.btnOverflows).toBe(false);

			// 3. CaptionEditor narrow 240px Russian inspector (no 22px crushed select, no overflow)
			expect(res.metrics.captionEditor.findInputW).toBeGreaterThanOrEqual(90);
			expect(res.metrics.captionEditor.replaceInputW).toBeGreaterThanOrEqual(90);
			expect(res.metrics.captionEditor.replaceBtnOverflows).toBe(false);
			expect(res.metrics.captionEditor.translateLangW).toBeGreaterThanOrEqual(90);
			expect(res.metrics.captionEditor.translateModeW).toBeGreaterThanOrEqual(90);
			expect(res.metrics.captionEditor.translateBtnOverflows).toBe(false);
			expect(res.metrics.captionEditor.translateBtnText).toBe("Перевести");
			expect(res.metrics.captionEditor.activeLineHasBadge).toBe(true);
			expect(res.metrics.captionEditor.activeLineAriaCurrent).toBe("true");

			// 4. TextLooks narrow 240px Russian inspector (2-col responsive grid + applied check badge + proper RU CTA)
			expect(res.metrics.textLooks.wordArtTileW).toBeGreaterThanOrEqual(95);
			expect(res.metrics.textLooks.activeTileHasBadge).toBe(true);
			expect(res.metrics.textLooks.activeTileAriaPressed).toBe("true");
			expect(res.metrics.textLooks.applyAllText).toBe("Применить ко всем субтитрам");
			expect(res.metrics.textLooks.applyAllOverflows).toBe(false);

			// 5. LookTile active badge + reduced motion compliance
			expect(res.metrics.lookTile.hasAppliedBadge).toBe(true);
			expect(res.metrics.lookTile.ariaPressed).toBe("true");
			expect(res.metrics.lookTile.dataActive).toBe("true");
			expect(res.metrics.lookTile.hasWipeAnimationUnderReducedMotion).toBe(false);

			// 6. Keyboard Before/After active state (Space hold & release) + symmetric preview bypass/restore
			expect(res.beforeAfterKeyboard.initialPressed).toBe("false");
			expect(res.beforeAfterKeyboard.heldPressed).toBe("true");
			expect(res.beforeAfterKeyboard.heldActiveAttr).toBe("true");
			expect(res.beforeAfterKeyboard.heldHasBadge).toBe(true);
			expect(res.beforeAfterKeyboard.heldBgDifferent).toBe(true);
			expect(res.beforeAfterKeyboard.releasedPressed).toBe("false");
			expect(res.beforeAfterKeyboard.previewCalls).toBe(1);
			expect(res.beforeAfterKeyboard.discardCalls).toBe(1);

			// 7. SelectedCutSection narrow 240px Russian layout
			expect(res.metrics.selectedCut.durLabelText).toBe("Длительность");
			expect(res.metrics.selectedCut.doneBtnText).toBe("Готово");
			expect(res.metrics.selectedCut.anyButtonOverflows).toBe(false);

			// 8. SoundRowView active-playing highlight + zero layout jump + tabular-nums
			expect(res.metrics.soundRows.playingDataAttr).toBe("true");
			expect(res.metrics.soundRows.playingHasBadge).toBe(true);
			expect(res.metrics.soundRows.playBtnPressed).toBe("true");
			expect(res.metrics.soundRows.bgDistinctFromIdle).toBe(true);
			expect(res.metrics.soundRows.heightDeltaPx).toBe(0);
			expect(res.metrics.soundRows.widthDeltaPx).toBe(0);
			expect(res.metrics.soundRows.subTabularNums).toContain("tabular-nums");
		},
		30_000,
	);

	test.if(hasChrome)(
		"positive control at 1440×900 wide inspector: 3-column text looks & single-row caption editor bars",
		async () => {
			const res = await withBrowserFixture(
				{
					width: 1440,
					height: 900,
					stubs: COMMON_STUBS,
					entrySource: `
						import React from "react";
						import { createRoot } from "react-dom/client";
						import { setLanguage } from "@/i18n";
						import { CaptionEditor } from "@/subtitles/components/caption-editor";
						import { WordArtSection } from "@/components/editor/panels/properties/sections/text-looks";

						document.documentElement.classList.add("dark");
						setLanguage("ru");

						const captionEl = {
							id: "c1", type: "text", name: "c1", startTime: 0, duration: 1000000, trimStart: 0,
							params: { content: "Привет", color: "#ffffff", "stroke.enabled": false, "shadow.enabled": false, "gradient.enabled": false },
						};

						function App() {
							return (
								<div id="wide-inspector" className="@container/insp" style={{ width: 380, padding: "8px 16px" }}>
									<CaptionEditor element={captionEl} trackId="t1" />
									<div style={{ margin: "0 -16px" }}>
										<WordArtSection element={captionEl} trackId="t1" />
									</div>
								</div>
							);
						}

						createRoot(document.getElementById("root")).render(<App />);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(200);
					return session.evaluate<{
						findRowSameLine: boolean;
						translateRowSameLine: boolean;
						wordArtColumns: number;
					}>(`(() => {
						const insp = document.getElementById("wide-inspector");
						const findY = Math.round(insp.querySelector("[data-caption-find]").getBoundingClientRect().top);
						const replBtnY = Math.round(insp.querySelector("[data-caption-replace-all]").getBoundingClientRect().top);
						const langY = Math.round(insp.querySelector("[data-caption-translate-language]").getBoundingClientRect().top);
						const transBtnY = Math.round(insp.querySelector("[data-caption-translate]").getBoundingClientRect().top);
						const tiles = [...insp.querySelectorAll("[data-word-art-tile]")];
						const firstRowY = Math.round(tiles[0].getBoundingClientRect().top);
						const cols = tiles.filter(t => Math.abs(Math.round(t.getBoundingClientRect().top) - firstRowY) <= 2).length;
						return {
							findRowSameLine: Math.abs(findY - replBtnY) <= 4,
							translateRowSameLine: Math.abs(langY - transBtnY) <= 4,
							wordArtColumns: cols,
						};
					})()`);
				},
			);

			expect(res.findRowSameLine).toBe(true);
			expect(res.translateRowSameLine).toBe(true);
			expect(res.wordArtColumns).toBe(3);
		},
		30_000,
	);

	test.if(hasChrome)(
		"QA #1 regression: caption-style & lut-import buttons activate cleanly on Enter without data-asset-tile interception or tile-selection stamping",
		async () => {
			const {
				"@/components/editor/panels/assets/tile-activation": _omitTileAct,
				"@/effects/components/tile-selection": _omitTileSel,
				...baseStubs
			} = COMMON_STUBS;
			const res = await withBrowserFixture(
				{
					width: 720,
					height: 600,
					stubs: {
						...baseStubs,
						"@/text/components/preset-thumb": "export const TextTile = () => null; export const tileStillUrl = () => \"\";",
						"../caption-tile": "export const CAPTION_SAMPLE_SECONDS = 1; export const captionStill = () => null; export const captionTileElement = () => ({});",
						"../motion-looks": "export const CAPTION_THEMES = []; export const captionScene = () => ({}); export const captionTheme = () => \"plain\";",
						"../template-groups": "export const TEMPLATE_GROUPS = [];",
						"@/presets/components/create-preset": "export const CreatePresetTile = () => null;",
						"@/presets/actions": "export const designCaptionStyle = async () => ({ id: \"u1\", name: \"User\", params: {} });",
						"@/presets/user-presets": "export const isUserPresetId = () => false; export const useUserPresets = Object.assign((s) => s({ captions: [] }), { getState: () => ({ captions: [], addCaption: () => {}, remove: () => null, restore: () => {} }) });",
						"../styles": `
							export const CAPTION_STYLES = [
								{ id: "hormozi", name: "Yellow pop", params: { color: "#ffd60a" } },
								{ id: "clean", name: "Minimal", params: { color: "#ffffff" } },
							];
							export const captionStylesFor = () => CAPTION_STYLES;
							let styleId = "hormozi";
							const listeners = new Set();
							export const useCaptionStyleStore = (sel) => {
								const [, tick] = (window.__reactUseState || ((x) => [x, () => {}]))(0);
								return sel({
									styleId,
									setStyleId: (next) => {
										styleId = next;
										window.__pickedCaptionStyles = [...(window.__pickedCaptionStyles || []), next];
										for (const fn of listeners) fn();
									},
								});
							};
						`,
						"@/components/editor/panels/properties/reveal": "export const revealClipColor = () => {};",
						"./fx-browser": "export const FxBrowser = () => null;",
					},
					entrySource: `
						import React from "react";
						import { createRoot } from "react-dom/client";
						import { CaptionStyleGallery } from "@/subtitles/components/caption-styles";
						import { FiltersView } from "@/effects/components/filters-view";
						import { handleTileKey, setCurrentTile } from "@/keyboard/navigation";
						import "@/effects/components/tile-selection";

						window.__setCurrentTile = setCurrentTile;
						window.__handleTileKey = handleTileKey;

						createRoot(document.getElementById("root")).render(
							<div data-panel="" data-assets-panel="" style={{ width: 320 }}>
								<CaptionStyleGallery />
								<FiltersView />
							</div>
						);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(250);
					return session.evaluate<{
						captionHasAssetTile: boolean;
						lutImportHasAssetTile: boolean;
						adjustmentHasAssetTile: boolean;
						captionDblClicks: number;
						captionPickedStyles: string[];
						captionStampedBoxShadow: string;
						lutImportDblClicks: number;
						lutFileInputClicks: number;
						lutImportStampedBoxShadow: string;
					}>(`(async () => {
						const sleep = (ms) => new Promise(r => setTimeout(r, ms));
						const captionBtn = document.querySelector('[data-caption-style="clean"]');
						const lutBtn = document.querySelector('[data-lut-import]');
						const adjBtn = document.querySelector('[data-adjustment-tile]');
						const fileInput = lutBtn.parentElement.querySelector('input[type="file"]');

						let captionDblClicks = 0;
						captionBtn.addEventListener("dblclick", () => { captionDblClicks++; });
						let lutImportDblClicks = 0;
						lutBtn.addEventListener("dblclick", () => { lutImportDblClicks++; });
						let lutFileInputClicks = 0;
						fileInput.click = () => { lutFileInputClicks++; };

						// Verify Enter via keyboard navigation triggers onClick (NOT dblclick interception) and does not stamp box-shadow
						window.__setCurrentTile(captionBtn);
						window.__handleTileKey(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
						await sleep(40);
						const captionStampedBoxShadow = captionBtn.style.boxShadow;

						window.__setCurrentTile(lutBtn);
						window.__handleTileKey(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
						await sleep(40);
						const lutImportStampedBoxShadow = lutBtn.style.boxShadow;

						return {
							captionHasAssetTile: captionBtn.hasAttribute("data-asset-tile"),
							lutImportHasAssetTile: lutBtn.hasAttribute("data-asset-tile"),
							adjustmentHasAssetTile: adjBtn.hasAttribute("data-asset-tile"),
							captionDblClicks,
							captionPickedStyles: window.__pickedCaptionStyles || [],
							captionStampedBoxShadow,
							lutImportDblClicks,
							lutFileInputClicks,
							lutImportStampedBoxShadow,
						};
					})()`);
				},
			);

			expect(res.captionHasAssetTile).toBe(false);
			expect(res.lutImportHasAssetTile).toBe(false);
			// Positive control: double-click tile keeps data-asset-tile via tileActivation()
			expect(res.adjustmentHasAssetTile).toBe(true);
			expect(res.captionDblClicks).toBe(0);
			expect(res.captionPickedStyles).toContain("clean");
			expect(res.captionStampedBoxShadow).toBe("");
			expect(res.lutImportDblClicks).toBe(0);
			expect(res.lutFileInputClicks).toBe(1);
			expect(res.lutImportStampedBoxShadow).toBe("");
		},
		30_000,
	);

	test.if(hasChrome)(
		"QA #2 regression: [data-color-before] ignores Shift keyup, cleans up on window blur & visibilitychange, and resyncs after cancelInteraction without deadlock",
		async () => {
			const { "@/editor/cancel-interaction": _omitCancel, ...stubsWithRealCancel } = COMMON_STUBS;
			const res = await withBrowserFixture(
				{
					width: 480,
					height: 400,
					stubs: stubsWithRealCancel,
					entrySource: `
						import React from "react";
						import { createRoot } from "react-dom/client";
						import { ColorControls } from "@/effects/components/adjustment-view";
						import { cancelInteraction } from "@/editor/cancel-interaction";

						window.__cancelInteraction = cancelInteraction;
						// Track active window blur & document visibilitychange listeners
						window.__activeBlur = 0;
						window.__activeVis = 0;
						const origWinAdd = window.addEventListener.bind(window);
						const origWinRem = window.removeEventListener.bind(window);
						const origDocAdd = document.addEventListener.bind(document);
						const origDocRem = document.removeEventListener.bind(document);
						window.addEventListener = (type, fn, opts) => { if (type === "blur") window.__activeBlur++; return origWinAdd(type, fn, opts); };
						window.removeEventListener = (type, fn, opts) => { if (type === "blur") window.__activeBlur--; return origWinRem(type, fn, opts); };
						document.addEventListener = (type, fn, opts) => { if (type === "visibilitychange") window.__activeVis++; return origDocAdd(type, fn, opts); };
						document.removeEventListener = (type, fn, opts) => { if (type === "visibilitychange") window.__activeVis--; return origDocRem(type, fn, opts); };

						const colorTarget = {
							kind: "clip",
							trackId: "t1",
							element: { id: "v1", type: "video", name: "Clip", startTime: 0, duration: 1000000, trimStart: 0, effects: [] },
							effect: { id: "fx1", type: "color", enabled: true, params: { look: "tealOrange", lookIntensity: 100 } },
						};
						createRoot(document.getElementById("root")).render(<ColorControls target={colorTarget} />);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(200);
					return session.evaluate<{
						afterShift: { pressed: string | null; discards: number; blurListeners: number; visListeners: number };
						afterWindowBlur: { pressed: string | null; discards: number; blurListeners: number; visListeners: number };
						afterHidden: { pressed: string | null; discards: number; blurListeners: number; visListeners: number };
						afterCancel: { pressed: string | null; discards: number; blurListeners: number; visListeners: number };
						afterRehold: { pressed: string | null; previewCalls: number; blurListeners: number; visListeners: number };
						afterFinalRelease: { pressed: string | null; discards: number; blurListeners: number; visListeners: number };
					}>(`(async () => {
						const sleep = (ms) => new Promise(r => setTimeout(r, ms));
						const btn = document.querySelector("[data-color-before]");
						btn.focus();

						// 1. Hold Space, release unrelated Shift -> must stay pressed and NOT discard
						btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
						await sleep(30);
						btn.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true }));
						await sleep(30);
						const afterShift = {
							pressed: btn.getAttribute("aria-pressed"),
							discards: window.__discardCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};

						// 2. window blur while holding -> must discard, reset aria-pressed, and detach listeners
						window.dispatchEvent(new Event("blur"));
						await sleep(30);
						const afterWindowBlur = {
							pressed: btn.getAttribute("aria-pressed"),
							discards: window.__discardCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};

						// 3. Hold Enter, then document visibilitychange -> hidden -> must discard & detach
						btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
						await sleep(30);
						Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
						document.dispatchEvent(new Event("visibilitychange"));
						await sleep(30);
						const afterHidden = {
							pressed: btn.getAttribute("aria-pressed"),
							discards: window.__discardCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};
						Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });

						// 4. Hold Space, trigger cancelInteraction() (Escape) -> must resync state AND allow subsequent re-hold
						btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
						await sleep(30);
						window.__cancelInteraction();
						await sleep(30);
						const afterCancel = {
							pressed: btn.getAttribute("aria-pressed"),
							discards: window.__discardCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};

						btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
						await sleep(30);
						const afterRehold = {
							pressed: btn.getAttribute("aria-pressed"),
							previewCalls: window.__previewCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};

						btn.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
						await sleep(30);
						const afterFinalRelease = {
							pressed: btn.getAttribute("aria-pressed"),
							discards: window.__discardCalls || 0,
							blurListeners: window.__activeBlur,
							visListeners: window.__activeVis,
						};

						return { afterShift, afterWindowBlur, afterHidden, afterCancel, afterRehold, afterFinalRelease };
					})()`);
				},
			);

			// Unrelated Shift keyup keeps hold active
			expect(res.afterShift.pressed).toBe("true");
			expect(res.afterShift.discards).toBe(0);
			expect(res.afterShift.blurListeners).toBe(1);
			expect(res.afterShift.visListeners).toBe(1);

			// Window blur releases & removes listeners
			expect(res.afterWindowBlur.pressed).toBe("false");
			expect(res.afterWindowBlur.discards).toBe(1);
			expect(res.afterWindowBlur.blurListeners).toBe(0);
			expect(res.afterWindowBlur.visListeners).toBe(0);

			// visibilitychange (hidden) releases & removes listeners
			expect(res.afterHidden.pressed).toBe("false");
			expect(res.afterHidden.discards).toBe(2);
			expect(res.afterHidden.blurListeners).toBe(0);
			expect(res.afterHidden.visListeners).toBe(0);

			// cancelInteraction() resyncs state, removes listeners, and does NOT deadlock subsequent Space hold
			expect(res.afterCancel.pressed).toBe("false");
			expect(res.afterCancel.discards).toBe(3);
			expect(res.afterCancel.blurListeners).toBe(0);
			expect(res.afterCancel.visListeners).toBe(0);

			expect(res.afterRehold.pressed).toBe("true");
			expect(res.afterRehold.previewCalls).toBe(4);
			expect(res.afterRehold.blurListeners).toBe(1);
			expect(res.afterRehold.visListeners).toBe(1);

			expect(res.afterFinalRelease.pressed).toBe("false");
			expect(res.afterFinalRelease.discards).toBe(4);
			expect(res.afterFinalRelease.blurListeners).toBe(0);
			expect(res.afterFinalRelease.visListeners).toBe(0);
		},
		30_000,
	);

	test.if(hasChrome)(
		"QA #3 regression: live data-gz-motion='reduced' & OS matchMedia stop AnimatedPresetLabel rAF, disable LoudnessBar transition, and gate FxThumbnail hover",
		async () => {
			const fxSpyStub = `
				import React from "react";
				export const FxThumbnail = ({ cacheKey, hovered }) =>
					React.createElement("div", { "data-fx-thumb": cacheKey, "data-fx-hovered": String(hovered) });
			`;
			const res = await withBrowserFixture(
				{
					width: 480,
					height: 400,
					stubs: {
						...COMMON_STUBS,
						"./fx-thumbnail": fxSpyStub,
						"@/effects/components/fx-thumbnail": fxSpyStub,
						"@hugeicons/core-free-icons": `
							const noop = null;
							export const Alert02Icon=noop,MoreHorizontalIcon=noop,Cancel01Icon=noop,Maximize01Icon=noop,Minimize01Icon=noop,Tick02Icon=noop,
							ArrowDown01Icon=noop,ArrowUp01Icon=noop,ArrowRight01Icon=noop,CircleIcon=noop,ViewIcon=noop,ViewOffSlashIcon=noop,
							ArrowTurnBackwardIcon=noop,PauseIcon=noop,PlayIcon=noop,Add01Icon=noop,Search01Icon=noop,StarIcon=noop,
							CheckmarkCircle02Icon=noop,ArrowLeftRightIcon=noop,Loading03Icon=noop,ColorPickerIcon=noop;
						`,
						"@/media/level-meter": "export const meterFraction = (v) => 0.5;",
						"../actions": "export const isBringing = () => false; export const resetMaster = () => {}; export const runBringToTarget = () => {};",
						"../bring": "export const cancelBringToTarget = () => {};",
						"../live": "export const liveLoudness = () => ({ want: () => () => {}, subscribe: () => () => {}, reading: () => ({ running: false, momentary: -70 }) });",
						"../master": "export const isNoMaster = () => true; export const masterOf = () => null;",
						"../measure": "export const cancelMeasure = () => {}; export const freshMeasure = () => ({}); export const measureTimeline = async () => null; export const useTimelineLoudness = () => null;",
						"../target-pref": "export const setTarget = () => {}; export const useTarget = () => -14;",
						"../targets": "export const DESTINATIONS = []; export const TARGET_MAX = -8; export const TARGET_MIN = -24; export const ceilingFor = () => -1; export const formatDelta = () => \"\"; export const formatLufs = () => \"\"; export const formatTarget = () => \"\"; export const isDestination = () => false; export const isOnTarget = () => false;",
						"../ui": "export const Ring = () => null; export const Seal = () => null;",
						"../ui-store": "export const useSoundUi = () => ({});",
						"../features": "export const SOUND_MIXER = true;",
						"../console/store": "export const useConsole = () => ({});",
						"../diagnostics": "",
					},
					entrySource: `
						import React, { useState } from "react";
						import { createRoot } from "react-dom/client";
						import { AnimatedPresetLabel } from "@/text/components/anim-preview";
						import { LoudnessBar } from "@/sound/meter/loudness";
						import { StackLookTile } from "@/effects/components/adjustment-view";
						import { TransitionTile } from "@/transitions/components/assets-view";

						// Controllable matchMedia mock for OS prefers-reduced-motion live change testing
						let osReduced = false;
						const mqListeners = new Set();
						const origMatchMedia = window.matchMedia.bind(window);
						window.matchMedia = (q) => {
							if (q === "(prefers-reduced-motion: reduce)") {
								return {
									get matches() { return osReduced; },
									media: q,
									addEventListener: (_e, fn) => mqListeners.add(fn),
									removeEventListener: (_e, fn) => mqListeners.delete(fn),
								};
							}
							return origMatchMedia(q);
						};
						window.__setOsReduced = (next) => {
							osReduced = next;
							for (const fn of [...mqListeners]) fn({ matches: next });
						};

						// Spy MutationObserver disconnects to verify unmount cleanup
						window.__moCreated = 0;
						window.__moDisconnected = 0;
						const OrigMO = window.MutationObserver;
						window.MutationObserver = class extends OrigMO {
							constructor(cb) {
								super(cb);
								window.__moCreated++;
							}
							disconnect() {
								window.__moDisconnected++;
								return super.disconnect();
							}
						};

						const transitionDef = { type: "crossfade", name: "Cross Dissolve", category: "Overlay", defaultDuration: 0.5, params: [] };
						const studioLook = { id: "cine", name: "Cinema", effects: [], skipped: [] };

						function Harness() {
							const [mounted, setMounted] = useState(true);
							window.__unmountAll = () => setMounted(false);
							if (!mounted) return null;
							return (
								<div>
									<div id="anim-wrap"><AnimatedPresetLabel slot="in" kind="fade" label="Fade" hovered={true} /></div>
									<div id="loudness-wrap" style={{ position: "relative", height: 80, width: 20 }}><LoudnessBar top={0} bottom={0} /></div>
									<div id="trans-wrap" style={{ width: 80 }}><TransitionTile definition={transitionDef} active={false} photo="" /></div>
									<div id="stack-wrap" style={{ width: 80 }}><StackLookTile look={studioLook} onPick={() => {}} /></div>
								</div>
							);
						}
						createRoot(document.getElementById("root")).render(<Harness />);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(220);
					return session.evaluate<{
						normal: {
							animHasInlineTransform: boolean;
							loudnessTransition: string;
							transHovered: string | null;
							stackHovered: string | null;
						};
						afterGzMotionReduced: {
							animInlineStyle: string | null;
							loudnessTransition: string;
							transHovered: string | null;
							stackHovered: string | null;
						};
						afterOsReduced: {
							animInlineStyle: string | null;
							transHovered: string | null;
							stackHovered: string | null;
						};
						afterUnmount: {
							moCreated: number;
							moDisconnected: number;
						};
					}>(`(async () => {
						const sleep = (ms) => new Promise(r => setTimeout(r, ms));
						const transBtn = document.querySelector("#trans-wrap button");
						const stackBtn = document.querySelector("#stack-wrap button");
						// Hover TransitionTile (mouse path) and focus StackLookTile (keyboard path) simultaneously
						transBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
						stackBtn.focus();
						await sleep(80);

						const animSpan = () => document.querySelector("#anim-wrap span");
						const loudnessFill = () => document.querySelector("#loudness-wrap [data-loudness-bar] > div:nth-child(2)");
						const transThumb = () => document.querySelector('[data-fx-thumb="crossfade"]');
						const stackThumb = () => document.querySelector('[data-fx-thumb="look:cine"]');

						const normal = {
							animHasInlineTransform: Boolean(animSpan().getAttribute("style")?.includes("transform")),
							loudnessTransition: getComputedStyle(loudnessFill()).transitionProperty,
							transHovered: transThumb().getAttribute("data-fx-hovered"),
							stackHovered: stackThumb().getAttribute("data-fx-hovered"),
						};

						// Toggle data-gz-motion="reduced" LIVE while hovered/focused
						document.documentElement.setAttribute("data-gz-motion", "reduced");
						await sleep(120);
						const afterGzMotionReduced = {
							animInlineStyle: animSpan().getAttribute("style"),
							loudnessTransition: getComputedStyle(loudnessFill()).transitionProperty,
							transHovered: transThumb().getAttribute("data-fx-hovered"),
							stackHovered: stackThumb().getAttribute("data-fx-hovered"),
						};

						// Clear data-gz-motion, then toggle OS prefers-reduced-motion via matchMedia change
						document.documentElement.removeAttribute("data-gz-motion");
						await sleep(100);
						window.__setOsReduced(true);
						await sleep(120);
						const afterOsReduced = {
							animInlineStyle: animSpan().getAttribute("style"),
							transHovered: transThumb().getAttribute("data-fx-hovered"),
							stackHovered: stackThumb().getAttribute("data-fx-hovered"),
						};

						// Unmount and confirm every created MutationObserver was disconnected
						window.__unmountAll();
						await sleep(50);
						const afterUnmount = {
							moCreated: window.__moCreated,
							moDisconnected: window.__moDisconnected,
						};

						return { normal, afterGzMotionReduced, afterOsReduced, afterUnmount };
					})()`);
				},
			);

			// Positive controls under normal motion
			expect(res.normal.animHasInlineTransform).toBe(true);
			expect(res.normal.loudnessTransition).toContain("transform");
			expect(res.normal.transHovered).toBe("true");
			expect(res.normal.stackHovered).toBe("true");

			// Live html[data-gz-motion="reduced"] immediately halts all three
			expect(res.afterGzMotionReduced.animInlineStyle ?? "").toBe("");
			expect(res.afterGzMotionReduced.loudnessTransition).toBe("none");
			expect(res.afterGzMotionReduced.transHovered).toBe("false");
			expect(res.afterGzMotionReduced.stackHovered).toBe("false");

			// Live OS prefers-reduced-motion change immediately halts rAF & hover shader previews
			expect(res.afterOsReduced.animInlineStyle ?? "").toBe("");
			expect(res.afterOsReduced.transHovered).toBe("false");
			expect(res.afterOsReduced.stackHovered).toBe("false");

			// Observer cleanup on unmount (zero leaks)
			expect(res.afterUnmount.moCreated).toBeGreaterThanOrEqual(3);
			expect(res.afterUnmount.moDisconnected).toBeGreaterThanOrEqual(res.afterUnmount.moCreated);
		},
		30_000,
	);

	test.if(hasChrome)(
		"QA #4 regression: PurposeChips re-measures cleanly on EN -> RU switch and long overflow selection at 315px without clipping 'Ещё'",
		async () => {
			const res = await withBrowserFixture(
				{
					width: 480,
					height: 300,
					stubs: {
						...COMMON_STUBS,
						"@hugeicons/core-free-icons": `
							const n = null;
							export const Add01Icon=n,ArrowDown01Icon=n,ArrowLeft01Icon=n,ArrowRight01Icon=n,Cancel01Icon=n,CircleIcon=n,
							CloudDownloadIcon=n,Loading03Icon=n,MoreHorizontalIcon=n,PauseIcon=n,PlayIcon=n,StarIcon=n,Tick02Icon=n,ViewIcon=n,ViewOffSlashIcon=n;
						`,
						"@/library/client": "export const buildLibraryClip = () => ({}); export const isFavourite = () => false; export const rememberRecent = () => {}; export const toggleFavourite = () => {}; export const useLibraryUserState = () => ({ favourites: [], recent: [] });",
						"@/library/downloads": "export const isAutoPrefetchSuppressed = () => true; export const kickDownloads = () => {}; export const onLibraryAvailabilityInvalidated = () => () => {}; export const prefetchInView = () => {}; export const useRowDownload = () => ({ status: \"ready\", progress: 1 });",
						"@/library/missing": "export const useMissingLibrary = Object.assign(() => null, { getState: () => ({ replacing: null, startReplace: () => {} }) });",
						"@/library/peaks": "export const useRowPeaks = () => null;",
						"@/library/types": "export const libraryFileUrl = () => \"\";",
						"@/search/smart": "export const smartFilter = ({ items }) => items; export const smartScore = () => 1;",
						"@/sounds/preview": "export const preview = { stop: () => {}, toggle: () => {} }; export const usePreviewId = () => null; export const usePreviewProgress = () => 0;",
						"@/components/editor/panels/assets/source-switch": "export const SourceSwitch = () => null; export const useSearchSource = () => ({ pick: \"library\", setPick: () => {} });",
						"./web-audio": "export const WebAudioRows = () => null;",
					},
					entrySource: `
						import React, { useState } from "react";
						import { createRoot } from "react-dom/client";
						import { setLanguage } from "@/i18n";
						import { PurposeChips } from "@/sounds/components/library-view";

						window.__setLanguage = setLanguage;
						const MAIN = [
							{ label: "Whoosh", words: ["whoosh"] },
							{ label: "Impacts", words: ["impact"] },
							{ label: "Pops & UI", words: ["pop"] },
							{ label: "Risers", words: ["riser"] },
							{ label: "Glitch", words: ["glitch"] },
							{ label: "Funny", words: ["funny"] },
							{ label: "Ambience", words: ["ambience"] },
						];
						const MORE = [
							{ label: "Musical stings", words: ["sting"] },
							{ label: "Crowd & people", words: ["crowd"] },
						];

						function App() {
							const [purpose, setPurpose] = useState(null);
							window.__pickOverflow = () => setPurpose(MORE[0]);
							return (
								<div style={{ width: 315, padding: 0 }}>
									<PurposeChips main={MAIN} more={MORE} purpose={purpose} onPick={setPurpose} />
								</div>
							);
						}
						createRoot(document.getElementById("root")).render(<App />);
						window.__ready = true;
					`,
				},
				async (session) => {
					await session.wait(200);
					return session.evaluate<{
						en: { clientWidth: number; scrollWidth: number; moreText: string; moreRight: number; rowRight: number; visibleChips: string[] };
						ru: { clientWidth: number; scrollWidth: number; moreText: string; moreRight: number; rowRight: number; visibleChips: string[] };
						ruLongOverflow: { clientWidth: number; scrollWidth: number; moreText: string; moreRight: number; rowRight: number; visibleChips: string[] };
						backToEn: { clientWidth: number; scrollWidth: number; moreText: string; moreRight: number; rowRight: number; visibleChips: string[] };
					}>(`(async () => {
						const sleep = (ms) => new Promise(r => setTimeout(r, ms));
						const read = () => {
							const row = document.querySelector("[data-purpose-chips]");
							const buttons = [...row.querySelectorAll("button")];
							const moreBtn = buttons[buttons.length - 1];
							const rRect = row.getBoundingClientRect();
							const mRect = moreBtn.getBoundingClientRect();
							const visibleChips = buttons.slice(0, -1).filter(b => !b.className.includes("invisible")).map(b => b.textContent?.trim() ?? "");
							return {
								clientWidth: row.clientWidth,
								scrollWidth: row.scrollWidth,
								moreText: moreBtn.textContent?.trim() ?? "",
								moreRight: Math.ceil(mRect.right),
								rowRight: Math.ceil(rRect.right),
								visibleChips,
							};
						};
						const en = read();
						window.__setLanguage("ru");
						await sleep(80);
						const ru = read();
						window.__pickOverflow();
						await sleep(80);
						const ruLongOverflow = read();
						window.__setLanguage("en");
						await sleep(80);
						const backToEn = read();
						return { en, ru, ruLongOverflow, backToEn };
					})()`);
				},
			);

			// Positive control in EN at 315px
			expect(res.en.clientWidth).toBe(315);
			expect(res.en.scrollWidth).toBeLessThanOrEqual(res.en.clientWidth);
			expect(res.en.moreText).toBe("More");
			expect(res.en.moreRight).toBeLessThanOrEqual(res.en.rowRight);

			// Switch EN -> RU at 315px: re-measures cleanly and NEVER clips "Ещё"
			expect(res.ru.clientWidth).toBe(315);
			expect(res.ru.scrollWidth).toBeLessThanOrEqual(res.ru.clientWidth);
			expect(res.ru.moreText).toBe("Ещё");
			expect(res.ru.moreRight).toBeLessThanOrEqual(res.ru.rowRight);
			expect(res.ru.visibleChips.length).toBeLessThan(res.en.visibleChips.length);

			// Selecting long overflow label in RU re-measures cleanly and NEVER clips
			expect(res.ruLongOverflow.scrollWidth).toBeLessThanOrEqual(res.ruLongOverflow.clientWidth);
			expect(res.ruLongOverflow.moreText.length).toBeGreaterThan(4);
			expect(res.ruLongOverflow.moreRight).toBeLessThanOrEqual(res.ruLongOverflow.rowRight);

			// Round-trip RU -> EN re-measures cleanly without clipping
			expect(res.backToEn.scrollWidth).toBeLessThanOrEqual(res.backToEn.clientWidth);
			expect(res.backToEn.moreRight).toBeLessThanOrEqual(res.backToEn.rowRight);
		},
		30_000,
	);
});

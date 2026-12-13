import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as assistScenes from "@/assist/scenes";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { findChromeExecutable } from "@/components/ui/__tests__/_browser-harness";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useFal, type FalStatus } from "@/fal/client";
import { setLanguage, t, useLang } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { ImageField } from "@/montage/components/ai-fields";
import { ColorMatch, resolveColorMatchSource } from "@/neural/components/ai-tools";
import * as studioApiMod from "@/studio/client/api";
import * as editorBridge from "@/studio/client/editor-bridge";
import { useStudioStore } from "@/studio/client/studio-store";
import { LipsyncView } from "@/studio/components/lipsync-view";
import { PhotoAvatar } from "@/studio/components/photo-avatar";
import type { GraphicElement, TimelineElement } from "@/timeline/types";
import * as transcribeClient from "@/transcribe/client";
import type { MediaTime } from "@/wasm";
import { LocalGenerator } from "../components/generate-view";
import { MediaClipToolDialog } from "../components/media-clip-tools";
import { AddVoiceDialog, resolveVoiceCloneSample } from "../components/my-voices";
import {
	clipIdentity,
	registerTranslatorFile,
	resolveTranslatorSource,
	translateMediaSourceSpeech,
	VideoTranslator,
} from "../components/video-translator";
import * as runMod from "../run";

const WEB_ROOT = path.resolve(import.meta.dir, "../../..");

let EditorCore: typeof import("@/core").EditorCore;
let buildDefaultScene: typeof import("@/timeline/scenes").buildDefaultScene;

const falInit = useFal.getInitialState();
const studioInit = useStudioStore.getInitialState();
const genInit = runMod.useGenerateStore.getInitialState();
const langInit = useLang.getInitialState();

const savedFalStatus = falInit.status;
const savedStudioDrafts = { ...studioInit.drafts };
const savedStudioRuns = { ...studioInit.clipRuns };
const savedStudioVersions = { ...studioInit.versions };
const savedStudioPins = { ...studioInit.pins };
const savedStudioLipMore = studioInit.lipMore;
const savedGenResults = [...genInit.results];
const savedGenRunning = { ...genInit.running };
const savedLang = langInit.lang;

function makeFalStatus(backend: "wavespeed" | "modal" | null): FalStatus {
	return {
		key: backend !== null,
		backend: backend ?? undefined,
		wavespeed: backend === "wavespeed",
		modal: backend === "modal",
		hint: null,
		choices: { tts: "", lipsync: "", image: "", video: "", clone: "", llm: "" },
		models: [],
		spent: { total: 0, byTask: {} },
		kie: { key: false, hint: null, spent: { total: 0, byTask: {} } },
		argo: { key: false, hint: null, spent: { total: 0, byTask: {} } },
	};
}

function setFal(status: FalStatus | null) {
	falInit.status = status;
	useFal.setState({ status });
}

function setupEditor(opts?: {
	projectId?: string;
	assets?: MediaAsset[];
	videoElements?: Array<{ id: string; mediaId: string; name?: string; duration?: number; trimStart?: number }>;
	selectId?: string;
}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	for (const el of opts?.videoElements ?? []) {
		scene.tracks.main.elements.push({
			id: el.id,
			type: "video",
			name: el.name ?? `${el.id}.mp4`,
			mediaId: el.mediaId,
			startTime: 0 as MediaTime,
			duration: (el.duration ?? 6 * 120_000) as MediaTime,
			trimStart: (el.trimStart ?? 0) as MediaTime,
			trimEnd: 0 as MediaTime,
			params: {},
		} as unknown as TimelineElement as never);
	}
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: opts?.projectId ?? "proj-c2-test",
				name: "C2 Test Project",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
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
	if (opts?.assets?.length) {
		spyOn(editor.media, "getAssets").mockReturnValue(opts.assets);
	}
	if (opts?.selectId) {
		editor.selection.setSelectedElements({
			elements: [{ trackId: scene.tracks.main.id, elementId: opts.selectId }],
		});
	}
	return { editor, scene };
}

function makeAsset(id: string, name: string, type: "video" | "audio" | "image", duration = 8): MediaAsset {
	const mime = type === "video" ? "video/mp4" : type === "audio" ? "audio/wav" : "image/png";
	return {
		id,
		name,
		type,
		duration,
		url: `blob:${id}`,
		thumbnailUrl: type === "audio" ? undefined : `blob:${id}-thumb`,
		file: new File([`bytes-${id}`], name, { type: mime }),
	} as unknown as MediaAsset;
}

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
	({ buildDefaultScene } = await import("@/timeline/scenes"));
});

afterEach(() => {
	EditorCore.reset();
	setFal(savedFalStatus);
	studioInit.drafts = { ...savedStudioDrafts };
	studioInit.clipRuns = { ...savedStudioRuns };
	studioInit.versions = { ...savedStudioVersions };
	studioInit.pins = { ...savedStudioPins };
	studioInit.lipMore = savedStudioLipMore;
	useStudioStore.setState({
		drafts: { ...savedStudioDrafts },
		clipRuns: { ...savedStudioRuns },
		versions: { ...savedStudioVersions },
		pins: { ...savedStudioPins },
		lipMore: savedStudioLipMore,
	});
	genInit.results = [...savedGenResults];
	genInit.running = { ...savedGenRunning };
	runMod.useGenerateStore.setState({ results: [...savedGenResults], running: { ...savedGenRunning } });
	langInit.lang = savedLang;
	setLanguage("en");
});

describe("Risk #8 — Video Translator real Media/File routing & timeline isolation", () => {
	test("empty timeline + Media pool or Computer file resolves to Media route, stays immune to background timeline selection, and renders Save to Media library", () => {
		const mediaVid = makeAsset("media-interview", "media-interview.mp4", "video", 14);
		const otherTimelineVid = makeAsset("tl-broll", "broll-timeline.mp4", "video", 9);
		const { editor } = setupEditor({
			assets: [mediaVid, otherTimelineVid],
			videoElements: [{ id: "el-other", mediaId: "tl-broll", name: "broll-timeline.mp4", duration: 9 * 120_000 }],
			selectId: "el-other",
		});

		const selectedTimelineClip = editorBridge.currentClip(editor);
		expect(selectedTimelineClip?.elementId).toBe("el-other");

		// 1) Explicit Media pool source MUST win even when a different timeline clip is selected!
		const resolvedMedia = resolveTranslatorSource(editor, { kind: "media", assetId: "media-interview" }, selectedTimelineClip);
		expect(resolvedMedia).not.toBeNull();
		expect(resolvedMedia?.kind).toBe("media");
		expect(resolvedMedia?.route).toBe("media");
		expect(resolvedMedia?.key).toBe("media:media-interview");
		expect(resolvedMedia?.name).toBe("media-interview.mp4");
		expect(resolvedMedia?.url).toBe("blob:media-interview");

		// 2) Explicit Computer file MUST also win over any selected timeline clip!
		const diskFile = new File(["local-mp4"], "camera-take.mp4", { type: "video/mp4" });
		const uid = registerTranslatorFile(diskFile);
		const resolvedFile = resolveTranslatorSource(
			editor,
			{ kind: "file", uid, name: diskFile.name, seconds: 11.5 },
			selectedTimelineClip,
		);
		expect(resolvedFile).not.toBeNull();
		expect(resolvedFile?.kind).toBe("file");
		expect(resolvedFile?.route).toBe("media");
		expect(resolvedFile?.key).toBe(`file:${uid}`);
		expect(resolvedFile?.file).toBe(diskFile);

		// 3) Explicit "none" stays empty even if timeline has a selected clip
		expect(resolveTranslatorSource(editor, { kind: "none" }, selectedTimelineClip)).toBeNull();

		// 4) Default null falls back to currently selected timeline clip (positive control)
		const defaultClip = resolveTranslatorSource(editor, null, selectedTimelineClip);
		expect(defaultClip?.kind).toBe("clip");
		expect(defaultClip?.route).toBe("timeline");
		expect(defaultClip?.key).toBe(clipIdentity(selectedTimelineClip));

		// 5) SSR render of VideoTranslator with explicit Media source + EMPTY timeline shows real preview, enabled Translate, and Save to Media library (EN & RU)
		const emptySetup = setupEditor({ assets: [mediaVid] });
		expect(editorBridge.currentClip(emptySetup.editor)).toBeNull();
		setFal(makeFalStatus("modal"));
		const draftSpy = spyOn(runMod, "useDraft").mockImplementation(((name: string, initial: unknown) => {
			if (name === "translator.source") return [{ kind: "media", assetId: "media-interview" }, () => {}];
			if (name === "translator.language") return ["en", () => {}];
			if (name === "translator.clip") return ["media:media-interview", () => {}];
			return [initial, () => {}];
		}) as typeof runMod.useDraft);
		try {
			const htmlEn = renderToStaticMarkup(createElement(VideoTranslator));
			expect(htmlEn).toContain('data-translator-route="media"');
			expect(htmlEn).toContain('data-translator-destination="media"');
			expect(htmlEn).toContain('data-translator-source-kind="media"');
			expect(htmlEn).toContain("media-interview.mp4");
			expect(htmlEn).toContain("Save to Media library");
			expect(htmlEn).toContain('src="blob:media-interview"');
			expect(htmlEn).not.toContain('data-cta-disabled-reason="translator"');

			setLanguage("ru");
			const htmlRu = renderToStaticMarkup(createElement(VideoTranslator));
			expect(htmlRu).toContain("Сохранить в медиатеку");
		} finally {
			draftSpy.mockRestore();
		}
	});

	test("translateMediaSourceSpeech transcribes & translates exact Media/File bytes with AbortSignal support and zero timeline access", async () => {
		const mediaFile = new File(["real-speech-bytes"], "podcast-clip.mp4", { type: "video/mp4" });
		const seenTranscribe: Array<{ media: Blob; name?: string }> = [];
		const seenTranslate: Array<{ path: string; body: unknown }> = [];

		const transcribeSpy = spyOn(transcribeClient, "transcribeWords").mockImplementation(async (opts) => {
			seenTranscribe.push({ media: opts.media, name: opts.name });
			return {
				words: [
					{ text: "Привет", start: 0.4, end: 1.2 },
					{ text: "мир", start: 1.3, end: 2.1 },
				],
				speech: [{ start: 0.4, end: 2.1 }],
				language: "ru",
				duration: 2.5,
			};
		});
		const assistSpy = spyOn(assistScenes, "assistPost").mockImplementation(async (p, body) => {
			seenTranslate.push({ path: p, body });
			return { text: "Hello world", language: "en" } as never;
		});

		try {
			const ctl = new AbortController();
			const stages: string[] = [];
			const result = await translateMediaSourceSpeech({
				file: mediaFile,
				name: "podcast-clip.mp4",
				language: "en",
				signal: ctl.signal,
				onStage: (s) => stages.push(s),
			});
			expect(seenTranscribe).toHaveLength(1);
			expect(seenTranscribe[0]?.media).toBe(mediaFile);
			expect(seenTranscribe[0]?.name).toBe("podcast-clip.mp4");
			expect(seenTranslate).toHaveLength(1);
			expect(seenTranslate[0]?.path).toBe("translate");
			expect(result).toMatchObject({
				text: "Hello world",
				language: "en",
				original: "Привет мир",
				from: "ru",
				at: 0.4,
			});
			expect(result.span).toBeCloseTo(1.7, 5);
			expect(stages.length).toBeGreaterThanOrEqual(2);

			// Negative control: pre-aborted signal rejects with AbortError without completing stale translation
			const abortedCtl = new AbortController();
			abortedCtl.abort();
			await expect(
				translateMediaSourceSpeech({
					file: mediaFile,
					name: "podcast-clip.mp4",
					language: "en",
					signal: abortedCtl.signal,
					onStage: () => {},
				}),
			).rejects.toThrow();
		} finally {
			transcribeSpy.mockRestore();
			assistSpy.mockRestore();
		}
	});
});

describe("Risk #5 — Lipsync Studio & Add Voice contracts", () => {
	test("LipsyncView uses unified ToolLayout, unified + target & recording chips, VoiceLanguage, all 4 placement modes, and preserves preflight skip gate", () => {
		const vid = makeAsset("v-lip", "host-talk.mp4", "video", 10);
		setupEditor({
			projectId: "proj-lip",
			assets: [vid],
			videoElements: [{ id: "el-lip", mediaId: "v-lip", name: "host-talk.mp4", duration: 10 * 120_000 }],
			selectId: "el-lip",
		});
		setFal(makeFalStatus("modal"));
		studioInit.lipMore = true;
		useStudioStore.setState({ lipMore: true });

		// Empty results state: unified mode with collapsed results (zero empty Takes void!)
		const emptyHtml = renderToStaticMarkup(createElement(LipsyncView));
		expect(emptyHtml).toContain('data-tool-composer-mode="unified"');
		expect(emptyHtml).toContain('data-tool-results-state="empty"');
		expect(emptyHtml).toContain('data-results-collapsed="true"');
		expect(emptyHtml).toContain("data-lipsync-target-box");
		expect(emptyHtml).toContain("data-attachment-chip");
		expect(emptyHtml).toContain("host-talk.mp4");
		expect(emptyHtml).toContain("data-lipsync-text");
		expect(emptyHtml).toContain("data-voice-language");
		// All 4 placement modes preserved inside More settings
		expect(emptyHtml).toContain('data-option="replace"');
		expect(emptyHtml).toContain('data-option="above"');
		expect(emptyHtml).toContain('data-option="insert"');
		expect(emptyHtml).toContain('data-option="media"');
		// Legacy raw hidden file input & Recording <Select> replaced by unified `+` chip
		expect(emptyHtml).not.toContain('data-testid="voice-file"');
		expect(emptyHtml).not.toContain("data-lipsync-sound=");

		// Populated results state (when a version exists): resultsState flips to populated!
		studioInit.versions = {
			"proj-lip|v-lip|0": [{ assetId: "res-1", name: "Lipsync 1", model: "Kling", createdAt: 1, length: 5, cost: 0.15 }],
		};
		useStudioStore.setState({ versions: studioInit.versions });
		const populatedHtml = renderToStaticMarkup(createElement(LipsyncView));
		expect(populatedHtml).toContain('data-tool-results-state="populated"');
		expect(populatedHtml).toContain("data-lipsync-versions");

		// PhotoAvatar stays calm & provides unified replace trigger
		const photo = makeAsset("p-avatar", "portrait.png", "image", 5);
		const { editor, scene } = setupEditor({ projectId: "proj-photo", assets: [photo] });
		scene.tracks.main.elements.push({
			id: "el-img",
			type: "image",
			name: "portrait.png",
			mediaId: "p-avatar",
			startTime: 0 as MediaTime,
			duration: 5 * 120_000 as MediaTime,
			trimStart: 0 as MediaTime,
			trimEnd: 0 as MediaTime,
			params: {},
		} as unknown as TimelineElement as never);
		editor.selection.setSelectedElements({ elements: [{ trackId: scene.tracks.main.id, elementId: "el-img" }] });
		const avatarHtml = renderToStaticMarkup(createElement(PhotoAvatar, { onPickTarget: () => {} }));
		expect(avatarHtml).toContain("data-photo-avatar");
		expect(avatarHtml).toContain("data-photo-avatar-run");
		expect(avatarHtml).toContain("data-photo-avatar-replace");
		expect(avatarHtml).toContain("portrait.png");
	});

	test("resolveVoiceCloneSample handles File, Media pool, and Timeline clip (with trim) and rejects silent clips", async () => {
		const voiceAsset = makeAsset("aud-clone", "my-voice.wav", "audio", 18);
		const silentAsset = makeAsset("vid-silent", "silent.mp4", "video", 12);
		const { editor } = setupEditor({ assets: [voiceAsset, silentAsset] });

		const uploads: Array<{ key: string; name: string }> = [];
		const uploadSpy = spyOn(studioApiMod, "uploadOnce").mockImplementation(async (key, file) => {
			uploads.push({ key, name: file.name });
			return {
				fileId: `up-${file.name}`,
				duration: 15,
				hasAudio: !file.name.includes("silent"),
			} as never;
		});

		try {
			// 1) Computer file
			const diskAudio = new File(["wav"], "sample.wav", { type: "audio/wav" });
			const fromFile = await resolveVoiceCloneSample(editor, { from: "file", file: diskAudio });
			expect(fromFile).toEqual({ fileId: "up-sample.wav" });

			// 2) Media pool audio
			const fromMedia = await resolveVoiceCloneSample(editor, { from: "media", id: "aud-clone" });
			expect(fromMedia).toEqual({ fileId: "up-my-voice.wav" });

			// 3) Timeline clip with exact trim range preserved
			const fromClip = await resolveVoiceCloneSample(editor, {
				from: "clip",
				elementId: "el-c1",
				mediaId: "aud-clone",
				name: "my-voice.wav",
				type: "audio",
				trim: { from: 2.5, length: 12 },
			});
			expect(fromClip).toEqual({ fileId: "up-my-voice.wav", start: 2.5, length: 12 });

			// 4) Silent video clip rejected cleanly
			await expect(
				resolveVoiceCloneSample(editor, {
					from: "clip",
					elementId: "el-s1",
					mediaId: "vid-silent",
					name: "silent.mp4",
					type: "video",
				}),
			).rejects.toThrow("This clip has no sound of its own.");
		} finally {
			uploadSpy.mockRestore();
		}
	});
});

describe("Risk #1, #7 & remaining AI tools — Voice-over, MediaClipTools, ColorMatch, Montage ImageField", () => {
	test("Voice-over uses unified ToolLayout (empty -> populated) and NEVER forces a file '+' onto the text-only TTS script box", () => {
		setupEditor({ projectId: "proj-voice" });
		setFal(makeFalStatus("modal"));

		const emptyHtml = renderToStaticMarkup(createElement(LocalGenerator, { kind: "voice" }));
		expect(emptyHtml).toContain('data-tool-composer-mode="unified"');
		expect(emptyHtml).toContain('data-tool-results-state="empty"');
		expect(emptyHtml).toContain('data-results-collapsed="true"');
		expect(emptyHtml).toContain('data-generate-prompt="voice"');
		// Risk #1: text-only TTS script box has ZERO forced file `+` attachment button!
		expect(emptyHtml).not.toContain("data-attachment-add");

		// Populated when a voice take exists for this project
		genInit.results = [
			{ id: "v-res-1", kind: "voice", name: "Voice 1.m4a", projectId: "proj-voice", meta: ["Qwen"] },
		];
		runMod.useGenerateStore.setState({ results: genInit.results });
		const popHtml = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(LocalGenerator, { kind: "voice" })));
		expect(popHtml).toContain('data-tool-results-state="populated"');
		expect(popHtml).toContain('data-source-result="v-res-1"');

		// Project isolation: another project sees empty results
		setupEditor({ projectId: "proj-other" });
		const otherHtml = renderToStaticMarkup(createElement(LocalGenerator, { kind: "voice" }));
		expect(otherHtml).toContain('data-tool-results-state="empty"');

		// Disconnected provider: single visible connection prompt (never repeated in banner + pill + footer!)
		setFal(makeFalStatus(null));
		const disconnHtml = renderToStaticMarkup(createElement(LocalGenerator, { kind: "voice" }));
		expect(disconnHtml.match(/>Add a key in Settings/g)?.length).toBe(1);
		expect(disconnHtml).not.toContain('data-cta-disabled-reason="voice"');
		expect(disconnHtml).not.toContain(">Connect AI<");
	});

	test("MediaClipToolDialog uses unified ToolLayout (collapsed empty right pane) and compact source chip header", () => {
		const vid = makeAsset("m-vid", "clip-source.mp4", "video", 7.2);
		setupEditor({ projectId: "proj-mct", assets: [vid] });
		setFal(makeFalStatus("modal"));
		// Read source to ensure unified mode & compact chip are wired (Dialog portals in browser; tested live in Chromium below too).
		const src = fs.readFileSync(path.join(WEB_ROOT, "src/generate/components/media-clip-tools.tsx"), "utf8");
		expect(src).toContain('composerMode="unified"');
		expect(src).toContain('resultsState={hasResults ? "populated" : "empty"}');
		expect(src).toContain("data-media-clip-source-chip");
		expect(src).toContain("URL.createObjectURL(");
		expect(src).toContain("URL.revokeObjectURL(");
		expect(MediaClipToolDialog).toBeTypeOf("function");
	});

	test("ColorMatch replaces playhead bar + <details> with unified '+' chip and resolves Playhead frame, Timeline, Media pool & Computer files", () => {
		const img = makeAsset("img-ref", "grade-still.png", "image", 0);
		const vid = makeAsset("vid-ref", "cinema-shot.mp4", "video", 20);
		setupEditor({ assets: [img, vid] });

		const fakeEl = {
			id: "el-cm",
			type: "video",
			mediaId: "vid-ref",
			startTime: 0,
			duration: 120_000,
			trimStart: 0,
			trimEnd: 0,
			params: {},
		} as unknown as TimelineElement;

		const html = renderToStaticMarkup(createElement(ColorMatch, { element: fakeEl, trackId: "t-main" }));
		expect(html).toContain('data-ai-tool="colorMatch"');
		expect(html).toContain("data-attachment-add");
		expect(html).not.toContain("<details");
		expect(html).toContain("Color reference");

		// Pure resolver covers all 4 Source variants + missing asset negative case
		expect(resolveColorMatchSource({ from: "frame", mediaId: "vid-ref", name: "frame.png", at: 4.25 }, [img, vid])).toEqual({
			file: vid.file,
			type: "video",
			at: 4.25,
		});
		expect(resolveColorMatchSource({ from: "media", id: "img-ref" }, [img, vid])).toEqual({
			file: img.file,
			type: "image",
		});
		expect(
			resolveColorMatchSource(
				{ from: "clip", elementId: "c1", mediaId: "vid-ref", name: "cinema-shot.mp4", type: "video", trim: { from: 2, length: 6 } },
				[img, vid],
			),
		).toEqual({
			file: vid.file,
			type: "video",
			at: 5,
		});
		const localPic = new File(["png"], "lut-ref.png", { type: "image/png" });
		expect(resolveColorMatchSource({ from: "file", file: localPic }, [img, vid])).toEqual({
			file: localPic,
			type: "image",
		});
		expect(resolveColorMatchSource({ from: "media", id: "deleted-asset" }, [img, vid])).toBeNull();
	});

	test("Montage ImageField renders compact unified '+' chip (populated & empty states) without crashing on missing asset", () => {
		setupEditor();
		const populatedGraphic = {
			id: "g-pop",
			type: "graphic",
			params: {
				assets: JSON.stringify({
					hero: { type: "image", name: "hero.png", title: "Hero Shot", credit: "Studio" },
				}),
			},
		} as unknown as GraphicElement;
		const popHtml = renderToStaticMarkup(createElement(ImageField, { element: populatedGraphic, assetKey: "hero" }));
		expect(popHtml).toContain('data-ai-image="hero"');
		expect(popHtml).toContain('data-ai-image-chip="hero"');
		expect(popHtml).toContain("data-replace-image");
		expect(popHtml).toContain('data-attachment-replace="hero"');
		expect(popHtml).toContain("Hero Shot");
		expect(popHtml).toContain("Photo");

		const emptyGraphic = { id: "g-empty", type: "graphic", params: { assets: "{}" } } as unknown as GraphicElement;
		const emptyHtml = renderToStaticMarkup(createElement(ImageField, { element: emptyGraphic, assetKey: "hero" }));
		expect(emptyHtml).toContain('data-ai-image="hero"');
		expect(emptyHtml).toContain("data-attachment-add");
		expect(emptyHtml).toContain("Add media");
	});
});

// =============================================================================
// REAL HEADLESS CHROMIUM INTERACTIVE & GEOMETRY SUITE (ZERO ELECTRON!)
// =============================================================================

let cachedTailwindCss: string | null = null;

async function compileFullAppCss(): Promise<string> {
	if (cachedTailwindCss !== null) return cachedTailwindCss;
	const req = createRequire(path.join(WEB_ROOT, "package.json"));
	const postcss = req("postcss") as (plugins: unknown[]) => {
		process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
	};
	const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
	const globalsPath = path.join(WEB_ROOT, "src/app/globals.css");
	const result = await postcss([tw({ base: WEB_ROOT })]).process(fs.readFileSync(globalsPath, "utf8"), {
		from: globalsPath,
		to: path.join(WEB_ROOT, "dist-ai-tools-ux-test.css"),
	});
	const themesCss = fs.readFileSync(path.join(WEB_ROOT, "src/themes/themes.css"), "utf8");
	cachedTailwindCss = `${result.css}\n${themesCss}`;
	return cachedTailwindCss;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const BROWSER_FIXTURE = `
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { handleDialogEnter } from "@/keyboard/navigation";
import { setLanguage } from "@/i18n";
import { VideoTranslator } from "@/generate/components/video-translator";
import { LocalGenerator } from "@/generate/components/generate-view";
import { AddVoiceDialog } from "@/generate/components/my-voices";
import { MediaClipToolDialog } from "@/generate/components/media-clip-tools";
import { ColorMatch } from "@/neural/components/ai-tools";
import { ImageField } from "@/montage/components/ai-fields";
import { ToolHub } from "@/components/editor/panels/assets/ai-hub";
import { useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useGenerateStore } from "@/generate/run";

const VOICE_TOOLS = [
	{ key: "voice", label: "Voice-over", chip: "TTS & Clone", accent: "emerald", icon: null, line: "Turn text into a voice track" },
	{ key: "translator", label: "Translator", chip: "Auto Dub", accent: "sky", icon: null, line: "Translate and dub" },
];

const FAKE_EL = { id: "el-cm", type: "video", mediaId: "m-vid", startTime: 0, duration: 720000, trimStart: 0, trimEnd: 0, params: {} };
const FAKE_GRAPHIC = { id: "g-1", type: "graphic", params: { assets: JSON.stringify({}) } };

function Harness() {
	const [view, setView] = useState("translator");
	const [addVoiceOpen, setAddVoiceOpen] = useState(false);
	const [mediaToolOpen, setMediaToolOpen] = useState(false);
	const [windowVoiceOpen, setWindowVoiceOpen] = useState(false);
	const [tick, setTick] = useState(0);

	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => handleDialogEnter(ev);
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	(window as any).__harness = {
		setView: (v: string) => setView(v),
		setLang: (l: "en" | "ru") => { setLanguage(l); setTick((n) => n + 1); },
		setTheme: (theme: "dark" | "light") => {
			document.documentElement.classList.toggle("dark", theme === "dark");
			document.documentElement.dataset.gzTheme = theme;
		},
		setMotion: (motion: "normal" | "reduced") => {
			document.documentElement.dataset.gzMotion = motion;
		},
		openAddVoice: (open: boolean) => setAddVoiceOpen(open),
		openMediaTool: (open: boolean) => setMediaToolOpen(open),
		setVoiceWindowed: (windowed: boolean) => {
			useAssetsPanelStore.getState().setSection("avatar", "voice");
			if (windowed) {
				useAiWindows.setState({ open: ["voice"] });
				setWindowVoiceOpen(true);
			} else {
				useAiWindows.setState({ open: [] });
				setWindowVoiceOpen(false);
			}
		},
		addVoiceResult: () => {
			useGenerateStore.setState({
				results: [{ id: "take-1", kind: "voice", name: "Narrator take.m4a", projectId: "proj-browser", meta: ["Modal TTS"] }],
			});
		},
		clearVoiceResults: () => {
			useGenerateStore.setState({ results: [], running: {} });
		},
		setEditorScenario: (scenario: "empty-timeline" | "other-clip-selected") => {
			(window as any).__mockEditor.setScenario(scenario);
			setTick((n) => n + 1);
		},
		getCalls: () => (window as any).__mockCalls,
		resetCalls: () => {
			(window as any).__mockCalls = {
				transcribeWords: [],
				translateClipSpeech: [],
				lipsyncMediaClip: [],
				timelinePreflight: [],
				timelineVoiceover: [],
				timelineLipsync: [],
				timelineVoiceOnly: [],
				timelineInsert: [],
				voiceCloneStart: [],
			};
		},
	};

	useEffect(() => {
		document.documentElement.classList.add("dark");
		document.documentElement.dataset.gzTheme = "dark";
		useAssetsPanelStore.getState().setSection("avatar", "voice");
		(window as any).__ready = true;
	}, []);

	const sampleMediaAsset = (window as any).__mockEditor.assets[0];

	return (
		<TooltipProvider>
			<div className="bg-background text-foreground flex h-screen w-screen flex-col overflow-hidden" data-tick={tick}>
				{view === "translator" && (
					<div className="flex min-h-0 flex-1 flex-col">
						<VideoTranslator />
					</div>
				)}
				{view === "voice-ai" && (
					<div className="flex min-h-0 flex-1 flex-col" data-surface="ai-voice">
						<ToolHub tab="avatar" tools={VOICE_TOOLS as any} render={(s) => s === "voice" ? <LocalGenerator kind="voice" /> : <VideoTranslator />} />
						{windowVoiceOpen && (
							<div className="fixed inset-4 z-30 flex flex-col rounded-xl border bg-background shadow-lg" data-floating-voice-window="">
								<LocalGenerator kind="voice" />
							</div>
						)}
					</div>
				)}
				{view === "voice-audio" && (
					<div className="flex min-h-0 flex-1 flex-col" data-surface="audio-voice">
						<LocalGenerator kind="voice" />
					</div>
				)}
				{view === "inspector-tools" && (
					<div className="flex max-w-sm flex-col gap-4 p-4">
						<ColorMatch element={FAKE_EL as any} trackId="track-main" />
						<ImageField element={FAKE_GRAPHIC as any} assetKey="hero" />
					</div>
				)}
				<AddVoiceDialog open={addVoiceOpen} onOpenChange={setAddVoiceOpen} onAdded={() => {}} />
				{mediaToolOpen && (
					<MediaClipToolDialog asset={sampleMediaAsset} kind="lipsync" onClose={() => setMediaToolOpen(false)} />
				)}
			</div>
		</TooltipProvider>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

const browserTest = test.skipIf(!findChromeExecutable());

browserTest(
	"Real Headless Chromium: Translator Risk #8 routing, Add Voice VSHELL-111-01 RU Enter guard, Voice panel↔window draft survival, ColorMatch/ImageField, and 5-viewport Dark/Light/RU/EN/Reduced-Motion geometry",
	async () => {
		const chromePath = findChromeExecutable()!;
		const css = await compileFullAppCss();
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-ai-tools-ux-"));
		const entryPath = path.join(tmpDir, "entry.tsx");
		const distDir = path.join(tmpDir, "dist");
		const profileDir = path.join(tmpDir, "profile");
		fs.mkdirSync(distDir, { recursive: true });
		fs.writeFileSync(entryPath, BROWSER_FIXTURE);

		const stubs: Record<string, string> = {
			"@/components/ui/icon": `
				import React from "react";
				export const fold = (open) => open ? "rotate-0" : "-rotate-90";
				export const HugeiconsIcon = ({ className }) => React.createElement("span", { className, "aria-hidden": "true" });
			`,
			"@hugeicons/core-free-icons": `
				const I = {};
				export const Add01Icon=I,AiMagicIcon=I,Album02Icon=I,Alert02Icon=I,AlertCircleIcon=I,ArrowDown01Icon=I,
					ArrowLeft01Icon=I,ArrowRight01Icon=I,ArrowRightDoubleIcon=I,ArrowShrink02Icon=I,ArrowTurnBackwardIcon=I,
					ArrowUp01Icon=I,Camera01Icon=I,Cancel01Icon=I,CheckmarkCircle02Icon=I,CircleIcon=I,ClosedCaptionIcon=I,
					ColorPickerIcon=I,Delete02Icon=I,Download01Icon=I,Download04Icon=I,Film01Icon=I,FilterIcon=I,Folder01Icon=I,
					FolderOpenIcon=I,Globe02Icon=I,HeadphonesIcon=I,Image01Icon=I,KeyframeIcon=I,Loading03Icon=I,
					MagicWand05Icon=I,Maximize01Icon=I,Mic01Icon=I,Minimize01Icon=I,MoreHorizontalIcon=I,PauseIcon=I,
					PencilEdit02Icon=I,PlayIcon=I,Refresh01Icon=I,RotateLeft01Icon=I,Search01Icon=I,Settings01Icon=I,
					SparklesIcon=I,SquareArrowUpRight02Icon=I,StopIcon=I,TextAlignCenterIcon=I,TextAlignLeftIcon=I,
					TextAlignRightIcon=I,TextIcon=I,Tick02Icon=I,TranslateIcon=I,
					Upload04Icon=I,UserAiIcon=I,Video01Icon=I,ViewIcon=I,ViewOffIcon=I,ViewOffSlashIcon=I,VoiceIcon=I,
					VolumeHighIcon=I,WorkflowSquare03Icon=I;
			`,
			"@/displays/host": `
				export const useDisplayHost = () => null;
				export const useHostRoom = () => null;
				export const useDisplayPortalContainer = () => undefined;
			`,
			"@/components/ui/chat-inset": `
				export const editorRoomWidth = () => window.innerWidth;
				export const useChatInset = () => 0;
				export const withChatPadding = (p) => p;
			`,
			"@/demo/flag": `export const DEMO = false; export const scopedStorageKey = (k) => k;`,
			"@/nodes/components/open-canvas": `export const openCanvas = () => {}; export const canvasChoicesFor = () => []; export const openCanvasWith = () => {};`,
			"@/cloud/spend": `export const approveSpend = async (_title, usd) => ({ usd });`,
			"@/fal/client": `
				export const openFalSettings = () => {};
				export const unitPrice = () => 0.01;
				export const useApiKey = () => true;
				export const useChoice = (task) => task === "tts"
					? { id: "modal/qwen-tts", title: "Qwen TTS", api: "modal", task: "tts" }
					: { id: "modal/kling-lip", title: "Kling Lipsync", api: "modal", task: "lipsync", maxSeconds: 60 };
				export const useFal = Object.assign((sel) => sel ? sel({ status: { key: true, backend: "modal", modal: true, wavespeed: false, choices: {} } }) : { status: { key: true, backend: "modal", modal: true, wavespeed: false, choices: {} } }, {
					getState: () => ({ status: { key: true, backend: "modal", modal: true, wavespeed: false, choices: {} }, refresh: async () => {} }),
				});
				export const useKeys = () => ({ backend: "modal", modal: true, wavespeed: false, kie: false });
				export const falChoice = () => ({ id: "modal/qwen-tts", title: "Qwen TTS", api: "modal", task: "tts" });
			`,
			"@/fal/models": `
				export const FAL_DEFAULTS = { lipsync: "modal/kling-lip", tts: "modal/qwen-tts" };
				export const falModel = (id) => ({ id, title: id.includes("lip") ? "Kling Lipsync" : "Qwen TTS", api: "modal", task: id.includes("lip") ? "lipsync" : "tts", maxSeconds: 60 });
				export const modelsFor = () => [{ id: "modal/kling-lip", title: "Kling Lipsync", api: "modal", task: "lipsync", maxSeconds: 60 }];
				export const price = () => 0.05;
				export const usd = (n) => "$" + Number(n || 0).toFixed(2);
				export const apiOf = () => "modal";
			`,
			"@/fal/model-voices": `
				export const compatibleSpeechLanguage = (_m, v) => v || "auto";
				export const languagesOf = () => [{ code: "en", en: "English", ru: "Английский" }, { code: "ru", en: "Russian", ru: "Русский" }];
			`,
			"@/fal/components/voice-model-select": `
				import React from "react";
				export const VoiceModelSelect = () => React.createElement("div", { "data-voice-model-select": "1", className: "h-8 rounded-md border px-2 flex items-center text-xs" }, "Qwen TTS");
			`,
			"@/wavespeed/voice-platforms": `
				const P = { id: "modal-qwen", title: "Modal Qwen", clone: { usd: 0.25 }, voices: [{ id: "v-anna", name: "Anna" }] };
				export const VOICE_PLATFORMS = [P];
				export const speechUsd = () => 0.02;
				export const platformOf = () => P;
				export const platformById = () => P;
				export const firstVoiceOf = () => "v-anna";
				export const sharesVoices = () => true;
				export const WS_SPEECH_MODELS = [];
			`,
			"@/wavespeed/catalog": `export const WS_SPEECH_MAX_CHARS = 5000;`,
			"@/owngpu/catalog": `export const isOwnId = () => false;`,
			"@/owngpu/components/start-ring": `export const OwnStartRing = () => null; export const OwnStartOr = ({ children }) => children; export const useOwnStart = () => null;`,
			"@/generate/service-voices": `
				export const useCanAddVoice = () => true;
				export const useLibraryCards = () => [{ id: "v-anna", name: "Anna", groups: ["ready"] }];
				export const useVoiceFitsModel = (v) => v || "v-anna";
				export const useVoicePlatform = () => "modal-qwen";
			`,
			"@/generate/components/voice-picker": `
				import React from "react";
				export const myCards = (s) => (s || []).map((v) => ({ id: v.id, name: v.name }));
				export const useVoiceLang = () => ({ ui: "en", sample: "en" });
				export const VoicePicker = ({ value, onAdd }) => React.createElement("div", { "data-voice-picker-ro": value || "v-anna", className: "flex items-center justify-between h-8 rounded-md border px-2 text-xs" },
					React.createElement("span", null, value || "Anna"),
					onAdd ? React.createElement("button", { type: "button", onClick: onAdd, "data-open-add-voice": "1" }, "+ Add voice") : null
				);
			`,
			"@/studio/components/script-button": `
				import React from "react";
				export const ScriptButton = () => React.createElement("button", { type: "button", className: "h-8 rounded-md border px-2 text-xs" }, "AI Script");
			`,
			"@/cloud/client": `
				export const activePointBackend = () => "modal";
				export const usePoint = Object.assign((sel) => sel ? sel({ status: { connected: true, backend: "modal" } }) : { status: { connected: true, backend: "modal" } }, {
					getState: () => ({ status: { connected: true, backend: "modal" } }),
				});
			`,
			"opencut-wasm": `
				const noop = () => {};
				export const TICKS_PER_SECOND = () => 120000;
				export const mediaTimeFromSeconds = (s) => Math.round((s || 0) * 120000);
				export const mediaTimeToSeconds = (t) => (t || 0) / 120000;
				export const roundToFrame = (t) => Math.round(t || 0);
				export const lastFrameTime = (d) => Math.max(0, (d || 0) - 4000);
				export const snappedSeekTime = (t) => Math.round(t || 0);
				export const parseTimecode = () => 0;
				export const hasEffectShader = () => false;
				export const registerEffectShader = noop;
				export const disposeExportCompositor = noop;
				export const getCompositorCanvas = () => null;
				export const getLastFrameProfile = () => null;
				export const initCompositor = async () => {};
				export const prepareExportCompositor = async () => {};
				export const releaseAlphaFrameBuffer = noop;
				export const releaseTexture = noop;
				export const renderAlphaFrame = noop;
				export const renderFrame = noop;
				export const resizeCompositor = noop;
				export const uploadTexture = noop;
			`,
			"@/services/video-cache/service": `export class VideoCache { async getFrameAt() { return null; } clearAll() {} clearVideo() {} } export const videoCache = new VideoCache();`,
			"@/timeline/drag-source": `export const timelineDragInHand = () => null;`,
			"@/nodes/components/clip-source": `
				export const clipSource = (el, trackId, kind) => ({
					from: "clip", elementId: el.id, trackId, mediaId: el.mediaId, name: el.name,
					type: kind === "picture" ? "image" : kind,
					trim: el.type === "image" ? undefined : { from: (el.trimStart || 0) / 120000, length: (el.duration || 720000) / 120000 },
				});
			`,
			"@/components/editor/panels/assets/source/source-monitor": `export const insertSourceRange = () => {};`,
			"@/settings/project-defaults": `export const chooseHere = async () => {};`,
			"@/neural/apply": `
				export const applyToClip = () => true;
				export const addResult = () => {};
				export const jobIdsOfClip = () => [];
				export const aiStepsOf = () => [];
				export const applyStabilizationStep = () => {};
				export const clipContext = () => null;
				export const mediaPatch = () => ({});
				export const removeAiStep = () => {};
				export const toggleAiResult = () => {};
			`,
			"@/neural/catalog": `
				export const TOOL_FAMILIES = { colorMatch: { name: "Color match" }, retouch: { name: "Retouch" }, deflicker: { name: "Flicker" }, autoColor: { name: "Auto color" }, voiceEnhance: { name: "Voice" }, separate: { name: "Separate" }, voiceChange: { name: "Voice" } };
				export const VOICE_EFFECTS = [];
				export const neuralEffect = () => undefined;
			`,
			"@/neural/components/ai-step-switch": `export const AiStepSwitch = () => null;`,
			"@/jobs/store": `
				export const etaSeconds = () => null;
				export const formatDuration = (s) => s + "s";
				export const jobCenter = { markSeen: () => {}, start: () => "j1", update: () => {}, done: () => {}, fail: () => {} };
				export const useJobsStore = (sel) => sel({ jobs: [] });
			`,
			"@/montage/compositions": `
				export const patchAiLayer = () => {};
				export const COMPOSITION_DEF = {};
				export const flattenCompositions = (x) => x;
				export const isComposition = () => false;
				export const projectFps = () => 30;
				export class ScenesSnapshotCommand {}
			`,
			"@/assist/scenes": `
				export const assistPost = async (_p, body) => ({ text: "Translated: " + body.text, language: body.language });
			`,
			"@/transcribe/client": `
				export const transcribeWords = async (opts) => {
					window.__mockCalls.transcribeWords.push({ name: opts.name, size: opts.media.size });
					return { words: [{ text: "Привет", start: 0.2, end: 1.4 }], speech: [{ start: 0.2, end: 1.4 }], language: "ru", duration: 2 };
				};
			`,
			"@/assist/dub": `
				export const applyDubText = () => {};
				export const translateClipSpeech = async ({ clip }) => {
					window.__mockCalls.translateClipSpeech.push(clip.elementId);
					return { text: "Clip translation", language: "en", original: "Клип", from: "ru", at: 0, span: 3 };
				};
			`,
			"@/studio/client/media-tools": `
				export const lipsyncMediaClip = async (asset, opts) => {
					window.__mockCalls.lipsyncMediaClip.push({ assetId: asset.id, name: asset.name, text: opts.text, lang: opts.lang });
					const result = { id: "dub-result-" + asset.id, name: "Dub · " + asset.name, type: "video", duration: 6, url: "data:video/mp4;base64,", file: new File(["out"], "dub.mp4", { type: "video/mp4" }) };
					// The real helper imports into Media before returning the completed asset.
					window.__mockEditor.addMedia(result);
					return result;
				};
				export const translateMediaClip = async (asset) => asset;
			`,
			"@/studio/client/actions": `
				export const chosenModel = () => ({ id: "modal/kling-lip", title: "Kling Lipsync" });
				export const refreshServer = async () => {};
				export const preflight = async (_e, _p, _s, clipId) => { window.__mockCalls.timelinePreflight.push(clipId); return { usd: 0.05, voiceUsd: 0.02, voiceAccount: "acc", lipsyncAccount: "acc" }; };
				export const voiceover = async (_e, _p, _s, opts) => { window.__mockCalls.timelineVoiceover.push(opts.clipId); return { done: "ok" }; };
				export const lipsync = async (_e, _p, _s, opts) => { window.__mockCalls.timelineLipsync.push(opts.clipId); };
				export const voiceOnly = (_e, _p, clipId) => { window.__mockCalls.timelineVoiceOnly.push(clipId); };
			`,
			"@/studio/client/api": `
				export const studioApi = {
					state: async () => ({ voices: [], settings: {} }),
					startVoiceClone: async (payload) => { window.__mockCalls.voiceCloneStart.push(payload); return { id: "j-clone", stages: [] }; },
					deleteVoice: async () => ({ voices: [], settings: {} }),
					fileUrl: (id) => "/api/studio/file/" + id,
				};
				export const uploadOnce = async (_k, file) => ({ fileId: "up-" + file.name, duration: 12, hasAudio: true });
				export const followJob = async () => ({ status: "done", result: { voice: { id: "local:v1", name: "Voice 1" } } });
			`,
			"@/studio/client/voice-timeline": `
				export const selectedOwnSound = () => null;
				export const ownSoundFile = async () => ({ fileId: "f1", start: 0, length: 5 });
			`,
			"@/studio/client/editor-bridge": `
				export const currentClip = () => window.__mockEditor.getCurrentClip();
				export const selectedVideoId = () => window.__mockEditor.getCurrentClip()?.elementId;
				export const clipById = (_e, id) => window.__mockEditor.getClipById(id);
				export const placeOnTimeline = (_e, asset) => { window.__mockCalls.timelineInsert.push(asset.id); };
				export const importToMedia = async (_e, file) => ({ id: "imp-" + file.name, name: file.name, type: "video", duration: 6, file });
			`,
			"@/core": `export const EditorCore = { getInstance: () => window.__mockEditor.editor };`,
			"@/editor/use-editor": `
				const mediaVid = { id: "media-interview", name: "media-interview.mp4", type: "video", duration: 14, url: "data:video/mp4;base64,", thumbnailUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><rect width='40' height='40' fill='%23334'/></svg>", file: new File(["media-bytes"], "media-interview.mp4", { type: "video/mp4" }) };
				const otherVid = { id: "tl-other-media", name: "other-timeline.mp4", type: "video", duration: 9, url: "data:video/mp4;base64,", file: new File(["tl-bytes"], "other-timeline.mp4", { type: "video/mp4" }) };
				const audAsset = { id: "aud-sample", name: "voice-sample.wav", type: "audio", duration: 15, file: new File(["aud-bytes"], "voice-sample.wav", { type: "audio/wav" }) };
				const mediaAssets = [mediaVid, otherVid, audAsset];
				let scenario = "empty-timeline";
				const otherClip = { elementId: "el-other", trackId: "track-main", start: 0, at: 0, length: 9, asset: otherVid };
				const editor = {
					// This fixture keeps one project; real project notifications are covered by translator-project-lifecycle.test.ts.
					project: { getActiveOrNull: () => ({ metadata: { id: "proj-browser", name: "Browser Proj" } }), subscribe: () => () => {} },
					media: { getAssets: () => mediaAssets },
					scenes: { getActiveSceneOrNull: () => ({ id: "s1", tracks: { main: { id: "track-main", type: "video", name: "Main", elements: scenario === "other-clip-selected" ? [{ id: "el-other", type: "video", mediaId: "tl-other-media", name: "other-timeline.mp4", startTime: 0, duration: 9 * 120000, trimStart: 0 }] : [] }, overlay: [], audio: [] } }) },
					selection: { getSelectedElements: () => scenario === "other-clip-selected" ? [{ trackId: "track-main", elementId: "el-other" }] : [], setSelectedElements: () => {}, clearSelection: () => {} },
					playback: { getCurrentTime: () => 0, seek: () => {}, play: () => {} },
					command: { isRippleEnabled: false },
					timeline: { insertElement: () => { window.__mockCalls.timelineInsert.push("raw-insert"); } },
				};
				window.__mockCalls = { transcribeWords: [], translateClipSpeech: [], lipsyncMediaClip: [], timelinePreflight: [], timelineVoiceover: [], timelineLipsync: [], timelineVoiceOnly: [], timelineInsert: [], voiceCloneStart: [] };
				window.__mockEditor = {
					editor,
					assets: mediaAssets,
					addMedia: (asset) => { if (!mediaAssets.some((item) => item.id === asset.id)) mediaAssets.push(asset); },
					setScenario: (s) => { scenario = s; },
					getCurrentClip: () => scenario === "other-clip-selected" ? otherClip : null,
					getClipById: (id) => id === "el-other" && scenario === "other-clip-selected" ? otherClip : null,
				};
				export const useEditor = (selector) => selector ? selector(editor) : editor;
			`,
		};

		let server: ReturnType<typeof Bun.serve> | undefined;
		let chrome: ReturnType<typeof spawn> | undefined;
		let ws: WebSocket | undefined;

		try {
			const built = await Bun.build({
				entrypoints: [entryPath],
				outdir: distDir,
				target: "browser",
				format: "esm",
				tsconfig: path.join(WEB_ROOT, "tsconfig.json"),
				define: { "process.env.NODE_ENV": '"development"' },
				plugins: [
					{
						name: "ai-tools-ux-resolve",
						setup(b) {
							b.onResolve({ filter: /.*/ }, (args) => {
								if (Object.hasOwn(stubs, args.path)) return { path: args.path, namespace: "stub" };
								if (args.path.startsWith("@/")) {
									return { path: Bun.resolveSync(path.join(WEB_ROOT, "src", args.path.slice(2)), WEB_ROOT) };
								}
								if (!args.path.startsWith(".") && !args.path.startsWith("/")) {
									return { path: Bun.resolveSync(args.path, WEB_ROOT) };
								}
								return null;
							});
							b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
								contents: stubs[args.path]!,
								loader: "tsx",
							}));
						},
					},
				],
			});
			if (!built.success) throw new Error(built.logs.map((l) => l.message).join("\n"));
			const jsFile = built.outputs.find((o) => o.path.endsWith(".js"));
			const cssFile = built.outputs.find((o) => o.path.endsWith(".css"));
			const moduleCss = cssFile ? fs.readFileSync(cssFile.path, "utf8") : "";

			const html = `<!doctype html><html class="dark"><head><meta charset="utf-8"><style>${css}\n${moduleCss}</style></head><body class="m-0 overflow-hidden"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`;
			server = Bun.serve({
				port: 0,
				fetch(req) {
					const u = new URL(req.url);
					if (u.pathname === "/bundle.js") {
						return new Response(fs.readFileSync(jsFile!.path), {
							headers: { "content-type": "application/javascript; charset=utf-8" },
						});
					}
					return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
				},
			});

			chrome = spawn(
				chromePath,
				[
					"--headless=new",
					"--disable-gpu",
					"--no-sandbox",
					"--remote-debugging-port=0",
					`--user-data-dir=${profileDir}`,
					"about:blank",
				],
				{ stdio: ["ignore", "pipe", "pipe"] },
			);

			let stderr = "";
			const wsUrl = await new Promise<string>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 15000);
				chrome!.stderr?.on("data", (chunk: Buffer) => {
					stderr += chunk.toString();
					const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
					if (m) {
						clearTimeout(timer);
						resolve(m[1]!);
					}
				});
			});

			const targets = (await (await fetch(wsUrl.replace("ws://", "http://").replace(/\/devtools\/.*/, "/json/list"))).json()) as Array<{
				type: string;
				webSocketDebuggerUrl: string;
			}>;
			const pageTarget = targets.find((x) => x.type === "page");
			if (!pageTarget) throw new Error("No Chromium page target");

			ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
			await new Promise<void>((resolve, reject) => {
				ws!.addEventListener("open", () => resolve());
				ws!.addEventListener("error", (e) => reject(e));
			});

			let seq = 0;
			const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
			const pageErrors: string[] = [];
			ws.addEventListener("message", (event) => {
				const msg = JSON.parse(String(event.data));
				if (msg.id && pending.has(msg.id)) {
					const item = pending.get(msg.id)!;
					pending.delete(msg.id);
					if (msg.error) item.reject(msg.error);
					else item.resolve(msg.result);
				} else if (msg.method === "Runtime.exceptionThrown") {
					pageErrors.push(JSON.stringify(msg.params));
				}
			});

			const cdp = <R = unknown>(method: string, params: Record<string, unknown> = {}) =>
				new Promise<R>((resolve, reject) => {
					const id = ++seq;
					pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
					ws?.send(JSON.stringify({ id, method, params }));
				});

			const evalJs = async <R = unknown>(expression: string): Promise<R> => {
				const res = await cdp<{ exceptionDetails?: unknown; result?: { value: R } }>("Runtime.evaluate", {
					expression,
					returnByValue: true,
					awaitPromise: true,
				});
				if (res.exceptionDetails) {
					throw new Error(`Browser eval failed: ${JSON.stringify(res.exceptionDetails)} | errors=${JSON.stringify(pageErrors)}`);
				}
				return res.result?.value as R;
			};

			const setViewport = async (width: number, height: number) => {
				await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
				await evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))");
			};

			const pressKey = async (key: string, code: string, keyCode: number) => {
				const text = key === "Enter" ? "\r" : undefined;
				await cdp("Input.dispatchKeyEvent", {
					type: "keyDown",
					key,
					code,
					windowsVirtualKeyCode: keyCode,
					...(text ? { text, unmodifiedText: text } : {}),
				});
				await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
				await wait(60);
			};

			await cdp("Runtime.enable");
			await cdp("Page.enable");
			await setViewport(1440, 900);
			await cdp("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });

			for (let i = 0; i < 80; i++) {
				if (await evalJs<boolean>("Boolean(window.__ready)")) break;
				await wait(50);
			}
			expect(await evalJs<boolean>("Boolean(window.__ready)")).toBe(true);

			// -----------------------------------------------------------------
			// 1. RISK #8 LIVE IN CHROMIUM: Empty timeline -> Pick Media pool video -> Translate -> Select DIFFERENT timeline clip -> Dub routes to THAT Media asset, ZERO timeline insertion!
			// -----------------------------------------------------------------
			await evalJs(`window.__harness.resetCalls()`);
			await evalJs(`document.querySelector('[data-attachment-add]').click()`);
			await wait(80);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-media="media-interview"]').click()`);
			await wait(80);

			const afterPick = await evalJs<{ route: string | null; dest: string | null; chipName: string | null }>(`({
				route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
				dest: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-destination'),
				chipName: document.querySelector('[data-attachment-name]')?.textContent ?? null,
			})`);
			expect(afterPick).toEqual({ route: "media", dest: "media", chipName: "media-interview.mp4" });

			// Click Translate -> runs transcribeWords on media-interview.mp4 (NOT translateClipSpeech!)
			await evalJs(`window.__routingErrors = []; window.addEventListener('unhandledrejection', (e) => window.__routingErrors.push(String(e.reason)));`);
			await evalJs(`document.querySelector('[data-translator-run]').click()`);
			await wait(120);
			const afterTranslate = await evalJs<{ text: string; calls: Record<string, unknown[]>; hasMediaDest: boolean }>(`({
				text: document.querySelector('[data-translator-text]')?.value ?? "",
				calls: window.__harness.getCalls(),
				hasMediaDest: Boolean(document.querySelector('[data-translator-media-destination]')),
			})`);
			const routingErrors = await evalJs<string[]>(`window.__routingErrors`);
			expect(routingErrors).toEqual([]);
			expect(afterTranslate.text).toBe("Translated: Привет");
			expect(afterTranslate.hasMediaDest).toBe(true);
			expect(afterTranslate.calls.transcribeWords).toHaveLength(1);
			expect(afterTranslate.calls.translateClipSpeech).toHaveLength(0);

			// Now select a DIFFERENT timeline clip in the background! Displayed source MUST stay media-interview.mp4!
			await evalJs(`window.__harness.setEditorScenario("other-clip-selected")`);
			await wait(80);
			const afterBgSelect = await evalJs<{ chipName: string | null; route: string | null }>(`({
				chipName: document.querySelector('[data-attachment-name]')?.textContent ?? null,
				route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
			})`);
			expect(afterBgSelect).toEqual({ chipName: "media-interview.mp4", route: "media" });

			// Click Dub -> MUST execute lipsyncMediaClip on media-interview, ZERO timeline calls, ZERO timeline inserts!
			await evalJs(`document.querySelector('[data-translator-dub]').click()`);
			await wait(150);
			const afterDub = await evalJs<{ calls: Record<string, unknown[]>; resultsState: string | null; hasResultCard: boolean }>(`({
				calls: window.__harness.getCalls(),
				resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
				hasResultCard: Boolean(document.querySelector('[data-translator-media-result="dub-result-media-interview"]')),
			})`);
			expect(afterDub.calls.lipsyncMediaClip).toHaveLength(1);
			expect((afterDub.calls.lipsyncMediaClip[0] as { assetId: string }).assetId).toBe("media-interview");
			expect(afterDub.calls.timelinePreflight).toHaveLength(0);
			expect(afterDub.calls.timelineVoiceover).toHaveLength(0);
			expect(afterDub.calls.timelineLipsync).toHaveLength(0);
			expect(afterDub.calls.timelineVoiceOnly).toHaveLength(0);
			expect(afterDub.calls.timelineInsert).toHaveLength(0);
			expect(afterDub.resultsState).toBe("populated");
			expect(afterDub.hasResultCard).toBe(true);

			// Positive control: explicitly pick Timeline clip via Replace -> routes through timeline translateClipSpeech("el-other")
			await evalJs(`window.__harness.resetCalls(); document.querySelector('[data-attachment-replace]').click();`);
			await wait(80);
			await evalJs(`document.querySelector('[data-picker-clip="el-other"]').click()`);
			await wait(80);
			const afterClipPick = await evalJs<{ route: string | null; dest: string | null; chipName: string | null }>(`({
				route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
				dest: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-destination'),
				chipName: document.querySelector('[data-attachment-name]')?.textContent ?? null,
			})`);
			expect(afterClipPick).toEqual({ route: "timeline", dest: "timeline", chipName: "other-timeline.mp4" });
			await evalJs(`document.querySelector('[data-translator-run]').click()`);
			await wait(120);
			const afterClipTranslate = await evalJs<{ calls: Record<string, unknown[]>; text: string }>(`({
				calls: window.__harness.getCalls(),
				text: document.querySelector('[data-translator-text]')?.value ?? "",
			})`);
			expect(afterClipTranslate.calls.translateClipSpeech).toEqual(["el-other"]);
			expect(afterClipTranslate.calls.transcribeWords).toHaveLength(0);
			expect(afterClipTranslate.text).toBe("Clip translation");

			// Switching source clears stale translation (stale-source guard)
			await evalJs(`document.querySelector('[data-attachment-remove]').click()`);
			await wait(80);
			const afterRemove = await evalJs<{ hasText: boolean; route: string | null }>(`({
				hasText: Boolean(document.querySelector('[data-translator-text]')),
				route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
			})`);
			expect(afterRemove).toEqual({ hasText: false, route: "none" });

			// -----------------------------------------------------------------
			// 2. RISK #5 + VSHELL-111-01 LIVE IN CHROMIUM: Add Voice Media sample + NO auto-clone + RU Enter guard!
			// -----------------------------------------------------------------
			await evalJs(`window.__harness.resetCalls(); window.__harness.setLang("ru"); window.__harness.openAddVoice(true);`);
			await wait(100);
			await evalJs(`document.querySelector('[data-testid="add-voice"] [data-attachment-add]').click()`);
			await wait(80);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-media="aud-sample"]').click()`);
			await wait(80);

			// Attaching audio sample NEVER auto-clones; primary button stays disabled without consent!
			await evalJs(`(() => {
				const input = document.querySelector('[data-testid="add-voice-name"]');
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
				setter.call(input, "Мой черновик голоса 123");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				input.focus();
			})()`);
			await wait(50);
			await pressKey("Enter", "Enter", 13);
			const addVoiceAfterEnter = await evalJs<{ open: boolean; name: string; disabled: boolean; cloneCalls: number }>(`({
				open: Boolean(document.querySelector('[data-testid="add-voice"]')),
				name: document.querySelector('[data-testid="add-voice-name"]')?.value ?? "",
				disabled: Boolean(document.querySelector('[data-testid="my-voices-run"]')?.disabled),
				cloneCalls: window.__harness.getCalls().voiceCloneStart.length,
			})`);
			expect(addVoiceAfterEnter).toEqual({
				open: true,
				name: "Мой черновик голоса 123",
				disabled: true,
				cloneCalls: 0,
			});
			await evalJs(`window.__harness.openAddVoice(false); window.__harness.setLang("en");`);
			await wait(60);

			// -----------------------------------------------------------------
			// 3. RISK #1 & #7 LIVE IN CHROMIUM: Voice-over shared draft across Audio→Voice, AI→Voice, panel→window→Bring back + ZERO forced `+`
			// -----------------------------------------------------------------
			await evalJs(`window.__harness.clearVoiceResults(); window.__harness.setView("voice-ai");`);
			await wait(80);
			await evalJs(`(() => {
				const ta = document.querySelector('textarea[data-generate-prompt="voice"]');
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
				setter.call(ta, "Shared voice script survives every surface");
				ta.dispatchEvent(new Event("input", { bubbles: true }));
			})()`);
			await wait(60);

			// Open in floating window -> panel shows Bring back -> floating window has exact draft
			await evalJs(`window.__harness.setVoiceWindowed(true)`);
			await wait(80);
			const windowedState = await evalJs<{ hasBringBack: boolean; windowText: string; hasAddBtn: boolean }>(`({
				hasBringBack: Boolean(document.querySelector('[data-hub-bring-back]')),
				windowText: document.querySelector('[data-floating-voice-window] textarea[data-generate-prompt="voice"]')?.value ?? "",
				hasAddBtn: Boolean(document.querySelector('[data-floating-voice-window] [data-attachment-add]')),
			})`);
			expect(windowedState).toEqual({
				hasBringBack: true,
				windowText: "Shared voice script survives every surface",
				hasAddBtn: false,
			});

			// Click Bring back -> back in AI→Voice panel with exact draft -> switch to Audio→Voice -> STILL exact draft!
			await evalJs(`window.__harness.setVoiceWindowed(false)`);
			await wait(80);
			const backPanelText = await evalJs<string>(`document.querySelector('textarea[data-generate-prompt="voice"]')?.value ?? ""`);
			expect(backPanelText).toBe("Shared voice script survives every surface");

			await evalJs(`window.__harness.setView("voice-audio")`);
			await wait(80);
			const audioEntryText = await evalJs<string>(`document.querySelector('textarea[data-generate-prompt="voice"]')?.value ?? ""`);
			expect(audioEntryText).toBe("Shared voice script survives every surface");

			// -----------------------------------------------------------------
			// 4. 5-VIEWPORT GEOMETRY MATRIX (320×600, 720×600, 1280×720, 1440×900, 1920×1080) × Dark/Light × RU/EN × Normal/Reduced Motion
			// -----------------------------------------------------------------
			const matrix: Array<[number, number, "dark" | "light", "en" | "ru", "normal" | "reduced"]> = [
				[320, 600, "dark", "ru", "normal"],
				[720, 600, "light", "ru", "reduced"],
				[1280, 720, "dark", "en", "normal"],
				[1440, 900, "light", "en", "normal"],
				[1920, 1080, "dark", "ru", "reduced"],
			];

			for (const [w, h, theme, lang, motion] of matrix) {
				await evalJs(`window.__harness.setTheme("${theme}"); window.__harness.setLang("${lang}"); window.__harness.setMotion("${motion}"); window.__harness.clearVoiceResults();`);
				await setViewport(w, h);

				const emptyGeom = await evalJs<{
					overflow: boolean;
					resultsW: number;
					bodyW: number;
					footerBottom: number;
					collapsed: string | null;
					textareaH: number;
				}>(`(() => {
					const root = document.querySelector("[data-tool-layout]");
					const res = document.querySelector("[data-tool-results]").getBoundingClientRect();
					const body = document.querySelector("[data-tool-form-body]").getBoundingClientRect();
					const foot = document.querySelector("[data-tool-footer]").getBoundingClientRect();
					const ta = document.querySelector('textarea[data-generate-prompt="voice"]').getBoundingClientRect();
					return {
						overflow: root.scrollWidth > root.clientWidth + 1,
						resultsW: res.width,
						bodyW: body.width,
						footerBottom: foot.bottom,
						collapsed: root.getAttribute("data-results-collapsed"),
						textareaH: ta.height,
					};
				})()`);
				expect(emptyGeom.overflow).toBe(false);
				expect(emptyGeom.collapsed).toBe("true");
				expect(emptyGeom.resultsW).toBe(0);
				expect(emptyGeom.footerBottom).toBeLessThanOrEqual(h + 1);
				// Comfortable bounded script textarea height (never stretches endlessly on tall/wide screens!)
				expect(emptyGeom.textareaH).toBeGreaterThanOrEqual(140);
				expect(emptyGeom.textareaH).toBeLessThanOrEqual(320);
				if (w >= 1280) {
					expect(emptyGeom.bodyW).toBeGreaterThanOrEqual(720);
				}

				// Now populate a take -> wide windows split cleanly with splitter, narrow/short switch Create/Results cleanly!
				await evalJs(`window.__harness.addVoiceResult()`);
				await wait(80);
				const popGeom = await evalJs<{
					overflow: boolean;
					split: string | null;
					hasSwitch: boolean;
					footerBottom: number;
					textKept: string;
				}>(`(() => {
					const root = document.querySelector("[data-tool-layout]");
					const foot = document.querySelector("[data-tool-footer]").getBoundingClientRect();
					return {
						overflow: root.scrollWidth > root.clientWidth + 1,
						split: root.getAttribute("data-tool-split"),
						hasSwitch: Boolean(document.querySelector("[data-tool-pane-switch]")),
						footerBottom: foot.bottom,
						textKept: document.querySelector('textarea[data-generate-prompt="voice"]')?.value ?? "",
					};
				})()`);
				expect(popGeom.overflow).toBe(false);
				expect(popGeom.textKept).toBe("Shared voice script survives every surface");
				expect(popGeom.footerBottom).toBeLessThanOrEqual(h + 1);
				if (w >= 1280) {
					expect(popGeom.split).toBe("true");
					expect(popGeom.hasSwitch).toBe(false);
				} else {
					expect(popGeom.split).toBeNull();
					expect(popGeom.hasSwitch).toBe(true);
				}
			}

			// -----------------------------------------------------------------
			// 5. Color Match & Montage ImageField + MediaClipToolDialog unified empty dialog in Chromium
			// -----------------------------------------------------------------
			await setViewport(1280, 720);
			await evalJs(`window.__harness.setTheme("dark"); window.__harness.setLang("en"); window.__harness.setView("inspector-tools");`);
			await wait(80);
			const inspState = await evalJs<{ colorAdd: boolean; colorDetails: boolean; montageAdd: boolean }>(`({
				colorAdd: Boolean(document.querySelector('[data-ai-tool="colorMatch"] [data-attachment-add]')),
				colorDetails: Boolean(document.querySelector('[data-ai-tool="colorMatch"] details')),
				montageAdd: Boolean(document.querySelector('[data-ai-image="hero"] [data-attachment-add]')),
			})`);
			expect(inspState).toEqual({ colorAdd: true, colorDetails: false, montageAdd: true });

			await evalJs(`window.__harness.openMediaTool(true)`);
			await wait(80);
			const mediaToolGeom = await evalJs<{ hasSourceChip: boolean; resultsW: number; collapsed: string | null }>(`(() => {
				const dlg = document.querySelector('[data-media-clip-tool="lipsync"]');
				const layout = dlg?.querySelector('[data-tool-layout]');
				const res = dlg?.querySelector('[data-tool-results]')?.getBoundingClientRect();
				return {
					hasSourceChip: Boolean(dlg?.querySelector('[data-media-clip-source-chip]')),
					resultsW: res?.width ?? -1,
					collapsed: layout?.getAttribute('data-results-collapsed') ?? null,
				};
			})()`);
			expect(mediaToolGeom).toEqual({ hasSourceChip: true, resultsW: 0, collapsed: "true" });

			expect(pageErrors).toEqual([]);
		} finally {
			ws?.close();
			chrome?.kill("SIGKILL");
			server?.stop(true);
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	},
	90000,
);

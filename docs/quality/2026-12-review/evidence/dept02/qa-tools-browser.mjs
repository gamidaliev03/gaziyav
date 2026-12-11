#!/usr/bin/env bun
/**
 * Independent Adversarial Headless QA Auditor for Gaziyav Worktree C2
 * Branch: dev/chatgpt-117-tools
 * Base: 1682ce97e215b7ab877ef5919168272353f97c1d; asserts current candidate behavior
 *
 * Mounts 100% REAL production Gaziyav React components (ZERO component stubs, ZERO Electron launches,
 * ZERO external network calls, 100% read-only on git-tracked files) inside Headless Chromium with full
 * compiled Tailwind CSS, skin.css, themes.css, tool-layout.module.css, real Hugeicons, real VoicePicker,
 * real EditorCore, and real opencut-wasm.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const REPO_ROOT = process.env.GAZIYAV_REPO_ROOT || path.resolve(import.meta.dir, "../../../../..");
const WEB_ROOT = path.join(REPO_ROOT, "apps/web");
const WASM_DIR = path.join(REPO_ROOT, "rust/wasm/pkg");
const EVIDENCE_DIR = process.env.GAZIYAV_QA_EVIDENCE || fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-dept02-evidence-"));
const SHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");
const RESULTS_PATH = path.join(EVIDENCE_DIR, "results.json");
const EXPECTED_COMMIT = process.env.GAZIYAV_EXPECT_COMMIT;

const actualCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
if (EXPECTED_COMMIT && actualCommit !== EXPECTED_COMMIT) {
	throw new Error(`Expected commit ${EXPECTED_COMMIT}, got ${actualCommit}`);
}
const gitStatusBefore = execFileSync("git", ["status", "--short", "--untracked-files=no"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
if (gitStatusBefore && process.env.GAZIYAV_QA_ALLOW_DIRTY !== "1") {
	throw new Error(`Repo is not clean before run:\n${gitStatusBefore}`);
}

function findChrome() {
	if (process.env.CHROME_EXECUTABLE && fs.existsSync(process.env.CHROME_EXECUTABLE)) {
		return process.env.CHROME_EXECUTABLE;
	}
	const puppeteerDir = path.join(os.homedir(), ".cache/puppeteer/chrome-headless-shell");
	if (fs.existsSync(puppeteerDir)) {
		for (const ver of fs.readdirSync(puppeteerDir).sort().reverse()) {
			const verDir = path.join(puppeteerDir, ver);
			if (!fs.statSync(verDir).isDirectory()) continue;
			for (const arch of fs.readdirSync(verDir)) {
				const bin = path.join(verDir, arch, "chrome-headless-shell");
				if (fs.existsSync(bin)) return bin;
			}
		}
	}
	const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
	if (fs.existsSync(macChrome)) return macChrome;
	throw new Error("No headless Chromium executable found");
}

function findFfmpeg() {
	const candidates = [
		process.env.FFMPEG_EXECUTABLE,
		path.join(os.homedir(), ".local/bin/ffmpeg"),
		"/opt/homebrew/bin/ffmpeg",
		"/usr/local/bin/ffmpeg",
	].filter(Boolean);
	for (const c of candidates) {
		if (fs.existsSync(c)) return c;
	}
	throw new Error("ffmpeg not found");
}

const chromePath = findChrome();
const ffmpegPath = findFfmpeg();
console.log(`Chrome: ${chromePath}`);
console.log(`FFmpeg: ${ffmpegPath}`);

const { modalTableModels } = await import(path.join(WEB_ROOT, "src/modal/models.ts"));
const { FAL_DEFAULTS } = await import(path.join(WEB_ROOT, "src/fal/models.ts"));
const { themeBootScript } = await import(path.join(WEB_ROOT, "src/themes/boot.ts"));

const modalFalList = modalTableModels();
const bootScript = themeBootScript();

async function compileTailwindCss() {
	const req = createRequire(path.join(WEB_ROOT, "package.json"));
	const postcss = req("postcss");
	const tw = req("@tailwindcss/postcss");
	const globalsPath = path.join(WEB_ROOT, "src/app/globals.css");
	const result = await postcss([tw({ base: WEB_ROOT })]).process(fs.readFileSync(globalsPath, "utf8"), {
		from: globalsPath,
		to: path.join(os.tmpdir(), "dist-qa-c2.css"),
	});
	return result.css;
}

console.log("Compiling full production Tailwind CSS...");
const tailwindCss = await compileTailwindCss();
const skinCss = fs.readFileSync(path.join(WEB_ROOT, "src/app/skin.css"), "utf8");
const themesCss = fs.readFileSync(path.join(WEB_ROOT, "src/themes/themes.css"), "utf8");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-qa-c2-"));
const distDir = path.join(tmpDir, "dist");
const mediaDir = path.join(tmpDir, "media");
const profileDir = path.join(tmpDir, "profile");
fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(mediaDir, { recursive: true });
fs.mkdirSync(SHOTS_DIR, { recursive: true });

// Generate clean synthetic media fixtures
execFileSync(ffmpegPath, [
	"-nostdin", "-v", "error", "-y",
	"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=6",
	"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=6",
	"-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
	"-c:a", "aac", "-shortest",
	path.join(mediaDir, "interview-take.mp4"),
]);
execFileSync(ffmpegPath, [
	"-nostdin", "-v", "error", "-y",
	"-i", path.join(mediaDir, "interview-take.mp4"),
	"-vframes", "1",
	path.join(mediaDir, "interview-poster.png"),
]);
execFileSync(ffmpegPath, [
	"-nostdin", "-v", "error", "-y",
	"-f", "lavfi", "-i", "smptebars=size=640x360:rate=24:duration=12",
	"-f", "lavfi", "-i", "sine=frequency=660:sample_rate=44100:duration=12",
	"-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
	"-c:a", "aac", "-shortest",
	path.join(mediaDir, "media-pool-video.mp4"),
]);
execFileSync(ffmpegPath, [
	"-nostdin", "-v", "error", "-y",
	"-i", path.join(mediaDir, "media-pool-video.mp4"),
	"-vframes", "1",
	path.join(mediaDir, "media-pool-poster.png"),
]);
execFileSync(ffmpegPath, [
	"-nostdin", "-v", "error", "-y",
	"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=8",
	"-c:a", "pcm_s16le",
	path.join(mediaDir, "voice-sample.wav"),
]);

// Track server-side API calls for adversarial verification
let apiLog = [];
let apiBehavior = {
	connected: true,
	transcribeDelayMs: 0,
	transcribeCalls: 0,
	preflightDisconnectedRu: false,
	nextJobId: 1,
};

const entryPath = path.join(tmpDir, "fixture.tsx");
const entrySource = `
import React, { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AiWindowKey, useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { ToolHub } from "@/components/editor/panels/assets/ai-hub";
import { AI_TOOLS } from "@/components/editor/panels/assets/capcut-tabs";
import { VideoTranslator } from "@/generate/components/video-translator";
import { LocalGenerator } from "@/generate/components/generate-view";
import { AddVoiceDialog } from "@/generate/components/my-voices";
import { MediaClipToolDialog } from "@/generate/components/media-clip-tools";
import { LipsyncView } from "@/studio/components/lipsync-view";
import { preflight as recordingPreflight } from "@/studio/client/actions";
import { ColorMatch } from "@/neural/components/ai-tools";
import { ImageField } from "@/montage/components/ai-fields";
import { EditorCore } from "@/core";
import { buildDefaultScene } from "@/timeline/scenes";
import { usePoint } from "@/cloud/client";
import { answerSpend, useSpend } from "@/cloud/spend";
import { useFal, type FalStatus } from "@/fal/client";
import { useStudioStore } from "@/studio/client/studio-store";
import { useGenerateStore } from "@/generate/run";
import { setLanguage } from "@/i18n";
import { handleDialogEnter } from "@/keyboard/navigation";
import { storageService } from "@/services/storage/service";
import { mediaTimeFromSeconds } from "@/wasm";
import type { TProject } from "@/project/types";
import type { AudioTrack, GraphicElement, ImageElement, SceneTracks, TimelineElement, VideoElement } from "@/timeline/types";
import type { MediaAsset } from "@/media/types";

// Instrument URL.createObjectURL / revokeObjectURL for zero-leak auditing
const createdBlobUrls = new Set<string>();
let totalBlobCreated = 0;
let totalBlobRevoked = 0;
const origCreateObjectURL = URL.createObjectURL.bind(URL);
const origRevokeObjectURL = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (obj: Blob | MediaSource) => {
	const u = origCreateObjectURL(obj);
	createdBlobUrls.add(u);
	totalBlobCreated += 1;
	return u;
};
URL.revokeObjectURL = (url: string) => {
	if (createdBlobUrls.has(url)) {
		createdBlobUrls.delete(url);
		totalBlobRevoked += 1;
	}
	return origRevokeObjectURL(url);
};

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
window.addEventListener("error", (e) => pageErrors.push(e.message || String(e.error)));
window.addEventListener("unhandledrejection", (e) => pageErrors.push(String(e.reason)));
const origErr = console.error;
console.error = (...args: unknown[]) => {
	consoleErrors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ").slice(0, 400));
	origErr(...args);
};

(storageService as unknown as Record<string, unknown>).saveProject = async () => {};
(storageService as unknown as Record<string, unknown>).loadAllProjectsMetadata = async () => [];

// Auto-approve spend prompts during automated route testing when enabled
let autoApproveSpend = false;
const spendAsks: Array<{ what: string; cost: number | null; description?: string; scope?: unknown }> = [];
useSpend.subscribe((state) => {
	if (state.ask) {
		spendAsks.push({
			what: state.ask.what,
			cost: state.ask.cost,
			description: state.ask.description,
			scope: state.ask.scope,
		});
		if (autoApproveSpend) {
			setTimeout(() => void answerSpend("once"), 10);
		}
	}
});

const PROJECT_ID = "qa-c2-proj-1";
const PROJECT_2_ID = "qa-c2-proj-2";
const CLIP_INTERVIEW_ID = "qa-clip-interview";
const CLIP_OTHER_ID = "qa-clip-other";
const CLIP_PHOTO_ID = "qa-clip-photo";
const CLIP_AUDIO_ID = "qa-clip-audio";
const ASSET_VIDEO_ID = "qa-asset-interview";
const ASSET_MEDIA_POOL_ID = "qa-asset-media-pool";
const ASSET_IMAGE_ID = "qa-asset-poster";
const ASSET_AUDIO_ID = "qa-asset-voice";

let loadedFiles: {
	interviewMp4: File;
	mediaPoolMp4: File;
	posterPng: File;
	mediaPosterPng: File;
	voiceWav: File;
} | null = null;

async function ensureFiles() {
	if (loadedFiles) return loadedFiles;
	const [b1, b2, b3, b4, b5] = await Promise.all([
		fetch("/media/interview-take.mp4").then((r) => r.blob()),
		fetch("/media/media-pool-video.mp4").then((r) => r.blob()),
		fetch("/media/interview-poster.png").then((r) => r.blob()),
		fetch("/media/media-pool-poster.png").then((r) => r.blob()),
		fetch("/media/voice-sample.wav").then((r) => r.blob()),
	]);
	loadedFiles = {
		interviewMp4: new File([b1], "interview-take.mp4", { type: "video/mp4" }),
		mediaPoolMp4: new File([b2], "media-pool-video.mp4", { type: "video/mp4" }),
		posterPng: new File([b3], "studio-frame.png", { type: "image/png" }),
		mediaPosterPng: new File([b4], "media-pool-poster.png", { type: "image/png" }),
		voiceWav: new File([b5], "voice-sample.wav", { type: "audio/wav" }),
	};
	return loadedFiles;
}

function makeAssets(files: NonNullable<typeof loadedFiles>): MediaAsset[] {
	return [
		{
			id: ASSET_VIDEO_ID,
			name: "interview-take.mp4",
			type: "video",
			file: files.interviewMp4,
			url: "/media/interview-take.mp4",
			thumbnailUrl: "/media/interview-poster.png",
			duration: 6,
			width: 640,
			height: 360,
			fps: 24,
		},
		{
			id: ASSET_MEDIA_POOL_ID,
			name: "media-pool-video.mp4",
			type: "video",
			file: files.mediaPoolMp4,
			url: "/media/media-pool-video.mp4",
			thumbnailUrl: "/media/media-pool-poster.png",
			duration: 12,
			width: 640,
			height: 360,
			fps: 24,
		},
		{
			id: ASSET_IMAGE_ID,
			name: "studio-frame.png",
			type: "image",
			file: files.posterPng,
			url: "/media/interview-poster.png",
			thumbnailUrl: "/media/interview-poster.png",
			width: 640,
			height: 360,
		},
		{
			id: ASSET_AUDIO_ID,
			name: "voice-sample.wav",
			type: "audio",
			file: files.voiceWav,
			url: "/media/voice-sample.wav",
			duration: 8,
		},
	];
}

let timelineInsertSpyCount = 0;

async function setupProject(opts: {
	projectId?: string;
	emptyTimeline?: boolean;
	twoVideoClips?: boolean;
	selectClip?: "interview" | "other" | "photo" | "none";
	withTrimmedAudioClip?: boolean;
} = {}) {
	const files = await ensureFiles();
	const pid = opts.projectId ?? PROJECT_ID;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();

	// Spy on timeline.insertElement to detect ANY silent timeline insertion
	const origInsert = editor.timeline.insertElement.bind(editor.timeline);
	editor.timeline.insertElement = ((...args: Parameters<typeof origInsert>) => {
		timelineInsertSpyCount += 1;
		return origInsert(...args);
	}) as typeof origInsert;

	const main = buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id: pid, name: "QA C2 Project", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [main],
		currentSceneId: main.id,
		settings: { fps: { numerator: 24, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: main.id });
	editor.media.setAssets({ assets: makeAssets(files) });

	const tracks = editor.scenes.getActiveScene().tracks;
	const elements: TimelineElement[] = [];
	if (!opts.emptyTimeline) {
		elements.push({
			id: CLIP_INTERVIEW_ID,
			type: "video",
			name: "interview-take.mp4",
			mediaId: ASSET_VIDEO_ID,
			startTime: mediaTimeFromSeconds({ seconds: 0 }),
			duration: mediaTimeFromSeconds({ seconds: 6 }),
			trimStart: mediaTimeFromSeconds({ seconds: 0 }),
			trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
			muted: false,
			hidden: false,
			opacity: 1,
			transform: { scale: 1, position: { x: 0, y: 0 }, rotate: 0 },
			params: {},
		} as unknown as VideoElement);
		if (opts.twoVideoClips) {
			elements.push({
				id: CLIP_OTHER_ID,
				type: "video",
				name: "media-pool-video.mp4",
				mediaId: ASSET_MEDIA_POOL_ID,
				startTime: mediaTimeFromSeconds({ seconds: 6 }),
				duration: mediaTimeFromSeconds({ seconds: 4 }),
				trimStart: mediaTimeFromSeconds({ seconds: 3 }),
				trimEnd: mediaTimeFromSeconds({ seconds: 5 }),
				muted: false,
				hidden: false,
				opacity: 1,
				transform: { scale: 1, position: { x: 0, y: 0 }, rotate: 0 },
				params: {},
			} as unknown as VideoElement);
		}
		if (opts.selectClip === "photo") {
			elements.push({
				id: CLIP_PHOTO_ID,
				type: "image",
				name: "studio-frame.png",
				mediaId: ASSET_IMAGE_ID,
				startTime: mediaTimeFromSeconds({ seconds: 6 }),
				duration: mediaTimeFromSeconds({ seconds: 5 }),
				trimStart: mediaTimeFromSeconds({ seconds: 0 }),
				trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
				hidden: false,
				opacity: 1,
				transform: { scale: 1, position: { x: 0, y: 0 }, rotate: 0 },
				params: {},
			} as unknown as ImageElement);
		}
	}

	const audioTracks: AudioTrack[] = opts.withTrimmedAudioClip
		? [
				{
					id: "qa-audio-track-1",
					name: "Audio 1",
					type: "audio",
					muted: false,
					elements: [
						{
							id: CLIP_AUDIO_ID,
							type: "audio",
							sourceType: "upload",
							name: "voice-sample.wav",
							mediaId: ASSET_AUDIO_ID,
							startTime: mediaTimeFromSeconds({ seconds: 0 }),
							duration: mediaTimeFromSeconds({ seconds: 3 }),
							trimStart: mediaTimeFromSeconds({ seconds: 2 }),
							trimEnd: mediaTimeFromSeconds({ seconds: 3 }),
							params: {},
						},
					],
				} as unknown as AudioTrack,
			]
		: tracks.audio;

	editor.scenes.updateSceneTracks({
		tracks: {
			...tracks,
			main: { ...tracks.main, elements } as SceneTracks["main"],
			audio: audioTracks,
		},
	});

	if (opts.selectClip === "other" && opts.twoVideoClips) {
		editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: CLIP_OTHER_ID }] });
	} else if (opts.selectClip === "photo") {
		editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: CLIP_PHOTO_ID }] });
	} else if (opts.selectClip === "none" || opts.emptyTimeline) {
		editor.selection.clearSelection();
	} else {
		editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: CLIP_INTERVIEW_ID }] });
	}
	return editor;
}

async function seedStores(opts: { connected?: boolean; lang?: "en" | "ru"; pinClip?: string | null; lipMore?: boolean } = {}) {
	setLanguage(opts.lang ?? "en");
	const [falRes, studioRes] = await Promise.all([
		fetch("/api/fal/status" + (opts.connected === false ? "?disconnected=1" : "")).then((r) => r.json()) as Promise<FalStatus>,
		fetch("/api/studio/settings").then((r) => r.json()),
	]);
	useFal.setState({ status: falRes });
	usePoint.setState({
		status: opts.connected === false
			? { connected: false, configured: false, backend: "modal", name: "Modal", account: "", balances: { wavespeed: null, kie: null } }
			: { connected: true, configured: true, backend: "modal", name: "Modal", account: "qa-c2-modal", balances: { wavespeed: null, kie: null } },
		checkingConnection: false,
		jobs: [],
		draft: null,
	});
	useStudioStore.setState({
		server: studioRes,
		clipRuns: {},
		versions: {},
		pending: {},
		pins: opts.pinClip ? { [PROJECT_ID]: opts.pinClip } : {},
		drafts: {},
		lipMore: opts.lipMore ?? false,
	});
	useGenerateStore.setState({ results: [], running: {} });
}

type ViewId =
	| "translator"
	| "lipsync"
	| "voice-audio"
	| "voice-ai-hub"
	| "translator-ai-hub"
	| "lipsync-ai-hub"
	| "add-voice"
	| "media-clip-tool"
	| "inspector-tools";

function QaShell({
	view,
	windowedVoice = false,
	addVoiceOpen = false,
	mediaToolKind = "lipsync",
}: {
	view: ViewId;
	windowedVoice?: boolean;
	addVoiceOpen?: boolean;
	mediaToolKind?: "lipsync" | "translate";
}) {
	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => handleDialogEnter(ev);
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	const editor = EditorCore.getInstance();
	const sampleMediaAsset = editor.media.getAssets()[0];
	const fakeVideoEl = (editor.scenes.getActiveSceneOrNull()?.tracks.main.elements[0] ?? {
		id: "el-cm",
		type: "video",
		mediaId: ASSET_VIDEO_ID,
		startTime: 0,
		duration: 720000,
		trimStart: 0,
		trimEnd: 0,
		params: {},
	}) as TimelineElement;
	const fakeGraphicEl = {
		id: "g-1",
		type: "graphic",
		params: {
			assets: JSON.stringify({
				hero: { type: "image", name: "studio-frame.png", title: "Studio Frame", credit: "Synthetic QA" },
			}),
		},
	} as unknown as GraphicElement;

	const winKey =
		view === "translator" || view === "translator-ai-hub"
			? "translator"
			: view === "lipsync" || view === "lipsync-ai-hub"
				? "photo"
				: "voice";

	return (
		<TooltipProvider>
			<AiWindowKey.Provider value={winKey}>
				<div
					className="panel flex h-full w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
					data-tool-window
					data-ai-window={winKey}
					data-materials-section={winKey}
				>
					{view === "translator" && (
						<div className="flex min-h-0 flex-1 flex-col" data-avatar-section="translator">
							<VideoTranslator />
						</div>
					)}
					{view === "lipsync" && (
						<div className="flex min-h-0 flex-1 flex-col" data-avatar-section="photo">
							<LipsyncView />
						</div>
					)}
					{view === "voice-audio" && (
						<div className="flex min-h-0 flex-1 flex-col" data-surface="audio-voice">
							<LocalGenerator kind="voice" />
						</div>
					)}
					{view === "voice-ai-hub" && (
						<div className="flex min-h-0 flex-1 flex-col" data-surface="ai-voice">
							<ToolHub
								tab="avatar"
								tools={AI_TOOLS}
								render={(section) =>
									section === "voice" ? <LocalGenerator kind="voice" /> : <VideoTranslator />
								}
							/>
							{windowedVoice && (
								<div className="fixed inset-4 z-30 flex flex-col rounded-xl border bg-background shadow-lg" data-floating-voice-window="">
									<LocalGenerator kind="voice" />
								</div>
							)}
						</div>
					)}
					{view === "translator-ai-hub" && (
						<div className="flex min-h-0 flex-1 flex-col">
							<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <VideoTranslator />} />
						</div>
					)}
					{view === "lipsync-ai-hub" && (
						<div className="flex min-h-0 flex-1 flex-col">
							<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <LipsyncView />} />
						</div>
					)}
					{view === "add-voice" && (
						<AddVoiceDialog open={addVoiceOpen} onOpenChange={() => {}} onAdded={() => {}} />
					)}
					{view === "media-clip-tool" && sampleMediaAsset && (
						<MediaClipToolDialog asset={sampleMediaAsset} kind={mediaToolKind} onClose={() => {}} />
					)}
					{view === "inspector-tools" && (
						<div className="flex max-w-sm flex-col gap-4 overflow-y-auto p-4">
							<ColorMatch element={fakeVideoEl} trackId="main" />
							<ImageField element={fakeGraphicEl} assetKey="hero" />
						</div>
					)}
				</div>
			</AiWindowKey.Provider>
		</TooltipProvider>
	);
}

const host = document.getElementById("root")!;
let root: Root | null = null;
const rAF = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isElementVisible(el: HTMLElement | null): boolean {
	if (!el) return false;
	const st = getComputedStyle(el);
	if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return false;
	const r = el.getBoundingClientRect();
	return r.width > 0 && r.height > 0;
}

function round1(n: number) {
	return Math.round(n * 10) / 10;
}

let currentKeyStart = 0;
const keyLatencies: number[] = [];

(window as any).__mediaFake = null;
const mediaRuns: any[] = [];
(window as any).__mediaRuns = mediaRuns;
(window as any).__prepareMediaFake = () => {
  mediaRuns.length = 0;
  (window as any).__mediaFake = (asset: any, options: any, stage: any) => new Promise((resolve) => {
    const run = { options, stage, resolve };
    mediaRuns.push(run);
    stage("Controlled run " + mediaRuns.length);
  });
};
(window as any).__recordingRestoreCheck = async () => {
  const editor = EditorCore.getInstance();
  const key = PROJECT_ID + "|" + CLIP_INTERVIEW_ID;
  const store = useStudioStore.getState();
  const saved = JSON.parse(JSON.stringify(store.draft(key).speech));
  store.patch(key, { speech: { ...saved, fileId: "stale-server-id" } });
  await recordingPreflight(editor, PROJECT_ID, new AbortController().signal, CLIP_INTERVIEW_ID);
  const media = editor.media.getAssets().find(a => a.id === saved.mediaId);
  return { speech: saved, storedFileBytes: media?.file.size, sourceIntact: editor.media.getAssets().find(a => a.id === ASSET_AUDIO_ID)?.duration };
};

(window as any).__qa = {
	async mount(opts: {
		view: ViewId;
		projectId?: string;
		connected?: boolean;
		lang?: "en" | "ru";
		theme?: "dark" | "light";
		motion?: "normal" | "reduced";
		emptyTimeline?: boolean;
		twoVideoClips?: boolean;
		selectClip?: "interview" | "other" | "photo" | "none";
		withTrimmedAudioClip?: boolean;
		lipMore?: boolean;
		windowedVoice?: boolean;
		addVoiceOpen?: boolean;
		mediaToolKind?: "lipsync" | "translate";
		preserveProject?: boolean;
		preserveStores?: boolean;
		hubSection?: string;
	}) {
		const theme = opts.theme ?? "dark";
		document.documentElement.classList.toggle("dark", theme === "dark");
		document.documentElement.classList.toggle("light", theme === "light");
		document.documentElement.dataset.gzMotion = opts.motion ?? "system";
		document.documentElement.lang = opts.lang ?? "en";

		if (!opts.preserveProject) {
			await setupProject({
				projectId: opts.projectId,
				emptyTimeline: opts.emptyTimeline,
				twoVideoClips: opts.twoVideoClips,
				selectClip: opts.selectClip,
				withTrimmedAudioClip: opts.withTrimmedAudioClip,
			});
		}
		if (!opts.preserveStores) {
			await seedStores({
				connected: opts.connected,
				lang: opts.lang,
				pinClip: opts.emptyTimeline || opts.selectClip === "none" || opts.selectClip === "photo" ? null : opts.selectClip === "other" ? CLIP_OTHER_ID : CLIP_INTERVIEW_ID,
				lipMore: opts.lipMore,
			});
		} else if (opts.lang) {
			setLanguage(opts.lang);
		}
		if (opts.hubSection) {
			useAssetsPanelStore.getState().setSection("avatar", opts.hubSection);
		}
		useAiWindows.setState({ open: opts.windowedVoice ? ["voice"] : [] });

		if (root) {
			flushSync(() => root!.unmount());
			root = null;
		}
		host.innerHTML = "";
		await rAF();
		const t0 = performance.now();
		root = createRoot(host);
		flushSync(() => {
			root!.render(
				<QaShell
					view={opts.view}
					windowedVoice={opts.windowedVoice}
					addVoiceOpen={opts.addVoiceOpen}
					mediaToolKind={opts.mediaToolKind}
				/>,
			);
		});
		void host.offsetHeight;
		const tSync = performance.now();
		await rAF();
		await rAF();
		const t1 = performance.now();
		// Wait for video metadata/poster settle
		const videos = [...document.querySelectorAll<HTMLVideoElement>("video")];
		await Promise.all(
			videos.map((v) =>
				v.readyState >= 2
					? Promise.resolve()
					: new Promise<void>((resolve) => {
							const done = () => resolve();
							v.addEventListener("loadeddata", done, { once: true });
							v.addEventListener("error", done, { once: true });
							setTimeout(done, 1200);
						}),
			),
		);
		await waitMs(80);
		return {
			readyMs: Math.round((t1 - t0) * 100) / 100,
			syncCommitMs: Math.round((tSync - t0) * 100) / 100,
		};
	},
	rerender(opts: { view: ViewId; windowedVoice?: boolean; addVoiceOpen?: boolean; mediaToolKind?: "lipsync" | "translate" }) {
		useAiWindows.setState({ open: opts.windowedVoice ? ["voice"] : [] });
		flushSync(() => {
			root!.render(
				<QaShell
					view={opts.view}
					windowedVoice={opts.windowedVoice}
					addVoiceOpen={opts.addVoiceOpen}
					mediaToolKind={opts.mediaToolKind}
				/>,
			);
		});
	},
	unmount() {
		if (root) {
			flushSync(() => root!.unmount());
			root = null;
		}
	},
	setLang(l: "en" | "ru") {
		setLanguage(l);
		document.documentElement.lang = l;
	},
	setAutoApproveSpend(on: boolean) {
		autoApproveSpend = on;
	},
	getSpendAsks() {
		return [...spendAsks];
	},
	clearSpendAsks() {
		spendAsks.length = 0;
	},
	getBlobStats() {
		return { active: createdBlobUrls.size, created: totalBlobCreated, revoked: totalBlobRevoked };
	},
	resetBlobStats() {
		createdBlobUrls.clear();
		totalBlobCreated = 0;
		totalBlobRevoked = 0;
	},
	getTimelineInsertCount() {
		return timelineInsertSpyCount;
	},
	resetTimelineInsertCount() {
		timelineInsertSpyCount = 0;
	},
	async selectTimelineClip(which: "interview" | "other" | "none") {
		const editor = EditorCore.getInstance();
		const tracks = editor.scenes.getActiveScene().tracks;
		if (which === "none") {
			editor.selection.clearSelection();
		} else {
			const id = which === "other" ? CLIP_OTHER_ID : CLIP_INTERVIEW_ID;
			editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: id }] });
		}
		await rAF();
		await rAF();
	},
	async addOtherTimelineClipAndSelect() {
		const editor = EditorCore.getInstance();
		const tracks = editor.scenes.getActiveScene().tracks;
		const exists = tracks.main.elements.some((e) => e.id === CLIP_OTHER_ID);
		if (!exists) {
			const otherEl = {
				id: CLIP_OTHER_ID,
				type: "video",
				name: "media-pool-video.mp4",
				mediaId: ASSET_MEDIA_POOL_ID,
				startTime: mediaTimeFromSeconds({ seconds: 0 }),
				duration: mediaTimeFromSeconds({ seconds: 5 }),
				trimStart: mediaTimeFromSeconds({ seconds: 0 }),
				trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
				muted: false,
				hidden: false,
				opacity: 1,
				transform: { scale: 1, position: { x: 0, y: 0 }, rotate: 0 },
				params: {},
			} as unknown as VideoElement;
			editor.scenes.updateSceneTracks({
				tracks: {
					...tracks,
					main: { ...tracks.main, elements: [...tracks.main.elements, otherEl] } as SceneTracks["main"],
				},
			});
		}
		editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: CLIP_OTHER_ID }] });
		await rAF();
		await rAF();
	},
	async attachComputerVideoToTranslator() {
		const files = await ensureFiles();
		const diskFile = new File([files.mediaPoolMp4], "computer-camera-clip.mp4", { type: "video/mp4" });
		const input = document.querySelector<HTMLInputElement>('input[type="file"]');
		if (!input) throw new Error("No file input found in SourcePickerPopover");
		const dt = new DataTransfer();
		dt.items.add(diskFile);
		input.files = dt.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		await waitMs(150);
	},
	async switchProject(pid: string) {
		const editor = EditorCore.getInstance();
		const main = buildDefaultScene({ name: "Main2", isMain: true });
		editor.project.setActiveProject({
			project: {
				metadata: { id: pid, name: "Project 2", createdAt: new Date(0), updatedAt: new Date(0) },
				scenes: [main],
				currentSceneId: main.id,
				settings: { fps: { numerator: 24, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
				version: 1,
			} as unknown as TProject,
		});
		editor.scenes.setScenes({ scenes: [main], activeSceneId: main.id });
		await rAF();
		await rAF();
	},
	injectLipsyncError(error = "Synthetic provider failure for QA audit") {
		const key = PROJECT_ID + "|" + CLIP_INTERVIEW_ID;
		useStudioStore.getState().setRun(
			"lipsync",
			{
				kind: "lipsync",
				projectId: PROJECT_ID,
				key,
				error,
				startedAt: Date.now(),
			},
			key,
		);
	},
	injectLipsyncRunning() {
		const key = PROJECT_ID + "|" + CLIP_INTERVIEW_ID;
		useStudioStore.getState().setRun(
			"lipsync",
			{
				kind: "lipsync",
				projectId: PROJECT_ID,
				key,
				local: { title: "Sending the clip", progress: 0.45 },
                cancel: () => { (window as any).__cancelled = ((window as any).__cancelled || 0) + 1; useStudioStore.getState().setRun("lipsync", undefined, key); },
				startedAt: Date.now(),
			},
			key,
		);
	},
	clearLipsyncRuns() {
		const key = PROJECT_ID + "|" + CLIP_INTERVIEW_ID;
		useStudioStore.getState().setRun("lipsync", undefined, key);
	},
	setLipsyncText(val: string) {
		const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-lipsync-text]');
		if (!ta) throw new Error("No lipsync textarea");
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
		setter.call(ta, val);
		ta.dispatchEvent(new Event("input", { bubbles: true }));
	},
	setVoiceText(val: string) {
		const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-generate-prompt="voice"]');
		if (!ta) throw new Error("No voice textarea");
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
		setter.call(ta, val);
		ta.dispatchEvent(new Event("input", { bubbles: true }));
	},
	measureSurface(viewportW: number, viewportH: number, promptSel: string, ctaSel: string) {
		const containerEl = document.querySelector<HTMLElement>("[data-tool-layout]") ?? host;
		const containerRect = containerEl.getBoundingClientRect();
		const containerArea = Math.max(1, containerRect.width * containerRect.height);
		const formEl =
			document.querySelector<HTMLElement>("[data-tool-form-body]") ??
			document.querySelector<HTMLElement>("[data-tool-form]");
		const takesEl = document.querySelector<HTMLElement>("[data-tool-results]");
		const formRect = formEl && isElementVisible(formEl) ? formEl.getBoundingClientRect() : null;
		const takesRect = takesEl && isElementVisible(takesEl) ? takesEl.getBoundingClientRect() : null;
		const takesArea = takesRect ? takesRect.width * takesRect.height : 0;

		const scrollContainers: Array<{ tag: string; id: string; scrollHeight: number; clientHeight: number }> = [];
		for (const el of document.querySelectorAll<HTMLElement>("#root *")) {
			if (!isElementVisible(el)) continue;
			const st = getComputedStyle(el);
			if (st.overflowY !== "auto" && st.overflowY !== "scroll") continue;
			if (el.scrollHeight > el.clientHeight + 1) {
				scrollContainers.push({
					tag: el.tagName.toLowerCase(),
					id: [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => a.name).slice(0, 2).join(" ") || el.className.toString().slice(0, 40),
					scrollHeight: Math.round(el.scrollHeight),
					clientHeight: Math.round(el.clientHeight),
				});
			}
		}

		const ctaEl = document.querySelector<HTMLElement>(ctaSel);
		const ctaRect = ctaEl ? ctaEl.getBoundingClientRect() : null;
		const ctaVisibleWithoutScroll = Boolean(
			ctaEl && ctaRect && isElementVisible(ctaEl) &&
			ctaRect.height >= 24 && ctaRect.top >= -1 && ctaRect.bottom <= viewportH + 1 &&
			ctaRect.left >= -1 && ctaRect.right <= viewportW + 1
		);
		const promptEl = document.querySelector<HTMLElement>(promptSel);
		const promptRect = promptEl ? promptEl.getBoundingClientRect() : null;

		const rootLayout = document.querySelector<HTMLElement>("[data-tool-layout]");
		const horizontalOverflow = Boolean(rootLayout && rootLayout.scrollWidth > rootLayout.clientWidth + 1) ||
			document.documentElement.scrollWidth > viewportW + 1;

		const chipVideos = document.querySelectorAll("[data-attachment-chip] video").length;

		return {
			viewport: [viewportW, viewportH],
			containerRect: { width: Math.round(containerRect.width), height: Math.round(containerRect.height) },
			formWidthPx: formRect ? Math.round(formRect.width) : 0,
			takesWidthPx: takesRect ? Math.round(takesRect.width) : 0,
			emptyTakesAreaPct: takesRect ? round1((takesArea / containerArea) * 100) : 0,
			resultsCollapsed: rootLayout?.getAttribute("data-results-collapsed") ?? null,
			resultsState: rootLayout?.getAttribute("data-tool-results-state") ?? null,
			mediaPickerButtonsCount: [...document.querySelectorAll<HTMLElement>("[data-attachment-add]")].filter((e) => isElementVisible(e)).length,
			scrollContainersCount: scrollContainers.length,
			scrollContainers,
			ctaVisibleWithoutScroll,
			ctaText: ctaEl?.textContent?.trim() ?? null,
			promptHeightPx: promptRect ? Math.round(promptRect.height) : null,
			promptWidthPx: promptRect ? Math.round(promptRect.width) : null,
			promptTopPx: promptRect ? Math.round(promptRect.top) : null,
			horizontalOverflow,
			chipVideos,
			consoleErrors: [...consoleErrors],
			pageErrors: [...pageErrors],
		};
	},
	prepareTyping(sel: string) {
		const el = document.querySelector<HTMLTextAreaElement>(sel);
		if (!el) throw new Error("Textarea not found: " + sel);
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
		keyLatencies.length = 0;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.target === el) currentKeyStart = performance.now();
		};
		const onInput = (ev: Event) => {
			if (ev.target !== el) return;
			void host.offsetHeight;
			void el.getBoundingClientRect();
			if (currentKeyStart > 0) {
				keyLatencies.push(performance.now() - currentKeyStart);
				currentKeyStart = 0;
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("input", onInput, false);
		(window as any).__cleanupTyping = () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("input", onInput, false);
		};
	},
	finishTyping(sel: string) {
		(window as any).__cleanupTyping?.();
		const el = document.querySelector<HTMLTextAreaElement>(sel);
		return { len: el?.value.length ?? 0, latencies: [...keyLatencies] };
	},
	getErrors() {
		return { consoleErrors: [...consoleErrors], pageErrors: [...pageErrors] };
	},
	clearErrors() {
		consoleErrors.length = 0;
		pageErrors.length = 0;
	},
};

(window as any).__ready = true;
`;

fs.writeFileSync(entryPath, entrySource);

const wasmBridgeCode = `
import * as bg from ${JSON.stringify(path.join(WASM_DIR, "opencut_wasm_bg.js"))};
const instance = new WebAssembly.Instance(window.__opencutWasmMod, { "./opencut_wasm_bg.js": bg });
bg.__wbg_set_wasm(instance.exports);
if (typeof instance.exports.__wbindgen_start === "function") instance.exports.__wbindgen_start();
export * from ${JSON.stringify(path.join(WASM_DIR, "opencut_wasm_bg.js"))};
`;

const frameworkShims = {
"dept02-media": "import { lipsyncMediaClip as realLip, translateMediaClip as realTranslate } from " + JSON.stringify(path.join(WEB_ROOT,"src/studio/client/media-tools.ts")) + ";export const lipsyncMediaClip=(...args)=>window.__mediaFake?window.__mediaFake(...args):realLip(...args);export const translateMediaClip=(...args)=>window.__mediaFake?window.__mediaFake(...args):realTranslate(...args);",
	"next/navigation": `export const useRouter=()=>({push(){},replace(){},back(){},refresh(){}});export const usePathname=()=>"/editor";export const useSearchParams=()=>new URLSearchParams();`,
	"next/link": `import React from "react";export default function Link({children,href,...rest}){return React.createElement("a",{href:String(href||"#"),...rest},children);}`,
	"next/image": `import React from "react";export default function Image({src,alt,...rest}){return React.createElement("img",{src:typeof src==="string"?src:src?.src||"",alt:alt||"",...rest});}`,
};

console.log("Bundling 100% REAL production Worktree C2 components...");
const built = await Bun.build({
	entrypoints: [entryPath],
	outdir: distDir,
	target: "browser",
	format: "esm",
	minify: false,
	tsconfig: path.join(WEB_ROOT, "tsconfig.json"),
	define: {
		"process.env.NODE_ENV": JSON.stringify("production"),
		"process.env.NEXT_PUBLIC_DEMO": JSON.stringify(""),
	},
	plugins: [
		{
			name: "qa-c2-resolve",
			setup(b) {
				b.onResolve({ filter: /^opencut-wasm$/ }, () => ({ path: "opencut-wasm", namespace: "wasm-bridge" }));
				b.onLoad({ filter: /.*/, namespace: "wasm-bridge" }, () => ({
					contents: wasmBridgeCode,
					loader: "js",
					resolveDir: WASM_DIR,
				}));
				b.onResolve({ filter: /^@\/studio\/client\/media-tools$/ }, () => ({ path: "dept02-media", namespace: "next-shim" }));
                b.onResolve({ filter: /^next\/(navigation|link|image)$/ }, (args) => ({
					path: args.path,
					namespace: "next-shim",
				}));
				b.onLoad({ filter: /.*/, namespace: "next-shim" }, (args) => ({
					contents: frameworkShims[args.path],
					loader: "js",
					resolveDir: WEB_ROOT,
				}));
				b.onResolve({ filter: /^@\// }, (args) => ({
					path: Bun.resolveSync(path.join(WEB_ROOT, "src", args.path.slice(2)), WEB_ROOT),
				}));
				b.onResolve({ filter: /.*/ }, (args) => {
					if (!args.path.startsWith(".") && !args.path.startsWith("/") && !args.path.startsWith("node:")) {
						return { path: Bun.resolveSync(args.path, WEB_ROOT) };
					}
					return undefined;
				});
			},
		},
	],
});

if (!built.success) {
	console.error("Bundle failed:", built.logs);
	process.exit(1);
}

const outFiles = built.outputs.map((o) => o.path);
const jsBundle = outFiles.find((p) => p.endsWith(".js"));
const cssBundles = outFiles.filter((p) => p.endsWith(".css"));

const FAL_CONNECTED = {
	key: true,
	backend: "modal",
	modal: true,
	wavespeed: false,
	hint: "modal-qa",
	choices: { ...FAL_DEFAULTS },
	appChoices: { ...FAL_DEFAULTS },
	models: modalFalList,
	spent: { total: 0, byTask: {} },
	kie: { key: false, hint: null, spent: { total: 0, byTask: {} } },
	argo: { key: false, hint: null, spent: { total: 0, byTask: {} } },
};

const FAL_DISCONNECTED = {
	...FAL_CONNECTED,
	key: false,
	modal: false,
	wavespeed: false,
	hint: null,
};

const STUDIO_SETTINGS = {
	settings: { speechSpeed: 1, confirmAbove: 1, language: "en" },
	voices: [],
	tools: { ffmpeg: true, ytdlp: false },
};

const jobs = new Map();

function serveRangeFile(request, filePath, contentType) {
	const file = Bun.file(filePath);
	const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? "");
	const headers = { "accept-ranges": "bytes", "content-type": contentType };
	if (range) {
		const start = Number(range[1]);
		const end = Math.min(range[2] ? Number(range[2]) : file.size - 1, file.size - 1);
		headers["content-range"] = `bytes ${start}-${end}/${file.size}`;
		headers["content-length"] = String(end - start + 1);
		return new Response(file.slice(start, end + 1), { status: 206, headers });
	}
	headers["content-length"] = String(file.size);
	return new Response(file, { headers });
}

function renderHtml(w, h) {
	return `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8">
<script>window.process = { env: { NODE_ENV: "production" }, browser: true };</script>
<script>${bootScript}</script>
<link rel="stylesheet" href="/tailwind.css">
<link rel="stylesheet" href="/skin.css">
<link rel="stylesheet" href="/themes.css">
${cssBundles.map((_, i) => `<link rel="stylesheet" href="/module-${i}.css">`).join("")}
<style>
* { box-sizing: border-box; }
html, body {
	margin: 0; padding: 0; width: 100vw; height: 100vh; overflow: hidden;
	background: var(--background); color: var(--foreground);
	font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
	font-size: 16px;
}
#root { width: 100vw; height: 100vh; overflow: hidden; }
</style>
</head>
<body class="font-sans antialiased">
<div id="root"></div>
<script type="module">
window.__opencutWasmMod = await WebAssembly.compileStreaming(fetch("/opencut_wasm_bg.wasm"));
await import("/fixture.js");
</script>
</body>
</html>`;
}

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(request) {
		const url = new URL(request.url);
		const p = url.pathname;
		if (p === "/") return new Response(renderHtml(1440, 900), { headers: { "content-type": "text/html; charset=utf-8" } });
		if (p === "/tailwind.css") return new Response(tailwindCss, { headers: { "content-type": "text/css; charset=utf-8" } });
		if (p === "/skin.css") return new Response(skinCss, { headers: { "content-type": "text/css; charset=utf-8" } });
		if (p === "/themes.css") return new Response(themesCss, { headers: { "content-type": "text/css; charset=utf-8" } });
		const modCss = /^\/module-(\d+)\.css$/.exec(p);
		if (modCss) return new Response(Bun.file(cssBundles[Number(modCss[1])]), { headers: { "content-type": "text/css; charset=utf-8" } });
		if (p === "/fixture.js") return new Response(Bun.file(jsBundle), { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (p === "/opencut_wasm_bg.wasm") return new Response(Bun.file(path.join(WASM_DIR, "opencut_wasm_bg.wasm")), { headers: { "content-type": "application/wasm" } });
		if (p === "/media/interview-take.mp4") return serveRangeFile(request, path.join(mediaDir, "interview-take.mp4"), "video/mp4");
		if (p === "/media/interview-poster.png") return serveRangeFile(request, path.join(mediaDir, "interview-poster.png"), "image/png");
		if (p === "/media/media-pool-video.mp4") return serveRangeFile(request, path.join(mediaDir, "media-pool-video.mp4"), "video/mp4");
		if (p === "/media/media-pool-poster.png") return serveRangeFile(request, path.join(mediaDir, "media-pool-poster.png"), "image/png");
		if (p === "/media/voice-sample.wav") return serveRangeFile(request, path.join(mediaDir, "voice-sample.wav"), "audio/wav");

		// API endpoints with full audit logging
		if (p === "/api/fal/status") {
			const disconn = url.searchParams.get("disconnected") === "1" || !apiBehavior.connected;
			return Response.json(disconn ? FAL_DISCONNECTED : FAL_CONNECTED);
		}
		if (p === "/api/studio/settings") {
			return Response.json(STUDIO_SETTINGS);
		}
		if (p === "/api/cloud/status") {
			return Response.json({
				connected: apiBehavior.connected,
				configured: apiBehavior.connected,
				backend: "modal",
				name: "Modal",
				account: apiBehavior.connected ? "qa-c2-modal" : "",
				balances: { wavespeed: null, kie: null },
			});
		}
		if (p === "/api/transcribe/status") {
			return Response.json({ available: true, model: "whisper-small" });
		}
		if (p === "/api/transcribe/upload") {
			const name = url.searchParams.get("name") || "unknown";
			const bytes = (await request.arrayBuffer()).byteLength;
			apiLog.push({ endpoint: p, name, bytes });
			if (apiBehavior.transcribeDelayMs > 0) {
				await new Promise((r) => setTimeout(r, apiBehavior.transcribeDelayMs));
			}
			return Response.json({ fileId: `tr-${Date.now()}-${name}` });
		}
		if (p === "/api/transcribe/jobs") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			const jid = `tr-job-${apiBehavior.nextJobId++}`;
			const isComputer = String(body.fileId || "").includes("computer-camera-clip");
			const word = isComputer ? "Компьютерный ролик" : "Привет из медиатеки";
			return Response.json({
				id: jid,
				status: "done",
				stages: [{ title: "Hearing", status: "done", progress: 1 }],
				result: {
					words: [{ text: word, start: 0.2, end: 2.4 }],
					speech: [{ start: 0.2, end: 2.4 }],
					language: "ru",
					duration: 3,
				},
			});
		}
		if (p === "/api/assist/translate") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			return Response.json({
				text: `Translated (${body.language}): ${body.text}`,
				language: body.language,
			});
		}
		if (p === "/api/studio/upload") {
			const name = url.searchParams.get("name") || "unknown";
			const bytes = (await request.arrayBuffer()).byteLength;
			const fileId = `up-${apiBehavior.nextJobId++}-${name}`;
			apiLog.push({ endpoint: p, name, bytes, fileId });
			return Response.json({ fileId, duration: 8, hasAudio: true, hasVideo: name.endsWith(".mp4") });
		}
		if (p === "/api/studio/preflight") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			if (apiBehavior.preflightDisconnectedRu) {
				return Response.json({
					ok: false,
					blocking: "Connect Modal in Settings → Services first.",
					blockingI18n: { key: "Connect {api} in Settings → Services first.", params: { api: "Modal" } },
					usd: 0,
					voiceUsd: 0,
					total: 0,
					seconds: 6,
					checks: [],
				});
			}
			return Response.json({
				ok: true,
				usd: 0.06,
				voiceUsd: 0.02,
				total: 0.08,
				seconds: 6,
				checks: [],
				voiceEstimated: false,
				voiceAccount: "qa-c2-modal",
				lipsyncAccount: "qa-c2-modal",
			});
		}
		if (p === "/api/studio/quote/generate-voice") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			return Response.json({ usd: 0.02, estimated: false, account: "qa-c2-modal", cached: false });
		}
		if (p === "/api/studio/jobs/generate-voice") {
			const body = await request.json().catch(() => ({}));
			const jid = `job-voice-${apiBehavior.nextJobId++}`;
			apiLog.push({ endpoint: p, body, jid });
			const job = {
				id: jid,
				status: "done",
				stages: [{ title: "Voicing", status: "done", progress: 1 }],
				result: { fileId: `voice-out-${jid}`, name: "Voice dub.m4a", duration: 3.5 },
			};
			jobs.set(jid, job);
			return Response.json(job);
		}
		if (p === "/api/studio/jobs/lipsync") {
			const body = await request.json().catch(() => ({}));
			const jid = `job-lip-${apiBehavior.nextJobId++}`;
			apiLog.push({ endpoint: p, body, jid });
			const job = {
				id: jid,
				status: "done",
				stages: [{ title: "Lipsync", status: "done", progress: 1 }],
				result: { fileId: `lip-out-${jid}` },
			};
			jobs.set(jid, job);
			return Response.json(job);
		}
		if (p === "/api/studio/jobs/voiceover") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			return Response.json({ id: "job-vo", status: "done", stages: [], result: { fileId: "vo-1", seconds: 3 } });
		}
		if (p === "/api/studio/jobs/voice-clone") {
			const body = await request.json().catch(() => ({}));
			apiLog.push({ endpoint: p, body });
			return Response.json({ id: "job-clone", status: "done", stages: [], result: { voice: { id: "local:c1", name: body.name || "Clone" } } });
		}
		const jobMatch = /^\/api\/studio\/jobs\/([^/]+)$/.exec(p);
		if (jobMatch) {
			return Response.json(jobs.get(jobMatch[1]) ?? { id: jobMatch[1], status: "done", stages: [], result: {} });
		}
		const fileMatch = /^\/api\/studio\/file\/([^/]+)$/.exec(p);
		if (fileMatch) {
			const isVid = fileMatch[1].startsWith("lip-out-");
			return serveRangeFile(
				request,
				path.join(mediaDir, isVid ? "media-pool-video.mp4" : "voice-sample.wav"),
				isVid ? "video/mp4" : "audio/wav",
			);
		}
		if (p === "/api/voice-sample/kept" || p === "/api/voice-sample/designs") return Response.json([]);
		if (p === "/api/own/status") return Response.json({ key: false, machine: { state: "off" } });
		if (p.startsWith("/api/")) return Response.json({ ok: true });
		return new Response("Not found: " + p, { status: 404 });
	},
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(
	chromePath,
	[
		"--headless=new",
		"--disable-gpu",
		"--disable-background-networking",
		"--disable-component-update",
		"--no-first-run",
		"--no-default-browser-check",
		"--mute-audio",
		"--autoplay-policy=no-user-gesture-required",
		`--user-data-dir=${profileDir}`,
		"--remote-debugging-port=0",
		"--window-size=1440,900",
		"--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1",
		"about:blank",
	],
	{ stdio: ["ignore", "pipe", "pipe"] },
);

let stderrText = "";
const wsUrl = await new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderrText}`)), 15000);
	chrome.stderr.on("data", (chunk) => {
		stderrText += chunk.toString();
		const m = stderrText.match(/DevTools listening on (ws:\/\/[^\s]+)/);
		if (m) {
			clearTimeout(timer);
			resolve(m[1]);
		}
	});
});

const targets = await (await fetch(wsUrl.replace("ws://", "http://").replace(/\/devtools\/.*/, "/json/list"))).json();
const pageTarget = targets.find((x) => x.type === "page");
const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	ws.addEventListener("open", resolve);
	ws.addEventListener("error", reject);
});

let seq = 0;
const pending = new Map();
ws.addEventListener("message", (event) => {
	const msg = JSON.parse(String(event.data));
	if (msg.id && pending.has(msg.id)) {
		const item = pending.get(msg.id);
		pending.delete(msg.id);
		if (msg.error) item.reject(msg.error);
		else item.resolve(msg.result);
	}
});

const cdp = (method, params = {}) =>
	new Promise((resolve, reject) => {
		const id = ++seq;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});

const evalJs = async (expression) => {
	const res = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
	if (res.exceptionDetails) {
		throw new Error(`Eval failed: ${JSON.stringify(res.exceptionDetails)}`);
	}
	return res.result?.value;
};

const setViewport = async (width, height) => {
	await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
	await evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))");
};

const screenshot = async (filename) => {
	const { data } = await cdp("Page.captureScreenshot", { format: "png" });
	const outPath = path.join(SHOTS_DIR, filename);
	fs.writeFileSync(outPath, Buffer.from(data, "base64"));
	return outPath;
};

const pressKey = async (key, code, keyCode) => {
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

const type30Chars = async (sel) => {
	const text = "Cinematic sunset over mountain";
	await evalJs(`window.__qa.prepareTyping(${JSON.stringify(sel)})`);
	for (const ch of text) {
		await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
	}
	await wait(40);
	const res = await evalJs(`window.__qa.finishTyping(${JSON.stringify(sel)})`);
	const sorted = [...res.latencies].sort((a, b) => a - b);
	const avg = sorted.length ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 100) / 100 : 0;
	const p95 = sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] * 100) / 100 : 0;
	return { len: res.len, avgMs: avg, p95Ms: p95 };
};

const results = {
	commit: actualCommit,
	branch: "dev/chatgpt-117-tools",
	probes: {},
	metrics: {},
	screenshots: {},
	matrix: [],
};

try {
	await cdp("Runtime.enable");
	await cdp("Page.enable");
	await setViewport(1440, 900);
	await cdp("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });
	for (let i = 0; i < 80; i++) {
		if (await evalJs("Boolean(window.__ready)")) break;
		await wait(50);
	}

	// =========================================================================
	// PROBE 1 (RISK #8): Video Translator — Computer File & Media Pool Real Routing
	// =========================================================================
	console.log("Running Probe 1: Risk #8 Video Translator Computer File + Media Pool...");
	apiLog = [];
	apiBehavior.connected = true;
	await evalJs(`localStorage.clear(); window.__qa.resetBlobStats(); window.__qa.resetTimelineInsertCount(); window.__qa.setAutoApproveSpend(true);`);
	await evalJs(`window.__qa.mount({ view: "translator", emptyTimeline: true, selectClip: "none", lang: "en", theme: "dark" })`);

	// 1a. Attach a Computer file (via real SourcePickerPopover file input)
	const pre1a = await evalJs(`({ ready: window.__ready, htmlLen: document.body.innerHTML.length, hasAdd: Boolean(document.querySelector('[data-attachment-add]')), errs: window.__qa.getErrors(), snippet: document.body.innerHTML.slice(0, 300) })`);
	console.log("pre1a:", JSON.stringify(pre1a));
	await evalJs(`document.querySelector('[data-attachment-add]').click()`);
	await wait(80);
	await evalJs(`window.__qa.attachComputerVideoToTranslator()`);
	await wait(120);
	const fileAttachState = await evalJs(`({
		route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
		sourceKind: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-source-kind'),
		dest: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-destination'),
		chipName: document.querySelector('[data-attachment-name]')?.textContent?.trim() ?? null,
		outputLabel: document.querySelector('[data-translator-output-label]')?.textContent?.trim() ?? null,
		videoSrc: document.querySelector('[data-translator-video]')?.getAttribute('src') ?? null,
		blobStats: window.__qa.getBlobStats(),
	})`);
	console.log("fileAttachState:", JSON.stringify(fileAttachState));

	// 1b. Click Translate on Computer file
	await evalJs(`document.querySelector('[data-translator-run]').click()`);
	await wait(900);
	const afterFileTranslate = await evalJs(`({
		text: document.querySelector('[data-translator-text]')?.value ?? "",
		original: document.querySelector('[data-translator-original]')?.textContent?.trim() ?? "",
		mediaDestBanner: document.querySelector('[data-translator-media-destination]')?.textContent?.trim() ?? null,
		landsText: document.querySelector('[data-translator-lands]')?.textContent?.trim() ?? null,
		errorText: document.querySelector('[data-translator-error]')?.textContent?.trim() ?? null,
	})`);
	console.log("afterFileTranslate:", JSON.stringify(afterFileTranslate));
	const fileTranslateCalls = [...apiLog];

	// 1c. Now add & select a DIFFERENT Timeline clip in the background!
	await evalJs(`window.__qa.addOtherTimelineClipAndSelect()`);
	await wait(100);
	const afterBgTimelineSelect = await evalJs(`({
		chipName: document.querySelector('[data-attachment-name]')?.textContent?.trim() ?? null,
		route: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-route'),
		sourceKind: document.querySelector('[data-video-translator]')?.getAttribute('data-translator-source-kind'),
		text: document.querySelector('[data-translator-text]')?.value ?? "",
		hasLipsync: Boolean(document.querySelector('[data-translator-lipsync]')),
		hasDub: Boolean(document.querySelector('[data-translator-dub]')),
	})`);
	console.log("afterBgTimelineSelect:", JSON.stringify(afterBgTimelineSelect));

	// 1d. Uncheck Lipsync -> Voice-only Dub on Computer file
	apiLog = [];
	await evalJs(`window.__qa.clearSpendAsks(); window.__qa.resetTimelineInsertCount();`);
	await evalJs(`document.querySelector('[data-translator-lipsync]')?.click()`);
	await wait(80);
	const voiceOnlyChecked = await evalJs(`document.querySelector('[data-translator-lipsync]')?.getAttribute('data-state')`);
	console.log("voiceOnlyChecked:", voiceOnlyChecked);
	await evalJs(`document.querySelector('[data-translator-dub]')?.click()`);
	await wait(1200);
	const voiceOnlyCalls = [...apiLog];
	const voiceOnlyState = await evalJs(`({
		resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
		mediaTakeCount: document.querySelectorAll('[data-translator-media-result]').length,
		timelineInserts: window.__qa.getTimelineInsertCount(),
		spendAsks: window.__qa.getSpendAsks(),
		errorText: document.querySelector('[data-translator-error]')?.textContent?.trim() ?? null,
	})`);
	console.log("voiceOnlyState:", JSON.stringify(voiceOnlyState));

	// 1e. Re-check Lipsync -> Dub + Lipsync on Computer file
	apiLog = [];
	await evalJs(`window.__qa.clearSpendAsks(); window.__qa.resetTimelineInsertCount();`);
	await evalJs(`document.querySelector('[data-translator-lipsync]')?.click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-translator-dub]')?.click()`);
	await wait(1800);
	const dubLipsyncCalls = [...apiLog];
	const dubLipsyncState = await evalJs(`({
		resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
		mediaTakeCount: document.querySelectorAll('[data-translator-media-result]').length,
		timelineInserts: window.__qa.getTimelineInsertCount(),
		spendAsks: window.__qa.getSpendAsks(),
		errorText: document.querySelector('[data-translator-error]')?.textContent?.trim() ?? null,
	})`);
	console.log("dubLipsyncState:", JSON.stringify(dubLipsyncState));

	// 1f. Adversarial check: Switch to RU while translated -> check translation language badge!
	await evalJs(`window.__qa.setLang("ru")`);
	await wait(80);
	const translatorRuBadge = await evalJs(`(() => {
		const pills = [...document.querySelectorAll('[data-translator-studio] span.rounded-full')].map(e => e.textContent?.trim());
		const lands = document.querySelector('[data-translator-lands]')?.textContent?.trim() ?? null;
		const dest = document.querySelector('[data-translator-media-destination]')?.textContent?.trim() ?? null;
		return { pills, lands, dest };
	})()`);
	await evalJs(`window.__qa.setLang("en")`);

	// 1g. Adversarial check: Switch project -> does mediaTakes leak into Project 2?!
	await evalJs(`window.__qa.switchProject("qa-c2-proj-2")`);
	await wait(100);
	const project2MediaTakesLeak = await evalJs(`({
		resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
		mediaTakeCount: document.querySelectorAll('[data-translator-media-result]').length,
	})`);

	// 1h. ObjectURL leak check (isolated from importToMedia): Computer file attach -> replace with 2nd Computer file -> remove -> unmount!
	await evalJs(`window.__qa.unmount()`);
	await wait(80);
	const blobAfterImportUnmount = await evalJs(`window.__qa.getBlobStats()`);
	await evalJs(`window.__qa.resetBlobStats()`);
	await evalJs(`window.__qa.mount({ view: "translator", projectId: "qa-c2-proj-blob", emptyTimeline: true, selectClip: "none", lang: "en", theme: "dark" })`);
	await evalJs(`document.querySelector('[data-attachment-add]').click()`);
	await wait(60);
	await evalJs(`window.__qa.attachComputerVideoToTranslator()`);
	await wait(100);
	const blobAfterFile1 = await evalJs(`window.__qa.getBlobStats()`);
	await evalJs(`document.querySelector('[data-attachment-replace]').click()`);
	await wait(60);
	await evalJs(`window.__qa.attachComputerVideoToTranslator()`);
	await wait(100);
	const blobAfterFile2 = await evalJs(`window.__qa.getBlobStats()`);
	await evalJs(`document.querySelector('[data-attachment-remove]').click()`);
	await wait(80);
	const blobAfterRemove = await evalJs(`window.__qa.getBlobStats()`);
	await evalJs(`window.__qa.unmount()`);
	await wait(80);
	const blobAfterUnmount = {
		withImportMedia: blobAfterImportUnmount,
		isolatedAttach1: blobAfterFile1,
		isolatedReplace2: blobAfterFile2,
		isolatedRemove: blobAfterRemove,
		isolatedUnmount: await evalJs(`window.__qa.getBlobStats()`),
	};

	// 1i. Adversarial check: Start translating Media A (delayed), cancel mid-flight -> verify clean cancel & no stale text!
	apiLog = [];
	apiBehavior.transcribeDelayMs = 450;
	await evalJs(`window.__qa.mount({ view: "translator", projectId: "qa-c2-proj-cancel", emptyTimeline: true, selectClip: "none", lang: "en", theme: "dark" })`);
	await evalJs(`document.querySelector('[data-attachment-add]').click()`);
	await wait(60);
	await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
	await wait(60);
	await evalJs(`document.querySelector('[data-picker-media="qa-asset-media-pool"]').click()`);
	await wait(80);
	// Start translating Media A (takes 450ms)
	await evalJs(`document.querySelector('[data-translator-run]').click()`);
	await wait(80);
	const stageRunning = await evalJs(`document.querySelector('[data-translator-stage]')?.textContent?.trim() ?? null`);
	// Cancel mid-flight
	await evalJs(`document.querySelector('[data-translator-stage]')?.parentElement?.querySelector('button')?.click()`);
	await wait(150);
	const afterCancelTranslate = await evalJs(`({
		stage: document.querySelector('[data-translator-stage]')?.textContent?.trim() ?? null,
		error: document.querySelector('[data-translator-error]')?.textContent?.trim() ?? null,
		hasText: Boolean(document.querySelector('[data-translator-text]')),
	})`);
	apiBehavior.transcribeDelayMs = 0;

	results.probes.risk8_translator = {
		fileAttachState,
		afterFileTranslate,
		fileTranslateCalls,
		afterBgTimelineSelect,
		voiceOnlyChecked,
		voiceOnlyCalls,
		voiceOnlyState,
		dubLipsyncCalls,
		dubLipsyncState,
		translatorRuBadge,
		project2MediaTakesLeak,
		blobAfterUnmount,
		stageRunning,
		afterCancelTranslate,
	};

	// =========================================================================
	// SCREENSHOT 1 + METRICS: 01-after-c2-translator-1440x900-media.png
	// =========================================================================
	console.log("Capturing Screenshot 1: 01-after-c2-translator-1440x900-media.png...");
	apiLog = [];
	await setViewport(1440, 900);
	const trMountSamples = [];
	for (let i = 0; i < 5; i++) {
		const m = await evalJs(`window.__qa.mount({ view: "translator", projectId: "qa-c2-proj-shot1", emptyTimeline: true, selectClip: "none", lang: "en", theme: "dark" })`);
		trMountSamples.push(m.readyMs);
	}
	// Pick Media pool video & translate so screenshot shows Media source chip + Save to Media library + editable translation!
	await evalJs(`document.querySelector('[data-attachment-add]').click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-picker-media="qa-asset-media-pool"]').click()`);
	await wait(120);
	await evalJs(`document.querySelector('[data-translator-run]').click()`);
	await wait(900);
	const trDomMetrics = await evalJs(`window.__qa.measureSurface(1440, 900, 'textarea[data-translator-text]', '[data-translator-dub]')`);
	results.screenshots.translator_media_1440 = await screenshot("01-after-c2-translator-1440x900-media.png");
	const trTyping = await type30Chars('textarea[data-translator-text]');
	const trSorted = [...trMountSamples].sort((a, b) => a - b);
	results.metrics.translator_1440 = {
		...trDomMetrics,
		initialMountRenderMs: trSorted[Math.floor(trSorted.length / 2)],
		mountSamplesMs: trMountSamples,
		promptTyping30CharsAvgMs: trTyping.avgMs,
		promptTypingP95Ms: trTyping.p95Ms,
	};

	// =========================================================================
	// SCREENSHOT 2 + PROBE 2 (RISK #5): Lipsync Studio 1440x900 + Adversarial Checks
	// =========================================================================
	console.log("Running Probe 2 + Screenshot 2: Lipsync Studio 1440x900...");
	apiLog = [];
	apiBehavior.preflightDisconnectedRu = false;
	await setViewport(1440, 900);
	const lipMountSamples = [];
	for (let i = 0; i < 5; i++) {
		const m = await evalJs(`window.__qa.mount({ view: "lipsync", emptyTimeline: false, twoVideoClips: true, selectClip: "interview", withTrimmedAudioClip: true, lang: "en", theme: "dark" })`);
		lipMountSamples.push(m.readyMs);
	}
	// Verify preflight skip gate on empty words + closed ladder (ZERO /api/studio/preflight calls!)
	await wait(450);
	const preflightCallsWhenEmpty = apiLog.filter((c) => c.endpoint === "/api/studio/preflight").length;

	const lipDomMetrics = await evalJs(`window.__qa.measureSurface(1440, 900, 'textarea[data-lipsync-text]', '[data-lipsync-go]')`);
	// Also inspect exact column geometry of ToolFormGrid (check whether 3-col @73.75rem fires!)
	const lipGridGeometry = await evalJs(`(() => {
		const body = document.querySelector('[data-tool-form-body]')?.getBoundingClientRect();
		const src = document.querySelector('[data-tool-source]')?.getBoundingClientRect();
		const inp = document.querySelector('[data-tool-input]')?.getBoundingClientRect();
		const ctrl = document.querySelector('[data-tool-controls]')?.getBoundingClientRect();
		const ta = document.querySelector('textarea[data-lipsync-text]')?.getBoundingClientRect();
		return {
			bodyW: body ? Math.round(body.width) : 0,
			source: src ? { left: Math.round(src.left), top: Math.round(src.top), w: Math.round(src.width), h: Math.round(src.height) } : null,
			input: inp ? { left: Math.round(inp.left), top: Math.round(inp.top), w: Math.round(inp.width), h: Math.round(inp.height) } : null,
			controls: ctrl ? { left: Math.round(ctrl.left), top: Math.round(ctrl.top), w: Math.round(ctrl.width), h: Math.round(ctrl.height) } : null,
			textareaH: ta ? Math.round(ta.height) : 0,
		};
	})()`);
	results.screenshots.lipsync_1440 = await screenshot("02-after-c2-lipsync-1440x900.png");
	const lipTyping = await type30Chars('textarea[data-lipsync-text]');
	const lipSorted = [...lipMountSamples].sort((a, b) => a - b);
	results.metrics.lipsync_1440 = {
		...lipDomMetrics,
		gridGeometry: lipGridGeometry,
		initialMountRenderMs: lipSorted[Math.floor(lipSorted.length / 2)],
		mountSamplesMs: lipMountSamples,
		promptTyping30CharsAvgMs: lipTyping.avgMs,
		promptTypingP95Ms: lipTyping.p95Ms,
	};

	// 2a. Adversarial: Lipsync failed run -> count RunStatus cards simultaneously rendered!
	await evalJs(`window.__qa.injectLipsyncError()`);
	await wait(100);
	const lipErrorState = await evalJs(`({
		resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
		splitActive: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-split'),
		runStatusCount: document.querySelectorAll('[data-run-status], [role="alert"]').length,
		errorOccurrencesInDom: (document.body.textContent || "").split("Synthetic provider failure for QA audit").length - 1,
	})`);
	await evalJs(`window.__qa.clearLipsyncRuns()`);

	// 2b. An active job with no completed take stays in the canonical footer; no empty Takes pane.
	await evalJs(`window.__qa.injectLipsyncRunning()`);
	await wait(100);
	const lipRunningState = await evalJs(`({
		resultsState: document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),
		progressBarCount: (document.body.textContent || "").split("Sending the clip").length - 1,
	})`);
	await evalJs(`window.__qa.clearLipsyncRuns()`);

	// 2c. Adversarial: Lipsync Recording tab -> pick trimmed Timeline audio clip -> check if trim is preserved or dropped!
	apiLog = [];
	await evalJs(`document.querySelector('[data-segmented="lip-source"] [data-option="recording"]').click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-lipsync-recording] [data-attachment-add]').click()`);
	await wait(80);
	const recPickerClips = await evalJs(`[...document.querySelectorAll('[data-picker-clip]')].map(e => ({ id: e.getAttribute('data-picker-clip'), text: e.textContent?.trim() }))`);
	await evalJs(`document.querySelector('[data-picker-clip="qa-clip-audio"]')?.click()`);
	await wait(300);
	const recAfterClipPick = await evalJs(`({
		chipText: document.querySelector('[data-lipsync-recording] [data-attachment-chip]')?.textContent?.trim() ?? null,
		speechDuration: document.querySelector('[data-speech]')?.textContent?.trim() ?? null,
		uploads: ${JSON.stringify([])},
	})`);
	recAfterClipPick.uploads = apiLog.filter((c) => c.endpoint === "/api/studio/upload");


    await evalJs("window.__qa.mount({ view:'lipsync', preserveProject:true, preserveStores:true, lang:'en', theme:'dark' })");
    results.probes.recordingRestored = await evalJs("window.__recordingRestoreCheck()");
    results.probes.recordingRestored.preflights = apiLog.filter(c => c.endpoint === "/api/studio/preflight");
    results.probes.recordingRestored.uploads = apiLog.filter(c => c.endpoint === "/api/studio/upload");
    results.probes.recordingRestored.visible = await evalJs("({ duration:document.querySelector('[data-speech]')?.textContent, range:document.querySelector('[data-lipsync-recording-range]')?.textContent })");
	// 2d. Adversarial: Single video clip on timeline -> click Remove (×) on Lipsync Target clip chip -> does it remove or bounce back?
	await evalJs(`window.__qa.mount({ view: "lipsync", emptyTimeline: false, twoVideoClips: false, selectClip: "interview", lang: "en", theme: "dark" })`);
	await wait(80);
	await evalJs(`document.querySelector('[data-lipsync-target-box] [data-attachment-remove]').click()`);
	await wait(100);
	const singleClipAfterRemove = await evalJs(`({
		chipStillPresent: Boolean(document.querySelector('[data-lipsync-target-box] [data-attachment-chip]')),
		chipName: document.querySelector('[data-lipsync-target-box] [data-attachment-name]')?.textContent?.trim() ?? null,
		emptyVisible: Boolean(document.querySelector('[data-testid="clip-empty"]')),
	})`);


    await evalJs("window.__qa.mount({ view:'lipsync', preserveProject:true, preserveStores:true, lang:'en', theme:'dark' })");
    results.probes.removeRemount = await evalJs("({empty:!!document.querySelector('[data-testid=clip-empty]'),chip:!!document.querySelector('[data-lipsync-target-box] [data-attachment-chip]')})");
    await evalJs("window.__qa.selectTimelineClip('interview')");
    results.probes.reselectTarget = await evalJs("({chip:!!document.querySelector('[data-lipsync-target-box] [data-attachment-chip]')})");
	// 2e. Adversarial UIST-111-06: RU Lipsync disconnected -> type words -> verify localized RU connection message!
	apiLog = [];
	apiBehavior.connected = false;
	apiBehavior.preflightDisconnectedRu = true;
	await evalJs(`window.__qa.mount({ view: "lipsync", connected: false, emptyTimeline: false, selectClip: "interview", lang: "ru", theme: "dark" })`);
	await wait(450);
	const ruDisconnectedPreflightBeforeType = apiLog.filter((c) => c.endpoint === "/api/studio/preflight").length;
	await evalJs(`window.__qa.setLipsyncText("Привет, это тест синхронизации губ")`);
	await wait(550);
	const ruDisconnectedState = await evalJs(`({
		footerHint: document.querySelector('[data-testid="footer-hint"]')?.textContent?.trim() ?? null,
		enginePill: document.querySelector('[data-studio-engine]')?.textContent?.trim() ?? null,
		goDisabled: Boolean(document.querySelector('[data-lipsync-go]')?.disabled),
	})`);
	apiBehavior.connected = true;
	apiBehavior.preflightDisconnectedRu = false;

	// 2f. Adversarial: PhotoAvatar renders cleanly when photo is selected
	await evalJs(`window.__qa.mount({ view: "lipsync", emptyTimeline: false, selectClip: "photo", lang: "en", theme: "dark" })`);
	await wait(80);
	const photoAvatarState = await evalJs(`({
		hasPhotoAvatar: Boolean(document.querySelector('[data-photo-avatar]')),
		hasReplaceBtn: Boolean(document.querySelector('[data-photo-avatar-replace]')),
		hasRunBtn: Boolean(document.querySelector('[data-photo-avatar-run]')),
	})`);

	// 2g. Adversarial: AddVoiceDialog (Risk #5 + VSHELL-111-01 RU Enter guard + NO auto-clone on attach)
	apiLog = [];
	await evalJs(`window.__qa.mount({ view: "add-voice", addVoiceOpen: true, lang: "ru", theme: "dark" })`);
	await wait(100);
	await evalJs(`document.querySelector('[data-testid="add-voice"] [data-attachment-add]').click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
	await wait(80);
	await evalJs(`document.querySelector('[data-picker-media="qa-asset-voice"]').click()`);
	await wait(120);
	await evalJs(`(() => {
		const input = document.querySelector('[data-testid="add-voice-name"]');
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
		setter.call(input, "Мой голос RU");
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.focus();
	})()`);
	await wait(60);
	await pressKey("Enter", "Enter", 13);
	const addVoiceAfterEnterRu = await evalJs(`({
		dialogOpen: Boolean(document.querySelector('[data-testid="add-voice"]')),
		name: document.querySelector('[data-testid="add-voice-name"]')?.value ?? "",
		primaryDisabled: Boolean(document.querySelector('[data-testid="my-voices-run"]')?.disabled),
		priceText: document.querySelector('[data-testid="add-voice-price"]')?.textContent?.trim() ?? null,
	})`);
	const addVoiceCloneCalls = apiLog.filter((c) => c.endpoint === "/api/studio/jobs/voice-clone").length;

	results.probes.risk5_lipsync_and_voice = {
		preflightCallsWhenEmpty,
		lipGridGeometry,
		lipErrorState,
		lipRunningState,
		recPickerClips,
		recAfterClipPick,
		singleClipAfterRemove,
		ruDisconnectedPreflightBeforeType,
		ruDisconnectedState,
		photoAvatarState,
		addVoiceAfterEnterRu,
		addVoiceCloneCalls,
	};

	// =========================================================================
	// SCREENSHOT 3 + PROBE 3 (RISK #1, #7, REVIEW_115_116): Voice-over RU 1440x900 Disconnected
	// =========================================================================
	console.log("Running Probe 3 + Screenshot 3: Voice-over RU 1440x900 Disconnected...");
	apiBehavior.connected = false;
	await setViewport(1440, 900);
	await evalJs(`localStorage.clear();`);
	await evalJs(`window.__qa.mount({ view: "voice-audio", projectId: "qa-c2-proj-voice-ru", connected: false, lang: "ru", theme: "dark" })`);
	await wait(120);
	const voiceRuDisconnectedAudio = await evalJs(`(() => {
		const root = document.querySelector('[data-tool-layout]');
		const body = document.querySelector('[data-tool-form-body]')?.getBoundingClientRect();
		const ta = document.querySelector('textarea[data-generate-prompt="voice"]')?.getBoundingClientRect();
		const inp = document.querySelector('[data-tool-input]')?.getBoundingClientRect();
		const ctrl = document.querySelector('[data-tool-controls]')?.getBoundingClientRect();
		const res = document.querySelector('[data-tool-results]')?.getBoundingClientRect();
		const bodyText = document.body.textContent || "";
		return {
			bodyW: body ? Math.round(body.width) : 0,
			textareaW: ta ? Math.round(ta.width) : 0,
			textareaH: ta ? Math.round(ta.height) : 0,
			inputRect: inp ? { left: Math.round(inp.left), top: Math.round(inp.top), w: Math.round(inp.width), h: Math.round(inp.height) } : null,
			controlsRect: ctrl ? { left: Math.round(ctrl.left), top: Math.round(ctrl.top), w: Math.round(ctrl.width), h: Math.round(ctrl.height) } : null,
			resultsW: res ? Math.round(res.width) : 0,
			resultsCollapsed: root?.getAttribute('data-results-collapsed'),
			hasForcedAddButton: Boolean(document.querySelector('[data-attachment-add]')),
			unsupportedBanners: document.querySelectorAll('[data-generate-unsupported]').length,
			connectAiButtons: [...document.querySelectorAll('button')].filter(b => /Подключить|Добавьте ключ|Connect AI|Add a key/i.test(b.textContent || "")).map(b => b.textContent?.trim()),
			footerReasonCount: document.querySelectorAll('[data-cta-disabled-reason]').length,
		};
	})()`);
	results.screenshots.voice_ru_1440_empty = await screenshot("03-after-c2-voice-1440x900-empty-ru.png");

	// Also check AI->Voice inside ToolHub when disconnected (does ToolHub add a SECOND Connect AI prompt?)
	await evalJs(`window.__qa.mount({ view: "voice-ai-hub", hubSection: "voice", connected: false, lang: "ru", theme: "dark" })`);
	await wait(120);
	const voiceAiHubDisconnected = await evalJs(`({
		connectButtons: [...document.querySelectorAll('button')].filter(b => /Подключить|Добавьте ключ|Connect AI|Add a key/i.test(b.textContent || "")).map(b => ({ text: b.textContent?.trim(), attr: b.hasAttribute('data-hub-tool-engine') ? 'hub-header' : b.hasAttribute('data-ai-open-settings') ? 'voice-banner' : 'other' })),
	})`);

	// Also check AI->Translator & AI->Lipsync inside ToolHub for duplicate engine pills!
	apiBehavior.connected = true;
	await evalJs(`window.__qa.mount({ view: "translator-ai-hub", hubSection: "translator", connected: true, lang: "en", theme: "dark" })`);
	await wait(100);
	const translatorHubEnginePills = await evalJs(`[...document.querySelectorAll('[data-hub-tool-engine], [data-studio-engine]')].map(e => ({ attr: e.hasAttribute('data-hub-tool-engine') ? 'hub' : 'tool', text: e.textContent?.trim(), visible: getComputedStyle(e).display !== 'none' }))`);

	await evalJs(`window.__qa.mount({ view: "lipsync-ai-hub", hubSection: "photo", connected: true, lang: "en", theme: "dark" })`);
	await wait(100);
	const lipsyncHubEnginePills = await evalJs(`[...document.querySelectorAll('[data-hub-tool-engine], [data-studio-engine]')].map(e => ({ attr: e.hasAttribute('data-hub-tool-engine') ? 'hub' : 'tool', text: e.textContent?.trim(), visible: getComputedStyle(e).display !== 'none' }))`);

	// Also verify panel -> window -> Bring back -> Audio->Voice draft sync (Risk #7)
	await evalJs(`window.__qa.mount({ view: "voice-ai-hub", hubSection: "voice", connected: true, lang: "en", theme: "dark" })`);
	await wait(80);
	await evalJs(`window.__qa.setVoiceText("Draft survives panel -> window -> Bring back -> Audio")`);
	await wait(60);
	await evalJs(`window.__qa.rerender({ view: "voice-ai-hub", windowedVoice: true })`);
	await wait(80);
	const voiceWindowedDraft = await evalJs(`({
		bringBackVisible: Boolean(document.querySelector('[data-hub-bring-back]')),
		floatingText: document.querySelector('[data-floating-voice-window] textarea[data-generate-prompt="voice"]')?.value ?? "",
	})`);
	await evalJs(`window.__qa.rerender({ view: "voice-ai-hub", windowedVoice: false })`);
	await wait(80);
	const voiceBroughtBackText = await evalJs(`document.querySelector('textarea[data-generate-prompt="voice"]')?.value ?? ""`);
	await evalJs(`window.__qa.mount({ view: "voice-audio", preserveProject: true, preserveStores: true, lang: "en", theme: "dark" })`);
	await wait(80);
	const voiceAudioEntryText = await evalJs(`document.querySelector('textarea[data-generate-prompt="voice"]')?.value ?? ""`);

	results.probes.risk1_risk7_voice = {
		voiceRuDisconnectedAudio,
		voiceAiHubDisconnected,
		translatorHubEnginePills,
		lipsyncHubEnginePills,
		voiceWindowedDraft,
		voiceBroughtBackText,
		voiceAudioEntryText,
	};

	// =========================================================================
	// SCREENSHOT 4: 04-after-c2-lipsync-720x600-light.png
	// =========================================================================
	console.log("Capturing Screenshot 4: 04-after-c2-lipsync-720x600-light.png...");
	apiBehavior.connected = true;
	await setViewport(720, 600);
	await evalJs(`window.__qa.mount({ view: "lipsync", connected: true, emptyTimeline: false, selectClip: "interview", lang: "en", theme: "light" })`);
	await wait(150);
	const lip720LightMetrics = await evalJs(`window.__qa.measureSurface(720, 600, 'textarea[data-lipsync-text]', '[data-lipsync-go]')`);
	results.screenshots.lipsync_720_light = await screenshot("04-after-c2-lipsync-720x600-light.png");
	results.metrics.lipsync_720_light = lip720LightMetrics;

	// =========================================================================
	// PROBE 4: 4-VIEWPORT × DARK/LIGHT MATRIX across Translator, Lipsync, Voice, Inspector, MediaClipTool
	// =========================================================================
	console.log("Running 4-viewport Dark/Light matrix...");
	const viewports = [
		[320, 600, "dark", "ru"],
		[720, 600, "light", "en"],
		[1440, 900, "dark", "en"],
		[1920, 1080, "light", "ru"],
	];
	for (const [w, h, theme, lang] of viewports) {
		await setViewport(w, h);
		for (const surface of ["translator", "lipsync", "voice-audio", "inspector-tools", "media-clip-tool"]) {
			await evalJs(`window.__qa.clearErrors()`);
			await evalJs(`window.__qa.mount({ view: ${JSON.stringify(surface)}, connected: true, emptyTimeline: false, selectClip: "interview", lang: ${JSON.stringify(lang)}, theme: ${JSON.stringify(theme)} })`);
			await wait(90);
			const check = await evalJs(`(() => {
				const root = document.querySelector('[data-tool-layout]') || document.querySelector('[data-media-clip-tool]') || document.querySelector('#root');
				const overflow = (root && root.scrollWidth > root.clientWidth + 1) || document.documentElement.scrollWidth > ${w} + 1;
				const foot = document.querySelector('[data-tool-footer]');
				const footBottom = foot ? Math.round(foot.getBoundingClientRect().bottom) : null;
				const errs = window.__qa.getErrors();
				const chipVideos = document.querySelectorAll('[data-attachment-chip] video').length;
				return { overflow, footBottom, chipVideos, consoleErrors: errs.consoleErrors, pageErrors: errs.pageErrors };
			})()`);
			results.matrix.push({ surface, viewport: `${w}x${h}`, theme, lang, ...check });
		}
	}


    await setViewport(720, 600);
    await evalJs("window.__qa.mount({view:'lipsync',connected:true,emptyTimeline:false,selectClip:'interview',lang:'ru',theme:'dark'})");
    const longError = "Не удалось подготовить ролик. Проверьте выбранную дорожку и подключение сервиса. ".repeat(40);
    await evalJs("window.__qa.injectLipsyncError(" + JSON.stringify(longError) + ")");
    await wait(80);
    results.probes.longRuError = await evalJs("(() => { const e=document.querySelector('[data-lipsync-error]');const f=document.querySelector('[data-tool-footer]');const b=document.querySelector('[data-run-retry]');if(b)b.scrollIntoView({block:'nearest'});return {height:e?.getBoundingClientRect().height,footerBottom:f?.getBoundingClientRect().bottom,alerts:document.querySelectorAll('[role=alert]').length,retryCount:document.querySelectorAll('[data-run-retry]').length,retryBottom:b?.getBoundingClientRect().bottom,retryVisible:b?document.elementFromPoint(b.getBoundingClientRect().left+2,b.getBoundingClientRect().top+2)===b:false,overflow:document.documentElement.scrollWidth>720};})()");
    results.screenshots.longRuError = await screenshot("05-long-ru-error-720x600.png");
    await evalJs("window.__qa.clearLipsyncRuns();window.__qa.injectLipsyncRunning()");
    await wait(60);
    results.probes.cancelLipsync = await evalJs("(() => {const before={status:document.querySelectorAll('[role=status]').length,progress:document.querySelectorAll('[data-testid=run-progress]').length,stop:document.querySelectorAll('[data-run-stop]').length};document.querySelector('[data-run-stop]')?.click();return {before,cancelled:window.__cancelled};})()");
    await wait(60);

    // Controlled asynchronous boundary, real MediaClipToolDialog and real CSS:
    // abort job A, start B, then deliver A's stale stage/finally and ensure B survives.
    await evalJs("window.__qa.mount({view:'media-clip-tool',mediaToolKind:'lipsync',connected:true,emptyTimeline:false,selectClip:'interview',lang:'ru',theme:'dark'}).then(() => window.__prepareMediaFake())");
    await evalJs("(() => {const el=document.querySelector('[data-media-clip-tool-text]');if(!el)throw new Error('Missing media textarea '+document.body.textContent.slice(-800));Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Проверка отмены');el.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await wait(40);
    await evalJs("document.querySelector('[data-media-clip-tool-run]').click()");
    await wait(50);
    results.probes.mediaRunning = await evalJs("({statuses:document.querySelectorAll('[data-media-clip-footer] [role=status]').length,duplicateStage:(document.body.textContent||'').split('Controlled run 1').length-1,resultsState:document.querySelector('[data-tool-layout]')?.getAttribute('data-tool-results-state'),cancel:!!document.querySelector('[data-media-clip-cancel]'),modelId:window.__mediaRuns[0]?.options.modelId})");
    await evalJs("document.querySelector('[data-media-clip-cancel]').click()");
    await wait(40);
    results.probes.mediaCancelled = await evalJs("({aborted:window.__mediaRuns[0]?.options.signal.aborted,busy:document.querySelector('[data-media-clip-tool-run]')?.disabled})");
    await evalJs("document.querySelector('[data-media-clip-tool-run]').click()");
    await wait(40);
    await evalJs("window.__mediaRuns[0].stage('Stale A');window.__mediaRuns[0].resolve(null)");
    await wait(80);
    results.probes.mediaOldFinally = await evalJs("({running:document.querySelector('[data-media-clip-footer] [role=status]')?.textContent,disabled:document.querySelector('[data-media-clip-tool-run]')?.disabled,cancel:!!document.querySelector('[data-media-clip-cancel]')})");
    await evalJs("window.__qa.switchProject('qa-c2-media-next')");
    await wait(60);
    await evalJs("window.__mediaRuns[1].stage('Stale B');window.__mediaRuns[1].resolve(null)");
    await wait(60);
    results.probes.mediaProjectSwitch = await evalJs("({aborted:window.__mediaRuns[1].options.signal.aborted,statusCount:document.querySelectorAll('[data-media-clip-footer] [role=status]').length,takeCount:document.querySelectorAll('[data-media-clip-results] [data-gen-card]').length})");
    await evalJs("window.__mediaFake=null");
	// Final Blob URL leak check after unmounting everything
	await evalJs(`window.__qa.unmount()`);
	await wait(80);
	results.probes.finalBlobStats = await evalJs(`window.__qa.getBlobStats()`);

	// Check git status remained 100% clean
	const gitStatusAfter = execFileSync("git", ["status", "--short", "--untracked-files=no"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
	results.gitCleanAfter = gitStatusAfter === "";

	fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
	console.log(`QA COMPLETE! Results saved to ${RESULTS_PATH}`);
	console.log("Screenshots:", results.screenshots);

    const lip = results.probes.risk5_lipsync_and_voice;
    const voice = results.probes.risk1_risk7_voice;
    assert.equal(lip.recAfterClipPick.speechDuration, "3.0 s");
    assert.equal(lip.lipErrorState.errorOccurrencesInDom, 1);
    assert.equal(lip.lipRunningState.progressBarCount, 1);
    assert.equal(lip.lipRunningState.resultsState, "empty");
    assert.equal(lip.singleClipAfterRemove.chipStillPresent, false);
    assert.deepEqual(results.probes.removeRemount, {empty:true,chip:false});
    assert.equal(results.probes.reselectTarget.chip, true);
    assert.equal(voice.voiceAiHubDisconnected.connectButtons.length, 1);
    assert.equal(voice.translatorHubEnginePills.length, 1);
    assert.equal(voice.lipsyncHubEnginePills.length, 1);
    assert.ok(voice.voiceRuDisconnectedAudio.inputRect.h < 200);
    assert.ok(Math.abs(voice.voiceRuDisconnectedAudio.inputRect.top - voice.voiceRuDisconnectedAudio.controlsRect.top) < 2);
    assert.equal(results.probes.recordingRestored.speech.seconds, 3);
    assert.equal(results.probes.recordingRestored.storedFileBytes, 264644);
    assert.equal(results.probes.recordingRestored.sourceIntact, 8);
    assert.ok(results.probes.recordingRestored.preflights.some(c => String(c.body.audioFileId).includes("(clip).wav")));
    assert.ok(results.probes.longRuError.height <= 193);
    assert.ok(results.probes.longRuError.footerBottom <= 601);
    assert.equal(results.probes.longRuError.alerts, 1);
    assert.equal(results.probes.longRuError.retryCount, 1);
    assert.ok(results.probes.longRuError.retryBottom <= 601);
    assert.equal(results.probes.longRuError.overflow, false);
    assert.equal(results.probes.cancelLipsync.before.progress, 1);
    assert.equal(results.probes.cancelLipsync.before.status, 1);
    assert.equal(results.probes.cancelLipsync.before.stop, 1);
    assert.equal(results.probes.cancelLipsync.cancelled, 1);
    assert.equal(results.probes.mediaRunning.statuses, 1);
    assert.equal(results.probes.mediaRunning.duplicateStage, 1);
    assert.equal(results.probes.mediaRunning.resultsState, "empty");
    assert.equal(results.probes.mediaRunning.cancel, true);
    assert.ok(results.probes.mediaRunning.modelId);
    assert.deepEqual(results.probes.mediaCancelled, {aborted:true,busy:false});
    assert.equal(results.probes.mediaOldFinally.running, "Controlled run 2");
    assert.equal(results.probes.mediaOldFinally.disabled, true);
    assert.equal(results.probes.mediaProjectSwitch.aborted, true);
    assert.equal(results.probes.mediaProjectSwitch.statusCount, 0);
    for(const row of results.matrix.filter(r=>["lipsync","voice-audio","media-clip-tool"].includes(r.surface))) {
      assert.equal(row.overflow,false);
      assert.equal(row.consoleErrors.length,0);
      assert.equal(row.pageErrors.length,0);
    }
    console.log("DEPT02 assertions PASS: trim/reopen/range, one status, bounded error/retry/cancel, removal/reselection, Voice layout, late-stage/finally/project guards");

} finally {
	ws.close();
	chrome.kill("SIGKILL");
	server.stop(true);
	fs.rmSync(tmpDir, { recursive: true, force: true });
}

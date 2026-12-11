import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorCore } from "@/core";
import { usePoint } from "@/cloud/client";
import { resolveAiEngineStatus, ToolHub } from "@/components/editor/panels/assets/ai-hub";
import { useAiWindows } from "@/components/editor/panels/assets/ai-windows-store";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { AI_TOOLS } from "@/components/editor/panels/assets/capcut-tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useFal, type FalStatus } from "@/fal/client";
import * as runMod from "@/generate/run";
import { setLanguage, useLang } from "@/i18n";
import * as editorBridge from "@/studio/client/editor-bridge";
import { useStudioStore } from "@/studio/client/studio-store";
import { LocalGenerator } from "../generate-view";
import { VideoTranslator } from "../video-translator";

const readSrc = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// Zustand v5 uses getInitialState() for React 19 server rendering (renderToStaticMarkup).
// Keep original references and restore cleanly after each test.
const falInit = useFal.getInitialState();
const pointInit = usePoint.getInitialState();
const panelInit = useAssetsPanelStore.getInitialState();
const winInit = useAiWindows.getInitialState();
const studioInit = useStudioStore.getInitialState();
const langInit = useLang.getInitialState();

const origFalStatus = falInit.status;
const origPointStatus = pointInit.status;
const origSections = { ...panelInit.sections };
const origOpenWindows = [...winInit.open];
const origDrafts = { ...studioInit.drafts };
const origLang = langInit.lang;

beforeEach(() => {
	EditorCore.reset();
});

function setFalStatus(status: FalStatus | null) {
	falInit.status = status;
	useFal.setState({ status });
}

function setPointStatus(status: ReturnType<typeof usePoint.getState>["status"]) {
	pointInit.status = status;
	usePoint.setState({ status });
}

function setAvatarSection(section: string) {
	const sections = { ...panelInit.sections, avatar: section };
	panelInit.sections = sections;
	useAssetsPanelStore.setState({ sections });
}

function setOpenWindows(open: string[]) {
	winInit.open = open;
	useAiWindows.setState({ open });
}

function makeFalStatus(backend: "wavespeed" | "modal" | null): FalStatus {
	return {
		key: backend !== null,
		backend: backend ?? undefined,
		wavespeed: backend === "wavespeed",
		modal: backend === "modal",
		hint: null,
		choices: {
			tts: "",
			lipsync: "",
			image: "",
			video: "",
			clone: "",
			llm: "",
		},
		models: [],
		spent: { total: 0, byTask: {} },
		kie: { key: false, hint: null, spent: { total: 0, byTask: {} } },
		argo: { key: false, hint: null, spent: { total: 0, byTask: {} } },
	};
}

afterEach(() => {
	setFalStatus(origFalStatus);
	setPointStatus(origPointStatus);
	panelInit.sections = { ...origSections };
	useAssetsPanelStore.setState({ sections: { ...origSections } });
	setOpenWindows([...origOpenWindows]);
	studioInit.drafts = { ...origDrafts };
	useStudioStore.setState({ drafts: { ...origDrafts } });
	langInit.lang = origLang;
	setLanguage("en");
});

describe("Studio AI Redesign Dept B — layout & container contracts", () => {
	test("ai-windows.tsx removes the max-w-[34rem] straitjacket around Translator", () => {
		const src = readSrc("../../../components/editor/panels/assets/ai-windows.tsx");
		expect(src).not.toContain("max-w-[34rem]");
		expect(src).toContain("data-ai-window={key}");
		expect(src).toContain("data-ai-window-tools");
		expect(src).toContain("data-ai-window-switch={tool.key}");
		expect(src).toContain("data-ai-window-canvas");
	});

	test("capcut-tabs.tsx lets VideoTranslator fill its container and defines studio tool accents & backend-agnostic chips", () => {
		const src = readSrc("../../../components/editor/panels/assets/capcut-tabs.tsx");
		expect(src).not.toContain('className="min-h-0 flex-1 overflow-y-auto" data-avatar-section="translator"');
		expect(src).toContain('data-avatar-section="translator"');
		expect(AI_TOOLS).toHaveLength(5);
		const videoTool = AI_TOOLS.find((t) => t.key === "ai-video");
		expect(videoTool?.chip).toBe("Video Studio");
		for (const tool of AI_TOOLS) {
			expect(tool.chip).toBeTruthy();
			expect(tool.accent).toBeTruthy();
		}
	});

	test("video-translator.tsx manages fallback blob URL safely for StrictMode, resets playing on clip change, and places error by stage", () => {
		const src = readSrc("../video-translator.tsx");
		expect(src).not.toContain("useMemo(() => (clip?.asset.file ? URL.createObjectURL");
		expect(src).toContain("clip?.asset.url");
		expect(src).toContain("setPlaying(false)");
		expect(src).toContain('t("Source language")');
		expect(src).toContain("!heard && error");
		expect(src).toContain("heard && error");
		// Verify error renders inside source column when !heard and inside footer when heard (never duplicated)
		const sourceStart = src.indexOf("data-translator-source");
		const studioStart = src.indexOf("data-translator-studio");
		const footerStart = src.indexOf("data-translator-footer");
		const preErrIdx = src.indexOf("!heard && error");
		const postErrIdx = src.indexOf("heard && error", studioStart);
		expect(preErrIdx).toBeGreaterThan(sourceStart);
		expect(preErrIdx).toBeLessThan(studioStart);
		expect(postErrIdx).toBeGreaterThan(footerStart);
		expect(src.match(/data-translator-error/g)?.length).toBe(2);
	});

	test("tool-layout.module.css preserves all adaptive rem breakpoints and adds responsive translator split", () => {
		const css = readSrc("../tool-layout.module.css");
		expect(css).toContain("@container (min-width: 45rem)");
		expect(css).toContain("@container (min-width: 70rem)");
		expect(css).toContain("@container (min-width: 73.75rem)");
		expect(css).toContain(".translator");
		expect(css).toContain(".translator [data-translator-workspace]");
		expect(css).toContain("grid-template-columns: minmax(19rem, 0.92fr) minmax(22rem, 1.08fr)");
	});

	test("generate-view.tsx and lipsync-view.tsx preserve critical data-* contracts and include studio engine badge", () => {
		const gen = readSrc("../generate-view.tsx");
		const lip = readSrc("../../../studio/components/lipsync-view.tsx");
		expect(gen).toContain('data-generate-prompt="voice"');
		expect(gen).toContain("data-voice-editor");
		expect(gen).toContain("data-voice-create");
		expect(gen).toContain("data-studio-engine");
		expect(lip).toContain("data-lipsync-text");
		expect(lip).toContain("data-lipsync-footer");
		expect(lip).toContain("data-lipsync-window");
		expect(lip).toContain("data-studio-engine");
	});
});

describe("AI Studio Hub (ai-hub.tsx)", () => {
	test("renders AI Studio header, Node Canvas hero banner, all 5 rich tool cards, and live engine status for WaveSpeed, Modal, and disconnected states", () => {
		// WaveSpeed connected
		setFalStatus(makeFalStatus("wavespeed"));
		setPointStatus({ connected: true, backend: "wavespeed" });
		const wsHtml = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(wsHtml).toContain('data-materials="avatar"');
		expect(wsHtml).toContain("data-hub-grid");
		expect(wsHtml).toContain('data-hub-canvas="shelf"');
		expect(wsHtml).toContain("data-hub-key");
		expect(wsHtml).toContain("AI Studio");
		expect(wsHtml).toContain("WaveSpeed");
		expect(wsHtml).toContain("Build visual AI pipelines");
		for (const tool of AI_TOOLS) {
			expect(wsHtml).toContain(`data-hub-card="${tool.key}"`);
			expect(wsHtml).toContain(`data-nav-item="${tool.key}"`);
			expect(wsHtml).toContain(tool.chip!.replaceAll("&", "&amp;"));
		}

		// Modal connected
		setFalStatus(makeFalStatus("modal"));
		setPointStatus({ connected: true, backend: "modal" });
		const modalHtml = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(modalHtml).toContain("Modal");
		expect(modalHtml).not.toContain("Connect AI");

		// Disconnected
		setFalStatus(makeFalStatus(null));
		setPointStatus({ connected: false });
		const offHtml = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(offHtml).toContain("Connect AI");
		expect(offHtml).toContain("data-hub-key");
	});

	test("mixed-backend counterexamples: unconfigured active backend never displays the other stored backend as connected", () => {
		// Active backend is Modal (unconfigured), while an old WaveSpeed key is stored
		const modalUnconfigured: FalStatus = {
			...makeFalStatus("modal"),
			key: false,
			backend: "modal",
			modal: false,
			wavespeed: true,
		};
		setFalStatus(modalUnconfigured);
		setPointStatus({ connected: false, backend: "modal" });
		const modalOff = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(modalOff).toContain("Connect AI");
		expect(modalOff).not.toContain(">WaveSpeed<");

		// Even with a stale connected WaveSpeed point snapshot, explicit backend="modal" must stay disconnected
		setPointStatus({ connected: true, backend: "wavespeed" });
		const modalStalePoint = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(modalStalePoint).toContain("Connect AI");
		expect(modalStalePoint).not.toContain(">WaveSpeed<");

		// Symmetric case: active backend is WaveSpeed (unconfigured), while Modal is configured
		const wsUnconfigured: FalStatus = {
			...makeFalStatus("wavespeed"),
			key: false,
			backend: "wavespeed",
			wavespeed: false,
			modal: true,
		};
		setFalStatus(wsUnconfigured);
		setPointStatus({ connected: false, backend: "wavespeed" });
		const wsOff = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(wsOff).toContain("Connect AI");
		expect(wsOff).not.toContain(">Modal<");

		// Even with a stale connected Modal point snapshot, explicit backend="wavespeed" must stay disconnected
		setPointStatus({ connected: true, backend: "modal" });
		const wsStalePoint = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(wsStalePoint).toContain("Connect AI");
		expect(wsStalePoint).not.toContain(">Modal<");

		// Direct pure-function matrix including undefined-backend fallback
		expect(resolveAiEngineStatus({ backend: "modal", modal: false, wavespeed: true, kie: false }, { connected: false, backend: "modal" })).toEqual({ service: null, connected: false });
		expect(resolveAiEngineStatus({ backend: "modal", modal: false, wavespeed: true, kie: false }, { connected: true, backend: "wavespeed" })).toEqual({ service: null, connected: false });
		expect(resolveAiEngineStatus({ backend: "modal", modal: false, wavespeed: true, kie: false }, { connected: true, backend: "modal" })).toEqual({ service: "Modal", connected: true });
		expect(resolveAiEngineStatus({ backend: "wavespeed", wavespeed: false, modal: true, kie: false }, { connected: true, backend: "modal" })).toEqual({ service: null, connected: false });
		expect(resolveAiEngineStatus({ backend: "wavespeed", wavespeed: false, modal: true, kie: false }, { connected: true, backend: "wavespeed" })).toEqual({ service: "WaveSpeed", connected: true });
		expect(resolveAiEngineStatus(undefined, { connected: true, backend: "wavespeed" })).toEqual({ service: "WaveSpeed", connected: true });
		expect(resolveAiEngineStatus({ wavespeed: true, kie: false }, null)).toEqual({ service: "WaveSpeed", connected: true });
	});

	test("preserves OpenTool header and windowed state selectors", () => {
		setAvatarSection("translator");
		const openHtml = renderToStaticMarkup(
			<TooltipProvider>
				<ToolHub tab="avatar" tools={AI_TOOLS} render={(s) => <div data-rendered={s} />} />
			</TooltipProvider>,
		);
		expect(openHtml).toContain('data-materials-section="translator"');
		expect(openHtml).toContain("data-hub-header");
		expect(openHtml).toContain("data-hub-back");
		expect(openHtml).toContain("data-hub-title");
		expect(openHtml).toContain('data-hub-canvas="tool"');
		expect(openHtml).toContain("data-hub-window");
		expect(openHtml).toContain('data-rendered="translator"');

		setOpenWindows(["translator"]);
		const winHtml = renderToStaticMarkup(
			<TooltipProvider>
				<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />
			</TooltipProvider>,
		);
		expect(winHtml).toContain('data-hub-window="open"');
		expect(winHtml).toContain('data-hub-windowed="translator"');
		expect(winHtml).toContain("data-hub-bring-back");
	});

	test("renders natural Russian labels on AI Studio Hub and Video Translator when UI language is ru", () => {
		setLanguage("ru");
		setFalStatus(makeFalStatus(null));
		const ruHtml = renderToStaticMarkup(<ToolHub tab="avatar" tools={AI_TOOLS} render={() => <div />} />);
		expect(ruHtml).toContain("ИИ-студия");
		expect(ruHtml).toContain("Подключить ИИ");
		expect(ruHtml).toContain("Сценарий");
		expect(ruHtml).toContain("Видео-студия");
		expect(ruHtml).toContain("Автодубляж");

		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(null);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue(undefined);
		try {
			const trRu = renderToStaticMarkup(<VideoTranslator />);
			expect(trRu).toContain("1. Клип и язык");
			expect(trRu).toContain("2. Проверка перевода");
			expect(trRu).toContain("3. Голос и дубляж");
			expect(trRu).toContain("Исходный язык");
			expect(trRu).toContain("Добавить материал");
			expect(trRu).toContain("Выберите видео с таймлайна, из медиатеки или с компьютера");
			expect(trRu).toContain("Текущие параметры дубляжа");
		} finally {
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}
	});
});

describe("Video Translator full responsive studio (video-translator.tsx)", () => {
	test("renders 3-step pipeline, unified + source picker, and full-width unified setup before translation (WaveSpeed)", () => {
		setFalStatus(makeFalStatus("wavespeed"));
		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(null);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue(undefined);
		try {
			const html = renderToStaticMarkup(<VideoTranslator />);
			expect(html).toContain("data-video-translator");
			expect(html).toContain('data-tool-composer-mode="unified"');
			expect(html).toContain('data-tool-results-state="empty"');
			expect(html).toContain("data-attachment-add");
			expect(html).toContain("data-translator-steps");
			expect(html).toContain("1. Clip &amp; language");
			expect(html).toContain("2. Review translation");
			expect(html).toContain("3. Voice &amp; dub");
			expect(html).toContain("data-translator-workspace");
			expect(html).toContain("data-translator-clip");
			expect(html).toContain("data-translator-language");
			expect(html).toContain("data-translator-run");
			expect(html).toContain("Pick a video from Timeline, Media pool, or computer to preview &amp; translate its speech");
			expect(html).toContain("Active dubbing setup");
			expect(html).toContain('data-studio-engine="wavespeed"');
			expect(html).toContain("WaveSpeed");
		} finally {
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}
	});

	test("renders interactive clip preview stage and post-translation dubbing studio with all preserved selectors (Modal)", () => {
		setFalStatus(makeFalStatus("modal"));
		const fakeClip = {
			elementId: "el-1",
			trackId: "track-main",
			start: 0,
			at: 0,
			length: 12.5,
			asset: {
				id: "asset-1",
				name: "interview-take.mp4",
				url: "blob:canonical-asset-url",
				file: new File(["bytes"], "interview-take.mp4", { type: "video/mp4" }),
				thumbnailUrl: "blob:fake-thumb",
			},
		} as unknown as editorBridge.ClipRef;
		const blobSpy = spyOn(URL, "createObjectURL");
		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(fakeClip);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue("el-1");
		const draftSpy = spyOn(runMod, "useDraft").mockImplementation(((name: string, initial: unknown) => {
			if (name === "translator.language") return ["en", () => {}];
			if (name === "translator.heard") return [{ language: "en", original: "Привет мир", text: "Hello world" }, () => {}];
			if (name === "translator.text") return ["Hello world", () => {}];
			if (name === "translator.clip") return [JSON.stringify(["el-1", "asset-1", 0, 0, 12.5]), () => {}];
			return [initial, () => {}];
		}) as typeof runMod.useDraft);
		try {
			const html = renderToStaticMarkup(<VideoTranslator />);
			expect(blobSpy).not.toHaveBeenCalled();
			expect(html).toContain('src="blob:canonical-asset-url"');
			expect(html).toContain("<video");
			expect(html).toContain("object-contain");
			expect(html).toContain("interview-take.mp4");
			expect(html).toContain("0:12");
			expect(html).toContain("data-translator-original");
			expect(html).toContain("Привет мир");
			expect(html).toContain("data-translator-text");
			expect(html).toContain("Hello world");
			expect(html).toContain("data-translator-lipsync");
			expect(html).toContain("data-translator-dub");
			expect(html).toContain("data-translator-price=");
			expect(html).toContain('data-studio-engine="modal"');
			expect(html).toContain("Modal");
		} finally {
			blobSpy.mockRestore();
			draftSpy.mockRestore();
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}
	});

	test("surfaces target-language mismatch notice and voice-only replace option when lipsync is off", () => {
		setFalStatus(makeFalStatus("wavespeed"));
		const fakeClip = {
			elementId: "el-2",
			trackId: "track-main",
			start: 0,
			at: 0,
			length: 8,
			asset: { id: "asset-2", name: "demo.mp4", url: "blob:demo" },
		} as unknown as editorBridge.ClipRef;
		studioInit.drafts = {
			"|el-2": {
				source: "clip",
				text: "",
				voice: "",
				voiceName: "",
				model: "",
				fit: "trim",
				offset: 0,
				replaceClip: true,
				audioOnly: true,
				muteOriginal: true,
				captions: false,
			},
		};
		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(fakeClip);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue("el-2");
		const draftSpy = spyOn(runMod, "useDraft").mockImplementation(((name: string, initial: unknown) => {
			if (name === "translator.language") return ["es", () => {}];
			if (name === "translator.heard") return [{ language: "en", original: "Привет", text: "Hello" }, () => {}];
			if (name === "translator.text") return ["Hello", () => {}];
			if (name === "translator.clip") return [JSON.stringify(["el-2", "asset-2", 0, 0, 8]), () => {}];
			return [initial, () => {}];
		}) as typeof runMod.useDraft);
		try {
			const html = renderToStaticMarkup(<VideoTranslator />);
			expect(html).toContain("Target language changed");
			expect(html).toContain("Replace the original speech");
			expect(html).toContain("Mute the clip&#x27;s original audio track");
		} finally {
			draftSpy.mockRestore();
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}
	});
});

describe("Unified Studio Polish — Voice-over (generate-view.tsx)", () => {
	test("renders Voice-over with studio engine badge for WaveSpeed and Modal while preserving all data-* selectors", () => {
		setFalStatus(makeFalStatus("wavespeed"));
		const wsHtml = renderToStaticMarkup(<LocalGenerator kind="voice" />);
		expect(wsHtml).toContain('data-local-generator="voice"');
		expect(wsHtml).toContain("data-voice-form");
		expect(wsHtml).toContain('data-generate-prompt="voice"');
		expect(wsHtml).toContain('data-studio-engine="wavespeed"');
		expect(wsHtml).toContain("Voice &amp; settings");
		expect(wsHtml).toContain("WaveSpeed");

		setFalStatus(makeFalStatus("modal"));
		const modalHtml = renderToStaticMarkup(<LocalGenerator kind="voice" />);
		expect(modalHtml).toContain('data-studio-engine="modal"');
		expect(modalHtml).toContain("Modal");
	});
});

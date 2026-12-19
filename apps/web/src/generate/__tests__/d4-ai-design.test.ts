import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { TooltipProvider } from "@/components/ui/tooltip";
import { usePoint, type PointJob, type PointStatus } from "@/cloud/client";
import { ActiveJobLine } from "@/cloud/components/active-job";
import { EnginePill, PromptComposer, StudioWelcome } from "@/cloud/components/generation-actions";
import { ModelPicker } from "@/cloud/components/model-picker";
import { PointView } from "@/cloud/components/point-view";
import { VideoComposer } from "@/cloud/components/video-composer";
import { useFal, type FalStatus } from "@/fal/client";
import { setLanguage, useLang } from "@/i18n";
import { HIT_CSS } from "@/nodes/components/board";
import { NodeCard, StateLine } from "@/nodes/components/node-card";
import { ReadyChains } from "@/nodes/components/ready-chains";
import { makeNode } from "@/nodes/model";
import { useNodesStore } from "@/nodes/store";
import * as editorBridge from "@/studio/client/editor-bridge";
import { useStudioStore } from "@/studio/client/studio-store";
import * as runMod from "../run";
import { GenCard } from "../components/gen-card";
import { LocalGenerator } from "../components/generate-view";
import { ToolLayout } from "../components/tool-layout";
import { useChangePulse } from "../components/value-pulse";
import { VideoTranslator } from "../components/video-translator";

const readSrc = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

let EditorCore: typeof import("@/core").EditorCore;

const falInit = useFal.getInitialState();
const pointInit = usePoint.getInitialState();
const studioInit = useStudioStore.getInitialState();
const langInit = useLang.getInitialState();

const savedFal = falInit.status;
const savedPointStatus = pointInit.status;
const savedPointJobs = pointInit.jobs;
const savedPointVideo = pointInit.video;
const savedDrafts = { ...studioInit.drafts };
const savedLang = langInit.lang;

function withServerSnapshot<T extends object, R>(store: { getInitialState: () => T }, patch: Partial<T>, run: () => R): R {
	const initial = store.getInitialState();
	const prev: Partial<T> = {};
	for (const k of Object.keys(patch) as Array<keyof T>) prev[k] = initial[k];
	Object.assign(initial, patch);
	try {
		return run();
	} finally {
		Object.assign(initial, prev);
	}
}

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

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
});

afterEach(() => {
	EditorCore.reset();
	useNodesStore.getState().unload();
	falInit.status = savedFal;
	useFal.setState({ status: savedFal });
	pointInit.status = savedPointStatus;
	pointInit.jobs = savedPointJobs;
	pointInit.video = savedPointVideo;
	usePoint.setState({ status: savedPointStatus, jobs: savedPointJobs, video: savedPointVideo });
	studioInit.drafts = { ...savedDrafts };
	useStudioStore.setState({ drafts: { ...savedDrafts } });
	langInit.lang = savedLang;
	setLanguage("en");
});

describe("D4 — Calm --gz-ai* accent & zero decorative error red", () => {
	test("EnginePill, PromptComposer, StudioWelcome, and ModelPicker use D1 --gz-ai* studio tokens", () => {
		const pill = renderToStaticMarkup(createElement(EnginePill, { provider: "wavespeed", onClick: () => {} }));
		expect(pill).toContain("--gz-ok");

		const prompt = renderToStaticMarkup(
			createElement(PromptComposer, {
				kind: "video",
				value: "Cinematic lighting",
				onChange: () => {},
				placeholder: "Describe shot",
			}),
		);
		expect(prompt).toContain("--gz-ai");
		expect(prompt).toContain("--gz-well");

		const welcome = renderToStaticMarkup(
			createElement(StudioWelcome, {
				kind: "video",
				modelTitle: "Wan 2.6",
				provider: "modal",
				onPickPrompt: () => {},
			}),
		);
		expect(welcome).toContain("--gz-ai-soft");
		expect(welcome).toContain("--gz-ai-border");
		expect(welcome).toContain("data-gz-empty");
		expect(welcome).not.toContain("animate-pulse");
		expect(welcome).not.toContain("animate-spin");

		const picker = renderToStaticMarkup(
			createElement(ModelPicker, {
				kind: "video",
				value: "modal/wan-2-6",
				onChange: () => {},
				models: [{ id: "modal/wan-2-6", title: "Очень длинное русское название модели Wan 2.6 Pro", provider: "modal", priceLabel: "$0.02/s" }],
			}),
		);
		expect(picker).toContain("--gz-ai");
		expect(picker).toContain("tabular-nums");
		expect(picker).toContain("line-clamp-2");
	});

	test("VideoTranslator replaces decorative rose/red on active Lipsync card with calm --gz-ai* accent", () => {
		falInit.status = makeFalStatus("wavespeed");
		useFal.setState({ status: falInit.status });
		const fakeClip = {
			elementId: "el-d4",
			trackId: "track-main",
			start: 0,
			at: 0,
			length: 10,
			asset: { id: "asset-d4", name: "clip.mp4", url: "blob:d4-clip" },
		} as unknown as editorBridge.ClipRef;
		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(fakeClip);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue("el-d4");
		const draftSpy = spyOn(runMod, "useDraft").mockImplementation(((name: string, initial: unknown) => {
			if (name === "translator.language") return ["en", () => {}];
			if (name === "translator.heard") return [{ language: "en", original: "Привет", text: "Hello" }, () => {}];
			if (name === "translator.text") return ["Hello", () => {}];
			if (name === "translator.clip") return [JSON.stringify(["el-d4", "asset-d4", 0, 0, 10]), () => {}];
			return [initial, () => {}];
		}) as typeof runMod.useDraft);
		try {
			const html = renderToStaticMarkup(createElement(VideoTranslator));
			expect(html).toContain("data-translator-lipsync");
			expect(html).toContain("--gz-ai-border");
			expect(html).toContain("--gz-ai-soft");
			expect(html).not.toContain("rose-500");
			expect(html).not.toContain("rose-600");
		} finally {
			draftSpy.mockRestore();
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}
	});
});

describe("D4 — Semantic AI Job States & Honest Progress (zero fake percentages)", () => {
	test("GenCard distinguishes queued, running (indeterminate vs real %), done (.gz-card-enter), and failed", () => {
		const wrap = (node: ReturnType<typeof createElement>) =>
			renderToStaticMarkup(createElement(TooltipProvider, null, node));

		// Queued: caution/warn styling, never running %
		const queued = wrap(
			createElement(GenCard, { kind: "video", state: "queued", name: "Shot 1", stage: "Queued", onStop: () => {} }),
		);
		expect(queued).toContain('data-gen-status="queued"');
		expect(queued).toContain("--gz-warn-soft");
		expect(queued).toContain("--gz-warn-border");
		expect(queued).toContain("Queued");
		expect(queued).not.toContain("0%");

		// Running with progress=0: honest indeterminate indicator, NEVER fake "0%" or "width:4%"
		const runningIndet = wrap(
			createElement(GenCard, { kind: "video", state: "running", name: "Shot 2", progress: 0, stage: "Generating", onStop: () => {} }),
		);
		expect(runningIndet).toContain('data-gen-status="running"');
		expect(runningIndet).toContain("--gz-ai-soft");
		expect(runningIndet).toContain("gaziyav-progress-wait");
		expect(runningIndet).toContain("data-indeterminate-progress");
		expect(runningIndet).toContain("Generating");
		expect(runningIndet).not.toContain(">0%<");
		expect(runningIndet).not.toContain("width:4%");

		// Positive control: Running with real progress=42 shows real 42% and NO indeterminate wait bar
		const runningReal = wrap(
			createElement(GenCard, { kind: "video", state: "running", name: "Shot 3", progress: 42, stage: "Generating", onStop: () => {} }),
		);
		expect(runningReal).toContain("42%");
		expect(runningReal).toContain("width:42%");
		expect(runningReal).not.toContain("data-indeterminate-progress");

		// Done: one-shot .gz-card-enter arrival
		const done = wrap(
			createElement(GenCard, { kind: "image", state: "done", name: "Hero still", url: "/hero.png" }),
		);
		expect(done).toContain("gz-card-enter");
		expect(done).not.toContain("animate-pulse");

		// Failed: error tokens & readable error
		const failed = wrap(
			createElement(GenCard, { kind: "video", state: "failed", name: "Shot 4", error: "Quota exceeded" }),
		);
		expect(failed).toContain('data-gen-status="failed"');
		expect(failed).toContain("--gz-err-soft");
		expect(failed).toContain("--gz-err-border");
		expect(failed).toContain("Quota exceeded");
	});

	test("ActiveJobLine distinguishes queued (--gz-warn-*) from running (--gz-ai-*)", () => {
		const baseJob: PointJob = {
			id: "job-q",
			kind: "video",
			state: "queued",
			prompt: "Drone shot",
			model: "modal/wan-2-6",
			title: "Wan 2.6",
			cost: 0.45,
			progress: 0,
			error: null,
			files: [],
			projectId: "",
			at: Date.now(),
		};

		const queuedHtml = withServerSnapshot(usePoint, { jobs: [baseJob] }, () =>
			renderToStaticMarkup(createElement(ActiveJobLine, { kind: "video" })),
		);
		expect(queuedHtml).toContain('data-point-active-state="queued"');
		expect(queuedHtml).toContain("--gz-warn-soft");
		expect(queuedHtml).toContain("--gz-warn-border");

		const runningJob: PointJob = { ...baseJob, id: "job-r", state: "running", progress: 37 };
		const runningHtml = withServerSnapshot(usePoint, { jobs: [runningJob] }, () =>
			renderToStaticMarkup(createElement(ActiveJobLine, { kind: "video" })),
		);
		expect(runningHtml).toContain('data-point-active-state="running"');
		expect(runningHtml).toContain("--gz-ai-soft");
		expect(runningHtml).toContain("--gz-ai-border");
		expect(runningHtml).toContain("37%");
	});
});

describe("D4 — Disabled CTA Explanations, Empty States & Single-Scroll Footer Hardening", () => {
	test("Disabled primary CTAs clearly explain WHY they are disabled in EN and RU", () => {
		falInit.status = makeFalStatus("wavespeed");
		useFal.setState({ status: falInit.status });

		// Voice-over with empty draft
		const voiceEn = renderToStaticMarkup(createElement(LocalGenerator, { kind: "voice" }));
		expect(voiceEn).toContain('data-cta-disabled-reason="voice"');
		expect(voiceEn).toContain("What should the voice say?");
		expect(voiceEn).toContain('aria-describedby="generate-run-reason-voice"');

		// VideoTranslator with no selected clip
		const clipSpy = spyOn(editorBridge, "currentClip").mockReturnValue(null);
		const idSpy = spyOn(editorBridge, "selectedVideoId").mockReturnValue(undefined);
		try {
			const trEn = renderToStaticMarkup(createElement(VideoTranslator));
			expect(trEn).toContain('data-cta-disabled-reason="translator"');
			expect(trEn).toContain('aria-describedby="translator-run-reason"');

			setLanguage("ru");
			const trRu = renderToStaticMarkup(createElement(VideoTranslator));
			expect(trRu).toContain("Выберите клип с речью");
			const voiceRu = renderToStaticMarkup(createElement(LocalGenerator, { kind: "voice" }));
			expect(voiceRu).toContain('data-cta-disabled-reason="voice"');
		} finally {
			clipSpy.mockRestore();
			idSpy.mockRestore();
		}

		// PointView (AI Image) and VideoComposer (AI Video) with empty prompt
		setLanguage("en");
		const status: PointStatus = { connected: true, configured: true, backend: "modal" };
		pointInit.status = status;
		pointInit.video = { mode: "text" };
		usePoint.setState({ status, video: { mode: "text" } });

		const imgHtml = renderToStaticMarkup(createElement(PointView as (props: { kind?: "image" | "video" | "audio"; title?: string }) => ReturnType<typeof PointView>, { kind: "image", title: "AI image" }));
		expect(imgHtml).toContain('data-cta-disabled-reason="point"');
		expect(imgHtml).toContain('aria-describedby="point-generate-reason"');

		const vidHtml = renderToStaticMarkup(
			createElement(VideoComposer, { onStart: async () => ({ id: "v" }) as never, results: null }),
		);
		expect(vidHtml).toContain('data-cta-disabled-reason="video"');
		expect(vidHtml).toContain('aria-describedby="video-generate-reason"');
	});

	test("ToolLayout default empty state carries calm --gz-ai* badge + data-gz-empty with zero infinite animation", () => {
		const html = renderToStaticMarkup(
			createElement(ToolLayout, {
				form: createElement("div", null, "form"),
				results: createElement("div"),
			}),
		);
		expect(html).toContain('data-tool-results-empty="default"');
		expect(html).toContain("data-gz-empty");
		expect(html).toContain("--gz-ai-soft");
		expect(html).toContain("--gz-ai-border");
		expect(html).not.toContain("animate-pulse");
		expect(html).not.toContain("animate-spin");
	});

	test("tool-layout.module.css eliminates footer clipping trap and pins translator footer directly inside workspace", () => {
		const css = readSrc("../components/tool-layout.module.css");
		const adaptiveFooter = css.match(/\.adaptive \[data-tool-footer\] \{[^}]*\}/)?.[0] ?? "";
		const legacyFooter = css.match(/\.legacy \[data-tool-footer\] \{[^}]*\}/)?.[0] ?? "";
		expect(adaptiveFooter).toContain("overflow: visible;");
		expect(adaptiveFooter).not.toContain("max-height: 50%");
		expect(legacyFooter).toContain("overflow: visible;");
		expect(legacyFooter).not.toContain("max-height: 50%");
		expect(css).not.toContain('.legacy[data-tool-layout="narrow"]:not([data-tool-short]) [data-tool-footer]');
		expect(css).toContain('grid-template-areas:\n\t\t\t"source studio"\n\t\t\t"source footer";');
		expect(css).toContain("scroll-padding-bottom: var(--tool-footer-h, 0px);");
	});

	test("useChangePulse stays 0 on initial mount and never triggers side effects", () => {
		function Probe({ sig }: { sig: string }) {
			const rev = useChangePulse(sig);
			return createElement("span", { "data-rev": String(rev) }, sig);
		}
		const html = renderToStaticMarkup(createElement(Probe, { sig: "wan-2.6|$0.02/s" }));
		expect(html).toContain('data-rev="0"');
	});
});

describe("D4 — NodeCard craft, 0686c52 preservation, state distinction & reduced-motion parity", () => {
	test("NodeCard preserves 0686c52 header chrome, adds one-shot .gz-card-enter, and distinguishes queued vs running vs done", () => {
		const s = useNodesStore.getState();
		s.openFor("p-d4-nodes", undefined);
		const vidId = s.addNode("video", { x: 0, y: 0 }, { mode: "generate" });

		const renderCard = (runsPatch: ReturnType<typeof useNodesStore.getState>["runs"]) =>
			withServerSnapshot(useNodesStore, { doc: useNodesStore.getState().doc, runs: runsPatch }, () =>
				renderToStaticMarkup(
					createElement(
						ReactFlowProvider,
						null,
						createElement(NodeCard, {
							id: vidId,
							type: "card",
							data: {},
							selected: false,
							dragging: false,
							draggable: true,
							selectable: true,
							deletable: true,
							isConnectable: true,
							zIndex: 0,
							positionAbsoluteX: 0,
							positionAbsoluteY: 0,
						}),
					),
				),
			);

		// Idle: 0686c52 corner arc intact, .gz-card-enter present, ZERO infinite pulse
		const idle = renderCard({});
		expect(idle).toContain("data-node-header-chrome");
		expect(idle).toContain("rounded-t-[calc(var(--radius-2xl)-1px)]");
		expect(idle).toContain("h-[42px]");
		expect(idle).toContain("gz-card-enter");
		expect(idle).not.toContain("gz-node-running");
		expect(idle).not.toContain("animate-pulse");

		// Queued (waiting): warn border & data-node-queued, NO .gz-node-running pulse ring!
		const queued = renderCard({ [vidId]: { status: "waiting" } });
		expect(queued).toContain('data-node-queued=""');
		expect(queued).toContain("--gz-warn-border");
		expect(queued).not.toContain("gz-node-running");
		expect(queued).not.toContain("animate-pulse");

		// Running: calm --gz-ai accent + .gz-node-running ONLY while genuinely running
		const running = renderCard({ [vidId]: { status: "running", stage: "Generating" } });
		expect(running).toContain('data-node-running=""');
		expect(running).toContain("gz-node-running");
		expect(running).toContain("--gz-ai");
		expect(running).toContain("data-indeterminate-progress");

		// Done state pill uses D1 semantic constructive tokens
		const node = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const doneState = withServerSnapshot(useNodesStore, { runs: { [node.id]: { status: "done" } } }, () =>
			renderToStaticMarkup(createElement(StateLine, { node, notice: null, fresh: "fresh" })),
		);
		expect(doneState).toContain('data-node-stage="done"');
		expect(doneState).toContain("--gz-ok-soft");
		expect(doneState).toContain("--gz-ok-border");
	});

	test("ReadyChains empty state carries data-gz-empty and zero infinite animation", () => {
		const html = renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(ReadyChains)));
		expect(html).toContain("data-gz-empty");
		expect(html).toContain("--gz-ai");
		expect(html).not.toContain("animate-pulse");
		expect(html).not.toContain("animate-spin");
	});

	test("Reduced-motion parity: HIT_CSS honors html[data-gz-motion=reduced] & zero drag easing; scroll & fit respect reduced motion", () => {
		expect(HIT_CSS).toContain(".react-flow__node { transition: none !important; }");
		expect(HIT_CSS).toContain("@media (prefers-reduced-motion: reduce)");
		expect(HIT_CSS).toContain('html[data-gz-motion="reduced"] .gz-wire-flow');
		expect(HIT_CSS).toContain('html[data-gz-motion="reduced"] .gz-node-running::after');
		expect(HIT_CSS).toContain("--gz-ai");

		const genActionsSrc = readSrc("../../cloud/components/generation-actions.tsx");
		expect(genActionsSrc).toContain("scrollBehavior()");
		expect(genActionsSrc).not.toContain('behavior: "smooth"');

		const canvasWinSrc = readSrc("../../nodes/components/canvas-window.tsx");
		expect(canvasWinSrc).toContain("prefersReducedMotion()");
	});
});

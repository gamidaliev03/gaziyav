import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AspectRatioIcon } from "@hugeicons/core-free-icons";
import { setLanguage } from "@/i18n";
import { smartFilter } from "@/search/smart";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GenCard, GenList } from "@/generate/components/gen-card";
import { ToolLayout } from "@/generate/components/tool-layout";
import { usePoint, type PointModel, type PointStatus } from "../../client";
import { appendPromptChip, EnginePill, GenerationActions, GenerationProblem, PromptComposer, StudioWelcome } from "../generation-actions";
import { ModelPicker, providerBadgeLabel, type ModelOption } from "../model-picker";
import { PointView } from "../point-view";
import { schemaChoiceKind, useSchemaRun } from "../schema-form";
import { SchemaRows, type WsRowDraft } from "../schema-rows";
import { Choice, MISSING_REFERENCE, SourcePick, type Source } from "../source-pick";
import { VideoComposer } from "../video-composer";

const pointInitial = usePoint.getInitialState();
const savedStatus = pointInitial.status;
const savedJobs = pointInitial.jobs;
const savedVideo = pointInitial.video;

function withPointState(patch: { status?: PointStatus | null; video?: typeof pointInitial.video }) {
	if ("status" in patch) pointInitial.status = patch.status ?? null;
	if ("video" in patch && patch.video) pointInitial.video = patch.video;
	usePoint.setState({
		...(patch.status !== undefined ? { status: patch.status } : {}),
		...(patch.video !== undefined ? { video: patch.video } : {}),
	});
}

afterEach(() => {
	setLanguage("en");
	pointInitial.status = savedStatus;
	pointInitial.jobs = savedJobs;
	pointInitial.video = savedVideo;
	usePoint.setState({ status: savedStatus, jobs: savedJobs, video: savedVideo });
});

describe("SourcePick visual dropzone & populated media card", () => {
	test("empty state renders dropzone prompt, Required/Optional badge, and all quick-source data-* hooks", () => {
		const imageHtml = renderToStaticMarkup(
			createElement(SourcePick, {
				type: "image",
				value: null,
				onChange: () => {},
				placeholder: "Start frame",
				field: "start",
			}),
		);
		expect(imageHtml).toContain('data-reference-field="start"');
		expect(imageHtml).toContain('data-reference-dropzone="start"');
		expect(imageHtml).toContain("Drop an image or click to browse");
		expect(imageHtml).toContain("Required");
		expect(imageHtml).toContain('data-video-field="start"');
		expect(imageHtml).toContain('data-reference-timeline="start"');
		expect(imageHtml).toContain('data-video-option="file"');
		expect(imageHtml).toContain('data-video-file="start"');

		const optionalAudioHtml = renderToStaticMarkup(
			createElement(SourcePick, {
				type: "audio",
				value: null,
				optional: true,
				onChange: () => {},
				placeholder: "Voice or song",
				field: "sound",
			}),
		);
		expect(optionalAudioHtml).toContain("Drop audio or click to browse");
		expect(optionalAudioHtml).toContain("Optional");
		expect(optionalAudioHtml).not.toContain(">Required<");
	});

	test("populated valid file renders sleek preview card with source/duration badges and folds replace pickers by default", () => {
		const file = new File(["video-bytes"], "hero-shot.mp4", { type: "video/mp4" });
		const source: Source = { from: "file", file, seconds: 4.2 };
		const html = renderToStaticMarkup(
			createElement(SourcePick, {
				type: "video",
				value: source,
				onChange: () => {},
				placeholder: "Clip with the motion",
				field: "video",
			}),
		);
		expect(html).toContain('data-reference-preview=""');
		expect(html).not.toContain("data-reference-missing");
		expect(html).toContain("hero-shot.mp4");
		expect(html).toContain("4.2 s");
		expect(html).toContain("data-replace-reference");
		expect(html).toContain("data-remove-reference");
		expect(html).toContain('data-video-file="video"');
		// Populated card keeps quick-source pickers collapsed until Replace is clicked.
		expect(html).not.toContain('data-reference-timeline="video"');
	});

	test("missing serialized File renders data-reference-missing enclosing data-remove-reference, hides no-op Replace toggle, and exposes recovery pickers immediately", () => {
		const broken = JSON.parse(
			JSON.stringify({ from: "file", file: new File(["x"], "old.png", { type: "image/png" }) }),
		) as Source;
		const html = renderToStaticMarkup(
			createElement(SourcePick, {
				type: "image",
				value: broken,
				onChange: () => {},
				placeholder: "Start frame",
				field: "start",
			}),
		);
		expect(html).toContain('data-reference-missing=""');
		expect(html).toContain(MISSING_REFERENCE);
		expect(html).not.toContain("data-replace-reference");
		expect(html).toContain("data-remove-reference");
		expect(html).toContain('data-video-field="start"');
		expect(html).toContain('data-reference-timeline="start"');
		expect(html).toContain('data-video-option="file"');
		// GenerationProblem's "Show missing reference" queries "[data-reference-missing] [data-remove-reference]"
		expect(html.indexOf("data-reference-missing")).toBeLessThan(html.indexOf("data-remove-reference"));
	});

	test("Choice renders micro-caption pill when captioned and stays compact when uncaptioned", () => {
		const captioned = renderToStaticMarkup(
			createElement(Choice, {
				field: "aspect",
				title: "Frame shape",
				caption: "Ratio",
				icon: AspectRatioIcon,
				value: "16:9",
				options: ["16:9", "9:16"],
				onChange: () => {},
			}),
		);
		expect(captioned).toContain('data-video-field="aspect"');
		expect(captioned).toContain("Ratio");
		expect(captioned).toContain("h-10");

		const compact = renderToStaticMarkup(
			createElement(Choice, {
				field: "mode",
				title: "Mode",
				value: "fast",
				options: ["fast", "pro"],
				onChange: () => {},
			}),
		);
		expect(compact).toContain('data-video-field="mode"');
		expect(compact).toContain("h-8");
	});
});

describe("ModelPicker for WaveSpeed and Modal", () => {
	const models: ModelOption[] = [
		{
			id: "bytedance/seedance-1-5-pro",
			title: "Seedance 1.5 Pro",
			provider: "wavespeed",
			maker: "ByteDance",
			priceLabel: "$0.04/s",
			detail: "ByteDance · $0.04/s",
			note: "Lively motion, 3–15 s",
			usd: 0.04,
			recommended: true,
		},
		{
			id: "modal/wan-2-6",
			title: "Wan 2.6",
			provider: "modal",
			maker: "Alibaba",
			priceLabel: "$0.02/s",
			detail: "Alibaba · $0.02/s",
			note: "Newest Wan, sound for free, up to 30 s",
			usd: 0.02,
		},
	];

	test("renders WaveSpeed provider badge, maker, and price pill on the combobox trigger", () => {
		const html = renderToStaticMarkup(
			createElement(ModelPicker, {
				kind: "video",
				models,
				value: "bytedance/seedance-1-5-pro",
				onChange: () => {},
			}),
		);
		expect(html).toContain('role="combobox"');
		expect(html).toContain('data-video-field="model"');
		expect(html).toContain('data-point-field="model"');
		expect(html).toContain('data-point-models="2"');
		expect(html).toContain("Seedance 1.5 Pro");
		expect(html).toContain('data-model-provider="wavespeed"');
		expect(html).toContain("WaveSpeed");
		expect(html).toContain("ByteDance");
		expect(html).toContain('data-model-price-badge');
		expect(html).toContain("$0.04/s");
	});

	test("renders Modal provider badge, maker, and price pill cleanly", () => {
		const html = renderToStaticMarkup(
			createElement(ModelPicker, {
				kind: "image",
				models,
				value: "modal/wan-2-6",
				onChange: () => {},
			}),
		);
		expect(html).toContain('data-model-provider="modal"');
		expect(html).toContain("Modal");
		expect(html).toContain("Wan 2.6");
		expect(html).toContain("Alibaba");
		expect(html).toContain("$0.02/s");
		expect(html).not.toContain('data-video-field="model"');
	});

	test("providerBadgeLabel and smartFilter distinguish WaveSpeed and Modal rows accurately", () => {
		const id = (s: string) => s;
		expect(providerBadgeLabel("wavespeed", id)).toBe("WaveSpeed");
		expect(providerBadgeLabel("modal", id)).toBe("Modal");
		expect(providerBadgeLabel("own", id)).toBe("On this Mac");
		expect(providerBadgeLabel(undefined, id)).toBe("");

		const onlyWaveSpeed = smartFilter({
			items: models,
			query: "wavespeed",
			fields: (r) => [r.title, r.maker ?? "", r.note ?? "", r.id, r.provider ?? ""],
		});
		expect(onlyWaveSpeed.map((r) => r.id)).toEqual(["bytedance/seedance-1-5-pro"]);

		const onlyModal = smartFilter({
			items: models,
			query: "modal",
			fields: (r) => [r.title, r.maker ?? "", r.note ?? "", r.id, r.provider ?? ""],
		});
		expect(onlyModal.map((r) => r.id)).toEqual(["modal/wan-2-6"]);
	});
});

describe("PromptComposer, helper chips, and StudioWelcome", () => {
	test("appendPromptChip appends cleanly without duplicating or exceeding maxLength", () => {
		expect(appendPromptChip("", "Cinematic lighting", 200)).toBe("Cinematic lighting");
		expect(appendPromptChip("A cat in the rain", "Slow push-in", 200)).toBe("A cat in the rain, Slow push-in");
		expect(appendPromptChip("A cat in the rain.", "Slow push-in", 200)).toBe("A cat in the rain. Slow push-in");
		expect(appendPromptChip("A cat, slow push-in", "Slow push-in", 200)).toBe("A cat, slow push-in");
		expect(appendPromptChip("Short", "Very long phrase that overflows", 12)).toBe("Short");
	});

	test("PromptComposer renders quick chips, preserves prompt data-* attributes, and reveals counter only near limit", () => {
		const shortHtml = renderToStaticMarkup(
			createElement(PromptComposer, {
				kind: "video",
				value: "Sunset over mountains",
				onChange: () => {},
				placeholder: "Describe shot",
				maxLength: 100,
				fieldName: "prompt",
				videoField: true,
			}),
		);
		expect(shortHtml).toContain('data-point-field="prompt"');
		expect(shortHtml).toContain('data-video-field="prompt"');
		expect(shortHtml).toContain('data-ws-field="prompt"');
		expect(shortHtml).toContain('data-prompt-chip="Cinematic lighting"');
		expect(shortHtml).toContain('data-prompt-chip="Slow push-in"');
		expect(shortHtml).toContain("data-prompt-clear");
		expect(shortHtml).not.toContain("data-field-foot");

		const nearLimitHtml = renderToStaticMarkup(
			createElement(PromptComposer, {
				kind: "image",
				value: "a".repeat(85),
				onChange: () => {},
				placeholder: "Describe image",
				maxLength: 100,
			}),
		);
		expect(nearLimitHtml).toContain("data-field-foot");
		expect(nearLimitHtml).toContain("85 / 100");
		expect(nearLimitHtml).toContain('data-prompt-chip="Studio portrait"');
	});

	test("StudioWelcome renders inspiring starter recipes for Video and Image in EN and RU", () => {
		const videoHtml = renderToStaticMarkup(
			createElement(StudioWelcome, {
				kind: "video",
				modeLabel: "Image",
				modeNote: "A picture comes to life: it is the first frame",
				modelTitle: "Wan 2.6",
				provider: "modal",
				onPickPrompt: () => {},
			}),
		);
		expect(videoHtml).toContain('data-studio-welcome="video"');
		expect(videoHtml).toContain("Ready to direct your shot");
		expect(videoHtml).toContain("Wan 2.6");
		expect(videoHtml).toContain('data-studio-recipe="drone-golden"');
		expect(videoHtml).toContain('data-studio-recipe="product-orbit"');

		setLanguage("ru");
		const ruImageHtml = renderToStaticMarkup(
			createElement(StudioWelcome, {
				kind: "image",
				modelTitle: "Seedream 4.5",
				provider: "wavespeed",
				onPickPrompt: () => {},
			}),
		);
		expect(ruImageHtml).toContain('data-studio-welcome="image"');
		expect(ruImageHtml).toContain("Готовы создать визуал");
		expect(ruImageHtml).toContain("Попробуйте готовый промпт");
		expect(ruImageHtml).toContain("WaveSpeed");
		expect(ruImageHtml).toContain('data-studio-recipe="editorial-portrait"');
	});
});

describe("VideoComposer, PointView, SchemaRows, ToolLayout, and GenCard contracts", () => {
	test("VideoComposer renders studio mode grid, contextual mode guide, EnginePill, unified AttachmentComposer inside PromptComposer, and all data-* selectors", () => {
		withPointState({ status: { connected: true, configured: true, backend: "modal" }, video: { mode: "image" } });
		const html = renderToStaticMarkup(
			createElement(VideoComposer, {
				onStart: async () => ({ id: "job-1" }) as never,
				results: null,
			}),
		);
		expect(html).toContain('data-video-composer=""');
		expect(html).toContain('data-tool-composer-mode="unified"');
		expect(html).toContain('data-tool-results-state="empty"');
		expect(html).toContain('data-video-mode-now="image"');
		expect(html).toContain("data-video-mode-guide");
		expect(html).toContain("A picture comes to life: it is the first frame");
		expect(html).toContain('data-video-mode="text"');
		expect(html).toContain('data-video-mode="image"');
		expect(html).toContain('data-prompt-attachments=""');
		expect(html).toContain('data-attachment-composer=""');
		expect(html).toContain('data-attachment-add=""');
		expect(html).not.toContain('data-reference-dropzone=');
		expect(html).toContain("data-model-block");
		expect(html).toContain('data-ai-engine="modal"');
		expect(html).toContain("data-ai-open-settings");
		expect(html).toContain('data-point-field="prompt"');
		expect(html).toContain('data-video-field="prompt"');
		expect(html).toContain('data-prompt-chip="Cinematic lighting"');
		expect(html).toContain("data-video-footer");
		expect(html).toContain("data-point-generate");
		expect(html).toContain("data-point-reset");
	});

	test("PointView image composer renders studio chrome, EnginePill, PromptComposer, and preserved data-* hooks", () => {
		withPointState({ status: { connected: true, configured: true, backend: "wavespeed" } });
		const html = renderToStaticMarkup(<PointView kind="image" title="AI image" />);
		expect(html).toContain("data-point-form");
		expect(html).toContain("data-model-block");
		expect(html).toContain('data-ai-engine="wavespeed"');
		expect(html).toContain("WaveSpeed");
		expect(html).toContain('data-point-field="prompt"');
		expect(html).toContain('data-prompt-chip="Editorial film look"');
		expect(html).toContain("data-point-footer");
		expect(html).toContain("data-point-generate");
	});

	test("SchemaRows renders numbered studio sub-cards and preserves all data-ws-row* selectors", () => {
		const rows: WsRowDraft[] = [{ id: "row-1", values: { name: "Hero" }, sources: {} }];
		const html = renderToStaticMarkup(
			createElement(SchemaRows, {
				field: "assets",
				spec: {
					title: "Story assets",
					singular: "Story asset",
					add: "Add a story asset",
					max: 4,
					sequentialId: true,
					members: [
						{ name: "name", label: "Asset name", type: "text" },
						{ name: "image", label: "Asset picture", type: "image" },
					],
				},
				rows,
				onChange: () => {},
			}),
		);
		expect(html).toContain('data-ws-rows="assets"');
		expect(html).toContain('data-ws-row="0"');
		expect(html).toContain("#01");
		expect(html).toContain("data-ws-row-remove");
		expect(html).toContain("data-ws-row-add");
		expect(html).toContain('data-ws-row-input="name"');
		expect(html).toContain('data-reference-field="assets.0.image"');
	});

	test("EnginePill, GenerationProblem, ToolLayout, and GenCard preserve visual & automation contracts", () => {
		const pillHtml = renderToStaticMarkup(createElement(EnginePill, { provider: "wavespeed", onClick: () => {} }));
		expect(pillHtml).toContain('data-ai-engine="wavespeed"');
		expect(pillHtml).toContain("WaveSpeed");

		const problemHtml = renderToStaticMarkup(
			createElement(GenerationProblem, { message: MISSING_REFERENCE, missingReference: true }),
		);
		expect(problemHtml).toContain("data-video-problem");
		expect(problemHtml).toContain("data-show-missing-reference");

		const adaptiveHtml = renderToStaticMarkup(
			createElement(ToolLayout, {
				adaptive: "voice",
				resultsState: "empty",
				form: createElement("div", null, "form"),
				results: null,
			}),
		);
		expect(adaptiveHtml).toContain('data-tool-adaptive="voice"');
		expect(adaptiveHtml).toContain("data-tool-results-empty");

		const runningCardHtml = renderToStaticMarkup(
			<TooltipProvider>
				<GenList kind="video">
					<GenCard
						kind="video"
						state="running"
						name="Golden hour take"
						progress={42}
						stage="Generating"
						onStop={() => {}}
					/>
				</GenList>
			</TooltipProvider>,
		);
		expect(runningCardHtml).toContain('data-gen-list="video"');
		expect(runningCardHtml).toContain('data-gen-card="running"');
		expect(runningCardHtml).toContain("data-point-fill");
		expect(runningCardHtml).toContain("data-point-percent");
		expect(runningCardHtml).toContain("42%");
	});
});

describe("QA regression fixes (layout scroll, container scoping, size vs ratio, clamping, noPrompt, polish)", () => {
	test("StudioWelcome avoids top-clipping justify-center, uses overflow-x-clip shrink-0 + my-auto, and tailors step 01 copy for AI Image", () => {
		const imageEn = renderToStaticMarkup(
			<StudioWelcome kind="image" modelTitle="Qwen-Image 2.1" provider="modal" onPickPrompt={() => {}} />,
		);
		expect(imageEn).toContain("overflow-x-clip");
		expect(imageEn).toContain("shrink-0");
		expect(imageEn).toContain("my-auto");
		expect(imageEn).not.toContain("justify-center");
		expect(imageEn).toContain("Drop a reference or start fresh");
		expect(imageEn).not.toContain("Drop media or pick mode");

		setLanguage("ru");
		const imageRu = renderToStaticMarkup(
			<StudioWelcome kind="image" modelTitle="Qwen-Image 2.1" provider="modal" onPickPrompt={() => {}} />,
		);
		expect(imageRu).toContain("Добавьте референс или начните с нуля");
	});

	test("the Mac image and video text forms each offer exactly one browser task import", () => {
		setLanguage("en");
		for (const backend of ["modal", "wavespeed"] as const) {
			withPointState({ status: { connected: true, configured: true, backend }, video: { mode: "text" } });
			for (const kind of ["image", "video"] as const) {
				const html = renderToStaticMarkup(<PointView kind={kind} />);
				expect(html.match(/class="gz-handoff"/g) ?? []).toHaveLength(1);
				expect(html).toContain("Task from browser");
				expect(html).toContain('data-point-field="prompt"');
			}
		}
	});

	test("VideoComposer scopes @container/vc to [data-video-form] rather than outer ToolLayout", () => {
		withPointState({ status: { connected: true, configured: true, backend: "modal" }, video: { mode: "image" } });
		const html = renderToStaticMarkup(
			<VideoComposer onStart={async () => ({ id: "job-1" }) as never} results={null} />,
		);
		const layoutTag = html.match(/<div[^>]*data-tool-layout="[^"]*"[^>]*>/)?.[0] ?? "";
		const formTag = html.match(/<div[^>]*data-video-form[^>]*>/)?.[0] ?? "";
		expect(layoutTag).not.toContain("@container/vc");
		expect(formTag).toContain("@container/vc");
	});

	test("schemaChoiceKind and useSchemaRun distinguish Ratio (aspect / shapes) from Size (1k/2k/4k/pixels)", () => {
		expect(schemaChoiceKind({ name: "aspect", role: "aspect", type: "string", required: false, options: ["9:16", "16:9"] })).toBe("ratio");
		expect(schemaChoiceKind({ name: "size", role: "size", type: "string", required: false })).toBe("ratio");
		expect(schemaChoiceKind({ name: "size", role: "size", type: "string", required: false, options: ["16:9", "9:16"] })).toBe("ratio");
		expect(schemaChoiceKind({ name: "size_hd", role: "size", type: "string", required: false, options: ["1k", "2k"] })).toBe("size");
		expect(schemaChoiceKind({ name: "size", role: "size", type: "string", required: false, options: ["1280*720", "720*1280"] })).toBe("size");

		const modalImageModel: PointModel = {
			id: "modal/qwen-image-2.1",
			title: "Qwen-Image 2.1 · 2K",
			kind: "image",
			api: "modal",
			usd: 0.02,
			unit: "run",
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "aspect", role: "aspect", type: "string", required: false, default: "9:16", options: ["9:16", "16:9"] },
				{ name: "size_hd", role: "size", type: "string", required: false, default: "2k", options: ["1k", "2k"] },
			],
		};
		function Probe({ model }: { model: PointModel }) {
			const run = useSchemaRun(model, {
				kind: "image",
				prompt: "",
				setPrompt: () => {},
				placeholder: "Describe",
				portrait: true,
				onStart: async () => ({ id: "x" }) as never,
			});
			return <div data-has-prompt={String(run?.hasPrompt)}>{run?.body}</div>;
		}
		const enHtml = renderToStaticMarkup(<Probe model={modalImageModel} />);
		expect(enHtml).toContain('data-has-prompt="true"');
		expect(enHtml).toContain(">Ratio<");
		expect(enHtml).toContain(">Size<");
		expect(enHtml.match(/>Ratio</g)?.length).toBe(1);

		setLanguage("ru");
		const ruHtml = renderToStaticMarkup(<Probe model={modalImageModel} />);
		expect(ruHtml).toContain(">Формат<");
		expect(ruHtml).toContain(">Размер<");
		expect(ruHtml.match(/>Формат</g)?.length).toBe(1);
	});

	test("noPrompt models report hasPrompt=false and StudioWelcome hides starter prompt recipes when !hasPrompt", () => {
		const noPromptModel: PointModel = {
			id: "wavespeed-ai/ai-talking-photos",
			title: "AI Talking Photos",
			kind: "video",
			mode: "avatar",
			api: "wavespeed",
			usd: 0.05,
			unit: "second",
			fields: [
				{ name: "image", role: "image", type: "string", required: true, media: "image" },
				{ name: "audio", role: "audio", type: "string", required: true, media: "audio" },
			],
		};
		let reportedHasPrompt: boolean | undefined;
		function NoPromptProbe() {
			const run = useSchemaRun(noPromptModel, {
				kind: "video",
				mode: "avatar",
				prompt: "",
				setPrompt: () => {},
				placeholder: "Optional",
				portrait: true,
				onStart: async () => ({ id: "x" }) as never,
			});
			reportedHasPrompt = run?.hasPrompt;
			return <StudioWelcome kind="video" modelTitle={noPromptModel.title} provider="wavespeed" hasPrompt={run?.hasPrompt} onPickPrompt={() => {}} />;
		}
		const html = renderToStaticMarkup(<NoPromptProbe />);
		expect(reportedHasPrompt).toBe(false);
		expect(html).toContain('data-studio-welcome="video"');
		expect(html).not.toContain("Try a starter prompt");
		expect(html).not.toContain("data-studio-recipe");
	});

	test("ModelPicker option note clamps cleanly without block overriding line-clamp-2", () => {
		const pickerSource = readFileSync(new URL("../model-picker.tsx", import.meta.url), "utf8");
		expect(pickerSource).toContain("line-clamp-2");
		expect(pickerSource).not.toContain("line-clamp-2 block");
		expect(pickerSource).not.toContain("block line-clamp-2");
	});

	test("EnginePill carries data-ai-open-settings and GenerationActions keeps compact footer basis", () => {
		const pillHtml = renderToStaticMarkup(<EnginePill provider="modal" onClick={() => {}} />);
		expect(pillHtml).toContain("data-ai-open-settings");
		expect(pillHtml).toContain('data-ai-engine="modal"');

		const actionsHtml = renderToStaticMarkup(
			<GenerationActions onReset={() => {}} busy={false}>
				<button type="button">Generate</button>
			</GenerationActions>,
		);
		expect(actionsHtml).toContain("basis-32");
		expect(actionsHtml).toContain("px-2.5");
	});
});

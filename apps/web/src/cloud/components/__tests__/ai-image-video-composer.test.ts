import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/tooltip";
import { videoModel, videoModelsFor, type VideoMode } from "@/fal/video";
import { setLanguage, t } from "@/i18n";
import { RU_AI_COMPOSER_IV } from "@/i18n/ru-ai-composer-iv";
import { modalGenModels, modalGenModelsFor } from "@/modal/gen-catalog";
import { wsCatalog } from "@/wavespeed/gen-catalog";
import type { WsGenModel } from "@/wavespeed/schema";
import { usePoint, type PointJob, type PointModel, type PointStatus } from "../../client";
import {
	assignRoleForMedia,
	type AttachedItem,
	localizeAttachmentMessage,
	mediaTypeOfSource,
	reassignAttachmentRole,
	sourceMetadataOf,
} from "../attachment-roles";
import { fixedImageAttachmentRoles, PointView } from "../point-view";
import {
	asModel,
	isOptionalSpecializedField,
	isQuantityField,
	reconcileSchemaAttachments,
	schemaAttachmentRoles,
	useSchemaRun,
	validateSchemaAttachments,
} from "../schema-form";
import { SchemaRows, type WsRowDraft } from "../schema-rows";
import type { Source } from "../source-pick";
import { fixedVideoAttachmentRoles, VideoComposer } from "../video-composer";

setDefaultTimeout(60_000);

const WEB_ROOT = path.resolve(import.meta.dir, "../../../..");

const pointInit = usePoint.getInitialState();
const savedStatus = pointInit.status;
const savedJobs = pointInit.jobs;
const savedVideo = pointInit.video;

function withPointState(patch: {
	status?: PointStatus | null;
	jobs?: PointJob[];
	video?: typeof pointInit.video;
}) {
	if ("status" in patch) pointInit.status = patch.status ?? null;
	if ("jobs" in patch && patch.jobs) pointInit.jobs = patch.jobs;
	if ("video" in patch && patch.video) pointInit.video = patch.video;
	usePoint.setState({
		...(patch.status !== undefined ? { status: patch.status } : {}),
		...(patch.jobs !== undefined ? { jobs: patch.jobs } : {}),
		...(patch.video !== undefined ? { video: patch.video } : {}),
	});
}

const TEST_ASSETS = [
	{
		id: "img-a",
		name: "hero-first.png",
		type: "image" as const,
		file: new File(["a".repeat(120)], "hero-first.png", { type: "image/png" }),
	},
	{
		id: "img-b",
		name: "hero-last.jpg",
		type: "image" as const,
		file: new File(["b".repeat(140)], "hero-last.jpg", { type: "image/jpeg" }),
	},
	{
		id: "img-mask",
		name: "inpaint-mask.png",
		type: "image" as const,
		file: new File(["m".repeat(100)], "inpaint-mask.png", { type: "image/png" }),
	},
	{
		id: "vid-1",
		name: "motion-clip-1.mp4",
		type: "video" as const,
		duration: 8.5,
		file: new File(["v1".repeat(200)], "motion-clip-1.mp4", { type: "video/mp4" }),
	},
	{
		id: "vid-2",
		name: "motion-clip-2.mp4",
		type: "video" as const,
		duration: 6,
		file: new File(["v2".repeat(200)], "motion-clip-2.mp4", { type: "video/mp4" }),
	},
	{
		id: "vid-3",
		name: "motion-clip-3.mp4",
		type: "video" as const,
		duration: 5,
		file: new File(["v3".repeat(200)], "motion-clip-3.mp4", { type: "video/mp4" }),
	},
	{
		id: "vid-4",
		name: "motion-clip-4.mp4",
		type: "video" as const,
		duration: 4,
		file: new File(["v4".repeat(200)], "motion-clip-4.mp4", { type: "video/mp4" }),
	},
	{
		id: "aud-1",
		name: "voice-track.wav",
		type: "audio" as const,
		duration: 7.2,
		file: new File(["au".repeat(200)], "voice-track.wav", { type: "audio/wav" }),
	},
];

const resolveAssetType = (source: Source) => mediaTypeOfSource(source, TEST_ASSETS);
const resolveAssetMeta = (source: Source) => sourceMetadataOf(source, TEST_ASSETS);

function wsToPointModel(ws: WsGenModel): PointModel {
	return {
		id: ws.id,
		title: ws.title,
		kind: ws.kind,
		mode: ws.mode,
		api: ws.api,
		maker: ws.maker,
		note: ws.note,
		usd: ws.usd,
		unit: ws.unit,
		fields: ws.fields,
		spicy: ws.spicy,
	};
}

afterEach(() => {
	setLanguage("en");
	pointInit.status = savedStatus;
	pointInit.jobs = savedJobs;
	pointInit.video = savedVideo;
	usePoint.setState({ status: savedStatus, jobs: savedJobs, video: savedVideo });
});

describe("AI Image modes — schema roles, mask/inpaint, structured rows & fallback elimination", () => {
	test("t2i, Modal image-edit (1–6), WaveSpeed i2i, and mask_image models map to exact semantic roles", () => {
		const modalT2i = modalGenModelsFor("image").find((m) => m.id === "modal/qwen-image-2.1")!;
		expect(schemaAttachmentRoles(modalT2i)).toEqual([]);

		const modalEdit = modalGenModelsFor("image").find((m) => m.id === "modal/h3-image-edit-quick")!;
		const editRoles = schemaAttachmentRoles(modalEdit);
		expect(editRoles).toHaveLength(1);
		expect(editRoles[0]).toMatchObject({
			id: "images",
			accept: ["image"],
			max: 6,
			required: true,
			allowPlayheadFrame: true,
		});

		const wsImages = wsCatalog("wavespeed").filter((m) => m.kind === "image");
		const maskModel = wsImages.find(
			(m) => m.fields.some((f) => f.name === "image" && f.media === "image") && m.fields.some((f) => f.name === "mask_image" && f.media === "image"),
		)!;
		expect(maskModel).toBeDefined();
		const maskRoles = schemaAttachmentRoles(maskModel);
		const imgRole = maskRoles.find((r) => r.id === "image")!;
		const maskRole = maskRoles.find((r) => r.id === "mask_image")!;
		expect(imgRole.label).toBe("Source image");
		expect(maskRole.label).toBe("Mask");
		expect(imgRole.allowPlayheadFrame).toBe(true);
		expect(maskRole.allowPlayheadFrame).toBe(true);

		// Inline swap Source image <-> Mask reverses API slots without losing either file.
		const items: AttachedItem[] = [
			{ uid: "base", source: { from: "media", id: "img-a" }, roleId: "image" },
			{ uid: "mask", source: { from: "media", id: "img-mask" }, roleId: "mask_image" },
		];
		const swapped = reassignAttachmentRole(items, "base", "mask_image", maskRoles, resolveAssetType);
		const { validation } = validateSchemaAttachments(swapped, maskModel, maskRoles, resolveAssetType);
		expect(validation.sendableByRole.image.map((i) => i.uid)).toEqual(["mask"]);
		expect(validation.sendableByRole.mask_image.map((i) => i.uid)).toEqual(["base"]);
	});

	test("AI Image eliminates legacy MediaPick fallback and uses unified AttachmentComposer + ToolLayout unified mode", () => {
		const fallbackRoles = fixedImageAttachmentRoles("image", {
			id: "custom/edit",
			title: "Custom Edit",
			kind: "image",
			needsImage: true,
			limits: { max_reference_images: 4 },
		});
		expect(fallbackRoles).toEqual([
			{
				id: "ref_image",
				label: "Source image",
				accept: ["image"],
				max: 4,
				required: true,
				allowPlayheadFrame: true,
			},
		]);

		withPointState({ status: { connected: true, configured: true, backend: "modal" }, jobs: [] });
		const PointViewCmp = PointView as (props: { kind?: "image" | "video" | "audio"; title?: string }) => ReturnType<typeof PointView>;
		const html = renderToStaticMarkup(
			createElement(TooltipProvider, null, createElement(PointViewCmp, { kind: "image", title: "AI image" })),
		);
		expect(html).toContain('data-tool-composer-mode="unified"');
		expect(html).toContain('data-tool-results-state="empty"');
		expect(html).toContain('data-results-collapsed="true"');
		expect(html).toContain('data-composer-grid=""');
		expect(html).toContain('data-attachment-composer=""');
		expect(html).toContain('data-prompt-attachments=""');
		expect(html).not.toContain('data-point-field="picture-0"');
		expect(html).not.toContain('data-reference-dropzone=');
	});

	test("Quantity fields (num_images) render in primary parameter bar while Seed/Negative stay inside collapsible More settings", () => {
		const imageModelWithQty: PointModel = {
			id: "ws/test-image-qty",
			title: "Test Image Qty",
			kind: "image",
			api: "wavespeed",
			usd: 0.03,
			unit: "run",
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "aspect_ratio", role: "aspect", type: "string", required: false, default: "16:9", options: ["16:9", "9:16", "1:1"] },
				{ name: "num_images", role: "option", type: "integer", required: false, default: 1, min: 1, max: 4 },
				{ name: "seed", role: "seed", type: "integer", required: false },
				{ name: "negative_prompt", role: "negative", type: "string", required: false },
			],
		};
		expect(isQuantityField(imageModelWithQty.fields![2])).toBe(true);
		function Probe() {
			const run = useSchemaRun(imageModelWithQty, {
				kind: "image",
				prompt: "Studio portrait",
				setPrompt: () => {},
				placeholder: "Describe",
				portrait: false,
				onStart: async () => ({ id: "j" }) as never,
			});
			return createElement("div", null, run?.primary, run?.controls);
		}
		const enHtml = renderToStaticMarkup(createElement(Probe));
		expect(enHtml).toContain("data-primary-params");
		expect(enHtml).toContain(">Ratio<");
		expect(enHtml).toContain(">Quantity<");
		expect(enHtml).toContain('data-ws-more="true"');
		// Advanced controls collapsed by default even on wide screens (no skyscraper dump).
		expect(enHtml).not.toContain('data-ws-advanced=""');

		setLanguage("ru");
		const ruHtml = renderToStaticMarkup(createElement(Probe));
		expect(ruHtml).toContain(">Формат<");
		expect(ruHtml).toContain(">Количество<");
		expect(ruHtml).toContain("Ещё настройки");
	});

	test("SchemaRows (bria, krea, qwen-translate, pixverse, vidu, kling) render compact SourcePick with preserved per-row identity", () => {
		const wsAll = wsCatalog("wavespeed");
		const structuredIds = [
			"bria/embed-product",
			"wavespeed-ai/krea-v2-large/text-to-image",
			"alibaba/qwen-image/translate",
			"pixverse/pixverse-v6/reference-to-video",
			"vidu/q3/drama",
			"kwaivgi/kling-v2.6-pro/image-to-video",
		];
		for (const id of structuredIds) {
			const model = wsAll.find((m) => m.id === id);
			expect(model, `expected structured model ${id}`).toBeDefined();
			expect(model!.fields.some((f) => Boolean(f.rows))).toBe(true);
		}

		const rows: WsRowDraft[] = [
			{ id: "r1", values: { x: 10, y: 20, width: 300, height: 400 }, sources: { image: { from: "media", id: "img-a" } } },
			{ id: "r2", values: { x: 400, y: 50, width: 250, height: 250 }, sources: { image: { from: "media", id: "img-b" } } },
		];
		const bria = wsAll.find((m) => m.id === "bria/embed-product")!;
		const productsSpec = bria.fields.find((f) => f.name === "products")!.rows!;
		const html = renderToStaticMarkup(
			createElement(SchemaRows, {
				field: "products",
				spec: productsSpec,
				rows,
				onChange: () => {},
			}),
		);
		expect(html).toContain('data-ws-rows="products"');
		expect(html).toContain('data-ws-row="0"');
		expect(html).toContain('data-ws-row="1"');
		expect(html).toContain('data-reference-field="products.0.image"');
		expect(html).toContain('data-reference-field="products.1.image"');
		// Uses compact SourcePick (zero giant dropzones / repetitive Media|Timeline|File walls inside rows).
		expect(html).not.toContain('data-reference-dropzone=');
		expect(html).not.toContain('data-source-media=');
	});
});

describe("ALL 8 AI Video modes — capabilities, reconciliation, wan-2.6 mixed limits, noPrompt avatar, Modal edit notice", () => {
	test("ALL 8 VideoMode fixed role specs match exact capability contracts", () => {
		expect(fixedVideoAttachmentRoles("text")).toEqual([]);
		expect(fixedVideoAttachmentRoles("image").map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["first_frame", ["image"], 1, true],
		]);
		expect(fixedVideoAttachmentRoles("frames").map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["first_frame", ["image"], 1, true],
			["last_frame", ["image"], 1, true],
		]);
		expect(fixedVideoAttachmentRoles("reference", { maxImages: 9 }).map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["ref_image", ["image"], 9, true],
		]);
		expect(fixedVideoAttachmentRoles("extend").map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["video", ["video"], 1, true],
		]);
		expect(fixedVideoAttachmentRoles("edit", { picture: true }).map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["video", ["video"], 1, true],
			["first_frame", ["image"], 1, false],
		]);
		expect(fixedVideoAttachmentRoles("motion").map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["first_frame", ["image"], 1, true],
			["video", ["video"], 1, true],
		]);
		expect(fixedVideoAttachmentRoles("avatar").map((r) => [r.id, r.accept, r.max, r.required])).toEqual([
			["first_frame", ["image"], 1, true],
			["audio", ["audio"], 1, true],
		]);
	});

	test("Modal Reference (h3-video-ref-quick) eliminates 3-card skyscraper into ONE '+' strip with 9/3/3 limits", () => {
		const refModel = modalGenModels().find((m) => m.id === "modal/h3-video-ref-quick/reference")!;
		const roles = schemaAttachmentRoles(refModel);
		expect(roles.map((r) => ({ id: r.id, accept: r.accept, max: r.max }))).toEqual([
			{ id: "ref_images", accept: ["image"], max: 9 },
			{ id: "ref_videos", accept: ["video"], max: 3 },
			{ id: "ref_audios", accept: ["audio"], max: 3 },
		]);

		function Probe() {
			const run = useSchemaRun(wsToPointModel(refModel), {
				kind: "video",
				mode: "reference",
				prompt: "",
				setPrompt: () => {},
				placeholder: "Scene",
				portrait: true,
				onStart: async () => ({ id: "r" }) as never,
			});
			return createElement("div", null, run?.primary, run?.controls);
		}
		const html = renderToStaticMarkup(createElement(Probe));
		expect(html).toContain('data-prompt-attachments=""');
		expect(html).toContain('data-attachment-composer=""');
		expect((html.match(/data-attachment-add=/g) ?? []).length).toBe(1);
		expect((html.match(/data-reference-dropzone=/g) ?? []).length).toBe(0);
	});

	test("WaveSpeed wan-2.6 mixed imageOrVideo enforces max 5 total AND max 3 videos without deleting or silently sending overflow", () => {
		const wan = wsCatalog("wavespeed").find((m) => m.id === "alibaba/wan-2.6/reference-to-video")!;
		expect(wan).toBeDefined();
		const roles = schemaAttachmentRoles(wan);
		expect(roles.map((r) => r.id)).toEqual(["reference_files", "audio"]);
		const refFilesRole = roles.find((r) => r.id === "reference_files")!;
		expect(refFilesRole).toMatchObject({
			id: "reference_files",
			accept: ["image", "video"],
			max: 5,
			allowPlayheadFrame: true,
		});

		// 4 videos + 2 images attached: first 3 videos + 2 images are sendable (5 total, 3 videos); 4th video marked incompatible!
		const items: AttachedItem[] = [
			{ uid: "v1", source: { from: "media", id: "vid-1" }, roleId: "reference_files" },
			{ uid: "v2", source: { from: "media", id: "vid-2" }, roleId: "reference_files" },
			{ uid: "v3", source: { from: "media", id: "vid-3" }, roleId: "reference_files" },
			{ uid: "v4", source: { from: "media", id: "vid-4" }, roleId: "reference_files" },
			{ uid: "i1", source: { from: "media", id: "img-a" }, roleId: "reference_files" },
			{ uid: "i2", source: { from: "media", id: "img-b" }, roleId: "reference_files" },
		];
		const { reconciled, validation } = validateSchemaAttachments(items, wan, roles, resolveAssetType, {
			getMetadata: resolveAssetMeta,
		});
		expect(reconciled).toHaveLength(6); // 0 deleted!
		const v4 = reconciled.find((i) => i.uid === "v4")!;
		expect(v4.incompatibleReason).toBe("Limit reached (max 3)");
		expect(validation.itemIssues.v4).toBe("Limit reached (max 3)");
		// Sendable contains ONLY 3 videos + 2 images = 5 total; v4 is NEVER sent!
		expect(validation.sendableByRole.reference_files.map((i) => i.uid)).toEqual(["v1", "v2", "v3", "i1", "i2"]);
		expect(validation.sendableByRole.reference_files.some((i) => i.uid === "v4")).toBe(false);
	});

	test("Risk #3: Frames swap + Reference -> Text -> Frames round-trip keeps incompatible chips visible and never sends them", () => {
		const framesModel = modalGenModels().find((m) => m.id === "modal/h3-video-quick/frames")!;
		const textModel = modalGenModels().find((m) => m.id === "modal/h3-video-quick/text")!;
		const refModel = modalGenModels().find((m) => m.id === "modal/h3-video-ref-quick/reference")!;

		const framesRoles = schemaAttachmentRoles(framesModel);
		const textRoles = schemaAttachmentRoles(textModel);
		const refRoles = schemaAttachmentRoles(refModel);

		const startItems: AttachedItem[] = [
			{ uid: "f1", source: { from: "media", id: "img-a" }, roleId: "first_frame" },
			{ uid: "f2", source: { from: "media", id: "img-b" }, roleId: "last_frame" },
		];

		// Missing last_frame blocks with explicit missing role name
		const onlyFirst = validateSchemaAttachments([startItems[0]], framesModel, framesRoles, resolveAssetType);
		expect(onlyFirst.validation.canSend).toBe(false);
		expect(onlyFirst.validation.blockingReason).toBe("Add required: Last frame");
		setLanguage("ru");
		expect(localizeAttachmentMessage(onlyFirst.validation.blockingReason!, t)).toBe("Добавьте обязательный материал: Последний кадр");
		setLanguage("en");

		// Inline role swap First <-> Last reverses API slots cleanly
		const swapped = reassignAttachmentRole(startItems, "f1", "last_frame", framesRoles, resolveAssetType);
		const afterSwap = validateSchemaAttachments(swapped, framesModel, framesRoles, resolveAssetType);
		expect(afterSwap.validation.sendableByRole.first_frame.map((i) => i.uid)).toEqual(["f2"]);
		expect(afterSwap.validation.sendableByRole.last_frame.map((i) => i.uid)).toEqual(["f1"]);

		// Switch to Reference with mixed video + audio, then switch to Text (0 roles) — ALL stay visible, NONE sent!
		const mixedItems: AttachedItem[] = [
			...swapped,
			{ uid: "clip1", source: { from: "clip", elementId: "el-1", mediaId: "vid-1", name: "motion-clip-1.mp4", type: "video", trim: { from: 1.5, length: 4 } }, roleId: "ref_videos" },
			{ uid: "aud1", source: { from: "media", id: "aud-1" }, roleId: "ref_audios" },
		];
		const onRef = validateSchemaAttachments(mixedItems, refModel, refRoles, resolveAssetType);
		expect(onRef.validation.sendableByRole.ref_images.map((i) => i.uid)).toEqual(["f1", "f2"]);
		expect(onRef.validation.sendableByRole.ref_videos.map((i) => i.uid)).toEqual(["clip1"]);
		expect(onRef.validation.sendableByRole.ref_audios.map((i) => i.uid)).toEqual(["aud1"]);

		const onText = validateSchemaAttachments(mixedItems, textModel, textRoles, resolveAssetType);
		expect(onText.reconciled).toHaveLength(4);
		expect(onText.reconciled.every((i) => i.incompatibleReason === "Not used by this model")).toBe(true);
		expect(Object.values(onText.validation.sendableByRole).flat()).toHaveLength(0);

		// Switch back to Frames — exact swapped first_frame/last_frame restored; video & audio marked incompatible & never sent!
		const backToFrames = validateSchemaAttachments(mixedItems, framesModel, framesRoles, resolveAssetType);
		expect(backToFrames.reconciled).toHaveLength(4);
		expect(backToFrames.validation.sendableByRole.first_frame.map((i) => i.uid)).toEqual(["f2"]);
		expect(backToFrames.validation.sendableByRole.last_frame.map((i) => i.uid)).toEqual(["f1"]);
		expect(backToFrames.validation.itemIssues.clip1).toBe("Not used by this model");
		expect(backToFrames.validation.itemIssues.aud1).toBe("Not used by this model");
	});

	test("Avatar accepts video clip as Voice audio (fits) and noPrompt hides prompt while keeping attachments front-and-center", () => {
		const noPromptAvatar = wsCatalog("wavespeed").find(
			(m) => m.mode === "avatar" && !m.fields.some((f) => f.role === "prompt"),
		)!;
		expect(noPromptAvatar).toBeDefined();
		const roles = schemaAttachmentRoles(noPromptAvatar);
		const portraitRole = roles.find((r) => r.accept.includes("image"))!;
		const audioRole = roles.find((r) => r.accept.includes("audio"))!;
		expect(portraitRole.label).toBe("Portrait");
		expect(audioRole.label).toBe("Voice audio");

		// Video clip attached to Voice audio role accepted via fits("audio", "video")
		const avatarItems: AttachedItem[] = [
			{ uid: "p1", source: { from: "media", id: "img-a" }, roleId: portraitRole.id },
			{ uid: "v-sound", source: { from: "clip", elementId: "el-v", mediaId: "vid-1", name: "motion-clip-1.mp4", type: "video", trim: { from: 1, length: 5 } }, roleId: audioRole.id },
		];
		const { validation } = validateSchemaAttachments(avatarItems, noPromptAvatar, roles, resolveAssetType);
		expect(validation.canSend).toBe(true);
		expect(validation.sendableByRole[audioRole.id].map((i) => i.uid)).toEqual(["v-sound"]);

		// SSR probe: noPrompt hides PromptComposer textarea while keeping AttachmentComposer front-and-center!
		function Probe() {
			const run = useSchemaRun(wsToPointModel(noPromptAvatar), {
				kind: "video",
				mode: "avatar",
				prompt: "",
				setPrompt: () => {},
				placeholder: "Optional",
				portrait: true,
				onStart: async () => ({ id: "av" }) as never,
			});
			return createElement("div", { "data-has-prompt": String(run?.hasPrompt) }, run?.primary, run?.controls);
		}
		const html = renderToStaticMarkup(createElement(Probe));
		expect(html).toContain('data-has-prompt="false"');
		expect(html).not.toContain('data-point-field="prompt"');
		expect(html).toContain('data-media-only-attachments=""');
		expect(html).toContain('data-attachment-composer=""');
		expect(html).toContain('data-attachment-add=""');
	});

	test("Modal backend in Restyle (edit) mode shows clear backend notice, zeros out model attrs, hides ModelPicker, and binds narrow select to savedMode", () => {
		withPointState({
			status: { connected: true, configured: true, backend: "modal" },
			video: { mode: "edit" },
			jobs: [],
		});
		const enHtml = renderToStaticMarkup(
			createElement(VideoComposer, { onStart: async () => ({ id: "x" }) as never, results: null }),
		);
		expect(enHtml).toContain('data-video-mode-now="edit"');
		expect(enHtml).toContain('data-video-model-now=""');
		expect(enHtml).toContain('data-video-models="0"');
		expect(enHtml).toContain('data-video-served=""');
		expect(enHtml).toContain('data-video-backend-notice="edit"');
		expect(enHtml).toContain("Restyle is unavailable on Modal");
		expect(enHtml).toContain('data-cta-disabled-reason="video"');
		// ModelPicker hidden (no misleading Text model shown), while EnginePill + settings remain accessible
		expect(enHtml).not.toContain('data-video-field="model"');
		expect(enHtml).toContain('data-ai-engine="modal"');
		expect(enHtml).toContain("data-ai-open-settings");

		setLanguage("ru");
		const ruHtml = renderToStaticMarkup(
			createElement(VideoComposer, { onStart: async () => ({ id: "x" }) as never, results: null }),
		);
		expect(ruHtml).toContain('data-video-backend-notice="edit"');
		expect(ruHtml).toContain("недоступен в Modal");
	});

	test("P1-1: optional specialized roles (mask_image, background, presenter_*) NEVER receive Pass-2 auto-remapped photos/audio and order after generic roles", () => {
		const wsAll = wsCatalog("wavespeed");

		// 1. wavespeed-ai/flux-dev: 2 regular photos -> photo #2 stays overflow, NEVER auto-assigned to mask_image!
		const fluxDev = wsAll.find((m) => m.id === "wavespeed-ai/flux-dev")!;
		expect(fluxDev).toBeDefined();
		const fluxRoles = schemaAttachmentRoles(fluxDev);
		expect(fluxRoles.map((r) => r.id)).toEqual(["image", "mask_image"]);
		expect(isOptionalSpecializedField(fluxDev.fields.find((f) => f.name === "mask_image")!)).toBe(true);
		const twoPhotos: AttachedItem[] = [
			{ uid: "p1", source: { from: "media", id: "img-a" }, roleId: "images" },
			{ uid: "p2", source: { from: "media", id: "img-b" }, roleId: "images" },
		];
		const fluxRes = validateSchemaAttachments(twoPhotos, fluxDev, fluxRoles, resolveAssetType);
		expect(fluxRes.reconciled).toHaveLength(2);
		expect(fluxRes.reconciled[1].incompatibleReason).toBe("Limit reached (max 1)");
		expect(fluxRes.validation.sendableByRole.image.map((i) => i.uid)).toEqual(["p1"]);
		expect(fluxRes.validation.sendableByRole.mask_image).toEqual([]);
		// Positive control: explicit inline role dropdown assignment to mask_image IS accepted cleanly!
		const fluxExplicit = reassignAttachmentRole(fluxRes.reconciled, "p2", "mask_image", fluxRoles, resolveAssetType);
		const fluxExplicitRes = validateSchemaAttachments(fluxExplicit, fluxDev, fluxRoles, resolveAssetType);
		expect(fluxExplicitRes.validation.sendableByRole.image.map((i) => i.uid)).toEqual(["p1"]);
		expect(fluxExplicitRes.validation.sendableByRole.mask_image.map((i) => i.uid)).toEqual(["p2"]);

		// 2. wavespeed-ai/infinitetalk: last_image from Frames NEVER auto-remaps into mask_image!
		const infiniteTalk = wsAll.find((m) => m.id === "wavespeed-ai/infinitetalk")!;
		expect(infiniteTalk).toBeDefined();
		const itRoles = schemaAttachmentRoles(infiniteTalk);
		const fromFrames: AttachedItem[] = [
			{ uid: "f1", source: { from: "media", id: "img-a" }, roleId: "first_frame" },
			{ uid: "f2", source: { from: "media", id: "img-b" }, roleId: "last_image" },
			{ uid: "au", source: { from: "media", id: "aud-1" }, roleId: "audio" },
		];
		const itRes = validateSchemaAttachments(fromFrames, infiniteTalk, itRoles, resolveAssetType);
		expect(itRes.reconciled).toHaveLength(3);
		expect(itRes.validation.sendableByRole.image.map((i) => i.uid)).toEqual(["f1"]);
		expect(itRes.validation.sendableByRole.mask_image).toEqual([]);
		expect(itRes.validation.itemIssues.f2).toBe("Limit reached (max 1)");

		// 3. heygen/avatar-v (audio + optional background only) & heygen/avatar-iv (image + audio + optional background):
		//    portraits NEVER auto-remap into background!
		const avatarV = wsAll.find((m) => m.id === "heygen/avatar-v")!;
		expect(avatarV).toBeDefined();
		const avVRoles = schemaAttachmentRoles(avatarV);
		const avVRes = validateSchemaAttachments(
			[
				{ uid: "port1", source: { from: "media", id: "img-a" }, roleId: "image" },
				{ uid: "voice", source: { from: "media", id: "aud-1" }, roleId: "audio" },
			],
			avatarV,
			avVRoles,
			resolveAssetType,
		);
		expect(avVRes.validation.sendableByRole.audio.map((i) => i.uid)).toEqual(["voice"]);
		expect(avVRes.validation.sendableByRole.background).toEqual([]);
		expect(avVRes.validation.itemIssues.port1).toBe("Not used by this model");
		// Positive control: explicitly assigning port1 to background IS accepted!
		const avVExplicit = reassignAttachmentRole(avVRes.reconciled, "port1", "background", avVRoles, resolveAssetType);
		expect(validateSchemaAttachments(avVExplicit, avatarV, avVRoles, resolveAssetType).validation.sendableByRole.background.map((i) => i.uid)).toEqual(["port1"]);

		const avatarIV = wsAll.find((m) => m.id === "heygen/avatar-iv")!;
		expect(avatarIV).toBeDefined();
		const avIVRoles = schemaAttachmentRoles(avatarIV);
		const avIVRes = validateSchemaAttachments(
			[
				{ uid: "port1", source: { from: "media", id: "img-a" }, roleId: "first_frame" },
				{ uid: "port2", source: { from: "media", id: "img-b" }, roleId: "last_frame" },
				{ uid: "voice", source: { from: "media", id: "aud-1" }, roleId: "audio" },
			],
			avatarIV,
			avIVRoles,
			resolveAssetType,
		);
		expect(avIVRes.validation.sendableByRole.image.map((i) => i.uid)).toEqual(["port1"]);
		expect(avIVRes.validation.sendableByRole.background).toEqual([]);
		expect(avIVRes.validation.itemIssues.port2).toBe("Limit reached (max 1)");
		const avIVExplicit = reassignAttachmentRole(avIVRes.reconciled, "port2", "background", avIVRoles, resolveAssetType);
		expect(validateSchemaAttachments(avIVExplicit, avatarIV, avIVRoles, resolveAssetType).validation.sendableByRole.background.map((i) => i.uid)).toEqual(["port2"]);

		// 4. ideogram-ai/ideogram-v3-balanced: reference_images ordered BEFORE mask_image so batch '+' fills reference_images!
		const ideogram = wsAll.find((m) => m.id === "ideogram-ai/ideogram-v3-balanced")!;
		expect(ideogram).toBeDefined();
		const ideoRoles = schemaAttachmentRoles(ideogram);
		expect(ideoRoles.map((r) => r.id)).toEqual(["image", "reference_images", "mask_image"]);
		const batch1 = assignRoleForMedia("image", ideoRoles, []);
		expect(batch1.roleId).toBe("image");
		const batch2 = assignRoleForMedia("image", ideoRoles, [
			{ uid: "b1", source: { from: "media", id: "img-a" }, roleId: batch1.roleId! },
		]);
		expect(batch2.roleId).toBe("reference_images");
		const ideoReconciled = validateSchemaAttachments(twoPhotos, ideogram, ideoRoles, resolveAssetType);
		expect(ideoReconciled.validation.sendableByRole.image.map((i) => i.uid)).toEqual(["p1"]);
		expect(ideoReconciled.validation.sendableByRole.reference_images.map((i) => i.uid)).toEqual(["p2"]);
		expect(ideoReconciled.validation.sendableByRole.mask_image).toEqual([]);

		// 5. wavespeed-ai/copycat/interview: generic audio NEVER auto-assigned into presenter_audio / background_music!
		const interview = wsAll.find((m) => m.id === "wavespeed-ai/copycat/interview")!;
		expect(interview).toBeDefined();
		const intRoles = schemaAttachmentRoles(interview);
		const intRes = validateSchemaAttachments(
			[
				{ uid: "ph", source: { from: "media", id: "img-a" }, roleId: "image" },
				{ uid: "au", source: { from: "media", id: "aud-1" }, roleId: "audio" },
			],
			interview,
			intRoles,
			resolveAssetType,
		);
		expect(intRes.validation.sendableByRole.reference_images.map((i) => i.uid)).toEqual(["ph"]);
		expect(intRes.validation.sendableByRole.presenter_audio).toEqual([]);
		expect(intRes.validation.sendableByRole.guest_audio).toEqual([]);
		expect(intRes.validation.sendableByRole.background_music).toEqual([]);
		expect(intRes.validation.itemIssues.au).toBe("Not used by this model");
	});

	test("P2-2: ru-ai-composer-iv has no shadowed ru.ts duplicates and AI Image PromptComposer does not emit data-video-field", () => {
		expect("Mask" in RU_AI_COMPOSER_IV).toBe(false);
		expect("Subject" in RU_AI_COMPOSER_IV).toBe(false);
		expect(RU_AI_COMPOSER_IV["Checking price…"]).toBe("Проверяем цену…");

		const imgModel = modalGenModelsFor("image").find((m) => m.id === "modal/qwen-image-2.1")!;
		const vidModel = modalGenModelsFor("video", "text")[0]!;
		function Probe({ model, kind }: { model: WsGenModel; kind: "image" | "video" }) {
			const run = useSchemaRun(wsToPointModel(model), {
				kind,
				mode: model.mode,
				prompt: "Test",
				setPrompt: () => {},
				placeholder: "Describe",
				portrait: true,
				onStart: async () => ({ id: "x" }) as never,
			});
			return createElement("div", null, run?.primary);
		}
		const imgHtml = renderToStaticMarkup(createElement(Probe, { model: imgModel, kind: "image" }));
		expect(imgHtml).toContain('data-point-field="prompt"');
		expect(imgHtml).not.toContain('data-video-field="prompt"');

		const vidHtml = renderToStaticMarkup(createElement(Probe, { model: vidModel, kind: "video" }));
		expect(vidHtml).toContain('data-point-field="prompt"');
		expect(vidHtml).toContain('data-video-field="prompt"');
	});

	test("Risk #4: PointView with missing API key still exposes saved project history in unified ToolLayout", () => {
		const savedJob: PointJob = {
			id: "saved-img-1",
			kind: "image",
			state: "succeeded",
			prompt: "Saved sunset shot",
			model: "modal/qwen-image-2.1",
			title: "Qwen-Image 2.1",
			cost: 0.02,
			progress: 100,
			error: null,
			files: [{ path: "/tmp/saved.png", name: "saved.png", kind: "image" }],
			projectId: "",
			at: Date.now(),
		};
		withPointState({
			status: { connected: false, configured: false, problem: "missing" },
			jobs: [savedJob],
		});
		const PointViewCmp = PointView as (props: { kind?: "image" | "video" | "audio"; title?: string }) => ReturnType<typeof PointView>;
		const html = renderToStaticMarkup(
			createElement(TooltipProvider, null, createElement(PointViewCmp, { kind: "image", title: "AI image" })),
		);
		expect(html).toContain('data-ai-nokey=""');
		expect(html).toContain('data-tool-composer-mode="unified"');
		expect(html).toContain('data-tool-results-state="populated"');
		expect(html).not.toContain('data-results-collapsed="true"');
		expect(html).toContain('data-point-result="saved-img-1"');
		expect(html).toContain("Saved sunset shot");
	});

	test("All 8 real WaveSpeed video modes render cleanly through schemaAttachmentRoles with valid models", () => {
		const allModes: VideoMode[] = ["text", "image", "frames", "reference", "extend", "edit", "motion", "avatar"];
		const wsVideos = wsCatalog("wavespeed").filter((m) => m.kind === "video");
		for (const mode of allModes) {
			const model = wsVideos.find((m) => m.mode === mode);
			expect(model, `expected WaveSpeed video model for mode ${mode}`).toBeDefined();
			const roles = schemaAttachmentRoles(model!);
			if (mode === "text") {
				expect(roles).toHaveLength(0);
			} else {
				expect(roles.length).toBeGreaterThan(0);
			}
			// Also confirm videoModelsFor fallback knows every mode on wavespeed
			expect(videoModelsFor(mode, { kie: false, backend: "wavespeed" }).length).toBeGreaterThan(0);
			expect(videoModel(model!.id)?.mode).toBe(mode);
		}
	});
});

// =============================================================================
// REAL HEADLESS CHROMIUM GEOMETRY, INTERACTION & CONTRACT SUITE (NO ELECTRON!)
// =============================================================================

let cachedTailwindCss: string | null = null;

async function compileTailwindCss(): Promise<string> {
	if (cachedTailwindCss !== null) return cachedTailwindCss;
	const req = createRequire(path.join(WEB_ROOT, "package.json"));
	const postcss = req("postcss") as (plugins: unknown[]) => {
		process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }>;
	};
	const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
	const globalsPath = path.join(WEB_ROOT, "src/app/globals.css");
	const result = await postcss([tw({ base: WEB_ROOT })]).process(fs.readFileSync(globalsPath, "utf8"), {
		from: globalsPath,
		to: path.join(WEB_ROOT, "dist-iv-test.css"),
	});
	cachedTailwindCss = result.css;
	return cachedTailwindCss;
}

function findChromeExecutable(): string | null {
	if (process.env.CHROME_EXECUTABLE && fs.existsSync(process.env.CHROME_EXECUTABLE)) {
		return process.env.CHROME_EXECUTABLE;
	}
	const puppeteerDir = path.join(os.homedir(), ".cache/puppeteer/chrome-headless-shell");
	if (fs.existsSync(puppeteerDir)) {
		for (const version of fs.readdirSync(puppeteerDir).sort().reverse()) {
			const verDir = path.join(puppeteerDir, version);
			if (!fs.statSync(verDir).isDirectory()) continue;
			for (const archDir of fs.readdirSync(verDir)) {
				const bin = path.join(verDir, archDir, "chrome-headless-shell");
				if (fs.existsSync(bin)) return bin;
			}
		}
	}
	const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
	if (fs.existsSync(macChrome)) return macChrome;
	return null;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("Headless Chromium — AI Image & 8-Mode AI Video Geometry, Risks #3/#4/#7, Themes, RU/EN & Reduced Motion", () => {
	test("verifies geometry at 320x600..1920x1080, Dark/Light, EN/RU, Reduced Motion, Frames swap, SchemaRows, Risk #4 job lifecycle, and Risk #7 cross-surface + project draft survival", async () => {
		const chromePath = findChromeExecutable();
		if (!chromePath) throw new Error("No headless Chromium executable found");

		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-iv-browser-"));
		const entryPath = path.join(tmpDir, "fixture.tsx");
		const distDir = path.join(tmpDir, "dist");
		const profileDir = path.join(tmpDir, "profile");
		fs.mkdirSync(distDir, { recursive: true });

		const entrySource = `
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguage } from "@/i18n";
import { usePoint } from "@/cloud/client";
import { PointView } from "@/cloud/components/point-view";
import { __setMockProject } from "@/core";

const MODAL_MODELS = {
	image: [
		{
			id: "modal/qwen-image-2.1",
			title: "Qwen-Image 2.1",
			kind: "image",
			api: "modal",
			maker: "Alibaba",
			usd: 0.02,
			unit: "run",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "aspect", role: "aspect", type: "string", required: false, default: "16:9", options: ["16:9", "9:16", "1:1"] },
				{ name: "size_hd", role: "size", type: "string", required: false, default: "2k", options: ["1k", "2k"] },
				{ name: "seed", role: "seed", type: "integer", required: false },
			],
		},
		{
			id: "bria/embed-product",
			title: "Bria Embed Product",
			kind: "image",
			api: "wavespeed",
			maker: "Bria",
			usd: 0.04,
			unit: "run",
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{
					name: "products",
					role: "option",
					type: "array",
					required: true,
					rows: {
						title: "Products",
						add: "Add product photo",
						singular: "Product",
						max: 20,
						members: [
							{ name: "image", label: "Product picture", type: "image", required: true },
							{ name: "x", label: "Position X", type: "integer", required: true },
							{ name: "y", label: "Position Y", type: "integer", required: true },
							{ name: "width", label: "Width", type: "integer", required: true, min: 1 },
							{ name: "height", label: "Height", type: "integer", required: true, min: 1 },
						],
					},
				},
			],
		},
		{
			id: "modal/h3-image-edit-quick",
			title: "H3 Image Edit",
			kind: "image",
			api: "modal",
			maker: "Open source",
			usd: 0.02,
			unit: "run",
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "images", role: "images", type: "array", required: true, media: "image", many: true, maxItems: 6 },
				{ name: "mask_image", role: "image", type: "string", required: false, media: "image" },
			],
		},
	],
	video: [
		{
			id: "modal/h3-video-quick/text",
			title: "H3 Video Quick",
			kind: "video",
			mode: "text",
			api: "modal",
			maker: "Open source",
			usd: 0.02,
			unit: "second",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "duration", role: "duration", type: "integer", required: false, default: 5, options: [5, 10] },
				{ name: "resolution", role: "resolution", type: "string", required: false, default: "720p", options: ["480p", "720p"] },
				{ name: "aspect", role: "aspect", type: "string", required: false, default: "16:9", options: ["16:9", "9:16", "1:1"] },
				{ name: "audio", role: "sound", type: "boolean", required: false, default: false },
				{ name: "seed", role: "seed", type: "integer", required: false },
			],
		},
		{
			id: "modal/h3-video-quick/image",
			title: "H3 Video Image",
			kind: "video",
			mode: "image",
			api: "modal",
			maker: "Open source",
			usd: 0.02,
			unit: "second",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "first_frame", role: "image", type: "string", required: true, media: "image" },
				{ name: "duration", role: "duration", type: "integer", required: false, default: 5, options: [5, 10] },
			],
		},
		{
			id: "modal/h3-video-quick/frames",
			title: "H3 Video Frames",
			kind: "video",
			mode: "frames",
			api: "modal",
			maker: "Open source",
			usd: 0.02,
			unit: "second",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "first_frame", role: "image", type: "string", required: true, media: "image" },
				{ name: "last_frame", role: "lastImage", type: "string", required: true, media: "image" },
				{ name: "duration", role: "duration", type: "integer", required: false, default: 5, options: [5, 10] },
			],
		},
		{
			id: "modal/h3-video-ref-quick/reference",
			title: "H3 Video Reference",
			kind: "video",
			mode: "reference",
			api: "modal",
			maker: "Open source",
			usd: 0.03,
			unit: "second",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "ref_images", role: "images", type: "array", required: false, media: "image", many: true, maxItems: 9 },
				{ name: "ref_videos", role: "videos", type: "array", required: false, media: "video", many: true, maxItems: 3 },
				{ name: "ref_audios", role: "audios", type: "array", required: false, media: "audio", many: true, maxItems: 3 },
			],
		},
		{
			id: "modal/h3-video-extend/extend",
			title: "H3 Video Extend",
			kind: "video",
			mode: "extend",
			api: "modal",
			maker: "Open source",
			usd: 0.03,
			unit: "second",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "video", role: "video", type: "string", required: true, media: "video" },
			],
		},
	],
};

const WAVESPEED_MODELS = {
	image: [
		{
			id: "wavespeed-ai/flux-dev",
			title: "FLUX.1 Dev",
			kind: "image",
			api: "wavespeed",
			maker: "WaveSpeed",
			usd: 0.025,
			unit: "run",
			default: true,
			fields: [
				{ name: "prompt", role: "prompt", type: "string", required: true },
				{ name: "image", role: "image", type: "string", required: false, media: "image" },
				{ name: "mask_image", role: "image", type: "string", required: false, media: "image" },
			],
		},
	],
	video: [
		{
			id: "wavespeed-ai/ai-talking-photos",
			title: "AI Talking Photos",
			kind: "video",
			mode: "avatar",
			api: "wavespeed",
			maker: "WaveSpeed",
			usd: 0.05,
			unit: "second",
			default: true,
			fields: [
				{ name: "image", role: "image", type: "string", required: true, media: "image" },
				{ name: "audio", role: "audio", type: "string", required: true, media: "audio" },
			],
		},
	],
};

// Mock fetch for /api/cloud/* so PointView & VideoComposer load real schema models without network calls.
const origFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
	const url = String(input);
	if (url.includes("/api/cloud/models")) {
		const isVideo = url.includes("/models/video") || url.includes("kind=video");
		const isWs = url.includes("backend=wavespeed") || url.includes("service=wavespeed") || usePoint.getState().status?.backend === "wavespeed";
		const list = isWs ? (isVideo ? WAVESPEED_MODELS.video : WAVESPEED_MODELS.image) : (isVideo ? MODAL_MODELS.video : MODAL_MODELS.image);
		return new Response(JSON.stringify({ models: list }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}
	if (url.includes("/api/cloud/status")) {
		return new Response(JSON.stringify(usePoint.getState().status ?? { connected: true, configured: true, backend: "modal" }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}
	if (url.includes("/api/cloud/quote") || url.includes("/api/cloud/estimate")) {
		if ((window as any).__holdQuote) {
			return await new Promise<Response>(() => {});
		}
		return new Response(JSON.stringify({ cost: 0.12, exact: false }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}
	if (url.includes("/api/fal/status")) {
		return new Response(JSON.stringify({ key: true, backend: "modal", modal: true, wavespeed: false, choices: {}, models: [], spent: { total: 0, byTask: {} }, kie: { key: false, spent: { total: 0, byTask: {} } }, argo: { key: false, spent: { total: 0, byTask: {} } } }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}
	return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
};

usePoint.setState({
	status: { connected: true, configured: true, backend: "modal" },
	jobs: [],
	video: { mode: "frames" },
});

function App() {
	const [surface, setSurface] = useState<"video-panel" | "video-window" | "other-ai" | "image">("video-panel");
	const [projectVersion, setProjectVersion] = useState(0);
	const mountCount = useRef(0);

	useEffect(() => {
		(window as any).__setSurface = (s: typeof surface) => setSurface(s);
		(window as any).__setProject = (id: string) => {
			__setMockProject(id);
			setProjectVersion((v) => v + 1);
		};
		(window as any).__setJobs = (jobs: any[]) => usePoint.setState({ jobs });
		(window as any).__setStatus = (status: any) => usePoint.setState({ status });
		(window as any).__setVideoMode = (mode: any) => usePoint.getState().setVideo({ mode });
		(window as any).__setLang = (lang: "en" | "ru") => setLanguage(lang);
		(window as any).__setTheme = (dark: boolean) => {
			document.documentElement.classList.toggle("dark", dark);
		};
		(window as any).__setReducedMotion = (reduced: boolean) => {
			if (reduced) document.documentElement.setAttribute("data-gz-motion", "reduced");
			else document.documentElement.removeAttribute("data-gz-motion");
		};
		(window as any).__ready = true;
	}, []);

	return (
		<TooltipProvider>
			<div style={{ width: "100vw", height: "100vh", display: "flex", flexDirection: "column" }} data-surface={surface} data-proj-ver={projectVersion}>
				{surface === "other-ai" ? (
					<div data-other-ai-placeholder="true" style={{ padding: 24 }}>Other AI Surface</div>
				) : surface === "image" ? (
					<PointView kind="image" title="AI image" />
				) : (
					<PointView kind="video" title="AI video" />
				)}
			</div>
		</TooltipProvider>
	);
}

createRoot(document.getElementById("root")!).render(<App />);
`;
		fs.writeFileSync(entryPath, entrySource);

		const stubs: Record<string, string> = {
			"@/core": `
const testPng = new File([new Uint8Array([137,80,78,71,13,10,26,10])], "first-still.png", { type: "image/png" });
const testPng2 = new File([new Uint8Array([137,80,78,71,13,10,26,10])], "last-still.png", { type: "image/png" });
const testVid = new File([new Uint8Array([0,0,0,24,102,116,121,112])], "motion-demo.mp4", { type: "video/mp4" });
const testAud = new File([new Uint8Array([82,73,70,70])], "voice-demo.wav", { type: "audio/wav" });
const DEMO_ASSETS = [
	{ id: "m-img-1", name: "first-still.png", type: "image", file: testPng, url: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='%232563eb'/></svg>", thumbnailUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='%232563eb'/></svg>" },
	{ id: "m-img-2", name: "last-still.png", type: "image", file: testPng2, url: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='%2310b981'/></svg>", thumbnailUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='%2310b981'/></svg>" },
	{ id: "m-vid-1", name: "motion-demo.mp4", type: "video", duration: 10, file: testVid, thumbnailUrl: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='%23f59e0b'/></svg>" },
	{ id: "m-aud-1", name: "voice-demo.wav", type: "audio", duration: 6, file: testAud },
];
let currentProjectId = "proj-alpha";
const listeners = new Set();
const trackState = {
	main: {
		id: "track-main",
		elements: [
			{ id: "el-vid-1", type: "video", name: "Timeline Clip A", mediaId: "m-vid-1", startTime: 0, duration: 5_000_000, trimStart: 1_000_000, trimEnd: 4_000_000 },
		],
	},
	overlay: [],
	audio: [],
};
const activeScene = { id: "scene-1", tracks: trackState };
const selectedEmpty = [];
let activeProjectObj = { metadata: { id: currentProjectId }, settings: { canvasSize: { width: 1920, height: 1080 } } };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const instance = {
	media: { getAssets: () => DEMO_ASSETS, subscribe },
	project: { getActiveOrNull: () => activeProjectObj, subscribe },
	scenes: { getActiveSceneOrNull: () => activeScene, subscribe },
	selection: { getSelectedElements: () => selectedEmpty, subscribe },
	playback: { getCurrentTime: () => 2_500_000, subscribe },
	timeline: { dragSource: { begin: () => {}, end: () => {} }, subscribe },
};
export function __setMockProject(id) {
	currentProjectId = id;
	activeProjectObj = { metadata: { id }, settings: { canvasSize: { width: 1920, height: 1080 } } };
	for (const fn of listeners) fn();
}
export class EditorCore {
	static getInstance() { return instance; }
}
`,
			"@/editor/use-editor": `
import { useSyncExternalStore } from "react";
import { EditorCore } from "@/core";
export function useEditor(selector) {
	const editor = EditorCore.getInstance();
	if (!selector) return editor;
	return useSyncExternalStore(
		editor.project.subscribe,
		() => selector(editor),
		() => selector(editor),
	);
}
`,
			"@/components/ui/icon": `export const HugeiconsIcon = ({ className }) => <svg className={className} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect width="14" height="14" rx="2" fill="currentColor" opacity="0.25" /></svg>;`,
			"@/displays/host": `export const useDisplayHost=()=>null; export const useHostRoom=()=>null; export const useDisplayPortalContainer=()=>undefined;`,
			"@/components/ui/chat-inset": `export const editorRoomWidth=()=>window.innerWidth; export const useChatInset=()=>0; export const withChatPadding=(p)=>p;`,
			"@/sounds/components/wave-strip": `export const WaveStrip=()=>null;`,
			"opencut-wasm": `export const TICKS_PER_SECOND = () => 1_000_000; export const mediaTimeFromSeconds = ({ seconds }) => Math.round(seconds * 1_000_000); export const mediaTimeToSeconds = ({ time }) => time / 1_000_000; export const roundToFrame = ({ time }) => time; export const snappedSeekTime = ({ time }) => time; export const lastFrameTime = ({ duration }) => duration; export const parseTimecode = () => 0;`,
			"@/services/video-cache/service": `export class VideoCache { async getFrameAt() { return null; } clearAll() {} clearVideo() {} } export const videoCache = new VideoCache();`,
			"@/nodes/components/open-canvas": `export const canvasChoicesFor=()=>[]; export const openCanvasWith=async()=>{};`,
			"@/settings/project-defaults": `export const chooseHere=async()=>{};`,
			"@/owngpu/components/own-status": `export const useOwn=(sel)=>sel({ status: null });`,
			"@/owngpu/price": `export const generateWords=()=>null;`,
			"@/components/editor/panels/assets/assets-panel-store": `export const useAssetsPanelStore={ getState:()=>({ requestRevealMedia:()=>{}, searchMedia:()=>{} }) };`,
			"@/components/editor/panels/assets/ai-windows-store": `import { createContext } from "react"; export const AiWindowKey = createContext(null); export const switchAiWindow = () => {}; export const useAiWindows = { getState: () => ({ open: {}, setOpen: () => {} }) };`,
			"@/components/editor/panels/assets/views/base-panel": `export const PanelView = ({ children, contentClassName }) => <div className={contentClassName || "flex h-full flex-col"} style={{ height: "100%", minHeight: 0, display: "flex", flexDirection: "column" }}>{children}</div>;`,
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
						name: "iv-browser-resolve",
						setup(b) {
							b.onResolve({ filter: /.*/ }, (args) => {
								if (Object.hasOwn(stubs, args.path)) {
									return { path: args.path, namespace: "iv-stub" };
								}
								if (args.path.startsWith("@/")) {
									return { path: Bun.resolveSync(path.join(WEB_ROOT, "src", args.path.slice(2)), WEB_ROOT) };
								}
								if (!args.path.startsWith(".") && !args.path.startsWith("/")) {
									return { path: Bun.resolveSync(args.path, WEB_ROOT) };
								}
								return undefined;
							});
							b.onLoad({ filter: /.*/, namespace: "iv-stub" }, (args) => ({
								contents: stubs[args.path],
								loader: "tsx",
							}));
						},
					},
				],
			});
			if (!built.success) throw new Error(`Fixture bundle failed: ${JSON.stringify(built.logs)}`);

			const tailwindCss = await compileTailwindCss();
			const jsFile = built.outputs.find((o) => o.path.endsWith(".js"))!.path;
			const moduleCssFiles = built.outputs.filter((o) => o.path.endsWith(".css")).map((o) => o.path);
			const html = `<!doctype html><html class="dark"><head><meta charset="utf-8"><script>window.process={env:{NODE_ENV:"development"}};</script><link rel="stylesheet" href="/app.css">${moduleCssFiles.map((_, i) => `<link rel="stylesheet" href="/mod-${i}.css">`).join("")}<style>html,body,#root{margin:0;padding:0;width:100%;height:100%;overflow:hidden}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;

			server = Bun.serve({
				hostname: "127.0.0.1",
				port: 0,
				fetch(request) {
					const p = new URL(request.url).pathname;
					if (p === "/") return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
					if (p === "/app.css") return new Response(tailwindCss, { headers: { "content-type": "text/css; charset=utf-8" } });
					const mod = /^\/mod-(\d+)\.css$/.exec(p);
					if (mod) return new Response(Bun.file(moduleCssFiles[Number(mod[1])]), { headers: { "content-type": "text/css; charset=utf-8" } });
					if (p === "/fixture.js") return new Response(Bun.file(jsFile), { headers: { "content-type": "text/javascript; charset=utf-8" } });
					return new Response("Not found", { status: 404 });
				},
			});

			chrome = spawn(
				chromePath,
				[
					"--headless=new",
					"--disable-gpu",
					"--remote-debugging-port=0",
					`--user-data-dir=${profileDir}`,
					"--window-size=1920,1080",
					"about:blank",
				],
				{ stdio: ["ignore", "ignore", "pipe"] },
			);

			const browserWs = await new Promise<string>((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error("Chromium startup timeout")), 15000);
				chrome?.stderr?.on("data", (chunk) => {
					const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
					if (match) {
						clearTimeout(timer);
						resolve(match[1]);
					}
				});
				chrome?.once("exit", (code) => {
					clearTimeout(timer);
					reject(new Error(`Chromium exited early (${code})`));
				});
			});

			const targets = (await (await fetch(`http://127.0.0.1:${new URL(browserWs).port}/json/list`)).json()) as Array<{
				type: string;
				webSocketDebuggerUrl: string;
			}>;
			const pageTarget = targets.find((item) => item.type === "page")!;
			ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
			await new Promise<void>((resolve, reject) => {
				ws?.addEventListener("open", () => resolve(), { once: true });
				ws?.addEventListener("error", () => reject(new Error("CDP WS failed")), { once: true });
			});

			let seq = 0;
			const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
			const consoleErrors: string[] = [];
			const pageErrors: string[] = [];
			ws.addEventListener("message", (event) => {
				const msg = JSON.parse(String(event.data)) as {
					id?: number;
					method?: string;
					params?: { type?: string; args?: unknown[] };
					error?: unknown;
					result?: unknown;
				};
				if (msg.id && pending.has(msg.id)) {
					const item = pending.get(msg.id)!;
					pending.delete(msg.id);
					if (msg.error) item.reject(msg.error);
					else item.resolve(msg.result);
				} else if (msg.method === "Runtime.exceptionThrown") {
					pageErrors.push(JSON.stringify(msg.params));
				} else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
					consoleErrors.push(JSON.stringify(msg.params.args));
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
					throw new Error(
						`Browser evaluate failed: ${JSON.stringify(res.exceptionDetails)} | pageErrors=${JSON.stringify(pageErrors)} | consoleErrors=${JSON.stringify(consoleErrors)}`,
					);
				}
				return res.result?.value as R;
			};

			const setViewport = async (width: number, height: number) => {
				await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
				await evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))");
			};

			await cdp("Runtime.enable");
			await cdp("Page.enable");
			await setViewport(1440, 900);
			await cdp("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });

			for (let i = 0; i < 80; i++) {
				if (await evalJs<boolean>("Boolean(window.__ready)")) break;
				await wait(50);
			}
			if (!(await evalJs<boolean>("Boolean(window.__ready)"))) {
				throw new Error(`Fixture did not become ready. pageErrors=${JSON.stringify(pageErrors)} consoleErrors=${JSON.stringify(consoleErrors)}`);
			}
			// Wait for mocked catalog fetch to hydrate schema models
			for (let i = 0; i < 40; i++) {
				const served = await evalJs<string>(`document.querySelector("[data-video-composer]")?.getAttribute("data-video-served") || ""`);
				if (served === "frames") break;
				await wait(30);
			}

			// 1. GEOMETRY MATRIX BEFORE 1ST RESULT (320x600, 720x600, 1280x720, 1440x900, 1920x1080)
			for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720], [720, 600], [320, 600]] as const) {
				await setViewport(w, h);
				const g = await evalJs<{
					resultsW: number;
					resultsH: number;
					bodyW: number;
					primaryLeft: number;
					sidebarLeft: number;
					promptTop: number;
					addTop: number;
					footerBottom: number;
					overflow: boolean;
					dropzones: number;
					addBtns: number;
				}>(`(() => {
					const root = document.querySelector("[data-tool-layout]");
					const res = document.querySelector("[data-tool-results]").getBoundingClientRect();
					const body = document.querySelector("[data-tool-form-body]").getBoundingClientRect();
					const prim = document.querySelector("[data-composer-primary]").getBoundingClientRect();
					const side = document.querySelector("[data-composer-sidebar]").getBoundingClientRect();
					const prompt = document.querySelector("[data-point-field=prompt]").getBoundingClientRect();
					const add = document.querySelector("[data-attachment-add]").getBoundingClientRect();
					const foot = document.querySelector("[data-tool-footer]").getBoundingClientRect();
					return {
						resultsW: res.width,
						resultsH: res.height,
						bodyW: body.width,
						primaryLeft: prim.left,
						sidebarLeft: side.left,
						promptTop: prompt.top,
						addTop: add.top,
						footerBottom: foot.bottom,
						overflow: root.scrollWidth > root.clientWidth + 1,
						dropzones: document.querySelectorAll("[data-reference-dropzone]").length,
						addBtns: document.querySelectorAll("[data-attachment-add]").length,
					};
				})()`);
				expect(g.resultsW).toBe(0);
				expect(g.resultsH).toBe(0);
				expect(g.overflow).toBe(false);
				expect(g.dropzones).toBe(0);
				expect(g.addBtns).toBe(1);
				expect(g.footerBottom).toBeLessThanOrEqual(h + 1);
				// Prompt and '+' button are immediately accessible without scrolling past skyscraper cards!
				expect(g.addTop).toBeLessThan(260);
				expect(g.promptTop).toBeLessThan(340);
				if (w >= 1280) {
					// Wide empty screen uses clean 2-zone @min-[50rem]/composer grid (neither 300px strip nor 2000px stretched single field)
					expect(g.bodyW).toBeGreaterThanOrEqual(800);
					expect(g.bodyW).toBeLessThanOrEqual(1026);
					expect(g.sidebarLeft).toBeGreaterThan(g.primaryLeft + 300);
				} else {
					// Narrow / 720px stacks cleanly into 1 column
					expect(Math.abs(g.sidebarLeft - g.primaryLeft)).toBeLessThan(2);
				}
			}

			// 2. DARK & LIGHT, EN & RU, NORMAL & REDUCED MOTION
			await setViewport(1280, 720);
			for (const [dark, lang, reduced] of [
				[false, "en", false],
				[true, "ru", false],
				[false, "ru", true],
				[true, "en", false],
			] as const) {
				await evalJs(`window.__setTheme(${dark}); window.__setLang(${JSON.stringify(lang)}); window.__setReducedMotion(${reduced});`);
				await evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
				const check = await evalJs<{
					overflow: boolean;
					addText: string;
					hasReducedAttr: boolean;
					isDark: boolean;
				}>(`(() => {
					const root = document.querySelector("[data-tool-layout]");
					return {
						overflow: root.scrollWidth > root.clientWidth + 1,
						addText: document.querySelector("[data-attachment-add]")?.textContent?.trim() || "",
						hasReducedAttr: document.documentElement.getAttribute("data-gz-motion") === "reduced",
						isDark: document.documentElement.classList.contains("dark"),
					};
				})()`);
				expect(check.overflow).toBe(false);
				expect(check.isDark).toBe(dark);
				expect(check.hasReducedAttr).toBe(reduced);
				expect(check.addText).toBe(lang === "ru" ? "Добавить материал" : "Add media");
			}

			// 3. INTERACTIVE FRAMES ATTACH + INLINE SWAP (First <-> Last) + MODE SWITCH RECONCILIATION (Risk #3)
			await setViewport(1440, 900);
			// Type prompt (also verifies DOM identity across Risk #4 transitions below!)
			await evalJs(`(() => {
				const ta = document.querySelector("[data-point-field=prompt]");
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
				setter.call(ta, "Camera orbits smoothly between two frames");
				ta.dispatchEvent(new Event("input", { bubbles: true }));
				ta.focus();
				window.__promptNode = ta;
			})()`);
			await wait(40);

			// Open single '+' popover, switch to Media pool, select 2 images via batch add
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(80);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(60);
			await evalJs(`(() => {
				document.querySelector('[data-picker-check="m-img-1"]').click();
				document.querySelector('[data-picker-check="m-img-2"]').click();
			})()`);
			await wait(50);
			await evalJs(`document.querySelector("[data-picker-add-selected]").click()`);
			await wait(80);

			const beforeSwap = await evalJs<Array<{ name: string; role: string }>>(`Array.from(document.querySelectorAll("[data-attachment-chip]")).map(el => ({
				name: el.querySelector("[data-attachment-name]").textContent.trim(),
				role: el.getAttribute("data-attachment-role"),
			}))`);
			expect(beforeSwap).toEqual([
				{ name: "first-still.png", role: "first_frame" },
				{ name: "last-still.png", role: "last_frame" },
			]);

			// Swap First frame <-> Last frame inline via chip role <select>
			await evalJs(`(() => {
				const sel = document.querySelectorAll("[data-attachment-role-select]")[0];
				sel.value = "last_frame";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
			})()`);
			await wait(80);

			const afterSwap = await evalJs<Array<{ name: string; role: string }>>(`Array.from(document.querySelectorAll("[data-attachment-chip]")).map(el => ({
				name: el.querySelector("[data-attachment-name]").textContent.trim(),
				role: el.getAttribute("data-attachment-role"),
			}))`);
			expect(afterSwap).toEqual([
				{ name: "first-still.png", role: "last_frame" },
				{ name: "last-still.png", role: "first_frame" },
			]);

			// Switch to Text mode -> BOTH chips remain visible with incompatible status (0 deleted!); switch back to Frames -> swapped roles intact!
			await evalJs(`document.querySelector("[data-video-mode=text]").click()`);
			await wait(80);
			const onTextChips = await evalJs<Array<{ status: string }>>(`Array.from(document.querySelectorAll("[data-attachment-chip]")).map(el => ({ status: el.getAttribute("data-attachment-status") }))`);
			expect(onTextChips).toEqual([{ status: "incompatible" }, { status: "incompatible" }]);

			await evalJs(`document.querySelector("[data-video-mode=frames]").click()`);
			await wait(80);
			const backOnFrames = await evalJs<Array<{ name: string; role: string; status: string }>>(`Array.from(document.querySelectorAll("[data-attachment-chip]")).map(el => ({
				name: el.querySelector("[data-attachment-name]").textContent.trim(),
				role: el.getAttribute("data-attachment-role"),
				status: el.getAttribute("data-attachment-status"),
			}))`);
			expect(backOnFrames).toEqual([
				{ name: "first-still.png", role: "last_frame", status: "ready" },
				{ name: "last-still.png", role: "first_frame", status: "ready" },
			]);

			// 4. RISK #4: 0 jobs -> queued -> failed/retry -> done -> delete last (ZERO form unmount, prompt preserved!)
			await evalJs(`window.__promptNode = document.querySelector("[data-point-field=prompt]"); true;`);
			await evalJs(`window.__setJobs([{ id: "job-1", kind: "video", state: "queued", prompt: "Camera orbits", model: "modal/h3-video-quick/frames", title: "H3 Video Frames", cost: 0.1, progress: 0, error: null, files: [], projectId: "proj-alpha", at: Date.now(), input: { kind: "video", mode: "frames", model: "modal/h3-video-quick/frames", prompt: "Camera orbits" } }])`);
			await wait(80);
			const queuedState = await evalJs<{
				resultsState: string;
				split: string | null;
				resultsW: number;
				sameNode: boolean;
				hasQueuedCard: boolean;
				hasActiveLine: boolean;
			}>(`(() => {
				const root = document.querySelector("[data-tool-layout]");
				return {
					resultsState: root.getAttribute("data-tool-results-state"),
					split: root.getAttribute("data-tool-split"),
					resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
					sameNode: document.querySelector("[data-point-field=prompt]") === window.__promptNode,
					hasQueuedCard: Boolean(document.querySelector('[data-gen-card="queued"]')),
					hasActiveLine: Boolean(document.querySelector('[data-point-active-state="queued"]')),
				};
			})()`);
			expect(queuedState).toEqual({
				resultsState: "populated",
				split: "true",
				resultsW: expect.any(Number),
				sameNode: true,
				hasQueuedCard: true,
				hasActiveLine: true,
			});
			expect(queuedState.resultsW).toBeGreaterThanOrEqual(320);

			// Transition to failed (still takeCount === 0!) -> Retry button visible!
			await evalJs(`window.__setJobs([{ id: "job-1", kind: "video", state: "failed", prompt: "Camera orbits", model: "modal/h3-video-quick/frames", title: "H3 Video Frames", cost: 0.1, progress: 0, error: "Temporary GPU error", files: [], projectId: "proj-alpha", at: Date.now(), input: { kind: "video", mode: "frames", model: "modal/h3-video-quick/frames", prompt: "Camera orbits" } }])`);
			await wait(80);
			const failedState = await evalJs<{ hasFailedCard: boolean; hasRetry: boolean; sameNode: boolean }>(`({
				hasFailedCard: Boolean(document.querySelector('[data-gen-card="failed"]')),
				hasRetry: Boolean(document.querySelector('[data-point-retry]')),
				sameNode: document.querySelector("[data-point-field=prompt]") === window.__promptNode,
			})`);
			expect(failedState).toEqual({ hasFailedCard: true, hasRetry: true, sameNode: true });

			// Transition to done -> card visible; then narrow 720x600 switches to Create / Results (1) tabs cleanly!
			await evalJs(`window.__setJobs([{ id: "job-1", kind: "video", state: "succeeded", prompt: "Camera orbits", model: "modal/h3-video-quick/frames", title: "H3 Video Frames", cost: 0.1, progress: 100, error: null, files: [{ path: "/tmp/out.mp4", name: "out.mp4", kind: "video" }], projectId: "proj-alpha", at: Date.now() }])`);
			await wait(80);
			await setViewport(720, 600);
			const narrowTabs = await evalJs<{ hasTabs: boolean; sameNode: boolean }>(`({
				hasTabs: Boolean(document.querySelector("[data-tool-pane-switch]")),
				sameNode: document.querySelector("[data-point-field=prompt]") === window.__promptNode,
			})`);
			expect(narrowTabs).toEqual({ hasTabs: true, sameNode: true });

			// Delete last job -> collapses cleanly back to empty full-width composer with 0 unmount!
			await setViewport(1440, 900);
			await evalJs(`window.__setJobs([])`);
			await wait(80);
			const clearedState = await evalJs<{ resultsState: string; resultsW: number; sameNode: boolean; promptVal: string }>(`({
				resultsState: document.querySelector("[data-tool-layout]").getAttribute("data-tool-results-state"),
				resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
				sameNode: document.querySelector("[data-point-field=prompt]") === window.__promptNode,
				promptVal: document.querySelector("[data-point-field=prompt]").value,
			})`);
			expect(clearedState).toEqual({
				resultsState: "empty",
				resultsW: 0,
				sameNode: true,
				promptVal: "Camera orbits smoothly between two frames",
			});

			// 5. RISK #7: panel -> window -> other AI -> Bring back + Project switch survival!
			await evalJs(`window.__setSurface("video-window")`);
			await wait(60);
			await evalJs(`window.__setSurface("other-ai")`);
			await wait(60);
			await evalJs(`window.__setSurface("video-panel")`);
			await wait(120);
			const afterBringBack = await evalJs<{ promptVal: string; chips: Array<{ name: string; role: string }> }>(`({
				promptVal: document.querySelector("[data-point-field=prompt]").value,
				chips: Array.from(document.querySelectorAll("[data-attachment-chip]")).map(el => ({
					name: el.querySelector("[data-attachment-name]").textContent.trim(),
					role: el.getAttribute("data-attachment-role"),
				})),
			})`);
			expect(afterBringBack).toEqual({
				promptVal: "Camera orbits smoothly between two frames",
				chips: [
					{ name: "first-still.png", role: "last_frame" },
					{ name: "last-still.png", role: "first_frame" },
				],
			});

			// Switch project alpha -> beta -> alpha: beta is isolated, alpha restores 100%!
			await evalJs(`window.__setProject("proj-beta")`);
			await wait(80);
			const onBeta = await evalJs<{ promptVal: string; chipCount: number }>(`({
				promptVal: document.querySelector("[data-point-field=prompt]").value,
				chipCount: document.querySelectorAll("[data-attachment-chip]").length,
			})`);
			expect(onBeta).toEqual({ promptVal: "", chipCount: 0 });

			await evalJs(`window.__setProject("proj-alpha")`);
			await wait(80);
			const backOnAlpha = await evalJs<{ promptVal: string; chipCount: number }>(`({
				promptVal: document.querySelector("[data-point-field=prompt]").value,
				chipCount: document.querySelectorAll("[data-attachment-chip]").length,
			})`);
			expect(backOnAlpha).toEqual({ promptVal: "Camera orbits smoothly between two frames", chipCount: 2 });

			// 6. RISK #3: AI Image SchemaRows (2 rows with distinct images + params preserved across model switch & back!)
			await evalJs(`window.__setSurface("image")`);
			await wait(150);
			// Open ModelPicker and switch to Bria Embed Product
			await evalJs(`document.querySelector("[data-point-field=model]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-point-model="bria/embed-product"]').click()`);
			await wait(80);
			// Add 2 rows
			await evalJs(`document.querySelector("[data-ws-row-add]").click()`);
			await wait(40);
			await evalJs(`document.querySelector("[data-ws-row-add]").click()`);
			await wait(60);
			// Fill distinct X coords and attach distinct images via compact SourcePick popovers!
			await evalJs(`(() => {
				const rows = document.querySelectorAll("[data-ws-row]");
				const setIn = (el, val) => {
					const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
					setter.call(el, val);
					el.dispatchEvent(new Event("input", { bubbles: true }));
				};
				setIn(rows[0].querySelector('[data-ws-row-input="x"]'), "111");
				setIn(rows[1].querySelector('[data-ws-row-input="x"]'), "222");
			})()`);
			await wait(40);
			// Pick img-1 for row 0
			await evalJs(`document.querySelectorAll("[data-ws-row]")[0].querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(40);
			await evalJs(`document.querySelector('[data-picker-media="m-img-1"]').click()`);
			await wait(60);
			// Pick img-2 for row 1
			await evalJs(`document.querySelectorAll("[data-ws-row]")[1].querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(40);
			await evalJs(`document.querySelector('[data-picker-media="m-img-2"]').click()`);
			await wait(60);

			// Switch to another model (Qwen-Image 2.1) and switch BACK to Bria Embed Product!
			await evalJs(`document.querySelector("[data-point-field=model]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-point-model="modal/qwen-image-2.1"]').click()`);
			await wait(80);
			await evalJs(`document.querySelector("[data-point-field=model]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-point-model="bria/embed-product"]').click()`);
			await wait(80);

			const restoredRows = await evalJs<Array<{ x: string; previewText: string }>>(`Array.from(document.querySelectorAll("[data-ws-row]")).map(row => ({
				x: row.querySelector('[data-ws-row-input="x"]').value,
				previewText: row.querySelector("[data-reference-preview]")?.textContent || "",
			}))`);
			expect(restoredRows).toHaveLength(2);
			expect(restoredRows[0].x).toBe("111");
			expect(restoredRows[0].previewText).toContain("first-still.png");
			expect(restoredRows[1].x).toBe("222");
			expect(restoredRows[1].previewText).toContain("last-still.png");

			// 7. AI Image geometry + Collapsible "More settings" + saved history with missing API key in Chromium
			await evalJs(`document.querySelector("[data-point-field=model]").click()`);
			await wait(50);
			await evalJs(`document.querySelector('[data-point-model="modal/qwen-image-2.1"]').click()`);
			await wait(60);
			await setViewport(1440, 900);
			const imgWide = await evalJs<{
				hasAdvancedBefore: boolean;
				primaryLeft: number;
				sidebarLeft: number;
				overflow: boolean;
			}>(`(() => {
				const root = document.querySelector("[data-tool-layout]");
				return {
					hasAdvancedBefore: Boolean(document.querySelector("[data-ws-advanced]")),
					primaryLeft: document.querySelector("[data-composer-primary]").getBoundingClientRect().left,
					sidebarLeft: document.querySelector("[data-composer-sidebar]").getBoundingClientRect().left,
					overflow: root.scrollWidth > root.clientWidth + 1,
				};
			})()`);
			expect(imgWide.hasAdvancedBefore).toBe(false);
			expect(imgWide.sidebarLeft).toBeGreaterThan(imgWide.primaryLeft + 300);
			expect(imgWide.overflow).toBe(false);

			// Toggle "More settings" open, fill seed, collapse back -> badge count "1" visible!
			await evalJs(`document.querySelector("[data-ws-more]").click()`);
			await wait(50);
			await evalJs(`(() => {
				const seedInput = document.querySelector('[data-ws-field="seed"]');
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
				setter.call(seedInput, "42");
				seedInput.dispatchEvent(new Event("input", { bubbles: true }));
			})()`);
			await wait(40);
			await evalJs(`document.querySelector("[data-ws-more]").click()`);
			await wait(40);
			const moreAfter = await evalJs<{ advancedOpen: boolean; badgeText: string }>(`({
				advancedOpen: Boolean(document.querySelector("[data-ws-advanced]")),
				badgeText: document.querySelector("[data-ws-more]").textContent.trim(),
			})`);
			expect(moreAfter.advancedOpen).toBe(false);
			expect(moreAfter.badgeText).toContain("1");

			// Missing API key + saved image history -> BOTH Add-key card AND saved take visible in unified split!
			await evalJs(`window.__setJobs([{ id: "saved-img-live", kind: "image", state: "succeeded", prompt: "Saved mountain dusk", model: "modal/qwen-image-2.1", title: "Qwen-Image 2.1", cost: 0.02, progress: 100, error: null, files: [{ path: "/tmp/m.png", name: "m.png", kind: "image" }], projectId: "proj-alpha", at: Date.now() }]); window.__setStatus({ connected: false, configured: false, problem: "missing" });`);
			await wait(80);
			const missingWithHistory = await evalJs<{
				hasNoKey: boolean;
				resultsState: string;
				hasSavedCard: boolean;
				resultsW: number;
			}>(`({
				hasNoKey: Boolean(document.querySelector("[data-ai-nokey]")),
				resultsState: document.querySelector("[data-tool-layout]").getAttribute("data-tool-results-state"),
				hasSavedCard: Boolean(document.querySelector('[data-point-result="saved-img-live"]')),
				resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
			})`);
			expect(missingWithHistory.hasNoKey).toBe(true);
			expect(missingWithHistory.resultsState).toBe("populated");
			expect(missingWithHistory.hasSavedCard).toBe(true);
			expect(missingWithHistory.resultsW).toBeGreaterThanOrEqual(320);

			// 8. P1-2: Modal unsupported mode (edit/Restyle) at wide 1440x900 & narrow 260x600 escape via Select!
			await evalJs(`window.__setStatus({ connected: true, configured: true, backend: "modal" }); window.__setJobs([]); window.__setVideoMode("edit"); window.__setSurface("video-panel"); window.__setLang("en");`);
			await setViewport(1440, 900);
			await wait(120);
			const unsupportedWide = await evalJs<{
				modeNow: string | null;
				modelNow: string | null;
				modelsCount: string | null;
				served: string | null;
				hasModelPicker: boolean;
				hasBackendNotice: boolean;
				hasEnginePill: boolean;
				preservedChips: number;
			}>(`(() => {
				const comp = document.querySelector("[data-video-composer]");
				return {
					modeNow: comp.getAttribute("data-video-mode-now"),
					modelNow: comp.getAttribute("data-video-model-now"),
					modelsCount: comp.getAttribute("data-video-models"),
					served: comp.getAttribute("data-video-served"),
					hasModelPicker: Boolean(document.querySelector('[data-video-field="model"]')),
					hasBackendNotice: Boolean(document.querySelector('[data-video-backend-notice="edit"]')),
					hasEnginePill: Boolean(document.querySelector('[data-ai-engine="modal"]')),
					preservedChips: document.querySelectorAll("[data-attachment-chip]").length,
				};
			})()`);
			expect(unsupportedWide).toEqual({
				modeNow: "edit",
				modelNow: "",
				modelsCount: "0",
				served: "",
				hasModelPicker: false,
				hasBackendNotice: true,
				hasEnginePill: true,
				preservedChips: 2,
			});

			// Narrow 260x600: Select shows Restyle (not Text!), choosing "Text" exits unsupported edit mode cleanly!
			await setViewport(260, 600);
			await wait(80);
			const narrowTriggerText = await evalJs<string>(`document.querySelector("[data-video-mode-trigger]")?.textContent?.trim() || ""`);
			expect(narrowTriggerText).toBe("Restyle");
			await evalJs(`document.querySelector("[data-video-mode-trigger]").click()`);
			await wait(80);
			await evalJs(`document.querySelector('[data-video-mode-option="text"]').click()`);
			await wait(100);
			const afterNarrowEscape = await evalJs<{
				modeNow: string | null;
				hasNotice: boolean;
				hasModelPicker: boolean;
			}>(`({
				modeNow: document.querySelector("[data-video-composer]").getAttribute("data-video-mode-now"),
				hasNotice: Boolean(document.querySelector("[data-video-backend-notice]")),
				hasModelPicker: Boolean(document.querySelector('[data-video-field="model"]')),
			})`);
			expect(afterNarrowEscape).toEqual({
				modeNow: "text",
				hasNotice: false,
				hasModelPicker: true,
			});

			// 9. P2-1: Truthful in-flight WaveSpeed price quote disabledReason ("Checking price…" / "Проверяем цену…")
			//    on BOTH noPrompt Avatar (NOT "Describe what happens in the shot.") AND loaded WaveSpeed AI Image (NOT "Loading models…")!
			await setViewport(1280, 720);
			await evalJs(`window.__holdQuote = true; window.__setStatus({ connected: true, configured: true, backend: "wavespeed", account: "ws-acc-1" }); window.__setVideoMode("avatar"); window.__setSurface("video-panel"); window.__setLang("en");`);
			await wait(150);
			// Attach audio to the noPrompt avatar (portrait already in ws.video.attachments!) so problem === null while quote is held
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(80);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-media="m-aud-1"]').click()`);
			await wait(100);
			const avatarQuoteEn = await evalJs<{ reason: string; disabled: boolean; hasPrompt: boolean }>(`({
				reason: document.querySelector('[data-cta-disabled-reason="video"]')?.textContent?.trim() || "",
				disabled: Boolean(document.querySelector("[data-point-generate]")?.disabled),
				hasPrompt: Boolean(document.querySelector('[data-point-field="prompt"]')),
			})`);
			expect(avatarQuoteEn).toEqual({
				reason: "Checking price…",
				disabled: true,
				hasPrompt: false,
			});

			await evalJs(`window.__setLang("ru")`);
			await wait(60);
			const avatarQuoteRu = await evalJs<string>(`document.querySelector('[data-cta-disabled-reason="video"]')?.textContent?.trim() || ""`);
			expect(avatarQuoteRu).toBe("Проверяем цену…");

			// Switch to WaveSpeed AI Image (loaded flux-dev model) with prompt filled while quote is held -> "Checking price…" (NOT "Loading models…")!
			await evalJs(`window.__setLang("en"); window.__setSurface("image");`);
			await wait(150);
			await evalJs(`(() => {
				const ta = document.querySelector("[data-point-field=prompt]");
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
				setter.call(ta, "Editorial portrait in soft tungsten light");
				ta.dispatchEvent(new Event("input", { bubbles: true }));
			})()`);
			await wait(100);
			const imageQuoteEn = await evalJs<{ reason: string; disabled: boolean; hasVideoField: boolean }>(`({
				reason: document.querySelector('[data-cta-disabled-reason="point"]')?.textContent?.trim() || "",
				disabled: Boolean(document.querySelector("[data-point-generate]")?.disabled),
				hasVideoField: Boolean(document.querySelector('[data-video-field="prompt"]')),
			})`);
			expect(imageQuoteEn).toEqual({
				reason: "Checking price…",
				disabled: true,
				hasVideoField: false,
			});

			await evalJs(`window.__setLang("ru")`);
			await wait(60);
			const imageQuoteRu = await evalJs<string>(`document.querySelector('[data-cta-disabled-reason="point"]')?.textContent?.trim() || ""`);
			expect(imageQuoteRu).toBe("Проверяем цену…");

			expect(pageErrors).toEqual([]);
			expect(consoleErrors).toEqual([]);
		} finally {
			ws?.close();
			chrome?.kill("SIGTERM");
			server?.stop(true);
			await wait(80);
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});

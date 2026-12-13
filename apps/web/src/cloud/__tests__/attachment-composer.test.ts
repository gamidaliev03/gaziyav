import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setLanguage, t } from "@/i18n";
import { translateText } from "@/i18n/lookup";
import {
	acceptedFileMimeString,
	acceptedSourceTypes,
	acceptsFileForSpecs,
	assignRoleForMedia,
	type AttachedItem,
	type AttachmentRoleSpec,
	canAddMoreAttachments,
	filterSendableAttachments,
	localizeAttachmentMessage,
	makeAttachmentUid,
	mediaTypeOfSource,
	reassignAttachmentRole,
	reconcileAttachmentsForModel,
	remainingSlotsForSpecs,
	rolesAcceptingType,
	sourceMetadataOf,
	validateAttachments,
} from "../components/attachment-roles";
import { GenerationActions, PromptComposer } from "../components/generation-actions";
import { captureTimelineFrame, MISSING_REFERENCE, type Source, type SourceType } from "../components/source-pick";
import { formatClockTime, formatFrameTimestamp, formatShortDuration, formatTrimSummary } from "../components/source-picker-popover";
import { TICKS_PER_SECOND } from "@/wasm";

const WEB_ROOT = path.resolve(import.meta.dir, "../../..");

const FRAMES_ROLES: AttachmentRoleSpec[] = [
	{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
	{ id: "last_frame", label: "Last frame", accept: ["image"], max: 1, required: false, allowPlayheadFrame: true },
];

const REFERENCE_ROLES: AttachmentRoleSpec[] = [
	{ id: "ref_image", label: "Reference", accept: ["image"], max: 3, allowPlayheadFrame: true },
	{ id: "ref_video", label: "Source clip", accept: ["video"], max: 2, maxDurationSec: 15 },
	{ id: "ref_audio", label: "Voice audio", accept: ["audio"], max: 1, allowRecord: true, maxBytes: 5 * 1024 * 1024 },
];

const AVATAR_ROLES: AttachmentRoleSpec[] = [
	{ id: "portrait", label: "Portrait", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
	{ id: "voice", label: "Voice audio", accept: ["audio"], max: 1, required: true, allowRecord: true },
];

const SINGLE_IMAGE_ROLE: AttachmentRoleSpec[] = [
	{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
];

const TEXT_ONLY_ROLES: AttachmentRoleSpec[] = [];

const SAMPLE_ASSETS = [
	{ id: "img-1", name: "hero-portrait.png", type: "image" as const, file: new File(["a".repeat(100)], "hero-portrait.png", { type: "image/png" }) },
	{ id: "img-2", name: "end-frame.jpg", type: "image" as const, file: new File(["b".repeat(200)], "end-frame.jpg", { type: "image/jpeg" }) },
	{ id: "vid-1", name: "broll-city.mp4", type: "video" as const, duration: 10, file: new File(["c".repeat(300)], "broll-city.mp4", { type: "video/mp4" }) },
	{ id: "vid-long", name: "too-long.mp4", type: "video" as const, duration: 25, file: new File(["d".repeat(300)], "too-long.mp4", { type: "video/mp4" }) },
	{ id: "aud-1", name: "voice-sample.wav", type: "audio" as const, duration: 6, file: new File(["e".repeat(400)], "voice-sample.wav", { type: "audio/wav" }) },
];

const resolveSampleType = (source: Source): SourceType | null => mediaTypeOfSource(source, SAMPLE_ASSETS);
const resolveSampleMeta = (source: Source) => sourceMetadataOf(source, SAMPLE_ASSETS);

afterEach(() => {
	setLanguage("en");
});

describe("attachment-roles pure contract", () => {
	test("assignRoleForMedia progresses first_frame -> last_frame, enforces limits, and respects video-as-audio fits", () => {
		const existing: AttachedItem[] = [];
		const first = assignRoleForMedia("image", FRAMES_ROLES, existing);
		expect(first).toEqual({ roleId: "first_frame" });

		existing.push({ uid: makeAttachmentUid(), source: { from: "media", id: "img-1" }, roleId: "first_frame" });
		const second = assignRoleForMedia("image", FRAMES_ROLES, existing);
		expect(second).toEqual({ roleId: "last_frame" });

		existing.push({ uid: makeAttachmentUid(), source: { from: "media", id: "img-2" }, roleId: "last_frame" });
		const third = assignRoleForMedia("image", FRAMES_ROLES, existing);
		expect(third.roleId).toBeNull();
		expect(third.reason).toBe("Limit reached (max 2)");

		const wrongType = assignRoleForMedia("audio", FRAMES_ROLES, []);
		expect(wrongType.roleId).toBeNull();
		expect(wrongType.reason).toBe("Unsupported file type for this model");

		// Video can fill an audio-only role (sound extraction via fits("audio", "video")).
		const videoForAvatarAudio = assignRoleForMedia("video", AVATAR_ROLES, []);
		expect(videoForAvatarAudio).toEqual({ roleId: "voice" });
		expect(rolesAcceptingType("video", AVATAR_ROLES).map((r) => r.id)).toEqual(["voice"]);

		// When a model accepts BOTH video and audio roles, video prefers the direct video role first.
		const videoForRef = assignRoleForMedia("video", REFERENCE_ROLES, []);
		expect(videoForRef).toEqual({ roleId: "ref_video" });
	});

	test("reconcileAttachmentsForModel NEVER drops items silently, marks incompatible/overflow, and restores cleanly on switch back", () => {
		const initial: AttachedItem[] = [
			{ uid: "u1", source: { from: "media", id: "img-1" }, roleId: "first_frame" },
			{ uid: "u2", source: { from: "media", id: "img-2" }, roleId: "last_frame" },
			{ uid: "u3", source: { from: "media", id: "vid-1" }, roleId: "ref_video" },
		];

		// 1) Switch to single-image mode: u1 stays first_frame, u2 marked overflow, u3 marked not used — 0 deleted!
		const onSingleImage = reconcileAttachmentsForModel(initial, SINGLE_IMAGE_ROLE, resolveSampleType);
		expect(onSingleImage).toHaveLength(3);
		expect(onSingleImage.map((i) => i.uid)).toEqual(["u1", "u2", "u3"]);
		expect(onSingleImage[0]).toMatchObject({ uid: "u1", roleId: "first_frame" });
		expect(onSingleImage[0].incompatibleReason).toBeUndefined();
		expect(onSingleImage[1]).toMatchObject({ uid: "u2", incompatibleReason: "Limit reached (max 1)" });
		expect(onSingleImage[2]).toMatchObject({ uid: "u3", roleId: "ref_video", incompatibleReason: "Not used by this model" });

		// 2) Switch to Text-only mode (0 roles): all 3 remain visible with "Not used by this model".
		const onTextOnly = reconcileAttachmentsForModel(onSingleImage, TEXT_ONLY_ROLES, resolveSampleType);
		expect(onTextOnly).toHaveLength(3);
		expect(onTextOnly.every((i) => i.incompatibleReason === "Not used by this model")).toBe(true);

		// 3) Switch to Reference mode: all 3 remap cleanly & incompatibleReason clears!
		const onReference = reconcileAttachmentsForModel(onTextOnly, REFERENCE_ROLES, resolveSampleType);
		expect(onReference).toHaveLength(3);
		expect(onReference[0]).toMatchObject({ uid: "u1", roleId: "ref_image" });
		expect(onReference[0].incompatibleReason).toBeUndefined();
		expect(onReference[1]).toMatchObject({ uid: "u2", roleId: "ref_image" });
		expect(onReference[1].incompatibleReason).toBeUndefined();
		expect(onReference[2]).toMatchObject({ uid: "u3", roleId: "ref_video" });
		expect(onReference[2].incompatibleReason).toBeUndefined();

		// 4) Switch back to Frames mode: first two become first_frame & last_frame, video stays preserved with reason.
		const backToFrames = reconcileAttachmentsForModel(onReference, FRAMES_ROLES, resolveSampleType);
		expect(backToFrames).toHaveLength(3);
		expect(backToFrames[0]).toMatchObject({ uid: "u1", roleId: "first_frame" });
		expect(backToFrames[0].incompatibleReason).toBeUndefined();
		expect(backToFrames[1]).toMatchObject({ uid: "u2", roleId: "last_frame" });
		expect(backToFrames[1].incompatibleReason).toBeUndefined();
		expect(backToFrames[2]).toMatchObject({ uid: "u3", incompatibleReason: "Not used by this model" });
	});

	test("reassignAttachmentRole swaps single-slot roles cleanly without deleting either item", () => {
		const pair: AttachedItem[] = [
			{ uid: "a", source: { from: "media", id: "img-1" }, roleId: "first_frame" },
			{ uid: "b", source: { from: "media", id: "img-2" }, roleId: "last_frame" },
		];
		const swapped = reassignAttachmentRole(pair, "a", "last_frame", FRAMES_ROLES, resolveSampleType);
		expect(swapped).toHaveLength(2);
		expect(swapped[0]).toMatchObject({ uid: "a", roleId: "last_frame", incompatibleReason: undefined });
		expect(swapped[1]).toMatchObject({ uid: "b", roleId: "first_frame", incompatibleReason: undefined });
	});

	test("validateAttachments & filterSendableAttachments NEVER leak incompatible, missing, error, uploading, or over-limit items", () => {
		const deadFileSource = JSON.parse(
			JSON.stringify({ from: "file", file: new File(["x"], "dead.png", { type: "image/png" }) }),
		) as Source;
		const oversizedAudio = new File([new Uint8Array(6 * 1024 * 1024)], "big.wav", { type: "audio/wav" });

		// Incompatible + overflow + missing + error + over-duration + oversized items
		const mixed: AttachedItem[] = [
			{ uid: "ok-img", source: { from: "media", id: "img-1" }, roleId: "ref_image" },
			{ uid: "bad-dur", source: { from: "media", id: "vid-long" }, roleId: "ref_video" },
			{ uid: "bad-size", source: { from: "file", file: oversizedAudio, seconds: 4 }, roleId: "ref_audio" },
			{ uid: "dead", source: deadFileSource, roleId: "ref_image" },
			{ uid: "errored", source: { from: "media", id: "img-2" }, roleId: "ref_image", status: "error", errorMessage: "Network lost" },
			{ uid: "incompat", source: { from: "media", id: "aud-1" }, roleId: "ref_image", incompatibleReason: "Not used by this model" },
		];

		const res = validateAttachments(mixed, REFERENCE_ROLES, resolveSampleType, { getMetadata: resolveSampleMeta });
		expect(res.sendableByRole.ref_image.map((i) => i.uid)).toEqual(["ok-img"]);
		expect(res.sendableByRole.ref_video).toHaveLength(0);
		expect(res.sendableByRole.ref_audio).toHaveLength(0);
		expect(res.itemIssues["bad-dur"]).toBe("Duration exceeds 15 s limit");
		expect(res.itemIssues["bad-size"]).toBe("File exceeds 5 MB limit");
		expect(res.itemIssues.dead).toBe(MISSING_REFERENCE);
		expect(res.itemIssues.errored).toBe("Network lost");
		expect(res.itemIssues.incompat).toBe("Not used by this model");
		expect(res.canSend).toBe(false);
		expect(res.blockingReason).toBe(MISSING_REFERENCE);

		// Missing required role produces exact blockingReason
		const missingReq = validateAttachments([], FRAMES_ROLES, resolveSampleType);
		expect(missingReq.canSend).toBe(false);
		expect(missingReq.missingRequiredRoles.map((r) => r.id)).toEqual(["first_frame"]);
		expect(missingReq.blockingReason).toBe("Add required: First frame");

		// Uploading item blocks send cleanly
		const uploading = validateAttachments(
			[{ uid: "up", source: { from: "media", id: "img-1" }, roleId: "first_frame", status: "uploading" }],
			FRAMES_ROLES,
			resolveSampleType,
		);
		expect(uploading.canSend).toBe(false);
		expect(uploading.blockingReason).toBe("Wait for uploads to finish");
		expect(uploading.sendableByRole.first_frame).toHaveLength(0);

		// Positive control: incompatible item in Text-only mode is NOT sent, yet doesn't force user to delete saved media!
		const textWithSavedPhoto: AttachedItem[] = [
			{ uid: "saved", source: { from: "media", id: "img-1" }, roleId: "first_frame", incompatibleReason: "Not used by this model" },
		];
		const textVal = validateAttachments(textWithSavedPhoto, TEXT_ONLY_ROLES, resolveSampleType);
		expect(textVal.canSend).toBe(true);
		expect(textVal.blockingReason).toBeNull();
		expect(Object.values(textVal.sendableByRole).flat()).toHaveLength(0);
		expect(filterSendableAttachments(textWithSavedPhoto, TEXT_ONLY_ROLES, resolveSampleType)).toEqual({});

		// Positive control: valid Frames attachments pass cleanly
		const validFrames = validateAttachments(
			[{ uid: "f1", source: { from: "media", id: "img-1" }, roleId: "first_frame" }],
			FRAMES_ROLES,
			resolveSampleType,
		);
		expect(validFrames.canSend).toBe(true);
		expect(validFrames.blockingReason).toBeNull();
		expect(validFrames.sendableByRole.first_frame.map((i) => i.uid)).toEqual(["f1"]);
	});

	test("capacity, MIME accept helpers, formatters, PromptComposer attachments slot, and RU i18n patterns", () => {
		expect(acceptedSourceTypes(REFERENCE_ROLES)).toEqual(["image", "video", "audio"]);
		expect(acceptedSourceTypes(FRAMES_ROLES)).toEqual(["image"]);
		expect(acceptedFileMimeString(AVATAR_ROLES)).toContain("image/png");
		expect(acceptedFileMimeString(AVATAR_ROLES)).toContain("audio/*");
		expect(acceptedFileMimeString(AVATAR_ROLES)).toContain("video/mp4");
		expect(acceptsFileForSpecs(FRAMES_ROLES, new File(["x"], "a.png", { type: "image/png" }))).toBe(true);
		expect(acceptsFileForSpecs(FRAMES_ROLES, new File(["x"], "note.txt", { type: "text/plain" }))).toBe(false);

		const oneFrame: AttachedItem[] = [{ uid: "u1", source: { from: "media", id: "img-1" }, roleId: "first_frame" }];
		expect(canAddMoreAttachments(oneFrame, FRAMES_ROLES, resolveSampleType)).toBe(true);
		expect(remainingSlotsForSpecs(oneFrame, FRAMES_ROLES, resolveSampleType)).toBe(1);
		expect(canAddMoreAttachments(oneFrame, SINGLE_IMAGE_ROLE, resolveSampleType)).toBe(false);
		expect(remainingSlotsForSpecs(oneFrame, SINGLE_IMAGE_ROLE, resolveSampleType)).toBe(0);

		expect(formatClockTime(65)).toBe("1:05");
		expect(formatFrameTimestamp(4.25)).toBe("0:04.2");
		expect(formatShortDuration(6)).toBe("6 s");
		expect(formatShortDuration(4.25)).toBe("4.3 s");
		expect(formatTrimSummary({ from: 2, length: 6 })).toBe("0:02–0:08 · 6 s");

		// Retimed playhead frame math (2x speed, startTime 6s, trimStart 2s, playhead 7s -> at = 2 + 1 * 2 = 4.0s)
		const mockEditor = { playback: { getCurrentTime: () => 7 * TICKS_PER_SECOND } } as unknown as Parameters<typeof captureTimelineFrame>[0];
		const retimedFrame = captureTimelineFrame(
			mockEditor,
			{
				element: {
					id: "el-rt",
					type: "video",
					name: "Retimed",
					mediaId: "vid-1",
					startTime: 6 * TICKS_PER_SECOND,
					duration: 3 * TICKS_PER_SECOND,
					trimStart: 2 * TICKS_PER_SECOND,
					trimEnd: 4 * TICKS_PER_SECOND,
					retime: { rate: 2, mode: "constant" },
				} as unknown as Parameters<typeof captureTimelineFrame>[1]["element"],
			},
			SAMPLE_ASSETS[2] as unknown as Parameters<typeof captureTimelineFrame>[2],
		);
		expect(retimedFrame.from).toBe("frame");
		expect(retimedFrame.at).toBeCloseTo(4.0, 3);
		expect(retimedFrame.mediaId).toBe("vid-1");

		const promptHtml = renderToStaticMarkup(
			createElement(PromptComposer, {
				kind: "video",
				value: "Sunset scene",
				onChange: () => {},
				placeholder: "Describe shot",
				attachments: createElement("div", { "data-test-strip": "" }, "strip"),
			}),
		);
		expect(promptHtml).toContain("data-prompt-attachments");
		expect(promptHtml).toContain("data-test-strip");

		const actionsHtml = renderToStaticMarkup(
			createElement(GenerationActions, {
				onReset: () => {},
				busy: false,
				disabledReason: "Add required: First frame",
				disabledReasonId: "cta-reason",
				children: createElement("button", { type: "button", disabled: true }, "Generate"),
			}),
		);
		expect(actionsHtml).toContain('id="cta-reason"');
		expect(actionsHtml).toContain("Add required: First frame");

		setLanguage("ru");
		expect(t("Add media")).toBe("Добавить материал");
		expect(t("From computer…")).toBe("С компьютера…");
		expect(t("Current frame at playhead")).toBe("Кадр у курсора");
		expect(localizeAttachmentMessage("Limit reached (max 3)", t)).toBe("Достигнут лимит (макс. 3)");
		expect(localizeAttachmentMessage("Add required: First frame", t)).toBe("Добавьте обязательный материал: Первый кадр");
		expect(localizeAttachmentMessage("File exceeds 5 MB limit", t)).toBe("Файл превышает лимит 5 МБ");
		expect(localizeAttachmentMessage("Duration exceeds 15 s limit", t)).toBe("Длительность превышает лимит 15 с");
		expect(translateText("Limit reached (max 3)")).toBe("Достигнут лимит (макс. 3)");
		expect(translateText("Add required: First frame")).toBe("Добавьте обязательный материал: Первый кадр");
		expect(t("Nothing found for «{q}»", { q: "космос" })).toBe("По запросу «космос» ничего не найдено");
		expect(t("Show results ({n})", { n: 4 })).toBe("Показать результаты (4)");
		expect(t("Choose role…")).toBe("Выбрать роль…");
		// P2-4: localized Russian duration units (zero raw English "s")
		expect(formatShortDuration(6, t)).toBe("6\u00a0с");
		expect(formatShortDuration(7.5, t)).toBe("7.5\u00a0с");
		expect(formatTrimSummary({ from: 2, length: 6 }, undefined, t)).toBe("0:02–0:08 · 6\u00a0с");
	});
});

// =============================================================================
// Real Headless Chromium Integration & Geometry Suite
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
		to: path.join(WEB_ROOT, "dist-attachment-test.css"),
	});
	cachedTailwindCss = result.css;
	return cachedTailwindCss;
}

function findChrome(): string {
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
	throw new Error("No headless Chromium executable found");
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const BROWSER_FIXTURE_SOURCE = `
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { setLanguage, useT } from "@/i18n";
import { EditorCore } from "@/core";
import { AttachmentComposer } from "@/cloud/components/attachment-composer";
import {
	type AttachedItem,
	type AttachmentRoleSpec,
	makeAttachmentUid,
	mediaTypeOfSource,
	reconcileAttachmentsForModel,
	validateAttachments,
} from "@/cloud/components/attachment-roles";
import { GenerationActions, PromptComposer } from "@/cloud/components/generation-actions";
import { SourcePick, type Source } from "@/cloud/components/source-pick";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useStageItem } from "@/generate/components/gen-stage";

const FRAMES_ROLES: AttachmentRoleSpec[] = [
	{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
	{ id: "last_frame", label: "Last frame", accept: ["image"], max: 1, required: false, allowPlayheadFrame: true },
];

const SINGLE_IMAGE_ROLES: AttachmentRoleSpec[] = [
	{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
];

const IMG_PLUS_VID_ROLES: AttachmentRoleSpec[] = [
	{ id: "subject", label: "Source image", accept: ["image"], max: 1, allowPlayheadFrame: true },
	{ id: "motion", label: "Motion reference", accept: ["video"], max: 1 },
];

const REFERENCE_ROLES: AttachmentRoleSpec[] = [
	{ id: "ref_image", label: "Reference", accept: ["image"], max: 9, allowPlayheadFrame: true },
	{ id: "ref_video", label: "Source clip", accept: ["video"], max: 3 },
	{ id: "ref_audio", label: "Voice audio", accept: ["audio"], max: 3, allowRecord: true },
];

const TEXT_ROLES: AttachmentRoleSpec[] = [];
const AVATAR_ROLES: AttachmentRoleSpec[] = [
	{ id: "portrait", label: "Portrait", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
	{ id: "voice", label: "Voice audio", accept: ["audio"], max: 1, required: true, allowRecord: true },
];

const ROLE_SETS = {
	frames: FRAMES_ROLES,
	single_image: SINGLE_IMAGE_ROLES,
	img_plus_vid: IMG_PLUS_VID_ROLES,
	reference: REFERENCE_ROLES,
	avatar: AVATAR_ROLES,
	text: TEXT_ROLES,
};

type FixtureJob = { id: string; name: string; status: "queued" | "failed" | "done" };
const counters = {
	composerMounts: 0,
	composerUnmounts: 0,
	resultsMounts: 0,
	resultsUnmounts: 0,
	recordClicks: 0,
	retryUids: [] as string[],
	jobRetries: [] as string[],
	jobCancels: [] as string[],
	promptSubmits: 0,
};

function SyntheticTake({ job }: { job: FixtureJob }) {
	useStageItem(
		job.status === "done"
			? {
					id: job.id,
					kind: "image",
					url: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#4f46e5"/></svg>'),
					name: job.name,
					meta: "1024x1024",
					onAdd: () => {},
				}
			: null,
	);
	return (
		<div data-gen-card={job.status} data-gen-take={job.id} className="border-border bg-card mb-2 flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
			<div className="font-medium">{job.name}</div>
			{job.status === "queued" && (
				<button type="button" data-job-cancel={job.id} onClick={() => counters.jobCancels.push(job.id)} className="border-border rounded border px-2 py-0.5 text-[11px]">
					Cancel
				</button>
			)}
			{job.status === "failed" && (
				<button type="button" data-job-retry={job.id} onClick={() => counters.jobRetries.push(job.id)} className="border-border rounded border px-2 py-0.5 text-[11px]">
					Retry
				</button>
			)}
		</div>
	);
}

function ResultsPane({ takes }: { takes: FixtureJob[] }) {
	useEffect(() => {
		counters.resultsMounts += 1;
		return () => { counters.resultsUnmounts += 1; };
	}, []);
	return (
		<div className="p-3" data-fixture-results-list="">
			{takes.map((item) => <SyntheticTake key={item.id} job={item} />)}
		</div>
	);
}

function HarnessApp() {
	const t = useT();
	const [mode, setMode] = useState<"frames" | "single_image" | "img_plus_vid" | "reference" | "avatar" | "text">("reference");
	const [items, setItems] = useState<AttachedItem[]>([]);
	const [prompt, setPrompt] = useState("Golden hour aerial shot");
	const [takes, setTakes] = useState<FixtureJob[]>([]);
	const [bottomTriggerMode, setBottomTriggerMode] = useState(false);
	const [remountKey, setRemountKey] = useState(0);
	const [compactSource, setCompactSource] = useState<Source | null>(null);
	const [showCompactPick, setShowCompactPick] = useState(false);

	useEffect(() => {
		counters.composerMounts += 1;
		(window as any).__ready = true;
		return () => { counters.composerUnmounts += 1; };
	}, []);

	const roles = ROLE_SETS[mode];
	const editor = EditorCore.getInstance();
	const resolveType = useCallback((source: any) => mediaTypeOfSource(source, editor.media.getAssets(), editor.scenes.getActiveSceneOrNull()?.tracks), [editor]);
	const validation = useMemo(() => validateAttachments(items, roles, resolveType), [items, roles, resolveType]);

	const switchMode = useCallback((nextMode: "frames" | "single_image" | "img_plus_vid" | "reference" | "avatar" | "text") => {
		setMode(nextMode);
		setItems((prev) => reconcileAttachmentsForModel(prev, ROLE_SETS[nextMode], resolveType));
	}, [resolveType]);

	(window as any).__api = {
		counters,
		getState: () => ({
			mode,
			items,
			prompt,
			takesCount: takes.length,
			validation,
			editorAssetsCount: editor.media.getAssets().length,
			editorClipsCount: editor.scenes.getActiveSceneOrNull()?.tracks.main.elements.length ?? 0,
		}),
		setMode: switchMode,
		setItems,
		setPrompt,
		setTakes: (next: Array<Partial<FixtureJob> & { id: string; name: string }>) =>
			setTakes(next.map((item) => ({ status: "done", ...item }))),
		setBottomTriggerMode,
		setCompactPick: (show: boolean, source: Source | null = null) => {
			setShowCompactPick(show);
			setCompactSource(source);
		},
		setPlayheadSec: (sec: number) => {
			(editor.playback as any).setCurrentTime(sec * 1_000_000);
		},
		remountAttachmentStrip: () => setRemountKey((k) => k + 1),
		setTheme: (theme: "dark" | "light") => {
			document.documentElement.classList.toggle("dark", theme === "dark");
		},
		setMotion: (reduced: boolean) => {
			if (reduced) document.documentElement.setAttribute("data-gz-motion", "reduced");
			else document.documentElement.removeAttribute("data-gz-motion");
		},
		setLang: (lang: "en" | "ru") => setLanguage(lang),
		makeUid: makeAttachmentUid,
	};

	const form = (
		<div className="flex min-w-0 flex-1 flex-col gap-3 p-3" data-fixture-composer="">
			{bottomTriggerMode && <div className="h-[430px] shrink-0" data-fixture-spacer="" />}
			<PromptComposer
				kind="video"
				value={prompt}
				onChange={setPrompt}
				onSubmit={() => { counters.promptSubmits += 1; }}
				placeholder={t("What happens in the shot: subject, action, camera, light, style…")}
				attachments={
					<AttachmentComposer
						key={remountKey}
						roles={roles}
						items={items}
						onChange={setItems}
						onRetry={(uid) => counters.retryUids.push(uid)}
						onRecord={() => { counters.recordClicks += 1; }}
					/>
				}
			/>
			{showCompactPick && (
				<div data-fixture-compact-pick="">
					<SourcePick
						type="image"
						variant="compact"
						value={compactSource}
						onChange={setCompactSource}
						placeholder="Start frame"
						field="compact_start"
					/>
				</div>
			)}
			<div className="border-border bg-card/60 rounded-xl border p-3 text-xs text-muted-foreground" data-fixture-params="">
				16:9 · 720p · 5s
			</div>
		</div>
	);

	const foot = (
		<div className="border-border bg-background border-t px-3 py-2.5" data-fixture-footer="">
			<GenerationActions
				onReset={() => { setPrompt(""); setItems([]); }}
				busy={false}
				disabledReason={validation.blockingReason ? t(validation.blockingReason) : null}
				disabledReasonId="fixture-cta-reason"
			>
				<button
					type="button"
					disabled={!validation.canSend}
					data-fixture-cta=""
					aria-describedby={validation.blockingReason ? "fixture-cta-reason" : undefined}
					className="bg-primary text-primary-foreground h-10 w-full rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
				>
					{t("Generate · {price}", { price: "$0.08" })}
				</button>
			</GenerationActions>
		</div>
	);

	return (
		<div className="h-full w-full overflow-hidden">
			<ToolLayout
				composerMode="unified"
				resultsState={takes.length > 0 ? "populated" : "empty"}
				resultsCount={takes.length}
				form={form}
				foot={foot}
				results={<ResultsPane takes={takes} />}
			/>
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<HarnessApp />);
`;

const MOCK_EDITOR_CORE_STUB = `
const THUMB_IMG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6352d9"/></svg>');
const THUMB_VID = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#2bb3a6"/></svg>');
const TICKS = 1_000_000;
const assets = [
	{ id: "asset-img-1", name: "sunset-portrait.png", type: "image", thumbnailUrl: THUMB_IMG, url: THUMB_IMG, file: new File(["img1"], "sunset-portrait.png", { type: "image/png" }) },
	{ id: "asset-img-2", name: "neon-alley-photo.webp", type: "image", thumbnailUrl: THUMB_IMG, url: THUMB_IMG, file: new File(["img2"], "neon-alley-photo.webp", { type: "image/webp" }) },
	{ id: "asset-vid-1", name: "drone-mountain.mp4", type: "video", duration: 12, thumbnailUrl: THUMB_VID, file: new File(["vid1"], "drone-mountain.mp4", { type: "video/mp4" }) },
	{ id: "asset-aud-1", name: "narrator-voice.wav", type: "audio", duration: 7.5, file: new File(["aud1"], "narrator-voice.wav", { type: "audio/wav" }) },
];
const scene = {
	id: "scene-1",
	name: "Main",
	isMain: true,
	bookmarks: [],
	tracks: {
		main: {
			id: "track-main",
			name: "Main",
			type: "video",
			muted: false,
			hidden: false,
			elements: [
				{
					id: "clip-vid-1",
					type: "video",
					name: "Drone Mountain Trimmed",
					mediaId: "asset-vid-1",
					startTime: 0,
					duration: 6 * TICKS,
					trimStart: 2 * TICKS,
					trimEnd: 4 * TICKS,
				},
				{
					id: "clip-vid-retimed",
					type: "video",
					name: "Drone 2x Retimed",
					mediaId: "asset-vid-1",
					startTime: 6 * TICKS,
					duration: 3 * TICKS,
					trimStart: 2 * TICKS,
					trimEnd: 4 * TICKS,
					retime: { rate: 2, mode: "constant" },
				},
			],
		},
		overlay: [
			{
				id: "track-hidden-overlay",
				name: "",
				type: "video",
				muted: false,
				hidden: true,
				elements: [
					{
						id: "clip-hidden-vid",
						type: "video",
						name: "Hidden Overlay Clip",
						mediaId: "asset-vid-1",
						startTime: 0,
						duration: 12 * TICKS,
						trimStart: 9 * TICKS,
						trimEnd: 0,
					},
				],
			},
		],
		audio: [
			{
				id: "track-aud-1",
				name: "",
				type: "audio",
				muted: false,
				elements: [
					{
						id: "clip-aud-1",
						type: "audio",
						name: "Narrator Take",
						mediaId: "asset-aud-1",
						startTime: 0,
						duration: 5 * TICKS,
						trimStart: 1 * TICKS,
						trimEnd: 1.5 * TICKS,
					},
				],
			},
		],
	},
};
const selectedElements = [{ trackId: "track-main", elementId: "clip-vid-1" }];
let playheadTicks = 3 * TICKS;
const playbackListeners = new Set();
const sub = () => () => {};
const instance = {
	media: { getAssets: () => assets, subscribe: sub },
	scenes: { getActiveSceneOrNull: () => scene, subscribe: sub },
	selection: { getSelectedElements: () => selectedElements, subscribe: sub },
	playback: {
		getCurrentTime: () => playheadTicks,
		setCurrentTime: (v) => {
			playheadTicks = v;
			for (const fn of playbackListeners) fn();
		},
		subscribe: (fn) => {
			playbackListeners.add(fn);
			return () => playbackListeners.delete(fn);
		},
	},
	timeline: { subscribe: sub },
	project: { getActiveOrNull: () => null, subscribe: sub },
	renderer: { subscribe: sub },
	clipboard: { subscribe: sub },
	diagnostics: { subscribe: sub },
};
export const EditorCore = { getInstance: () => instance };
`;

describe("AttachmentComposer, SourcePickerPopover & Unified ToolLayout (real Headless Chromium)", () => {
	test("end-to-end interactions, keyboard, drag/drop, paste, themes, RU/EN, reduced motion & responsive geometry", async () => {
		const chromePath = findChrome();
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-att-browser-"));
		const entryPath = path.join(tmpDir, "fixture.tsx");
		const distDir = path.join(tmpDir, "dist");
		const profileDir = path.join(tmpDir, "profile");
		fs.mkdirSync(distDir, { recursive: true });
		fs.writeFileSync(entryPath, BROWSER_FIXTURE_SOURCE);

		const stubs: Record<string, string> = {
			"@/core": MOCK_EDITOR_CORE_STUB,
			"@/components/ui/icon": `export const HugeiconsIcon = (props) => <svg width="16" height="16" className={props.className} aria-hidden="true" />;`,
			"@/displays/host": `export const useDisplayHost=()=>null; export const useHostRoom=()=>null; export const useDisplayPortalContainer=()=>undefined;`,
			"@/components/ui/chat-inset": `export const editorRoomWidth=()=>window.innerWidth; export const useChatInset=()=>0; export const withChatPadding=(p)=>p;`,
			"@/components/editor/panels/assets/ai-windows-store": `import { createContext } from "react"; export const AiWindowKey = createContext("fixture-window");`,
			"@/generate/handover": `export const handOptions=()=>[]; export const handAudioToLipsync=()=>{}; export const handOver=()=>{};`,
			"@/sounds/components/wave-strip": `export const WaveStrip=()=>null;`,
			"@/wasm": `export const TICKS_PER_SECOND = 1_000_000; export const mediaTimeToSeconds = ({ time }) => time / 1_000_000;`,
			"@/services/video-cache/service": `export class VideoCache { async getFrameAt() { return null; } clearAll() {} }`,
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
						name: "att-browser-resolve",
						setup(b) {
							b.onResolve({ filter: /.*/ }, (args) => {
								if (Object.hasOwn(stubs, args.path)) {
									return { path: args.path, namespace: "att-stub" };
								}
								if (args.path.startsWith("@/")) {
									return { path: Bun.resolveSync(path.join(WEB_ROOT, "src", args.path.slice(2)), WEB_ROOT) };
								}
								if (!args.path.startsWith(".") && !args.path.startsWith("/")) {
									return { path: Bun.resolveSync(args.path, WEB_ROOT) };
								}
								return undefined;
							});
							b.onLoad({ filter: /.*/, namespace: "att-stub" }, (args) => ({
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
			const html = `<!doctype html><html class="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css">${moduleCssFiles.map((_, i) => `<link rel="stylesheet" href="/mod-${i}.css">`).join("")}<style>html,body,#root{margin:0;padding:0;width:100%;height:100%;overflow:hidden}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;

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
					params?: Record<string, unknown>;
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
				await wait(50);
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
			// 1. BEFORE 1st RESULT: Unified ToolLayout empty geometry on 1440x900, 1920x1080, 1280x720
			// -----------------------------------------------------------------
			for (const [w, h] of [[1440, 900], [1920, 1080], [1280, 720]] as const) {
				await setViewport(w, h);
				const geom = await evalJs<{
					resultsW: number;
					resultsH: number;
					formW: number;
					bodyW: number;
					footerBottom: number;
					overflow: boolean;
					collapsedAttr: string | null;
				}>(`(() => {
					const res = document.querySelector("[data-tool-results]").getBoundingClientRect();
					const form = document.querySelector("[data-tool-form]").getBoundingClientRect();
					const body = document.querySelector("[data-tool-form-body]").getBoundingClientRect();
					const foot = document.querySelector("[data-tool-footer]").getBoundingClientRect();
					const root = document.querySelector("[data-tool-layout]");
					return {
						resultsW: res.width,
						resultsH: res.height,
						formW: form.width,
						bodyW: body.width,
						footerBottom: foot.bottom,
						overflow: root.scrollWidth > root.clientWidth + 1,
						collapsedAttr: root.getAttribute("data-results-collapsed"),
					};
				})()`);
				expect(geom.collapsedAttr).toBe("true");
				expect(geom.resultsW).toBe(0);
				expect(geom.resultsH).toBe(0);
				expect(geom.bodyW).toBeLessThanOrEqual(1025);
				if (w <= 1440) {
					expect(geom.bodyW / w).toBeGreaterThan(0.55);
				} else {
					// On 1920px, centered composer caps cleanly at 64rem (1024px) while form container spans full width
					expect(geom.bodyW).toBeGreaterThanOrEqual(1020);
					expect(geom.formW).toBeGreaterThanOrEqual(1918);
				}
				expect(geom.footerBottom).toBeLessThanOrEqual(h + 1);
				expect(geom.overflow).toBe(false);
			}

			// -----------------------------------------------------------------
			// 2. Single '+' Popover: Timeline <-> Media pool, Search, Empty search, Playhead Frame, Computer Input, Escape Focus Return
			// -----------------------------------------------------------------
			await setViewport(1280, 720);
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(80);
			const timelineState = await evalJs<{
				popoverOpen: boolean;
				hasPlayheadBtn: boolean;
				clipText: string;
				hasRecord: boolean;
				hasComputer: boolean;
			}>(`(() => {
				const pop = document.querySelector("[data-source-picker-popover]");
				const clip = document.querySelector('[data-picker-clip="clip-vid-1"]');
				return {
					popoverOpen: Boolean(pop),
					hasPlayheadBtn: Boolean(document.querySelector("[data-picker-playhead-frame]")),
					clipText: clip?.textContent ?? "",
					hasRecord: Boolean(document.querySelector("[data-picker-record]")),
					hasComputer: Boolean(document.querySelector("[data-picker-computer]")),
				};
			})()`);
			expect(timelineState.popoverOpen).toBe(true);
			expect(timelineState.hasPlayheadBtn).toBe(true);
			expect(timelineState.clipText).toContain("Drone Mountain Trimmed");
			expect(timelineState.clipText).toContain("0:02–0:08 · 6 s");
			expect(timelineState.hasRecord).toBe(true);
			expect(timelineState.hasComputer).toBe(true);

			// Switch to Media pool tab, test search + honest empty search
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(50);
			const mediaSearch = await evalJs<{
				initialCount: number;
				filteredCount: number;
				emptySearchText: string;
				hasTypeFilters: boolean;
			}>(`(async () => {
				const initialCount = document.querySelectorAll("[data-picker-media]").length;
				const hasTypeFilters = Boolean(document.querySelector("[data-picker-type-filters]"));
				const input = document.querySelector("[data-picker-search]");
				const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
				setNativeValue.call(input, "sunset");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				await new Promise(r => setTimeout(r, 40));
				const filteredCount = document.querySelectorAll("[data-picker-media]").length;
				setNativeValue.call(input, "nonexistent-xyz");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				await new Promise(r => setTimeout(r, 40));
				const emptySearchText = document.querySelector("[data-picker-empty-search]")?.textContent ?? "";
				return { initialCount, filteredCount, emptySearchText, hasTypeFilters };
			})()`);
			expect(mediaSearch.initialCount).toBe(4);
			expect(mediaSearch.hasTypeFilters).toBe(true);
			expect(mediaSearch.filteredCount).toBe(1);
			expect(mediaSearch.emptySearchText).toContain("Nothing found for «nonexistent-xyz»");

			// Press Escape: popover closes AND focus returns to the `+` trigger button without clearing draft!
			await pressKey("Escape", "Escape", 27);
			// Radix retains a closed popover during its CSS exit animation. Wait for the
			// observable closed/focus state, not a timing guess that flakes under load.
			const escapeWait = await evalJs(`(async () => {
				const started = performance.now();
				const read = () => {
					const popover = document.querySelector("[data-source-picker-popover]");
					return {
						popoverGone: !popover,
						state: popover?.getAttribute("data-state") ?? null,
						animation: popover ? getComputedStyle(popover).animationDuration : null,
						expanded: document.querySelector("[data-attachment-add]")?.getAttribute("aria-expanded"),
						focusOnAdd: Boolean(document.activeElement?.hasAttribute("data-attachment-add")),
					};
				};
				const initial = read();
				let current = initial;
				while (!(current.popoverGone && current.expanded === "false" && current.focusOnAdd) && performance.now() - started < 1000) {
					await new Promise(requestAnimationFrame);
					current = read();
				}
				return { initial, final: current, elapsed: performance.now() - started };
			})()`);
			console.log("ATT118 Escape bounded state", JSON.stringify(escapeWait));
			const afterEsc = await evalJs<{
				popoverGone: boolean;
				focusOnAdd: boolean;
				promptStillIntact: boolean;
			}>(`({
				popoverGone: !document.querySelector("[data-source-picker-popover]"),
				focusOnAdd: Boolean(document.activeElement?.hasAttribute("data-attachment-add")),
				promptStillIntact: window.__api.getState().prompt === "Golden hour aerial shot",
			})`);
			expect(afterEsc.popoverGone).toBe(true);
			expect(afterEsc.focusOnAdd).toBe(true);
			expect(afterEsc.promptStillIntact).toBe(true);

			// Playhead frame capture adds `{ from: "frame" }` chip with visible frame timestamp cleanly
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector("[data-picker-playhead-frame]").click()`);
			await wait(60);
			const afterFrame = await evalJs<{ count: number; from: string; at: number; roleId: string; timingText: string }>(`(() => {
				const items = window.__api.getState().items;
				return {
					count: items.length,
					from: items[0]?.source?.from ?? "",
					at: items[0]?.source?.at ?? -1,
					roleId: items[0]?.roleId ?? "",
					timingText: document.querySelector("[data-attachment-duration]")?.textContent ?? "",
				};
			})()`);
			// clip-vid-1 starts at 0, trimStart=2s, playhead=3s => at = 2 + 3 = 5.0s!
			expect(afterFrame).toEqual({ count: 1, from: "frame", at: 5, roleId: "ref_image", timingText: "Frame 0:05.0" });

			// Risk #2: Single 2x retimed video clip tested as retimed playhead frame, retimed clip range, AND extracted audio!
			const retimeAndFits = await evalJs<{
				retimedClipTrim: { from: number; length: number } | undefined;
				videoAsAudioRole: string;
				retimedFrameAt: number;
			}>(`(async () => {
				// 1) Pick 2x retimed clip (duration 3s * rate 2 = 6s source length from trimStart 2s)
				document.querySelector("[data-attachment-add]").click();
				await new Promise(r => setTimeout(r, 60));
				document.querySelector('[data-picker-clip="clip-vid-retimed"]').click();
				await new Promise(r => setTimeout(r, 60));
				const retimedClipTrim = window.__api.getState().items.at(-1)?.source?.trim;

				// 2) Switch to Avatar mode (accepts only image + audio): video clip cleanly fills "voice" via fits("audio", "video")!
				window.__api.setMode("avatar");
				await new Promise(r => setTimeout(r, 50));
				const videoAsAudioRole = window.__api.getState().items.find(i => i.source.from === "clip")?.roleId ?? "";

				// 3) Reset back to reference mode & verify controlled remount (panel -> window -> Bring back) preserves items verbatim!
				window.__api.setMode("reference");
				await new Promise(r => setTimeout(r, 50));
				window.__api.remountAttachmentStrip();
				await new Promise(r => setTimeout(r, 50));
				const retimedFrameAt = window.__api.getState().items.find(i => i.source.from === "frame")?.source?.at ?? -1;
				return { retimedClipTrim, videoAsAudioRole, retimedFrameAt };
			})()`);
			expect(retimeAndFits).toEqual({
				retimedClipTrim: { from: 2, length: 6 },
				videoAsAudioRole: "voice",
				retimedFrameAt: 5,
			});

			// Reset to single frame item before batch test
			await evalJs(`window.__api.setItems(window.__api.getState().items.slice(0, 1))`);
			await wait(40);

			// Batch multi-select from Media pool adds 2 items in one pass
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-tab="media"]').click()`);
			await wait(40);
			await evalJs(`
				document.querySelector('[data-picker-check="asset-img-1"]').click();
				document.querySelector('[data-picker-check="asset-vid-1"]').click();
			`);
			await wait(50);
			const batchBtnText = await evalJs<string>(`document.querySelector("[data-picker-add-selected]")?.textContent ?? ""`);
			expect(batchBtnText).toContain("Add selected (2)");
			await evalJs(`document.querySelector("[data-picker-add-selected]").click()`);
			await wait(60);
			const afterBatch = await evalJs<{ count: number; roles: string[] }>(`(() => {
				const items = window.__api.getState().items;
				return { count: items.length, roles: items.map(i => i.roleId) };
			})()`);
			expect(afterBatch).toEqual({ count: 3, roles: ["ref_image", "ref_image", "ref_video"] });

			// Picking timeline clip preserves exact `{ from: "clip", elementId, trim }`
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-clip="clip-vid-1"]').click()`);
			await wait(60);
			const clipItem = await evalJs<{ from: string; elementId: string; trimFrom: number; trimLen: number }>(`(() => {
				const last = window.__api.getState().items.at(-1);
				return {
					from: last.source.from,
					elementId: last.source.elementId,
					trimFrom: last.source.trim?.from ?? -1,
					trimLen: last.source.trim?.length ?? -1,
				};
			})()`);
			expect(clipItem).toEqual({ from: "clip", elementId: "clip-vid-1", trimFrom: 2, trimLen: 6 });

			// Verify "From computer..." triggers the hidden <input type="file"> directly with 0 confirmation dialogs
			const computerClicked = await evalJs<boolean>(`(async () => {
				let clicked = false;
				const inputs = Array.from(document.querySelectorAll("[data-picker-file-input]"));
				const input = inputs.at(-1);
				const orig = input.click.bind(input);
				input.click = () => { clicked = true; };
				document.querySelector("[data-attachment-add]").click();
				await new Promise(r => setTimeout(r, 60));
				document.querySelector("[data-picker-computer]").click();
				await new Promise(r => setTimeout(r, 40));
				input.click = orig;
				return clicked;
			})()`);
			expect(computerClicked).toBe(true);

			// -----------------------------------------------------------------
			// 3. Upward Popover Flip near bottom of short 720x600 window
			// -----------------------------------------------------------------
			await setViewport(720, 600);
			await evalJs(`window.__api.setBottomTriggerMode(true)`);
			await wait(60);
			await evalJs(`(() => {
				const scroller = document.querySelector("[data-tool-scroll]");
				scroller.scrollTop = 0;
			})()`);
			await wait(60);
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(80);
			const upwardPop = await evalJs<{ side: string | null; top: number; bottom: number; height: number }>(`(() => {
				const pop = document.querySelector("[data-source-picker-popover]");
				const r = pop.getBoundingClientRect();
				return { side: pop.getAttribute("data-side"), top: r.top, bottom: r.bottom, height: r.height };
			})()`);
			expect(upwardPop.side).toBe("top");
			expect(upwardPop.top).toBeGreaterThanOrEqual(0);
			expect(upwardPop.bottom).toBeLessThanOrEqual(600);
			expect(upwardPop.height).toBeGreaterThan(80);
			await pressKey("Escape", "Escape", 27);
			await evalJs(`window.__api.setBottomTriggerMode(false)`);
			await wait(50);

			// -----------------------------------------------------------------
			// 4. Drag-and-drop (batch + unsupported), Clipboard Paste, Inline Role Swap, Keyboard Remove (0 asset deletion!), Overflow Collapse
			// -----------------------------------------------------------------
			await setViewport(1280, 720);
			await evalJs(`window.__api.setMode("frames"); window.__api.setItems([]);`);
			await wait(60);

			// Direct drag-and-drop of a 110-char multilingual image file + a second image file -> fills first_frame & last_frame!
			const dropResult = await evalJs<{ count: number; roles: string[]; noOverflow: boolean }>(`(async () => {
				const el = document.querySelector("[data-attachment-composer]");
				const dt = new DataTransfer();
				const longName = "Очень_длинное_название_сцены_2026_кадр_с_высоким_разрешением_ultra_cinematic_portrait_final_v99_backup.png";
				dt.items.add(new File(["imgA"], longName, { type: "image/png" }));
				dt.items.add(new File(["imgB"], "second-frame.webp", { type: "image/webp" }));
				el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
				await new Promise(r => setTimeout(r, 80));
				const s = window.__api.getState();
				const comp = document.querySelector("[data-attachment-composer]");
				return {
					count: s.items.length,
					roles: s.items.map(i => i.roleId),
					noOverflow: comp.scrollWidth <= comp.clientWidth + 1,
				};
			})()`);
			expect(dropResult).toEqual({ count: 2, roles: ["first_frame", "last_frame"], noOverflow: true });

			// Inline role swap on chip: change first item from first_frame -> last_frame swaps cleanly without re-picking!
			const swapResult = await evalJs<{ roles: string[] }>(`(async () => {
				const firstUid = window.__api.getState().items[0].uid;
				const sel = document.querySelector('[data-attachment-role-select="' + firstUid + '"]');
				sel.value = "last_frame";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
				await new Promise(r => setTimeout(r, 50));
				return { roles: window.__api.getState().items.map(i => i.roleId) };
			})()`);
			expect(swapResult.roles).toEqual(["last_frame", "first_frame"]);

			// Drop unsupported .txt file -> shows inline alert WITHOUT wiping existing 2 frames!
			const badDrop = await evalJs<{ count: number; alertText: string }>(`(async () => {
				const el = document.querySelector("[data-attachment-composer]");
				const dt = new DataTransfer();
				dt.items.add(new File(["hello"], "script.txt", { type: "text/plain" }));
				el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
				await new Promise(r => setTimeout(r, 60));
				return {
					count: window.__api.getState().items.length,
					alertText: document.querySelector("[data-attachment-error]")?.textContent ?? "",
				};
			})()`);
			expect(badDrop.count).toBe(2);
			expect(badDrop.alertText).toContain("Unsupported file type");

			// Clipboard paste attaches an image directly without opening '+' menu
			await evalJs(`window.__api.setMode("reference"); window.__api.setItems([]);`);
			await wait(50);
			const pasteCount = await evalJs<number>(`(async () => {
				const el = document.querySelector("[data-attachment-composer]");
				const dt = new DataTransfer();
				dt.items.add(new File(["pasted"], "clipboard-shot.png", { type: "image/png" }));
				const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
				el.dispatchEvent(ev);
				await new Promise(r => setTimeout(r, 80));
				return window.__api.getState().items.length;
			})()`);
			expect(pasteCount).toBe(1);

			// Replace & keyboard Remove: always visible (opacity === 1), keyboard Enter removes ONLY from items (0 Media/Timeline deletions!)
			await evalJs(`
				window.__api.setItems([
					{ uid: "k1", source: { from: "media", id: "asset-img-1" }, roleId: "ref_image", status: "ready" },
					{ uid: "k2", source: { from: "media", id: "asset-img-2" }, roleId: "ref_image", status: "error", errorMessage: "Timeout" },
				]);
			`);
			await wait(60);
			const removeOpacity = await evalJs<string>(`getComputedStyle(document.querySelector('[data-attachment-remove="k1"]')).opacity`);
			expect(Number(removeOpacity)).toBe(1);
			// Click inline Retry on errored chip
			await evalJs(`document.querySelector('[data-attachment-retry="k2"]').click()`);
			// Focus k1 remove button & press Enter via CDP
			await evalJs(`document.querySelector('[data-attachment-remove="k1"]').focus()`);
			await pressKey("Enter", "Enter", 13);
			await wait(60);
			const afterKbRemove = await evalJs<{
				uids: string[];
				assetsCount: number;
				clipsCount: number;
				retried: string[];
			}>(`(() => {
				const s = window.__api.getState();
				return {
					uids: s.items.map(i => i.uid),
					assetsCount: s.editorAssetsCount,
					clipsCount: s.editorClipsCount,
					retried: window.__api.counters.retryUids,
				};
			})()`);
			expect(afterKbRemove).toEqual({ uids: ["k2"], assetsCount: 4, clipsCount: 2, retried: ["k2"] });

			// Replace flow: clicking always-visible Replace opens unified picker and swaps source in-place preserving uid & clearing error
			const afterReplace = await evalJs<{ uid: string; id: string; status: string | undefined }>(`(async () => {
				document.querySelector('[data-attachment-replace="k2"]').click();
				await new Promise(r => setTimeout(r, 60));
				document.querySelector('[data-picker-tab="media"]').click();
				await new Promise(r => setTimeout(r, 40));
				document.querySelector('[data-picker-media="asset-img-1"]').click();
				await new Promise(r => setTimeout(r, 60));
				const item = window.__api.getState().items.find(i => i.uid === "k2");
				return { uid: item?.uid ?? "", id: item?.source?.id ?? "", status: item?.status };
			})()`);
			expect(afterReplace).toEqual({ uid: "k2", id: "asset-img-1", status: "ready" });

			// Overflow collapse: 9 attachments collapse after 6 behind "+3 more" toggle
			await evalJs(`
				window.__api.setItems(Array.from({ length: 9 }, (_, i) => ({
					uid: "ov-" + i,
					source: { from: "media", id: i % 2 === 0 ? "asset-img-1" : "asset-img-2" },
					roleId: "ref_image",
					status: "ready",
				})));
			`);
			await wait(60);
			const collapseCheck = await evalJs<{ collapsedChips: number; expandLabel: string; expandedChips: number }>(`(async () => {
				const collapsedChips = document.querySelectorAll("[data-attachment-chip]").length;
				const expandBtn = document.querySelector("[data-attachment-expand]");
				const expandLabel = expandBtn?.textContent ?? "";
				expandBtn?.click();
				await new Promise(r => setTimeout(r, 50));
				const expandedChips = document.querySelectorAll("[data-attachment-chip]").length;
				return { collapsedChips, expandLabel, expandedChips };
			})()`);
			expect(collapseCheck).toEqual({ collapsedChips: 6, expandLabel: "+3 more", expandedChips: 9 });

			// -----------------------------------------------------------------
			// 5. AFTER 1st RESULT: Resizable Split, Pointer & Keyboard Splitter, Hide/Show Toggle, ZERO Unmounts & Draft Survival!
			// -----------------------------------------------------------------
			await setViewport(1440, 900);
			await evalJs(`
				window.__api.setItems([{ uid: "s1", source: { from: "media", id: "asset-img-1" }, roleId: "ref_image" }]);
				const ta = document.querySelector('[data-point-field="prompt"]');
				window.__savedTa = ta;
				ta.focus();
				ta.setSelectionRange(7, 11);
			`);
			await wait(50);
			const mountsBeforeTake = await evalJs<{ cm: number; cu: number; rm: number; ru: number }>(`({
				cm: window.__api.counters.composerMounts,
				cu: window.__api.counters.composerUnmounts,
				rm: window.__api.counters.resultsMounts,
				ru: window.__api.counters.resultsUnmounts,
			})`);

			// Risk #4 Lifecycle: 0 jobs (empty) -> queued (Cancel visible, 0 GenStage takes) -> failed (Retry visible) -> done -> delete last result (collapses to 0px) — 0 unmounts!
			await evalJs(`window.__api.setTakes([{ id: "q1", name: "Queued Shot", status: "queued" }])`);
			await wait(80);
			const queuedState = await evalJs<{
				splitAttr: string | null;
				cancelVisible: boolean;
				sameTextarea: boolean;
				focused: boolean;
				selStart: number;
				selEnd: number;
				cu: number;
				ru: number;
			}>(`(() => {
				const cancelBtn = document.querySelector('[data-job-cancel="q1"]');
				cancelBtn?.click();
				const ta = document.querySelector('[data-point-field="prompt"]');
				return {
					splitAttr: document.querySelector("[data-tool-layout]").getAttribute("data-tool-split"),
					cancelVisible: Boolean(cancelBtn && cancelBtn.getBoundingClientRect().height > 0),
					sameTextarea: ta === window.__savedTa,
					focused: document.activeElement === window.__savedTa,
					selStart: ta.selectionStart,
					selEnd: ta.selectionEnd,
					cu: window.__api.counters.composerUnmounts,
					ru: window.__api.counters.resultsUnmounts,
				};
			})()`);
			expect(queuedState.splitAttr).toBe("true");
			expect(queuedState.cancelVisible).toBe(true);
			expect(queuedState.sameTextarea).toBe(true);
			expect(queuedState.focused).toBe(true);
			expect(queuedState.selStart).toBe(7);
			expect(queuedState.selEnd).toBe(11);
			expect(queuedState.cu).toBe(mountsBeforeTake.cu);
			expect(queuedState.ru).toBe(mountsBeforeTake.ru);

			await evalJs(`window.__api.setTakes([{ id: "f1", name: "Failed Shot", status: "failed" }])`);
			await wait(80);
			const failedState = await evalJs<{ retryVisible: boolean; retried: string[]; cu: number; ru: number }>(`(() => {
				const retryBtn = document.querySelector('[data-job-retry="f1"]');
				retryBtn?.click();
				return {
					retryVisible: Boolean(retryBtn && retryBtn.getBoundingClientRect().height > 0),
					retried: window.__api.counters.jobRetries,
					cu: window.__api.counters.composerUnmounts,
					ru: window.__api.counters.resultsUnmounts,
				};
			})()`);
			expect(failedState).toEqual({
				retryVisible: true,
				retried: ["f1"],
				cu: mountsBeforeTake.cu,
				ru: mountsBeforeTake.ru,
			});

			// Delete last result -> collapses cleanly back to 0px with 0 unmounts, then transition to done takes!
			await evalJs(`window.__api.setTakes([])`);
			await wait(80);
			const clearedState = await evalJs<{ resultsW: number; collapsed: string | null; cu: number; ru: number }>(`({
				resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
				collapsed: document.querySelector("[data-tool-layout]").getAttribute("data-results-collapsed"),
				cu: window.__api.counters.composerUnmounts,
				ru: window.__api.counters.resultsUnmounts,
			})`);
			expect(clearedState).toEqual({
				resultsW: 0,
				collapsed: "true",
				cu: mountsBeforeTake.cu,
				ru: mountsBeforeTake.ru,
			});

			// Re-focus prompt and test IME composition guard (Risk #7): composing Cmd+Enter MUST NOT submit, normal Cmd+Enter MUST submit!
			const imeGuard = await evalJs<{ afterComposing: number; afterNormal: number }>(`(() => {
				const ta = document.querySelector('[data-point-field="prompt"]');
				ta.focus();
				ta.setSelectionRange(7, 11);
				ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, isComposing: true, bubbles: true, cancelable: true }));
				const afterComposing = window.__api.counters.promptSubmits;
				ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, isComposing: false, bubbles: true, cancelable: true }));
				const afterNormal = window.__api.counters.promptSubmits;
				return { afterComposing, afterNormal };
			})()`);
			expect(imeGuard).toEqual({ afterComposing: 0, afterNormal: 1 });

			// Finished takes arrive -> split appears with ZERO unmounts & cursor/selection preserved!
			await evalJs(`window.__api.setTakes([{ id: "t1", name: "Take 1", status: "done" }, { id: "t2", name: "Take 2", status: "done" }])`);
			await wait(80);
			const splitCheck = await evalJs<{
				splitAttr: string | null;
				sameTextarea: boolean;
				focused: boolean;
				selStart: number;
				selEnd: number;
				formW: number;
				resultsW: number;
				cu: number;
				ru: number;
			}>(`(() => {
				const root = document.querySelector("[data-tool-layout]");
				const ta = document.querySelector('[data-point-field="prompt"]');
				return {
					splitAttr: root.getAttribute("data-tool-split"),
					sameTextarea: ta === window.__savedTa,
					focused: document.activeElement === window.__savedTa,
					selStart: ta.selectionStart,
					selEnd: ta.selectionEnd,
					formW: document.querySelector("[data-tool-form]").getBoundingClientRect().width,
					resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
					cu: window.__api.counters.composerUnmounts,
					ru: window.__api.counters.resultsUnmounts,
				};
			})()`);
			expect(splitCheck.splitAttr).toBe("true");
			expect(splitCheck.sameTextarea).toBe(true);
			expect(splitCheck.focused).toBe(true);
			expect(splitCheck.selStart).toBe(7);
			expect(splitCheck.selEnd).toBe(11);
			expect(splitCheck.formW).toBeGreaterThanOrEqual(360);
			expect(splitCheck.resultsW).toBeGreaterThanOrEqual(320);
			expect(splitCheck.cu).toBe(mountsBeforeTake.cu);
			expect(splitCheck.ru).toBe(mountsBeforeTake.ru);

			// Keyboard ArrowLeft & ArrowRight on role="separator" splitter resizes split cleanly
			const widthBeforeKeys = splitCheck.formW;
			await evalJs(`document.querySelector("[data-tool-splitter]").focus()`);
			await pressKey("ArrowLeft", "ArrowLeft", 37);
			await pressKey("ArrowLeft", "ArrowLeft", 37);
			const widthAfterLeft = await evalJs<number>(`document.querySelector("[data-tool-form]").getBoundingClientRect().width`);
			expect(widthAfterLeft).toBeLessThan(widthBeforeKeys - 20);
			expect(widthAfterLeft).toBeGreaterThanOrEqual(360);

			// Pointer drag on splitter via real CDP mouse events
			const splitterBox = await evalJs<{ cx: number; cy: number }>(`(() => {
				const r = document.querySelector("[data-tool-splitter]").getBoundingClientRect();
				return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
			})()`);
			await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: splitterBox.cx, y: splitterBox.cy, button: "left", clickCount: 1 });
			await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: splitterBox.cx + 120, y: splitterBox.cy, buttons: 1 });
			await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: splitterBox.cx + 120, y: splitterBox.cy, button: "left", clickCount: 1 });
			await wait(60);
			const widthAfterDrag = await evalJs<number>(`document.querySelector("[data-tool-form]").getBoundingClientRect().width`);
			expect(widthAfterDrag).toBeGreaterThan(widthAfterLeft + 80);

			// Hide results -> results take 0px; Show results (2) -> split restored, 0 unmounts!
			await evalJs(`document.querySelector("[data-results-toggle]").click()`);
			await wait(60);
			const hiddenCheck = await evalJs<{ resultsW: number; toggleText: string; sameTa: boolean }>(`({
				resultsW: document.querySelector("[data-tool-results]").getBoundingClientRect().width,
				toggleText: document.querySelector("[data-results-toggle]").textContent ?? "",
				sameTa: document.querySelector('[data-point-field="prompt"]') === window.__savedTa,
			})`);
			expect(hiddenCheck.resultsW).toBe(0);
			expect(hiddenCheck.toggleText).toContain("Show results (2)");
			expect(hiddenCheck.sameTa).toBe(true);

			await evalJs(`document.querySelector("[data-results-toggle]").click()`);
			await wait(60);
			expect(await evalJs<number>(`document.querySelector("[data-tool-results]").getBoundingClientRect().width`)).toBeGreaterThanOrEqual(320);

			// -----------------------------------------------------------------
			// 6. Narrow (720x600) & Docked Narrow (320x600): Single vertical scroll, Sticky Footer CTA, Create/Results Switch + Dark/Light + RU/EN + Reduced Motion
			// -----------------------------------------------------------------
			for (const [w, h, theme, lang, reduced] of [
				[720, 600, "dark", "en", false],
				[320, 600, "light", "ru", true],
			] as const) {
				await evalJs(`window.__api.setTheme(${JSON.stringify(theme)}); window.__api.setLang(${JSON.stringify(lang)}); window.__api.setMotion(${reduced});`);
				await cdp("Emulation.setEmulatedMedia", {
					features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }],
				});
				await setViewport(w, h);

				const narrowCheck = await evalJs<{
					hasSwitch: boolean;
					ctaBottom: number;
					ctaHit: boolean;
					overflow: boolean;
					resultsHiddenOnCreate: boolean;
					sameTaAfterSwitch: boolean;
					draftAfterSwitch: string;
					cu: number;
					ru: number;
					ruLabelOk: boolean;
				}>(`(async () => {
					const root = document.querySelector("[data-tool-layout]");
					const cta = document.querySelector("[data-fixture-cta]");
					const r = cta.getBoundingClientRect();
					const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
					const resultsRectBefore = document.querySelector("[data-tool-results]").getBoundingClientRect();
					const resultsTab = document.querySelector('[data-tool-pane-tab="results"]');
					const ruLabelOk = ${JSON.stringify(lang)} === "ru" ? (resultsTab?.textContent ?? "").includes("Результаты") : (resultsTab?.textContent ?? "").includes("Results");
					resultsTab.click();
					await new Promise(res => setTimeout(res, 60));
					const resultsRectVisible = document.querySelector("[data-tool-results]").getBoundingClientRect();
					document.querySelector('[data-tool-pane-tab="create"]').click();
					await new Promise(res => setTimeout(res, 60));
					const ta = document.querySelector('[data-point-field="prompt"]');
					return {
						hasSwitch: Boolean(document.querySelector("[data-tool-pane-switch]")),
						ctaBottom: r.bottom,
						ctaHit: Boolean(hit?.closest("[data-fixture-cta]")),
						overflow: root.scrollWidth > root.clientWidth + 1,
						resultsHiddenOnCreate: resultsRectBefore.height === 0 && resultsRectVisible.height > 100,
						sameTaAfterSwitch: ta === window.__savedTa,
						draftAfterSwitch: ta.value,
						cu: window.__api.counters.composerUnmounts,
						ru: window.__api.counters.resultsUnmounts,
						ruLabelOk,
					};
				})()`);
				expect(narrowCheck.hasSwitch).toBe(true);
				expect(narrowCheck.ctaBottom).toBeLessThanOrEqual(h + 1);
				expect(narrowCheck.ctaHit).toBe(true);
				expect(narrowCheck.overflow).toBe(false);
				expect(narrowCheck.resultsHiddenOnCreate).toBe(true);
				expect(narrowCheck.sameTaAfterSwitch).toBe(true);
				expect(narrowCheck.draftAfterSwitch).toBe("Golden hour aerial shot");
				expect(narrowCheck.cu).toBe(mountsBeforeTake.cu);
				expect(narrowCheck.ru).toBe(mountsBeforeTake.ru);
				expect(narrowCheck.ruLabelOk).toBe(true);
			}

			// -----------------------------------------------------------------
			// 7. Independent QA Regressions (ALL 8 Findings: P1-1..P1-4, P2-1..P2-4)
			// -----------------------------------------------------------------
			await setViewport(1280, 720);
			await evalJs(`window.__api.setTheme("dark"); window.__api.setLang("en"); window.__api.setMotion(false); window.__api.setTakes([]);`);
			await wait(60);

			// P1-1 + P2-2 + P2-3: Overflow auto-promotion on remove, overflow <select value=""> placeholder swap, stale notice clear on mode switch & reset
			await evalJs(`
				window.__api.setMode("frames");
				window.__api.setItems([
					{ uid: "ov-a", source: { from: "media", id: "asset-img-1" }, roleId: "first_frame", status: "ready" },
					{ uid: "ov-b", source: { from: "media", id: "asset-img-2" }, roleId: "last_frame", status: "ready" },
				]);
			`);
			await wait(50);
			// Switch to single_image (max 1): ov-b becomes overflow (Limit reached (max 1))
			await evalJs(`window.__api.setMode("single_image")`);
			await wait(60);

			// P2-2: Overflow chip renders <select value=""> with disabled "Choose role…" placeholder and selecting "first_frame" swaps it in!
			const p22Check = await evalJs<{
				initialSelectVal: string;
				placeholderText: string;
				afterSwapRoles: Array<{ uid: string; roleId: string; incompat: string | undefined }>;
			}>(`(async () => {
				const sel = document.querySelector('[data-attachment-role-select="ov-b"]');
				const initialSelectVal = sel?.value ?? "MISSING";
				const placeholderText = sel?.options?.[0]?.textContent ?? "";
				sel.value = "first_frame";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
				await new Promise(r => setTimeout(r, 60));
				return {
					initialSelectVal,
					placeholderText,
					afterSwapRoles: window.__api.getState().items.map(i => ({ uid: i.uid, roleId: i.roleId, incompat: i.incompatibleReason })),
				};
			})()`);
			expect(p22Check.initialSelectVal).toBe("");
			expect(p22Check.placeholderText).toBe("Choose role…");
			expect(p22Check.afterSwapRoles).toEqual([
				{ uid: "ov-a", roleId: "first_frame", incompat: "Limit reached (max 1)" },
				{ uid: "ov-b", roleId: "first_frame", incompat: undefined },
			]);

			// P1-1: Removing occupying chip ov-b automatically promotes overflow chip ov-a into first_frame (ready, incompat cleared)!
			await evalJs(`document.querySelector('[data-attachment-remove="ov-b"]').click()`);
			await wait(60);
			const p11Promoted = await evalJs<Array<{ uid: string; roleId: string; incompat: string | undefined }>>(
				`window.__api.getState().items.map(i => ({ uid: i.uid, roleId: i.roleId, incompat: i.incompatibleReason }))`,
			);
			expect(p11Promoted).toEqual([{ uid: "ov-a", roleId: "first_frame", incompat: undefined }]);

			// P2-3: Drop invalid .txt -> error appears -> mode switch clears stale notice; re-trigger error -> external reset clears notice!
			const p23Check = await evalJs<{
				hasNoticeBeforeSwitch: boolean;
				hasNoticeAfterSwitch: boolean;
				hasNoticeBeforeReset: boolean;
				hasNoticeAfterReset: boolean;
			}>(`(async () => {
				const dropTxt = () => {
					const el = document.querySelector("[data-attachment-composer]");
					const dt = new DataTransfer();
					dt.items.add(new File(["bad"], "bad.txt", { type: "text/plain" }));
					el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
				};
				dropTxt();
				await new Promise(r => setTimeout(r, 50));
				const hasNoticeBeforeSwitch = Boolean(document.querySelector("[data-attachment-error]"));
				window.__api.setMode("reference");
				await new Promise(r => setTimeout(r, 50));
				const hasNoticeAfterSwitch = Boolean(document.querySelector("[data-attachment-error]"));
				dropTxt();
				await new Promise(r => setTimeout(r, 50));
				const hasNoticeBeforeReset = Boolean(document.querySelector("[data-attachment-error]"));
				document.querySelector("[data-point-reset]").click();
				await new Promise(r => setTimeout(r, 50));
				const hasNoticeAfterReset = Boolean(document.querySelector("[data-attachment-error]"));
				return { hasNoticeBeforeSwitch, hasNoticeAfterSwitch, hasNoticeBeforeReset, hasNoticeAfterReset };
			})()`);
			expect(p23Check).toEqual({
				hasNoticeBeforeSwitch: true,
				hasNoticeAfterSwitch: false,
				hasNoticeBeforeReset: true,
				hasNoticeAfterReset: false,
			});

			// P1-2: SourcePick variant="compact" renders real thumbnails for local OS image File (0 ObjectURL leaks!),
			// falls back cleanly on broken image bytes, AND renders Timeline frame thumbnail (0 <video> elements!)
			const p12Check = await evalJs<{
				fileHasBlobImg: boolean;
				fileNaturalW: number;
				fileVideoCount: number;
				brokenFallsBackToIcon: boolean;
				frameHasImg: boolean;
				frameTiming: string;
				frameVideoCount: number;
				leakedBlobUrls: number;
			}>(`(async () => {
				let created = 0;
				let revoked = 0;
				const origCreate = URL.createObjectURL;
				const origRevoke = URL.revokeObjectURL;
				URL.createObjectURL = (blob) => { created += 1; return origCreate.call(URL, blob); };
				URL.revokeObjectURL = (url) => { revoked += 1; return origRevoke.call(URL, url); };
				try {
					// Real valid 1x1 PNG bytes so Chromium decodes the blob: thumbnail cleanly!
					const pngBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
					const localFile = new File([pngBytes], "local-photo.png", { type: "image/png" });
					window.__api.setCompactPick(true, { from: "file", file: localFile });
					await new Promise(r => setTimeout(r, 80));
					const wrap = document.querySelector("[data-fixture-compact-pick]");
					const img1 = wrap.querySelector("[data-reference-thumbnail]");
					const fileHasBlobImg = Boolean(img1 && img1.tagName === "IMG" && img1.getAttribute("src")?.startsWith("blob:"));
					const fileNaturalW = img1?.naturalWidth ?? 0;
					const fileVideoCount = wrap.querySelectorAll("video").length;

					// Corrupt bytes trigger onError fallback cleanly (no broken <img> left mounted)
					const brokenFile = new File(["not-a-png"], "corrupt.png", { type: "image/png" });
					window.__api.setCompactPick(true, { from: "file", file: brokenFile });
					await new Promise(r => setTimeout(r, 80));
					const brokenFallsBackToIcon = !wrap.querySelector("[data-reference-thumbnail]");

					window.__api.setCompactPick(true, { from: "frame", mediaId: "asset-vid-1", name: "drone · 3.50s.png", at: 3.5 });
					await new Promise(r => setTimeout(r, 80));
					const img2 = wrap.querySelector("[data-reference-thumbnail]");
					const frameHasImg = Boolean(img2 && img2.tagName === "IMG" && Boolean(img2.getAttribute("src")));
					const frameTiming = wrap.querySelector("[data-source-timing]")?.textContent ?? "";
					const frameVideoCount = wrap.querySelectorAll("video").length;

					window.__api.setCompactPick(false, null);
					await new Promise(r => setTimeout(r, 60));
					return { fileHasBlobImg, fileNaturalW, fileVideoCount, brokenFallsBackToIcon, frameHasImg, frameTiming, frameVideoCount, leakedBlobUrls: created - revoked };
				} finally {
					URL.createObjectURL = origCreate;
					URL.revokeObjectURL = origRevoke;
				}
			})()`);
			expect(p12Check).toEqual({
				fileHasBlobImg: true,
				fileNaturalW: 1,
				fileVideoCount: 0,
				brokenFallsBackToIcon: true,
				frameHasImg: true,
				frameTiming: "Frame 0:03.5",
				frameVideoCount: 0,
				leakedBlobUrls: 0,
			});

			// P1-4: Cut boundary half-open [start, end) picks incoming clip & skips hidden overlay video track!
			await evalJs(`window.__api.setMode("reference"); window.__api.setItems([]); window.__api.setPlayheadSec(6);`);
			await wait(60);
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector("[data-picker-playhead-frame]").click()`);
			await wait(60);
			const p14Frame = await evalJs<{ from: string; at: number }>(`(() => {
				const src = window.__api.getState().items[0]?.source;
				return { from: src?.from ?? "", at: src?.at ?? -1 };
			})()`);
			// At playhead 6s: hidden overlay track (trimStart=9 -> at=15) MUST be skipped; outgoing clip-vid-1 [0,6) MUST be skipped;
			// incoming clip-vid-retimed [6,9) starts at trimStart=2s (relative=0s) => at = 2.0s!
			expect(p14Frame).toEqual({ from: "frame", at: 2 });

			// P1-3: Tablist ArrowRight/ArrowLeft/Home/End move real DOM focus + ArrowDown/Enter picks highlighted item on BOTH Timeline & Media tabs!
			await evalJs(`window.__api.setItems([]); window.__api.setPlayheadSec(3);`);
			await wait(50);
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-tab="timeline"]').focus()`);
			await pressKey("ArrowRight", "ArrowRight", 39);
			const tabAfterRight = await evalJs<string | null>(`document.activeElement?.getAttribute("data-picker-tab")`);
			expect(tabAfterRight).toBe("media");
			await pressKey("Home", "Home", 36);
			expect(await evalJs<string | null>(`document.activeElement?.getAttribute("data-picker-tab")`)).toBe("timeline");
			await pressKey("End", "End", 35);
			expect(await evalJs<string | null>(`document.activeElement?.getAttribute("data-picker-tab")`)).toBe("media");
			await pressKey("ArrowLeft", "ArrowLeft", 37);
			expect(await evalJs<string | null>(`document.activeElement?.getAttribute("data-picker-tab")`)).toBe("timeline");

			// On Timeline tab (focus still on tab button, NOT search input): ArrowDown -> Enter picks clip-vid-1 (index 1, after playhead frame at index 0)!
			await pressKey("ArrowDown", "ArrowDown", 40);
			await pressKey("Enter", "Enter", 13);
			await wait(60);
			expect(await evalJs<string>(`window.__api.getState().items[0]?.source?.elementId ?? ""`)).toBe("clip-vid-1");

			// On Media tab (focus on tab button, NOT search input): ArrowDown -> Enter picks asset-img-2 (index 1)!
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			await evalJs(`document.querySelector('[data-picker-tab="timeline"]').focus()`);
			await pressKey("ArrowRight", "ArrowRight", 39);
			await pressKey("ArrowDown", "ArrowDown", 40);
			await pressKey("Enter", "Enter", 13);
			await wait(60);
			expect(await evalJs<string>(`window.__api.getState().items.at(-1)?.source?.id ?? ""`)).toBe("asset-img-2");

			// P2-1: Mixed computer batch [a.png, b.png, c.mp4] on (1 image + 1 video) fills BOTH image AND video without blind slice(0, 2),
			// and mixed [valid.png, bad.txt] preserves rejection notice!
			await evalJs(`window.__api.setMode("img_plus_vid"); window.__api.setItems([]);`);
			await wait(60);
			const p21Batch = await evalJs<{ roles: string[]; hasLimitNotice: boolean }>(`(async () => {
				const input = Array.from(document.querySelectorAll("[data-picker-file-input]")).at(-1);
				const dt = new DataTransfer();
				dt.items.add(new File(["img1"], "a.png", { type: "image/png" }));
				dt.items.add(new File(["img2"], "b.png", { type: "image/png" }));
				dt.items.add(new File(["vid1"], "c.mp4", { type: "video/mp4" }));
				Object.defineProperty(input, "files", { value: dt.files, configurable: true });
				input.dispatchEvent(new Event("change", { bubbles: true }));
				await new Promise(r => setTimeout(r, 120));
				return {
					roles: window.__api.getState().items.map(i => i.roleId),
					hasLimitNotice: Boolean(document.querySelector("[data-attachment-error]")),
				};
			})()`);
			expect(p21Batch).toEqual({ roles: ["subject", "motion"], hasLimitNotice: true });

			await evalJs(`window.__api.setItems([]);`);
			await wait(50);
			const p21Mixed = await evalJs<{ count: number; noticeText: string }>(`(async () => {
				const input = Array.from(document.querySelectorAll("[data-picker-file-input]")).at(-1);
				const dt = new DataTransfer();
				dt.items.add(new File(["img1"], "valid.png", { type: "image/png" }));
				dt.items.add(new File(["txt"], "bad.txt", { type: "text/plain" }));
				Object.defineProperty(input, "files", { value: dt.files, configurable: true });
				input.dispatchEvent(new Event("change", { bubbles: true }));
				await new Promise(r => setTimeout(r, 120));
				return {
					count: window.__api.getState().items.length,
					noticeText: document.querySelector("[data-attachment-error]")?.textContent ?? "",
				};
			})()`);
			expect(p21Mixed.count).toBe(1);
			expect(p21Mixed.noticeText).toContain("Unsupported file type");

			// P2-4: RU UI localizes duration units ("с", never raw "6s"/"7.5s") and unnamed track.type fallback ("Аудио", never raw "audio")!
			await evalJs(`window.__api.setMode("reference"); window.__api.setLang("ru"); window.__api.setItems([]);`);
			await wait(60);
			await evalJs(`document.querySelector("[data-attachment-add]").click()`);
			await wait(60);
			const p24Ru = await evalJs<{ timelineAudioRow: string; mediaAudioRow: string }>(`(async () => {
				const timelineAudioRow = document.querySelector('[data-picker-clip="clip-aud-1"]')?.textContent ?? "";
				document.querySelector('[data-picker-tab="media"]').click();
				await new Promise(r => setTimeout(r, 50));
				const mediaAudioRow = document.querySelector('[data-picker-media="asset-aud-1"]')?.textContent ?? "";
				return { timelineAudioRow, mediaAudioRow };
			})()`);
			expect(p24Ru.timelineAudioRow).toContain("Аудио");
			expect(p24Ru.timelineAudioRow).not.toContain("audio");
			expect(p24Ru.timelineAudioRow).toContain("с");
			expect(p24Ru.timelineAudioRow).not.toMatch(/\d+s\b/);
			expect(p24Ru.mediaAudioRow).toContain("7.5\u00a0с");
			expect(p24Ru.mediaAudioRow).not.toMatch(/\d+s\b/);
			await pressKey("Escape", "Escape", 27);

			expect(consoleErrors).toEqual([]);
			expect(pageErrors).toEqual([]);
		} finally {
			ws?.close();
			chrome?.kill("SIGTERM");
			server?.stop(true);
			await wait(80);
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	}, 60_000);
});

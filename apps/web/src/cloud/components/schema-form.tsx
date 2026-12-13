"use client";

// The form of a schema-driven Modal or WaveSpeed model (src/wavespeed/schema.ts):
//  - Unified compact AttachmentComposer strip inside PromptComposer (or standalone for noPrompt models)
//  - Dedicated per-row SchemaRows for structured object-array models (bria, krea, pixverse, vidu, kling, qwen-translate)
//  - Compact primary parameter bar (Ratio, Size, Duration, Resolution, Quantity, Sound) + collapsible "More settings"
//  - Model-switch reconciliation that NEVER silently drops or silently sends incompatible attachments
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	ArrowDown01Icon,
	AspectRatioIcon,
	Clock01Icon,
	FullScreenIcon,
	Layers01Icon,
	SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useDraft } from "@/generate/run";
import { useHandover } from "@/generate/handover";
import { useToolMode } from "@/generate/components/tool-layout";
import { useEditor } from "@/editor/use-editor";
import { openFalSettings } from "@/fal/client";
import { usd, usdCents } from "@/fal/models";
import type { VideoMode } from "@/fal/video";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import {
	type WsField,
	type WsGenModel,
	type WsRole,
	wsDefaults,
	wsFromGeneric,
	wsLabel,
	wsProblem,
	wsSizeFor,
	type WsValues,
} from "@/wavespeed/schema";
import { PIXVERSE_V6_REFERENCE, wsRowMedia } from "@/wavespeed/structured-fields";
import { type Kind, type OwnQuote, type PointInput, type PointModel, pointUpload, quotePoint, usePoint } from "../client";
import { generateWords } from "@/owngpu/price";
import { useOwn } from "@/owngpu/components/own-status";
import { AttachmentComposer } from "./attachment-composer";
import {
	type AttachedItem,
	type AttachmentRoleSpec,
	type AttachmentValidation,
	localizeAttachmentMessage,
	makeAttachmentUid,
	type MediaTypeResolver,
	mediaTypeOfSource,
	reconcileAttachmentsForModel,
	roleAcceptsType,
	sourceMetadataOf,
	validateAttachments,
	type ValidateAttachmentsOptions,
} from "./attachment-roles";
import { PromptComposer } from "./generation-actions";
import { Choice, describe, MISSING_REFERENCE, resolveSourceUpload, type Source, type SourceType, sourceKey, sourceSig } from "./source-pick";
import { SchemaRows, type WsRowDraft } from "./schema-rows";

type Start = ReturnType<typeof usePoint.getState>["start"];
type LegacyPickedSource = Source & { referenceKind?: "image" | "video" };

export interface SchemaRun {
	/** Unified AttachmentComposer strip for the active model's media roles (null when none & empty). */
	attachments: ReactNode;
	/** Primary composer zone: PromptComposer (with integrated attachments) + any SchemaRows. */
	primary: ReactNode;
	/** Compact controls zone: primary parameter bar (Ratio/Size/Duration/Resolution/Quantity/Sound) + collapsible More settings. */
	controls: ReactNode;
	/** Legacy slot preserved for backwards-compatible hook probes (structured rows now live inside `primary`). */
	inputs: ReactNode;
	/** Combined primary + controls for direct hook probes and tests. */
	body: ReactNode;
	/** Semantic AttachmentRoleSpec[] derived from this model's active media fields. */
	roles: AttachmentRoleSpec[];
	/** Reconciled attachment list (includes visibly marked incompatible/overflow chips, never silently dropped). */
	items: AttachedItem[];
	/** Attachment validation summary (sendableByRole excludes all incompatible/overflow/missing/error items). */
	validation: AttachmentValidation;
	/** Whether this model's schema accepts a text prompt (controls prompt input & starter suggestions). */
	hasPrompt: boolean;
	/** What is missing or invalid, already localized; null when ready to run. */
	problem: string | null;
	missingReference: boolean;
	/** The price of this run in US dollars; `exact`: it is what will be charged. */
	price: number | null;
	exact: boolean;
	label: string;
	busy: boolean;
	ready: boolean;
	generate: () => void;
	reset: () => void;
}

const SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3"];

const GENERIC_MEDIA_FIELD_NAMES = new Set([
	"image",
	"images",
	"image_url",
	"image_urls",
	"first_frame",
	"start_image",
	"last_frame",
	"last_image",
	"end_image",
	"tail_image",
	"ref_images",
	"reference_images",
	"reference_files",
	"video",
	"videos",
	"video_url",
	"video_urls",
	"ref_videos",
	"reference_videos",
	"audio",
	"audios",
	"audio_url",
	"audio_urls",
	"ref_audios",
	"reference_audios",
]);

/** Categorises main schema dropdown controls so resolution/size (`1k`, `2k`, `1280*720`) never duplicates `Ratio`. */
export function schemaChoiceKind(f: WsField): "ratio" | "size" | "duration" | "resolution" | null {
	if (f.role === "aspect") return "ratio";
	if (f.role === "size") {
		if (!f.options?.length) return "ratio";
		return f.options.every((opt) => /^\d+:\d+$/.test(String(opt).trim())) ? "ratio" : "size";
	}
	if (f.role === "duration") return "duration";
	if (f.role === "resolution") return "resolution";
	return null;
}

export function isQuantityField(f: WsField): boolean {
	return f.name === "num_images" || f.name === "num_outputs" || f.name === "batch_size";
}

const range = (f: WsField): number[] | null =>
	f.min !== undefined && f.max !== undefined && Number.isInteger(f.min) && Number.isInteger(f.max) && f.max - f.min <= 60
		? Array.from({ length: f.max - f.min + 1 }, (_, i) => (f.min as number) + i)
		: null;

/**
 * The inputs a video mode's tab shows: Text is words only; a media input belongs to the tab that names it.
 * A model listed in two tabs shows in each only that tab's inputs; an input the model cannot run without always shows.
 * What a tab hides is not sent.
 */
const TAB_INPUTS: Partial<Record<VideoMode, readonly WsRole[]>> = {
	text: [],
	image: ["image", "lastImage"],
	frames: ["image", "lastImage"],
	reference: ["images", "videos", "audios", "video", "audio", "image"],
	motion: ["image", "video"],
	edit: ["video", "image"],
	avatar: ["image", "audio"],
	extend: ["video"],
};

export function inModeTab(f: WsField, kind: Kind, mode?: VideoMode): boolean {
	if (!f.media || f.required || kind !== "video" || !mode) return true;
	const allowed = TAB_INPUTS[mode];
	return !allowed || allowed.includes(f.role);
}

/** Human-readable semantic role label for a schema media field, preserving model-specific roles (mask, presenter, etc.). */
export function schemaRoleLabel(f: WsField, ws: Pick<WsGenModel, "kind" | "mode">): string {
	if (f.name === "mask_image" || f.name === "mask_url") return "Mask";
	if (f.imageOrVideo) return "Reference";
	if (!GENERIC_MEDIA_FIELD_NAMES.has(f.name)) {
		return wsLabel(f, ws);
	}
	if (f.role === "lastImage") return "Last frame";
	if (f.role === "image") {
		if (ws.kind === "image") return "Source image";
		if (ws.mode === "motion") return "Subject";
		if (ws.mode === "avatar") return "Portrait";
		if (ws.mode === "edit" || ws.mode === "reference") return "Style / Reference";
		return "First frame";
	}
	if (f.role === "images") return "Reference";
	if (f.role === "video") {
		if (ws.mode === "motion") return "Motion reference";
		if (ws.mode === "edit") return "Source video";
		if (ws.mode === "extend") return "Source clip";
		return "Reference clip";
	}
	if (f.role === "videos") return "Reference clip";
	if (f.role === "audio") {
		return ws.mode === "avatar" ? "Voice audio" : "Reference sound";
	}
	if (f.role === "audios") return "Reference sound";
	return wsLabel(f, ws);
}

/**
 * Optional specialized non-generic media fields (masks, backgrounds, presenter/guest slots, product photo, etc.)
 * that must NEVER receive auto-remapped generic photos/audio during model/mode switches (honors schema.ts:417).
 */
export function isOptionalSpecializedField(f: Pick<WsField, "name" | "media" | "required">): boolean {
	return Boolean(f.media) && !f.required && !GENERIC_MEDIA_FIELD_NAMES.has(f.name) && f.name !== "keyframe_images";
}

/** Maps a schema model's active media fields to explicit AttachmentRoleSpec[] preserving exact API field names as `id`. */
export function schemaAttachmentRoles(
	ws: Pick<WsGenModel, "api" | "kind" | "mode" | "fields">,
	showField?: (f: WsField) => boolean,
): AttachmentRoleSpec[] {
	const include = showField ?? ((f: WsField) => ws.api === "wavespeed" || inModeTab(f, ws.kind, ws.mode));
	const active = ws.fields.filter((f) => Boolean(f.media) && include(f));
	// Place generic/required roles before optional specialized roles (e.g. mask_image, background) so batch '+'
	// fills primary/reference roles first (e.g. ideogram-v3-balanced fills reference_images instead of mask_image).
	const ordered = [
		...active.filter((f) => !isOptionalSpecializedField(f)),
		...active.filter((f) => isOptionalSpecializedField(f)),
	];
	return ordered.map((f): AttachmentRoleSpec => {
		const accept: SourceType[] = f.imageOrVideo ? ["image", "video"] : [f.media ?? "image"];
		return {
			id: f.name,
			label: schemaRoleLabel(f, ws),
			accept,
			max: f.many ? (f.maxItems ?? 16) : 1,
			required: f.required,
			requiresExplicitRole: isOptionalSpecializedField(f),
			allowPlayheadFrame: accept.includes("image"),
			allowRecord: accept.includes("audio"),
		};
	});
}

/**
 * Reconciles attachments for `ws` without ever silently deleting any item.
 *  - Optional specialized fields (mask_image, background, presenter_*, etc.) NEVER accept Pass-2 auto-remapped
 *    generic items; they ONLY accept items whose existing `roleId === f.name` (explicitly assigned by the user).
 *  - Enforces mixed `imageOrVideo` per-video caps (e.g. `wan-2.6` max 3 videos, max 5 total).
 */
export function reconcileSchemaAttachments(
	items: readonly AttachedItem[],
	ws: Pick<WsGenModel, "fields">,
	roles: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
): AttachedItem[] {
	const optionalSpecializedIds = new Set(
		ws.fields.filter((f) => isOptionalSpecializedField(f)).map((f) => f.name),
	);
	const specById = new Map(roles.map((r) => [r.id, r]));

	let base: AttachedItem[];
	if (optionalSpecializedIds.size === 0) {
		base = reconcileAttachmentsForModel(items, roles, resolveType);
	} else {
		const autoRoles = roles.filter((r) => !optionalSpecializedIds.has(r.id));
		const explicitIndices = new Set<number>();
		const explicitUsed = new Map<string, number>();
		const explicitSettled = new Map<number, AttachedItem>();

		for (let i = 0; i < items.length; i++) {
			const item = items[i];
			if (!optionalSpecializedIds.has(item.roleId)) continue;
			const spec = specById.get(item.roleId);
			if (!spec) continue;
			explicitIndices.add(i);
			const type = resolveType(item.source);
			if (!type || item.status === "missing") {
				explicitSettled.set(i, item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item);
				continue;
			}
			if (!roleAcceptsType(spec, type)) {
				explicitSettled.set(i, { ...item, incompatibleReason: "Not used by this model" });
				continue;
			}
			const count = explicitUsed.get(spec.id) ?? 0;
			if (count < spec.max) {
				explicitUsed.set(spec.id, count + 1);
				explicitSettled.set(i, item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item);
			} else {
				explicitSettled.set(i, { ...item, incompatibleReason: `Limit reached (max ${spec.max})` });
			}
		}

		const remaining: AttachedItem[] = [];
		const remainingIdx: number[] = [];
		for (let i = 0; i < items.length; i++) {
			if (!explicitIndices.has(i)) {
				remaining.push(items[i]);
				remainingIdx.push(i);
			}
		}
		const reconciledRemaining = reconcileAttachmentsForModel(remaining, autoRoles, resolveType);
		base = new Array<AttachedItem>(items.length);
		for (const [idx, settled] of explicitSettled) base[idx] = settled;
		for (let j = 0; j < remainingIdx.length; j++) base[remainingIdx[j]] = reconciledRemaining[j];
	}

	const mixedLimits = new Map<string, { maxTotal: number; maxVideos: number }>();
	for (const f of ws.fields) {
		if (f.imageOrVideo && f.maxVideoItems != null) {
			mixedLimits.set(f.name, { maxTotal: f.many ? (f.maxItems ?? 16) : 1, maxVideos: f.maxVideoItems });
		}
	}
	if (mixedLimits.size === 0) return base;

	const usedTotal = new Map<string, number>();
	const usedVideos = new Map<string, number>();
	return base.map((item) => {
		const rule = mixedLimits.get(item.roleId);
		if (!rule || item.status === "missing") return item;
		const type = resolveType(item.source);
		if (type !== "image" && type !== "video") return item;
		if (item.incompatibleReason && !item.incompatibleReason.startsWith("Limit reached")) return item;
		const total = usedTotal.get(item.roleId) ?? 0;
		if (type === "video") {
			const vids = usedVideos.get(item.roleId) ?? 0;
			if (vids >= rule.maxVideos) {
				return { ...item, incompatibleReason: `Limit reached (max ${rule.maxVideos})` };
			}
			if (total >= rule.maxTotal) {
				return { ...item, incompatibleReason: `Limit reached (max ${rule.maxTotal})` };
			}
			usedVideos.set(item.roleId, vids + 1);
			usedTotal.set(item.roleId, total + 1);
			return item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item;
		}
		if (total >= rule.maxTotal) {
			return { ...item, incompatibleReason: `Limit reached (max ${rule.maxTotal})` };
		}
		usedTotal.set(item.roleId, total + 1);
		return item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item;
	});
}

/** Validates reconciled schema attachments, returning sendableByRole guaranteed free of incompatible/overflow/missing items. */
export function validateSchemaAttachments(
	items: readonly AttachedItem[],
	ws: Pick<WsGenModel, "fields">,
	roles: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
	opts?: ValidateAttachmentsOptions,
): { reconciled: AttachedItem[]; validation: AttachmentValidation } {
	const reconciled = reconcileSchemaAttachments(items, ws, roles, resolveType);
	const validation = validateAttachments(reconciled, roles, resolveType, opts);
	return { reconciled, validation };
}

/** Converts legacy `ws.<kind>.files` drafts (pre-unified composer) cleanly into AttachedItem[] once. */
function migrateLegacyFiles(legacy: Record<string, LegacyPickedSource[]>): AttachedItem[] {
	const out: AttachedItem[] = [];
	for (const [roleId, list] of Object.entries(legacy)) {
		if (!Array.isArray(list)) continue;
		for (const raw of list) {
			if (!raw) continue;
			const { referenceKind: _legacyKind, ...source } = raw;
			out.push({
				uid: makeAttachmentUid(),
				source: source as Source,
				roleId,
				status: "ready",
			});
		}
	}
	return out;
}

/** The row of the list as the model the schema helpers read. */
export const asModel = (m: PointModel, kind: Kind, mode?: VideoMode): WsGenModel => ({
	id: m.id,
	api: m.api === "wavespeed" ? "wavespeed" : "modal",
	kind: kind === "image" ? "image" : "video",
	type: "",
	mode: m.mode ?? mode,
	title: m.title,
	maker: m.maker ?? "",
	note: m.note ?? "",
	usd: m.usd ?? 0,
	unit: m.unit ?? "run",
	fields: m.fields ?? [],
	spicy: !!m.spicy,
});

/**
 * A schema-driven model's form. `model`: the picked row when it has schema `fields`, else undefined and returns null.
 * Prompt, attachments, settings, and structured rows live in project-scoped `useDraft` so switching models, modes,
 * panels, windows, or projects never drops user work.
 */
export function useSchemaRun(
	model: PointModel | undefined,
	o: {
		kind: Kind;
		mode?: VideoMode;
		prompt: string;
		setPrompt: (v: string) => void;
		placeholder: string;
		portrait: boolean;
		onStart: Start;
	},
): SchemaRun | null {
	const t = useT();
	const editor = useEditor();
	// What the user set, by the schema's names: kept when another model has the same input.
	const [set, setSet] = useDraft<WsValues>(`ws.${o.kind}.set`, {});
	const [legacyFiles, setLegacyFiles] = useDraft<Record<string, LegacyPickedSource[]>>(`ws.${o.kind}.files`, {});
	const [storedAttachments, setStoredAttachments] = useDraft<AttachedItem[]>(`ws.${o.kind}.attachments`, []);
	const [structured, setStructured] = useDraft<Record<string, WsRowDraft[]>>(`ws.${o.kind}.${model?.id ?? ""}.rows`, {});
	const [more, setMore] = useDraft(`ws.${o.kind}.more`, false);
	const roomy = useToolMode() !== "narrow";
	const [busy, setBusy] = useState(false);
	const [quote, setQuote] = useState<{ key: string; cost: number; exact: boolean; own?: OwnQuote; account?: string } | null>(null);
	const [quoteError, setQuoteError] = useState<{ key: string; message: string } | null>(null);
	const running = useRef(false);
	const lastStart = useRef(0);
	const lastSig = useRef("");
	const uploaded = useRef(new Map<string, { id: string; seconds?: number }>());

	// Subscribe to media & timeline changes so replacement/deletion immediately updates type/metadata validation.
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);

	const ws = useMemo(() => (model?.fields?.length ? asModel(model, o.kind, o.mode) : null), [model, o.kind, o.mode]);
	const showField = useCallback(
		(f: WsField) => ws?.api === "wavespeed" || inModeTab(f, o.kind, o.mode),
		[ws?.api, o.kind, o.mode],
	);

	// Seamless one-time view of any pre-redesign persisted `ws.<kind>.files` draft.
	const rawAttachments = useMemo(() => {
		if (storedAttachments.length > 0) return storedAttachments;
		if (Object.keys(legacyFiles).length === 0) return storedAttachments;
		return migrateLegacyFiles(legacyFiles);
	}, [storedAttachments, legacyFiles]);

	const handleAttachmentsChange = useCallback(
		(next: AttachedItem[]) => {
			// Strip transient model-specific incompatibleReason before persisting; reconciliation recomputes it cleanly per model.
			const cleaned = next.map(({ incompatibleReason: _reason, ...rest }) => rest);
			setStoredAttachments(cleaned);
			if (Object.keys(legacyFiles).length > 0) setLegacyFiles({});
		},
		[legacyFiles, setLegacyFiles, setStoredAttachments],
	);

	// Handover (generate/handover.ts) maps incoming pictures/clips/sounds directly into this model's semantic role IDs.
	const activeProject = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const handed = useHandover((h) => (h.schema?.projectId === activeProject ? h.schema : null));
	// biome-ignore lint/correctness/useExhaustiveDependencies: when the model of the handed tab is known
	useEffect(() => {
		if (!handed || !ws || o.kind !== "video" || o.mode !== handed.mode) return;
		useHandover.setState({ schema: null });
		const media = (id: string): Source => {
			const range = handed.clipRanges?.[id];
			return { from: "media", id, ...(range && { trim: { from: range.from, length: range.to - range.from } }) };
		};
		const lastFrame = handed.mode === "frames" ? handed.pictures[1] : undefined;
		const { media: fields } = wsFromGeneric(ws, {
			image_asset_ids: lastFrame ? handed.pictures.slice(0, 1) : handed.pictures,
			end_image_asset_ids: lastFrame ? [lastFrame] : [],
			video_asset_ids: handed.clips,
			audio_asset_ids: handed.sounds,
		});
		const nextItems: AttachedItem[] = [];
		for (const f of ws.fields) {
			if (!f.media || !showField(f) || !fields[f.name]?.length) continue;
			for (const id of fields[f.name]) {
				nextItems.push({ uid: makeAttachmentUid(), source: media(id), roleId: f.name, status: "ready" });
			}
		}
		const used = new Set(Object.values(fields).flat());
		const omitted = [...handed.pictures, ...handed.clips, ...(handed.sounds ?? [])].filter((id) => !used.has(id));
		if (omitted.length) toast(t("{n} selected files do not fit this model.", { n: omitted.length }));
		setStoredAttachments(nextItems);
		if (Object.keys(legacyFiles).length > 0) setLegacyFiles({});
	}, [handed?.at, ws?.id, o.mode]);

	const resolveType = useCallback(
		(source: Source) => mediaTypeOfSource(source, assets, tracks),
		[assets, tracks],
	);
	const resolveMeta = useCallback((source: Source) => sourceMetadataOf(source, assets), [assets]);

	const roles = useMemo(() => (ws ? schemaAttachmentRoles(ws, showField) : []), [ws, showField]);
	const { reconciled: reconciledItems, validation } = useMemo(() => {
		if (!ws) {
			return {
				reconciled: [] as AttachedItem[],
				validation: {
					sendableByRole: {},
					itemIssues: {},
					missingRequiredRoles: [],
					canSend: true,
					blockingReason: null,
				} as AttachmentValidation,
			};
		}
		return validateSchemaAttachments(rawAttachments, ws, roles, resolveType, { getMetadata: resolveMeta });
	}, [rawAttachments, ws, roles, resolveType, resolveMeta]);

	const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
	const promptField = ws?.fields.find((f) => f.role === "prompt");

	// The values sent: model defaults, then user values that fit this model.
	const values: WsValues = {};
	const have: Record<string, number> = {};
	const nestedSources: Array<{ slot: string; source: Source }> = [];
	let seconds: { video?: number; audio?: number } = {};
	let missingReference = reconciledItems.some(
		(item) => roleById.has(item.roleId) && (item.status === "missing" || resolveType(item.source) === null),
	);

	const uploadTypeOf = (f: WsField, source: Source): SourceType => {
		if (!f.imageOrVideo) return f.media ?? "image";
		const resolved = resolveType(source);
		return resolved === "video" ? "video" : "image";
	};

	if (ws) {
		Object.assign(values, wsDefaults(ws, o.portrait));
		for (const f of ws.fields) {
			if (f.rows) {
				const rows = structured[f.name] ?? [];
				values[f.name] = rows.map((row) => row.values);
				for (const [index, row] of rows.entries()) {
					for (const member of f.rows.members) {
						if (member.type !== "image") continue;
						const source = row.sources[member.name];
						if (!source) continue;
						const slot = wsRowMedia(f.name, index, member.name);
						nestedSources.push({ slot, source });
						if (describe(editor, source, "image")) have[slot] = 1;
						else missingReference = true;
					}
				}
				continue;
			}
			if (f.media) {
				if (!showField(f)) continue;
				const sendable = validation.sendableByRole[f.name] ?? [];
				have[f.name] = sendable.length;
				for (const item of sendable) {
					const uploadType = uploadTypeOf(f, item.source);
					const details = describe(editor, item.source, uploadType);
					if (details && uploadType !== "image" && details.seconds !== undefined && seconds[uploadType] === undefined) {
						seconds[uploadType] = details.seconds;
					}
				}
				continue;
			}
			const v = set[f.name];
			if (v === undefined || v === "") continue;
			if (f.options?.length && f.type !== "array" && !f.options.map(String).includes(String(v))) continue;
			values[f.name] = v;
		}
		if (promptField) values[promptField.name] = o.prompt.trim();
		if (ws.id === PIXVERSE_V6_REFERENCE && have.videos > 0) values.duration = 0;
	}

	const schemaProblem = ws ? wsProblem(ws, values, have) : null;
	const localizedAttachmentBlocker = !validation.canSend && validation.blockingReason
		? localizeAttachmentMessage(validation.blockingReason, t)
		: null;
	const problemMessage = missingReference
		? t(MISSING_REFERENCE)
		: localizedAttachmentBlocker
			? localizedAttachmentBlocker
			: schemaProblem
				? t(
						schemaProblem.text,
						schemaProblem.vars
							? Object.fromEntries(
									Object.entries(schemaProblem.vars).map(([k, v]) => [
										k,
										typeof v === "string" && (k === "group" || k === "field") ? t(v) : v,
									]),
								)
							: undefined,
					)
				: null;

	const request = (media?: Record<string, string[]>): PointInput => {
		const { [promptField?.name ?? ""]: _prompt, ...fields } = values;
		return {
			kind: o.kind,
			backend: ws?.api,
			model: ws?.id ?? "",
			prompt: promptField ? o.prompt.trim() : "",
			...(o.kind === "video" && ws?.mode ? { mode: ws.mode } : {}),
			fields,
			...(media ? { media } : { media_counts: have }),
			...(seconds.video !== undefined ? { reference_video_duration_seconds: seconds.video } : {}),
			...(seconds.audio !== undefined ? { reference_audio_duration_seconds: seconds.audio } : {}),
		};
	};

	const priced = ws && !problemMessage ? request() : null;
	const waveAccount = usePoint((state) => (state.status?.backend === "wavespeed" ? state.status.account : undefined));
	const sendableSigs = ws
		? ws.fields
				.filter((f) => f.media && showField(f))
				.flatMap((f) => [f.name, ...(validation.sendableByRole[f.name] ?? []).map((item) => sourceSig(item.source))])
		: [];
	const key = priced
		? JSON.stringify([
				priced,
				priced.backend === "wavespeed" ? waveAccount : undefined,
				nestedSources.map(({ slot, source }) => [slot, sourceSig(source)]),
				sendableSigs,
			])
		: "";

	const ownWarm = useOwn((s) => !!s.status && ["ready", "idle", "busy"].includes(s.status.machine.state));
	// biome-ignore lint/correctness/useExhaustiveDependencies: key is the request itself (JSON)
	useEffect(() => {
		if (!priced) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			quotePoint({ ...priced, live: priced.backend === "modal" ? false : undefined }, priced.backend === "wavespeed", controller.signal)
				.then((r) => {
					if (controller.signal.aborted) return;
					setQuote((current) => (current?.key === key && current.account === r.account && current.exact && !r.exact ? current : { key, ...r }));
					setQuoteError(null);
				})
				.catch((error) => {
					if (!controller.signal.aborted) setQuoteError({ key, message: (error as Error).message });
				});
		}, 600);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [key, ownWarm]);

	const shown = quote && quote.key === key ? quote : null;

	if (!ws) return null;

	const change = (name: string, v: unknown) => setSet((cur) => ({ ...cur, [name]: v }));

	const send = async (s: Source, type: SourceType) => {
		const cacheKey = `${type}|${sourceKey(s)}`;
		const hit = uploaded.current.get(cacheKey);
		if (hit) return hit;
		const { file, trim } = await resolveSourceUpload(editor, s, t(MISSING_REFERENCE));
		const sent = await pointUpload(file, type, trim);
		uploaded.current.set(cacheKey, sent);
		return sent;
	};

	const generate = async () => {
		const sig = JSON.stringify([ws.id, values, nestedSources.map(({ slot, source }) => [slot, sourceSig(source)]), sendableSigs]);
		if (
			running.current ||
			problemMessage ||
			(ws.api === "wavespeed" && !shown?.account) ||
			(sig === lastSig.current && Date.now() - lastStart.current < 1000)
		) {
			return;
		}
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		running.current = true;
		lastStart.current = Date.now();
		lastSig.current = sig;
		setBusy(true);
		try {
			const media: Record<string, string[]> = {};
			let still: { trackId: string; elementId: string } | undefined;
			for (const f of ws.fields) {
				if (!f.media || !showField(f)) continue;
				// Strictly iterate sendableByRole — incompatible, overflow, and missing items are NEVER sent!
				const list = validation.sendableByRole[f.name] ?? [];
				if (!list.length) continue;
				media[f.name] = [];
				for (const item of list) {
					const uploadType = uploadTypeOf(f, item.source);
					const sent = await send(item.source, uploadType);
					media[f.name].push(sent.id);
					if (sent.seconds !== undefined && uploadType !== "image") {
						seconds = { ...seconds, [uploadType]: seconds[uploadType] ?? sent.seconds };
					}
				}
				const first = list[0]?.source;
				if (f.role === "image" && o.kind === "video" && first?.from === "clip" && first.type === "image" && first.trackId) {
					still = { trackId: first.trackId, elementId: first.elementId };
				}
			}
			for (const { slot, source } of nestedSources) {
				const sent = await send(source, "image");
				media[slot] = [sent.id];
			}
			if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
			const submission = request(media);
			if (ws.api === "wavespeed" && shown && !shown.exact) {
				const exactQuote = await quotePoint(submission, true);
				if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
				if (exactQuote.account !== shown.account) {
					setQuote({ key, ...exactQuote });
					setQuoteError({ key, message: t("The generation account changed. Check the price and run again.") });
					return;
				}
				if (exactQuote.cost > shown.cost + 1e-9) {
					setQuote({ key, ...exactQuote });
					setQuoteError({ key, message: t("The price changed after checking the references. Confirm the new price to generate.") });
					return;
				}
			}
			await o.onStart(submission, {
				projectId,
				sceneId,
				...(still && { replaces: still }),
				...(ws.api === "wavespeed" && shown && { allowed: shown.cost, approvalAccount: shown.account }),
			});
		} catch (e) {
			if ((e as Error).name === "AbortError") return;
			const message = (e as Error).message;
			if (/key/i.test(message)) toast.error(message, { action: { label: t("Settings"), onClick: openFalSettings } });
			else toast.error(message);
		} finally {
			running.current = false;
			setBusy(false);
		}
	};

	// ── Non-media parameter grouping ──
	const name = (f: WsField) => t(wsLabel(f, ws));
	const structuredFields = ws.fields.filter((f) => Boolean(f.rows));
	const main = ws.fields.filter(
		(f) =>
			!f.media &&
			!f.rows &&
			(f.role === "aspect" || f.role === "size" || f.role === "duration" || f.role === "resolution" || isQuantityField(f)),
	);
	const sound = ws.fields.filter(
		(f) => !f.media && !f.rows && (f.role === "sound" || (f.type === "boolean" && f.name === "keep_original_sound")),
	);
	const rest = ws.fields.filter(
		(f) => !f.media && !f.rows && !main.includes(f) && !sound.includes(f) && f.role !== "prompt",
	);
	const needed = rest.filter((f) => f.required && f.default === undefined && f.role === "option");
	const extra = rest.filter((f) => !needed.includes(f));
	const modifiedExtraCount = extra.filter((f) => {
		const v = set[f.name];
		if (v === undefined || v === "") return false;
		if (Array.isArray(v)) return v.length > 0;
		return v !== f.default;
	}).length;

	const choice = (f: WsField, labeled = false) => {
		if (f.role === "duration" && ws.id === PIXVERSE_V6_REFERENCE && have.videos > 0) {
			return (
				<span
					key={f.name}
					className="border-border/70 bg-background/60 text-muted-foreground inline-flex items-center rounded-lg border px-2.5 py-1.5 text-xs"
					data-ws-fixed-duration
				>
					{t("Duration follows the reference clips")}
				</span>
			);
		}
		const choiceKind = labeled ? schemaChoiceKind(f) : null;
		const isQty = labeled && isQuantityField(f);
		const icon =
			choiceKind === "ratio"
				? AspectRatioIcon
				: choiceKind === "duration"
					? Clock01Icon
					: choiceKind === "size" || choiceKind === "resolution"
						? FullScreenIcon
						: isQty
							? Layers01Icon
							: undefined;
		const caption =
			choiceKind === "ratio"
				? t("Ratio")
				: choiceKind === "size"
					? t("Size")
					: choiceKind === "duration"
						? t("Length")
						: choiceKind === "resolution"
							? t("Quality")
							: isQty
								? t("Quantity")
								: undefined;
		if (f.role === "size" && !f.options?.length) {
			const cur = SHAPES.find((s) => wsSizeFor(f, s) === values[f.name]) ?? "";
			return (
				<Choice
					key={f.name}
					field={f.name}
					title={t("Frame shape")}
					icon={icon}
					caption={caption}
					value={cur}
					options={SHAPES}
					onChange={(v) => change(f.name, wsSizeFor(f, v))}
				/>
			);
		}
		const options = f.options?.map(String) ?? range(f)?.map(String);
		if (!options?.length) return null;
		const numeric = f.type === "integer" || f.type === "number";
		return (
			<Choice
				key={f.name}
				field={f.name}
				title={name(f)}
				icon={icon}
				caption={caption}
				value={String(values[f.name] ?? "")}
				options={options}
				label={
					f.role === "duration"
						? (v) => t("{s} s", { s: v })
						: f.role === "aspect"
							? (v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v)
							: undefined
				}
				onChange={(v) => change(f.name, numeric ? Number(v) : v)}
			/>
		);
	};

	const control = (f: WsField): ReactNode => {
		if (f.rows) {
			return (
				<SchemaRows
					key={f.name}
					field={f.name}
					spec={f.rows}
					rows={structured[f.name] ?? []}
					onChange={(rows) => setStructured((current) => ({ ...current, [f.name]: rows }))}
				/>
			);
		}
		if (f.type === "boolean") {
			const id = `ws-${f.name}`;
			const checked = values[f.name] === true;
			return (
				<label
					key={f.name}
					htmlFor={id}
					className={cn(
						"flex min-w-0 flex-1 basis-36 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
						checked
							? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground"
							: "border-border/70 bg-background/60 text-foreground/90 hover:border-[var(--gz-ai-border)] hover:bg-accent/50",
					)}
				>
					<span className="min-w-0 truncate">{name(f)}</span>
					<Switch id={id} checked={checked} onCheckedChange={(v) => change(f.name, v)} data-ws-field={f.name} data-video-field={f.name} />
				</label>
			);
		}
		if (f.role === "loras") {
			const rows = (Array.isArray(set[f.name]) ? (set[f.name] as Array<{ path: string; scale: number | string }>) : []).slice(0, f.maxItems ?? 3);
			const shownRows = rows.length < (f.maxItems ?? 3) ? [...rows, { path: "", scale: 1 }] : rows;
			return (
				<div key={f.name} className="flex flex-col gap-1.5" data-ws-field={f.name}>
					{shownRows.map((row, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
						<div key={i} className="flex gap-1.5">
							<Input
								value={row.path}
								placeholder={`${name(f)}: ${t("link or name")}`}
								className="border-border/80 bg-background/80 h-8 min-w-0 flex-1 rounded-lg text-xs"
								onChange={(e) =>
									change(
										f.name,
										[...rows.slice(0, i), { ...row, path: e.target.value }, ...rows.slice(i + 1)].filter((r) => r.path.trim() || r === rows[i]),
									)
								}
							/>
							<Input
								value={String(row.scale)}
								inputMode="decimal"
								title={t("Strength")}
								className="border-border/80 bg-background/80 h-8 w-14 rounded-lg text-xs"
								onChange={(e) =>
									change(
										f.name,
										[...rows.slice(0, i), { ...row, scale: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") }, ...rows.slice(i + 1)],
									)
								}
							/>
						</div>
					))}
				</div>
			);
		}
		if (f.options?.length || (f.role !== "seed" && (f.type === "integer" || f.type === "number") && range(f))) {
			return (
				<span key={f.name} className="flex min-w-0 items-center justify-between gap-2 text-xs">
					<span className="text-muted-foreground min-w-0 flex-1 truncate font-medium">{name(f)}</span>
					{choice(f, false)}
				</span>
			);
		}
		const numeric = f.type === "integer" || f.type === "number";
		return (
			<Input
				key={f.name}
				value={String(set[f.name] ?? (f.role === "seed" || f.role === "negative" ? "" : (values[f.name] ?? "")))}
				onChange={(e) => change(f.name, numeric ? e.target.value.replace(",", ".").replace(/[^\d.-]/g, "") : e.target.value)}
				inputMode={numeric ? "decimal" : undefined}
				placeholder={
					f.role === "seed" || f.role === "negative"
						? name(f)
						: `${name(f)}${f.min !== undefined && f.max !== undefined ? ` · ${f.min}–${f.max}` : ""}`
				}
				className="border-border/80 bg-background/80 h-8 rounded-lg text-xs"
				data-ws-field={f.name}
				data-video-field={f.role === "seed" ? "seed" : f.role === "negative" ? "negative" : f.name}
			/>
		);
	};

	const showAttachmentStrip = roles.length > 0 || reconciledItems.length > 0;
	const attachmentsNode = showAttachmentStrip ? (
		<AttachmentComposer
			roles={roles}
			items={reconciledItems}
			onChange={handleAttachmentsChange}
			disabled={busy}
			collapseAfter={6}
		/>
	) : null;

	const ready = !problemMessage && (ws.api !== "wavespeed" || !!shown?.account);

	const primary = (
		<div className="flex min-w-0 flex-col gap-2.5" data-schema-primary="">
			{promptField ? (
				<PromptComposer
					kind={o.kind === "image" ? "image" : "video"}
					value={o.prompt}
					onChange={o.setPrompt}
					placeholder={t(o.placeholder)}
					maxLength={5000}
					roomy={roomy}
					fieldName={promptField.name}
					videoField={o.kind === "video"}
					attachments={attachmentsNode}
					onSubmit={ready && !busy ? () => void generate() : undefined}
				/>
			) : (
				attachmentsNode && (
					<div
						className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] flex min-w-0 flex-col gap-2 rounded-xl border p-3 shadow-2xs"
						data-media-only-attachments=""
						data-prompt-attachments=""
					>
						<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
						{attachmentsNode}
					</div>
				)
			)}
			{structuredFields.length > 0 && (
				<div className="flex min-w-0 flex-col gap-2.5" data-studio-section="structured-inputs">
					{structuredFields.map(control)}
				</div>
			)}
		</div>
	);

	const hasOutputSettings = main.length > 0 || sound.length > 0 || needed.length > 0;
	const controls = (
		<div className="flex min-w-0 flex-col gap-2.5" data-schema-controls="">
			{hasOutputSettings && (
				<div className="flex min-w-0 flex-col gap-2" data-studio-section="settings" data-primary-params="">
					{needed.map(control)}
					{main.length > 0 && <div className="flex flex-wrap gap-1.5">{main.map((f) => choice(f, true))}</div>}
					{sound.length > 0 && <div className="flex flex-wrap items-center gap-1.5">{sound.map(control)}</div>}
				</div>
			)}
			{extra.length > 0 && (
				<div className="flex min-w-0 flex-col gap-2">
					<button
						type="button"
						aria-expanded={more}
						className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))]/70 text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent/60 hover:text-foreground inline-flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
						onClick={() => setMore((v) => !v)}
						data-video-more
						data-ws-more
					>
						<span className="flex min-w-0 items-center gap-1.5">
							<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5 shrink-0" />
							<span className="truncate">{t(more ? "Fewer settings" : "More settings")}</span>
							{modifiedExtraCount > 0 && (
								<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
									{modifiedExtraCount}
								</span>
							)}
						</span>
						<HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none", more && "rotate-180")} />
					</button>
					{more && (
						<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/55 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5" data-ws-advanced="">
							{extra.map(control)}
						</div>
					)}
				</div>
			)}
		</div>
	);

	const body = (
		<>
			{primary}
			{controls}
		</>
	);

	const price = shown?.cost ?? null;
	const exact = !!shown?.exact;
	const ownWords = model?.api === "own" && shown?.own && price !== null && price > 0 ? generateWords(usd(price), shown.own) : null;
	const label = ownWords
		? t(ownWords.text, ownWords.vars)
		: price === null || !(price > 0)
			? t("Generate")
			: exact
				? t("Generate · {price}", { price: usd(price) })
				: t(ws.api === "modal" ? "Generate · ≈ {price}" : "Generate · from {price}", { price: usd(price) });
	const failure = quoteError?.key === key ? quoteError.message : null;
	const reset = () => {
		setSet({});
		setStoredAttachments([]);
		setLegacyFiles({});
		setStructured({});
		setMore(false);
		setQuote(null);
		setQuoteError(null);
	};

	return {
		attachments: attachmentsNode,
		primary,
		controls,
		inputs: null,
		body,
		roles,
		items: reconciledItems,
		validation,
		hasPrompt: Boolean(promptField),
		problem: problemMessage ?? (failure ? t(failure) : null),
		missingReference,
		price,
		exact,
		label,
		busy,
		ready,
		generate: () => void generate(),
		reset,
	};
}

/** Legacy provider balances, retained for API compatibility; Modal returns no third-party balances. */
export function BalanceLine() {
	const balances = usePoint((s) => s.status?.balances);
	const parts = [
		balances?.wavespeed != null ? `WaveSpeed ${usdCents(balances.wavespeed)}` : "",
		balances?.kie != null ? `kie.ai ${usdCents(balances.kie)}` : "",
	].filter(Boolean);
	if (!parts.length) return null;
	return (
		<p
			className="text-muted-foreground truncate text-[11px] tabular-nums"
			data-ai-balance
			data-balance-wavespeed={balances?.wavespeed ?? ""}
			data-balance-kie={balances?.kie ?? ""}
		>
			{parts.join(" · ")}
		</p>
	);
}

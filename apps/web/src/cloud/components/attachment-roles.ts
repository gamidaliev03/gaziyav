import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { fits, MISSING_REFERENCE, type Source, type SourceType } from "./source-pick";

export interface AttachmentRoleSpec {
	id: string;
	label: string;
	accept: SourceType[];
	max: number;
	required?: boolean;
	allowPlayheadFrame?: boolean;
	allowRecord?: boolean;
	/** Optional semantic inputs such as masks need an explicit choice before sending. */
	requiresExplicitRole?: boolean;
	maxBytes?: number;
	maxDurationSec?: number;
}

export type AttachedItemStatus = "ready" | "uploading" | "error" | "missing";

export interface AttachedItem {
	uid: string;
	source: Source;
	roleId: string;
	status?: AttachedItemStatus;
	errorMessage?: string;
	incompatibleReason?: string;
	/** Reserves a compatible slot but cannot be sent until its role is explicitly chosen. */
	needsRole?: boolean;
}

export interface AttachmentValidation {
	sendableByRole: Record<string, AttachedItem[]>;
	itemIssues: Record<string, string>;
	missingRequiredRoles: AttachmentRoleSpec[];
	canSend: boolean;
	blockingReason: string | null;
}

export interface SourceMetadata {
	name: string;
	bytes?: number;
	durationSec?: number;
}

export type MediaTypeResolver = (source: Source) => SourceType | null;
export type SourceMetadataResolver = (source: Source) => SourceMetadata | null;

export interface ValidateAttachmentsOptions {
	getMetadata?: SourceMetadataResolver;
}

export type MinimalMediaAsset = Pick<MediaAsset, "id" | "type"> & {
	name?: string;
	duration?: number;
	file?: File;
};

const FILE_ACCEPT_BY_TYPE: Record<SourceType, string> = {
	image: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp",
	video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm",
	audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.mp4,.mov",
};

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".heic", ".bmp"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus", ".weba"]);

let uidSeq = 0;

/** Collision-safe unique identifier for an attached item in a composer draft. */
export function makeAttachmentUid(): string {
	uidSeq += 1;
	const rand = Math.random().toString(36).slice(2, 7);
	return `att-${uidSeq}-${rand}`;
}

function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/** Infers the SourceType of an OS File from MIME type or extension. */
export function fileMediaType(file: File): SourceType | null {
	if (!(file instanceof File)) return null;
	const mime = file.type.toLowerCase();
	if (mime.startsWith("image/")) return "image";
	if (mime.startsWith("video/")) return "video";
	if (mime.startsWith("audio/")) return "audio";
	const ext = extensionOf(file.name);
	if (IMAGE_EXTS.has(ext)) return "image";
	if (VIDEO_EXTS.has(ext)) return "video";
	if (AUDIO_EXTS.has(ext)) return "audio";
	return null;
}

function isSourceType(value: unknown): value is SourceType {
	return value === "image" || value === "video" || value === "audio";
}

function findTrackElement(tracks: SceneTracks | null | undefined, elementId: string): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		for (const element of track.elements as TimelineElement[]) {
			if (element.id === elementId) return element;
		}
	}
	return null;
}

/**
 * Resolves `"image" | "video" | "audio"` safely from a `Source`, Media assets, and optional Timeline tracks.
 * Returns `null` for dead JSON-serialized `File` references, deleted assets, or out-of-range frames.
 */
export function mediaTypeOfSource(
	source: Source,
	assets?: readonly MinimalMediaAsset[],
	tracks?: SceneTracks | null,
): SourceType | null {
	if (!source) return null;
	if (source.from === "file") {
		return source.file instanceof File ? fileMediaType(source.file) : null;
	}
	if (source.from === "frame") {
		if (!Number.isFinite(source.at) || source.at < 0) return null;
		if (assets) {
			const asset = assets.find(
				(item) =>
					item.id === source.mediaId &&
					item.type === "video" &&
					(!item.duration || source.at < item.duration),
			);
			return asset ? "image" : null;
		}
		return "image";
	}
	if (source.from === "media") {
		if (!assets) return null;
		const asset = assets.find((item) => item.id === source.id);
		return asset && isSourceType(asset.type) ? asset.type : null;
	}
	// source.from === "clip"
	const asset = assets?.find((item) => item.id === source.mediaId);
	if (assets && !asset) return null;
	if (isSourceType(source.type)) return source.type;
	const element = findTrackElement(tracks, source.elementId);
	if (element && isSourceType(element.type)) return element.type;
	if (asset && isSourceType(asset.type)) return asset.type;
	return null;
}

/** Resolves display name, byte size, and duration for validation and chip metadata. */
export function sourceMetadataOf(
	source: Source,
	assets?: readonly MinimalMediaAsset[],
): SourceMetadata | null {
	if (!source) return null;
	if (source.from === "file") {
		if (!(source.file instanceof File)) return null;
		return {
			name: source.file.name,
			bytes: source.file.size,
			durationSec: source.seconds,
		};
	}
	if (source.from === "frame") {
		if (!Number.isFinite(source.at) || source.at < 0) return null;
		if (assets) {
			const asset = assets.find(
				(item) =>
					item.id === source.mediaId &&
					item.type === "video" &&
					(!item.duration || source.at < item.duration),
			);
			if (!asset) return null;
		}
		return { name: source.name };
	}
	if (source.from === "media") {
		const asset = assets?.find((item) => item.id === source.id);
		if (!asset) return null;
		return {
			name: asset.name ?? source.id,
			bytes: asset.file?.size,
			durationSec: source.trim?.length ?? (asset.duration || undefined),
		};
	}
	const asset = assets?.find((item) => item.id === source.mediaId);
	if (assets && !asset) return null;
	return {
		name: source.name || asset?.name || source.mediaId,
		bytes: asset?.file?.size,
		durationSec: source.trim?.length ?? (asset?.duration || undefined),
	};
}

/** True when `spec` accepts a media item of `type` (honors `fits("audio", "video")` for sound extraction). */
export function roleAcceptsType(spec: AttachmentRoleSpec, type: SourceType): boolean {
	return spec.max > 0 && spec.accept.some((accepted) => fits(accepted, type));
}

/** All role specs that accept a given media type (preserving spec declaration order). */
export function rolesAcceptingType(
	type: SourceType,
	specs: readonly AttachmentRoleSpec[],
): AttachmentRoleSpec[] {
	return specs.filter((spec) => roleAcceptsType(spec, type));
}

/** A missing or incompatible source never occupies an active attachment slot. */
function occupiesRole(
	item: AttachedItem,
	spec: AttachmentRoleSpec | undefined,
	resolveType?: MediaTypeResolver,
): boolean {
	if (!spec || item.incompatibleReason || item.status === "missing") return false;
	if (!resolveType) return true;
	const type = resolveType(item.source);
	return type !== null && roleAcceptsType(spec, type);
}

function countByRole(
	items: readonly AttachedItem[],
	specs: readonly AttachmentRoleSpec[],
	resolveType?: MediaTypeResolver,
): Map<string, number> {
	const counts = new Map<string, number>();
	const specById = new Map(specs.map((spec) => [spec.id, spec]));
	for (const item of items) {
		if (!occupiesRole(item, specById.get(item.roleId), resolveType)) continue;
		counts.set(item.roleId, (counts.get(item.roleId) ?? 0) + 1);
	}
	return counts;
}

function directRoleMatches(type: SourceType, specs: readonly AttachmentRoleSpec[]): AttachmentRoleSpec[] {
	return specs.filter((spec) => !spec.requiresExplicitRole && spec.max > 0 && spec.accept.includes(type));
}

function indirectRoleMatches(type: SourceType, specs: readonly AttachmentRoleSpec[]): AttachmentRoleSpec[] {
	return specs.filter((spec) => !spec.requiresExplicitRole && roleAcceptsType(spec, type) && !spec.accept.includes(type));
}

/**
 * Picks the unambiguous or next open compatible role for newly added media.
 * Prefers `preferredRoleId` (if compatible & open), then direct type matches (e.g. `first_frame` -> `last_frame`
 * -> `ref_image`), then indirect matches (`video` supplying sound to an `audio` role).
 */
export function assignRoleForMedia(
	type: SourceType,
	specs: readonly AttachmentRoleSpec[],
	existing: readonly AttachedItem[],
	preferredRoleId?: string,
	resolveType?: MediaTypeResolver,
): { roleId: string | null; reason?: string; needsRole?: boolean } {
	const counts = countByRole(existing, specs, resolveType);
	if (preferredRoleId) {
		const preferred = specs.find((spec) => spec.id === preferredRoleId);
		if (preferred && roleAcceptsType(preferred, type)) {
			if ((counts.get(preferred.id) ?? 0) < preferred.max) {
				return { roleId: preferred.id };
			}
			// Fall through to check other open compatible roles before reporting limit reached.
		}
	}

	const direct = directRoleMatches(type, specs);
	for (const spec of direct) {
		if ((counts.get(spec.id) ?? 0) < spec.max) {
			return { roleId: spec.id };
		}
	}

	const indirect = indirectRoleMatches(type, specs);
	for (const spec of indirect) {
		if ((counts.get(spec.id) ?? 0) < spec.max) {
			return { roleId: spec.id };
		}
	}

	// A normal add may reserve a specialized slot, but never silently approves its meaning.
	// Keep the source visible and block Generate until the user chooses a role on the chip.
	const manual = specs.find((spec) =>
		spec.requiresExplicitRole && roleAcceptsType(spec, type) && (counts.get(spec.id) ?? 0) < spec.max,
	);
	if (manual) return { roleId: manual.id, needsRole: true, reason: "Choose role…" };

	const allCompatible = rolesAcceptingType(type, specs);
	if (allCompatible.length === 0) {
		return { roleId: null, reason: "Unsupported file type for this model" };
	}

	const preferredSpec = preferredRoleId ? allCompatible.find((spec) => spec.id === preferredRoleId) : undefined;
	const limit = preferredSpec
		? preferredSpec.max
		: direct.length > 0
			? direct.reduce((sum, spec) => sum + spec.max, 0)
			: allCompatible.reduce((sum, spec) => sum + spec.max, 0);
	return { roleId: null, reason: `Limit reached (max ${limit})` };
}

/**
 * Reconciles existing attachments after ANY model or mode switch.
 * NEVER deletes any attachment silently:
 *  - Preserves compatible `roleId` within `max`
 *  - Remaps cleanly when an open compatible role exists in `nextSpecs`
 *  - Marks overflow or unsupported media with an explicit `incompatibleReason`
 *  - Switching back to a compatible model clears `incompatibleReason` automatically
 */
export function reconcileAttachmentsForModel(
	items: readonly AttachedItem[],
	nextSpecs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
): AttachedItem[] {
	const specById = new Map(nextSpecs.map((spec) => [spec.id, spec]));
	const used = new Map<string, number>();
	const resolvedTypes = items.map((item) => resolveType(item.source));
	const settled = new Array<AttachedItem | null>(items.length).fill(null);

	// Pass 1: Keep items whose existing roleId is still compatible and within max.
	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		const type = resolvedTypes[i];
		if (!type || item.status === "missing") {
			// Preserve missing items untouched so missing-reference recovery stays visible.
			settled[i] = item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item;
			continue;
		}
		const spec = specById.get(item.roleId);
		if (item.needsRole) {
			// Preserve the pending choice across model switches, but reserve only an active slot.
			let reason: string | undefined;
			if (!spec || !roleAcceptsType(spec, type)) {
				reason = "Not used by this model";
			} else if ((used.get(spec.id) ?? 0) >= spec.max) {
				reason = `Limit reached (max ${spec.max})`;
			} else {
				used.set(spec.id, (used.get(spec.id) ?? 0) + 1);
			}
			settled[i] = item.incompatibleReason === reason ? item : { ...item, incompatibleReason: reason };
			continue;
		}
		if (spec && roleAcceptsType(spec, type)) {
			const count = used.get(spec.id) ?? 0;
			if (count < spec.max) {
				used.set(spec.id, count + 1);
				settled[i] = item.incompatibleReason ? { ...item, incompatibleReason: undefined } : item;
			}
		}
	}

	// Pass 2: Remap remaining items or annotate with explicit incompatibleReason.
	for (let i = 0; i < items.length; i++) {
		if (settled[i]) continue;
		const item = items[i];
		const type = resolvedTypes[i];
		if (!type) {
			settled[i] = item;
			continue;
		}
		const direct = directRoleMatches(type, nextSpecs);
		const indirect = indirectRoleMatches(type, nextSpecs);
		const ordered = [...direct, ...indirect];

		const openSpec = ordered.find((spec) => (used.get(spec.id) ?? 0) < spec.max);
		if (openSpec) {
			used.set(openSpec.id, (used.get(openSpec.id) ?? 0) + 1);
			settled[i] = { ...item, roleId: openSpec.id, incompatibleReason: undefined };
			continue;
		}

		if (ordered.length > 0) {
			const preferred = specById.get(item.roleId);
			const targetSpec = preferred && roleAcceptsType(preferred, type) ? preferred : ordered[0];
			settled[i] = {
				...item,
				roleId: targetSpec.id,
				incompatibleReason: `Limit reached (max ${targetSpec.max})`,
			};
			continue;
		}

		// No role in nextSpecs accepts this media type — keep original roleId so switching back restores it.
		settled[i] = {
			...item,
			incompatibleReason: "Not used by this model",
		};
	}

	return settled as AttachedItem[];
}

/**
 * Changes an attachment's role inline on its chip without re-picking its source.
 * If the target role is full (e.g. swapping `first_frame` <-> `last_frame`), swaps cleanly
 * with the displaced item instead of deleting anything.
 */
export function reassignAttachmentRole(
	items: readonly AttachedItem[],
	uid: string,
	targetRoleId: string,
	specs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
): AttachedItem[] {
	const index = items.findIndex((item) => item.uid === uid);
	if (index < 0) return [...items];
	const moving = items[index];
	if (moving.roleId === targetRoleId && !moving.incompatibleReason && !moving.needsRole) return [...items];

	const targetSpec = specs.find((spec) => spec.id === targetRoleId);
	const movingType = resolveType(moving.source);
	if (!targetSpec || !movingType || !roleAcceptsType(targetSpec, movingType)) {
		return [...items];
	}

	const next = items.map((item) => ({ ...item }));
	const currentInTarget = next.filter(
		(item) => item.uid !== uid && item.roleId === targetRoleId && occupiesRole(item, targetSpec, resolveType),
	);

	const oldRoleId = moving.roleId;
	const oldSpec = specs.find((spec) => spec.id === oldRoleId);

	next[index] = { ...moving, roleId: targetRoleId, incompatibleReason: undefined, needsRole: undefined };

	if (currentInTarget.length >= targetSpec.max) {
		// Displace the last active occupant of targetRoleId (for max=1 this is a direct 1:1 swap).
		const displacedUid = currentInTarget[currentInTarget.length - 1].uid;
		const displacedIndex = next.findIndex((item) => item.uid === displacedUid);
		if (displacedIndex >= 0) {
			const displaced = next[displacedIndex];
			const displacedType = resolveType(displaced.source);
			if (oldSpec && displacedType && roleAcceptsType(oldSpec, displacedType) && oldSpec.id !== targetRoleId) {
				const oldCount = next.filter(
					(item, idx) =>
						idx !== displacedIndex &&
						item.roleId === oldSpec.id &&
						occupiesRole(item, oldSpec, resolveType),
				).length;
				if (oldCount < oldSpec.max) {
					next[displacedIndex] = { ...displaced, roleId: oldSpec.id, incompatibleReason: undefined, needsRole: oldSpec.requiresExplicitRole || undefined };
					return next;
				}
			}
			// Try another open compatible role; otherwise mark overflow without deleting.
			const remainingWithoutDisplaced = next.filter((_, idx) => idx !== displacedIndex);
			const fallback = displacedType
				? assignRoleForMedia(displacedType, specs, remainingWithoutDisplaced, undefined, resolveType)
				: { roleId: null };
			if (fallback.roleId && !fallback.needsRole) {
				next[displacedIndex] = { ...displaced, roleId: fallback.roleId, incompatibleReason: undefined, needsRole: undefined };
			} else {
				next[displacedIndex] = {
					...displaced,
					incompatibleReason: `Limit reached (max ${targetSpec.max})`,
				};
			}
		}
	}

	return next;
}

function formatLimitMb(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
}

/**
 * Validates all attached items against the active model's `AttachmentRoleSpec[]`.
 * Guarantees:
 *  - `sendableByRole` contains ONLY ready, connected, compatible items within limits (zero silent send!)
 *  - `itemIssues` explains every non-sendable item's exact reason
 *  - `missingRequiredRoles` & `blockingReason` explain why the primary CTA is disabled
 */
export function validateAttachments(
	items: readonly AttachedItem[],
	specs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
	opts?: ValidateAttachmentsOptions,
): AttachmentValidation {
	const specById = new Map(specs.map((spec) => [spec.id, spec]));
	const sendableByRole: Record<string, AttachedItem[]> = {};
	for (const spec of specs) {
		sendableByRole[spec.id] = [];
	}

	const itemIssues: Record<string, string> = {};
	let uploadingBlocking = false;
	let firstActiveMissing: string | null = null;
	let firstActiveError: string | null = null;
	let firstActiveConstraint: string | null = null;

	for (const item of items) {
		const spec = specById.get(item.roleId);
		const mediaType = resolveType(item.source);
		const isMissing = item.status === "missing" || mediaType === null;

		if (isMissing) {
			itemIssues[item.uid] = MISSING_REFERENCE;
			if (spec && !firstActiveMissing) firstActiveMissing = MISSING_REFERENCE;
			continue;
		}

		if (item.status === "uploading") {
			if (spec) uploadingBlocking = true;
			continue;
		}

		if (item.status === "error") {
			const msg = item.errorMessage || "Upload failed";
			itemIssues[item.uid] = msg;
			if (spec && !firstActiveError) firstActiveError = msg;
			continue;
		}

		if (item.incompatibleReason) {
			itemIssues[item.uid] = item.incompatibleReason;
			continue;
		}

		if (!spec || !roleAcceptsType(spec, mediaType)) {
			itemIssues[item.uid] = "Not used by this model";
			continue;
		}

		// A role that this model cannot use must not block its otherwise valid request.
		if (item.needsRole) {
			itemIssues[item.uid] = "Choose role…";
			if (!firstActiveConstraint) firstActiveConstraint = "Choose role…";
			continue;
		}

		const meta = opts?.getMetadata?.(item.source) ?? null;
		if (spec.maxBytes != null && meta?.bytes != null && meta.bytes > spec.maxBytes) {
			const msg = `File exceeds ${formatLimitMb(spec.maxBytes)} MB limit`;
			itemIssues[item.uid] = msg;
			if (!firstActiveConstraint) firstActiveConstraint = msg;
			continue;
		}

		if (spec.maxDurationSec != null && meta?.durationSec != null && meta.durationSec > spec.maxDurationSec) {
			const msg = `Duration exceeds ${spec.maxDurationSec} s limit`;
			itemIssues[item.uid] = msg;
			if (!firstActiveConstraint) firstActiveConstraint = msg;
			continue;
		}

		const bucket = sendableByRole[spec.id];
		if (bucket.length >= spec.max) {
			itemIssues[item.uid] = `Limit reached (max ${spec.max})`;
			continue;
		}

		bucket.push(item);
	}

	const missingRequiredRoles = specs.filter(
		(spec) => spec.required && (sendableByRole[spec.id]?.length ?? 0) === 0,
	);

	let blockingReason: string | null = null;
	if (uploadingBlocking) {
		blockingReason = "Wait for uploads to finish";
	} else if (firstActiveMissing) {
		blockingReason = firstActiveMissing;
	} else if (firstActiveError) {
		blockingReason = firstActiveError;
	} else if (firstActiveConstraint) {
		blockingReason = firstActiveConstraint;
	} else if (missingRequiredRoles.length > 0) {
		blockingReason = `Add required: ${missingRequiredRoles[0].label}`;
	}

	return {
		sendableByRole,
		itemIssues,
		missingRequiredRoles,
		canSend: blockingReason === null,
		blockingReason,
	};
}

/** Convenience wrapper returning ONLY ready, connected, compatible items within limits per role. */
export function filterSendableAttachments(
	items: readonly AttachedItem[],
	specs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
	opts?: ValidateAttachmentsOptions,
): Record<string, AttachedItem[]> {
	return validateAttachments(items, specs, resolveType, opts).sendableByRole;
}

/** True when at least one role spec still has open capacity for additional attachments. */
export function canAddMoreAttachments(
	items: readonly AttachedItem[],
	specs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
): boolean {
	const counts = countByRole(items, specs, resolveType);
	return specs.some((spec) => spec.max > 0 && (counts.get(spec.id) ?? 0) < spec.max);
}

/** Total remaining open attachment slots across all active role specs. */
export function remainingSlotsForSpecs(
	items: readonly AttachedItem[],
	specs: readonly AttachmentRoleSpec[],
	resolveType: MediaTypeResolver,
): number {
	const counts = countByRole(items, specs, resolveType);
	let total = 0;
	for (const spec of specs) {
		if (spec.max <= 0) continue;
		total += Math.max(0, spec.max - (counts.get(spec.id) ?? 0));
	}
	return total;
}

/** Deduplicated list of SourceTypes accepted by `specs` in stable display order. */
export function acceptedSourceTypes(specs: readonly AttachmentRoleSpec[]): SourceType[] {
	const seen = new Set<SourceType>();
	const order: SourceType[] = ["image", "video", "audio"];
	for (const spec of specs) {
		if (spec.max <= 0) continue;
		for (const type of spec.accept) seen.add(type);
	}
	return order.filter((type) => seen.has(type));
}

/** Combined `<input type="file" accept="...">` string for all roles in `specs`. */
export function acceptedFileMimeString(specs: readonly AttachmentRoleSpec[]): string {
	const tokens = new Set<string>();
	for (const type of acceptedSourceTypes(specs)) {
		for (const part of FILE_ACCEPT_BY_TYPE[type].split(",")) {
			tokens.add(part);
		}
	}
	return [...tokens].join(",");
}

/** True when an OS `File` matches at least one role spec in `specs` (including video-for-audio). */
export function acceptsFileForSpecs(specs: readonly AttachmentRoleSpec[], file: File): boolean {
	if (!(file instanceof File)) return false;
	const mime = file.type.toLowerCase();
	const name = file.name.toLowerCase();
	const acceptedTypes = acceptedSourceTypes(specs);
	return acceptedTypes.some((type) =>
		FILE_ACCEPT_BY_TYPE[type].split(",").some((format) =>
			format.startsWith(".")
				? name.endsWith(format)
				: format.endsWith("/*")
					? mime.startsWith(format.slice(0, -1))
					: mime === format,
		),
	);
}

/**
 * Localizes any validation, incompatibility, or blocking reason returned by `attachment-roles`
 * via the app's `t(key, vars)` translator (works identically in SSR, unit tests, and live UI).
 */
export function localizeAttachmentMessage(
	message: string,
	translate: (key: string, vars?: Record<string, string | number>) => string,
): string {
	const limitMatch = /^Limit reached \(max (\d+)\)$/.exec(message);
	if (limitMatch) return translate("Limit reached (max {max})", { max: limitMatch[1] });
	const reqMatch = /^Add required: (.+)$/.exec(message);
	if (reqMatch) return translate("Add required: {label}", { label: translate(reqMatch[1]) });
	const sizeMatch = /^File exceeds ([\d.]+) MB limit$/.exec(message);
	if (sizeMatch) return translate("File exceeds {mb} MB limit", { mb: sizeMatch[1] });
	const durMatch = /^Duration exceeds ([\d.]+) s limit$/.exec(message);
	if (durMatch) return translate("Duration exceeds {s} s limit", { s: durMatch[1] });
	return translate(message);
}

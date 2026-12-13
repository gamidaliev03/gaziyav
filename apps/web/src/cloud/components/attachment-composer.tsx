"use client";

import {
	type ClipboardEvent,
	type DragEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Add01Icon,
	AlertCircleIcon,
	Cancel01Icon,
	Image01Icon,
	Refresh01Icon,
	Upload04Icon,
	Video01Icon,
	VolumeHighIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { isMediaPoolAsset } from "@/media/visibility";
import { timelineDragInHand } from "@/timeline/drag-source";
import { cn } from "@/utils/ui";
import {
	acceptedSourceTypes,
	acceptsFileForSpecs,
	assignRoleForMedia,
	type AttachedItem,
	type AttachmentRoleSpec,
	canAddMoreAttachments,
	fileMediaType,
	localizeAttachmentMessage,
	makeAttachmentUid,
	mediaTypeOfSource,
	reassignAttachmentRole,
	reconcileAttachmentsForModel,
	remainingSlotsForSpecs,
	roleAcceptsType,
	rolesAcceptingType,
	sourceMetadataOf,
	validateAttachments,
} from "./attachment-roles";
import { fileSeconds, type Source, type SourceType } from "./source-pick";
import { formatFrameTimestamp, formatShortDuration, formatTrimSummary, SourcePickerPopover } from "./source-picker-popover";

export interface AttachmentComposerProps {
	roles: AttachmentRoleSpec[];
	items: AttachedItem[];
	onChange: (next: AttachedItem[]) => void;
	onRetry?: (uid: string) => void;
	onRecord?: () => void;
	disabled?: boolean;
	/** Tighter layout for Node cards or compact panels. */
	compact?: boolean;
	/** Collapse overflow chips behind a `+N more` toggle after this many items (default 6). */
	collapseAfter?: number;
	className?: string;
}

const TYPE_ICON: Record<SourceType, Parameters<typeof HugeiconsIcon>[0]["icon"]> = {
	image: Image01Icon,
	video: Video01Icon,
	audio: VolumeHighIcon,
};

const TYPE_LABEL: Record<SourceType, string> = {
	image: "Photo",
	video: "Video",
	audio: "Audio",
};

function acceptedHintKey(types: SourceType[]): string {
	const key = types.join(",");
	switch (key) {
		case "image,video,audio":
			return "Photo, video, audio · Drop or paste";
		case "image,video":
			return "Photo, video · Drop or paste";
		case "image,audio":
			return "Photo, audio · Drop or paste";
		case "video,audio":
			return "Video, audio · Drop or paste";
		case "image":
			return "Photo · Drop or paste";
		case "video":
			return "Video · Drop or paste";
		case "audio":
			return "Audio · Drop or paste";
		default:
			return "Drop or paste media";
	}
}

function ChipThumb({
	type,
	asset,
	file,
}: {
	type: SourceType | null;
	asset?: MediaAsset;
	file?: File;
}) {
	const [objectUrl, setObjectUrl] = useState<{ file: File; url: string } | null>(null);
	const [failedSrc, setFailedSrc] = useState<string | null>(null);

	// Strictly reuse cached thumbnails for Media/Timeline items and object URL ONLY for local image files.
	// NEVER mount <video> elements or trigger extra video decoding inside attachment chips.
	const provided =
		type === "audio" || !type
			? undefined
			: asset?.thumbnailUrl ?? (type === "image" ? asset?.url : undefined);
	const localImageFile = type === "image" && !provided ? (file ?? asset?.file) : undefined;

	useEffect(() => {
		if (!localImageFile || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
			setObjectUrl(null);
			return;
		}
		const url = URL.createObjectURL(localImageFile);
		setObjectUrl({ file: localImageFile, url });
		return () => {
			URL.revokeObjectURL(url);
		};
	}, [localImageFile]);

	const src =
		provided ??
		(objectUrl && objectUrl.file === localImageFile ? objectUrl.url : undefined);

	const icon = type ? TYPE_ICON[type] : AlertCircleIcon;

	return (
		<span
			aria-hidden="true"
			className="border-border/60 bg-[var(--gz-well,var(--muted))]/70 text-muted-foreground relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border"
		>
			{src && src !== failedSrc ? (
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={src}
					alt=""
					data-attachment-thumb=""
					className="size-full object-cover"
					draggable={false}
					onError={() => setFailedSrc(src)}
				/>
			) : (
				<HugeiconsIcon
					icon={icon}
					className={cn("size-4", type ? "text-[var(--gz-ai)]" : "text-caution")}
				/>
			)}
		</span>
	);
}

/**
 * Unified compact attachment strip for Gaziyav's AI composers and Node forms.
 * - Empty state: single `+ Add media` trigger + short hint (zero stacked dropzone cards)
 * - Populated state: compact wrapping 46px thumbnail chips with media type, duration/trim,
 *   inline semantic role badge/switcher, status/issue indicators, and always-visible keyboard-accessible
 *   Replace & Remove actions
 * - Supports direct drag-and-drop (OS files + in-app Media stack) and clipboard paste
 */
export function AttachmentComposer({
	roles,
	items,
	onChange,
	onRetry,
	onRecord,
	disabled = false,
	compact = false,
	collapseAfter = 6,
	className,
}: AttachmentComposerProps) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);

	const [draggingOver, setDraggingOver] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [expanded, setExpanded] = useState(false);

	const itemsRef = useRef(items);
	itemsRef.current = items;
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Clear stale inline error notices when switching models/modes or resetting the form externally.
	const rolesSig = useMemo(
		() => roles.map((r) => `${r.id}:${r.accept.join(",")}:${r.max}`).join("|"),
		[roles],
	);
	const prevRolesSig = useRef(rolesSig);
	useEffect(() => {
		if (prevRolesSig.current !== rolesSig) {
			prevRolesSig.current = rolesSig;
			setNotice(null);
		}
	}, [rolesSig]);

	const prevItemsLen = useRef(items.length);
	useEffect(() => {
		if (prevItemsLen.current > 0 && items.length === 0) {
			setNotice(null);
		}
		prevItemsLen.current = items.length;
	}, [items.length]);

	const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
	const resolveType = useCallback(
		(source: Source) => mediaTypeOfSource(source, assets, tracks),
		[assets, tracks],
	);
	const resolveMeta = useCallback(
		(source: Source) => sourceMetadataOf(source, assets),
		[assets],
	);

	const validation = useMemo(
		() => validateAttachments(items, roles, resolveType, { getMetadata: resolveMeta }),
		[items, roles, resolveType, resolveMeta],
	);

	const acceptedTypes = useMemo(() => acceptedSourceTypes(roles), [roles]);
	const roleById = useMemo(() => new Map(roles.map((role) => [role.id, role])), [roles]);
	const canAddMore = useMemo(
		() => !disabled && canAddMoreAttachments(items, roles, resolveType),
		[disabled, items, roles, resolveType],
	);
	const remainingSlots = useMemo(
		() => remainingSlotsForSpecs(items, roles, resolveType),
		[items, roles, resolveType],
	);

	const attachSources = useCallback(
		(incoming: Source[], preferredRoleId?: string) => {
			if (!incoming.length) return;
			const next = [...itemsRef.current];
			let lastError: string | null = null;
			let added = 0;
			for (const source of incoming) {
				const type = resolveType(source);
				if (!type) {
					lastError = t("Unsupported file type for this model");
					continue;
				}
				const assigned = assignRoleForMedia(type, roles, next, preferredRoleId, resolveType);
				if (!assigned.roleId) {
					lastError = assigned.reason ? localizeAttachmentMessage(assigned.reason, t) : t("Unsupported file type for this model");
					continue;
				}
				next.push({
					uid: makeAttachmentUid(),
					source,
					roleId: assigned.roleId,
					needsRole: assigned.needsRole,
					status: "ready",
				});
				added += 1;
			}
			setNotice(lastError);
			if (added > 0) {
				onChange(next);
			}
		},
		[onChange, resolveType, roles, t],
	);

	const attachFiles = useCallback(
		async (files: File[]) => {
			if (!files.length) return;
			const valid: File[] = [];
			let rejected = false;
			for (const file of files) {
				if (acceptsFileForSpecs(roles, file) && fileMediaType(file)) {
					valid.push(file);
				} else {
					rejected = true;
				}
			}
			if (valid.length === 0) {
				setNotice(t("Unsupported file type for this model"));
				return;
			}
			const resolvedSources: Source[] = await Promise.all(
				valid.map(async (file) => {
					const mediaType = fileMediaType(file);
					const seconds = mediaType && mediaType !== "image" ? await fileSeconds(file) : undefined;
					return { from: "file", file, ...(seconds !== undefined ? { seconds } : {}) };
				}),
			);
			if (!mountedRef.current) return;
			const next = [...itemsRef.current];
			let lastError: string | null = rejected ? t("Unsupported file type for this model") : null;
			let added = 0;
			for (const source of resolvedSources) {
				const type = resolveType(source);
				if (!type) {
					lastError = t("Unsupported file type for this model");
					continue;
				}
				const assigned = assignRoleForMedia(type, roles, next, undefined, resolveType);
				if (!assigned.roleId) {
					lastError = assigned.reason ? localizeAttachmentMessage(assigned.reason, t) : t("Unsupported file type for this model");
					continue;
				}
				next.push({
					uid: makeAttachmentUid(),
					source,
					roleId: assigned.roleId,
					needsRole: assigned.needsRole,
					status: "ready",
				});
				added += 1;
			}
			setNotice(lastError);
			if (added > 0) {
				onChange(next);
			}
		},
		[onChange, resolveType, roles, t],
	);

	const replaceItem = useCallback(
		(uid: string, replacementSources: Source[]) => {
			const replacement = replacementSources[0];
			if (!replacement) return;
			const type = resolveType(replacement);
			if (!type) {
				setNotice(t("Unsupported file type for this model"));
				return;
			}
			const current = itemsRef.current;
			const targetIndex = current.findIndex((item) => item.uid === uid);
			if (targetIndex < 0) return;
			const existing = current[targetIndex];
			const existingRole = roleById.get(existing.roleId);
			let nextRoleId = existing.roleId;
			let needsRole = existing.needsRole;
			if (!existingRole || !roleAcceptsType(existingRole, type) || existing.incompatibleReason || existing.needsRole) {
				const withoutCurrent = current.filter((item) => item.uid !== uid);
				const reassigned = assignRoleForMedia(type, roles, withoutCurrent, existing.needsRole ? undefined : existing.roleId, resolveType);
				if (!reassigned.roleId) {
					setNotice(reassigned.reason ? localizeAttachmentMessage(reassigned.reason, t) : t("Unsupported file type for this model"));
					return;
				}
				nextRoleId = reassigned.roleId;
				needsRole = reassigned.needsRole;
			}
			setNotice(null);
			const next = current.map((item) =>
				item.uid === uid
					? {
							...item,
							source: replacement,
							roleId: nextRoleId,
							needsRole,
							status: "ready" as const,
							errorMessage: undefined,
							incompatibleReason: undefined,
						}
					: item,
			);
			onChange(
				nextRoleId !== existing.roleId
					? reconcileAttachmentsForModel(next, roles, resolveType)
					: next,
			);
		},
		[onChange, resolveType, roleById, roles, t],
	);

	const removeItem = useCallback(
		(uid: string) => {
			setNotice(null);
			// Removing from `items` NEVER deletes Media assets, Timeline clips, or OS files.
			// Reconcile remaining items so any overflow attachment auto-promotes into the freed slot.
			const remaining = itemsRef.current.filter((item) => item.uid !== uid);
			onChange(reconcileAttachmentsForModel(remaining, roles, resolveType));
		},
		[onChange, resolveType, roles],
	);

	const handleRoleSwitch = useCallback(
		(uid: string, nextRoleId: string) => {
			setNotice(null);
			onChange(reassignAttachmentRole(itemsRef.current, uid, nextRoleId, roles, resolveType));
		},
		[onChange, resolveType, roles],
	);

	function draggedMediaIds(): string[] {
		const drag = timelineDragInHand();
		if (drag?.type !== "media") return [];
		const ids = drag.ids ?? [drag.id];
		return ids.filter((id) => {
			const asset = assetById.get(id);
			return asset != null && isMediaPoolAsset(asset);
		});
	}

	function handleDragOver(event: DragEvent<HTMLDivElement>) {
		if (disabled || roles.length === 0) return;
		const hasInAppDrag = draggedMediaIds().length > 0;
		const hasFiles = event.dataTransfer.types.includes("Files");
		if (!hasInAppDrag && !hasFiles) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "copy";
		setDraggingOver(true);
	}

	function handleDragLeave(event: DragEvent<HTMLDivElement>) {
		if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
			setDraggingOver(false);
		}
	}

	function handleDrop(event: DragEvent<HTMLDivElement>) {
		setDraggingOver(false);
		if (disabled || roles.length === 0) return;
		const mediaIds = draggedMediaIds();
		const files = Array.from(event.dataTransfer.files ?? []);
		if (!mediaIds.length && !files.length) return;
		event.preventDefault();
		event.stopPropagation();
		if (mediaIds.length > 0) {
			attachSources(mediaIds.map((id) => ({ from: "media", id })));
			return;
		}
		void attachFiles(files);
	}

	function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
		if (disabled || roles.length === 0) return;
		const files: File[] = [];
		if (event.clipboardData?.files?.length) {
			files.push(...Array.from(event.clipboardData.files));
		} else if (event.clipboardData?.items?.length) {
			for (const entry of Array.from(event.clipboardData.items)) {
				if (entry.kind === "file") {
					const file = entry.getAsFile();
					if (file) files.push(file);
				}
			}
		}
		if (!files.length) return;
		event.preventDefault();
		event.stopPropagation();
		void attachFiles(files);
	}

	if (roles.length === 0 && items.length === 0) {
		return null;
	}

	const limit = Math.max(1, collapseAfter);
	const hasOverflow = items.length > limit;
	const visibleItems = hasOverflow && !expanded ? items.slice(0, limit) : items;
	const hiddenItems = hasOverflow && !expanded ? items.slice(limit) : [];
	const hiddenHasIssue = hiddenItems.some(
		(item) =>
			Boolean(validation.itemIssues[item.uid]) ||
			item.status === "error" ||
			item.status === "missing",
	);

	return (
		<div
			data-attachment-composer=""
			data-attachment-compact={compact ? "" : undefined}
			data-dragging={draggingOver ? "" : undefined}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			onPaste={handlePaste}
			className={cn(
				"relative flex min-w-0 flex-col gap-1.5 rounded-lg transition-colors duration-[var(--gz-dur-micro)] motion-reduce:transition-none",
				draggingOver && "bg-[var(--gz-ai-soft)] ring-2 ring-[var(--gz-ai-border)]",
				className,
			)}
		>
			{draggingOver && (
				<div
					data-attachment-drop-overlay=""
					className="bg-background/85 pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 rounded-lg border border-[var(--gz-ai)] backdrop-blur-[2px]"
				>
					<HugeiconsIcon icon={Upload04Icon} className="size-4 text-[var(--gz-ai)]" />
					<span className="text-foreground text-xs font-semibold">{t("Drop files to attach")}</span>
				</div>
			)}

			{items.length === 0 ? (
				<div data-attachment-empty="" className="flex min-w-0 flex-wrap items-center gap-2">
					<SourcePickerPopover
						roles={roles}
						allowBatch={remainingSlots > 1}
						remainingSlots={remainingSlots}
						onRecord={onRecord}
						onPick={(picked) => attachSources(picked)}
						onError={(msg) => setNotice((prev) => prev ?? msg)}
						disabled={disabled || !canAddMore}
						trigger={
							<button
								type="button"
								disabled={disabled || !canAddMore}
								data-attachment-add=""
								className={cn(
									"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-[var(--gz-ai)] inline-flex cursor-pointer items-center gap-1.5 rounded-lg border font-medium transition-colors duration-[var(--gz-dur-micro)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none",
									compact ? "h-7 px-2 text-[11px]" : "h-8 px-2.5 text-xs",
								)}
							>
								<HugeiconsIcon icon={Add01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
								<span>{t("Add media")}</span>
							</button>
						}
					/>
					<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]" data-attachment-hint="">
						{t(acceptedHintKey(acceptedTypes))}
					</span>
				</div>
			) : (
				<div className="flex min-w-0 flex-wrap items-center gap-1.5" data-attachment-strip="">
					{visibleItems.map((item) => {
						const mediaType = resolveType(item.source);
						const meta = resolveMeta(item.source);
						const issue = validation.itemIssues[item.uid];
						const isMissing = item.status === "missing" || mediaType === null;
						const isUploading = item.status === "uploading";
						const isError = item.status === "error";
						const isIncompatible = !isMissing && !isError && !isUploading && Boolean(issue);
						const sourceAssetId =
							item.source.from === "media"
								? item.source.id
								: item.source.from === "clip" || item.source.from === "frame"
									? item.source.mediaId
									: undefined;
						const asset = sourceAssetId ? assetById.get(sourceAssetId) : undefined;
						const localFile = item.source.from === "file" && item.source.file instanceof File ? item.source.file : undefined;
						const displayName =
							meta?.name ??
							(item.source.from === "clip" || item.source.from === "frame"
								? item.source.name
								: t("Missing"));
						const trimSummary =
							item.source.from === "frame"
								? t("Frame {time}", { time: formatFrameTimestamp(item.source.at) })
								: item.source.from === "clip" || item.source.from === "media"
									? formatTrimSummary(item.source.trim, meta?.durationSec, t)
									: meta?.durationSec != null && meta.durationSec > 0
										? formatShortDuration(meta.durationSec, t)
										: null;

						const compatibleRoles = mediaType ? rolesAcceptingType(mediaType, roles) : [];
						const currentRoleSpec = roleById.get(item.roleId);
						const showRoleSelect =
							!disabled &&
							!isMissing &&
							!isUploading &&
							!isError &&
							(compatibleRoles.length > 1 || (isIncompatible && compatibleRoles.length === 1));
						const showRolePill =
							!showRoleSelect && !isMissing && !isIncompatible && Boolean(currentRoleSpec);

						const effectiveStatus = isMissing
							? "missing"
							: isUploading
								? "uploading"
								: isError
									? "error"
									: isIncompatible
										? "incompatible"
										: "ready";

						return (
							<div
								key={item.uid}
								data-attachment-chip={item.uid}
								data-attachment-role={item.roleId}
								data-attachment-type={mediaType ?? "missing"}
								data-attachment-status={effectiveStatus}
								data-reference-missing={isMissing ? "" : undefined}
								className={cn(
									"gz-card-enter flex min-h-[46px] max-w-full min-w-0 items-center gap-2 rounded-lg border px-1.5 py-1 transition-colors duration-[var(--gz-dur-micro)] motion-reduce:transition-none",
									isError
										? "border-[var(--gz-err-border)] bg-[var(--gz-err-soft)]"
										: isMissing || isIncompatible
											? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]"
											: "border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))]",
								)}
							>
								<ChipThumb type={mediaType} asset={asset} file={localFile} />

								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<div className="flex min-w-0 items-center gap-1">
										<span
											className={cn(
												"text-foreground truncate text-xs font-medium",
												compact ? "max-w-[6.75rem]" : "max-w-[9.5rem]",
											)}
											title={displayName}
											data-attachment-name=""
										>
											{displayName}
										</span>
									</div>

									<div className="flex min-w-0 flex-wrap items-center gap-1">
										{mediaType && (
											<span
												data-attachment-type-badge={mediaType}
												className="bg-accent/85 text-muted-foreground shrink-0 rounded px-1 py-px text-[10px] font-medium"
											>
												{t(TYPE_LABEL[mediaType])}
											</span>
										)}
										{trimSummary && (
											<span
												data-attachment-duration=""
												className="text-muted-foreground max-w-full truncate text-[10px] tabular-nums"
												title={trimSummary}
											>
												{trimSummary}
											</span>
										)}
										{isUploading && (
											<span className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--gz-ai)]">
												<Spinner className="size-3" />
												<span>{t("Uploading")}</span>
											</span>
										)}

										{isError && (
											<span
												data-attachment-issue={item.uid}
												className="text-destructive inline-flex max-w-[12rem] items-center gap-1 truncate text-[10px] font-medium"
												title={localizeAttachmentMessage(issue ?? "Upload failed", t)}
											>
												<HugeiconsIcon icon={AlertCircleIcon} className="size-3 shrink-0" />
												<span className="truncate">{localizeAttachmentMessage(issue ?? "Upload failed", t)}</span>
											</span>
										)}

										{isMissing && (
											<span
												data-attachment-issue={item.uid}
												className="text-caution inline-flex items-center gap-1 text-[10px] font-medium"
												title={localizeAttachmentMessage(issue ?? "Missing", t)}
											>
												<HugeiconsIcon icon={AlertCircleIcon} className="size-3 shrink-0" />
												<span>{t("Missing")}</span>
											</span>
										)}

										{isIncompatible && issue && (
											<span
												data-attachment-issue={item.uid}
												className="text-caution inline-flex max-w-[13rem] items-center gap-1 truncate text-[10px] font-medium"
												title={localizeAttachmentMessage(issue, t)}
											>
												<HugeiconsIcon icon={AlertCircleIcon} className="size-3 shrink-0" />
												<span className="truncate">{localizeAttachmentMessage(issue, t)}</span>
											</span>
										)}

										{showRoleSelect && (
											<select
												aria-label={t("Attachment role")}
												data-attachment-role-select={item.uid}
												value={
													isIncompatible
														? ""
														: compatibleRoles.some((r) => r.id === item.roleId)
															? item.roleId
															: compatibleRoles[0].id
												}
												onChange={(e) => {
													if (e.target.value) handleRoleSwitch(item.uid, e.target.value);
												}}
												className="border-border/80 bg-background/85 text-foreground hover:border-[var(--gz-ai-border)] h-5 max-w-[9rem] cursor-pointer truncate rounded border px-1 text-[10px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
											>
												{isIncompatible && (
													<option value="" disabled>
														{t("Choose role…")}
													</option>
												)}
												{compatibleRoles.map((role) => (
													<option key={role.id} value={role.id}>
														{t(role.label)}
													</option>
												))}
											</select>
										)}

										{showRolePill && currentRoleSpec && (
											<span
												data-attachment-role-badge={item.roleId}
												className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] inline-flex max-w-[9rem] truncate rounded border px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]"
												title={t(currentRoleSpec.label)}
											>
												{t(currentRoleSpec.label)}
											</span>
										)}
									</div>
								</div>

								{/* Always-visible, calm-contrast, 100% keyboard-focusable chip actions (never opacity-0 hidden). */}
								<div className="flex shrink-0 items-center gap-0.5">
									{isError && onRetry && (
										<button
											type="button"
											disabled={disabled}
											data-attachment-retry={item.uid}
											aria-label={t("Retry upload")}
											title={t("Retry upload")}
											onClick={() => onRetry(item.uid)}
											className="border-[var(--gz-err-border)] bg-background/85 text-destructive hover:bg-background inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
										>
											<HugeiconsIcon icon={Refresh01Icon} className="size-3 shrink-0" />
											<span>{t("Retry")}</span>
										</button>
									)}

									{roles.length > 0 && (
										<SourcePickerPopover
											roles={roles}
											allowBatch={false}
											remainingSlots={1}
											onRecord={onRecord}
											onPick={(picked) => replaceItem(item.uid, picked)}
											onError={(msg) => setNotice((prev) => prev ?? msg)}
											disabled={disabled}
											trigger={
												<button
													type="button"
													disabled={disabled}
													data-attachment-replace={item.uid}
													aria-label={t("Replace attachment")}
													title={t("Replace")}
													className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
												>
													<HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
												</button>
											}
										/>
									)}

									<button
										type="button"
										disabled={disabled}
										data-attachment-remove={item.uid}
										data-remove-reference={isMissing ? "" : undefined}
										aria-label={t("Remove attachment")}
										title={t("Remove")}
										onClick={() => removeItem(item.uid)}
										className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
									>
										<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
									</button>
								</div>
							</div>
						);
					})}

					{hasOverflow && !expanded && (
						<button
							type="button"
							data-attachment-expand=""
							onClick={() => setExpanded(true)}
							className={cn(
								"inline-flex h-[46px] cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
								hiddenHasIssue
									? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution"
									: "border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)]",
							)}
						>
							<span>{t("+{n} more", { n: hiddenItems.length })}</span>
						</button>
					)}

					{hasOverflow && expanded && (
						<button
							type="button"
							data-attachment-collapse=""
							onClick={() => setExpanded(false)}
							className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-muted-foreground hover:text-foreground inline-flex h-[46px] cursor-pointer items-center rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
						>
							{t("Show less")}
						</button>
					)}

					{canAddMore && (
						<SourcePickerPopover
							roles={roles}
							allowBatch={remainingSlots > 1}
							remainingSlots={remainingSlots}
							onRecord={onRecord}
							onPick={(picked) => attachSources(picked)}
							onError={(msg) => setNotice((prev) => prev ?? msg)}
							disabled={disabled}
							trigger={
								<button
									type="button"
									disabled={disabled}
									data-attachment-add=""
									aria-label={t("Add attachment")}
									title={t("Add media")}
									className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-[var(--gz-ai)] grid h-[46px] w-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-dashed transition-colors duration-[var(--gz-dur-micro)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
								>
									<HugeiconsIcon icon={Add01Icon} className="size-4" />
								</button>
							}
						/>
					)}
				</div>
			)}

			{notice && (
				<div
					role="alert"
					data-attachment-error=""
					className="border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] text-destructive flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug"
				>
					<span className="min-w-0 flex-1 break-words">{notice}</span>
					<button
						type="button"
						aria-label={t("Dismiss notice")}
						onClick={() => setNotice(null)}
						className="hover:bg-destructive/15 grid size-5 shrink-0 cursor-pointer place-items-center rounded outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
					>
						<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
					</button>
				</div>
			)}
		</div>
	);
}

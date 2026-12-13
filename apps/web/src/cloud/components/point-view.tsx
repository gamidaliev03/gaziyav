"use client";

// AI image / AI video (Media → Generate): pictures and clips from Modal & WaveSpeed models on the user's own keys,
// with unified single-'+' attachments inside PromptComposer, state-driven full-window → resizable-split layout,
// compact primary parameters, and truthful project-scoped results state.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { scrollBehavior } from "@/utils/scroll";
import { cn } from "@/utils/ui";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { AspectRatioIcon, Clock01Icon, FullScreenIcon, Image01Icon, Settings01Icon, SparklesIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	estimatePoint,
	jobModelId,
	type Kind,
	modelName,
	newPointVariant,
	type PointInput,
	type PointJob,
	type PointModel,
	pointJobPrice,
	pointModels,
	pointReference,
	resultToMedia,
	resultToTimeline,
	usePoint,
} from "../client";
import { useLang, useT } from "@/i18n";
import HandoffPanel from "@/web/handoff/panel";
import { GenCard, GenList } from "@/generate/components/gen-card";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useChangePulse } from "@/generate/components/value-pulse";
import { useDraft } from "@/generate/run";
import { usd } from "@/fal/models";
import { openFalSettings, useAnyKey, useFal, useKeys } from "@/fal/client";
import { ActiveJobLine, pointJobActivity } from "./active-job";
import { AttachmentComposer } from "./attachment-composer";
import {
	type AttachedItem,
	type AttachmentRoleSpec,
	localizeAttachmentMessage,
	makeAttachmentUid,
	mediaTypeOfSource,
	reconcileAttachmentsForModel,
	sourceMetadataOf,
	validateAttachments,
} from "./attachment-roles";
import { useSchemaRun } from "./schema-form";
import { ModelPicker, type ModelOption } from "./model-picker";
import { MISSING_REFERENCE, resolveSourceUpload, type Source, sourceKey, sourceSig } from "./source-pick";
import { VideoComposer } from "./video-composer";
import { chooseHere } from "@/settings/project-defaults";
import { EnginePill, GenerationActions, GenerationProblem, PromptComposer, revealGeneration } from "./generation-actions";

/** A refusal for an empty balance (WaveSpeed, kie.ai, a service): the card offers the same words free. */
const EMPTY_BALANCE = /balance|баланс|exhausted|top (it )?up|пополн|no money|нет денег/i;

const KINDS: { id: Kind; label: string; placeholder: string }[] = [
	{ id: "video", label: "Video", placeholder: "What happens in the shot: subject, action, camera, light, style…" },
	{ id: "image", label: "Image", placeholder: "Describe the picture: subject, setting, light, style…" },
];

/** The model's unit price, for its menu line. */
const fromPrice = (m: PointModel): number | null => (typeof m.usd === "number" ? m.usd : null);

const bolt = (n: number | null | undefined) => (n == null ? "" : usd(n));

/** Semantic AttachmentRoleSpec[] for non-schema fallback Image/Video models (replaces legacy Media-only MediaPick). */
export function fixedImageAttachmentRoles(kind: Kind, model: PointModel | undefined): AttachmentRoleSpec[] {
	if (kind === "video") {
		return [
			{
				id: "first_frame",
				label: "First frame",
				accept: ["image"],
				max: 1,
				required: Boolean(model?.needsImage),
				allowPlayheadFrame: true,
			},
		];
	}
	if (kind === "image") {
		const maxPictures = model?.limits?.max_reference_images ?? 4;
		if (maxPictures <= 0) return [];
		return [
			{
				id: "ref_image",
				label: model?.needsImage ? "Source image" : "Reference",
				accept: ["image"],
				max: maxPictures,
				required: Boolean(model?.needsImage),
				allowPlayheadFrame: true,
			},
		];
	}
	return [];
}

/** The generator. Placed where CapCut has its cloud AI (Media → Generate → AI image / AI video): `kind` fixes the
 * mode there and `title` names the place; without a key it says where the key goes while keeping saved history visible. */
export function PointView({ kind, title = "AI" }: { kind?: Kind; title?: string } = {}) {
	const { status, checkingConnection, jobs: allJobs, refresh, start } = usePoint();
	const t = useT();
	// Each project sees only the generations made in it.
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const jobs = useMemo(
		() => allJobs.filter((j) => j.projectId === projectId && (!kind || j.kind === kind)),
		[allJobs, kind, projectId],
	);
	// Truthful state derived from real project jobs & history (queued, running, failed, done, saved history) — NEVER GenStage.takeCount.
	const resultsState: "empty" | "populated" = jobs.length > 0 ? "populated" : "empty";
	const resultsCount = jobs.length;

	const keySet = useAnyKey();
	const keys = useKeys();
	const keysSig = keys ? [keys.backend, keys.wavespeed, keys.kie].join(":") : "";
	useEffect(() => {
		void useFal.getState().refresh();
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: keySet is the reason to read again
	useEffect(() => {
		void refresh();
	}, [refresh, keySet, keysSig]);

	// Back from Settings (a key added): read again.
	useEffect(() => {
		let last = 0;
		const onFocus = () => {
			if (Date.now() - last < 10_000) return;
			last = Date.now();
			void refresh();
		};
		const onOnline = () => void refresh();
		window.addEventListener("focus", onFocus);
		window.addEventListener("online", onOnline);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("online", onOnline);
		};
	}, [refresh]);

	useEffect(() => {
		if (status?.problem !== "offline" || checkingConnection) return;
		const timer = window.setTimeout(() => void refresh(), 20_000);
		return () => window.clearTimeout(timer);
	}, [checkingConnection, refresh, status]);

	if (!status) {
		return (
			<PanelView title={title}>
				<div className="flex h-40 items-center justify-center">
					<Spinner />
				</div>
			</PanelView>
		);
	}

	if (status.problem === "missing" || status.problem === "deploy") {
		return (
			<PanelView title={title} contentClassName="flex h-full flex-col" hideHeader>
				<ToolLayout
					composerMode="unified"
					resultsState={resultsState}
					resultsCount={resultsCount}
					form={
						<div className="p-4" data-ai-nokey={status.problem === "missing" ? "" : undefined} data-gz-empty>
							<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/85 mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border p-6 text-center shadow-xs">
								<span className="grid size-10 place-items-center rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
									<HugeiconsIcon icon={SparklesIcon} className="size-5" />
								</span>
								<p className="text-foreground text-sm font-semibold">
									{status.error ? t(status.error) : t("Pictures and clips from text")}
								</p>
								<Button className="gap-1.5 rounded-xl px-4" onClick={openFalSettings} data-ai-open-settings>
									<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
									{t(status.problem === "deploy" ? "Open Settings" : "Add a key")}
								</Button>
							</div>
						</div>
					}
					results={<Results jobs={jobs} kind={kind ?? "image"} />}
				/>
			</PanelView>
		);
	}

	const startAndReveal: typeof start = async (input, options) => {
		const result = await start(input, { ...options, confirmModal: (input.backend ?? status.backend ?? "modal") === "modal" });
		if (result.same?.state === "succeeded") toast.info(t("Showing the existing result"));
		revealGeneration(result.id);
		return result;
	};
	const checking = status.problem === "offline" && checkingConnection;
	return (
		<PanelView title={title} contentClassName="flex h-full flex-col" hideHeader>
			{(status.problem === "offline" || status.problem === "auth") && (
				<div
					className={cn(
						"mx-3 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3 py-2",
						checking ? "border-border bg-muted/30" : "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]",
					)}
					role="status"
					data-ai-connection-problem={status.problem}
					data-ai-connection-checking={checking ? "" : undefined}
				>
					<span className="text-xs text-muted-foreground">
						{t(checking ? "Checking the server connection…" : status.error ?? "Could not check the connection. Try again.")}
					</span>
					<Button
						size="sm"
						variant="ghost"
						className="shrink-0 rounded-lg"
						disabled={checking}
						onClick={() => {
							if (status.problem === "auth") return openFalSettings();
							void refresh(true);
						}}
						data-ai-check-connection
					>
						{t(status.problem === "auth" ? "Open Settings" : "Retry")}
					</Button>
				</div>
			)}
			{kind === "video" ? (
				<VideoComposer
					onStart={startAndReveal}
					results={<Results jobs={jobs} kind="video" />}
					resultsState={resultsState}
					resultsCount={resultsCount}
				/>
			) : (
				<Composer
					onStart={startAndReveal}
					kind={kind}
					results={<Results jobs={jobs} kind={kind ?? "image"} scrollToNew />}
					resultsState={resultsState}
					resultsCount={resultsCount}
				/>
			)}
		</PanelView>
	);
}

function Composer({
	onStart,
	kind: fixed,
	results,
	resultsState,
	resultsCount,
}: {
	onStart: ReturnType<typeof usePoint.getState>["start"];
	kind?: Kind;
	results: ReactNode;
	resultsState: "empty" | "populated";
	resultsCount: number;
}) {
	const t = useT();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);

	// A request started on the home page (AI tiles) opens here in its mode, already typed.
	const [draft] = useState(() => usePoint.getState().draft);
	const [kindPick, setKind] = useDraft<Kind>("point.kind", draft?.kind ?? "video");
	const kind: Kind = fixed ?? kindPick;
	const [loaded, setModels] = useState<{ kind: Kind; backend: "modal" | "wavespeed"; rows: PointModel[] } | null>(null);
	const keys = useKeys();
	const connected = usePoint((state) => state.status?.backend);
	const backend = connected ?? keys?.backend ?? "modal";
	const [modelId, setModelId] = useDraft(backend === "modal" ? `point.${kind}.model` : `point.${kind}.wavespeed-model`, "");
	const models = loaded?.backend === backend && loaded.kind === kind ? loaded.rows : [];
	const job = kind === "video" ? "video" : "image";
	const ru = useLang(s => s.lang === "ru");
	const [prompt, setPrompt] = useDraft(`point.${kind}.prompt`, "");
	const [aspect, setAspect] = useDraft(`point.${kind}.aspect`, "");
	const [duration, setDuration] = useDraft(`point.${kind}.duration`, 0);
	const [quality, setQuality] = useDraft(`point.${kind}.quality`, "");
	// Shared unified project-scoped attachments draft with `useSchemaRun` (so catalog load never drops attachments).
	const [legacyStart, setLegacyStart] = useDraft(`point.${kind}.start`, "");
	const [legacyPictures, setLegacyPictures] = useDraft<string[]>(`point.${kind}.pictures`, []);
	const [storedFixedAttachments, setStoredFixedAttachments] = useDraft<AttachedItem[]>(`ws.${kind}.attachments`, []);
	const [price, setPrice] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const lastStart = useRef(0);
	const lastSig = useRef("");
	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const portrait = !canvas || canvas.height >= canvas.width;
	/** References already sent, by sourceKey: pressing Generate again doesn't upload them again. */
	const uploaded = useRef(new Map<string, string>());

	// biome-ignore lint/correctness/useExhaustiveDependencies: the home page's request is taken once
	useEffect(() => {
		if (!draft) return;
		if (draft.prompt) setPrompt(draft.prompt);
		usePoint.getState().setDraft(null);
	}, [draft]);

	useEffect(() => {
		let off = false;
		pointModels(kind, undefined, backend)
			.then((list) => {
				if (off) return;
				setModels({ backend, kind, rows: list });
			})
			.catch((e) => toast.error((e as Error).message));
		return () => {
			off = true;
		};
	}, [kind, backend]);

	const shown = models;
	const model = shown.find((m) => m.id === modelId) ?? shown.find((m) => m.default) ?? shown[0];
	const aspects = model?.limits?.supported_aspect_ratios ?? [];
	const durations = model?.limits?.supported_durations_seconds ?? [];
	const qualities = model?.limits?.supported_qualities ?? [];
	const maxChars = model?.limits?.max_prompt_characters ?? model?.limits?.max_simple_prompt_characters ?? 5000;

	const resolveType = useCallback(
		(source: Source) => mediaTypeOfSource(source, assets, tracks),
		[assets, tracks],
	);
	const resolveMeta = useCallback((source: Source) => sourceMetadataOf(source, assets), [assets]);

	const fixedRoles = useMemo(() => fixedImageAttachmentRoles(kind, model), [kind, model]);

	// One-time migration view for pre-redesign Media-ID drafts so no saved work is dropped.
	const rawFixedAttachments = useMemo((): AttachedItem[] => {
		if (storedFixedAttachments.length > 0) return storedFixedAttachments;
		const migrated: AttachedItem[] = [];
		if (kind === "video" && legacyStart) {
			migrated.push({ uid: makeAttachmentUid(), source: { from: "media", id: legacyStart }, roleId: "first_frame", status: "ready" });
		}
		if (kind === "image" && legacyPictures.length > 0) {
			for (const id of legacyPictures) {
				if (id) migrated.push({ uid: makeAttachmentUid(), source: { from: "media", id }, roleId: "ref_image", status: "ready" });
			}
		}
		return migrated;
	}, [storedFixedAttachments, kind, legacyStart, legacyPictures]);

	const reconciledFixed = useMemo(
		() => reconcileAttachmentsForModel(rawFixedAttachments, fixedRoles, resolveType),
		[rawFixedAttachments, fixedRoles, resolveType],
	);
	const fixedValidation = useMemo(
		() => validateAttachments(reconciledFixed, fixedRoles, resolveType, { getMetadata: resolveMeta }),
		[reconciledFixed, fixedRoles, resolveType, resolveMeta],
	);
	const fixedRoleById = useMemo(() => new Map(fixedRoles.map((r) => [r.id, r])), [fixedRoles]);
	const fixedMissingReference = reconciledFixed.some(
		(item) => fixedRoleById.has(item.roleId) && (item.status === "missing" || resolveType(item.source) === null),
	);
	const handleFixedAttachmentsChange = useCallback(
		(next: AttachedItem[]) => {
			setStoredFixedAttachments(next.map(({ incompatibleReason: _reason, ...rest }) => rest));
			if (legacyStart) setLegacyStart("");
			if (legacyPictures.length > 0) setLegacyPictures([]);
		},
		[legacyPictures.length, legacyStart, setLegacyPictures, setLegacyStart, setStoredFixedAttachments],
	);

	// Sensible defaults per model: project shape, short take, cheapest quality. Never silently deletes attachments.
	// biome-ignore lint/correctness/useExhaustiveDependencies: defaults are picked when model or project shape changes
	useEffect(() => {
		if (!model) return;
		setAspect((cur) => (aspects.includes(cur) ? cur : aspects.includes(portrait ? "9:16" : "16:9") ? (portrait ? "9:16" : "16:9") : (aspects[0] ?? "")));
		setDuration((cur) => (durations.includes(cur) ? cur : durations.includes(5) ? 5 : (durations[0] ?? 0)));
		setQuality((cur) => (qualities.includes(cur) ? cur : (qualities[0] ?? "")));
	}, [model, portrait]);

	const sendableFixedItems = kind === "video"
		? (fixedValidation.sendableByRole.first_frame ?? [])
		: kind === "image"
			? (fixedValidation.sendableByRole.ref_image ?? [])
			: [];

	const input: PointInput = {
		kind,
		backend,
		prompt: prompt.trim(),
		model: model?.id ?? "",
		...(aspect ? { aspect_ratio: aspect } : {}),
		...(kind === "video" && duration ? { duration_seconds: duration } : {}),
		...(kind === "video" && quality ? { quality } : {}),
		...(sendableFixedItems.length ? { reference_count: sendableFixedItems.length } : {}),
	};
	const key = JSON.stringify(input);
	const timer = useRef<number | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: key is the request itself (JSON)
	useEffect(() => {
		setPrice(null);
		if (!input.prompt || !input.model || model?.fields?.length) return;
		if (timer.current) window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => {
			estimatePoint({ ...input, live: backend === "modal" ? false : undefined }).then(setPrice).catch(() => setPrice(null));
		}, 450);
		return () => {
			if (timer.current) window.clearTimeout(timer.current);
		};
	}, [key]);

	/** Uploads any of the 4 Source variants (Media, Timeline clip, Playhead frame, OS File) once per sourceKey. */
	const uploadFixedSources = async (items: AttachedItem[], as: Kind): Promise<string[]> => {
		const out: string[] = [];
		for (const item of items) {
			const cacheKey = `${as}|${sourceKey(item.source)}`;
			let pointId = uploaded.current.get(cacheKey);
			if (!pointId) {
				const { file } = await resolveSourceUpload(editor, item.source, t(MISSING_REFERENCE));
				pointId = await pointReference(file, as);
				uploaded.current.set(cacheKey, pointId);
			}
			out.push(pointId);
		}
		return out;
	};

	const fixedAttachmentBlocker = !fixedValidation.canSend && fixedValidation.blockingReason
		? localizeAttachmentMessage(fixedValidation.blockingReason, t)
		: null;
	const fixedReady = backend !== "wavespeed" && Boolean(input.prompt && input.model) && fixedValidation.canSend && !fixedMissingReference;

	const generate = async () => {
		const sig = JSON.stringify([input, sendableFixedItems.map((item) => sourceSig(item.source))]);
		if (
			!fixedReady ||
			running.current ||
			(sig === lastSig.current && Date.now() - lastStart.current < 1000)
		) {
			return;
		}
		const { project, scenes } = EditorCore.getInstance();
		const projectId = project.getActiveOrNull()?.metadata.id;
		const sceneId = scenes.getActiveSceneOrNull()?.id;
		running.current = true;
		lastStart.current = Date.now();
		lastSig.current = sig;
		setBusy(true);
		try {
			const { reference_count: _count, ...request } = input;
			if (sendableFixedItems.length > 0) {
				request.image_asset_ids = await uploadFixedSources(sendableFixedItems, "image");
			}
			if (project.getActiveOrNull()?.metadata.id !== projectId || scenes.getActiveSceneOrNull()?.id !== sceneId) return;
			await onStart(request, { projectId, sceneId });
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

	const placeholder = KINDS.find((k) => k.id === kind)?.placeholder;
	const formRef = useRef<HTMLDivElement>(null);
	const run = useSchemaRun(model?.fields?.length ? model : undefined, {
		kind,
		prompt,
		setPrompt,
		placeholder: placeholder ?? "",
		portrait,
		onStart,
	});
	const activeProvider = model?.api ?? backend;

	const reset = () => {
		setPrompt("");
		setStoredFixedAttachments([]);
		setLegacyStart("");
		setLegacyPictures([]);
		const shape = portrait ? "9:16" : "16:9";
		setAspect(aspects.includes(shape) ? shape : (aspects[0] ?? ""));
		setDuration(durations.includes(5) ? 5 : (durations[0] ?? 0));
		setQuality(qualities[0] ?? "");
		setPrice(null);
		run?.reset();
	};
	const pickModel = (id: string) => {
		setModelId(id);
		void chooseHere(job, id).catch(() => {});
	};
	const fixedPrice = price ?? (model ? fromPrice(model) : null);
	const ctaLabel = run
		? run.label
		: fixedPrice != null
			? t("Generate · ≈ {price}", { price: bolt(fixedPrice) })
			: t("Generate");
	const pricePulse = useChangePulse(model?.id ? `${model.id}|${ctaLabel}` : "");
	const showRunProblem = Boolean(run?.problem && (run.missingReference || prompt.trim()));
	const showFixedProblem = Boolean(!run && (fixedMissingReference || (fixedAttachmentBlocker && prompt.trim())));
	const isDisabled = run ? (run.busy || !run.ready) : (busy || !fixedReady);
	const disabledReason = isDisabled && !busy && !run?.busy && !showRunProblem && !showFixedProblem
		? run
			? (run.problem ?? t("Checking price…"))
			: (
				fixedAttachmentBlocker ??
				(backend === "wavespeed"
					? t("Loading models…")
					: !input.model
						? t("Loading models…")
						: !input.prompt
							? t("Describe what to generate.")
							: "")
			)
		: "";

	const showFixedAttachments = fixedRoles.length > 0 || reconciledFixed.length > 0;
	const fixedAttachmentStrip = showFixedAttachments ? (
		<AttachmentComposer
			roles={fixedRoles}
			items={reconciledFixed}
			onChange={handleFixedAttachmentsChange}
			disabled={busy}
			collapseAfter={6}
		/>
	) : null;

	const hasFixedOutputSettings = aspects.length > 1 || (kind === "video" && durations.length > 1) || (kind === "video" && qualities.length > 1);

	return (
		<ToolLayout
			composerMode="unified"
			resultsState={resultsState}
			resultsCount={resultsCount}
			form={
				<div ref={formRef} className="flex min-w-0 shrink-0 grow flex-col gap-3 p-3 [&>*]:min-w-0 [&>*]:max-w-full" data-point-form>
					{(kind === "image" || kind === "video") && (
						<HandoffPanel side="mac" kind={kind} prompt={prompt} ru={ru} onPrompt={setPrompt} />
					)}
					{!fixed && (
						<div className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] grid grid-cols-2 gap-1 rounded-xl border p-1">
							{KINDS.map((k) => {
								const active = kind === k.id;
								return (
									<button
										key={k.id}
										type="button"
										onClick={() => setKind(k.id)}
										className={cn(
											"flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none",
											active
												? "border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground shadow-2xs"
												: "text-muted-foreground hover:bg-background/60 hover:text-foreground",
										)}
									>
										<HugeiconsIcon icon={k.id === "video" ? Video01Icon : Image01Icon} className={cn("size-3.5 shrink-0", active && "text-[var(--gz-ai)]")} />
										<span>{t(k.label)}</span>
									</button>
								);
							})}
						</div>
					)}

					<div
						data-composer-grid=""
						className="grid min-w-0 grid-cols-1 gap-3 @min-[50rem]/composer:grid-cols-[minmax(0,1.45fr)_minmax(18rem,23rem)] @min-[50rem]/composer:items-start"
					>
						<div data-composer-primary="" className="flex min-w-0 flex-col gap-2.5">
							{run ? (
								run.primary
							) : (
								<PromptComposer
									kind={kind === "video" ? "video" : "image"}
									value={prompt}
									onChange={setPrompt}
									placeholder={t(placeholder ?? "")}
									maxLength={maxChars}
									attachments={fixedAttachmentStrip}
									onSubmit={fixedReady && !busy ? () => void generate() : undefined}
								/>
							)}
						</div>

						<div data-composer-sidebar="" className="flex min-w-0 flex-col gap-2.5">
							<div className="flex flex-col gap-1.5" data-model-block>
								<div className="flex h-6 items-center gap-1.5">
									<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wider uppercase">
										{t("Model")}
									</span>
									<EnginePill provider={activeProvider} onClick={openFalSettings} />
									<button
										type="button"
										onClick={openFalSettings}
										title={t("Models and API keys")}
										aria-label={t("Models and API keys")}
										data-ai-open-settings
										className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
									>
										<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
									</button>
								</div>
								<ModelPicker
									kind={kind === "video" ? "video" : "image"}
									value={model?.id}
									onChange={pickModel}
									models={shown.map((row): ModelOption => {
										const unitPrice = fromPrice(row) ? bolt(fromPrice(row)) : "";
										return {
											id: row.id,
											title: row.title,
											note: row.note,
											provider: row.api ?? "modal",
											usd: row.usd,
											maker: row.maker,
											priceLabel: unitPrice,
											detail: [row.maker, unitPrice].filter(Boolean).join(" · "),
											recommended: row.default,
										};
									})}
								/>
							</div>

							{run ? (
								run.controls
							) : (
								hasFixedOutputSettings && (
									<div className="flex min-w-0 flex-wrap gap-1.5" data-studio-section="settings" data-primary-params="">
										{aspects.length > 1 && <Options field="aspect" icon={AspectRatioIcon} caption={t("Ratio")} value={aspect} options={aspects} onChange={setAspect} />}
										{kind === "video" && durations.length > 1 && (
											<Options
												field="duration"
												icon={Clock01Icon}
												caption={t("Length")}
												value={String(duration)}
												options={durations.map(String)}
												label={(v) => t("{s} s", { s: v })}
												onChange={(v) => setDuration(Number(v))}
											/>
										)}
										{kind === "video" && qualities.length > 1 && (
											<Options field="quality" icon={FullScreenIcon} caption={t("Quality")} value={quality} options={qualities} onChange={setQuality} />
										)}
									</div>
								)
							)}
						</div>
					</div>
				</div>
			}
			results={results}
			foot={
				<div className="bg-background/95 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-2 border-t p-3 backdrop-blur-xs" data-point-footer>
					{showRunProblem && run?.problem && <GenerationProblem message={run.problem} missingReference={run.missingReference} />}
					{showFixedProblem && (
						<GenerationProblem
							message={fixedMissingReference ? t(MISSING_REFERENCE) : (fixedAttachmentBlocker ?? "")}
							missingReference={fixedMissingReference}
						/>
					)}
					{disabledReason && (
						<p id="point-generate-reason" className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-cta-disabled-reason="point">
							{disabledReason}
						</p>
					)}
					<GenerationActions onReset={reset} busy={busy || !!run?.busy} compact={run?.missingReference || fixedMissingReference}>
						{run ? (
							<Button
								className="h-auto min-h-10 w-full gap-2 rounded-xl px-4 py-2 text-[13px] leading-tight font-semibold whitespace-normal shadow-sm"
								disabled={run.busy || !run.ready}
								title={disabledReason || undefined}
								aria-describedby={disabledReason ? "point-generate-reason" : undefined}
								onClick={run.generate}
								data-point-generate
								data-price={run.price ?? ""}
								data-price-exact={run.exact ? "1" : "0"}
							>
								{run.busy ? <Spinner className="size-3.5 shrink-0" /> : <HugeiconsIcon icon={SparklesIcon} className="size-4 shrink-0" />}
								<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
									{run.label}
								</span>
							</Button>
						) : (
							<Button
								className="h-auto min-h-10 w-full gap-2 rounded-xl px-4 py-2 text-[13px] leading-tight font-semibold whitespace-normal shadow-sm"
								disabled={busy || !fixedReady}
								title={disabledReason || undefined}
								aria-describedby={disabledReason ? "point-generate-reason" : undefined}
								onClick={() => void generate()}
								data-point-generate
							>
								{busy ? <Spinner className="size-3.5 shrink-0" /> : <HugeiconsIcon icon={SparklesIcon} className="size-4 shrink-0" />}
								<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
									{ctaLabel}
								</span>
							</Button>
						)}
					</GenerationActions>
					<ActiveJobLine kind={kind} />
				</div>
			}
		/>
	);
}

function Options({
	value,
	options,
	onChange,
	label,
	field,
	icon,
	caption,
}: {
	value: string;
	options: string[];
	onChange: (v: string) => void;
	label?: (v: string) => string;
	field: string;
	icon?: Parameters<typeof HugeiconsIcon>[0]["icon"];
	caption?: string;
}) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger
				variant="outline"
				icon={icon ? <HugeiconsIcon icon={icon} className="size-3.5 text-[var(--gz-ai)]" /> : undefined}
				className={cn(
					caption ? "h-10 py-1" : "h-8",
					"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] hover:border-[var(--gz-ai-border)] hover:bg-accent/60 min-w-[4.75rem] max-w-full flex-auto overflow-hidden rounded-lg px-2.5 text-xs shadow-2xs transition-colors",
				)}
				data-point-field={field}
			>
				{caption ? (
					<div className="flex min-w-0 flex-col items-start text-left leading-tight">
						<span className="text-muted-foreground max-w-full truncate text-[9px] font-medium tracking-wide uppercase">{caption}</span>
						<span className="text-foreground max-w-full truncate text-xs font-medium">
							<SelectValue />
						</span>
					</div>
				) : (
					<SelectValue />
				)}
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => (
					<SelectItem key={o} value={o} className="text-xs">
						{label ? label(o) : o}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function Results({ jobs, kind, scrollToNew = false }: { jobs: PointJob[]; kind: Kind; scrollToNew?: boolean }) {
	const box = useRef<HTMLDivElement>(null);
	const newest = jobs[0]?.id;
	useEffect(() => {
		if (newest && scrollToNew) box.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
	}, [newest, scrollToNew]);
	if (!jobs.length) return null;
	return (
		<div ref={box} className="px-2 pt-2 pb-3" data-point-results>
			<GenList kind={kind === "audio" ? "audio" : kind === "video" ? "video" : "image"}>
				{jobs.map((j) => (
					<ResultCard key={j.id} job={j} />
				))}
			</GenList>
		</div>
	);
}

/** A result stays here until taken (gen-card.tsx): «Add to timeline», Show in Media, a drag or a double-click. */
function ResultCard({ job }: { job: PointJob }) {
	const t = useT();
	const forget = usePoint((s) => s.forget);
	const active = job.state === "queued" || job.state === "running";
	const stop = () =>
		void usePoint
			.getState()
			.cancel(job.id)
			.then(() => {
				const now = usePoint.getState().jobs.find((j) => j.id === job.id);
				if (now?.state !== "failed" || now.error !== "Cancelled") return;
				const modal = (now.backend ?? now.input?.backend) === "modal";
				if (modal && (now.chargePending || (now.chargedUsd ?? 0) > 0)) return;
				forget(job.id);
			})
			.catch((e) => toast.error((e as Error).message));
	const { id } = job;
	const chargePending = job.state === "failed" && job.chargePending === true;
	useEffect(() => {
		if (!chargePending) return;
		const recheck = () => void usePoint.getState().refreshCharge(id);
		const soon = window.setTimeout(recheck, 2_000);
		const later = window.setTimeout(recheck, 5_000);
		return () => {
			window.clearTimeout(soon);
			window.clearTimeout(later);
		};
	}, [id, chargePending]);
	const [adding, setAdding] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const action = useRef(false);
	const ready = job.state === "succeeded" && job.files.length > 0;
	const modelId = jobModelId(job);
	const title = modelName(modelId, job.title);
	const src = ready ? `/api/cloud/file/${job.id}/0` : null;
	const fileName = job.files[0]?.name ?? `${job.prompt.slice(0, 40) || title}`;
	const name = job.input?.name?.trim() || job.prompt.trim() || title;
	const runAction = async (run: () => Promise<PointJob | undefined>) => {
		if (action.current) return;
		action.current = true;
		setSubmitting(true);
		try {
			const next = await run();
			if (next) revealGeneration(next.id);
		} catch (error) {
			if ((error as Error).name !== "AbortError") toast.error(t((error as Error).message));
		} finally {
			action.current = false;
			setSubmitting(false);
		}
	};
	const another = () => void runAction(() => newPointVariant(job));
	const add = async (where: "timeline" | "media") => {
		setAdding(true);
		try {
			if (where === "timeline") await resultToTimeline(job);
			else {
				const asset = await resultToMedia(job);
				toast.success(t("{name} added to Media", { name: asset.name }));
				useAssetsPanelStore.getState().requestRevealMedia(asset.id);
			}
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			setAdding(false);
		}
	};
	const activity = active ? pointJobActivity(job, t) : null;
	const state = job.state === "succeeded" ? "done" : activity?.queued ? "queued" : job.state;
	const error =
		job.state === "failed"
			? t((job.error ?? "Failed").split("\n\nDetails:")[0].split("\n")[0]).replace(/,? then press Retry\./, ".")
			: undefined;
	const price = pointJobPrice(job, t);
	const showCharge = job.state === "failed" && (job.backend ?? job.input?.backend) === "modal" && !modelId.startsWith("own/");
	return (
		<GenCard
			kind={job.kind === "audio" ? "audio" : job.kind === "video" ? "video" : "image"}
			state={state}
			name={name}
			meta={[
				<span key="m" title={modelId} data-point-model={modelId}>
					{title}
				</span>,
				job.duration && job.kind !== "image" ? t("{s} s", { s: job.duration }) : "",
				price,
			]}
			url={src}
			progress={job.progress}
			stage={activity ? [activity.label, activity.detail && activity.queued ? activity.detail : ""].filter(Boolean).join(" · ") : undefined}
			error={error}
			busy={adding || submitting}
			extra={
				<>
					{showCharge && (
						<p className="text-muted-foreground text-[11px] leading-4" data-point-charged>
							{t("Charged {amount}", { amount: price })}
						</p>
					)}
					{job.note && (
						<p className="text-muted-foreground text-[11px] leading-4" data-point-note>
							{t(job.note)}
						</p>
					)}
				</>
			}
			failedAction={
				EMPTY_BALANCE.test(job.error ?? "") && job.prompt?.trim() ? (
					<Button
						size="sm"
						variant="outline"
						className="h-7 min-w-0 px-2.5 text-xs"
						title={t("Find it free on the web")}
						onClick={() => useAssetsPanelStore.getState().searchMedia(job.prompt)}
						data-point-free
					>
						<span className="truncate">{t("Find it free on the web")}</span>
					</Button>
				) : job.input ? (
					<Button
						size="sm"
						variant="outline"
						disabled={submitting}
						onClick={job.terminal ? another : () => void runAction(() => usePoint.getState().retry(job.id))}
						data-point-retry
					>
						{t(job.terminal ? "New variant" : "Retry")}
					</Button>
				) : null
			}
			onAdd={job.kind !== "audio" ? () => void add("timeline") : undefined}
			addLabel={job.replaces ? "Replace the picture" : "Add to timeline"}
			addTitle={job.replaces ? "Put it in the picture's place" : undefined}
			onReveal={() => void add("media")}
			revealLabel="Show existing result in Media"
			hand={ready && job.kind !== "audio" ? () => resultToMedia(job) : undefined}
			onAnother={ready && job.input && !submitting ? another : undefined}
			anotherLabel="New variant"
			download={src ? { url: src, name: fileName } : undefined}
			onRemove={() => {
				if (active) stop();
				else forget(job.id);
			}}
			removeLabel="Hide result"
			onStop={stop}
			dragData={
				ready
					? {
							id: job.id,
							type: "source-file",
							name: job.prompt.slice(0, 40) || title,
							mediaType: job.kind,
							dur: job.kind === "image" ? 0 : (job.duration ?? 5),
							take: () => resultToMedia(job),
						}
					: undefined
			}
			attrs={{ "data-point-result": job.id, "data-point-state": job.state, title: undefined }}
			addAttrs={{ "data-point-to-timeline": "" }}
			revealAttrs={{ "data-point-to-media": "" }}
			stopAttrs={{ "data-point-cancel": "" }}
			removeAttrs={{ "data-point-dismiss": "" }}
		/>
	);
}

"use client";

// AI video (Media → Generate → AI video): all 8 real video modes (text, image, frames, reference, motion, edit, avatar,
// extend) powered by Modal & WaveSpeed schemas:
//  - Single unified AttachmentComposer ('+' → Timeline / Media pool / Computer + drag-drop + paste) inside PromptComposer
//  - Zero stacked Reference Picture / Clip / Sound skyscraper cards or repetitive Media | Timeline | File walls
//  - State-driven ToolLayout (composerMode="unified"): full-window 2-zone composer before 1st result → resizable split after
//  - Zero silent loss on mode/model/provider switch; external project-scoped drafts survive panel↔window & project switches
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	AlertCircleIcon,
	ArrowDown01Icon,
	AspectRatioIcon,
	Clock01Icon,
	Film01Icon,
	Forward01Icon,
	FullScreenIcon,
	Image01Icon,
	Layers01Icon,
	Motion01Icon,
	PaintBrush01Icon,
	Settings01Icon,
	SlidersHorizontalIcon,
	SparklesIcon,
	TextIcon,
	UserAiIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useChangePulse } from "@/generate/components/value-pulse";
import { useDraft } from "@/generate/run";
import { useHandover } from "@/generate/handover";
import { useEditor } from "@/editor/use-editor";
import { openFalSettings, useKeys } from "@/fal/client";
import { usd } from "@/fal/models";
import {
	asVideoModel,
	KIE_ONLY_MODES,
	lengthFromInput,
	priceParts,
	takesPrompt,
	VIDEO_MODES,
	videoDefaults,
	videoDefaultsOf,
	type VideoMode,
	type VideoModel,
	videoModel,
	videoModelsFor,
	videoModes,
	type VideoOptions,
	videoProblem,
} from "@/fal/video";
import { useLang, useT } from "@/i18n";
import HandoffPanel from "@/web/handoff/panel";
import { cn } from "@/utils/ui";
import { ModelPicker, type ModelOption } from "./model-picker";
import { type PointInput, type PointModel, pointModels, pointUpload, usePoint } from "../client";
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
import { asModel, useSchemaRun } from "./schema-form";
import { Choice, describe, MISSING_REFERENCE, resolveSourceUpload, type Source, sourceKey, sourceSig, type SourceType } from "./source-pick";
import { ActiveJobLine } from "./active-job";
import { chooseHere } from "@/settings/project-defaults";
import { EnginePill, GenerationActions, GenerationProblem, PromptComposer } from "./generation-actions";

const MODE_ICON: Record<VideoMode, Parameters<typeof HugeiconsIcon>[0]["icon"]> = {
	text: TextIcon,
	image: Image01Icon,
	frames: Film01Icon,
	reference: Layers01Icon,
	motion: Motion01Icon,
	edit: PaintBrush01Icon,
	avatar: UserAiIcon,
	extend: Forward01Icon,
};

const PLACEHOLDERS: Record<VideoMode, string> = {
	text: "What happens in the shot: subject, action, camera, light, style…",
	image: "How the picture moves: action, camera, mood…",
	frames: "What happens between the two frames…",
	reference: "The new scene with your subjects or style…",
	motion: "Optional: the scene, the look, the light…",
	edit: "What to change: «anime style», «a sunset sky», «winter»…",
	avatar: "Optional: the mood, gestures, camera…",
	extend: "What happens next: the action, the camera, the mood…",
};

/** Maps every VideoMode + fixed model capabilities to explicit AttachmentRoleSpec[] for the unified AttachmentComposer. */
export function fixedVideoAttachmentRoles(
	mode: VideoMode,
	model?: Pick<VideoModel, "maxImages" | "picture">,
): AttachmentRoleSpec[] {
	switch (mode) {
		case "text":
			return [];
		case "image":
			return [{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true }];
		case "frames":
			return [
				{ id: "first_frame", label: "First frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
				{ id: "last_frame", label: "Last frame", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
			];
		case "reference":
			return [
				{
					id: "ref_image",
					label: "Reference",
					accept: ["image"],
					max: model?.maxImages ?? 4,
					required: true,
					allowPlayheadFrame: true,
				},
			];
		case "extend":
			return [{ id: "video", label: "Source clip", accept: ["video"], max: 1, required: true }];
		case "edit":
			return [
				{ id: "video", label: "Source video", accept: ["video"], max: 1, required: true },
				...(model?.picture
					? [{ id: "first_frame", label: "Style / Reference", accept: ["image" as const], max: 1, required: false, allowPlayheadFrame: true }]
					: []),
			];
		case "motion":
			return [
				{ id: "first_frame", label: "Subject", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
				{ id: "video", label: "Motion reference", accept: ["video"], max: 1, required: true },
			];
		case "avatar":
			return [
				{ id: "first_frame", label: "Portrait", accept: ["image"], max: 1, required: true, allowPlayheadFrame: true },
				{ id: "audio", label: "Voice audio", accept: ["audio"], max: 1, required: true, allowRecord: true },
			];
	}
}

/** Focus the handover's prompt until the user chooses another control. */
function focusHandoverPrompt(getForm: () => HTMLDivElement | null, mode: VideoMode) {
	const previous = document.activeElement;
	const listeners = new AbortController();
	let frame: number;
	let focusedPrompt: HTMLTextAreaElement | undefined;
	let observer: MutationObserver | undefined;
	const cancel = () => {
		window.cancelAnimationFrame(frame);
		listeners.abort();
		observer?.disconnect();
	};
	const capture = { capture: true, signal: listeners.signal };
	document.addEventListener("pointerdown", cancel, capture);
	document.addEventListener("keydown", cancel, capture);
	document.addEventListener(
		"focusin",
		(event) => {
			if (event.target !== focusedPrompt) cancel();
		},
		capture,
	);
	document.addEventListener("visibilitychange", cancel, capture);

	const focus = () => {
		const form = getForm();
		const tool = form?.closest<HTMLElement>("[data-video-composer]");
		if (!form || tool?.dataset.videoModeNow !== mode) return cancel();
		const prompt = form.querySelector<HTMLTextAreaElement>("[data-point-field=prompt]");
		if (!prompt?.getClientRects().length || prompt.disabled) {
			if (!focusedPrompt) cancel();
			return;
		}
		const active = document.activeElement;
		if (active !== previous && active !== document.body) return cancel();
		if (active?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=combobox], [role=listbox]")) return cancel();
		const activeDialog = active?.closest("[role=dialog], [role=alertdialog]");
		if (activeDialog && !activeDialog.contains(tool)) return cancel();
		if (document.querySelector('[role=dialog][aria-modal=true][data-state=open], [role=alertdialog][data-state=open]')) return cancel();

		focusedPrompt = prompt;
		prompt.focus({ preventScroll: true });
		if (document.activeElement !== prompt || observer) return cancel();
		observer = new MutationObserver(() => {
			if (focusedPrompt?.isConnected) return;
			window.cancelAnimationFrame(frame);
			frame = window.requestAnimationFrame(focus);
		});
		observer.observe(form, { childList: true, subtree: true });
	};
	frame = window.requestAnimationFrame(() => {
		frame = window.requestAnimationFrame(focus);
	});
	return cancel;
}

const perSecond = (v: number) => usd(v);

export function VideoComposer({
	onStart,
	results,
	resultsState,
	resultsCount,
}: {
	onStart: ReturnType<typeof usePoint.getState>["start"];
	results?: React.ReactNode;
	resultsState?: "empty" | "populated";
	resultsCount?: number;
}) {
	const t = useT();
	const ru = useLang((s) => s.lang === "ru");
	const modePanelId = useId();
	const editor = useEditor();
	const prefs = usePoint((s) => s.video);
	const setPrefs = usePoint((s) => s.setVideo);
	const allJobs = usePoint((s) => s.jobs);

	const [draft] = useState(() => {
		const d = usePoint.getState().draft;
		return d?.kind === "video" ? d : null;
	});
	useEffect(() => {
		if (draft) usePoint.getState().setDraft(null);
	}, [draft]);

	const keys = useKeys();
	const connected = usePoint((state) => state.status?.backend);
	const backend = connected ?? keys?.backend ?? "modal";
	const [available, setAvailable] = useState<{ backend: typeof backend; rows: PointModel[] } | null>(null);
	const savedMode: VideoMode = prefs.mode ?? "text";
	const liveModels = available?.backend === backend ? available.rows : null;
	const allModeMeta = useMemo(() => [...VIDEO_MODES, ...KIE_ONLY_MODES], []);
	const modes = liveModels?.length
		? allModeMeta.filter((item) => liveModels.some((model) => model.mode === item.id))
		: videoModes({ kie: false, backend });
	const modeSupported = modes.some((item) => item.id === savedMode);
	const unsupportedModeMeta = !modeSupported ? (allModeMeta.find((item) => item.id === savedMode) ?? null) : null;
	const mode: VideoMode = modeSupported ? savedMode : (modes[0]?.id ?? "text");
	const list = useMemo(() => videoModelsFor(mode, { kie: false, backend }), [mode, backend]);

	useEffect(() => {
		let off = false;
		pointModels("video", "all", backend)
			.then((rows) => {
				if (!off) setAvailable({ backend, rows });
			})
			.catch((e) => {
				if (!off) toast.error(e instanceof Error ? e.message : String(e));
			});
		return () => {
			off = true;
		};
	}, [backend]);

	const modelPref = backend === "modal" ? mode : `wavespeed:${mode}`;
	const servedRows = unsupportedModeMeta ? [] : (liveModels?.filter((model) => model.mode === mode) ?? []);
	const pickedRow = servedRows.find((row) => row.id === prefs.models?.[modelPref]) ?? servedRows.find((row) => row.default) ?? servedRows[0];
	const wsRow = !unsupportedModeMeta && pickedRow?.fields?.length ? pickedRow : undefined;
	const model: VideoModel =
		(wsRow ? asVideoModel(asModel(wsRow, "video", mode)) : null) ??
		list.find((item) => item.id === prefs.models?.[modelPref]) ??
		(videoModel(videoDefaultsOf({ kie: false, backend })[mode]) as VideoModel);

	const form = useRef<HTMLDivElement>(null);
	const setMode = (m: VideoMode) => {
		setPrefs({ mode: m });
		window.requestAnimationFrame(() => {
			form.current?.scrollTo({ top: 0 });
			form.current?.scrollIntoView({ block: "start" });
		});
	};
	const setModel = (id: string) => {
		setPrefs({ models: { [modelPref]: id } });
		if (mode === "text") void chooseHere("video", id).catch(() => {});
	};

	const [prompt, setPrompt] = useDraft("video.prompt", "");
	// biome-ignore lint/correctness/useExhaustiveDependencies: the home page's request is taken once
	useEffect(() => {
		if (draft?.prompt) setPrompt(draft.prompt);
	}, [draft]);

	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const activeProject = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);
	const portrait = !canvas || canvas.height >= canvas.width;

	// Truthful project-scoped resultsState (includes queued, running, failed, done & saved history — NEVER GenStage.takeCount).
	const derivedJobsCount = useMemo(
		() => allJobs.filter((j) => j.projectId === (activeProject ?? "") && j.kind === "video").length,
		[allJobs, activeProject],
	);
	const effectiveResultsCount = resultsCount ?? derivedJobsCount;
	const effectiveResultsState: "empty" | "populated" = resultsState ?? (effectiveResultsCount > 0 ? "populated" : "empty");

	// External project-scoped drafts (survive panel → window → other AI → Bring back and project switches).
	const [set, setSet] = useDraft<VideoOptions>("video.options", {});
	const [seed, setSeed] = useDraft("video.seed", "");
	const [negative, setNegative] = useDraft("video.negative", "");
	const [more, setMore] = useDraft("video.more", false);

	// Shared unified attachment list with `useSchemaRun` (so catalog load & backend switch NEVER lose attachments!).
	const [storedAttachments, setStoredAttachments] = useDraft<AttachedItem[]>("ws.video.attachments", []);
	// Legacy draft keys kept read-only for seamless 1-time migration.
	const [legacyStart, setLegacyStart] = useDraft<Source | null>("video.start", null);
	const [legacyEnd, setLegacyEnd] = useDraft<Source | null>("video.end", null);
	const [legacyRefs, setLegacyRefs] = useDraft<Source[]>("video.refs", []);
	const [legacyClip, setLegacyClip] = useDraft<Source | null>("video.clip", null);
	const [legacySound, setLegacySound] = useDraft<Source | null>("video.sound", null);
	const [busy, setBusy] = useState(false);

	const rawAttachments = useMemo((): AttachedItem[] => {
		if (storedAttachments.length > 0) return storedAttachments;
		const migrated: AttachedItem[] = [];
		if (legacyStart) migrated.push({ uid: makeAttachmentUid(), source: legacyStart, roleId: "first_frame", status: "ready" });
		if (legacyEnd) migrated.push({ uid: makeAttachmentUid(), source: legacyEnd, roleId: "last_frame", status: "ready" });
		for (const r of legacyRefs) {
			if (r) migrated.push({ uid: makeAttachmentUid(), source: r, roleId: "ref_image", status: "ready" });
		}
		if (legacyClip) migrated.push({ uid: makeAttachmentUid(), source: legacyClip, roleId: "video", status: "ready" });
		if (legacySound) migrated.push({ uid: makeAttachmentUid(), source: legacySound, roleId: "audio", status: "ready" });
		return migrated;
	}, [storedAttachments, legacyStart, legacyEnd, legacyRefs, legacyClip, legacySound]);

	const clearLegacyInputs = useCallback(() => {
		if (legacyStart) setLegacyStart(null);
		if (legacyEnd) setLegacyEnd(null);
		if (legacyRefs.length) setLegacyRefs([]);
		if (legacyClip) setLegacyClip(null);
		if (legacySound) setLegacySound(null);
	}, [legacyClip, legacyEnd, legacyRefs.length, legacySound, legacyStart, setLegacyClip, setLegacyEnd, setLegacyRefs, setLegacySound, setLegacyStart]);

	const handleFixedAttachmentsChange = useCallback(
		(next: AttachedItem[]) => {
			setStoredAttachments(next.map(({ incompatibleReason: _reason, ...rest }) => rest));
			clearLegacyInputs();
		},
		[clearLegacyInputs, setStoredAttachments],
	);

	// Handover from result card / Media / Timeline into unified attachment list.
	const handed = useHandover((h) => (h.pending?.projectId === activeProject ? h.pending : null));
	const cancelPromptFocus = useRef<(() => void) | undefined>(undefined);
	useEffect(() => () => cancelPromptFocus.current?.(), []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new hand-over is the reason
	useEffect(() => {
		if (!handed) return;
		useHandover.setState({ pending: null });
		const media = (id: string): Source => {
			const range = handed.clipRanges?.[id];
			return { from: "media", id, ...(range && { trim: { from: range.from, length: range.to - range.from } }) };
		};
		setMode(handed.mode);
		const next: AttachedItem[] = [];
		if (handed.mode === "reference") {
			for (const id of handed.pictures) {
				next.push({ uid: makeAttachmentUid(), source: media(id), roleId: "ref_image", status: "ready" });
			}
		} else {
			if (handed.pictures[0]) next.push({ uid: makeAttachmentUid(), source: media(handed.pictures[0]), roleId: "first_frame", status: "ready" });
			if (handed.mode === "frames" && handed.pictures[1]) {
				next.push({ uid: makeAttachmentUid(), source: media(handed.pictures[1]), roleId: "last_frame", status: "ready" });
			}
		}
		if (handed.clips[0]) next.push({ uid: makeAttachmentUid(), source: media(handed.clips[0]), roleId: "video", status: "ready" });
		if (handed.sounds?.[0]) next.push({ uid: makeAttachmentUid(), source: media(handed.sounds[0]), roleId: "audio", status: "ready" });
		setStoredAttachments(next);
		clearLegacyInputs();
		cancelPromptFocus.current?.();
		cancelPromptFocus.current = focusHandoverPrompt(() => form.current, handed.mode);
	}, [handed?.at]);

	const running = useRef(false);
	const lastStart = useRef(0);
	const lastSig = useRef("");
	const uploaded = useRef(new Map<string, { id: string; seconds?: number }>());

	const resolveType = useCallback(
		(source: Source) => mediaTypeOfSource(source, assets, tracks),
		[assets, tracks],
	);
	const resolveMeta = useCallback((source: Source) => sourceMetadataOf(source, assets), [assets]);

	const fixedRoles = useMemo(
		() => (unsupportedModeMeta ? [] : fixedVideoAttachmentRoles(mode, model)),
		[unsupportedModeMeta, mode, model],
	);
	const reconciledFixed = useMemo(
		() => reconcileAttachmentsForModel(rawAttachments, fixedRoles, resolveType),
		[rawAttachments, fixedRoles, resolveType],
	);
	const fixedValidation = useMemo(
		() => validateAttachments(reconciledFixed, fixedRoles, resolveType, { getMetadata: resolveMeta }),
		[reconciledFixed, fixedRoles, resolveType, resolveMeta],
	);
	const fixedRoleById = useMemo(() => new Map(fixedRoles.map((r) => [r.id, r])), [fixedRoles]);
	const fixedMissingReference = reconciledFixed.some(
		(item) => fixedRoleById.has(item.roleId) && (item.status === "missing" || resolveType(item.source) === null),
	);

	// Strictly pull ONLY validated sendable items per role — incompatible/overflow items are NEVER silently sent!
	const start = fixedValidation.sendableByRole.first_frame?.[0]?.source ?? null;
	const end = fixedValidation.sendableByRole.last_frame?.[0]?.source ?? null;
	const refs = (fixedValidation.sendableByRole.ref_image ?? []).map((item) => item.source);
	const clip = fixedValidation.sendableByRole.video?.[0]?.source ?? null;
	const sound = fixedValidation.sendableByRole.audio?.[0]?.source ?? null;

	const base = videoDefaults(model, portrait);
	const withPrompt = takesPrompt(model);
	const pick = <T,>(value: T | undefined, list?: T[]) => (value !== undefined && (!list || list.includes(value)) ? value : undefined);
	const options: VideoOptions = {
		prompt,
		duration: pick(set.duration, model.durations) ?? base.duration,
		aspect: pick(set.aspect, model.aspects) ?? base.aspect,
		resolution: pick(set.resolution, model.resolutions) ?? base.resolution,
		audio: model.sound ? (set.audio ?? base.audio) : undefined,
		orientation: model.orientation ? (set.orientation ?? "video") : undefined,
		keepSound: model.keepSound ? (set.keepSound ?? true) : undefined,
		seed: model.seed && /^\d+$/.test(seed.trim()) ? Number(seed.trim()) : undefined,
		negative: model.negative ? negative : undefined,
	};
	const change = (patch: VideoOptions) => setSet((cur) => ({ ...cur, ...patch }));

	useEditor((e) => `${e.media.getAssets().length}|${e.selection.getSelectedElements().map((s) => s.elementId).join(",")}`);
	const input =
		mode === "avatar"
			? describe(editor, sound, "audio")
			: mode === "motion" || mode === "edit"
				? describe(editor, clip, "video")
				: null;
	if (input?.seconds !== undefined) options.inputSeconds = input.seconds;
	if (mode === "reference") options.images = refs.length;
	const have = {
		image: !!describe(editor, start, "image"),
		end: !!describe(editor, end, "image"),
		images: refs.length,
		video: !!describe(editor, clip, "video"),
		audio: !!describe(editor, sound, "audio"),
	};
	const uses = { start: mode === "image" || mode === "frames" || mode === "motion" || mode === "avatar" || (mode === "edit" && !!model.picture) };
	const fixedAttachmentBlocker = !fixedValidation.canSend && fixedValidation.blockingReason
		? localizeAttachmentMessage(fixedValidation.blockingReason, t)
		: null;
	const problem = videoProblem(model, options, have);
	const cost = priceParts(model, options);

	// Schema-driven form (handles live Modal & WaveSpeed models with exact semantic fields & SchemaRows).
	const run = useSchemaRun(wsRow, {
		kind: "video",
		mode,
		prompt,
		setPrompt,
		placeholder: PLACEHOLDERS[mode],
		portrait,
		onStart,
	});

	const send = async (s: Source | null, type: SourceType): Promise<{ id: string; seconds?: number } | undefined> => {
		if (!s) return undefined;
		const key = `${type}|${sourceKey(s)}`;
		const hit = uploaded.current.get(key);
		if (hit) return hit;
		const { file, trim } = await resolveSourceUpload(editor, s, t(MISSING_REFERENCE));
		const sent = await pointUpload(file, type, trim);
		uploaded.current.set(key, sent);
		return sent;
	};

	const fixedCanGenerate =
		!unsupportedModeMeta &&
		backend !== "wavespeed" &&
		!problem &&
		fixedValidation.canSend &&
		!fixedMissingReference;

	const generate = async () => {
		const sig = JSON.stringify([mode, model?.id, prompt, options, ...[start, end, clip, sound, ...refs].map(sourceSig)]);
		if (!fixedCanGenerate || running.current || (sig === lastSig.current && Date.now() - lastStart.current < 1000)) return;
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		running.current = true;
		lastStart.current = Date.now();
		lastSig.current = sig;
		setBusy(true);
		try {
			const ids = (s?: { id: string }) => (s ? [s.id] : undefined);
			const startUp = uses.start ? await send(start, "image") : undefined;
			const endUp = mode === "frames" ? await send(end, "image") : undefined;
			const refUps = mode === "reference" ? await Promise.all(refs.map((r) => send(r, "image"))) : [];
			const clipUp = mode === "motion" || mode === "edit" || mode === "extend" ? await send(clip, "video") : undefined;
			const soundUp = mode === "avatar" ? await send(sound, "audio") : undefined;
			const request: PointInput = {
				kind: "video",
				backend,
				mode,
				model: model.id,
				prompt: withPrompt ? prompt.trim() : "",
				...(options.duration && !lengthFromInput(mode) ? { duration_seconds: options.duration } : {}),
				...(options.aspect ? { aspect_ratio: options.aspect } : {}),
				...(options.resolution ? { quality: options.resolution } : {}),
				...(options.audio !== undefined ? { generate_audio: options.audio } : {}),
				...(options.seed !== undefined ? { seed: options.seed } : {}),
				...(options.negative?.trim() ? { negative_prompt: options.negative.trim() } : {}),
				...(options.orientation ? { character_orientation: options.orientation } : {}),
				...(options.keepSound !== undefined ? { keep_sound: options.keepSound } : {}),
				...(startUp ? { image_asset_ids: ids(startUp) } : {}),
				...(endUp ? { end_image_asset_ids: ids(endUp) } : {}),
				...(refUps.length ? { reference_asset_ids: refUps.map((r) => (r as { id: string }).id) } : {}),
				...(clipUp ? { video_asset_ids: ids(clipUp), ...(clipUp.seconds ? { reference_video_duration_seconds: clipUp.seconds } : {}) } : {}),
				...(soundUp ? { audio_asset_ids: ids(soundUp), ...(soundUp.seconds ? { reference_audio_duration_seconds: soundUp.seconds } : {}) } : {}),
			};
			const still =
				uses.start && start?.from === "clip" && start.type === "image" && start.trackId
					? { trackId: start.trackId, elementId: start.elementId }
					: undefined;
			if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
			await onStart(request, { projectId, sceneId, ...(still && { replaces: still }) });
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

	const rateText = (m: VideoModel) =>
		m.priceOf ? t("{price} per clip", { price: usd(priceParts(m, options).total) }) : t("{price}/s", { price: perSecond(priceParts(m, options).rate) });
	const perSecondOf = (m: VideoModel) => {
		const p = priceParts(m, options);
		const v = m.priceOf ? p.total / Math.max(1, p.seconds) : p.rate;
		return v > 0 && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
	};
	const rows = [...list].sort((a, b) => perSecondOf(a) - perSecondOf(b));
	const rowPrice = (m: PointModel) => {
		const known = m.api === "kie" ? list.find((x) => x.id === m.id) : undefined;
		if (m.api === "own") return "";
		return known
			? rateText(known)
			: m.usd
				? m.unit === "second"
					? t("{price}/s", { price: perSecond(m.usd) })
					: t("{price} per clip", { price: usd(m.usd) })
				: "";
	};
	const refHint =
		mode === "reference" && model.refName
			? t("Name them in the text as {names}.", { names: [1, 2].map((n) => model.refName?.replace("{n}", String(n))).join(", ") })
			: "";
	const fromInput = lengthFromInput(mode);
	const activeMode = unsupportedModeMeta ?? modes.find((m) => m.id === mode) ?? modes[0];
	const activeProvider = wsRow?.api ?? backend;

	const reset = () => {
		setPrompt("");
		setSet({});
		setSeed("");
		setNegative("");
		setMore(false);
		setStoredAttachments([]);
		clearLegacyInputs();
		run?.reset();
	};

	const hasFixedSettings = Boolean(
		model.aspects?.length ||
			(!fromInput && (model.durations?.length ?? 0) > 1) ||
			(model.resolutions?.length ?? 0) > 1 ||
			model.orientation ||
			model.sound ||
			model.keepSound,
	);
	const modifiedFixedMoreCount = Number(Boolean(model.negative && negative.trim())) + Number(Boolean(model.seed && seed.trim()));

	const priceSignature = run
		? `${wsRow?.id ?? model.id}|${run.label}`
		: `${model.id}|${options.duration ?? ""}|${options.resolution ?? ""}|${cost.total.toFixed(4)}`;
	const pricePulse = useChangePulse(priceSignature);

	const providerName = backend === "wavespeed" ? "WaveSpeed" : "Modal";
	const unsupportedReason = unsupportedModeMeta
		? t("{mode} is unavailable on {provider}.", { mode: t(unsupportedModeMeta.label), provider: providerName })
		: "";
	const fixedProblemText = fixedMissingReference
		? t(MISSING_REFERENCE)
		: fixedAttachmentBlocker
			? fixedAttachmentBlocker
			: problem
				? t(problem.text, problem.vars)
				: "";

	const showRunProblem = Boolean(!unsupportedModeMeta && run?.problem && (run.missingReference || prompt.trim() || mode !== "text"));
	const showFixedProblem = Boolean(
		!unsupportedModeMeta && !run && fixedProblemText && (fixedMissingReference || (withPrompt && prompt.trim()) || mode !== "text"),
	);
	const disabledReason = !busy && !run?.busy && !showRunProblem && !showFixedProblem
		? unsupportedReason
			? unsupportedReason
			: run
				? !run.ready
					? (run.problem ?? t("Checking price…"))
					: ""
				: backend === "wavespeed"
					? t("Loading models…")
					: fixedProblemText
		: "";

	const showFixedAttachmentStrip = fixedRoles.length > 0 || reconciledFixed.length > 0;
	const fixedAttachmentStrip = showFixedAttachmentStrip ? (
		<AttachmentComposer
			roles={fixedRoles}
			items={reconciledFixed}
			onChange={handleFixedAttachmentsChange}
			disabled={busy}
			collapseAfter={6}
		/>
	) : null;

	return (
		<ToolLayout
			composerMode="unified"
			resultsState={effectiveResultsState}
			resultsCount={effectiveResultsCount}
			className="shrink-0"
			attrs={{
				"data-video-composer": "",
				"data-video-mode-now": unsupportedModeMeta ? savedMode : mode,
				"data-video-model-now": unsupportedModeMeta ? "" : (wsRow?.id ?? model.id),
				"data-video-models": unsupportedModeMeta ? "0" : String(servedRows.length || rows.length),
				"data-video-served": unsupportedModeMeta ? "" : (servedRows.length ? mode : ""),
			}}
			results={results}
			form={
				<div ref={form} className="@container/vc flex min-w-0 shrink-0 grow flex-col gap-3 p-3 [&>*]:min-w-0 [&>*]:max-w-full" data-video-form>
					{/* Full mode names: balanced rows at compact widths, one row when every label fits. */}
					<div className="flex min-w-0 flex-col gap-1.5">
						<div className="hidden @max-[17rem]/vc:flex">
							<Select value={unsupportedModeMeta ? savedMode : mode} onValueChange={(v) => setMode(v as VideoMode)}>
								<SelectTrigger
									variant="outline"
									icon={<HugeiconsIcon icon={MODE_ICON[unsupportedModeMeta ? savedMode : mode]} className="size-3.5 text-[var(--gz-ai)]" />}
									className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] h-9 w-full rounded-xl text-xs font-medium"
									aria-label={t("Video mode")}
									data-video-mode-trigger
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{unsupportedModeMeta && (
										<SelectItem value={savedMode} disabled className="text-xs" data-video-mode-option={savedMode}>
											{t(unsupportedModeMeta.label)}
										</SelectItem>
									)}
									{modes.map((m) => (
										<SelectItem key={m.id} value={m.id} className="text-xs" data-video-mode-option={m.id}>
											{t(m.label)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div
							role="tablist"
							aria-label={t("Video mode")}
							className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] grid grid-cols-2 gap-1 rounded-xl border p-1 @min-[34rem]/vc:grid-cols-4 @min-[60rem]/vc:grid-cols-8 @max-[17rem]/vc:hidden"
						>
							{modes.map((m, index) => {
								const active = !unsupportedModeMeta && mode === m.id;
								return (
									<button
										key={m.id}
										type="button"
										role="tab"
										aria-selected={active}
										id={modePanelId + "-tab-" + m.id}
										aria-controls={modePanelId}
										tabIndex={active || (!!unsupportedModeMeta && index === 0) ? 0 : -1}
										title={t(m.note)}
										onClick={() => setMode(m.id)}
										onKeyDown={(event) => {
											if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
											const rail = event.currentTarget.parentElement;
											if (!rail) return;
											const direction = getComputedStyle(rail).direction === "rtl" ? -1 : 1;
											const next = event.key === "Home" ? 0
												: event.key === "End" ? modes.length - 1
													: event.key === "ArrowRight" ? (index + direction + modes.length) % modes.length
														: event.key === "ArrowLeft" ? (index - direction + modes.length) % modes.length
															: null;
											if (next === null) return;
											event.preventDefault();
											event.stopPropagation();
											rail.querySelectorAll<HTMLButtonElement>("[data-video-mode]")[next]?.focus({ preventScroll: true });
											setMode(modes[next].id);
										}}
										data-video-mode={m.id}
										className={cn(
											"flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
											active
												? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground shadow-2xs"
												: "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground",
										)}
									>
										<HugeiconsIcon icon={MODE_ICON[m.id]} className={cn("size-3.5 shrink-0", active ? "text-[var(--gz-ai)]" : "opacity-80")} />
										<span className="whitespace-nowrap leading-tight">{t(m.label)}</span>
									</button>
								);
							})}
						</div>
						{activeMode && (
							<p className="text-muted-foreground min-w-0 px-0.5 text-[11px] leading-snug" data-video-mode-guide>
								{t(activeMode.note)}
							</p>
						)}
					</div>

					{/* Clear provider notice when a mode (e.g. Restyle/edit on Modal) has 0 models on the active backend, keeping attachments visible */}
					{unsupportedModeMeta && (
						<div
							role="status"
							data-video-backend-notice={savedMode}
							className="border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
						>
							<div className="flex min-w-0 flex-1 items-start gap-2">
								<HugeiconsIcon icon={AlertCircleIcon} className="text-caution mt-0.5 size-4 shrink-0" />
								<span className="text-foreground/90 min-w-0 leading-snug">
									{t("{mode} is unavailable on {provider}. Switch provider in Settings or pick another mode — your attachments are kept.", {
										mode: t(unsupportedModeMeta.label),
										provider: providerName,
									})}
								</span>
							</div>
							<Button size="sm" variant="outline" className="h-7 shrink-0 rounded-lg px-2.5 text-[11px]" onClick={openFalSettings} data-ai-open-settings>
								{t("Open Settings")}
							</Button>
						</div>
					)}

					{/* 2-zone @container/composer workspace: Prompt + unified AttachmentComposer on left, compact Model + Key Params on right */}
					<div
						data-composer-grid=""
						id={modePanelId}
						role="tabpanel"
						aria-labelledby={!unsupportedModeMeta ? modePanelId + "-tab-" + mode : undefined}
						className="grid min-w-0 grid-cols-1 gap-3 @min-[50rem]/composer:grid-cols-[minmax(0,1.45fr)_minmax(18rem,23rem)] @min-[50rem]/composer:items-start"
					>
						<div data-composer-primary="" className="flex min-w-0 flex-col gap-2.5">
							{!unsupportedModeMeta && (run?.hasPrompt ?? withPrompt) && (
								<HandoffPanel side="mac" kind="video" prompt={prompt} ru={ru} onPrompt={setPrompt} />
							)}
							{unsupportedModeMeta ? (
								<PromptComposer
									kind="video"
									value={prompt}
									onChange={setPrompt}
									placeholder={t(PLACEHOLDERS[savedMode])}
									maxLength={2000}
									videoField
									attachments={fixedAttachmentStrip}
								/>
							) : run ? (
								run.primary
							) : withPrompt ? (
								<PromptComposer
									kind="video"
									value={prompt}
									onChange={setPrompt}
									placeholder={t(PLACEHOLDERS[mode])}
									maxLength={model.maxPrompt ?? 2000}
									videoField
									hint={refHint || undefined}
									attachments={fixedAttachmentStrip}
									onSubmit={fixedCanGenerate && !busy ? () => void generate() : undefined}
								/>
							) : (
								fixedAttachmentStrip && (
									<div
										className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] flex min-w-0 flex-col gap-2 rounded-xl border p-3 shadow-2xs"
										data-media-only-attachments=""
										data-prompt-attachments=""
									>
										<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
										{fixedAttachmentStrip}
									</div>
								)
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
								{!unsupportedModeMeta && (
									<ModelPicker
										kind="video"
										value={wsRow?.id ?? model.id}
										onChange={setModel}
										models={
											servedRows.length
												? servedRows.map((row): ModelOption => {
														const priceLabel = rowPrice(row);
														return {
															id: row.id,
															title: row.title,
															note: row.note,
															provider: row.api ?? "modal",
															usd: row.usd,
															maker: row.maker,
															priceLabel,
															detail: [row.maker, priceLabel].filter(Boolean).join(" · "),
															recommended: row.default,
														};
													})
												: rows.map((row): ModelOption => {
														const priceLabel = String(row.id).startsWith("own/") ? "" : rateText(row);
														return {
															id: row.id,
															title: row.title,
															note: row.note,
															provider: backend,
															maker: row.maker,
															priceLabel,
															detail: priceLabel ? `${row.maker} · ${priceLabel}` : row.maker,
														};
													})
										}
									/>
								)}
							</div>

							{!unsupportedModeMeta && run && run.controls}

							{!unsupportedModeMeta && !run && (
								<>
									{hasFixedSettings && (
										<div className="flex min-w-0 flex-col gap-2" data-studio-section="settings" data-primary-params="">
											{(model.aspects?.length || (!fromInput && (model.durations?.length ?? 0) > 1) || (model.resolutions?.length ?? 0) > 1) && (
												<div className="flex flex-wrap gap-1.5">
													{!!model.aspects?.length && (
														<Choice
															field="aspect"
															title={t("Frame shape")}
															icon={AspectRatioIcon}
															caption={t("Ratio")}
															value={options.aspect ?? ""}
															options={model.aspects}
															label={(v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v)}
															onChange={(v) => change({ aspect: v })}
														/>
													)}
													{!fromInput && (model.durations?.length ?? 0) > 1 && (
														<Choice
															field="duration"
															title={t("Clip length")}
															icon={Clock01Icon}
															caption={t("Length")}
															value={String(options.duration)}
															options={(model.durations ?? []).map(String)}
															label={(v) => t("{s} s", { s: v })}
															onChange={(v) => change({ duration: Number(v) })}
														/>
													)}
													{(model.resolutions?.length ?? 0) > 1 && (
														<Choice
															field="resolution"
															title={t("Resolution")}
															icon={FullScreenIcon}
															caption={t("Quality")}
															value={options.resolution ?? ""}
															options={model.resolutions ?? []}
															onChange={(v) => change({ resolution: v })}
														/>
													)}
												</div>
											)}
											{model.orientation && (
												<Choice
													field="orientation"
													title={t("Which way the character faces")}
													value={options.orientation ?? "video"}
													options={["video", "image"]}
													label={(v) => t(v === "image" ? "Faces as in the photo · up to 10 s" : "Faces as in the clip · up to 30 s")}
													onChange={(v) => change({ orientation: v === "image" ? "image" : "video" })}
												/>
											)}
											{(model.sound || model.keepSound) && (
												<div className="flex flex-wrap items-center gap-1.5 text-xs">
													{model.sound && (
														<label
															htmlFor="video-gen-audio"
															className={cn(
																"flex min-w-0 flex-1 basis-36 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
																options.audio
																	? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground"
																	: "border-border/70 bg-background/60 text-foreground/90 hover:border-[var(--gz-ai-border)] hover:bg-accent/50",
															)}
														>
															<span className="truncate">{t("Sound")}</span>
															<Switch id="video-gen-audio" checked={!!options.audio} onCheckedChange={(v) => change({ audio: v })} data-video-field="audio" />
														</label>
													)}
													{model.keepSound && (
														<label
															htmlFor="video-gen-keep"
															className={cn(
																"flex min-w-0 flex-1 basis-40 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
																(options.keepSound ?? true)
																	? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground"
																	: "border-border/70 bg-background/60 text-foreground/90 hover:border-[var(--gz-ai-border)] hover:bg-accent/50",
															)}
														>
															<span className="truncate">{t("Keep the clip's sound")}</span>
															<Switch
																id="video-gen-keep"
																checked={options.keepSound ?? true}
																onCheckedChange={(v) => change({ keepSound: v })}
																data-video-field="keep-sound"
															/>
														</label>
													)}
												</div>
											)}
										</div>
									)}

									{(model.seed || model.negative) && (
										<div className="flex min-w-0 flex-col gap-2">
											<button
												type="button"
												aria-expanded={more}
												className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))]/70 text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent/60 hover:text-foreground inline-flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
												onClick={() => setMore((v) => !v)}
												data-video-more
											>
												<span className="flex min-w-0 items-center gap-1.5">
													<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5 shrink-0" />
													<span className="truncate">{t(more ? "Fewer settings" : "More settings")}</span>
													{modifiedFixedMoreCount > 0 && (
														<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
															{modifiedFixedMoreCount}
														</span>
													)}
												</span>
												<HugeiconsIcon
													icon={ArrowDown01Icon}
													className={cn("size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none", more && "rotate-180")}
												/>
											</button>
											{more && (
												<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/55 flex flex-col gap-2 rounded-xl border p-2.5">
													{model.negative && (
														<Input
															value={negative}
															onChange={(e) => setNegative(e.target.value)}
															placeholder={t("Avoid: blur, extra fingers, text…")}
															className="border-border/80 bg-background/80 h-8 rounded-lg text-xs"
															data-video-field="negative"
														/>
													)}
													{model.seed && (
														<Input
															value={seed}
															onChange={(e) => setSeed(e.target.value.replace(/[^\d]/g, ""))}
															inputMode="numeric"
															placeholder={t("Seed: random")}
															className="border-border/80 bg-background/80 h-8 rounded-lg text-xs"
															data-video-field="seed"
														/>
													)}
												</div>
											)}
										</div>
									)}

									<div
										className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] text-muted-foreground flex items-baseline justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] tabular-nums"
										data-video-price={cost.total.toFixed(4)}
									>
										<span className="truncate">
											{model.priceOf
												? t("Priced per clip")
												: fromInput
													? t(
															input?.seconds !== undefined
																? mode === "avatar"
																	? "{rate}/s × {s} s of the sound"
																	: "{rate}/s × {s} s of the clip"
																: "{rate}/s, as long as the input",
															{ rate: perSecond(cost.rate), s: cost.seconds },
														)
													: t("{rate}/s × {s} s", { rate: perSecond(cost.rate), s: cost.seconds })}
											{cost.extra > 0 ? ` + ${usd(cost.extra)}` : ""}
										</span>
										<span key={pricePulse} className={cn("text-foreground shrink-0 font-semibold tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
											{t("from {price}", { price: usd(cost.total) })}
										</span>
									</div>
								</>
							)}
						</div>
					</div>
				</div>
			}
			foot={
				<div className="bg-background/95 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-2 border-t p-3 backdrop-blur-xs" data-video-footer>
					{showRunProblem && run?.problem && <GenerationProblem message={run.problem} missingReference={run.missingReference} />}
					{showFixedProblem && fixedProblemText && (
						<GenerationProblem message={fixedProblemText} missingReference={fixedMissingReference} />
					)}
					{disabledReason && (
						<p id="video-generate-reason" className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-cta-disabled-reason="video">
							{disabledReason}
						</p>
					)}
					<GenerationActions onReset={reset} busy={busy || !!run?.busy} compact={run?.missingReference || fixedMissingReference}>
						{run && !unsupportedModeMeta ? (
							<Button
								className="h-auto min-h-10 w-full gap-2 rounded-xl px-4 py-2 text-[13px] leading-tight font-semibold whitespace-normal shadow-sm"
								disabled={run.busy || !run.ready}
								title={disabledReason || undefined}
								aria-describedby={disabledReason ? "video-generate-reason" : undefined}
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
								disabled={busy || !fixedCanGenerate}
								title={disabledReason || undefined}
								aria-describedby={disabledReason ? "video-generate-reason" : undefined}
								onClick={() => void generate()}
								data-point-generate
							>
								{busy ? <Spinner className="size-3.5 shrink-0" /> : <HugeiconsIcon icon={SparklesIcon} className="size-4 shrink-0" />}
								<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
									{unsupportedModeMeta
										? t("Generate")
										: backend === "wavespeed"
											? t("Loading models…")
											: t("Generate · ≈ {price}", { price: usd(cost.total) })}
								</span>
							</Button>
						)}
					</GenerationActions>
					<ActiveJobLine kind="video" />
				</div>
			}
		/>
	);
}

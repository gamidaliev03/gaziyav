"use client";

// AI video (Media → Generate → AI video): every supported mode of the Modal video generators — text, a start
// frame, first + last frame, reference pictures and a clip continued. One list per mode, cheapest first; each model
// draws its own inputs and settings from its schema (schema-form.tsx). One compact form: the mode, only the inputs
// the model needs (from Media, the selected timeline clip or a file), the model with its price, its settings, the
// estimated price of this run, one Generate button.
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	ArrowDown01Icon,
	AspectRatioIcon,
	Clock01Icon,
	Film01Icon,
	Forward01Icon,
	FullScreenIcon,
	Image01Icon,
	InformationCircleIcon,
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
import { asVideoModel, KIE_ONLY_MODES, VIDEO_MODES, lengthFromInput, priceParts, takesPrompt, type VideoMode, type VideoModel, type VideoOptions, videoDefaults, videoDefaultsOf, videoModel, videoModelsFor, videoModes, videoProblem } from "@/fal/video";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { ModelPicker, type ModelOption } from "./model-picker";
import { type PointInput, type PointModel, pointModels, pointUpload, usePoint } from "../client";
import { asModel, useSchemaRun } from "./schema-form";
import { Choice, describe, MISSING_REFERENCE, resolveSourceUpload, type Source, sourceKey, SourcePick, sourceSig, type SourceType } from "./source-pick";
import { ActiveJobLine } from "./active-job";
import { chooseHere } from "@/settings/project-defaults";
import { EnginePill, GenerationActions, GenerationProblem, PromptComposer, StudioWelcome } from "./generation-actions";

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
	document.addEventListener("focusin", (event) => {
		if (event.target !== focusedPrompt) cancel();
	}, capture);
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
		// The live catalog can replace the local prompt. Restore it only if that
		// removal left focus on the body and nothing else has claimed it.
		observer = new MutationObserver(() => {
			if (focusedPrompt?.isConnected) return;
			window.cancelAnimationFrame(frame);
			frame = window.requestAnimationFrame(focus);
		});
		observer.observe(form, { childList: true, subtree: true });
	};
	// Let React commit the selected mode and close the context menu before moving focus.
	frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(focus); });
	return cancel;
}

/** A per-second price with its own precision: $0.0216 · $0.07 · $0.242 (two decimals would round $0.0216 to $0.02). */
// The rate exactly as the API bills it ($0.2419/s, $0.0097/s); three digits rounded $0.2419 to $0.242.
const perSecond = (v: number) => usd(v);

/**
 * `results`: the result cards, drawn at the end of the form's own scroller. One scroller for the whole panel: with the
 * cards under the pinned Generate bar the panel scrolled as well, and once it had scrolled down to a card the form's
 * fields sat above the panel's edge, where a wheel over them moved nothing (check-flow Reference at 1440×900, 07.11).
 */
export function VideoComposer({ onStart, results }: { onStart: ReturnType<typeof usePoint.getState>["start"]; results?: React.ReactNode }) {
	const t = useT();
	const editor = useEditor();
	const prefs = usePoint((s) => s.video);
	const setPrefs = usePoint((s) => s.setVideo);
	// A request started on the home page (the AI video tile) opens here, already typed.
	const [draft] = useState(() => {
		const d = usePoint.getState().draft;
		return d?.kind === "video" ? d : null;
	});
	useEffect(() => {
		if (draft) usePoint.getState().setDraft(null);
	}, [draft]);

	// The selected provider's available modes and schema rows.
	const keys = useKeys();
	const connected = usePoint((state) => state.status?.backend);
	const backend = connected ?? keys?.backend ?? "modal";
	const [available, setAvailable] = useState<{ backend: typeof backend; rows: PointModel[] } | null>(null);
	const [savedMode, setModeState] = useState<VideoMode>(prefs.mode ?? "text");
	const liveModels = available?.backend === backend ? available.rows : null;
	const modes = liveModels?.length
		? [...VIDEO_MODES, ...KIE_ONLY_MODES].filter((item) => liveModels.some((model) => model.mode === item.id))
		: videoModes({ kie: false, backend });
	const mode: VideoMode = modes.some((item) => item.id === savedMode) ? savedMode : modes[0]?.id ?? "text";
	const list = useMemo(() => videoModelsFor(mode, { kie: false, backend }), [mode, backend]);
	useEffect(() => {
		let off = false;
		pointModels("video", "all", backend)
			.then((rows) => { if (!off) setAvailable({ backend, rows }); })
			.catch((e) => { if (!off) toast.error(e instanceof Error ? e.message : String(e)); });
		return () => { off = true; };
	}, [backend]);
	const modelPref = backend === "modal" ? mode : `wavespeed:${mode}`;
	const servedRows = liveModels?.filter((model) => model.mode === mode) ?? [];
	const pickedRow = servedRows.find((row) => row.id === prefs.models?.[modelPref]) ?? servedRows.find((row) => row.default) ?? servedRows[0];
	const wsRow = pickedRow?.fields?.length ? pickedRow : undefined;
	const model: VideoModel = (wsRow ? asVideoModel(asModel(wsRow, "video", mode)) : null)
		?? list.find((item) => item.id === prefs.models?.[modelPref])
		?? (videoModel(videoDefaultsOf({ kie: false, backend })[mode]) as VideoModel);
	// A mode change shows its form from the top (the panel may have been scrolled down to a result card: the new form's
	// first fields sat above the panel's edge, and a wheel over them moved nothing — check-flow, 07.11).
	const form = useRef<HTMLDivElement>(null);
	const setMode = (m: VideoMode) => {
		setModeState(m);
		setPrefs({ mode: m });
		window.requestAnimationFrame(() => {
			form.current?.scrollTo({ top: 0 });
			form.current?.scrollIntoView({ block: "start" });
		});
	};
	// a text-to-video model picked here is the open project's pick of Video (Settings' outside a project)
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
	const portrait = !canvas || canvas.height >= canvas.width;
	// Settings: what the user changed; the rest is the model's default (a new model keeps what it also offers).
	const [set, setSet] = useDraft<VideoOptions>("video.options", {});
	const [seed, setSeed] = useDraft("video.seed", "");
	const [negative, setNegative] = useDraft("video.negative", "");
	const [more, setMore] = useDraft("video.more", false);
	// Inputs, kept across modes (the same photo serves Image, Motion and Avatar).
	const [start, setStart] = useDraft<Source | null>("video.start", null);
	const [end, setEnd] = useDraft<Source | null>("video.end", null);
	const [refs, setRefs] = useDraft<Source[]>("video.refs", []);
	const [clip, setClip] = useDraft<Source | null>("video.clip", null);
	const [sound, setSound] = useDraft<Source | null>("video.sound", null);
	const [busy, setBusy] = useState(false);
	// A picture or a clip handed on from a result, Media or the timeline (generate/handover.ts): its tab, its inputs set,
	// the words field focused — read once.
	const activeProject = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const handed = useHandover((h) => h.pending?.projectId === activeProject ? h.pending : null);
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
		if (handed.mode === "reference") setRefs(handed.pictures.map(media));
		else {
			if (handed.pictures[0]) setStart(media(handed.pictures[0]));
			if (handed.mode === "frames" && handed.pictures[1]) setEnd(media(handed.pictures[1]));
		}
		if (handed.clips[0]) setClip(media(handed.clips[0]));
		if (handed.sounds?.[0]) setSound(media(handed.sounds[0]));
		cancelPromptFocus.current?.();
		cancelPromptFocus.current = focusHandoverPrompt(() => form.current, handed.mode);
	}, [handed?.at]);
	/** Set at once on press (state is async: a fast double click would start two paid jobs). */
	const running = useRef(false);
	/** When the last job was started: the second click of a double click (even after an instant answer) is ignored. */
	const lastStart = useRef(0);
	/** What that last press asked for: only the same request again within the second is a double click. */
	const lastSig = useRef("");
	/** Files already uploaded as references: pressing Generate again doesn't send them again. */
	const uploaded = useRef(new Map<string, { id: string; seconds?: number }>());

	const base = videoDefaults(model, portrait);
	// What is shown is what is sent: a model that reads no description (VEED Fabric) has no field for one.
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

	// Re-render when Media or the selection changes (names, lengths of the inputs).
	useEditor((e) => `${e.media.getAssets().length}|${e.selection.getSelectedElements().map((s) => s.elementId).join(",")}`);
	const input = mode === "avatar" ? describe(editor, sound, "audio") : mode === "motion" || mode === "edit" ? describe(editor, clip, "video") : null;
	if (input?.seconds !== undefined) options.inputSeconds = input.seconds;
	if (mode === "reference") options.images = refs.length;
	const have = { image: !!describe(editor, start, "image"), end: !!describe(editor, end, "image"), images: refs.length, video: !!describe(editor, clip, "video"), audio: !!describe(editor, sound, "audio") };
	const uses = { start: mode === "image" || mode === "frames" || mode === "motion" || mode === "avatar" || (mode === "edit" && !!model.picture) };
	const problem = videoProblem(model, options, have);
	const cost = priceParts(model, options);
	// A Modal model draws its own schema form.
	const run = useSchemaRun(wsRow, { kind: "video", mode, prompt, setPrompt, placeholder: PLACEHOLDERS[mode], portrait, onStart });

	/** Uploaded ids of the inputs (uploaded once per file and piece). */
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

	const generate = async () => {
		// A double click is the same request twice within a second: dropped; new words or settings right after a run go.
		const sig = JSON.stringify([mode, model?.id, prompt, options, ...[start, end, clip, sound, ...refs].map(sourceSig)]);
		if (backend === "wavespeed" || running.current || (sig === lastSig.current && Date.now() - lastStart.current < 1000) || problem) return;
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
			// Everything stays as it is: the same settings can be generated again or changed a little. A clip made from a still of
			// the timeline remembers it: «↓» on the result puts the clip in the still's place.
			const still = uses.start && start?.from === "clip" && start.type === "image" && start.trackId ? { trackId: start.trackId, elementId: start.elementId } : undefined;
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

	// Billed per clip (some of kie.ai's): the price of the clip, not a rate.
	const rateText = (m: VideoModel) => (m.priceOf ? t("{price} per clip", { price: usd(priceParts(m, options).total) }) : t("{price}/s", { price: perSecond(priceParts(m, options).rate) }));
	// Cheapest first by the rate shown (a per-clip model: the clip's price over its seconds); no price: last.
	const perSecondOf = (m: VideoModel) => {
		const p = priceParts(m, options);
		const v = m.priceOf ? p.total / Math.max(1, p.seconds) : p.rate;
		return v > 0 && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
	};
	// Before the server's list is in, use the same bundled Modal catalog.
	const rows = [...list].sort((a, b) => perSecondOf(a) - perSecondOf(b));
	// A Modal row's estimated price per second of video.
	const rowPrice = (m: PointModel) => {
		const known = m.api === "kie" ? list.find((x) => x.id === m.id) : undefined;
		// the own card is paid by its time: no per-second price in its rows (the owner, 28.11)
		if (m.api === "own") return "";
		return known ? rateText(known) : m.usd ? (m.unit === "second" ? t("{price}/s", { price: perSecond(m.usd) }) : t("{price} per clip", { price: usd(m.usd) })) : "";
	};
	const refHint = mode === "reference" && model.refName ? t("Name them in the text as {names}.", { names: [1, 2].map((n) => model.refName?.replace("{n}", String(n))).join(", ") }) : "";
	const fromInput = lengthFromInput(mode);
	const activeMode = modes.find((m) => m.id === mode) ?? modes[0];
	const activeProvider = wsRow?.api ?? backend;
	const applyStarterPrompt = (text: string) => {
		setPrompt(text);
		window.requestAnimationFrame(() => {
			form.current?.querySelector<HTMLTextAreaElement>("[data-point-field=prompt]")?.focus();
		});
	};
	const reset = () => {
		setPrompt("");
		setSet({});
		setSeed("");
		setNegative("");
		setMore(false);
		setStart(null);
		setEnd(null);
		setRefs([]);
		setClip(null);
		setSound(null);
		run?.reset();
	};
	const hasFixedMedia = mode !== "text";
	const hasFixedSettings = Boolean(
		model.aspects?.length ||
		(!fromInput && (model.durations?.length ?? 0) > 1) ||
		(model.resolutions?.length ?? 0) > 1 ||
		model.orientation ||
		model.sound ||
		model.keepSound,
	);
	const priceSignature = run
		? `${wsRow?.id ?? model.id}|${run.label}`
		: `${model.id}|${options.duration ?? ""}|${options.resolution ?? ""}|${cost.total.toFixed(4)}`;
	const pricePulse = useChangePulse(priceSignature);
	const showRunProblem = Boolean(run?.problem && (run.missingReference || prompt.trim() || mode !== "text"));
	const showFixedProblem = Boolean(!run && problem && ((withPrompt && prompt.trim()) || mode !== "text"));
	const disabledReason = !busy && !run?.busy && !showRunProblem && !showFixedProblem
		? run
			? (!run.ready ? (run.problem ?? t("Describe what happens in the shot.")) : "")
			: backend === "wavespeed"
				? t("Loading models…")
				: problem
					? t(problem.text, problem.vars)
					: ""
		: "";

	return (
		// @container: in a narrow panel (a 1024 px window leaves ~150 px) the modes wrap as chips with their whole names
		// (four equal columns cut them to «Im…» «Re…» «Re…»), the settings wrap two to a row. The panel is as tall as the
		// space it has: the form scrolls inside it and the problem + Generate sit under the form, always in view and never
		// over a control (a sticky footer covered the fields the browser had just scrolled to).
		<ToolLayout
			className="shrink-0"
			attrs={{ "data-video-composer": "", "data-video-mode-now": mode, "data-video-model-now": wsRow?.id ?? model.id, "data-video-models": String(servedRows.length || rows.length), "data-video-served": servedRows.length ? mode : "" }}
			results={results}
			emptyStage={
				<StudioWelcome
					kind="video"
					modeLabel={activeMode ? t(activeMode.label) : undefined}
					modeNote={activeMode ? t(activeMode.note) : undefined}
					modelTitle={wsRow?.title ?? model.title}
					provider={activeProvider}
					hasPrompt={run ? run.hasPrompt : withPrompt}
					onPickPrompt={applyStarterPrompt}
				/>
			}
			form={
			<div ref={form} className="@container/vc flex min-w-0 shrink-0 grow flex-col gap-3 p-3 [&>*]:min-w-0 [&>*]:max-w-full" data-video-form>
			<div className="flex min-w-0 flex-col gap-1.5">
				<div className="hidden @max-[17rem]/vc:flex">
					<Select value={mode} onValueChange={(v) => setMode(v as VideoMode)}>
						<SelectTrigger
							variant="outline"
							icon={<HugeiconsIcon icon={MODE_ICON[mode]} className="size-3.5 text-[var(--gz-ai)]" />}
							className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] h-9 w-full rounded-xl text-xs font-medium"
							aria-label={t("Video mode")}
							data-video-mode-trigger
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{modes.map((m) => (
								<SelectItem key={m.id} value={m.id} className="text-xs" data-video-mode-option={m.id}>
									{t(m.label)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div role="tablist" aria-label={t("Video mode")} className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] grid grid-cols-2 gap-1 rounded-xl border p-1 @max-[17rem]/vc:hidden @min-[23rem]/vc:grid-cols-4">
					{modes.map((m) => {
						const active = mode === m.id;
						return (
							<button
								key={m.id}
								type="button"
								role="tab"
								aria-selected={active}
								title={t(m.note)}
								onClick={() => setMode(m.id)}
								data-video-mode={m.id}
								className={cn(
									"flex min-w-0 cursor-pointer flex-row items-center justify-start gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors @min-[23rem]/vc:flex-col @min-[23rem]/vc:justify-center @min-[23rem]/vc:gap-0.5 @min-[23rem]/vc:px-1.5",
									active
										? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground shadow-2xs"
										: "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground",
								)}
							>
								<HugeiconsIcon icon={MODE_ICON[m.id]} className={cn("size-3.5 shrink-0", active ? "text-[var(--gz-ai)]" : "opacity-80")} />
								<span className="max-w-full truncate leading-tight">{t(m.label)}</span>
							</button>
						);
					})}
				</div>
				{activeMode && (
					<div className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]/50 text-muted-foreground flex min-w-0 items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug" data-video-mode-guide>
						<HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-3.5 shrink-0 text-[var(--gz-ai)]" />
						<span className="min-w-0 break-words">{t(activeMode.note)}</span>
					</div>
				)}
			</div>

			{/* Inputs from the Modal model's schema. */}
			{run?.inputs}
			{!run && hasFixedMedia && (
			<div className="flex min-w-0 flex-col gap-2" data-studio-section="inputs">
				<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
				{(mode === "image" || mode === "frames") && <SourcePick field="start" type="image" value={start} onChange={setStart} placeholder={t(mode === "frames" ? "First frame" : "Start frame")} />}
				{mode === "frames" && <SourcePick field="end" type="image" value={end} onChange={setEnd} placeholder={t("Last frame")} />}
				{mode === "reference" && (
					<div className="flex flex-col gap-2">
						{/* One more picker while the model takes more; all chosen ones stay visible (a model that takes fewer says so). */}
						{[...refs, ...(refs.length < (model.maxImages ?? 4) ? [null] : [])].map((r, i) => (
							<SourcePick
								key={r ? `${i}:${sourceKey(r)}` : "add"}
								field={`ref-${i}`}
								type="image"
								value={r}
								optional={i > 0}
								placeholder={t(i === 0 ? "Reference picture" : "Another reference picture")}
								onChange={(v) => setRefs((cur) => (v ? [...cur.slice(0, i), v, ...cur.slice(i + 1)] : cur.filter((_, j) => j !== i)))}
							/>
						))}
					</div>
				)}
				{mode === "motion" && (
					<>
						<SourcePick field="start" type="image" value={start} onChange={setStart} placeholder={t("Photo of the character")} />
						<SourcePick field="video" type="video" value={clip} onChange={setClip} placeholder={t("Clip with the motion")} />
					</>
				)}
				{mode === "edit" && (
					<>
						<SourcePick field="video" type="video" value={clip} onChange={setClip} placeholder={t("Clip to change")} />
						{model.picture && <SourcePick field="start" type="image" value={start} onChange={setStart} optional placeholder={t("Style picture")} />}
					</>
				)}
				{mode === "extend" && <SourcePick field="video" type="video" value={clip} onChange={setClip} placeholder={t("Clip to continue")} />}
				{mode === "avatar" && (
					<>
						<SourcePick field="start" type="image" value={start} onChange={setStart} placeholder={t("Photo of the person")} />
						<SourcePick field="sound" type="audio" value={sound} onChange={setSound} placeholder={t("Voice or song")} />
					</>
				)}
			</div>
			)}

			<div className="flex flex-col gap-1.5" data-model-block>
				{/* the model reads whole (its own row); its service and the settings sit on the label line above it, in the quiet colour */}
				<div className="flex h-6 items-center gap-1.5">
					<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wider uppercase">{t("Model")}</span>
					<EnginePill provider={activeProvider} onClick={openFalSettings} />
					<button
						type="button"
						onClick={openFalSettings}
						title={t("Models and API keys")}
						aria-label={t("Models and API keys")}
						data-ai-open-settings
						className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors"
					>
						<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
					</button>
				</div>
				<ModelPicker
					kind="video"
					value={wsRow?.id ?? model.id}
					onChange={setModel}
					models={servedRows.length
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
						})}
				/>
			</div>
			{run?.body}
			{!run && (
			<>

			{withPrompt && (
				<PromptComposer
					kind="video"
					value={prompt}
					onChange={setPrompt}
					placeholder={t(PLACEHOLDERS[mode])}
					maxLength={model.maxPrompt ?? 2000}
					videoField
					hint={refHint || undefined}
				/>
			)}

			{/* The settings this model takes */}
			{hasFixedSettings && (
				<div className="border-border/75 bg-card/55 flex min-w-0 flex-col gap-2.5 rounded-xl border p-2.5" data-studio-section="settings">
					<span className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
						<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3 shrink-0" />
						<span>{t("Output settings")}</span>
					</span>
					{(model.aspects?.length || (!fromInput && (model.durations?.length ?? 0) > 1) || (model.resolutions?.length ?? 0) > 1) && (
						<div className="flex flex-wrap gap-1.5">
							{!!model.aspects?.length && <Choice field="aspect" title={t("Frame shape")} icon={AspectRatioIcon} caption={t("Ratio")} value={options.aspect ?? ""} options={model.aspects} label={(v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v)} onChange={(v) => change({ aspect: v })} />}
							{!fromInput && (model.durations?.length ?? 0) > 1 && <Choice field="duration" title={t("Clip length")} icon={Clock01Icon} caption={t("Length")} value={String(options.duration)} options={(model.durations ?? []).map(String)} label={(v) => t("{s} s", { s: v })} onChange={(v) => change({ duration: Number(v) })} />}
							{(model.resolutions?.length ?? 0) > 1 && <Choice field="resolution" title={t("Resolution")} icon={FullScreenIcon} caption={t("Quality")} value={options.resolution ?? ""} options={model.resolutions ?? []} onChange={(v) => change({ resolution: v })} />}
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
										"flex min-w-0 flex-1 basis-36 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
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
										"flex min-w-0 flex-1 basis-40 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
										(options.keepSound ?? true)
											? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground"
											: "border-border/70 bg-background/60 text-foreground/90 hover:border-[var(--gz-ai-border)] hover:bg-accent/50",
									)}
								>
									<span className="truncate">{t("Keep the clip's sound")}</span>
									<Switch id="video-gen-keep" checked={options.keepSound ?? true} onCheckedChange={(v) => change({ keepSound: v })} data-video-field="keep-sound" />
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
						className="border-border/70 bg-card/50 text-muted-foreground hover:border-primary/40 hover:bg-accent/60 hover:text-foreground inline-flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors"
						onClick={() => setMore((v) => !v)}
						data-video-more
					>
						<span className="flex items-center gap-1.5">
							<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5 shrink-0" />
							<span>{t(more ? "Fewer settings" : "More settings")}</span>
						</span>
						<HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-3.5 shrink-0 transition-transform duration-150", more && "rotate-180")} />
					</button>
					{more && (
						<div className="border-border/70 bg-card/45 flex flex-col gap-2 rounded-xl border p-2.5">
							{model.negative && <Input value={negative} onChange={(e) => setNegative(e.target.value)} placeholder={t("Avoid: blur, extra fingers, text…")} className="border-border/80 bg-background/80 h-8 rounded-lg text-xs" data-video-field="negative" />}
							{model.seed && <Input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder={t("Seed: random")} className="border-border/80 bg-background/80 h-8 rounded-lg text-xs" data-video-field="seed" />}
						</div>
					)}
				</div>
			)}

			<div className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] text-muted-foreground flex items-baseline justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] tabular-nums" data-video-price={cost.total.toFixed(4)}>
				<span className="truncate">
					{model.priceOf
						? t("Priced per clip")
						: fromInput
						? t(input?.seconds !== undefined ? (mode === "avatar" ? "{rate}/s × {s} s of the sound" : "{rate}/s × {s} s of the clip") : "{rate}/s, as long as the input", { rate: perSecond(cost.rate), s: cost.seconds })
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
			}
			foot={
			// The problem and Generate stay under the form: the button is always in reach.
			<div className="bg-background/95 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-2 border-t p-3 backdrop-blur-xs" data-video-footer>
			{showRunProblem && run?.problem && (
				<GenerationProblem message={run.problem} missingReference={run.missingReference} />
			)}
			{showFixedProblem && problem && (
				<GenerationProblem message={t(problem.text, problem.vars)} />
			)}
			{disabledReason && (
				<p id="video-generate-reason" className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-cta-disabled-reason="video">
					{disabledReason}
				</p>
			)}
			<GenerationActions onReset={reset} busy={busy || !!run?.busy} compact={run?.missingReference}>
			{run ? (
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
					<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>{run.label}</span>
				</Button>
			) : (
				<Button
					className="h-auto min-h-10 w-full gap-2 rounded-xl px-4 py-2 text-[13px] leading-tight font-semibold whitespace-normal shadow-sm"
					disabled={backend === "wavespeed" || busy || !!problem}
					title={disabledReason || undefined}
					aria-describedby={disabledReason ? "video-generate-reason" : undefined}
					onClick={() => void generate()}
					data-point-generate
				>
					{busy ? <Spinner className="size-3.5 shrink-0" /> : <HugeiconsIcon icon={SparklesIcon} className="size-4 shrink-0" />}
					<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
						{backend === "wavespeed" ? t("Loading models…") : t("Generate · ≈ {price}", { price: usd(cost.total) })}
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

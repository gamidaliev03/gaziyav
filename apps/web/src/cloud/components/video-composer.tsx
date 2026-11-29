"use client";

// AI video (Media → Generate → AI video): every mode of the video generators on the user's own key — text, a start
// frame, first + last frame, reference pictures, motion control, a clip changed by a description, a talking photo, a
// clip continued. One list per mode, cheapest first: WaveSpeed's models (each draws its own inputs and settings from
// its schema, schema-form.tsx) and kie.ai's (the cheap alternative, marked; the fixed form below). One compact form: the
// mode, only the inputs the model needs (from Media, the selected timeline clip or a file), the model with its price,
// its settings, the price of this run, one Generate button.
import { useOwnUnfit } from "@/owngpu/components/unfit";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Settings01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useDraft } from "@/generate/run";
import { useHandover } from "@/generate/handover";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { openFalSettings, useKeys } from "@/fal/client";
import { usd } from "@/fal/models";
import { lengthFromInput, priceParts, takesPrompt, type VideoMode, type VideoModel, type VideoOptions, videoDefaults, videoDefaultsOf, videoModel, videoModelsFor, videoModes, videoProblem } from "@/fal/video";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { type PointInput, type PointModel, pointModels, pointUpload, usePoint } from "../client";
import { useSchemaRun } from "./schema-form";
import { Choice, describe, type Source, sourceKey, SourcePick, sourceSig, type SourceType } from "./source-pick";
import { ActiveJobLine } from "./active-job";
import { MachineLine } from "@/owngpu/components/machine-line";
import { QueueAction, QueueLine, useQueueable } from "@/owngpu/components/own-queue";
import { OwnRowNote } from "./own-row-note";
import { chooseHere } from "@/settings/project-defaults";
import { ServiceSwitch, useJobService } from "@/settings/service-switch";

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

/** A per-second price with its own precision: $0.0216 · $0.07 · $0.242 (two decimals would round $0.0216 to $0.02). */
// The rate exactly as the API bills it ($0.2419/s, $0.0097/s); three digits rounded $0.2419 to $0.242.
const perSecond = (v: number) => usd(v);

/**
 * `results`: the result cards, drawn at the end of the form's own scroller. One scroller for the whole panel: with the
 * cards under the pinned Generate bar the panel scrolled as well, and once it had scrolled down to a card the form's
 * fields sat above the panel's edge, where a wheel over them moved nothing (check-flow Reference at 1440×900, 07.11).
 */
export function VideoComposer({ onStart, results }: { onStart: ReturnType<typeof usePoint.getState>["start"]; results?: React.ReactNode }) {
	const unfit = useOwnUnfit();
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

	// The models of every API with a key in one list; a pick whose API has no key falls back to the default.
	const keys = useKeys();
	// one service per job (Settings → Services, or this project's pick): every mode lists that service's models alone
	const { service } = useJobService("video");
	// The tabs of the APIs with a key (Extend is kie.ai's); a mode saved for a key that is gone opens as Text.
	const modes = videoModes(keys);
	const [savedMode, setModeState] = useState<VideoMode>(prefs.mode ?? "text");
	const mode: VideoMode = modes.some((m) => m.id === savedMode) ? savedMode : "text";
	const list = useMemo(() => videoModelsFor(mode, keys), [mode, keys]);
	// The mode's list as the server has it: every WaveSpeed model (with its own inputs) and kie.ai's, cheapest first.
	const keysSig = keys ? `${+!!keys.wavespeed}${+keys.kie}` : "";
	const [served, setServed] = useState<{ mode: VideoMode; rows: PointModel[] } | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: keysSig is the reason to read again (a key added or removed)
	useEffect(() => {
		let off = false;
		pointModels("video", mode)
			.then((rows) => {
				if (!off) setServed({ mode, rows });
			})
			.catch(() => {});
		return () => {
			off = true;
		};
	}, [mode, keysSig, service]);
	const servedRows = served?.mode === mode ? served.rows : [];
	// The pick of this mode, else the list's starting model (WaveSpeed's with its key; kie.ai's otherwise).
	const pickedRow = servedRows.find((r) => r.id === prefs.models?.[mode]) ?? servedRows.find((r) => r.default);
	const wsRow = pickedRow?.fields?.length ? pickedRow : undefined;
	// `kie:<mode>` is where a pick was kept while the API was a switch in Settings.
	const model: VideoModel = list.find((m) => m.id === (pickedRow?.id ?? prefs.models?.[mode])) ?? list.find((m) => m.id === prefs.models?.[`kie:${mode}`]) ?? (videoModel(videoDefaultsOf(keys)[mode]) as VideoModel);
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
		setPrefs({ models: { [mode]: id } });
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
	const handed = useHandover((h) => h.pending);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new hand-over is the reason
	useEffect(() => {
		if (!handed) return;
		useHandover.setState({ pending: null });
		const media = (id: string): Source => ({ from: "media", id });
		setMode(handed.mode);
		if (handed.mode === "reference") setRefs(handed.pictures.map(media));
		else {
			if (handed.pictures[0]) setStart(media(handed.pictures[0]));
			if (handed.mode === "frames" && handed.pictures[1]) setEnd(media(handed.pictures[1]));
		}
		if (handed.clips[0]) setClip(media(handed.clips[0]));
		if (handed.sounds?.[0]) setSound(media(handed.sounds[0]));
		window.setTimeout(() => (document.querySelector("[data-video-composer] [data-point-field=prompt]") as HTMLTextAreaElement | null)?.focus(), 400);
	}, [handed?.at]);
	/** Set at once on press (state is async: a fast double click would start two paid jobs). */
	const running = useRef(false);
	/** When the last job was started: the second click of a double click (even after an instant answer) is ignored. */
	const lastStart = useRef(0);
	/** What that last press asked for: only the same request again within the second is a double click. */
	const lastSig = useRef("");
	/** Files already sent to fal: pressing Generate again doesn't send them again. */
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
	// A WaveSpeed model: its own form (null for a kie.ai model: the fixed form below).
	// (a press of «Queue» puts the request in the own card's batch instead of starting it, §14.4)
	const queueable = useQueueable(onStart);
	const run = useSchemaRun(wsRow, { kind: "video", mode, prompt, setPrompt, placeholder: PLACEHOLDERS[mode], portrait, onStart: queueable.onStart });

	/** fal's ids of the inputs (uploaded once per file and piece). */
	const send = async (s: Source | null, type: SourceType): Promise<{ id: string; seconds?: number } | undefined> => {
		if (!s) return undefined;
		const key = `${type}|${sourceKey(s)}`;
		let file: Blob;
		let trim: { from: number; length: number } | undefined;
		if (s.from === "file") file = s.file;
		else {
			const mediaId = s.from === "media" ? s.id : s.mediaId;
			const asset = EditorCore.getInstance().media.getAssets().find((a) => a.id === mediaId);
			if (!asset?.file) throw new Error(t("A file was removed from Media. Pick it again."));
			file = asset.file;
			// The timeline's piece of a clip (not the whole file).
			if (s.from === "clip") trim = s.trim;
		}
		const hit = uploaded.current.get(key);
		if (hit) return hit;
		const sent = await pointUpload(file, type, trim);
		uploaded.current.set(key, sent);
		return sent;
	};

	const generate = async () => {
		// A double click is the same request twice within a second: dropped; new words or settings right after a run go.
		const sig = JSON.stringify([mode, model?.id, prompt, options, ...[start, end, clip, sound, ...refs].map(sourceSig)]);
		if (running.current || (sig === lastSig.current && Date.now() - lastStart.current < 1000) || problem) return;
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
			await onStart(request, still ? { replaces: still } : undefined);
		} catch (e) {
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
	// before the server's list is in: kie.ai's written list, only when the job's service is kie.ai (never mixed)
	const rows = service === "kie" ? [...list].filter((m) => m.api === "kie").sort((a, b) => perSecondOf(a) - perSecondOf(b)) : [];
	// a row's price: a kie.ai model as its form prices it (per second, or per clip); a WaveSpeed model per second of video
	const rowPrice = (m: PointModel) => {
		const known = m.api === "kie" ? list.find((x) => x.id === m.id) : undefined;
		// the own card is paid by its time: no per-second price in its rows (the owner, 28.11)
		if (m.api === "own") return "";
		return known ? rateText(known) : m.usd ? t("{price}/s", { price: perSecond(m.usd) }) : "";
	};
	const refHint = mode === "reference" && model.refName ? t("Name them in the text as {names}.", { names: [1, 2].map((n) => model.refName?.replace("{n}", String(n))).join(", ") }) : "";
	const fromInput = lengthFromInput(mode);

	return (
		// @container: in a narrow panel (a 1024 px window leaves ~150 px) the modes wrap as chips with their whole names
		// (four equal columns cut them to «Im…» «Re…» «Re…»), the settings wrap two to a row. The panel is as tall as the
		// space it has: the form scrolls inside it and the problem + Generate sit under the form, always in view and never
		// over a control (a sticky footer covered the fields the browser had just scrolled to).
		<ToolLayout
			className="@container/vc shrink-0"
			attrs={{ "data-video-composer": "", "data-video-mode-now": mode, "data-video-model-now": wsRow?.id ?? model.id, "data-video-models": String(servedRows.length || rows.length), "data-video-served": servedRows.length ? mode : "" }}
			results={results}
			form={
			<div ref={form} className="flex min-w-0 flex-col gap-2 px-2 pb-2 [&>*]:min-w-0 [&>*]:max-w-full" data-video-form>
			<div className="hidden @max-[17rem]/vc:flex">
				<Select value={mode} onValueChange={(v) => setMode(v as VideoMode)}>
					<SelectTrigger className="h-8 w-full text-xs" aria-label={t("Video mode")} data-video-mode-trigger>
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
			<div role="tablist" aria-label={t("Video mode")} className="bg-muted grid grid-cols-4 gap-0.5 rounded-md p-0.5 @max-[17rem]/vc:hidden">
				{modes.map((m) => (
					<button
						key={m.id}
						type="button"
						role="tab"
						aria-selected={mode === m.id}
						title={t(m.note)}
						onClick={() => setMode(m.id)}
						data-video-mode={m.id}
						className={cn(
							"h-6 min-w-0 cursor-pointer truncate rounded-[5px] px-1 text-[11px] font-medium transition-colors",
							mode === m.id ? "bg-background text-foreground shadow-sm" : "text-foreground/65 hover:text-foreground",
						)}
					>
						{t(m.label)}
					</button>
				))}
			</div>

			{/* Inputs: a WaveSpeed model's own; a kie.ai model's by its mode */}
			{run?.inputs}
			{!run && (
			<>
			{(mode === "image" || mode === "frames") && <SourcePick field="start" type="image" value={start} onChange={setStart} placeholder={t(mode === "frames" ? "First frame" : "Start frame")} />}
			{mode === "frames" && <SourcePick field="end" type="image" value={end} onChange={setEnd} placeholder={t("Last frame")} />}
			{mode === "reference" && (
				<div className="flex flex-col gap-1.5">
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
			</>
			)}

			<div className="flex flex-col gap-1" data-model-block>
				{/* the model reads whole (its own row); its service and the settings sit on the label line above it, in the quiet colour */}
				<div className="flex h-6 items-center gap-1">
					<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{t("Model")}</span>
					<ServiceSwitch job="video" className="h-6" />
					<button
					type="button"
					onClick={openFalSettings}
					title={t("Models and API keys")}
					aria-label={t("Models and API keys")}
					data-ai-open-settings
					className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md transition-colors"
				>
					<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
				</button>
				</div>
				<Select value={wsRow?.id ?? model.id} onValueChange={setModel}>
				<SelectTrigger className="h-8 w-full min-w-0 text-xs" data-video-field="model" data-point-field="model">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{servedRows.length
						? // one service's list, cheapest first (the server's order); the service is the word beside it
							servedRows.map((m) => (
								<SelectItem key={m.id} value={m.id} disabled={!!unfit(m.id)} title={unfit(m.id) ?? undefined} className="text-xs" data-video-model={m.id} data-model-row={m.api ?? "wavespeed"} data-model-usd={m.usd ?? ""}>
									{m.title} <span className="text-muted-foreground ml-1">{[m.maker, m.api === "own" ? "" : rowPrice(m)].filter(Boolean).join(" · ")}</span>
									{m.api === "own" && (unfit(m.id) ? <span className="text-muted-foreground block text-[11px]">{unfit(m.id)}</span> : <OwnRowNote model={m} />)}
								</SelectItem>
							))
						: rows.map((m) => (
								<SelectItem key={m.id} value={m.id} className="text-xs" data-video-model={m.id}>
									{m.title} <span className="text-muted-foreground ml-1">{String(m.id).startsWith("own/") ? m.maker : `${m.maker} · ${rateText(m)}`}</span>
								</SelectItem>
							))}
				</SelectContent>
			</Select>
			</div>
			{run?.body}
			{!run && (
			<>

			{withPrompt && (
				<div className="flex flex-col gap-1">
					<Textarea
						value={prompt}
						onChange={(e) => setPrompt(e.target.value)}
						placeholder={t(PLACEHOLDERS[mode])}
						className="field-sizing-content min-h-20 max-h-48 shrink-0 resize-none text-sm"
						maxLength={model.maxPrompt ?? 2000}
						data-point-field="prompt"
						data-video-field="prompt"
					/>
					{/* the count near the limit: its own row under the field, never over the words (WISHES 125) */}
					{prompt.length > (model.maxPrompt ?? 2000) * 0.8 && <span className="text-muted-foreground h-4 self-end text-[11px] tabular-nums" data-field-foot>{`${prompt.length} / ${model.maxPrompt ?? 2000}`}</span>}
				</div>
			)}
			{withPrompt && refHint && <p className="text-muted-foreground -mt-1 text-[11px]">{refHint}</p>}

			{/* The settings this model takes */}
			{(model.aspects?.length || (!fromInput && (model.durations?.length ?? 0) > 1) || (model.resolutions?.length ?? 0) > 1) && (
				<div className="flex flex-wrap gap-1.5">
					{!!model.aspects?.length && <Choice field="aspect" title={t("Frame shape")} value={options.aspect ?? ""} options={model.aspects} label={(v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v)} onChange={(v) => change({ aspect: v })} />}
					{!fromInput && (model.durations?.length ?? 0) > 1 && <Choice field="duration" title={t("Clip length")} value={String(options.duration)} options={(model.durations ?? []).map(String)} label={(v) => t("{s} s", { s: v })} onChange={(v) => change({ duration: Number(v) })} />}
					{(model.resolutions?.length ?? 0) > 1 && <Choice field="resolution" title={t("Resolution")} value={options.resolution ?? ""} options={model.resolutions ?? []} onChange={(v) => change({ resolution: v })} />}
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
				<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
					{model.sound && (
						<label htmlFor="video-gen-audio" className="flex h-7 cursor-pointer items-center gap-2">
							<Switch id="video-gen-audio" checked={!!options.audio} onCheckedChange={(v) => change({ audio: v })} data-video-field="audio" />
							{t("Sound")}
						</label>
					)}
					{model.keepSound && (
						<label htmlFor="video-gen-keep" className="flex h-7 cursor-pointer items-center gap-2">
							<Switch id="video-gen-keep" checked={options.keepSound ?? true} onCheckedChange={(v) => change({ keepSound: v })} data-video-field="keep-sound" />
							{t("Keep the clip's sound")}
						</label>
					)}
				</div>
			)}
			{(model.seed || model.negative) && (
				<>
					<button type="button" className="text-muted-foreground hover:text-foreground hover:bg-accent inline-flex h-6 items-center self-start rounded-md px-1.5 text-[11px]" onClick={() => setMore((v) => !v)} data-video-more>
						{t(more ? "Fewer settings" : "More settings")}
					</button>
					{more && (
						<div className="flex flex-col gap-1.5">
							{model.negative && <Input value={negative} onChange={(e) => setNegative(e.target.value)} placeholder={t("Avoid: blur, extra fingers, text…")} className="h-8 text-xs" data-video-field="negative" />}
							{model.seed && <Input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder={t("Seed: random")} className="h-8 text-xs" data-video-field="seed" />}
						</div>
					)}
				</>
			)}

			<div className="text-muted-foreground flex items-baseline justify-between gap-2 text-[11px] tabular-nums" data-video-price={cost.total.toFixed(4)}>
				<span className="truncate">
					{model.priceOf
						? t("Priced per clip")
						: fromInput
						? t(input?.seconds !== undefined ? (mode === "avatar" ? "{rate}/s × {s} s of the sound" : "{rate}/s × {s} s of the clip") : "{rate}/s, as long as the input", { rate: perSecond(cost.rate), s: cost.seconds })
						: t("{rate}/s × {s} s", { rate: perSecond(cost.rate), s: cost.seconds })}
					{cost.extra > 0 ? ` + ${usd(cost.extra)}` : ""}
				</span>
				<span className="text-foreground font-medium">{t("from {price}", { price: usd(cost.total) })}</span>
			</div>
			</>
			)}
			</div>
			}
			foot={
			// The problem and Generate stay under the form: the button is always in reach.
			<div className="flex shrink-0 flex-col gap-2 border-t px-2 pt-2 pb-2.5" data-video-footer>
			{run ? (
				<>
					{run.problem && (prompt.trim() || mode !== "text") && (
						<p className="text-[11px] text-amber-500" data-video-problem>
							{run.problem}
						</p>
					)}
					{/* the batch (own card, §14.4): «Queue» beside Generate keeps the request without starting the card */}
					<div className="flex items-center gap-1">
					<Button className="h-auto min-h-9 flex-1 whitespace-normal py-1.5 leading-tight" disabled={run.busy || !run.ready} onClick={run.generate} data-point-generate data-price={run.price ?? ""} data-price-exact={run.exact ? "1" : "0"}>
						{run.busy ? <Spinner className="mr-2 size-3.5" /> : null}
						{run.label}
					</Button>
					<QueueAction own={wsRow?.api === "own"} disabled={run.busy || !run.ready} onQueue={() => queueable.queue(run.generate)} />
					</div>
				</>
			) : (
				<>
			{problem && ((withPrompt && prompt.trim()) || mode !== "text") && (
				<p className="text-[11px] text-amber-500" data-video-problem>
					{t(problem.text, problem.vars)}
				</p>
			)}
			<Button className="h-auto min-h-9 whitespace-normal py-1.5 leading-tight" disabled={busy || !!problem} onClick={() => void generate()} data-point-generate>
				{busy ? <Spinner className="mr-2 size-3.5" /> : null}
				{t("Generate · from {price}", { price: usd(cost.total) })}
			</Button>
				</>
			)}
			{/* the own card's machine line, under a form whose picked model runs there */}
			{wsRow?.api === "own" && <MachineLine />}
			<QueueLine onStart={onStart} />
			<ActiveJobLine kind="video" />
			</div>
			}
		/>
	);
}

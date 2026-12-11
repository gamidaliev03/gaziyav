"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// AI image / AI video (Media → Generate): pictures and clips from WaveSpeed's models (and kie.ai's, the cheap
// alternative) on the user's own keys, the price on the button before anything runs. Finished results stay on their
// cards until taken: into Media, or dragged onto the timeline like files.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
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
import { AspectRatioIcon, Clock01Icon, FullScreenIcon, Image01Icon, Settings01Icon, SlidersHorizontalIcon, SparklesIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { estimatePoint, jobModelId, type Kind, modelName, newPointVariant, type PointInput, type PointJob, type PointModel, pointJobPrice, pointModels, pointReference, resultToMedia, resultToTimeline, usePoint } from "../client";
import { useT } from "@/i18n";
import { GenCard, GenList } from "@/generate/components/gen-card";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useChangePulse } from "@/generate/components/value-pulse";
import { useDraft } from "@/generate/run";
import { usd } from "@/fal/models";
import { openFalSettings, useAnyKey, useFal, useKeys } from "@/fal/client";
import { ActiveJobLine, pointJobActivity } from "./active-job";
import { useSchemaRun } from "./schema-form";
import { ModelPicker, type ModelOption } from "./model-picker";
import { VideoComposer } from "./video-composer";
import { chooseHere } from "@/settings/project-defaults";
import { EnginePill, GenerationActions, GenerationProblem, PromptComposer, revealGeneration, StudioWelcome } from "./generation-actions";

/** A refusal for an empty balance (WaveSpeed, kie.ai, a service): the card offers the same words free. */
const EMPTY_BALANCE = /balance|баланс|exhausted|top (it )?up|пополн|no money|нет денег/i;

const KINDS: { id: Kind; label: string; placeholder: string }[] = [
	{ id: "video", label: "Video", placeholder: "What happens in the shot: subject, action, camera, light, style…" },
	{ id: "image", label: "Image", placeholder: "Describe the picture: subject, setting, light, style…" },
];

/** The model's unit price, for its menu line. */
const fromPrice = (m: PointModel): number | null => (typeof m.usd === "number" ? m.usd : null);

const bolt = (n: number | null | undefined) => (n == null ? "" : usd(n));

/** The generator. Placed where CapCut has its cloud AI (Media → Generate → AI image / AI video): `kind` fixes the
 * mode there and `title` names the place; without a fal key it says where the key goes. */
export function PointView({ kind, title = "AI" }: { kind?: Kind; title?: string } = {}) {
	const { status, checkingConnection, jobs: allJobs, refresh, start } = usePoint();
	const t = useT();
	// Each project sees only the generations made in it (the owner, 16.11: no list of other projects' results).
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const jobs = useMemo(() => allJobs.filter((j) => j.projectId === projectId && (!kind || j.kind === kind)), [allJobs, kind, projectId]);
	// Settings is a dialog over this panel: a key saved there fires no window focus, the panel follows the key itself.
	const keySet = useAnyKey();
	const keys = useKeys();
	const keysSig = keys ? [keys.backend, keys.wavespeed, keys.kie].join(":") : "";
	// read the keys each time the panel opens: a key saved outside Settings (the connector, another window) changes the tabs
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
			<PanelView title={title}>
				<div className="p-4" data-ai-nokey={status.problem === "missing" ? "" : undefined} data-gz-empty>
					<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/85 flex flex-col items-center gap-3 rounded-2xl border p-6 text-center shadow-xs">
						<span className="grid size-10 place-items-center rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
							<HugeiconsIcon icon={SparklesIcon} className="size-5" />
						</span>
						<p className="text-foreground text-sm font-semibold">{status.error ? t(status.error) : t("Pictures and clips from text")}</p>
						<Button className="gap-1.5 rounded-xl px-4" onClick={openFalSettings} data-ai-open-settings>
							<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
							{t(status.problem === "deploy" ? "Open Settings" : "Add a key")}
						</Button>
					</div>
				</div>
				<Results jobs={jobs} kind={kind ?? "image"} />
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
		<PanelView
			title={title}
			// the video form is as tall as the panel (its form scrolls inside, Generate stays under it); Results lie below
			contentClassName="flex h-full flex-col"
			// No header row of its own: it held one small word («Models»), and it stood as an empty band above the form
			// (the owner, 17.11: «зазор для надписи Models слишком большой»). The gear sits on the model row instead.
			hideHeader
		>
			{(status.problem === "offline" || status.problem === "auth") && (
				<div className={cn("mx-3 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3 py-2", checking ? "border-border bg-muted/30" : "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]")} role="status" data-ai-connection-problem={status.problem} data-ai-connection-checking={checking ? "" : undefined}>
					<span className="text-xs text-muted-foreground">{t(checking ? "Checking the server connection…" : status.error ?? "Could not check the connection. Try again.")}</span>
					<Button size="sm" variant="ghost" className="shrink-0 rounded-lg" disabled={checking} onClick={() => {
						if (status.problem === "auth") return openFalSettings();
						void refresh(true);
					}} data-ai-check-connection>
						{t(status.problem === "auth" ? "Open Settings" : "Retry")}
					</Button>
				</div>
			)}
			{/* Video: the results live inside the form's scroller (one scroller under the pinned Generate bar). */}
			{kind === "video" ? (
				<VideoComposer onStart={startAndReveal} results={<Results jobs={jobs} kind="video" />} />
			) : (
				<Composer onStart={startAndReveal} kind={kind} results={<Results jobs={jobs} kind={kind ?? "image"} scrollToNew />} />
			)}
		</PanelView>
	);
}

/** A picture, clip or sound from Media chosen as a reference (sent when Generate is pressed). */
function MediaPick({ type, value, onChange, placeholder, exclude = [], field }: { type: "image" | "video" | "audio"; value: string; onChange: (id: string) => void; placeholder: string; exclude?: string[]; field: string }) {
	const assets = useEditor((e) => e.media.getAssets().filter((a) => a.type === type && isMediaPoolAsset(a)), ["media"]);
	const list = assets.filter((a) => a.id === value || !exclude.includes(a.id));
	return (
		<Select value={value || "none"} onValueChange={(v) => onChange(v === "none" ? "" : v)}>
			<SelectTrigger
				variant="outline"
				icon={<HugeiconsIcon icon={type === "video" ? Video01Icon : Image01Icon} className="size-3.5 text-[var(--gz-ai)]" />}
				className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] hover:border-[var(--gz-ai-border)] hover:bg-accent/60 h-9 w-full min-w-0 rounded-xl px-2.5 text-xs shadow-2xs transition-colors"
				data-point-field={field}
			>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent>
				<SelectItem value="none" className="text-xs">
					{list.length ? placeholder : `${placeholder} — add one to Media first`}
				</SelectItem>
				{list.map((a) => (
					<SelectItem key={a.id} value={a.id} className="text-xs">
						{a.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function Composer({ onStart, kind: fixed, results }: { onStart: ReturnType<typeof usePoint.getState>["start"]; kind?: Kind; results: ReactNode }) {
	const t = useT();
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
	const [prompt, setPrompt] = useDraft(`point.${kind}.prompt`, "");
	const [aspect, setAspect] = useDraft(`point.${kind}.aspect`, "");
	const [duration, setDuration] = useDraft(`point.${kind}.duration`, 0);
	const [quality, setQuality] = useDraft(`point.${kind}.quality`, "");
	// References from Media: the video's start frame, pictures an image model follows, a clip and a sound for video.
	const [startFrame, setStartFrame] = useDraft(`point.${kind}.start`, "");
	const [pictures, setPictures] = useDraft<string[]>(`point.${kind}.pictures`, []);
	const [price, setPrice] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	/** Set at once on press (state is async: a fast double click would start two paid jobs). */
	const running = useRef(false);
	/** When the last job was started: the second click of a double click (even after an instant answer) is ignored. */
	const lastStart = useRef(0);
	/** What that last press asked for: only the same request again within the second is a double click. */
	const lastSig = useRef("");
	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const portrait = !canvas || canvas.height >= canvas.width;
	/** References already sent to fal, by Media id: pressing Generate again doesn't upload them again. */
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
	const maxPictures = model?.limits?.max_reference_images ?? (kind === "image" ? 4 : 0);
	const maxChars = model?.limits?.max_prompt_characters ?? model?.limits?.max_simple_prompt_characters ?? 5000;

	// Sensible defaults per model: the project's own shape, a short take, the lowest quality (cheapest). Choices the
	// new model also offers are kept.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the defaults are picked when the model or the project shape changes, not when the lists are rebuilt
	useEffect(() => {
		if (!model) return;
		setAspect((cur) => (aspects.includes(cur) ? cur : aspects.includes(portrait ? "9:16" : "16:9") ? (portrait ? "9:16" : "16:9") : (aspects[0] ?? "")));
		setDuration((cur) => (durations.includes(cur) ? cur : durations.includes(5) ? 5 : (durations[0] ?? 0)));
		setQuality((cur) => (qualities.includes(cur) ? cur : (qualities[0] ?? "")));
		setPictures((cur) => cur.slice(0, Math.max(0, maxPictures)));
	}, [model, portrait]);

	const refs = kind === "video" ? (startFrame ? [startFrame] : []) : kind === "image" ? pictures : [];
	const input: PointInput = {
		kind,
		backend,
		prompt: prompt.trim(),
		model: model?.id ?? "",
		...(aspect ? { aspect_ratio: aspect } : {}),
		...(kind === "video" && duration ? { duration_seconds: duration } : {}),
		...(kind === "video" && quality ? { quality } : {}),
		...(refs.length ? { reference_count: refs.length } : {}),
	};
	const key = JSON.stringify(input);
	const timer = useRef<number | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: key is the request itself (JSON)
	useEffect(() => {
		setPrice(null);
		// (a WaveSpeed model prices its own form's request: schema-form.tsx)
		if (!input.prompt || !input.model || model?.fields?.length) return;
		if (timer.current) window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => {
			estimatePoint({ ...input, live: backend === "modal" ? false : undefined }).then(setPrice).catch(() => setPrice(null));
		}, 450);
		return () => {
			if (timer.current) window.clearTimeout(timer.current);
		};
	}, [key]);

	/** fal's ids of the chosen Media files (uploaded once). */
	const upload = async (ids: string[], as: Kind): Promise<string[]> => {
		const assets = EditorCore.getInstance().media.getAssets();
		const out: string[] = [];
		for (const id of ids) {
			const asset = assets.find((a) => a.id === id);
			if (!asset) throw new Error("A reference was removed from Media. Pick it again.");
			let pointId = uploaded.current.get(id);
			if (!pointId) {
				pointId = await pointReference(asset.file, as);
				uploaded.current.set(id, pointId);
			}
			out.push(pointId);
		}
		return out;
	};

	const generate = async () => {
		// A double click is the same request twice within a second: dropped. New words or settings pressed right after a run
		// are a new request and go (ai-matrix on v63k: a new prompt pressed 0.7 s after the last run did nothing at all).
		const sig = JSON.stringify([input, pictures, startFrame]);
		if (backend === "wavespeed" || running.current || (sig === lastSig.current && Date.now() - lastStart.current < 1000)) return;
		const { project, scenes } = EditorCore.getInstance();
		const projectId = project.getActiveOrNull()?.metadata.id;
		const sceneId = scenes.getActiveSceneOrNull()?.id;
		running.current = true;
		lastStart.current = Date.now();
		lastSig.current = sig;
		setBusy(true);
		try {
			const { reference_count: _count, ...request } = input;
			if (kind === "video") {
				if (startFrame) request.image_asset_ids = await upload([startFrame], "image");
			} else if (kind === "image" && pictures.length) {
				request.image_asset_ids = await upload(pictures, "image");
			}
			// Everything stays as it is: the same settings can be generated again or changed a little.
			if (project.getActiveOrNull()?.metadata.id !== projectId || scenes.getActiveSceneOrNull()?.id !== sceneId) return;
			await onStart(request, { projectId, sceneId });
		} catch (e) {
			if ((e as Error).name === "AbortError") return;
			const message = (e as Error).message;
			if (/key/i.test(message)) toast.error(message, { action: { label: "Settings", onClick: openFalSettings } });
			else toast.error(message);
		} finally {
			running.current = false;
			setBusy(false);
		}
	};

	const placeholder = KINDS.find((k) => k.id === kind)?.placeholder;
	const formRef = useRef<HTMLDivElement>(null);
	// A WaveSpeed model draws its own inputs and settings from its schema (null for a kie.ai model: the fixed form below).
	const run = useSchemaRun(model?.fields?.length ? model : undefined, { kind, prompt, setPrompt, placeholder: placeholder ?? "", portrait, onStart });
	const activeProvider = model?.api ?? backend;
	const applyStarterPrompt = (text: string) => {
		setPrompt(text);
		window.requestAnimationFrame(() => {
			formRef.current?.querySelector<HTMLTextAreaElement>("[data-point-field=prompt]")?.focus();
		});
	};
	const reset = () => {
		setPrompt("");
		setStartFrame("");
		setPictures([]);
		const shape = portrait ? "9:16" : "16:9";
		setAspect(aspects.includes(shape) ? shape : (aspects[0] ?? ""));
		setDuration(durations.includes(5) ? 5 : (durations[0] ?? 0));
		setQuality(qualities[0] ?? "");
		setPrice(null);
		run?.reset();
	};
	// a model picked here is the open project's pick of the job (Settings' outside a project): the next form starts on it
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
	const isDisabled = run ? (run.busy || !run.ready) : (backend === "wavespeed" || busy || !input.prompt || !input.model);
	const disabledReason = isDisabled && !busy && !run?.busy && !showRunProblem
		? (run?.problem ?? (backend === "wavespeed" ? t("Loading models…") : !input.model ? t("Loading models…") : !input.prompt ? t("Describe what to generate.") : ""))
		: "";

	return (
		<ToolLayout
			emptyStage={
				<StudioWelcome
					kind={kind === "video" ? "video" : "image"}
					modelTitle={model?.title}
					provider={activeProvider}
					hasPrompt={run ? run.hasPrompt : true}
					onPickPrompt={applyStarterPrompt}
				/>
			}
			form={
			<div ref={formRef} className="flex min-w-0 shrink-0 grow flex-col gap-3 p-3 [&>*]:min-w-0 [&>*]:max-w-full" data-point-form>
			{!fixed && <div className="border-[var(--gz-divider,var(--border))] bg-[var(--gz-well,var(--accent))] grid grid-cols-2 gap-1 rounded-xl border p-1">
				{KINDS.map((k) => {
					const active = kind === k.id;
					return (
						<button
							key={k.id}
							type="button"
							onClick={() => setKind(k.id)}
							className={cn(
								"flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors",
								active ? "border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground shadow-2xs" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
							)}
						>
							<HugeiconsIcon icon={k.id === "video" ? Video01Icon : Image01Icon} className={cn("size-3.5 shrink-0", active && "text-[var(--gz-ai)]")} />
							<span>{t(k.label)}</span>
						</button>
					);
				})}
			</div>}
			{/* the one order of every generator's form: what goes in → the model with its service → its own controls → the button */}
			{run?.inputs}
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
			{run && (
				<>
					{run.body}
				</>
			)}
			{!run && (
			<>
			{kind === "video" && (
				<div className="flex flex-col gap-1.5" data-studio-section="inputs">
					<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
					<MediaPick field="start-frame" type="image" value={startFrame} onChange={setStartFrame} placeholder={model?.needsImage ? "Start frame (needed)" : "Start frame: none (from text)"} />
				</div>
			)}
			{kind === "image" && maxPictures > 0 && (
				<div className="flex flex-col gap-1.5" data-studio-section="inputs">
					<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
					{[...pictures, ""].slice(0, maxPictures).map((id, i) => (
						<MediaPick
							key={id || "add"}
							field={`picture-${i}`}
							type="image"
							value={id}
							exclude={pictures}
							placeholder={i === 0 ? `Reference picture: none (up to ${maxPictures})` : "Another reference picture"}
							onChange={(v) => setPictures((cur) => (v ? [...cur.slice(0, i), v, ...cur.slice(i + 1)] : cur.filter((_, j) => j !== i)))}
						/>
					))}
				</div>
			)}
			<PromptComposer
				kind={kind === "video" ? "video" : "image"}
				value={prompt}
				onChange={setPrompt}
				placeholder={t(placeholder ?? "")}
				maxLength={maxChars}
			/>
			{(aspects.length > 1 || (kind === "video" && durations.length > 1) || (kind === "video" && qualities.length > 1)) && (
				<div className="border-border/75 bg-card/55 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5" data-studio-section="settings">
					<span className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
						<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3 shrink-0" />
						<span>{t("Output settings")}</span>
					</span>
					<div className="flex flex-wrap gap-1.5">
						{aspects.length > 1 && <Options field="aspect" icon={AspectRatioIcon} caption={t("Ratio")} value={aspect} options={aspects} onChange={setAspect} />}
						{kind === "video" && durations.length > 1 && <Options field="duration" icon={Clock01Icon} caption={t("Length")} value={String(duration)} options={durations.map(String)} label={(v) => t("{s} s", { s: v })} onChange={(v) => setDuration(Number(v))} />}
						{kind === "video" && qualities.length > 1 && <Options field="quality" icon={FullScreenIcon} caption={t("Quality")} value={quality} options={qualities} onChange={setQuality} />}
					</div>
				</div>
			)}
			</>
			)}
			</div>
			}
			results={results}
			foot={
				<div className="bg-background/95 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-2 border-t p-3 backdrop-blur-xs" data-point-footer>
					{showRunProblem && run?.problem && <GenerationProblem message={run.problem} missingReference={run.missingReference} />}
					{disabledReason && (
						<p id="point-generate-reason" className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-cta-disabled-reason="point">
							{disabledReason}
						</p>
					)}
					<GenerationActions onReset={reset} busy={busy || !!run?.busy} compact={run?.missingReference}>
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
							<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>{run.label}</span>
						</Button>
					) : (
						<Button
							className="h-auto min-h-10 w-full gap-2 rounded-xl px-4 py-2 text-[13px] leading-tight font-semibold whitespace-normal shadow-sm"
							disabled={backend === "wavespeed" || busy || !input.prompt || !input.model}
							title={disabledReason || undefined}
							aria-describedby={disabledReason ? "point-generate-reason" : undefined}
							onClick={generate}
							data-point-generate
						>
							{busy ? <Spinner className="size-3.5 shrink-0" /> : <HugeiconsIcon icon={SparklesIcon} className="size-4 shrink-0" />}
							<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>{ctaLabel}</span>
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
						<span className="text-foreground max-w-full truncate text-xs font-medium"><SelectValue /></span>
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
	// A new job's card comes into view (it lies under the form, often below the panel's edge: check-ai D6 / check-flow A5, 06.11).
	const box = useRef<HTMLDivElement>(null);
	const newest = jobs[0]?.id;
	useEffect(() => {
		if (newest && scrollToNew) box.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
	}, [newest, scrollToNew]);
	if (!jobs.length) return null;
	return (
		<div ref={box} className="px-2 pt-1 pb-3" data-point-results>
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
	// The model's title on the card, its id in the tooltip.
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
	const error = job.state === "failed" ? t((job.error ?? "Failed").split("\n\nDetails:")[0].split("\n")[0]).replace(/,? then press Retry\./, ".") : undefined;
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
					{showCharge && <p className="text-muted-foreground text-[11px] leading-4" data-point-charged>{t("Charged {amount}", { amount: price })}</p>}
					{/* made another way than asked (kie.ai instead of an empty WaveSpeed): its one line */}
					{job.note && (
						<p className="text-muted-foreground text-[11px] leading-4" data-point-note>
							{t(job.note)}
						</p>
					)}
				</>
			}
			failedAction={
				EMPTY_BALANCE.test(job.error ?? "") && job.prompt?.trim() ? (
					<Button size="sm" variant="outline" className="h-7 min-w-0 px-2.5 text-xs" title={t("Find it free on the web")} onClick={() => useAssetsPanelStore.getState().searchMedia(job.prompt)} data-point-free>
						<span className="truncate">{t("Find it free on the web")}</span>
					</Button>
				) : job.input ? (
					<Button size="sm" variant="outline" disabled={submitting} onClick={job.terminal ? another : () => void runAction(() => usePoint.getState().retry(job.id))} data-point-retry>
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
			dragData={ready ? { id: job.id, type: "source-file", name: job.prompt.slice(0, 40) || title, mediaType: job.kind, dur: job.kind === "image" ? 0 : (job.duration ?? 5), take: () => resultToMedia(job) } : undefined}
			attrs={{ "data-point-result": job.id, "data-point-state": job.state, title: undefined }}
			addAttrs={{ "data-point-to-timeline": "" }}
			revealAttrs={{ "data-point-to-media": "" }}
			stopAttrs={{ "data-point-cancel": "" }}
			removeAttrs={{ "data-point-dismiss": "" }}
		/>
	);
}

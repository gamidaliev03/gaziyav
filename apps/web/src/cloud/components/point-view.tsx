"use client";

// AI image / AI video (Media → Generate): pictures and clips from WaveSpeed's models (and kie.ai's, the cheap
// alternative) on the user's own keys, the price on the button before anything runs. Finished results stay on their
// cards until taken: into Media, or dragged onto the timeline like files.
import { useOwnUnfit } from "@/owngpu/components/unfit";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { cn } from "@/utils/ui";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Alert02Icon, Cancel01Icon, Settings01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { estimatePoint, jobModelId, type Kind, modelName, type PointInput, type PointJob, type PointModel, pointModels, pointReference, resultToMedia, resultToTimeline, usePoint } from "../client";
import { useT } from "@/i18n";
import { GenCard, GenList } from "@/generate/components/gen-card";
import { ToolLayout } from "@/generate/components/tool-layout";
import { useDraft } from "@/generate/run";
import { usd } from "@/fal/models";
import { openFalSettings, useAnyKey, useFal, useKeys } from "@/fal/client";
import { ActiveJobLine } from "./active-job";
import { useSchemaRun } from "./schema-form";
import { VideoComposer } from "./video-composer";
import { MachineLine } from "@/owngpu/components/machine-line";
import { OwnRowNote } from "./own-row-note";
import { chooseHere } from "@/settings/project-defaults";
import { ServiceSwitch, useJobService } from "@/settings/service-switch";
import { StartRingCard } from "@/owngpu/components/start-ring";
import { QueueAction, QueueLine, useQueueable } from "@/owngpu/components/own-queue";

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
	const { status, jobs: allJobs, refresh, start, poll } = usePoint();
	// Each project sees only the generations made in it (the owner, 16.11: no list of other projects' results).
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const jobs = useMemo(() => allJobs.filter((j) => j.projectId === projectId), [allJobs, projectId]);
	// Settings is a dialog over this panel: a key saved there fires no window focus, the panel follows the key itself.
	const keySet = useAnyKey();
	const keys = useKeys();
	const keysSig = keys ? `${+!!keys.wavespeed}${+keys.kie}` : "";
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
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [refresh]);

	// Active generations are followed every few seconds while the tab is open.
	useEffect(() => {
		if (!jobs.some((j) => j.state === "queued" || j.state === "running")) return;
		const t = window.setInterval(() => void poll(), 4000);
		return () => window.clearInterval(t);
	}, [jobs, poll]);

	if (!status) {
		return (
			<PanelView title={title}>
				<div className="flex h-40 items-center justify-center">
					<Spinner />
				</div>
			</PanelView>
		);
	}

	if (!status.connected) {
		return (
			<PanelView title={title}>
				<div className="flex flex-col items-center gap-3 px-4 pt-6 pb-4 text-center" data-ai-nokey>
					<p className="text-sm font-semibold">Pictures and clips from text</p>
					<Button onClick={openFalSettings} data-ai-open-settings>
						<HugeiconsIcon icon={Settings01Icon} className="mr-1.5 size-3.5" />
						Add a key
					</Button>
				</div>
			</PanelView>
		);
	}

	return (
		<PanelView
			title={title}
			// the video form is as tall as the panel (its form scrolls inside, Generate stays under it); Results lie below
			contentClassName="flex h-full flex-col"
			// No header row of its own: it held one small word («Models»), and it stood as an empty band above the form
			hideHeader
		>
			{/* Video: the results live inside the form's scroller (one scroller under the pinned Generate bar). */}
			{kind === "video" ? (
				<VideoComposer onStart={start} results={<Results jobs={jobs} kind="video" />} />
			) : (
				<ToolLayout form={<Composer onStart={start} kind={kind} />} results={<Results jobs={jobs} kind={kind ?? "image"} scrollToNew />} />
			)}
		</PanelView>
	);
}

/** A picture, clip or sound from Media chosen as a reference (sent when Generate is pressed). */
function MediaPick({ type, value, onChange, placeholder, exclude = [], field }: { type: "image" | "video" | "audio"; value: string; onChange: (id: string) => void; placeholder: string; exclude?: string[]; field: string }) {
	const assets = useEditor((e) => e.media.getAssets().filter((a) => a.type === type && !a.ephemeral), ["media"]);
	const list = assets.filter((a) => a.id === value || !exclude.includes(a.id));
	return (
		<Select value={value || "none"} onValueChange={(v) => onChange(v === "none" ? "" : v)}>
			<SelectTrigger className="h-8 text-xs" data-point-field={field}>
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

function Composer({ onStart, kind: fixed }: { onStart: ReturnType<typeof usePoint.getState>["start"]; kind?: Kind }) {
	const unfit = useOwnUnfit();
	const t = useT();
	// A request started on the home page (AI tiles) opens here in its mode, already typed.
	const [draft] = useState(() => usePoint.getState().draft);
	const [kindPick, setKind] = useDraft<Kind>("point.kind", draft?.kind ?? "video");
	const kind: Kind = fixed ?? kindPick;
	const [models, setModels] = useState<PointModel[]>([]);
	const [modelId, setModelId] = useDraft(`point.${kind}.model`, "");
	const keys = useKeys();
	const keysSig = keys ? `${+!!keys.wavespeed}${+keys.kie}` : "";
	// one service per job (Settings → Services, or this project's pick): the list is that service's alone
	const job = kind === "video" ? "video" : "image";
	const { service } = useJobService(job);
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
		setModels([]);
		pointModels(kind)
			.then((list) => {
				if (off) return;
				setModels(list);
			})
			.catch((e) => toast.error((e as Error).message));
		return () => {
			off = true;
		};
	}, [kind, keysSig, service]);

	const shown = models;
	useEffect(() => {
		setModelId((cur) => (shown.some((m) => m.id === cur) ? cur : (shown.find((m) => m.default) ?? shown[0])?.id ?? ""));
	}, [shown]);

	const model = useMemo(() => shown.find((m) => m.id === modelId), [shown, modelId]);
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
		prompt: prompt.trim(),
		model: modelId,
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
			estimatePoint(input).then(setPrice).catch(() => setPrice(null));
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
		if (running.current || (sig === lastSig.current && Date.now() - lastStart.current < 1000)) return;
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
			await onStart(request);
		} catch (e) {
			const message = (e as Error).message;
			if (/key/i.test(message)) toast.error(message, { action: { label: "Settings", onClick: openFalSettings } });
			else toast.error(message);
		} finally {
			running.current = false;
			setBusy(false);
		}
	};

	const placeholder = KINDS.find((k) => k.id === kind)?.placeholder;
	// A WaveSpeed model draws its own inputs and settings from its schema (null for a kie.ai model: the fixed form below).
	// (a press of «Queue» puts the request in the own card's batch instead of starting it, §14.4)
	const queueable = useQueueable(onStart);
	const run = useSchemaRun(model?.fields?.length ? model : undefined, { kind, prompt, setPrompt, placeholder: placeholder ?? "", portrait, onStart: queueable.onStart });
	// a model picked here is the open project's pick of the job (Settings' outside a project): the next form starts on it
	const pickModel = (id: string) => {
		setModelId(id);
		void chooseHere(job, id).catch(() => {});
	};

	return (
		<div className="flex flex-col gap-2 px-2 pb-2.5">
			{!fixed && <div className="bg-accent/60 grid grid-cols-2 gap-1 rounded-lg p-1">
				{KINDS.map((k) => (
					<button
						key={k.id}
						type="button"
						onClick={() => setKind(k.id)}
						className={cn("rounded-md py-1.5 text-xs font-medium", kind === k.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
					>
						{k.label}
					</button>
				))}
			</div>}
			{/* the one order of every generator's form: what goes in → the model with its service → its own controls → the button */}
			{run?.inputs}
			<div className="flex flex-col gap-1" data-model-block>
				{/* the model reads whole (its own row); its service and the settings sit on the label line above it, in the quiet colour */}
				<div className="flex h-6 items-center gap-1">
					<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{t("Model")}</span>
					<ServiceSwitch job={job} className="h-6" />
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
				<Select value={modelId} onValueChange={pickModel}>
				<SelectTrigger className="h-8 w-full min-w-0 text-xs" data-point-field="model" data-point-models={shown.length}>
					<SelectValue placeholder={models.length ? "Model" : "Loading models…"} />
				</SelectTrigger>
				<SelectContent>
					{/* one service's list, cheapest first (the server's order); the service is the word beside it */}
					{shown.map((m) => (
						<SelectItem key={m.id} value={m.id} disabled={!!unfit(m.id)} title={unfit(m.id) ?? undefined} className="text-xs" data-point-model={m.id} data-model-row={m.api ?? "wavespeed"} data-model-usd={m.usd ?? ""}>
							{m.title} <span className="text-muted-foreground ml-1">{[m.maker, fromPrice(m) && m.api !== "own" ? `${m.kind === "video" ? t("{price}/s", { price: bolt(fromPrice(m)) }) : bolt(fromPrice(m))}` : ""].filter(Boolean).join(" · ")}</span>
							{m.api === "own" && (unfit(m.id) ? <span className="text-muted-foreground block text-[11px]">{unfit(m.id)}</span> : <OwnRowNote model={m} />)}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			</div>
			{run && (
				<>
					{run.body}
					{run.problem && prompt.trim() && (
						<p className="text-[11px] text-amber-500" data-video-problem>
							{run.problem}
						</p>
					)}
					{/* the batch (own card, §14.4): «Queue» beside Generate keeps the request without starting the card */}
					<div className="flex items-center gap-1">
					<Button className="flex-1" disabled={run.busy || !run.ready} onClick={run.generate} data-point-generate data-price={run.price ?? ""} data-price-exact={run.exact ? "1" : "0"}>
						{run.busy ? <Spinner className="mr-2 size-3.5" /> : null}
						{run.label}
					</Button>
					<QueueAction own={model?.api === "own"} disabled={run.busy || !run.ready} onQueue={() => queueable.queue(run.generate)} />
					</div>
				</>
			)}
			{!run && (
			<>
			{kind === "video" && <MediaPick field="start-frame" type="image" value={startFrame} onChange={setStartFrame} placeholder={model?.needsImage ? "Start frame (needed)" : "Start frame: none (from text)"} />}
			{kind === "image" && maxPictures > 0 && (
				<div className="flex flex-col gap-1.5">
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
			<div className="relative">
				<Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={placeholder} className="min-h-24 resize-none pb-5 text-sm" maxLength={maxChars} data-point-field="prompt" />
				{prompt.length > maxChars * 0.8 && <span className="text-muted-foreground pointer-events-none absolute right-2 bottom-1 text-[10px]">{`${prompt.length} / ${maxChars}`}</span>}
			</div>
			{(aspects.length > 1 || (kind === "video" && durations.length > 1) || (kind === "video" && qualities.length > 1)) && (
				<div className="flex gap-1.5">
					{aspects.length > 1 && <Options field="aspect" value={aspect} options={aspects} onChange={setAspect} />}
					{kind === "video" && durations.length > 1 && <Options field="duration" value={String(duration)} options={durations.map(String)} label={(v) => `${v} s`} onChange={(v) => setDuration(Number(v))} />}
					{kind === "video" && qualities.length > 1 && <Options field="quality" value={quality} options={qualities} onChange={setQuality} />}
				</div>
			)}
			<Button disabled={busy || !input.prompt || !input.model} onClick={generate} data-point-generate>
				{busy ? <Spinner className="mr-2 size-3.5" /> : null}
				{/* kie.ai's list price (it quotes nothing beforehand): «from»; the card shows what it charged */}
				{(price ?? (model ? fromPrice(model) : null)) != null ? t("Generate · from {price}", { price: bolt(price ?? (model ? fromPrice(model) : null)) }) : t("Generate")}
			</Button>
			</>
			)}
			{/* the own card's machine line, under a form whose picked model runs there */}
			{model?.api === "own" && <MachineLine />}
			<QueueLine onStart={onStart} />
			<ActiveJobLine kind={kind} />
		</div>
	);
}

function Options({ value, options, onChange, label, field }: { value: string; options: string[]; onChange: (v: string) => void; label?: (v: string) => string; field: string }) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger className="h-8 flex-1 px-2 text-xs" data-point-field={field}>
				<SelectValue />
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
		if (newest && scrollToNew) box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
	// Stop frees the queue: the card goes and the form keeps every setting, so the same Generate runs it again. A provider
	// that may still bill a started job (kie.ai) keeps the card with that one line.
	const stop = () =>
		void usePoint
			.getState()
			.cancel(job.id)
			.then(() => {
				const now = usePoint.getState().jobs.find((j) => j.id === job.id);
				if (!now?.error || now.error === "Cancelled") forget(job.id);
			})
			.catch((e) => toast.error((e as Error).message));
	const [adding, setAdding] = useState(false);
	const ready = job.state === "succeeded" && job.files.length > 0;
	// The model's title on the card, its id in the tooltip.
	const modelId = jobModelId(job);
	const title = modelName(modelId, job.title);
	const src = ready ? `/api/cloud/file/${job.id}/0` : null;
	const fileName = job.files[0]?.name ?? `${job.prompt.slice(0, 40) || title}`;
	const name = job.input?.name?.trim() || job.prompt.trim() || title;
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
	const state = job.state === "succeeded" ? "done" : job.state;
	const error = job.state === "failed" ? t((job.error ?? "Failed").split("\n\nDetails:")[0].split("\n")[0]).replace(/,? then press Retry\./, ".") : undefined;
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
				String(modelId ?? "").startsWith("own/") ? t("Own card") : bolt(job.cost),
			]}
			url={src}
			progress={job.progress}
			stage={job.stage ? t(job.stage) : undefined}
			error={error}
			busy={adding}
			extra={
				<>
					{/* made another way than asked (kie.ai instead of an empty WaveSpeed): its one line */}
					{job.note && (
						<p className="text-muted-foreground text-[11px] leading-4" data-point-note>
							{t(job.note)}
						</p>
					)}
					{/* the own card's start while the job is not running yet: the ring with one growing percent and a calm line (§11) */}
					{typeof job.startPct === "number" && job.state === "queued" && <StartRingCard pct={job.startPct} line={job.stage} kind={job.kind} />}
				</>
			}
			failedAction={
				// An empty balance: the same words free — Media's web pictures and stock clips, one press
				EMPTY_BALANCE.test(job.error ?? "") && job.prompt?.trim() ? (
					<Button size="sm" variant="outline" className="h-7 min-w-0 px-2.5 text-xs" title={t("Find it free on the web")} onClick={() => useAssetsPanelStore.getState().searchMedia(job.prompt)} data-point-free>
						<span className="truncate">{t("Find it free on the web")}</span>
					</Button>
				) : null
			}
			onAdd={job.kind !== "audio" ? () => void add("timeline") : undefined}
			addLabel={job.replaces ? "Replace the picture" : "Add to timeline"}
			addTitle={job.replaces ? "Put it in the picture's place" : undefined}
			onReveal={() => void add("media")}
			hand={ready && job.kind !== "audio" ? () => resultToMedia(job) : undefined}
			onAnother={job.input ? () => void usePoint.getState().start(job.input as PointInput).catch((e) => toast.error((e as Error).message)) : undefined}
			download={src ? { url: src, name: fileName } : undefined}
			onRemove={() => {
				// A running job is stopped too (nothing more is billed), then removed.
				if (active) stop();
				forget(job.id);
			}}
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

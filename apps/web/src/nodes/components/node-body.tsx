"use client";

// A node's own controls, under its source switch: the words, the pick (a file, a Media item, the selected clip), or the
// generator's settings — the SAME lists the left panel uses (pointModels for pictures and video, the voice model and
// voice picker of the Voice panel, the lipsync models of the Lipsync window, the Translator's languages). Every value
// lives in the node's params (params.ts), so it is saved with the board and undone with it.
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import type { Kind, PointModel } from "@/cloud/client";
import { Choice } from "@/cloud/components/source-pick";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { unitPrice, useChoice, useKeys } from "@/fal/client";
import { apiOf, byPrice, comparable, type FalModel, falModel, modelsFor, usd } from "@/fal/models";
import { AddVoiceDialog, removeSavedVoice, useAllSavedVoices } from "@/generate/components/my-voices";
import { VoiceLanguage } from "@/generate/components/voice-language";
import { myCards, platformCards, useVoiceLang, VoicePicker } from "@/generate/components/voice-picker";
import { useCanAddVoice } from "@/generate/service-voices";
import { nodeVoiceModel, nodeVoiceService, voiceModelsOf } from "@/complete/node-voice";
import { isOwnId } from "@/owngpu/catalog";
import { platformOf, sharesVoices } from "@/wavespeed/voice-platforms";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useLang, useT } from "@/i18n";
import { type JobRow, optionsOfService } from "@/settings/jobs";
import { serviceName, serviceNeeds, useJobService } from "@/settings/service-switch";
import { useServices } from "@/settings/services-store";
import { modelsFor as nodeModelList } from "../run/cloud";
import { importToMedia } from "@/studio/client/editor-bridge";
import { cn } from "@/utils/ui";
import { type WsField, type WsGenModel, wsDefaults, wsLabel } from "@/wavespeed/schema";
import { type Board, type BoardNode, edgesInto, modeOf } from "../model";
import { NODE_SERVICES, type NodeService, nodeService, obj, PARAM, str, videoModeOf } from "../params";
import { useNodesStore } from "../store";
import { selectedClipFor } from "./clip-source";

/** Everything inside a card that takes the pointer is «nodrag nowheel»: the board does not move under a press there. */
export const FIELD = "nodrag nowheel";

const ACCEPT: Record<string, string> = {
	audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac",
	picture: "image/png,image/jpeg,image/webp,image/heic",
	video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm",
};

/** Media items a kind can be (a sound may be a video's own sound). */
export const mediaFits = (kind: BoardNode["kind"], type: string) =>
	kind === "picture" ? type === "image" : kind === "video" ? type === "video" : kind === "audio" ? type === "audio" || type === "video" : false;

const setParams = (id: string, patch: Record<string, unknown>) => useNodesStore.getState().setParams(id, patch);

function Words({ node, name, placeholder, rows = 3 }: { node: BoardNode; name: string; placeholder: string; rows?: number }) {
	const t = useT();
	return (
		<Textarea
			value={str(node.params[name])}
			onChange={(e) => setParams(node.id, { [name]: e.target.value })}
			placeholder={t(placeholder)}
			rows={rows}
			maxLength={5000}
			className={cn(FIELD, "min-h-16 resize-none text-xs")}
			data-node-field={name}
		/>
	);
}

/** Upload: the file goes into Media at once (an upload is a Media item like any other) and the node shows it. */
function UploadPick({ node }: { node: BoardNode }) {
	const t = useT();
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const name = useEditor((e) => (node.source?.from === "media" ? (e.media.getAssets().find((a) => a.id === (node.source as { id: string }).id)?.name ?? "") : ""), ["media"]);
	const pick = async (file: File) => {
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		setBusy(true);
		try {
			const asset = await importToMedia(editor, file, projectId, "source");
			useNodesStore.getState().setSource(node.id, { from: "media", id: asset.id });
		} catch (e) {
			toast.error(t((e as Error).message));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="flex min-w-0 items-center gap-1.5">
			<button
				type="button"
				disabled={busy}
				onClick={() => input.current?.click()}
				className={cn(FIELD, "border-input hover:bg-accent h-8 shrink-0 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-50")}
				data-node-upload
			>
				{t(busy ? "Adding…" : name ? "Another file…" : "Choose a file…")}
			</button>
			{name && (
				<span className="text-muted-foreground min-w-0 truncate text-[11px]" title={name} data-no-translate>
					{name}
				</span>
			)}
			<input
				ref={input}
				type="file"
				accept={ACCEPT[node.kind]}
				className="hidden"
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (file) void pick(file);
				}}
			/>
		</div>
	);
}

/** From Media: the items of the node's kind, newest last as Media lists them. */
function MediaPick({ node }: { node: BoardNode }) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets().filter((a) => !a.ephemeral && mediaFits(node.kind, a.type)), ["media"]);
	const value = node.source?.from === "media" ? node.source.id : "";
	return (
		<Select value={assets.some((a) => a.id === value) ? value : undefined} onValueChange={(id) => useNodesStore.getState().setSource(node.id, { from: "media", id })}>
			<SelectTrigger className={cn(FIELD, "h-8 w-full min-w-0 text-xs [&>span]:min-w-0 [&>span]:truncate")} data-node-media-pick aria-label={t("From Media")}>
				<SelectValue placeholder={t(assets.length ? "Pick from Media" : "Media is empty")} />
			</SelectTrigger>
			<SelectContent>
				{assets.map((a) => (
					<SelectItem key={a.id} value={a.id} className="text-xs" data-no-translate>
						{node.kind === "audio" && a.type === "video" ? t("Sound of {name}", { name: a.name }) : a.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** From the timeline: the selected clip's own piece (or a text clip's words), taken when pressed. */
function TimelinePick({ node }: { node: BoardNode }) {
	const t = useT();
	const can = useEditor((e) => !!selectedClipFor(e, node.kind));
	const src = node.source?.from === "clip" ? node.source : null;
	const take = () => {
		const ref = selectedClipFor(EditorCore.getInstance(), node.kind);
		if (ref) useNodesStore.getState().setSource(node.id, ref);
	};
	return (
		<div className="flex min-w-0 flex-col gap-1">
			<button
				type="button"
				disabled={!can}
				onClick={take}
				title={can ? undefined : t("Select a clip on the timeline first")}
				className={cn(FIELD, "border-input hover:bg-accent h-8 rounded-md border px-2.5 text-left text-xs font-medium transition-colors disabled:opacity-50")}
				data-node-take-clip
			>
				{t(src ? "Take the selected clip again" : "Take the selected clip")}
			</button>
			{src && (
				<span className="text-muted-foreground flex min-w-0 gap-1.5 text-[11px]" data-node-clip={src.elementId}>
					<span className="min-w-0 truncate" data-no-translate>
						{src.name}
					</span>
					{src.trim && <span className="shrink-0 tabular-nums">{`${clock(src.trim.from)} – ${clock(src.trim.from + src.trim.length)}`}</span>}
				</span>
			)}
		</div>
	);
}

/** The schema helpers read a list row as a WaveSpeed model (as the AI panels' schema form does). */
const asModel = (m: PointModel, kind: Kind): WsGenModel => ({ id: m.id, api: "wavespeed", kind: kind === "image" ? "image" : "video", type: "", mode: m.mode, title: m.title, maker: m.maker ?? "", note: m.note ?? "", usd: m.usd ?? 0, unit: m.unit ?? "run", fields: m.fields ?? [], spicy: !!m.spicy });

const SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3"];
const rangeOf = (f: WsField): number[] | null =>
	f.min !== undefined && f.max !== undefined && Number.isInteger(f.min) && Number.isInteger(f.max) && f.max - f.min <= 60 ? Array.from({ length: f.max - f.min + 1 }, (_, i) => (f.min as number) + i) : null;

/** A number as typed: kept as text while it is not a number yet («0.»), sent as a number once it is. */
const asNumber = (text: string): number | string => {
	const v = text.replace(",", ".").replace(/[^\d.-]/g, "");
	return v !== "" && Number.isFinite(Number(v)) && !v.endsWith(".") ? Number(v) : v;
};

/** One more setting of a model's schema, by its type: LoRA rows (link and strength), negative words, a number, a text. */
function FreeField({ field: f, label, value, onChange }: { field: WsField; label: string; value: unknown; onChange: (v: unknown) => void }) {
	const t = useT();
	if (f.role === "loras") {
		const max = f.maxItems ?? 3;
		const rows = (Array.isArray(value) ? (value as Array<{ path: string; scale: number | string }>) : []).slice(0, max);
		const shown = rows.length < max ? [...rows, { path: "", scale: 1 }] : rows;
		return (
			<div className={cn(FIELD, "flex flex-col gap-1")} data-node-setting={f.name}>
				<span className="text-muted-foreground text-[11px]">{label}</span>
				{shown.map((row, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
					<div key={i} className="flex gap-1.5">
						<Input
							value={row.path}
							placeholder={t("link or name")}
							className="h-8 min-w-0 flex-1 text-xs"
							onChange={(e) => onChange([...rows.slice(0, i), { ...row, path: e.target.value }, ...rows.slice(i + 1)].filter((r) => r.path.trim()))}
						/>
						<Input value={String(row.scale)} inputMode="decimal" title={t("Strength")} aria-label={t("Strength")} className="h-8 w-14 text-xs" onChange={(e) => onChange([...rows.slice(0, i), { ...row, scale: asNumber(e.target.value) }, ...rows.slice(i + 1)])} />
					</div>
				))}
			</div>
		);
	}
	const numeric = f.type === "integer" || f.type === "number";
	const text = value === undefined || value === null ? "" : String(value);
	if (f.role === "negative" || (!numeric && f.type === "string" && /prompt|negative/i.test(f.name)))
		return (
			<Textarea value={text} onChange={(e) => onChange(e.target.value || undefined)} placeholder={label} rows={2} className={cn(FIELD, "min-h-12 resize-none text-xs")} data-node-setting={f.name} />
		);
	return (
		<span className={cn(FIELD, "flex min-w-0 items-center gap-2 text-xs")}>
			<span className="text-muted-foreground min-w-0 flex-1 truncate">{label}</span>
			<Input
				value={text}
				inputMode={numeric ? "decimal" : undefined}
				placeholder={numeric && f.min !== undefined && f.max !== undefined ? `${f.min}–${f.max}` : f.default !== undefined ? String(f.default) : ""}
				onChange={(e) => onChange(e.target.value === "" ? undefined : numeric ? asNumber(e.target.value) : e.target.value)}
				className="h-8 w-24 text-xs"
				aria-label={label}
				data-node-setting={f.name}
			/>
		</span>
	);
}

/** The model a node runs when none was picked: the list's own start (as the panels pick it). */
export const startModel = (list: PointModel[]) => list.find((m) => m.default) ?? list[0];

/** Pictures and video: the model list of the AI panels (cheapest first, the service of the job), its own settings. */
function GenerateControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const kind: Kind = node.kind === "picture" ? "image" : "video";
	const mode = kind === "video" ? videoModeOf(board, node.id) : undefined;
	const keys = useKeys();
	const keysSig = keys ? `${+!!keys.wavespeed}${+!!keys.kie}` : "";
	// the list of the job's service: another service picked (here, in a panel or in Settings) reads the list again
	const { service } = useJobService(kind);
	const own = nodeService(node.params);
	const [models, setModels] = useState<PointModel[] | null>(null);
	const [more, setMore] = useState(false);
	useEffect(() => {
		let off = false;
		setModels(null);
		nodeModelList(kind, mode, own)
			.then((list) => !off && setModels(list))
			.catch((e) => !off && (setModels([]), toast.error((e as Error).message)));
		return () => {
			off = true;
		};
	}, [kind, mode, keysSig, service, own]);
	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	// a model's description through the AI windows' rule (t()); in another language an untranslated one is not shown
	const english = useLang((s) => s.lang) === "en";
	const noteOf = (note: string | undefined) => {
		if (!note) return undefined;
		const said = t(note);
		return english || said !== note ? said : undefined;
	};
	const portrait = !canvas || canvas.height >= canvas.width;
	const picked = str(node.params[PARAM.model]);
	const model = models?.find((m) => m.id === picked) ?? (models ? startModel(models) : undefined);
	const promptWired = edgesInto(board, node.id).some((e) => e.to.port === "prompt");
	const ws = model?.fields?.length ? asModel(model, kind) : null;
	const fields = obj(node.params[PARAM.fields]);
	const values = useMemo(() => (ws ? { ...wsDefaults(ws, portrait), ...fields } : fields), [ws, portrait, fields]);
	const setField = (name: string, v: unknown) => setParams(node.id, { [PARAM.fields]: { ...fields, [name]: v } });

	const choice = (f: WsField) => {
		if (f.role === "size" && !f.options?.length) return null;
		const options = f.options?.map(String) ?? rangeOf(f)?.map(String);
		if (!options?.length) return null;
		const numeric = f.type === "integer" || f.type === "number";
		return (
			<span key={f.name} className={cn(FIELD, "flex min-w-0")} title={t(wsLabel(f, ws as WsGenModel))}>
				<Choice
					field={f.name}
					title={t(wsLabel(f, ws as WsGenModel))}
					value={String(values[f.name] ?? "")}
					options={options}
					label={f.role === "duration" ? (v) => t("{s} s", { s: v }) : f.role === "aspect" ? (v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v) : undefined}
					onChange={(v) => setField(f.name, numeric ? Number(v) : v)}
				/>
			</span>
		);
	};
	const toggle = (f: WsField) => {
		const id = `${node.id}-${f.name}`;
		return (
			<span key={f.name} className="flex items-center gap-2 text-xs">
				<Switch id={id} className={FIELD} checked={values[f.name] === true} onCheckedChange={(v) => setField(f.name, v)} />
				<label htmlFor={id}>{t(wsLabel(f, ws as WsGenModel))}</label>
			</span>
		);
	};
	const settings = ws?.fields.filter((f) => !f.media && f.role !== "prompt") ?? [];
	const main = settings.filter((f) => f.role === "aspect" || f.role === "duration" || f.role === "resolution" || f.role === "size");
	const switches = settings.filter((f) => f.type === "boolean" && !main.includes(f));
	const rest = settings.filter((f) => !main.includes(f) && !switches.includes(f) && (f.options?.length || rangeOf(f)));
	// everything else the model takes (seed, negative words, guidance, steps, strength, LoRA…): the canvas is the place
	// for full control, so none of the schema is hidden — one press («More settings») away
	const free = settings.filter((f) => !main.includes(f) && !switches.includes(f) && !rest.includes(f) && f.type !== "boolean");

	// a kie.ai row has no schema: its limits give the shape, the length and the quality (as the panel's fixed form)
	const limits = !ws ? model?.limits : undefined;
	const fixed = (name: string, title: string, options: Array<string | number> | undefined, fallback: string) =>
		options?.length ? (
			<span key={name} className={cn(FIELD, "flex min-w-0")}>
				<Choice
					field={name}
					title={t(title)}
					value={String(node.params[name] ?? fallback)}
					options={options.map(String)}
					label={name === PARAM.duration ? (v) => t("{s} s", { s: v }) : undefined}
					onChange={(v) => setParams(node.id, { [name]: name === PARAM.duration ? Number(v) : v })}
				/>
			</span>
		) : null;
	const aspects = limits?.supported_aspect_ratios;
	const fallbackShape = aspects?.includes(portrait ? "9:16" : "16:9") ? (portrait ? "9:16" : "16:9") : (aspects?.[0] ?? "");
	const durations = limits?.supported_durations_seconds;

	return (
		<div className="flex flex-col gap-1.5">
			<ModelLine job={kind} node={node} />
			<Select value={model?.id} onValueChange={(id) => setParams(node.id, { [PARAM.model]: id, [PARAM.fields]: undefined })}>
				<SelectTrigger className={cn(FIELD, "h-8 w-full min-w-0 text-xs [&>span]:min-w-0 [&>span]:truncate")} data-node-model data-node-models={models?.length ?? 0} title={noteOf(model?.note)} aria-label={t("Model")}>
					<SelectValue placeholder={t(models ? "No models for this" : "Loading models…")} />
				</SelectTrigger>
				<SelectContent>
					{(models ?? []).map((m) => (
						<SelectItem key={m.id} value={m.id} className="text-xs" data-node-model-row={m.id}>
							{m.title}
							<span className="text-muted-foreground ml-1">{[m.maker, typeof m.usd === "number" && m.usd > 0 && !String(m.id).startsWith("own/") ? (m.kind === "video" ? t("{price}/s", { price: usd(m.usd) }) : usd(m.usd)) : ""].filter(Boolean).join(" · ")}</span>
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			{!promptWired && <Words node={node} name={PARAM.prompt} placeholder={kind === "image" ? "Describe the picture: subject, setting, light, style…" : "What happens in the shot: subject, action, camera, light, style…"} />}
			{ws ? (
				<>
					{main.length > 0 && <div className="flex flex-wrap gap-1.5">{main.map(choice)}</div>}
					{switches.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">{switches.map(toggle)}</div>}
					{rest.length + free.length > 0 && (
						<>
							<button type="button" className={cn(FIELD, "text-muted-foreground hover:text-foreground -my-0.5 h-6 self-start rounded px-1 text-[11px]")} onClick={() => setMore((v) => !v)}>
								{t(more ? "Fewer settings" : "More settings")}
							</button>
							{more && (
								<div className="flex flex-col gap-1.5">
									{rest.map((f) => (
										<span key={f.name} className="flex min-w-0 items-center gap-2 text-xs">
											<span className="text-muted-foreground min-w-0 flex-1 truncate">{t(wsLabel(f, ws))}</span>
											{choice(f)}
										</span>
									))}
									{free.map((f) => (
										<FreeField key={f.name} field={f} label={t(wsLabel(f, ws))} value={fields[f.name]} onChange={(v) => setField(f.name, v)} />
									))}
								</div>
							)}
						</>
					)}
				</>
			) : (
				limits && (
					<div className="flex flex-wrap gap-1.5">
						{fixed(PARAM.aspect, "Frame shape", aspects?.length ? aspects : kind === "image" ? SHAPES : undefined, fallbackShape)}
						{kind === "video" && fixed(PARAM.duration, "Length", durations, String(durations?.includes(5) ? 5 : (durations?.[0] ?? "")))}
						{kind === "video" && fixed(PARAM.quality, "Quality", limits.supported_qualities, limits.supported_qualities?.[0] ?? "")}
					</div>
				)
			)}
		</div>
	);
}

/** Voice: the voice model of the project (the Voice panel's own select), its voices, the language, the words. */
function VoiceControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const words = str(node.params[PARAM.text]);
	const lang = useVoiceLang(words);
	// the node's voice model: its own service's (and pick), else Settings' choice (complete/node-voice.ts)
	const { row } = useJobService("tts");
	const chosen = useChoice("tts");
	const service = nodeVoiceService(node.params, row, chosen);
	const models = useMemo(() => voiceModelsOf(row, service), [row, service]);
	const model = nodeVoiceModel(node.params, row, chosen);
	const platform = platformOf(model.id);
	// the voices of THAT model's platform: its ready voices (with the looks where it has them) and My voices of it
	const all = useAllSavedVoices();
	const saved = useMemo(() => all.filter((v) => sharesVoices(v.platform, platform?.id)), [all, platform?.id]);
	const library = useMemo(() => platformCards(model.id), [model.id]);
	const cards = useMemo(() => [...myCards(saved), ...library], [saved, library]);
	const picked = str(node.params[PARAM.voice]);
	// a voice of another model's platform is not offered: the model's first ready voice shows (and runs) in its place
	const value = cards.some((c) => c.id === picked) ? picked : (cards[0]?.id ?? "");
	const wired = edgesInto(board, node.id).some((e) => e.to.port === "text");
	// «＋ Add voice»: the Voice panel's own dialog, offered where the chosen voice model can clone (and the node speaks on
	// that platform: the dialog adds the voice for Settings' model)
	const canAdd = useCanAddVoice() && platformOf(chosen.id)?.id === platform?.id;
	const [adding, setAdding] = useState(false);
	const pick = (id: string) => setParams(node.id, { [PARAM.voice]: id });
	return (
		<div className="flex flex-col gap-1.5">
			{!wired && <Words node={node} name={PARAM.text} placeholder="What should the voice say?" />}
			<ModelLine job="tts" node={node} />
			<NodeVoiceModelSelect node={node} models={models} value={model} service={service} row={row} />
			<div className={FIELD}>
				<VoicePicker
					label="node"
					title="Voice"
					cards={cards}
					value={value}
					onPick={pick}
					onAdd={canAdd ? () => setAdding(true) : undefined}
					onRemove={(id) => void removeSavedVoice(id, t).then((gone) => gone && picked === id && setParams(node.id, { [PARAM.voice]: undefined }))}
				/>
			</div>
			<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={pick} />
			<div className={FIELD}>
				<VoiceLanguage value={str(node.params[PARAM.lang]) || "auto"} onChange={(code) => setParams(node.id, { [PARAM.lang]: code })} />
			</div>
			{!value && <span className="text-muted-foreground text-[11px]">{t("Choose a voice")}</span>}
		</div>
	);
}

/**
 * A Voice node's voice model: the models Settings → Services lists for Voice on the service the node runs on, cheapest
 * first; the pick is the node's own. A service with nothing listed (no key yet) says what it needs instead.
 */
function NodeVoiceModelSelect({ node, models, value, service, row }: { node: BoardNode; models: FalModel[]; value: FalModel; service: string; row: JobRow | null }) {
	const t = useT();
	const needs = row?.services.find((s) => s.id === service);
	if (!models.length) {
		return (
			<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
				{(needs && serviceNeeds(needs, t)) || t("No models")}
			</span>
		);
	}
	return (
		<Select value={models.some((m) => m.id === value.id) ? value.id : models[0].id} onValueChange={(id) => setParams(node.id, { [PARAM.model]: id })}>
			<SelectTrigger className={cn(FIELD, "h-8 w-full min-w-0 text-xs [&>span]:min-w-0 [&>span]:truncate")} data-node-model data-voice-model-trigger aria-label={t("Voice model")}>
				<SelectValue placeholder={t("Model")} />
			</SelectTrigger>
			<SelectContent>
				{models.map((m) => (
					<SelectItem key={m.id} value={m.id} className="text-xs" data-node-model-row={m.id}>
						{m.title}
						{/* the own card is paid by its time, never by the words */}
						{!isOwnId(m.id) && <span className="text-muted-foreground ml-1 tabular-nums">{usd(unitPrice(m))}/1k</span>}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * The line over a model list: «Model», and the service the job runs on (Settings → Services, or this project's pick) —
 * the panels' own switch, so the canvas runs exactly where the panels run.
 */
function ModelLine({ job, node }: { job: "image" | "video" | "lipsync" | "tts"; node: BoardNode }) {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-6 items-center gap-1")} data-node-service-line>
			<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{t("Model")}</span>
			<NodeServiceMenu job={job} node={node} />
		</div>
	);
}

/**
 * Where this node runs: «As in Settings (WaveSpeed)» — the job's service of Settings → Services or the project — or a
 * service of its own for this node only (marked in the accent colour with «this node»); the node's model list is then
 * that service's, and its runs go there.
 */
function NodeServiceMenu({ job, node }: { job: "image" | "video" | "lipsync" | "tts"; node: BoardNode }) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const { row, service } = useJobService(job);
	const own = nodeService(node.params);
	if (!row) return null;
	const named = (id: string) => {
		const s = row.services.find((x) => x.id === id);
		return s ? serviceName(s, t, ru) : id;
	};
	const choices = row.services.filter((s) => (NODE_SERVICES as readonly string[]).includes(s.id));
	return (
		// opened: the services read again (a key added since in Settings makes its service pickable here at once)
		<DropdownMenu onOpenChange={(open) => open && void useServices.getState().load()}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={t("Service")}
					title={own ? t("Only this node runs here; Settings → Services stays as it is") : t("As in Settings → Services")}
					className={cn("flex h-6 max-w-44 shrink-0 items-center gap-1 rounded-md px-1 text-xs outline-none", own ? "text-primary" : "text-muted-foreground hover:text-foreground focus-visible:text-foreground")}
					data-node-service={own ?? service}
					data-node-service-own={own ?? undefined}
				>
					<span className="truncate">{named(own ?? service)}</span>
					{own && <span className="shrink-0 text-[11px]">{t("· this node")}</span>}
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-52" data-node-service-menu>
				<DropdownMenuRadioGroup value={own ?? ""} onValueChange={(v) => setParams(node.id, { [PARAM.service]: v || undefined, [PARAM.model]: undefined, [PARAM.fields]: undefined })}>
					<DropdownMenuRadioItem value="" className="text-xs" data-node-service-pick="">
						{t("As in Settings ({name})", { name: named(service) })}
					</DropdownMenuRadioItem>
					{choices.map((s) => {
						const off = serviceNeeds(s, t);
						return (
							<DropdownMenuRadioItem key={s.id} value={s.id} disabled={!s.usable} className="text-xs" data-node-service-pick={s.id}>
								<span className="flex w-full min-w-0 items-baseline gap-2">
									<span className="truncate">{t("Only here: {name}", { name: serviceName(s, t, ru) })}</span>
									{off && <span className="text-muted-foreground ml-auto shrink-0">{off}</span>}
								</span>
							</DropdownMenuRadioItem>
						);
					})}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * A node that runs on one service only (the text writer: Gaziyav AI): the same «Model · service» line as the other AI
 * nodes, its menu holding that one choice (Settings has nothing else for it).
 */
function FixedServiceLine({ name }: { name: string }) {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-6 items-center gap-1")} data-node-service-line>
			<span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{t("Model")}</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label={t("Service")}
						title={t("As in Settings → Services")}
						className="text-muted-foreground hover:text-foreground focus-visible:text-foreground flex h-6 max-w-44 shrink-0 items-center gap-1 rounded-md px-1 text-xs outline-none"
						data-node-service={name}
					>
						<span className="truncate">{t(name)}</span>
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="min-w-52" data-node-service-menu>
					<DropdownMenuRadioGroup value="">
						<DropdownMenuRadioItem value="" className="text-xs" data-node-service-pick="">
							{t("As in Settings ({name})", { name: t(name) })}
						</DropdownMenuRadioItem>
					</DropdownMenuRadioGroup>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

/** The lipsync models of the service chosen for Lipsync (the Lipsync window's own list) — or of the node's own — cheapest first. */
export function useLipModels(own?: NodeService): { models: FalModel[]; chosen: FalModel } {
	const keys = useKeys();
	const chosen = useChoice("lipsync");
	const { row, service: jobs } = useJobService("lipsync");
	const service = own ?? jobs;
	return useMemo(() => {
		const listed = row ? optionsOfService(row.options, service).map((o) => falModel(o.id)).filter((m): m is FalModel => !!m) : [];
		const list = listed.length ? listed : modelsFor("lipsync", keys).filter((m) => String(apiOf(m)) === (own ?? String(apiOf(chosen))));
		return { models: byPrice(list, (m) => comparable(m, unitPrice(m))), chosen };
	}, [row, service, keys, chosen]);
}

/** Lipsync: the Lipsync window's models of the job's service; none picked (or one of another service) = the one chosen. */
function LipsyncControls({ node }: { node: BoardNode }) {
	const t = useT();
	const own = nodeService(node.params);
	const { models, chosen } = useLipModels(own);
	const value = str(node.params[PARAM.model]);
	const current = models.some((m) => m.id === value) ? value : own ? (models[0]?.id ?? chosen.id) : chosen.id;
	// a service with nothing listed for Lipsync (its key not in yet) says what it needs, never an empty list
	const { row, service: jobs } = useJobService("lipsync");
	const runsOn = row?.services.find((s) => s.id === (own ?? jobs));
	if (!models.length) {
		return (
			<div className="flex flex-col gap-1">
				<ModelLine job="lipsync" node={node} />
				<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
					{(runsOn && serviceNeeds(runsOn, t)) || t("No models")}
				</span>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-1">
		<ModelLine job="lipsync" node={node} />
		<Select value={current} onValueChange={(id) => setParams(node.id, { [PARAM.model]: id })}>
			<SelectTrigger className={cn(FIELD, "h-8 w-full min-w-0 text-xs [&>span]:min-w-0 [&>span]:truncate")} data-node-model aria-label={t("Lipsync model")}>
				<SelectValue placeholder={t("Model")} />
			</SelectTrigger>
			<SelectContent>
				{models.map((m) => (
					<SelectItem key={m.id} value={m.id} className="text-xs" data-node-model-row={m.id}>
						{m.title}
						<span className="text-muted-foreground ml-1">{usd(unitPrice(m))}</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
		</div>
	);
}

/** Dub: the Translator's languages. */
function DubControls({ node }: { node: BoardNode }) {
	const t = useT();
	const langs = DUB_LANGUAGES.filter((l) => l.local);
	const value = str(node.params[PARAM.language]) || "en";
	return (
		<div className="flex flex-col gap-1.5">
		{/* where its paid steps run (the lips, and the voice with them): the same line and menu as Lipsync's */}
		<ModelLine job="lipsync" node={node} />
		<div className="flex items-center gap-2">
			<span className="text-muted-foreground shrink-0 text-[11px]">{t("Translate into")}</span>
			<Select value={value} onValueChange={(code) => setParams(node.id, { [PARAM.language]: code })}>
				<SelectTrigger className={cn(FIELD, "h-8 min-w-0 flex-1 text-xs")} aria-label={t("Language")} data-node-language>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{langs.map((l) => (
						<SelectItem key={l.code} value={l.code} className="text-xs">
							{l.name}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
		</div>
	);
}

export function NodeBody({ node, board }: { node: BoardNode; board: Board }) {
	const mode = modeOf(node);
	switch (node.kind) {
		case "voice":
			return <VoiceControls node={node} board={board} />;
		case "lipsync":
			return <LipsyncControls node={node} />;
		case "dub":
			return <DubControls node={node} />;
	}
	if (mode === "typed") return <Words node={node} name={PARAM.text} placeholder="Type the text" rows={4} />;
	if (mode === "file") return <UploadPick node={node} />;
	if (mode === "media") return <MediaPick node={node} />;
	if (mode === "timeline") return <TimelinePick node={node} />;
	if (mode === "generate") {
		if (node.kind === "text")
			return (
				<div className="flex flex-col gap-1.5">
					{/* the text is written by Gaziyav AI (nodes/run/sources.ts generateTextRunner): its one service, named as the others */}
					<FixedServiceLine name="Gaziyav AI" />
					<Words node={node} name={PARAM.prompt} placeholder="What should the text be about?" />
				</div>
			);
		return <GenerateControls node={node} board={board} />;
	}
	return null;
}

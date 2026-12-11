"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// A node's own controls, under its source switch: the words, the pick (a file, a Media item, the selected clip), or the
// generator's settings — the SAME lists the left panel uses (pointModels for pictures and video, the voice model and
// voice picker of the Voice panel, the lipsync models of the Lipsync window, the Translator's languages). Every value
// lives in the node's params (params.ts), so it is saved with the board and undone with it.
import { ArrowDown01Icon, ArrowUp01Icon, AspectRatioIcon, Clock01Icon, MaximizeScreenIcon, SlidersHorizontalIcon, SparklesIcon, Upload04Icon } from "@hugeicons/core-free-icons";
import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import { type Kind, type PointModel, usePoint } from "@/cloud/client";
import { Choice } from "@/cloud/components/source-pick";
import { useAssetUrl } from "@/components/editor/panels/assets/source/tile-media";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { unitPrice, useChoice } from "@/fal/client";
import { type FalModel, priceLine, usd } from "@/fal/models";
import { videoModelsFor } from "@/fal/video";
import { AddVoiceDialog, removeSavedVoice, useAllSavedVoices } from "@/generate/components/my-voices";
import { VoiceLanguage } from "@/generate/components/voice-language";
import { myCards, platformCards, useVoiceLang, VoicePicker } from "@/generate/components/voice-picker";
import { useCanAddVoice } from "@/generate/service-voices";
import { useDesignedVoiceCards } from "@/generate/voice-design";
import { useStudioStore } from "@/studio/client/studio-store";
import { platformOf, sharesVoices } from "@/wavespeed/voice-platforms";
import { useLang, useT } from "@/i18n";
import { mediaTypeFromExtension } from "@/media/convert";
import { getMediaTypeFromFile } from "@/media/media-utils";
import { modalParam } from "@/modal/models";
import { generationInput } from "../generation";
import { modelInMode, modelsFor as nodeModelList } from "../run/cloud";
import { importToMedia } from "@/studio/client/editor-bridge";
import { cn } from "@/utils/ui";
import { type WsField, type WsGenModel, wsLabel } from "@/wavespeed/schema";
import { type Board, type BoardNode, edgesInto, modeOf } from "../model";
import { nodeLipModel, nodeLipModels, nodeVoiceId, nodeVoiceModel, nodeVoiceModels, obj, PARAM, str, unsupportedNodeModel, videoModeOf } from "../params";
import { useNodesStore } from "../store";
import { selectedClipFor } from "./clip-source";
import { KIND_ACCENT, KIND_ICON } from "./kinds";
import { NodeModelSelect, providerBadge } from "./model-select";

/** Everything inside a card that takes the pointer is «nodrag nowheel»: the board does not move under a press there. */
export const FIELD = "nodrag nowheel";

const ACCEPT: Record<string, string> = {
	audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac",
	picture: "image/png,image/jpeg,image/webp,image/heic",
	video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm",
};

const UPLOAD_EXTS: Record<string, string> = {
	audio: "MP3 · WAV · M4A",
	picture: "PNG · JPG · WebP",
	video: "MP4 · MOV · WebM",
};

/** Micro-label & icon for primary model parameters so users never stare at unlabeled 16:9 / 1k / 5 s boxes. */
function paramMeta(role: WsField["role"] | "quality" | undefined, fallback: string): { icon: IconSvgElement; label: string } {
	switch (role) {
		case "aspect":
			return { icon: AspectRatioIcon, label: "Aspect" };
		case "duration":
			return { icon: Clock01Icon, label: "Duration" };
		case "resolution":
			return { icon: SparklesIcon, label: "Resolution" };
		case "quality":
			return { icon: SparklesIcon, label: "Quality" };
		case "size":
			return { icon: MaximizeScreenIcon, label: "Size" };
		default:
			return { icon: SlidersHorizontalIcon, label: fallback };
	}
}

/** Media items a kind can be (a sound may be a video's own sound). */
export const mediaFits = (kind: BoardNode["kind"], type: string) =>
	kind === "picture" ? type === "image" : kind === "video" ? type === "video" : kind === "audio" ? type === "audio" || type === "video" : false;

/** Detects a local file's media type via MIME with extension fallback (e.g. macOS HEIC or empty-MIME drops). */
export function detectUploadMediaType(file: File): ReturnType<typeof getMediaTypeFromFile> {
	return getMediaTypeFromFile({ file }) ?? mediaTypeFromExtension(file.name);
}

/** Whether a local file matches the node's kind before importing it into the Media pool. */
export function fileFitsNodeKind(kind: BoardNode["kind"], file: File): boolean {
	const detected = detectUploadMediaType(file);
	return !!detected && mediaFits(kind, detected);
}

const setParams = (id: string, patch: Record<string, unknown>) => useNodesStore.getState().setParams(id, patch);

function Words({ node, name, placeholder, rows = 3, maxLength = 5000 }: { node: BoardNode; name: string; placeholder: string; rows?: number; maxLength?: number }) {
	const t = useT();
	return (
		<Textarea
			value={str(node.params[name])}
			onChange={(e) => setParams(node.id, { [name]: e.target.value })}
			placeholder={t(placeholder)}
			rows={rows}
			maxLength={maxLength}
			className={cn(
				FIELD,
				"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--input))] placeholder:text-muted-foreground/60 focus-visible:border-[var(--gz-ai)] focus-visible:ring-[var(--gz-ai-soft)] min-h-[4.25rem] resize-none rounded-lg px-2.5 py-2 text-xs leading-relaxed transition-colors",
			)}
			data-node-field={name}
		/>
	);
}

/** Upload: compact visual drag-and-drop preview card; files import straight into Media. */
function UploadPick({ node }: { node: BoardNode }) {
	const t = useT();
	const input = useRef<HTMLInputElement>(null);
	const busyRef = useRef(false);
	const [busy, setBusy] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const asset = useEditor(
		(e) => (node.source?.from === "media" ? (e.media.getAssets().find((a) => a.id === (node.source as { id: string }).id) ?? null) : null),
		["media"],
	);
	const imageUrl = useAssetUrl(asset?.type === "image" ? asset : null);
	const previewSrc = asset?.type === "image" ? imageUrl : asset?.type === "video" ? (asset.thumbnailUrl ?? null) : null;
	const name = asset?.name ?? "";
	const accent = KIND_ACCENT[node.kind];

	const pick = async (file: File) => {
		if (busyRef.current) return;
		if (!fileFitsNodeKind(node.kind, file)) {
			toast.error(t("Choose a file that matches this node."));
			return;
		}
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const boardId = useNodesStore.getState().doc?.shown;
		if (!projectId || !boardId) return;
		busyRef.current = true;
		setBusy(true);
		try {
			const imported = await importToMedia(editor, file, projectId, "source");
			if (!mediaFits(node.kind, imported.type)) {
				toast.error(t("Choose a file that matches this node."));
				return;
			}
			const canvas = useNodesStore.getState();
			if (canvas.projectId === projectId && canvas.doc?.shown === boardId) canvas.setSource(node.id, { from: "media", id: imported.id });
		} catch (e) {
			toast.error(t((e as Error).message));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const onDragOver = (e: DragEvent<HTMLDivElement>) => {
		if (busyRef.current || busy || !e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = "copy";
		setDragOver(true);
	};

	const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
		if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
	};

	const onDrop = (e: DragEvent<HTMLDivElement>) => {
		setDragOver(false);
		const file = e.dataTransfer.files?.[0];
		if (!file) return;
		e.preventDefault();
		e.stopPropagation();
		if (busyRef.current || busy) return;
		void pick(file);
	};

	return (
		<div
			className={cn(
				FIELD,
				"rounded-xl transition-colors",
				dragOver && "ring-primary/50 ring-2",
			)}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
			data-node-dropzone={dragOver ? "active" : "idle"}
		>
			{name ? (
				<div className={cn("border-border/80 bg-accent/30 flex min-w-0 items-center gap-2 rounded-xl border p-2", dragOver && "border-primary/70 bg-primary/10")}>
					<span className="bg-background/70 border-border/60 grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border">
						{previewSrc ? (
							<img src={previewSrc} alt="" draggable={false} className="size-full object-cover" />
						) : (
							<span className={cn("grid size-6 place-items-center rounded-md", accent.icon)}>
								<HugeiconsIcon icon={KIND_ICON[node.kind]} className="size-3.5" />
							</span>
						)}
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="text-foreground truncate text-xs font-medium" title={name} data-no-translate>
							{name}
						</span>
						<span className="text-muted-foreground text-[10px]" data-no-translate>
							{UPLOAD_EXTS[node.kind]}
						</span>
					</div>
					<button
						type="button"
						disabled={busy}
						onClick={() => input.current?.click()}
						className={cn(FIELD, "border-border/80 bg-background/70 hover:bg-accent h-7 shrink-0 rounded-lg border px-2 text-[11px] font-medium transition-colors disabled:opacity-50")}
						data-node-upload
					>
						{t(busy ? "Adding…" : "Replace")}
					</button>
				</div>
			) : (
				<button
					type="button"
					disabled={busy}
					onClick={() => input.current?.click()}
					className={cn(
						FIELD,
						"border-border/90 bg-muted/20 hover:border-primary/50 hover:bg-accent/45 flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-dashed p-2.5 text-left transition-colors disabled:opacity-50",
						dragOver && "border-primary bg-primary/10",
					)}
					data-node-upload
				>
					<span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", accent.icon)}>
						<HugeiconsIcon icon={dragOver ? Upload04Icon : KIND_ICON[node.kind]} className="size-4" />
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="text-foreground truncate text-xs font-medium">
							{t(busy ? "Adding…" : dragOver ? "Drop to attach" : "Drop a file or browse")}
						</span>
						{UPLOAD_EXTS[node.kind] && (
							<span className="text-muted-foreground/80 truncate text-[10px]" data-no-translate>
								{UPLOAD_EXTS[node.kind]}
							</span>
						)}
					</span>
					<HugeiconsIcon icon={Upload04Icon} className="text-muted-foreground/70 size-3.5 shrink-0" />
				</button>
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
	const assets = useEditor((e) => e.media.getAssets().filter((a) => (isMediaPoolAsset(a) || (node.source?.from === "media" && a.id === node.source.id)) && mediaFits(node.kind, a.type)), ["media"]);
	const value = node.source?.from === "media" ? node.source.id : "";
	return (
		<Select value={assets.some((a) => a.id === value) ? value : undefined} onValueChange={(id) => useNodesStore.getState().setSource(node.id, { from: "media", id })}>
			<SelectTrigger className={cn(FIELD, "border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--input))] hover:border-[var(--gz-ai-border)] hover:bg-accent/65 h-8.5 w-full min-w-0 rounded-lg text-xs transition-colors [&>span]:min-w-0 [&>span]:truncate")} data-node-media-pick aria-label={t("From Media")}>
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
		<div className="flex min-w-0 flex-col gap-1.5">
			<button
				type="button"
				disabled={!can}
				onClick={take}
				title={can ? undefined : t("Select a clip on the timeline first")}
				className={cn(FIELD, "border-border/80 bg-accent/35 hover:bg-accent/65 h-8.5 rounded-lg border px-2.5 text-left text-xs font-medium transition-colors disabled:opacity-50")}
				data-node-take-clip
			>
				{t(src ? "Take the selected clip again" : "Take the selected clip")}
			</button>
			{src && (
				<span className="text-muted-foreground flex min-w-0 gap-1.5 px-0.5 text-[11px]" data-node-clip={src.elementId}>
					<span className="min-w-0 truncate" data-no-translate>
						{src.name}
					</span>
					{src.trim && <span className="shrink-0 tabular-nums">{`${clock(src.trim.from)} – ${clock(src.trim.from + src.trim.length)}`}</span>}
				</span>
			)}
		</div>
	);
}

/** The schema helpers read a Modal catalog row in the AI panels' established form shape. */
const asModel = (m: PointModel, kind: Kind): WsGenModel => ({ id: m.id, api: m.api === "wavespeed" ? "wavespeed" : "modal", kind: kind === "image" ? "image" : "video", type: "", mode: m.mode, title: m.title, maker: m.maker ?? "", note: m.note ?? "", usd: m.usd ?? 0, unit: m.unit ?? "run", fields: m.fields ?? [], spicy: !!m.spicy });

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

/** Pictures and video use the selected service model and its settings. */
function GenerateControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const kind: Kind = node.kind === "picture" ? "image" : "video";
	const mode = kind === "video" ? videoModeOf(board, node.id) : undefined;
	const backend = usePoint((state) => state.status?.backend ?? "modal");
	const [loaded, setLoaded] = useState<{ backend: typeof backend; mode: typeof mode; models: PointModel[] } | null>(null);
	const models = loaded?.backend === backend && loaded.mode === mode ? loaded.models : null;
	const [more, setMore] = useState(false);
	useEffect(() => {
		let off = false;
		nodeModelList(kind, mode, backend)
			.then((list) => !off && setLoaded({ backend, mode, models: list }))
			.catch((e) => !off && (setLoaded({ backend, mode, models: [] }), toast.error((e as Error).message)));
		return () => {
			off = true;
		};
	}, [kind, mode, backend]);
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
	const inMode = models && picked ? modelInMode(picked, kind, mode, models) : undefined;
	const unsupported = !!models && !!picked && !inMode;
	const offerReference = mode && (mode === "motion" || mode === "edit" || mode === "avatar") && models?.length === 0 && videoModelsFor("reference", { kie: false, backend }).length > 0;
	const model = models ? (picked ? models.find((m) => m.id === inMode) : startModel(models)) : undefined;
	const promptWired = edgesInto(board, node.id).some((e) => e.to.port === "prompt");
	const ws = model?.fields?.length ? asModel(model, kind) : null;
	const fields = obj(node.params[PARAM.fields]);
	// A mode/model switch keeps compatible choices but never displays or submits another schema's leftover fields.
	const currentFields = ws ? Object.fromEntries(Object.entries(fields).filter(([name]) => ws.fields.some((f) => !f.media && f.name === name))) : fields;
	const values = model ? generationInput(node, kind, model.id, "", mode, portrait, model).fields ?? {} : currentFields;
	const setField = (name: string, v: unknown) => setParams(node.id, { [PARAM.fields]: { ...currentFields, [name]: v } });

	const choice = (f: WsField, labeled = false) => {
		if (f.role === "size" && !f.options?.length) return null;
		const options = f.options?.map(String) ?? rangeOf(f)?.map(String);
		if (!options?.length) return null;
		const numeric = f.type === "integer" || f.type === "number";
		const title = t(wsLabel(f, ws as WsGenModel));
		const control = (
			<Choice
				field={f.name}
				title={title}
				value={String(values[f.name] ?? "")}
				options={options}
				label={f.role === "duration" ? (v) => t("{s} s", { s: v }) : f.role === "aspect" ? (v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v) : undefined}
				onChange={(v) => setField(f.name, numeric ? Number(v) : v)}
			/>
		);
		if (!labeled) {
			return (
				<span key={f.name} className={cn(FIELD, "flex min-w-0 [&_button]:h-7.5 [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))]")} title={title}>
					{control}
				</span>
			);
		}
		const meta = paramMeta(f.role, wsLabel(f, ws as WsGenModel));
		return (
			<div
				key={f.name}
				className={cn(FIELD, "flex min-w-[4.75rem] flex-1 flex-col gap-1 [&_button]:h-7.5 [&_button]:w-full [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))] [&_button]:text-[11px]")}
				title={title}
				data-node-param-pill={f.name}
			>
				<span className="text-muted-foreground/85 flex items-center gap-1 px-0.5 text-[10px] leading-none font-medium">
					<HugeiconsIcon icon={meta.icon} className="size-3 shrink-0 opacity-75" />
					<span className="truncate">{t(meta.label)}</span>
				</span>
				{control}
			</div>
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

	// A row without a schema can still expose its shape, length and quality limits.
	const limits = !ws ? model?.limits : undefined;
	const fixed = (name: string, title: string, role: "aspect" | "duration" | "quality", options: Array<string | number> | undefined, fallback: string) => {
		if (!options?.length) return null;
		const meta = paramMeta(role, title);
		return (
			<div
				key={name}
				className={cn(FIELD, "flex min-w-[4.75rem] flex-1 flex-col gap-1 [&_button]:h-7.5 [&_button]:w-full [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))] [&_button]:text-[11px]")}
				data-node-param-pill={name}
			>
				<span className="text-muted-foreground/85 flex items-center gap-1 px-0.5 text-[10px] leading-none font-medium">
					<HugeiconsIcon icon={meta.icon} className="size-3 shrink-0 opacity-75" />
					<span className="truncate">{t(meta.label)}</span>
				</span>
				<Choice
					field={name}
					title={t(title)}
					value={String(node.params[name] ?? fallback)}
					options={options.map(String)}
					label={name === PARAM.duration ? (v) => t("{s} s", { s: v }) : undefined}
					onChange={(v) => setParams(node.id, { [name]: name === PARAM.duration ? Number(v) : v })}
				/>
			</div>
		);
	};
	const aspects = limits?.supported_aspect_ratios;
	const fallbackShape = aspects?.includes(portrait ? "9:16" : "16:9") ? (portrait ? "9:16" : "16:9") : (aspects?.[0] ?? "");
	const durations = limits?.supported_durations_seconds;

	return (
		<div className="flex flex-col gap-2">
			<ModelLine />
			{offerReference && (
				<div className="border-border/70 bg-muted/25 flex flex-col gap-1.5 rounded-lg border p-2">
					<p className="text-muted-foreground text-[11px]">
						{t(mode === "avatar" ? "Use a Lipsync node to match speech to a face. References guide a new video generation." : "References use your inputs to guide a new video.")}
					</p>
					<Button type="button" size="sm" variant="outline" className={cn(FIELD, "h-8 text-xs")} onClick={() => setParams(node.id, { mode: "reference", [PARAM.model]: undefined, [PARAM.fields]: undefined })}>
						{t("Use wired media as references")}
					</Button>
				</div>
			)}
			<NodeModelSelect
				label={t("Model")}
				placeholder={t(models ? "No models for this" : "Loading models…")}
				value={model?.id}
				unsupported={unsupported ? picked : undefined}
				models={(models ?? []).map((m) => ({
					id: m.id,
					title: m.title,
					maker: m.maker,
					provider: providerBadge(m.api, backend),
					note: noteOf(m.note),
					price: typeof m.usd === "number" && m.usd > 0 ? (m.unit === "second" ? t("{price}/s", { price: usd(m.usd) }) : usd(m.usd)) : undefined,
				}))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id, [PARAM.fields]: undefined })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(picked))}</span>}
			{!promptWired && (!ws || ws.fields.some((f) => f.role === "prompt")) && <Words node={node} name={PARAM.prompt} maxLength={model?.limits?.max_prompt_characters ?? modalParam("prompt").max_length} placeholder={kind === "image" ? "Describe the picture: subject, setting, light, style…" : "What happens in the shot: subject, action, camera, light, style…"} />}
			{ws ? (
				<>
					{main.length > 0 && <div className="flex flex-wrap gap-2">{main.map((f) => choice(f, true))}</div>}
					{switches.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">{switches.map(toggle)}</div>}
					{rest.length + free.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<button
								type="button"
								className={cn(
									FIELD,
									"border-border/70 bg-muted/25 text-muted-foreground hover:bg-accent/70 hover:text-foreground inline-flex h-6.5 items-center gap-1.5 self-start rounded-lg border px-2 text-[11px] font-medium transition-colors",
								)}
								onClick={() => setMore((v) => !v)}
							>
								<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3 shrink-0" />
								<span>{t(more ? "Fewer settings" : "More settings")}</span>
								<HugeiconsIcon icon={more ? ArrowUp01Icon : ArrowDown01Icon} className="size-3 shrink-0 opacity-75" />
							</button>
							{more && (
								<div className="border-border/60 bg-muted/20 flex flex-col gap-2 rounded-lg border p-2.5">
									{rest.map((f) => (
										<span key={f.name} className="flex min-w-0 items-center gap-2 text-xs">
											<span className="text-muted-foreground min-w-0 flex-1 truncate">{t(wsLabel(f, ws))}</span>
											{choice(f, false)}
										</span>
									))}
									{free.map((f) => (
										<FreeField key={f.name} field={f} label={t(wsLabel(f, ws))} value={currentFields[f.name]} onChange={(v) => setField(f.name, v)} />
									))}
								</div>
							)}
						</div>
					)}
				</>
			) : (
				limits && (
					<div className="flex flex-wrap gap-2">
						{fixed(PARAM.aspect, "Frame shape", "aspect", aspects?.length ? aspects : kind === "image" ? SHAPES : undefined, fallbackShape)}
						{kind === "video" && fixed(PARAM.duration, "Length", "duration", durations, String(durations?.includes(5) ? 5 : (durations?.[0] ?? "")))}
						{kind === "video" && fixed(PARAM.quality, "Quality", "quality", limits.supported_qualities, limits.supported_qualities?.[0] ?? "")}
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
	const chosen = useChoice("tts");
	const models = useMemo(() => nodeVoiceModels(chosen.api), [chosen.api]);
	const pickedModel = str(node.params[PARAM.model]);
	const unsupported = !!pickedModel && !models.some((m) => m.id === pickedModel);
	const model = models.length ? nodeVoiceModel(unsupported ? {} : node.params, chosen) : chosen;
	const platform = platformOf(model.id);
	// the voices of THAT model's platform: its ready voices (with the looks where it has them) and My voices of it
	const all = useAllSavedVoices();
	const voicesRead = useStudioStore((s) => !!s.server);
	const saved = useMemo(() => all.filter((v) => sharesVoices(v.platform, platform?.id)), [all, platform?.id]);
	const library = useMemo(() => platformCards(model.id), [model.id]);
	const designed = useDesignedVoiceCards(model.id, lang.sample, lang.ui);
	const cards = useMemo(() => [...myCards(saved), ...library, ...designed], [saved, library, designed]);
	const picked = str(node.params[PARAM.voice]);
	// a voice of another model's platform is not offered: the model's first ready voice shows (and runs) in its place
	const value = nodeVoiceId(model.id, picked, voicesRead ? all : undefined);
	const wired = edgesInto(board, node.id).some((e) => e.to.port === "text");
	// «＋ Add voice»: the Voice panel's own dialog, offered where the chosen voice model can clone (and the node speaks on
	// that platform: the dialog adds the voice for Settings' model)
	const canAdd = useCanAddVoice() && platformOf(chosen.id)?.id === platform?.id;
	const [adding, setAdding] = useState(false);
	const pick = (id: string) => setParams(node.id, { [PARAM.voice]: id });
	return (
		<div className="flex flex-col gap-1.5">
			{!wired && <Words node={node} name={PARAM.text} maxLength={modalParam("tts_text").max_length} placeholder="What should the voice say?" />}
			<ModelLine />
			<NodeVoiceModelSelect node={node} models={models} value={model} />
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
				<VoiceLanguage
					modelId={model.id}
					value={str(node.params[PARAM.lang]) || "auto"}
					onChange={(code) => setParams(node.id, { [PARAM.lang]: code })}
					onModelChange={(id, code) => setParams(node.id, { [PARAM.model]: id, [PARAM.lang]: code })}
				/>
			</div>
			{!value && <span className="text-muted-foreground text-[11px]">{t("Choose a voice")}</span>}
		</div>
	);
}

/** A Voice node's model from the shared Modal speech catalog. */
function NodeVoiceModelSelect({ node, models, value }: { node: BoardNode; models: FalModel[]; value: FalModel }) {
	const t = useT();
	const picked = str(node.params[PARAM.model]);
	const unsupported = !!picked && !models.some((m) => m.id === picked);
	if (!models.length && !unsupported) {
		return (
			<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
				{t("No models")}
			</span>
		);
	}
	return (
		<>
			<NodeModelSelect
				voice
				label={t("Voice model")}
				placeholder={t("Model")}
				value={value.id}
				unsupported={unsupported ? picked : undefined}
				models={models.map((m) => ({ id: m.id, title: m.title, provider: providerBadge(m.api), price: priceLine(m, unitPrice(m), t) }))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(picked))}</span>}
		</>
	);
}

/** The caption over a media model list; execution has no provider switch. */
function ModelLine() {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-4 items-center gap-1 px-0.5")}>
			<span className="text-muted-foreground/80 min-w-0 flex-1 truncate text-[10px] font-medium tracking-wider uppercase">{t("Model")}</span>
		</div>
	);
}

/**
 * A node that runs on one service only (the text writer: Gaziyav AI): the same «Model · service» line as the other AI
 * nodes, with no menu — there is nothing else to pick, and a control that opens a one-item menu that changes nothing is
 * a dead end. The name itself says where the service is chosen (Settings → Services).
 */
function FixedServiceLine({ name }: { name: string }) {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-5 items-center gap-1 px-0.5")} data-node-service-line title={t("As in Settings → Services")}>
			<span className="text-muted-foreground/80 min-w-0 flex-1 truncate text-[10px] font-medium tracking-wider uppercase">{t("Model")}</span>
			<span className="border-border/70 bg-accent/40 text-muted-foreground flex h-5 max-w-44 shrink-0 items-center gap-1 truncate rounded-md border px-1.5 text-[10px] font-medium" data-node-service={name}>
				<span className="truncate">{t(name)}</span>
			</span>
		</div>
	);
}

/** The shared Modal lipsync catalog, without a provider or Settings service filter. */
export function useLipModels(): { models: FalModel[]; chosen: FalModel } {
	const preferred = useChoice("lipsync");
	const models = useMemo(() => nodeLipModels(preferred.api), [preferred.api]);
	const fallback = models.length ? nodeLipModel({}, preferred).id : preferred.id;
	return { models, chosen: models.find((m) => m.id === fallback) ?? preferred };
}

function LipsyncControls({ node }: { node: BoardNode }) {
	const t = useT();
	const { models, chosen } = useLipModels();
	const value = str(node.params[PARAM.model]);
	const unsupported = !!value && !models.some((m) => m.id === value);
	const current = unsupported ? value : value || chosen.id;
	if (!models.length && !unsupported) {
		return (
			<div className="flex flex-col gap-1.5">
				<ModelLine />
				<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
					{t("No models")}
				</span>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-1.5">
			<ModelLine />
			<NodeModelSelect
				label={t("Lipsync model")}
				placeholder={t("Model")}
				value={current}
				unsupported={unsupported ? value : undefined}
				models={models.map((m) => ({ id: m.id, title: m.title, provider: providerBadge(m.api), price: priceLine(m, unitPrice(m), t) }))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(value))}</span>}
		</div>
	);
}

/** Dub: the Modal lipsync model and the Translator's languages; speech uses the shared Modal voice default. */
function DubControls({ node }: { node: BoardNode }) {
	const t = useT();
	const langs = DUB_LANGUAGES.filter((l) => l.local);
	const value = str(node.params[PARAM.language]) || "en";
	return (
		<div className="flex flex-col gap-2">
			<LipsyncControls node={node} />
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground shrink-0 text-[11px] font-medium">{t("Translate into")}</span>
				<Select value={value} onValueChange={(code) => setParams(node.id, { [PARAM.language]: code })}>
					<SelectTrigger className={cn(FIELD, "border-border/80 bg-accent/35 hover:bg-accent/65 h-8 min-w-0 flex-1 rounded-lg text-xs transition-colors")} aria-label={t("Language")} data-node-language>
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

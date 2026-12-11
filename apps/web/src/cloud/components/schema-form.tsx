"use client";

// The form of a Modal model, built from the model's own schema (src/wavespeed/schema.ts): its file inputs (a
// picture, several reference pictures, a first and a last frame, a reference clip, a sound — picked from Media, the
// selected clip or a file, like every other form), its description, its shape, length, resolution and switches, and
// the rest under «More settings». What is shown is what is sent, under the schema's own names. The price on the button
// is the local estimate for this very request, so it reads «from».
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown01Icon, AspectRatioIcon, Clock01Icon, FullScreenIcon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useDraft } from "@/generate/run";
import { useHandover } from "@/generate/handover";
import { useToolMode } from "@/generate/components/tool-layout";
import { useEditor } from "@/editor/use-editor";
import { openFalSettings } from "@/fal/client";
import { usd, usdCents } from "@/fal/models";
import type { VideoMode } from "@/fal/video";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { type WsField, type WsGenModel, type WsRole, wsDefaults, wsFromGeneric, wsLabel, wsProblem, wsSizeFor, type WsValues } from "@/wavespeed/schema";
import { PIXVERSE_V6_REFERENCE, wsRowMedia } from "@/wavespeed/structured-fields";
import { type Kind, type OwnQuote, type PointInput, type PointModel, pointUpload, quotePoint, usePoint } from "../client";
import { generateWords } from "@/owngpu/price";
import { useOwn } from "@/owngpu/components/own-status";
import { PromptComposer } from "./generation-actions";
import { Choice, describe, MISSING_REFERENCE, resolveSourceUpload, type Source, type SourceType, sourceKey, SourcePick, sourceSig } from "./source-pick";
import { SchemaRows, type WsRowDraft } from "./schema-rows";

type Start = ReturnType<typeof usePoint.getState>["start"];

export interface SchemaRun {
	/** The model's file inputs (above the model row, where every form has them) and its description and settings (below it). */
	inputs: ReactNode;
	body: ReactNode;
	/** Whether this model's schema accepts a text prompt (controls starter prompt suggestions). */
	hasPrompt: boolean;
	/** What is missing, already in the app's language; null when the run can start. */
	problem: string | null;
	missingReference: boolean;
	/** The price of this run in US dollars; `exact`: it is what will be charged. */
	price: number | null;
	exact: boolean;
	label: string;
	busy: boolean;
	ready: boolean;
	generate: () => void;
	reset: () => void;
}

const SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3"];

/** Categorises main schema dropdown controls so resolution/size (`1k`, `2k`, `1280*720`) never duplicates `Ratio`. */
export function schemaChoiceKind(f: WsField): "ratio" | "size" | "duration" | "resolution" | null {
	if (f.role === "aspect") return "ratio";
	if (f.role === "size") {
		if (!f.options?.length) return "ratio";
		return f.options.every((opt) => /^\d+:\d+$/.test(String(opt).trim())) ? "ratio" : "size";
	}
	if (f.role === "duration") return "duration";
	if (f.role === "resolution") return "resolution";
	return null;
}
const range = (f: WsField): number[] | null => (f.min !== undefined && f.max !== undefined && Number.isInteger(f.min) && Number.isInteger(f.max) && f.max - f.min <= 60 ? Array.from({ length: f.max - f.min + 1 }, (_, i) => (f.min as number) + i) : null);

/**
 * The inputs a video mode's tab shows (the owner, 28.11: «почему выбран режим текст, а он всё равно предлагает вставить
 * референс»): Text is words only; a media input belongs to the tab that names it. A model listed in two tabs shows in
 * each only that tab's inputs; an input the model cannot run without always shows. What a tab hides is not sent.
 */
const TAB_INPUTS: Partial<Record<VideoMode, readonly WsRole[]>> = {
	text: [],
	// the model's own optional last frame stays here (the owner's rule is the Text tab's alone: words only)
	image: ["image", "lastImage"],
	frames: ["image", "lastImage"],
	reference: ["images", "videos", "audios", "video", "audio", "image"],
	motion: ["image", "video"],
	edit: ["video", "image"],
	avatar: ["image", "audio"],
	extend: ["video"],
};
export function inModeTab(f: WsField, kind: Kind, mode?: VideoMode): boolean {
	if (!f.media || f.required || kind !== "video" || !mode) return true;
	const allowed = TAB_INPUTS[mode];
	return !allowed || allowed.includes(f.role);
}

/** The row of the list as the model the schema helpers read. */
export const asModel = (m: PointModel, kind: Kind, mode?: VideoMode): WsGenModel => ({ id: m.id, api: m.api === "wavespeed" ? "wavespeed" : "modal", kind: kind === "image" ? "image" : "video", type: "", mode: m.mode ?? mode, title: m.title, maker: m.maker ?? "", note: m.note ?? "", usd: m.usd ?? 0, unit: m.unit ?? "run", fields: m.fields ?? [], spicy: !!m.spicy });

/**
 * A Modal model's form. `model`: the picked row when it has schema `fields`, else undefined and the hook returns null.
 * The description is the form's own state, shared with the fixed form, so words typed for one model stay when another is picked.
 */
export function useSchemaRun(model: PointModel | undefined, o: { kind: Kind; mode?: VideoMode; prompt: string; setPrompt: (v: string) => void; placeholder: string; portrait: boolean; onStart: Start }): SchemaRun | null {
	const t = useT();
	const editor = useEditor();
	// What the user set, by the schema's names: kept when another model has the same input (the same photo, the same length).
	const [set, setSet] = useDraft<WsValues>(`ws.${o.kind}.set`, {});
	type PickedSource = Source & { referenceKind?: "image" | "video" };
	const [files, setFiles] = useDraft<Record<string, PickedSource[]>>(`ws.${o.kind}.files`, {});
	const [structured, setStructured] = useDraft<Record<string, WsRowDraft[]>>(`ws.${o.kind}.${model?.id ?? ""}.rows`, {});
	const [more, setMore] = useDraft(`ws.${o.kind}.more`, false);
	const roomy = useToolMode() !== "narrow";
	const [busy, setBusy] = useState(false);
	const [quote, setQuote] = useState<{ key: string; cost: number; exact: boolean; own?: OwnQuote; account?: string } | null>(null);
	const [quoteError, setQuoteError] = useState<{ key: string; message: string } | null>(null);
	const running = useRef(false);
	const lastStart = useRef(0);
	const lastSig = useRef("");
	const uploaded = useRef(new Map<string, { id: string; seconds?: number }>());
	// A replacement can change the active references while leaving the number of assets the same.
	useEditor((e) => e.media.getAssets(), ["media"]);

	const ws = useMemo(() => (model?.fields?.length ? asModel(model, o.kind, o.mode) : null), [model, o.kind, o.mode]);
	const showField = (f: WsField) => ws?.api === "wavespeed" || inModeTab(f, o.kind, o.mode);
	// a hand-over (generate/handover.ts) puts its pictures and clips into this model's own inputs of the tab, by role
	const activeProject = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const handed = useHandover((h) => h.schema?.projectId === activeProject ? h.schema : null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: when the model of the handed tab is known
	useEffect(() => {
		if (!handed || !ws || o.kind !== "video" || o.mode !== handed.mode) return;
		useHandover.setState({ schema: null });
		const media = (id: string): PickedSource => {
			const range = handed.clipRanges?.[id];
			return { from: "media", id, ...(range && { trim: { from: range.from, length: range.to - range.from } }) };
		};
		const lastFrame = handed.mode === "frames" ? handed.pictures[1] : undefined;
		const { media: fields } = wsFromGeneric(ws, {
			image_asset_ids: lastFrame ? handed.pictures.slice(0, 1) : handed.pictures,
			end_image_asset_ids: lastFrame ? [lastFrame] : [],
			video_asset_ids: handed.clips,
			audio_asset_ids: handed.sounds,
		});
		const next: Record<string, PickedSource[]> = {};
		for (const f of ws.fields) {
			if (!f.media || !showField(f) || !fields[f.name]?.length) continue;
			next[f.name] = fields[f.name].map(media);
		}
		const used = new Set(Object.values(fields).flat());
		const omitted = [...handed.pictures, ...handed.clips, ...(handed.sounds ?? [])].filter(id => !used.has(id));
		if (omitted.length) toast(t("{n} selected files do not fit this model.", { n: omitted.length }));
		setFiles(next);
	}, [handed?.at, ws?.id, o.mode]);
	const promptField = ws?.fields.find((f) => f.role === "prompt");

	// The values sent: the model's defaults, then what was set and still fits this model.
	const values: WsValues = {};
	const have: Record<string, number> = {};
	const nestedSources: Array<{ slot: string; source: Source }> = [];
	let seconds: { video?: number; audio?: number } = {};
	let missingReference = false;
	const sourceType = (f: WsField, source: PickedSource): SourceType => {
		if (!f.imageOrVideo) return f.media ?? "image";
		if (source.referenceKind) return source.referenceKind;
		if (source.from === "frame") return "image";
		if (source.from === "media") return editor.media.getAssets().find(a => a.id === source.id)?.type === "image" ? "image" : "video";
		if (source.from === "clip") return source.type === "image" ? "image" : "video";
		return source.file?.type?.startsWith("image/") ? "image" : "video";
	};
	const sources = (f: WsField): PickedSource[] => {
		if (!showField(f)) return [];
		const picked = files[f.name] ?? [];
		return picked.slice(0, f.many ? f.maxItems ?? 16 : 1);
	};
	if (ws) {
		Object.assign(values, wsDefaults(ws, o.portrait));
		for (const f of ws.fields) {
			if (f.rows) {
				const rows = structured[f.name] ?? [];
				values[f.name] = rows.map(row => row.values);
				for (const [index, row] of rows.entries()) {
					for (const member of f.rows.members) {
						if (member.type !== "image") continue;
						const source = row.sources[member.name];
						if (!source) continue;
						const slot = wsRowMedia(f.name, index, member.name);
						nestedSources.push({ slot, source });
						if (describe(editor, source, "image")) have[slot] = 1;
						else missingReference = true;
					}
				}
				continue;
			}
			if (f.media) {
				const list = sources(f);
				const available = list.flatMap(source => {
					const type = sourceType(f, source);
					const details = describe(editor, source, type);
					return details ? [{ ...details, type }] : [];
				});
				have[f.name] = available.length;
				missingReference ||= available.length !== list.length;
				for (const item of available) {
					if (item.type !== "image" && item.seconds !== undefined && seconds[item.type] === undefined) seconds[item.type] = item.seconds;
				}
				continue;
			}
			const v = set[f.name];
			if (v === undefined || v === "") continue;
			if (f.options?.length && f.type !== "array" && !f.options.map(String).includes(String(v))) continue;
			values[f.name] = v;
		}
		if (promptField) values[promptField.name] = o.prompt.trim();
		if (ws.id === PIXVERSE_V6_REFERENCE && have.videos > 0) values.duration = 0;
	}
	const problem = ws ? (missingReference ? { text: MISSING_REFERENCE, vars: undefined } : wsProblem(ws, values, have)) : null;

	const request = (media?: Record<string, string[]>): PointInput => {
		const { [promptField?.name ?? ""]: _prompt, ...fields } = values;
		return {
			kind: o.kind,
			backend: ws?.api,
			model: ws?.id ?? "",
			prompt: promptField ? o.prompt.trim() : "",
			...(o.kind === "video" && ws?.mode ? { mode: ws.mode } : {}),
			fields,
			...(media ? { media } : { media_counts: have }),
			...(seconds.video !== undefined ? { reference_video_duration_seconds: seconds.video } : {}),
			...(seconds.audio !== undefined ? { reference_audio_duration_seconds: seconds.audio } : {}),
		};
	};
	const priced = ws && !problem ? request() : null;
	const waveAccount = usePoint((state) => state.status?.backend === "wavespeed" ? state.status.account : undefined);
	const key = priced ? JSON.stringify([priced, priced.backend === "wavespeed" ? waveAccount : undefined, nestedSources.map(({ slot, source }) => [slot, sourceSig(source)])]) : "";
	// the own card's price and wait depend on whether the card is on: asked again when it starts or goes back (1.0.74:
	// the button kept «first result in about 4 min» with the card already on)
	const ownWarm = useOwn((s) => !!s.status && ["ready", "idle", "busy"].includes(s.status.machine.state));
	// biome-ignore lint/correctness/useExhaustiveDependencies: key is the request itself (JSON)
	useEffect(() => {
		if (!priced) return;
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			quotePoint({ ...priced, live: priced.backend === "modal" ? false : undefined }, priced.backend === "wavespeed", controller.signal)
				.then((r) => {
					if (controller.signal.aborted) return;
					setQuote((current) => current?.key === key && current.account === r.account && current.exact && !r.exact ? current : { key, ...r });
					setQuoteError(null);
				})
				.catch((error) => {
					if (!controller.signal.aborted) setQuoteError({ key, message: (error as Error).message });
				});
		}, 600);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [key, ownWarm]);
	const shown = quote && quote.key === key ? quote : null;

	if (!ws) return null;

	const change = (name: string, v: unknown) => setSet((cur) => ({ ...cur, [name]: v }));
	const setFile = (name: string, i: number, v: PickedSource | null) => setFiles((cur) => ({ ...cur, [name]: v ? [...(cur[name] ?? []).slice(0, i), v, ...(cur[name] ?? []).slice(i + 1)] : (cur[name] ?? []).filter((_, j) => j !== i) }));

	const send = async (s: Source, type: "image" | "video" | "audio") => {
		const cacheKey = `${type}|${sourceKey(s)}`;
		const hit = uploaded.current.get(cacheKey);
		if (hit) return hit;
		const { file, trim } = await resolveSourceUpload(editor, s, t(MISSING_REFERENCE));
		const sent = await pointUpload(file, type, trim);
		uploaded.current.set(cacheKey, sent);
		return sent;
	};

	const generate = async () => {
		const sig = JSON.stringify([ws.id, values, nestedSources.map(({ slot, source }) => [slot, sourceSig(source)]), ...ws.fields.filter((f) => f.media).flatMap((f) => [f.name, ...sources(f).map(sourceSig)])]);
		if (running.current || problem || (ws.api === "wavespeed" && !shown?.account) || (sig === lastSig.current && Date.now() - lastStart.current < 1000)) return;
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		running.current = true;
		lastStart.current = Date.now();
		lastSig.current = sig;
		setBusy(true);
		try {
			const media: Record<string, string[]> = {};
			let still: { trackId: string; elementId: string } | undefined;
			for (const f of ws.fields) {
				if (!f.media) continue;
				const list = sources(f).slice(0, f.many ? (f.maxItems ?? 16) : 1);
				if (!list.length) continue;
				media[f.name] = [];
				for (const s of list) {
					const type = sourceType(f, s);
					const sent = await send(s, type);
					media[f.name].push(sent.id);
					if (sent.seconds !== undefined && type !== "image") seconds = { ...seconds, [type]: seconds[type] ?? sent.seconds };
				}
				// A clip made from a still of the timeline remembers it: «↓» on the result puts the clip in the still's place.
				const first = list[0];
				if (f.role === "image" && o.kind === "video" && first.from === "clip" && first.type === "image" && first.trackId) still = { trackId: first.trackId, elementId: first.elementId };
			}
			for (const { slot, source } of nestedSources) {
				const sent = await send(source, "image");
				media[slot] = [sent.id];
			}
			if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
			const submission = request(media);
			if (ws.api === "wavespeed" && shown && !shown.exact) {
				const exactQuote = await quotePoint(submission, true);
				if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return;
				if (exactQuote.account !== shown.account) {
					setQuote({ key, ...exactQuote });
					setQuoteError({ key, message: t("The generation account changed. Check the price and run again.") });
					return;
				}
				if (exactQuote.cost > shown.cost + 1e-9) {
					setQuote({ key, ...exactQuote });
					setQuoteError({ key, message: t("The price changed after checking the references. Confirm the new price to generate.") });
					return;
				}
			}
			await o.onStart(submission, { projectId, sceneId, ...(still && { replaces: still }), ...(ws.api === "wavespeed" && shown && { allowed: shown.cost, approvalAccount: shown.account }) });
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

	// ── the controls, by what each input is for ──
	const name = (f: WsField) => t(wsLabel(f, ws));
	const mediaFields = ws.fields.filter((f) => f.media && showField(f));
	const nestedMedia = ws.fields.filter(f => f.rows?.members.some(member => member.type === "image"));
	const main = ws.fields.filter((f) => !f.media && (f.role === "aspect" || f.role === "size" || f.role === "duration" || f.role === "resolution"));
	const sound = ws.fields.filter((f) => f.role === "sound");
	const rest = ws.fields.filter((f) => !f.media && !nestedMedia.includes(f) && !main.includes(f) && !sound.includes(f) && f.role !== "prompt");
	// what must be filled is on the form itself; the optional rest is under «More settings»
	const needed = rest.filter((f) => f.required && f.default === undefined && f.role === "option");
	const extra = rest.filter((f) => !needed.includes(f));

	const choice = (f: WsField, labeled = false) => {
		if (f.role === "duration" && ws.id === PIXVERSE_V6_REFERENCE && have.videos > 0) {
			return (
				<span key={f.name} className="border-border/70 bg-background/60 text-muted-foreground inline-flex items-center rounded-lg border px-2.5 py-1.5 text-xs" data-ws-fixed-duration>
					{t("Duration follows the reference clips")}
				</span>
			);
		}
		const choiceKind = labeled ? schemaChoiceKind(f) : null;
		const icon =
			choiceKind === "ratio"
				? AspectRatioIcon
				: choiceKind === "duration"
					? Clock01Icon
					: choiceKind === "size" || choiceKind === "resolution"
						? FullScreenIcon
						: undefined;
		const caption =
			choiceKind === "ratio"
				? t("Ratio")
				: choiceKind === "size"
					? t("Size")
					: choiceKind === "duration"
						? t("Length")
						: choiceKind === "resolution"
							? t("Quality")
							: undefined;
		if (f.role === "size" && !f.options?.length) {
			const cur = SHAPES.find((s) => wsSizeFor(f, s) === values[f.name]) ?? "";
			return <Choice key={f.name} field={f.name} title={t("Frame shape")} icon={icon} caption={caption} value={cur} options={SHAPES} onChange={(v) => change(f.name, wsSizeFor(f, v))} />;
		}
		const options = f.options?.map(String) ?? range(f)?.map(String);
		if (!options?.length) return null;
		const numeric = f.type === "integer" || f.type === "number";
		return (
			<Choice
				key={f.name}
				field={f.name}
				title={name(f)}
				icon={icon}
				caption={caption}
				value={String(values[f.name] ?? "")}
				options={options}
				label={f.role === "duration" ? (v) => t("{s} s", { s: v }) : f.role === "aspect" ? (v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v) : undefined}
				onChange={(v) => change(f.name, numeric ? Number(v) : v)}
			/>
		);
	};

	const control = (f: WsField): ReactNode => {
		if (f.rows) return <SchemaRows key={f.name} field={f.name} spec={f.rows} rows={structured[f.name] ?? []}
			onChange={rows => setStructured(current => ({ ...current, [f.name]: rows }))} />;
		if (f.type === "boolean") {
			const id = `ws-${f.name}`;
			const checked = values[f.name] === true;
			return (
				<label
					key={f.name}
					htmlFor={id}
					className={cn(
						"flex min-w-0 flex-1 basis-40 cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
						checked
							? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground"
							: "border-border/70 bg-background/60 text-foreground/90 hover:border-[var(--gz-ai-border)] hover:bg-accent/50",
					)}
				>
					<span className="min-w-0 truncate">{name(f)}</span>
					<Switch id={id} checked={checked} onCheckedChange={(v) => change(f.name, v)} data-ws-field={f.name} data-video-field={f.name} />
				</label>
			);
		}
		if (f.role === "loras") {
			const rows = (Array.isArray(set[f.name]) ? (set[f.name] as Array<{ path: string; scale: number | string }>) : []).slice(0, f.maxItems ?? 3);
			const shownRows = rows.length < (f.maxItems ?? 3) ? [...rows, { path: "", scale: 1 }] : rows;
			return (
				<div key={f.name} className="flex flex-col gap-1.5" data-ws-field={f.name}>
					{shownRows.map((row, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
						<div key={i} className="flex gap-1.5">
							<Input
								value={row.path}
								placeholder={`${name(f)}: ${t("link or name")}`}
								className="border-border/80 bg-background/80 h-8 min-w-0 flex-1 rounded-lg text-xs"
								onChange={(e) => change(f.name, [...rows.slice(0, i), { ...row, path: e.target.value }, ...rows.slice(i + 1)].filter((r) => r.path.trim() || r === rows[i]))}
							/>
							<Input value={String(row.scale)} inputMode="decimal" title={t("Strength")} className="border-border/80 bg-background/80 h-8 w-14 rounded-lg text-xs" onChange={(e) => change(f.name, [...rows.slice(0, i), { ...row, scale: e.target.value.replace(",", ".").replace(/[^\d.]/g, "") }, ...rows.slice(i + 1)])} />
						</div>
					))}
				</div>
			);
		}
		if (f.options?.length || (f.role !== "seed" && (f.type === "integer" || f.type === "number") && range(f))) {
			return (
				<span key={f.name} className="flex min-w-0 items-center justify-between gap-2 text-xs">
					<span className="text-muted-foreground min-w-0 flex-1 truncate font-medium">{name(f)}</span>
					{choice(f, false)}
				</span>
			);
		}
		const numeric = f.type === "integer" || f.type === "number";
		return (
			<Input
				key={f.name}
				value={String(set[f.name] ?? (f.role === "seed" || f.role === "negative" ? "" : (values[f.name] ?? "")))}
				// (a number is kept as typed, so «0.» can become «0.5»; the request carries it as a number)
				onChange={(e) => change(f.name, numeric ? e.target.value.replace(",", ".").replace(/[^\d.-]/g, "") : e.target.value)}
				inputMode={numeric ? "decimal" : undefined}
				placeholder={f.role === "seed" || f.role === "negative" ? name(f) : `${name(f)}${f.min !== undefined && f.max !== undefined ? ` · ${f.min}–${f.max}` : ""}`}
				className="border-border/80 bg-background/80 h-8 rounded-lg text-xs"
				data-ws-field={f.name}
				data-video-field={f.role === "seed" ? "seed" : f.role === "negative" ? "negative" : f.name}
			/>
		);
	};

	const renderMedia = (f: WsField) => {
		const picked = sources(f);
		const slots: Array<PickedSource | null> = f.many ? [...picked, ...(picked.length < (f.maxItems ?? 16) ? [null] : [])] : [picked[0] ?? null];
		const another = f.media === "image" ? "Another reference picture" : f.media === "video" ? "Another reference clip" : "Another reference sound";
		return (
			<div key={f.name} className="flex flex-col gap-2" data-ws-media={f.name} data-ws-media-kind={f.media} data-ws-required={f.required ? "1" : "0"}>
				{slots.map((s, i) => {
					const types: SourceType[] = s ? [sourceType(f, s)] : f.imageOrVideo
						? ["image", ...(picked.filter(item => sourceType(f, item) === "video").length < (f.maxVideoItems ?? Infinity) ? ["video" as const] : [])]
						: [f.media ?? "image"];
					return <div key={s ? `${i}:${sourceKey(s)}` : `add-${i}`} className="grid gap-2">
						{types.map(type => <SourcePick key={type} field={f.many ? `${f.name}-${i}${f.imageOrVideo ? "-" + type : ""}` : f.name}
							type={type} value={s} optional={!f.required || i > 0}
							placeholder={t(f.imageOrVideo ? (type === "video" ? "Reference clip" : "Reference picture") : i === 0 ? wsLabel(f, ws) : another)}
							onChange={v => setFile(f.name, i, v && f.imageOrVideo && type !== "audio" ? { ...v, referenceKind: type } : v)} />)}
					</div>;
				})}
			</div>
		);
	};
	const optionalMedia = mediaFields.filter(f => !f.required && !sources(f).length);
	const compact = mediaFields.length > 3 && optionalMedia.length > 1;
	const hasAnyInputs = mediaFields.length > 0 || nestedMedia.length > 0;
	const inputs = hasAnyInputs ? (
		<div className="flex min-w-0 flex-col gap-2" data-studio-section="inputs">
			<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Input media")}</span>
			{mediaFields.filter(f => !compact || !optionalMedia.includes(f)).map(renderMedia)}
			{nestedMedia.map(control)}
			{compact && (
				<details className="border-border/80 bg-card/50 rounded-xl border border-dashed px-3 py-2" data-optional-references>
					<summary className="text-foreground/90 cursor-pointer text-xs font-medium">{t("Optional references ({count})", { count: optionalMedia.length })}</summary>
					<div className="mt-2.5 grid gap-2">{optionalMedia.map(renderMedia)}</div>
				</details>
			)}
		</div>
	) : null;
	const hasOutputSettings = main.length > 0 || sound.length > 0 || needed.length > 0;
	const body = (
		<>
			{promptField && (
				<PromptComposer
					kind={o.kind === "image" ? "image" : "video"}
					value={o.prompt}
					onChange={o.setPrompt}
					placeholder={t(o.placeholder)}
					maxLength={5000}
					roomy={roomy}
					fieldName={promptField.name}
					videoField
				/>
			)}
			{hasOutputSettings && (
				<div className="border-border/75 bg-card/55 flex min-w-0 flex-col gap-2.5 rounded-xl border p-2.5" data-studio-section="settings">
					<span className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase">
						<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3 shrink-0" />
						<span>{t("Output settings")}</span>
					</span>
					{needed.map(control)}
					{main.length > 0 && <div className="flex flex-wrap gap-1.5">{main.map((f) => choice(f, true))}</div>}
					{sound.length > 0 && <div className="flex flex-wrap items-center gap-1.5">{sound.map(control)}</div>}
				</div>
			)}
			{/* in a tool's own window the model's settings are laid out, not folded (WISHES 137) */}
			{extra.length > 0 && roomy && (
				<div className="border-border/70 bg-card/45 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5" data-ws-laid-out>
					<span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t("Advanced")}</span>
					{extra.map(control)}
				</div>
			)}
			{extra.length > 0 && !roomy && (
				<div className="flex min-w-0 flex-col gap-2">
					<button
						type="button"
						className="border-[var(--gz-input-border,var(--border))] bg-card/55 text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent/60 hover:text-foreground inline-flex h-8 cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors"
						onClick={() => setMore((v) => !v)}
						data-video-more
						data-ws-more
					>
						<span className="flex items-center gap-1.5">
							<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5 shrink-0" />
							<span>{t(more ? "Fewer settings" : "More settings")}</span>
						</span>
						<HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-3.5 shrink-0 transition-transform duration-150", more && "rotate-180")} />
					</button>
					{more && (
						<div className="border-border/70 bg-card/45 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5">
							{extra.map(control)}
						</div>
					)}
				</div>
			)}
		</>
	);

	const price = shown?.cost ?? null;
	const exact = !!shown?.exact;
	// the own card (docs/OWN-GPU.md §11): «≈» always, and the wait said with the price
	const ownWords = model?.api === "own" && shown?.own && price !== null && price > 0 ? generateWords(usd(price), shown.own) : null;
	const label = ownWords ? t(ownWords.text, ownWords.vars) : price === null || !(price > 0) ? t("Generate") : exact ? t("Generate · {price}", { price: usd(price) }) : t(ws.api === "modal" ? "Generate · ≈ {price}" : "Generate · from {price}", { price: usd(price) });
	const failure = quoteError?.key === key ? quoteError.message : null;
	const reset = () => {
		setSet({});
		setFiles({});
		setStructured({});
		setMore(false);
		setQuote(null);
		setQuoteError(null);
	};
	const problemVars = problem?.vars && Object.fromEntries(Object.entries(problem.vars).map(([key, value]) =>
		[key, typeof value === "string" && (key === "group" || key === "field") ? t(value) : value]));
	return { inputs, body, hasPrompt: Boolean(promptField), problem: problem ? t(problem.text, problemVars) : failure ? t(failure) : null, missingReference, price, exact, label, busy, ready: !problem && (ws.api !== "wavespeed" || !!shown?.account), generate: () => void generate(), reset };
}

/** Legacy provider balances, retained for API compatibility; Modal returns no third-party balances. */
export function BalanceLine() {
	const balances = usePoint((s) => s.status?.balances);
	const parts = [balances?.wavespeed != null ? `WaveSpeed ${usdCents(balances.wavespeed)}` : "", balances?.kie != null ? `kie.ai ${usdCents(balances.kie)}` : ""].filter(Boolean);
	if (!parts.length) return null;
	return (
		<p className="text-muted-foreground truncate text-[11px] tabular-nums" data-ai-balance data-balance-wavespeed={balances?.wavespeed ?? ""} data-balance-kie={balances?.kie ?? ""}>
			{parts.join(" · ")}
		</p>
	);
}

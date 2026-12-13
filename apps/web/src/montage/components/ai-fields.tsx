"use client";
// Properties of a Gaziyav AI layer with its own code: the fields its component declared (texts, colours, sizes,
// key timings, pictures) plus every text inside its lists. Edits are instant (no new AI call), one ⌘Z each, and
// stay when Gaziyav AI is asked for a follow-up (it gets the edited values). Pictures show their credit and can
// be replaced via the unified `+` picker (Timeline frame / Media pool / Computer).
import { useEffect, useMemo, useRef, useState } from "react";
import { Add01Icon, Image01Icon, Refresh01Icon } from "@hugeicons/core-free-icons";
import type { AttachmentRoleSpec } from "@/cloud/components/attachment-roles";
import { resolveSourceUpload, type Source } from "@/cloud/components/source-pick";
import { SourcePickerPopover } from "@/cloud/components/source-picker-popover";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Section, SectionContent, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { EditorCore } from "@/core";
import { useT } from "@/i18n";
import type { GraphicElement } from "@/timeline/types";
import { joinColor, splitColor } from "../color-value";
import { patchAiLayer } from "../compositions";
import { JSON_PREFIX, type PropValue } from "../types";

export interface AiField {
	key: string;
	label: string;
	type: "text" | "color" | "number" | "time" | "image";
	min?: number;
	max?: number;
	step?: number;
	/** Inside a list prop: the path to the string (["items", 0, "label"]). */
	path?: (string | number)[];
}

interface AssetEntry {
	type: string;
	name: string;
	title?: string;
	credit?: string;
	author?: string;
	license?: string;
	mediaId?: string;
	w?: number;
	h?: number;
}

/** Set by a timeline double-click: the fields of this layer take the focus when they appear. */
export const fieldsFocus = { pending: "" };

const parse = <T,>(v: unknown, d: T): T => {
	if (typeof v !== "string" || !v) return d;
	try {
		return JSON.parse(v.startsWith(JSON_PREFIX) ? v.slice(JSON_PREFIX.length) : v) as T;
	} catch {
		return d;
	}
};

/** The editable fields of an AI layer: its schema, then every string inside its list props. */
export function aiFields(params: Record<string, unknown>): AiField[] {
	const out: AiField[] = parse<AiField[]>(params.schema, []).filter((f) => f && typeof f.key === "string");
	const seen = new Set(out.map((f) => f.key));
	for (const [key, a] of Object.entries(parse<Record<string, AssetEntry>>(params.assets, {}))) {
		if (a?.type === "image" && !seen.has(key)) {
			out.unshift({ key, label: `Picture · ${key}`, type: "image" });
			seen.add(key);
		}
	}
	for (const [key, v] of Object.entries(params)) {
		if (seen.has(key) || typeof v !== "string" || !v.startsWith(JSON_PREFIX)) continue;
		const walk = (x: unknown, path: (string | number)[], name: string) => {
			if (typeof x === "string" && /\p{L}/u.test(x) && !splitColor(x)) out.push({ key, label: name, type: "text", path });
			else if (Array.isArray(x)) x.forEach((y, i) => {
				walk(y, [...path, i], `${name} ${i + 1}`);
			});
			else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, [...path, k], `${name} · ${k}`);
		};
		walk(parse(v, null), [], key.replace(/^\w/, (c) => c.toUpperCase()));
	}
	return out.slice(0, 40);
}

/** Reads a field's current value (list paths included). */
export function fieldValue(params: Record<string, unknown>, f: AiField): PropValue | undefined {
	if (!f.path) return params[f.key] as PropValue | undefined;
	let x: unknown = parse(params[f.key], null);
	for (const p of f.path) x = (x as Record<string | number, unknown> | null)?.[p];
	return typeof x === "string" ? x : undefined;
}

/** A params patch that sets one field (list paths written back into their JSON). */
export function withField(params: GraphicElement["params"], f: AiField, value: PropValue): GraphicElement["params"] {
	if (!f.path?.length) return { ...params, [f.key]: value };
	const root = parse<unknown>(params[f.key], null);
	if (!root || typeof root !== "object") return params;
	const copy = JSON.parse(JSON.stringify(root)) as Record<string | number, unknown>;
	let x: Record<string | number, unknown> = copy;
	for (const p of f.path.slice(0, -1)) x = x[p] as Record<string | number, unknown>;
	x[f.path[f.path.length - 1]] = value;
	return { ...params, [f.key]: `${JSON_PREFIX}${JSON.stringify(copy)}` };
}

export function AiCustomFields({ element }: { element: GraphicElement; trackId: string }) {
	const t = useT();
	const fields = useMemo(() => aiFields(element.params), [element.params]);
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (fieldsFocus.pending !== element.id) return;
		fieldsFocus.pending = "";
		requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("input, textarea")?.focus());
	}, [element.id]);
	const set = (f: AiField, value: PropValue) => patchAiLayer({ elementId: element.id, patch: (p) => withField(p, f, value) });
	const name = typeof element.params.component === "string" ? element.params.component : "Motion";
	return (
		<div className="flex flex-col" data-ai-fields ref={box}>
			<Section collapsible sectionKey={`${element.id}:ai-fields`}>
				<SectionHeader>
					<SectionTitle>{t("Gaziyav AI · {name}", { name })}</SectionTitle>
				</SectionHeader>
				<SectionContent>
					<SectionFields>
						{fields.length === 0 && <p className="text-muted-foreground text-xs">This layer has no editable fields. Ask Gaziyav AI to change it.</p>}
						{fields.map((f) => (
							<FieldRow key={`${f.key}:${f.path?.join(".") ?? ""}`} field={f} element={element} onSet={(v) => set(f, v)} />
						))}
					</SectionFields>
				</SectionContent>
			</Section>
		</div>
	);
}

function FieldRow({ field, element, onSet }: { field: AiField; element: GraphicElement; onSet: (v: PropValue) => void }) {
	const value = field.type === "image" ? undefined : fieldValue(element.params, field);
	if (field.type === "image") {
		return (
			<div className="flex flex-col gap-1" data-ai-field={field.key}>
				<span className="text-muted-foreground text-[11px]">{field.label}</span>
				<ImageField element={element} assetKey={field.key} />
			</div>
		);
	}
	return (
		<label className="flex flex-col gap-1" data-ai-field={field.key}>
			<span className="text-muted-foreground text-[11px]">{field.label}</span>
			{field.type === "color" ? (
				<ColorField value={typeof value === "string" ? value : "#ffffff"} onSet={onSet} />
			) : field.type === "number" || field.type === "time" ? (
				<NumberField value={typeof value === "number" ? value : Number(value) || 0} field={field} onSet={onSet} />
			) : (
				<TextField value={typeof value === "string" ? value : ""} onSet={onSet} />
			)}
		</label>
	);
}

function TextField({ value, onSet }: { value: string; onSet: (v: string) => void }) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	const commit = () => draft !== value && onSet(draft);
	const long = value.length > 36 || value.includes("\n");
	return long ? (
		<Textarea
			value={draft}
			rows={2}
			className="min-h-0 text-xs"
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit();
				e.stopPropagation();
			}}
		/>
	) : (
		<Input
			value={draft}
			className="h-7 text-xs"
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") commit();
				e.stopPropagation();
			}}
		/>
	);
}

function ColorField({ value, onSet }: { value: string; onSet: (v: string) => void }) {
	const c = splitColor(value) ?? { hex: "#ffffff", alpha: 1 };
	return (
		<div className="flex items-center gap-2">
			<input type="color" value={c.hex} className="h-7 w-9 cursor-pointer rounded border bg-transparent" onChange={(e) => onSet(joinColor(e.target.value, c.alpha))} />
			<span className="text-muted-foreground font-mono text-[11px]" data-no-translate>
				{c.hex.toUpperCase()}
				{c.alpha < 1 ? ` · ${Math.round(c.alpha * 100)} %` : ""}
			</span>
		</div>
	);
}

function NumberField({ value, field, onSet }: { value: number; field: AiField; onSet: (v: number) => void }) {
	const t = useT();
	const [draft, setDraft] = useState(String(value));
	useEffect(() => setDraft(String(value)), [value]);
	const commit = () => {
		let n = Number(draft);
		if (!Number.isFinite(n)) return setDraft(String(value));
		if (field.min !== undefined) n = Math.max(field.min, n);
		if (field.max !== undefined) n = Math.min(field.max, n);
		if (n !== value) onSet(n);
	};
	return (
		<div className="flex items-center gap-1.5">
			<Input
				type="number"
				value={draft}
				step={field.step ?? (field.type === "time" ? 0.05 : 1)}
				className="h-7 w-24 text-xs"
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => {
					if (e.key === "Enter") commit();
					e.stopPropagation();
				}}
			/>
			{field.type === "time" && <span className="text-muted-foreground text-[11px]">{t("s from the layer start")}</span>}
		</div>
	);
}

const MONTAGE_IMAGE_ROLES: AttachmentRoleSpec[] = [
	{ id: "montage_image", label: "Photo", accept: ["image"], max: 1, allowPlayheadFrame: true },
];

/** The picture of an AI layer: compact thumbnail chip with unified `+` picker (Timeline frame / Media pool / Computer). */
export function ImageField({ element, assetKey, onDone }: { element: GraphicElement; assetKey: string; onDone?: () => void }) {
	const t = useT();
	const assets = parse<Record<string, AssetEntry>>(element.params.assets, {});
	const current = assets[assetKey];
	const [busy, setBusy] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [thumbFailed, setThumbFailed] = useState<string | null>(null);

	const replaceFromSource = async (picked: Source) => {
		const editor = EditorCore.getInstance();
		setError(null);
		setBusy(t("Replacing…"));
		try {
			const fallback = t("The picture couldn't be used.");
			const { file } = await resolveSourceUpload(editor, picked, fallback);
			const res = await fetch("/api/montage/media", {
				method: "POST",
				headers: { "X-Studio": "1" },
				body: await file.arrayBuffer(),
			});
			const info = (await res.json()) as { name?: string; w?: number; h?: number; error?: string };
			if (!res.ok || !info.name) throw new Error(info.error || fallback);
			const sourceMediaId = picked.from === "media" ? picked.id : picked.from === "clip" ? picked.mediaId : undefined;
			const asset = sourceMediaId ? editor.media.getAssets().find((a) => a.id === sourceMediaId) : undefined;
			const attribution = (asset as { attribution?: { title: string; author: string; license: string } } | undefined)?.attribution;
			const credit = attribution ? [attribution.title, attribution.author, attribution.license].filter(Boolean).join(" · ") : "";
			const title = asset?.name ?? (picked.from === "frame" ? picked.name : file.name);
			patchAiLayer({
				elementId: element.id,
				patch: (p) => {
					const next = { ...parse<Record<string, AssetEntry>>(p.assets, {}) };
					next[assetKey] = {
						type: "image",
						name: info.name!,
						title,
						credit,
						...(asset?.id ? { mediaId: asset.id } : {}),
						w: info.w,
						h: info.h,
					};
					return { ...p, assets: JSON.stringify(next) };
				},
			});
			setThumbFailed(null);
			onDone?.();
		} catch (e) {
			setError(e instanceof Error ? e.message : t("The picture couldn't be used."));
		} finally {
			setBusy("");
		}
	};

	const thumbUrl = current?.name ? `/api/montage/asset/${encodeURIComponent(current.name)}` : undefined;

	return (
		<div className="flex flex-col gap-1.5" data-ai-image={assetKey}>
			{current?.name ? (
				<div
					className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))] flex min-h-[46px] min-w-0 items-center gap-2 rounded-lg border px-1.5 py-1"
					data-ai-image-chip={assetKey}
				>
					<span
						aria-hidden="true"
						className="border-border/60 bg-muted/40 grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border"
					>
						{thumbUrl && thumbUrl !== thumbFailed ? (
							// eslint-disable-next-line @next/next/no-img-element
							<img
								src={thumbUrl}
								alt=""
								className="size-full object-cover"
								draggable={false}
								onError={() => setThumbFailed(thumbUrl)}
							/>
						) : (
							<HugeiconsIcon icon={Image01Icon} className="size-4 text-[var(--gz-ai)]" />
						)}
					</span>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						<div className="flex min-w-0 items-center gap-1">
							<span className="text-foreground truncate text-xs font-medium" title={current.title || current.name}>
								{current.title || current.name}
							</span>
							<span className="bg-accent/85 text-muted-foreground shrink-0 rounded px-1 py-px text-[10px] font-medium">
								{t("Photo")}
							</span>
						</div>
						{current.credit ? (
							<span className="text-muted-foreground truncate text-[10px]" title={current.credit}>
								{current.credit}
							</span>
						) : (
							<span className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] w-fit rounded border px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
								{t("Image")}
							</span>
						)}
					</div>
					<SourcePickerPopover
						roles={MONTAGE_IMAGE_ROLES}
						allowBatch={false}
						remainingSlots={1}
						allowPlayheadFrame
						disabled={!!busy}
						align="end"
						onPick={(picked) => {
							if (picked[0]) void replaceFromSource(picked[0]);
						}}
						onError={(msg) => setError(msg)}
						trigger={
							<button
								type="button"
								disabled={!!busy}
								data-replace-image=""
								data-attachment-replace={assetKey}
								aria-label={t("Replace")}
								title={t("Replace")}
								className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
							>
								{busy ? <Spinner className="size-3.5" /> : <HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />}
							</button>
						}
					/>
				</div>
			) : (
				<SourcePickerPopover
					roles={MONTAGE_IMAGE_ROLES}
					allowBatch={false}
					remainingSlots={1}
					allowPlayheadFrame
					disabled={!!busy}
					align="start"
					onPick={(picked) => {
						if (picked[0]) void replaceFromSource(picked[0]);
					}}
					onError={(msg) => setError(msg)}
					trigger={
						<button
							type="button"
							disabled={!!busy}
							data-replace-image=""
							data-attachment-add=""
							className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-[var(--gz-ai)] inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
						>
							{busy ? (
								<Spinner className="size-3.5" />
							) : (
								<HugeiconsIcon icon={Add01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
							)}
							<span>{busy || t("Add media")}</span>
						</button>
					}
				/>
			)}
			{error && (
				<p role="alert" className="text-destructive text-[11px] leading-snug" data-ai-image-error="">
					{error}
				</p>
			)}
		</div>
	);
}

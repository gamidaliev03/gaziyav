"use client";

import { materialGrid, TILE_THUMB } from "@/components/editor/panels/assets/material-grid";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { create } from "zustand";
import { useEditor } from "@/editor/use-editor";
import { TextTile, tileStillUrl } from "@/text/components/preset-thumb";
import { CAPTION_SAMPLE_SECONDS, captionStill, captionTileElement } from "../caption-tile";
import { CAPTION_THEMES, captionScene, captionTheme, type CaptionTheme } from "../motion-looks";
import { cn } from "@/utils/ui";
import { applyCaptionStyle, isCaptionElement } from "../apply-style";
import { CreatePresetTile } from "@/presets/components/create-preset";
import { designCaptionStyle } from "@/presets/actions";
import { isUserPresetId, useUserPresets } from "@/presets/user-presets";
import { CAPTION_STYLES, captionStylesFor, useCaptionStyleStore, type CaptionStyle } from "../styles";
import { TEMPLATE_GROUPS, type TemplateGroupKey } from "../template-groups";

export { TEMPLATE_GROUPS, type TemplateGroupKey };
import { t, useLang } from "@/i18n";
import { ru } from "@/i18n/ru";



const FAVORITES_KEY = "gaziyav.captionFavorites";

/** CapCut's ☆ on a template: the starred ones are listed under Favorites (kept on this Mac). */
export const useCaptionFavorites = create<{ ids: string[]; toggle: (id: string) => void }>((set, get) => ({
	ids: (() => {
		try {
			return JSON.parse(globalThis.localStorage?.getItem(FAVORITES_KEY) ?? "[]") as string[];
		} catch {
			return [];
		}
	})(),
	toggle: (id) => {
		const ids = get().ids.includes(id) ? get().ids.filter((x) => x !== id) : [...get().ids, id];
		try {
			globalThis.localStorage?.setItem(FAVORITES_KEY, JSON.stringify(ids));
		} catch {}
		set({ ids });
	},
}));

function useMotionReduced(): boolean {
	const read = () => {
		if (typeof document !== "undefined" && document.documentElement.getAttribute("data-gz-motion") === "reduced") return true;
		if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
			return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		}
		return false;
	};
	const [reduced, setReduced] = useState(read);
	useEffect(() => {
		setReduced(read());
		const mq = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
		const onChange = () => setReduced(read());
		mq?.addEventListener?.("change", onChange);
		const obs = typeof MutationObserver !== "undefined" && typeof document !== "undefined" ? new MutationObserver(onChange) : null;
		if (obs && typeof document !== "undefined") obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-gz-motion"] });
		return () => {
			mq?.removeEventListener?.("change", onChange);
			obs?.disconnect();
		};
	}, []);
	return reduced;
}

/**
 * Caption templates (CapCut: Captions → Templates). One click makes the template the look of every caption: all caption
 * tracks are restyled and re-cut to its words per screen in one undo step, and new captions (whisper, SRT, voice-over
 * words) get it too. `query` searches every template by name, as CapCut's search field does.
 */
export function CaptionStyleGallery({ group, query = "" }: { group?: TemplateGroupKey; query?: string } = {}) {
	const editor = useEditor();
	const styleId = useCaptionStyleStore((state) => state.styleId);
	const setStyleId = useCaptionStyleStore((state) => state.setStyleId);
	const motionReduced = useMotionReduced();
	const captionCount = useEditor((e) => {
		const tracks = e.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return 0;
		return [...tracks.overlay, tracks.main].reduce(
			(sum, track) => sum + track.elements.filter((element) => isCaptionElement(element)).length,
			0,
		);
	});
	const [hovered, setHovered] = useState<string | null>(null);
	const [theme, setTheme] = useState<CaptionTheme | "all">("all");
	const userStyles = useUserPresets((state) => state.captions);
	const favorites = useCaptionFavorites((state) => state.ids);
	const toggleFavorite = useCaptionFavorites((state) => state.toggle);
	const lang = useLang((s) => s.lang);
	const all = [...userStyles, ...captionStylesFor(lang)];
	const needle = query.trim().toLowerCase();
	const groupIds: readonly string[] | undefined = TEMPLATE_GROUPS.find((g) => g.key === group)?.ids;
	const styles: CaptionStyle[] = needle
		? all.filter((style) => style.name.toLowerCase().includes(needle) || ru(style.name).toLowerCase().includes(needle))
		: group === "tpl-favorites"
			? all.filter((style) => favorites.includes(style.id) || isUserPresetId(style.id))
			: group === "tpl-new"
				? [...userStyles, ...(groupIds ?? []).map((id) => all.find((style) => style.id === id)).filter((style) => style !== undefined)]
				: groupIds
					? groupIds.map((id) => all.find((style) => style.id === id)).filter((style) => style !== undefined)
					: all;
	// the theme filter: only the themes this group has (a theme it lacks falls back to All)
	const themes = CAPTION_THEMES.filter((item) => styles.some((style) => captionTheme(style.id) === item.id));
	const active = themes.some((item) => item.id === theme) ? theme : "all";
	const shown = active === "all" ? styles : styles.filter((style) => captionTheme(style.id) === active);
	const showNew = !needle && (!group || group === "tpl-new");
	const removeStyle = (style: CaptionStyle) => {
		const removed = useUserPresets.getState().remove("captions", style.id);
		if (!removed) return;
		if (styleId === style.id) setStyleId(CAPTION_STYLES[0].id);
		toast(t("“{name}” deleted", { name: t(style.name) }), {
			action: { label: t("Undo"), onClick: () => useUserPresets.getState().restore("captions", removed.item, removed.index) },
		});
	};
	const pick = async (style: CaptionStyle) => {
		setStyleId(style.id);
		if (captionCount === 0) {
			toast(t("{name}: new captions get this template", { name: t(style.name) }));
			return;
		}
		const changed = await applyCaptionStyle({ editor, styleId: style.id, scope: "all" });
		toast.success(t(changed === 1 ? "{name}: {n} caption — ⌘Z to undo" : "{name}: {n} captions — ⌘Z to undo", { name: t(style.name), n: changed }));
	};
	return (
		<div className="flex flex-col gap-2" data-caption-templates={group ?? "all"}>
			{themes.length > 1 && (
				<div className="flex flex-wrap gap-1.5" data-theme-filter>
					{[{ id: "all" as const, label: "All" }, ...themes].map((item) => (
						<button
							key={item.id}
							type="button"
							data-theme={item.id}
							aria-pressed={active === item.id}
							onClick={() => setTheme(item.id)}
							className={cn(
								"focus-visible:ring-[var(--ring)] h-6 rounded-full border px-2.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2",
								active === item.id
									? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
									: "border-[var(--gz-line)] bg-[var(--gz-s2)] text-muted-foreground hover:border-[var(--gz-input-border-hover)] hover:text-foreground",
							)}
						>
							{t(item.label)}
						</button>
					))}
				</div>
			)}
			<div style={materialGrid()} data-material-grid>
				{showNew && (
					<CreatePresetTile
						runKey="captions"
						label="Create"
						placeholder="Big yellow words with a black outline, the spoken word pops…"
						className="gap-1 border-0 p-0"
						previewClassName="aspect-square rounded-md border-2 border-dashed"
						create={async ({ description, signal }) => {
							const style = await designCaptionStyle({ description, signal });
							useUserPresets.getState().addCaption(style);
							setStyleId(style.id);
						}}
					/>
				)}
				{shown.map((style) => {
					const selected = style.id === styleId;
					return (
					<div key={style.id} className="group relative" onPointerEnter={() => setHovered(style.id)} onPointerLeave={() => setHovered((id) => (id === style.id ? null : id))}>
					{/* CapCut shows the look alone (no name under it); the name is the tooltip. */}
					<button
						type="button"
						aria-pressed={selected}
						aria-label={t(style.name)}
						data-caption-style={style.id}
						data-active={selected ? "true" : undefined}
						data-asset-tile
						title={captionCount > 0 ? t("{name}: apply to all {n} captions (⌘Z undoes)", { name: t(style.name), n: captionCount }) : t("{name}: the template of new captions", { name: t(style.name) })}
						onClick={() => void pick(style)}
						onFocus={() => setHovered(style.id)}
						onBlur={() => setHovered((id) => (id === style.id ? null : id))}
						className="focus-visible:ring-[var(--ring)] flex w-full flex-col rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
					>
						<div className={cn(
							"bg-[var(--gz-s2)] relative",
							TILE_THUMB,
							selected
								? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] ring-1 ring-inset ring-[var(--gz-accent-border)] group-hover:border-[var(--gz-accent-border)]"
								: "border-[var(--gz-line)] group-hover:border-[var(--gz-input-border-hover)]",
						)}>
							<CaptionThumb style={style} lang={lang} playing={!motionReduced && hovered === style.id} />
							{selected && (
								<span
									data-applied-badge=""
									aria-hidden="true"
									className="bg-primary text-primary-foreground pointer-events-none absolute top-1 left-1 z-10 grid size-4 place-items-center rounded-full shadow-sm"
								>
									<svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
										<path d="M2.5 6.2 5 8.7 9.5 3.5" />
									</svg>
								</span>
							)}
						</div>
					</button>
					{/* CapCut's ☆ at the tile's bottom-right corner: Favorites. */}
					<button
						type="button"
						aria-label={favorites.includes(style.id) ? t("Remove {name} from Favorites", { name: t(style.name) }) : t("Add {name} to Favorites", { name: t(style.name) })}
						aria-pressed={favorites.includes(style.id)}
						title={favorites.includes(style.id) ? t("Remove from Favorites") : t("Add to Favorites")}
						data-caption-favorite={style.id}
						onClick={() => toggleFavorite(style.id)}
						className={cn(
							"focus-visible:ring-[var(--ring)] absolute right-1 bottom-1 z-10 grid size-[18px] place-items-center rounded-full bg-black/55 text-[11px] leading-none outline-none transition-colors focus-visible:ring-2",
							favorites.includes(style.id) ? "text-yellow-300" : "text-white/85 hover:text-white",
						)}
					>
						{favorites.includes(style.id) ? "★" : "☆"}
					</button>
					{isUserPresetId(style.id) && (
						<button
							type="button"
							aria-label={t("Delete {name}", { name: t(style.name) })}
							title={t("Delete style")}
							onClick={() => removeStyle(style)}
							className="bg-background/85 text-muted-foreground hover:text-foreground focus-visible:ring-[var(--ring)] absolute top-0.5 right-0.5 z-10 flex size-4 items-center justify-center rounded-sm text-xs leading-none opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2"
						>
							×
						</button>
					)}
					</div>
					);
				})}
			</div>
			{styles.length === 0 && !showNew && (
				<p className="text-muted-foreground rounded-md border border-[var(--gz-divider)] bg-[var(--gz-s2)]/70 px-3 py-4 text-center text-xs leading-relaxed" data-caption-templates-empty>
					{t(needle ? "No templates found." : group === "tpl-favorites" ? "Click ☆ on a template to keep it here." : "No templates here yet.")}
				</p>
			)}
		</div>
	);
}

/** The style on a caption that speaks the sample (word timings every 0.5 s), on its theme's scene. */
function CaptionThumb({ style, lang, playing }: { style: CaptionStyle; lang: string; playing: boolean }) {
	const element = useMemo(() => captionTileElement(style, lang), [style, lang]);
	return (
		<TextTile
			id={style.id}
			stillUrl={tileStillUrl(`caption:${style.id}`, lang)}
			element={element}
			still={captionStill(style)}
			duration={CAPTION_SAMPLE_SECONDS}
			scene={captionScene(style.id)}
			fontFamily={String(style.params.fontFamily ?? "")}
			playing={playing}
		/>
	);
}

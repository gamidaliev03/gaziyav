"use client";

// The large chosen-take preview. Result cards register here through their own ToolLayout scope; selection, comparison,
// playback and the primary result actions therefore survive resizing without duplicating a job or its Media asset.
import { Add01Icon, Download04Icon, FolderOpenIcon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { toast } from "sonner";
import { AiWindowKey } from "@/components/editor/panels/assets/ai-windows-store";
import { handAudioToLipsync, handOptions, handOver } from "@/generate/handover";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { WaveStrip } from "@/sounds/components/wave-strip";

export interface StageItem {
	id: string;
	kind: "audio" | "image" | "video";
	url: string;
	name: string;
	meta: string;
	peaks?: string | null;
	/** Into Media (once): what a hand-over passes on. */
	take?: () => Promise<import("@/media/types").MediaAsset>;
	onAdd?: () => void;
	addLabel?: string;
	onReveal?: () => void;
	download?: { url: string; name: string };
}

interface Scope {
	/** The tool shows its stage now (its window at its widest): the chosen card is marked. */
	staged: boolean;
	items: StageItem[];
	chosen: string | null;
	put: (item: StageItem) => void;
	drop: (id: string) => void;
	choose: (id: string) => void;
	/** The takes selected together (⌘-click, Shift-click, as in the Finder), in the list's order. */
	selected: string[];
	pick: (args: { id: string; how: "one" | "toggle" | "range" }) => void;
}

export type GenScopeStore = UseBoundStore<StoreApi<Scope>>;

/** The takes in the order their cards stand on screen ([data-gen-take]); a take with no card yet keeps its place last. */
function inScreenOrder({ items }: { items: StageItem[] }): StageItem[] {
	if (typeof document === "undefined") return items;
	const order = new Map<string, number>();
	document.querySelectorAll("[data-gen-take]").forEach((el, i) => {
		const id = el.getAttribute("data-gen-take");
		if (id && !order.has(id)) order.set(id, i);
	});
	return items
		.map((x, i) => ({ x, i }))
		.sort((a, b) => (order.get(a.x.id) ?? 1e9 + a.i) - (order.get(b.x.id) ?? 1e9 + b.i))
		.map(({ x }) => x);
}

export const createGenScope = (): GenScopeStore =>
	create<Scope>((set, get) => ({
		staged: false,
		items: [],
		chosen: null,
		put: (item) => {
			const at = get().items.findIndex((x) => x.id === item.id);
			// Keep the default big take aligned with the visible, newest-first result list.
			if (at < 0) set({ items: inScreenOrder({ items: [...get().items, item] }) });
			else if (JSON.stringify(get().items[at]) !== JSON.stringify(item)) set({ items: get().items.map((x, i) => (i === at ? item : x)) });
		},
		drop: (id) => set({ items: get().items.filter((x) => x.id !== id), chosen: get().chosen === id ? null : get().chosen, selected: get().selected.filter((x) => x !== id) }),
		choose: (id) => set({ chosen: id }),
		selected: [],
		pick: ({ id, how }) => {
			const order = get().items.map((x) => x.id);
			const sel = get().selected;
			if (how === "one") return set({ selected: [id], chosen: id });
			if (how === "toggle") return set({ selected: sel.includes(id) ? sel.filter((x) => x !== id) : order.filter((x) => x === id || sel.includes(x)) });
			const anchor = sel.at(-1) ?? id;
			const [a, b] = [order.indexOf(anchor), order.indexOf(id)].sort((x, y) => x - y);
			set({ selected: order.slice(Math.max(0, a), b + 1) });
		},
	}));

export const GenScope = createContext<GenScopeStore | null>(null);

/** A finished take known to its tool's stage (no-op outside a ToolLayout). */
export function useStageItem(item: StageItem | null): { chosen: boolean; choose: () => void; selected: boolean; pick: (how: "one" | "toggle" | "range") => void; together: () => StageItem[] } {
	const scope = useContext(GenScope);
	const chosen = useScopeValue({ scope, pick: (s) => s.staged && (s.chosen ?? s.items[0]?.id) === item?.id });
	const selected = useScopeValue({ scope, pick: (s) => !!item && s.selected.length > 1 && s.selected.includes(item.id) });
	const itemId = item?.id ?? null;
	const key = item ? JSON.stringify(item) : "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: sync follows serializable item content, not callback identity
	useEffect(() => {
		if (!scope || !item) return;
		scope.getState().put(item);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- registration follows the serializable item content, not callback identity.
	}, [scope, key]);
	// Only drop a take when its identity leaves the list or the card unmounts — never on metadata updates.
	useEffect(() => {
		if (!scope || !itemId) return;
		return () => scope.getState().drop(itemId);
	}, [scope, itemId]);
	return {
		chosen: !!item && chosen,
		choose: () => item && scope?.getState().choose(item.id),
		selected,
		pick: (how) => item && scope?.getState().pick({ id: item.id, how }),
		together: () => {
			if (!item) return [];
			const s = scope?.getState();
			return s && s.selected.length > 1 && s.selected.includes(item.id) ? s.items.filter((x) => s.selected.includes(x.id)) : [item];
		},
	};
}

const NONE = createGenScope();
function useScopeValue<T>({ scope, pick }: { scope: GenScopeStore | null; pick: (s: Scope) => T }): T {
	return (scope ?? NONE)(pick);
}

/** The chosen take, big — or two takes ⌘-selected side by side, to compare them. */
export function GenStage({ scope }: { scope: GenScopeStore }) {
	// Subscribe to stable store references; deriving a filtered array inside the selector violates
	// React 19 useSyncExternalStore snapshot caching and crashes with error #185 / max update depth.
	const staged = scope((s) => s.staged);
	const items = scope((s) => s.items);
	const selected = scope((s) => s.selected);
	const pair = useMemo(() => {
		if (selected.length !== 2) return null;
		const matched = items.filter((x) => selected.includes(x.id));
		return matched.length === 2 && matched.every((x) => x.kind !== "audio") ? matched : null;
	}, [items, selected]);
	if (pair)
		return (
			<div className="grid h-full min-h-0 grid-cols-2 gap-2" data-gen-stage="compare">
				{pair.map((x) => (
					<OneStage key={x.id} item={x} active={staged} />
				))}
			</div>
		);
	return <ChosenStage scope={scope} active={staged} />;
}

function ChosenStage({ scope, active }: { scope: GenScopeStore; active: boolean }) {
	const item = scope((s) => s.items.find((x) => x.id === s.chosen) ?? s.items[0] ?? null);
	return <OneStage key={item?.url ?? "empty"} item={item} active={active} />;
}

function OneStage({ item, active = true }: { item: StageItem | null; active?: boolean }) {
	const t = useT();
	const windowKey = useContext(AiWindowKey);
	const media = useRef<HTMLAudioElement & HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	const [at, setAt] = useState(0);
	// Pause hidden stage media immediately when the stage collapses (e.g. resizing below 1180px)
	// so hidden <video>/<audio> nodes never leak ghost audio with no pause control on screen.
	useEffect(() => {
		if (!active) media.current?.pause();
	}, [active]);
	if (!item) return <div className="text-muted-foreground grid h-full place-items-center text-xs" data-gen-stage="" />;
	const animate = item.kind === "image" && handOptions([{ type: "image" }]).some(({ action }) => action === "animate");
	const take = item.take;
	const continueTake = windowKey && take && (animate || item.kind === "audio") ? () => {
		media.current?.pause();
		void take().then((asset) => animate
			? handOver("animate", [asset], [], undefined, windowKey)
			: handAudioToLipsync(asset, windowKey))
			.catch((error) => toast.error((error as Error).message));
	} : null;
	const toggle = () => {
		const m = media.current;
		if (!m || !active) return;
		if (m.paused) void m.play().catch(() => {});
		else m.pause();
	};
	const events = {
		onPlay: () => {
			if (!active) {
				media.current?.pause();
				setPlaying(false);
				return;
			}
			setPlaying(true);
		},
		onPause: () => setPlaying(false),
		onEnded: () => setPlaying(false),
		onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setAt(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0),
	};
	return (
		<div className="flex h-full min-h-0 min-w-0 flex-col gap-2.5 p-3" data-gen-stage={item.id}>
			<div className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-stage,var(--card))] relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border shadow-2xs">
				{item.kind === "image" && (
					// biome-ignore lint/performance/noImgElement: a local preview served by the app
					// eslint-disable-next-line @next/next/no-img-element -- generated local media is already in its final size.
					<img src={item.url} alt={item.name} className="size-full object-contain" draggable={false} />
				)}
				{item.kind === "video" && (
					// biome-ignore lint/a11y/useMediaCaption: a generated clip
					<video key={item.url} ref={media} src={item.url} controls playsInline className="size-full object-contain" {...events}><track kind="captions" /></video>
				)}
				{item.kind === "audio" && (
					<div className="flex w-full items-center gap-3 px-6">
						<button type="button" aria-label={playing ? t("Pause") : t("Play")} onClick={toggle} className="bg-primary text-primary-foreground focus-visible:ring-ring grid size-10 shrink-0 place-items-center rounded-full shadow-xs outline-none focus-visible:ring-2">
							<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-5" />
						</button>
						<WaveStrip
							peaks={item.peaks ?? null}
							progress={at}
							playing={playing}
							className="h-20 max-w-none flex-1"
							onSeek={(f) => {
								const m = media.current;
								if (!m) return;
								m.currentTime = f * (m.duration || 0);
								void m.play().catch(() => {});
							}}
						/>
						{/* biome-ignore lint/a11y/useMediaCaption: a voice or a sound */}
						<audio key={item.url} ref={media} src={item.url} preload="metadata" {...events}><track kind="captions" /></audio>
					</div>
				)}
			</div>
			<div className="flex min-w-0 shrink-0 flex-col gap-0.5 px-0.5">
				<span className="truncate text-sm font-semibold" title={item.name} data-no-translate>
					{item.name}
				</span>
				{item.meta && <span className="text-muted-foreground truncate text-[11px]">{item.meta}</span>}
			</div>
			{(item.onAdd || item.onReveal || item.download || continueTake) && (
				<div className="flex shrink-0 flex-wrap items-center gap-2" data-gen-stage-actions>
					{item.onAdd && (
						<Button size="sm" className="h-8 min-w-0 gap-1.5 rounded-lg font-medium shadow-2xs" onClick={item.onAdd}>
							<HugeiconsIcon icon={Add01Icon} className="size-4" />
							<span className="truncate">{t(item.addLabel ?? "Add to timeline")}</span>
						</Button>
					)}
					{continueTake && (
						<Button size="sm" variant="outline" className="h-8 rounded-lg" onClick={continueTake} data-gen-continue>
							{t(animate ? "Animate this image" : "Use this sound in Lipsync")}
						</Button>
					)}
					{item.onReveal && (
						<Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg" onClick={item.onReveal}>
							<HugeiconsIcon icon={FolderOpenIcon} className="size-4" />
							{t("Show in Media")}
						</Button>
					)}
					{item.download && (
						<Button size="sm" variant="ghost" className="h-8 gap-1.5 rounded-lg" asChild>
							<a href={item.download.url} download={item.download.name} aria-label={t("Download")} title={t("Download")}>
								<HugeiconsIcon icon={Download04Icon} className="size-4" />
								{t("Download")}
							</a>
						</Button>
					)}
				</div>
			)}
		</div>
	);
}

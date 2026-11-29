"use client";

// The large preview of the chosen take, in a tool's own window at its widest (WISHES 137: «окошко — это более детальная
// работа с плагином»): form | the chosen take, big, played in place | the takes. Each ToolLayout keeps its own scope:
// its result cards register here, a press on a card chooses it (the newest is shown until one is chosen).
import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { create, type StoreApi, type UseBoundStore } from "zustand";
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
	pick: (id: string, how: "one" | "toggle" | "range") => void;
}

export type GenScopeStore = UseBoundStore<StoreApi<Scope>>;

/** The takes in the order their cards stand on screen ([data-gen-take]); a take with no card yet keeps its place last. */
function inScreenOrder(items: StageItem[]): StageItem[] {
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
			// in the list's order on screen (a new take mounts after the others but stands first): the default big one is
			// the first card the person sees
			if (at < 0) set({ items: inScreenOrder([...get().items, item]) });
			else if (JSON.stringify(get().items[at]) !== JSON.stringify(item)) set({ items: get().items.map((x, i) => (i === at ? item : x)) });
		},
		drop: (id) => set({ items: get().items.filter((x) => x.id !== id), chosen: get().chosen === id ? null : get().chosen, selected: get().selected.filter((x) => x !== id) }),
		choose: (id) => set({ chosen: id }),
		selected: [],
		pick: (id, how) => {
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

/** A finished take known to its tool's stage (no-op outside a ToolLayout). Returns whether it is the chosen one, and how to choose it. */
export function useStageItem(item: StageItem | null): { chosen: boolean; choose: () => void; selected: boolean; pick: (how: "one" | "toggle" | "range") => void; together: () => StageItem[] } {
	const scope = useContext(GenScope);
	const chosen = useScopeValue(scope, (s) => s.staged && (s.chosen ?? s.items[0]?.id) === item?.id);
	const selected = useScopeValue(scope, (s) => !!item && s.selected.length > 1 && s.selected.includes(item.id));
	const key = item ? JSON.stringify(item) : "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: the item by its content
	useEffect(() => {
		if (!scope || !item) return;
		scope.getState().put(item);
		return () => scope.getState().drop(item.id);
	}, [scope, key]);
	return {
		chosen: !!item && chosen,
		choose: () => item && scope?.getState().choose(item.id),
		selected,
		pick: (how) => item && scope?.getState().pick(item.id, how),
		// this take, or every take selected with it
		together: () => {
			if (!item) return [];
			const s = scope?.getState();
			return s && s.selected.length > 1 && s.selected.includes(item.id) ? s.items.filter((x) => s.selected.includes(x.id)) : [item];
		},
	};
}

const NONE = createGenScope();
/** A value of the scope, or of an empty one outside a ToolLayout (a hook is called either way). */
function useScopeValue<T>(scope: GenScopeStore | null, pick: (s: Scope) => T): T {
	return (scope ?? NONE)(pick);
}

/** The chosen take, big — or two takes ⌘-selected side by side, to compare them. */
export function GenStage({ scope }: { scope: GenScopeStore }) {
	const pair = scope((s) => (s.selected.length === 2 ? s.items.filter((x) => s.selected.includes(x.id)) : null));
	if (pair && pair.length === 2 && pair.every((x) => x.kind !== "audio"))
		return (
			<div className="grid h-full min-h-0 grid-cols-2 gap-2" data-gen-stage="compare">
				{pair.map((x) => (
					<OneStage key={x.id} item={x} />
				))}
			</div>
		);
	return <ChosenStage scope={scope} />;
}

function ChosenStage({ scope }: { scope: GenScopeStore }) {
	const item = scope((s) => s.items.find((x) => x.id === s.chosen) ?? s.items[0] ?? null);
	return <OneStage item={item} />;
}

function OneStage({ item }: { item: StageItem | null }) {
	const t = useT();
	const media = useRef<HTMLAudioElement & HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	const [at, setAt] = useState(0);
	if (!item) return <div className="text-muted-foreground grid h-full place-items-center text-xs" data-gen-stage="" />;
	const toggle = () => {
		const m = media.current;
		if (!m) return;
		if (m.paused) void m.play().catch(() => {});
		else m.pause();
	};
	const events = {
		onPlay: () => setPlaying(true),
		onPause: () => setPlaying(false),
		onEnded: () => setPlaying(false),
		onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setAt(e.currentTarget.duration ? e.currentTarget.currentTime / e.currentTarget.duration : 0),
	};
	return (
		<div className="flex h-full min-h-0 flex-col gap-2 p-3" data-gen-stage={item.id}>
			<div className="bg-muted relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg">
				{item.kind === "image" && (
					// biome-ignore lint/performance/noImgElement: a local preview served by the app
					<img src={item.url} alt="" className="size-full object-contain" draggable={false} />
				)}
				{item.kind === "video" && (
					// biome-ignore lint/a11y/useMediaCaption: a generated clip
					<video key={item.url} ref={media} src={item.url} controls playsInline className="size-full object-contain" {...events} />
				)}
				{item.kind === "audio" && (
					<div className="flex w-full items-center gap-3 px-6">
						<button type="button" aria-label={playing ? t("Pause") : t("Play")} onClick={toggle} className="bg-primary text-primary-foreground grid size-10 shrink-0 place-items-center rounded-full">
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
						<audio key={item.url} ref={media} src={item.url} preload="metadata" {...events} />
					</div>
				)}
			</div>
			<div className="flex min-w-0 flex-col gap-0.5">
				<span className="truncate text-sm font-medium" title={item.name} data-no-translate>
					{item.name}
				</span>
				{item.meta && <span className="text-muted-foreground truncate text-[11px]">{item.meta}</span>}
			</div>
		</div>
	);
}

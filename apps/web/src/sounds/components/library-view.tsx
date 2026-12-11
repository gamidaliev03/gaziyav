"use client";

import { DEMO } from "@/demo/flag";
import { stopTileDoubleClick } from "@/components/editor/panels/assets/tile-activation";
import { SoundRowAdd, SoundRowView } from "./sound-row-view";
import { Add01Icon, ArrowDown01Icon, Cancel01Icon, CloudDownloadIcon, PauseIcon, PlayIcon, StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type DragEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { List, type RowComponentProps } from "react-window";
import { Button } from "@/components/ui/button";
import { chipClass } from "@/components/ui/chips";
import { Input } from "@/components/ui/input";
import { PanelHeader } from "@/components/ui/panel-header";
import { Segmented, type SegmentedItem } from "@/components/ui/segmented";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import {
	buildLibraryClip,
	isFavourite,
	type LibraryEntry,
	rememberRecent,
	toggleFavourite,
	useLibraryUserState,
} from "@/library/client";
import {
	isAutoPrefetchSuppressed,
	kickDownloads,
	onLibraryAvailabilityInvalidated,
	prefetchInView,
	useRowDownload,
} from "@/library/downloads";
import { useMissingLibrary } from "@/library/missing";
import { useRowPeaks } from "@/library/peaks";
import { type LibraryIndex, type LibraryItem, libraryFileUrl } from "@/library/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { smartFilter, smartScore } from "@/search/smart";
import type { TimelineElement } from "@/timeline";
import type { LibraryAudioDragData } from "@/timeline/drag";
import { cn } from "@/utils/ui";
import { useLang, useT } from "@/i18n";
import { preview, usePreviewId, usePreviewProgress } from "@/sounds/preview";
import { SourceSwitch, useSearchSource } from "@/components/editor/panels/assets/source-switch";
import { WaveStrip } from "./wave-strip";
import { WebAudioRows } from "./web-audio";

type Tab = "sfx" | "music" | "mine";
const TAB_KEY = "opencut.sounds.tab";
const AUDIO_SECTIONS = [
	{ value: "sfx", label: "Sounds" },
	{ value: "music", label: "Music" },
	{ value: "mine", label: "Saved" },
] as const satisfies readonly SegmentedItem<Tab>[];

let cachedIndex: LibraryIndex | null = null;

export const formatSoundDuration = (
	s: number,
	translate: (key: string, vars?: Record<string, string | number>) => string = (k, v) =>
		k.replace("{n}", String(v?.n ?? "")),
) =>
	s < 10
		? translate("{n} s", { n: s.toFixed(1) })
		: `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Purpose filters (what the sound is for), never pack names. Matched on name, category and tags. */
export interface Purpose {
	label: string;
	words: string[];
}
const SFX_PURPOSES: Purpose[] = [
	{ label: "Whoosh", words: ["whoosh", "woosh", "swoosh", "swish", "swipe", "transition"] },
	{ label: "Impacts", words: ["impact", "hit", "punch", "boom", "slam", "thud", "sub drop", "kick"] },
	{ label: "Pops & UI", words: ["pop", "click", "ui", "button", "tap", "notification", "ding", "bell", "chime"] },
	{ label: "Risers", words: ["riser", "rise", "uplifter", "downlifter", "build", "sweep", "tension"] },
	{ label: "Glitch", words: ["glitch", "digital", "static", "error", "data", "computer"] },
	{ label: "Funny", words: ["funny", "fun", "laugh", "cartoon", "meme", "fail", "boing", "reaction", "comic", "rimshot", "scratch"] },
	{ label: "Ambience", words: ["ambience", "ambient", "nature", "rain", "wind", "birds", "forest", "city", "room tone"] },
];
const SFX_MORE: Purpose[] = [
	{ label: "Money", words: ["money", "cash", "coin", "register", "payment"] },
	{ label: "Everyday", words: ["door", "phone", "typing", "keyboard", "camera", "shutter", "footstep", "paper", "foley", "cards", "dice", "cloth", "metal"] },
	{ label: "Cinematic", words: ["cinematic", "trailer", "braam", "epic", "drone"] },
	{ label: "Game", words: ["game", "arcade", "8-bit", "level", "power up", "coin", "rpg", "sci-fi", "laser"] },
	{ label: "Musical stings", words: ["sting", "jingle", "musical", "fanfare", "harp", "piano", "drum", "snare", "hi-hat", "cymbal"] },
	{ label: "Crowd & people", words: ["crowd", "applause", "clap", "cheer", "voice", "breath", "kiss"] },
];
const MUSIC_PURPOSES: Purpose[] = [
	{ label: "Beats", words: ["trending beats", "beats"] },
	{ label: "Upbeat", words: ["upbeat", "happy", "pop", "dance"] },
	{ label: "Lo-fi & chill", words: ["lo-fi", "lofi", "chill"] },
	{ label: "Hip-hop", words: ["hip-hop", "trap", "urban", "rap"] },
	{ label: "Epic", words: ["cinematic", "epic", "trailer"] },
	{ label: "Corporate", words: ["corporate", "business"] },
	{ label: "Ambient", words: ["ambient", "calming", "dreamy"] },
	{ label: "Funny", words: ["funny", "meme", "humorous", "quirky"] },
	{ label: "Romantic", words: ["romantic", "love", "emotional", "piano"] },
];
const MUSIC_MORE: Purpose[] = [
	{ label: "Electronic", words: ["electronic", "synth", "grooving", "house", "edm"] },
	{ label: "Sports", words: ["sport", "workout", "energetic"] },
	{ label: "Travel & vlog", words: ["travel", "vlog", "lifestyle"] },
	{ label: "Acoustic", words: ["acoustic", "folk", "guitar"] },
	{ label: "Suspense", words: ["horror", "suspense", "dark", "mysterious"] },
	{ label: "Holiday", words: ["holiday", "christmas"] },
	{ label: "Latin & world", words: ["latin", "world", "bossa", "salsa", "tango"] },
	{ label: "Jazz & retro", words: ["jazz", "retro", "swing", "blues", "funk"] },
	{ label: "Rock & reggae", words: ["rock", "reggae", "punk"] },
];
/** One row of the library list (a SoundRow is 39 px): the list draws only the rows in view (react-window). */
const ROW_PX = 40;
const matchesPurpose = (item: LibraryItem, purpose: Purpose) => {
	const hay = `${item.name} ${item.cat} ${item.tags.join(" ")}`.toLowerCase();
	return purpose.words.some((w) => hay.includes(w));
};
const toEntry = (item: LibraryItem): LibraryEntry & { remote?: boolean; cloud?: boolean; peaks?: string; artist?: string; license?: string; gain?: number } => ({
	id: item.id,
	kind: item.kind,
	name: item.name,
	cat: item.cat,
	dur: item.dur,
	url: libraryFileUrl(item.id),
	remote: item.remote,
	cloud: item.cloud,
	peaks: item.peaks,
	artist: item.artist,
	license: item.license,
	gain: item.gain,
});

/** A catalog file not on this Mac yet starts downloading now (the clip is already placed; it fills in when ready). */
const startDownload = (id: string, hover = false) =>
	void fetch("/api/library/fetch", { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify({ id, hover }) })
		.then(() => kickDownloads())
		.catch(() => {});

function readTab(): Tab {
	try {
		const v = localStorage.getItem(TAB_KEY);
		return v === "music" || v === "mine" ? v : "sfx";
	} catch {
		return "sfx";
	}
}

export function SoundsPanel({ section }: { section?: Tab } = {}) {
	const [own, setTabState] = useState<Tab>("sfx");
	const tab = section ?? own;
	useEffect(() => setTabState(readTab()), []);
	useEffect(() => () => preview.stop(), []);
	const setTab = (next: Tab) => {
		setTabState(next);
		try {
			localStorage.setItem(TAB_KEY, next);
		} catch {}
	};

	return (
		<div className="flex h-full flex-col">
			{!section && <PanelHeader
				tabs={
					<Segmented
						aria-label="Audio sections"
						value={tab}
						onValueChange={setTab}
						items={AUDIO_SECTIONS}
						itemProps={(key) => ({ "data-audio-tab": key })}
					/>
				}
			/>}
			<div className="min-h-0 flex-1">
				{tab === "mine" ? (
					<MineList />
				) : (
					<LibraryList key={tab} kind={tab} />
				)}
			</div>
		</div>
	);
}

let prefetchAsked = false;

function useLibraryIndex() {
	const [index, setIndex] = useState<LibraryIndex | null>(cachedIndex);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		const stopInvalidation = onLibraryAvailabilityInvalidated(() => {
			cachedIndex = null;
		});
		// First time the Audio tab opens: the 20 most used files come down in the background
		// (unless the user deliberately cleared downloaded media — DATA-12).
		if (!prefetchAsked && !isAutoPrefetchSuppressed()) {
			prefetchAsked = true;
			void fetch("/api/library/prefetch", { method: "POST", headers: { "X-Studio": "1" } }).catch(() => {});
		}
		if (cachedIndex) return stopInvalidation;
		let active = true;
		fetch("/api/library/index")
			.then((r) => r.json())
			.then((data) => {
				if (!active) return;
				if (data?.error) setError(data.error);
				else {
					cachedIndex = data;
					setIndex(data);
				}
			})
			.catch(() => {
				if (active) setError("The sound library is unavailable. Restart the app.");
			});
		return () => {
			active = false;
			stopInvalidation();
		};
	}, []);
	return { index, error };
}

function useAddAtPlayhead() {
	const editor = useEditor();
	return (entry: LibraryEntry & { gain?: number }) => {
		const target = useMissingLibrary.getState().replacing;
		if (target) {
			// «Replace» on a clip whose sound is gone: this one takes its place (same start, at most its length; one ⌘Z).
			const tracks = editor.scenes.getActiveScene().tracks;
			const lanes = [tracks.main, ...tracks.overlay, ...(tracks.audio ?? [])] as Array<{ elements: readonly TimelineElement[] }>;
			const el = lanes.flatMap((t) => [...t.elements]).find((e) => e.id === target.elementId);
			useMissingLibrary.getState().startReplace(null);
			if (el) {
				const full = mediaTimeFromSeconds({ seconds: entry.dur > 0 ? entry.dur : 3 });
				const duration = Math.min(el.duration, full) as typeof full;
				editor.timeline.updateElements({ updates: [{ trackId: target.trackId, elementId: target.elementId, patch: { sourceUrl: entry.url, name: entry.name, trimStart: 0 as typeof full, duration, trimEnd: (full - duration) as typeof full } }] });
				startDownload(entry.id);
				rememberRecent(entry);
				return;
			}
		}
		editor.timeline.insertElement({
			element: buildLibraryClip({
				entry,
				startTime: editor.playback.getCurrentTime(),
				tracks: editor.scenes.getActiveScene().tracks,
			}),
			placement: { mode: "auto" },
		});
		startDownload(entry.id);
		rememberRecent(entry);
	};
}

/** The list's search: × and Escape clear it (as in Effects, Text and Stickers). */
function SearchField({ placeholder, query, onQuery }: { placeholder: string; query: string; onQuery: (query: string) => void }) {
	const t = useT();
	return (
		<div className="relative">
			<Input
				size="sm"
				placeholder={placeholder}
				value={query}
				onChange={(e) => onQuery(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape" && query) {
						e.stopPropagation();
						onQuery("");
					}
				}}
				className="pr-7"
			/>
			{query && (
				<button
					type="button"
					aria-label={t("Clear search")}
					onClick={() => onQuery("")}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-[var(--ring)] absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full outline-none focus-visible:ring-2"
				>
					<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
				</button>
			)}
		</div>
	);
}

function LibraryList({ kind }: { kind: "sfx" | "music" }) {
	const t = useT();
	const { index, error } = useLibraryIndex();
	const [query, setQuery] = useState("");
	const [purpose, setPurpose] = useState<Purpose | null>(null);
	const add = useAddAtPlayhead();
	const searchKind = kind === "sfx" ? "sound" : "music";
	const { pick } = useSearchSource(searchKind);
	const [offline, setOffline] = useState(false);
	useEffect(() => {
		if (!DEMO) return;
		const update = () => setOffline(!navigator.onLine);
		update();
		window.addEventListener("online", update);
		window.addEventListener("offline", update);
		return () => {
			window.removeEventListener("online", update);
			window.removeEventListener("offline", update);
		};
	}, []);
	const web = !offline && query.trim().length >= 2 && pick !== "library";
	const libraryShown = pick !== "web" || !web;
	const replacing = useMissingLibrary((s) => (s.replacing?.kind === kind ? s.replacing : null));
	useEffect(() => {
		if (!replacing) return;
		setQuery(replacing.name);
		setPurpose(null);
	}, [replacing]);
	const items = useMemo(() => (index?.items ?? []).filter((item) =>
		item.kind === kind && (!offline || new URL(libraryFileUrl(item.id), document.baseURI).origin === location.origin)
	), [index, kind, offline]);
	// Only the filters that find something in this library (an empty one is clutter).
	const main = useMemo(() => (kind === "sfx" ? SFX_PURPOSES : MUSIC_PURPOSES).filter((p) => items.some((i) => matchesPurpose(i, p))), [kind, items]);
	const more = useMemo(() => (kind === "sfx" ? SFX_MORE : MUSIC_MORE).filter((p) => items.some((i) => matchesPurpose(i, p))), [kind, items]);
	const matched = useMemo(() => {
		const pool = purpose ? items.filter((item) => matchesPurpose(item, purpose)) : items;
		const fields = (item: LibraryItem) => [item.name, item.cat, ...item.tags];
		const found = smartFilter({ items: pool, query, fields });
		// Typo-only matches ("cash" → "crash") are noise when real matches exist.
		const words = query.trim().split(/\s+/).filter(Boolean).length;
		if (words === 0) return found;
		const strong = found.filter((item) => smartScore({ query, fields: fields(item) }) >= 0.7 * words);
		return strong.length > 0 ? strong : found;
	}, [items, purpose, query]);
	const shown = useMemo(() => matched.map(toEntry), [matched]);
	const filtered = !!purpose || !!query.trim();

	if (error) return <p className="text-destructive p-3 text-sm">{error}</p>;
	if (!index) {
		return (
			<div className="text-muted-foreground flex items-center gap-2 p-3 text-sm">
				<Spinner className="size-3.5" /> {t("Loading library…")}
			</div>
		);
	}
	return (
		<div className="flex h-full flex-col gap-2 p-2">
			<SearchField placeholder={t(kind === "sfx" ? "Search: whoosh, impact, click, pop…" : "Search: upbeat, lo-fi, piano…")} query={query} onQuery={setQuery} />
			{replacing && (
				<div className="border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] flex items-center gap-2 rounded-md border px-2 py-1 text-[11px]" data-library-replacing={replacing.elementId}>
					<span className="min-w-0 flex-1 truncate">{t("Replacing «{name}» — double-click a sound", { name: replacing.name })}</span>
					<button type="button" className="text-muted-foreground hover:text-foreground focus-visible:ring-[var(--ring)] shrink-0 rounded-sm px-1 outline-none focus-visible:ring-2" onClick={() => useMissingLibrary.getState().startReplace(null)}>
						{t("Cancel")}
					</button>
				</div>
			)}
			{query.trim().length >= 2 && <SourceSwitch kinds={[searchKind]} audio />}
			<PurposeChips main={main} more={more} purpose={purpose} onPick={setPurpose} />
			{!libraryShown ? null : shown.length === 0 ? (
				<div className={cn("text-muted-foreground flex min-h-0 flex-col items-center justify-center rounded-lg border border-[var(--gz-divider)] bg-[var(--gz-s2)]/70 px-3 py-6 text-center text-xs", !web && "flex-1")} data-library-empty>
					{t("Nothing found")}
				</div>
			) : (
				<List
					className="scrollbar-hidden min-h-0 flex-1"
					data-library-list={kind}
					data-library-count={shown.length}
					rowCount={shown.length}
					rowHeight={ROW_PX}
					overscanCount={8}
					rowComponent={LibraryRow}
					rowProps={{ rows: shown, onAdd: add }}
					onRowsRendered={({ startIndex, stopIndex }) => prefetchInView(shown.slice(startIndex, stopIndex + 1).flatMap((e) => (e.remote || e.cloud ? [e.id] : [])))}
				/>
			)}
			{web && <WebAudioRows kind={searchKind} query={query} pick={pick} grow={!libraryShown || shown.length === 0} />}
			<p className="text-muted-foreground text-[10px] tabular-nums">
				{filtered ? `${matched.length} of ${items.length}` : items.length} {kind === "sfx" ? "sounds" : "tracks"}
			</p>
		</div>
	);
}

function MineList() {
	const t = useT();
	const user = useLibraryUserState();
	const { index } = useLibraryIndex();
	const [query, setQuery] = useState("");
	const add = useAddAtPlayhead();
	// a saved row is remembered by id and name: its author, wave, licence and level come from the library as it is now
	const byId = useMemo(() => new Map((index?.items ?? []).map((item) => [item.id, toEntry(item)])), [index]);
	const filter = (list: LibraryEntry[]) =>
		smartFilter({ items: list, query, fields: (e) => [e.name, e.cat] }).map((entry) => ({ ...byId.get(entry.id), ...entry }));
	const favourites = filter(user.favourites);
	const favIds = new Set(user.favourites.map((f) => f.id));
	const recent = filter(user.recent.filter((r) => !favIds.has(r.id)));
	const empty = user.favourites.length === 0 && user.recent.length === 0;

	return (
		<div className="flex h-full flex-col gap-2 p-2">
			{!empty && (
				<SearchField placeholder={t("Search saved sounds")} query={query} onQuery={setQuery} />
			)}
			<div className="scrollbar-hidden -mx-2 min-h-0 flex-1 overflow-y-auto px-2">
				{empty && (
					<div
						data-sounds-mine-empty=""
						className="border-[var(--gz-divider)] bg-[var(--gz-s2)] mx-auto my-6 flex max-w-64 flex-col items-center gap-2 rounded-xl border px-4 py-6 text-center"
					>
						<span className="bg-[var(--gz-accent-soft)] text-primary grid size-9 place-items-center rounded-full border border-[var(--gz-accent-border)]" aria-hidden="true">
							<HugeiconsIcon icon={StarIcon} className="size-4" />
						</span>
						<p className="text-foreground text-xs font-medium">
							{t("No saved sounds yet")}
						</p>
						<p className="text-muted-foreground text-[11px] leading-relaxed">
							{t("Star any track or add a sound to the timeline to see it here")}
						</p>
					</div>
				)}
				{favourites.length > 0 && <ListHeading>{t("Favourites")}</ListHeading>}
				{favourites.map((entry) => (
					<SoundRow key={`f:${entry.id}`} entry={entry} onAdd={add} />
				))}
				{recent.length > 0 && <ListHeading>{t("Recent")}</ListHeading>}
				{recent.map((entry) => (
					<SoundRow key={`r:${entry.id}`} entry={entry} onAdd={add} />
				))}
			</div>
		</div>
	);
}

function ListHeading({ children }: { children: string }) {
	return <div className="text-muted-foreground px-1.5 pt-2 pb-1 text-[11px]">{children}</div>;
}

const dragGhost = (() => {
	let el: HTMLDivElement | null = null;
	return (name: string) => {
		if (!el) {
			el = document.createElement("div");
			el.style.cssText =
				"position:fixed;top:-100px;left:-1000px;padding:4px 8px;border-radius:6px;font:12px system-ui;color:#fff;background:#2563ebcc;max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none";
			document.body.appendChild(el);
		}
		el.textContent = `♪ ${name}`;
		return el;
	};
})();

type ShownEntry = ReturnType<typeof toEntry>;

/** Around the ▶ of a row whose file is coming down (0…1). */
function ProgressRing({ value }: { value: number }) {
	const r = 12;
	const c = 2 * Math.PI * r;
	return (
		<svg className="text-primary pointer-events-none absolute inset-0 -rotate-90" viewBox="0 0 28 28" aria-hidden data-download-ring={Math.round(value * 100)}>
			<circle cx="14" cy="14" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2" />
			<circle cx="14" cy="14" r={r} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, value))} strokeLinecap="round" />
		</svg>
	);
}

function LibraryRow({ index, style, ariaAttributes, rows, onAdd }: RowComponentProps<{ rows: ShownEntry[]; onAdd: (entry: LibraryEntry) => void }>) {
	const t = useT();
	return (
		<div style={style} {...ariaAttributes}>
			<SoundRow entry={rows[index]} onAdd={onAdd} />
		</div>
	);
}

function SoundRow({ entry, onAdd }: { entry: LibraryEntry & { remote?: boolean; cloud?: boolean; peaks?: string; artist?: string; license?: string; gain?: number }; onAdd: (entry: LibraryEntry) => void }) {
	const t = useT();
	const { remote, cloud, peaks } = entry;
	const progress = usePreviewProgress(entry.id);
	const editor = useEditor();
	const user = useLibraryUserState();
	const playingId = usePreviewId();
	const ghost = useRef<HTMLDivElement | null>(null);
	const fav = isFavourite(user, entry.id);
	const playing = playingId === entry.id;
	const isCloud = !!remote || !!cloud;
	const download = useRowDownload(entry.id, isCloud, !!cloud && !remote);
	const inCloud = isCloud && !download.cached;
	// every row has its wave strip at once; the bars of a row whose catalog has none come once its file is on this Mac
	const wave = useRowPeaks(entry.id, peaks, !inCloud);
	// The pointer resting on a row (~150 ms) brings its file first.
	const hover = useRef<ReturnType<typeof setTimeout> | null>(null);
	const hoverRequested = useRef(false);
	useEffect(() => {
		if (!inCloud || download.progress !== null) hoverRequested.current = false;
	}, [inCloud, download.progress]);
	useEffect(() => () => {
		if (hover.current) clearTimeout(hover.current);
	}, []);
	const onEnter = () => {
		if (!inCloud || download.progress !== null || download.offline || hoverRequested.current) return;
		if (hover.current) clearTimeout(hover.current);
		hover.current = setTimeout(() => {
			hover.current = null;
			if (hoverRequested.current) return;
			hoverRequested.current = true;
			startDownload(entry.id, true);
		}, 150);
	};
	const onLeave = () => {
		if (hover.current) clearTimeout(hover.current);
		hover.current = null;
	};

	const onDragStart = (event: DragEvent<HTMLDivElement>) => {
		const dragData: LibraryAudioDragData = {
			type: "library-audio",
			id: entry.id,
			name: entry.name,
			url: entry.url,
			kind: entry.kind,
			dur: entry.dur,
			cat: entry.cat,
			gain: entry.gain,
		};
		editor.timeline.dragSource.begin({ dataTransfer: event.dataTransfer, dragData });
		ghost.current = dragGhost(entry.name);
		event.dataTransfer.setDragImage(ghost.current, 12, 12);
	};

	return (
		<SoundRowView
			attrs={{ "data-library-id": entry.id }}
			onMouseEnter={onEnter}
			onMouseLeave={onLeave}
			onDragStart={onDragStart}
			onDragEnd={() => editor.timeline.dragSource.end()}
			onAdd={() => onAdd(entry)}
			title={t("Double-click to add at the playhead, or drag to the timeline")}
			playing={playing}
			playLabel={t(playing ? "Stop" : "Preview")}
			onPlay={() => {
				preview.toggle(entry);
				if (inCloud) kickDownloads();
			}}
			playExtra={download.progress !== null && <ProgressRing value={download.progress} />}
			// a song's name, artist and licence are content, not interface text (data-no-translate: the Russian scan skips them)
			name={entry.name}
			subTitle={entry.license}
			sub={
				<>
					<span className="shrink-0 tabular-nums" data-sound-duration>{formatSoundDuration(entry.dur, t)}</span>
					{entry.artist && <span className="truncate" data-library-artist data-no-translate>· {entry.artist}</span>}
					{inCloud && download.offline && <HugeiconsIcon icon={CloudDownloadIcon} className="size-3 shrink-0" aria-label="Not on this Mac — downloads when the internet is back" />}
				</>
			}
			// A click on the wave listens from there, a drag along it scrubs (the user's wish: the middle of a song, before it goes on the timeline).
			peaks={wave}
			progress={progress}
			onSeek={(fraction) => {
				const starts = preview.id !== entry.id;
				preview.seek(entry, fraction);
				if (inCloud && starts) kickDownloads();
			}}
			actions={
				<>
					{/* CapCut's «+» on the row, shown on hover: adds at the playhead, as the double-click and the drag do */}
					<SoundRowAdd label={t("Add at the playhead")} onAdd={() => onAdd(entry)} icon={<HugeiconsIcon icon={Add01Icon} className="size-3" strokeWidth={3} />} />
					<button
						type="button"
						className={cn(
							"focus-visible:ring-[var(--ring)] grid size-6 shrink-0 place-items-center rounded-md outline-none transition-opacity focus-visible:ring-2",
							fav ? "text-amber-400 opacity-100" : "text-muted-foreground hover:text-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 group-data-[playing=true]:opacity-100 focus-visible:opacity-100",
						)}
						onClick={() => toggleFavourite(entry)}
						onDoubleClick={stopTileDoubleClick}
						aria-label={t(fav ? "Remove from favourites" : "Add to favourites")}
						aria-pressed={fav}
					>
						<HugeiconsIcon icon={StarIcon} className="size-3.5" fill={fav ? "currentColor" : "none"} />
					</button>
				</>
			}
		/>
	);
}

/**
 * One row of purpose chips that never clips: chips that do not fit the panel width move
 * into «More ▾» (widths re-measure on resize, language changes, and active overflow label changes).
 */
export function PurposeChips({
	main,
	more,
	purpose,
	onPick,
}: {
	main: Purpose[];
	more: Purpose[];
	purpose: Purpose | null;
	onPick: (p: Purpose | null) => void;
}) {
	const t = useT();
	const langCode = useLang((s) => s.code);
	const langRev = useLang((s) => s.rev);
	const rowRef = useRef<HTMLDivElement | null>(null);
	const chipRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const moreRef = useRef<HTMLButtonElement | null>(null);
	const widths = useRef<number[]>([]);
	const [fit, setFit] = useState(main.length + 1);
	const chips = [null, ...main];
	const overflow = main.slice(Math.max(0, fit - 1));
	const menu = [...overflow, ...more];
	const menuActive = !!purpose && menu.includes(purpose);
	const moreLabel = menuActive ? t(purpose?.label ?? "") : t("More");

	// biome-ignore lint/correctness/useExhaustiveDependencies: chips derive from main; langCode/langRev/moreLabel re-measure after localized text commits
	useLayoutEffect(() => {
		const row = rowRef.current;
		if (!row) return;
		widths.current = [];
		const GAP = 4;
		const measureWidth = (el: HTMLElement | null) => {
			if (!el) return 0;
			const rectW = el.getBoundingClientRect().width;
			return Math.ceil(rectW > 0 ? rectW : el.offsetWidth);
		};
		const measure = () => {
			if (row.clientWidth <= 0) return;
			chips.forEach((_, i) => {
				const w = measureWidth(chipRefs.current[i]);
				if (w > 0) widths.current[i] = w;
			});
			const moreW = measureWidth(moreRef.current) || 60;
			const room = row.clientWidth - moreW - GAP;
			let used = 0;
			let count = 0;
			for (let i = 0; i < chips.length; i++) {
				const w = (widths.current[i] ?? 60) + (i > 0 ? GAP : 0);
				if (used + w > room) break;
				used += w;
				count++;
			}
			setFit(Math.max(1, count));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(row);
		return () => ro.disconnect();
	}, [main, langCode, langRev, moreLabel]);

	return (
		<div ref={rowRef} data-purpose-chips="" className="relative flex shrink-0 items-center gap-1 overflow-hidden">
			{chips.map((p, i) => (
				<button
					key={p?.label ?? "all"}
					ref={(el) => {
						chipRefs.current[i] = el;
					}}
					type="button"
					aria-pressed={purpose === p}
					className={cn(chipClass(purpose === p), "focus-visible:ring-[var(--ring)] outline-none focus-visible:ring-2", i >= fit && "pointer-events-none invisible absolute left-0")}
					aria-hidden={i >= fit}
					tabIndex={i >= fit ? -1 : 0}
					onClick={() => onPick(p)}
				>
					{t(p?.label ?? "All")}
				</button>
			))}
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button ref={moreRef} type="button" className={cn(chipClass(menuActive), "focus-visible:ring-[var(--ring)] flex items-center gap-0.5 outline-none focus-visible:ring-2")}>
						{moreLabel} <HugeiconsIcon icon={ArrowDown01Icon} className="size-3" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					{menu.map((p) => (
						<DropdownMenuItem key={p.label} onSelect={() => onPick(p)}>
							{t(p.label)}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}

"use client";

// Music and sounds from the free web (Openverse: Jamendo, ccMixter, Freesound, Wikimedia) under the library's rows in
// the Music and Sounds lists, by the source switch (principle 1). Each row says its site and has the same wave strip as
// a library row: ▶ listens, a click on the wave listens from there, a drag along it scrubs; a double-click or + downloads
// it into Media (with its credit) and puts it at the playhead. A row plays through the library's own preview
// (sounds/preview.ts), so only one sound is ever heard. Its real bars are read from the file the first time it is
// listened to (nothing is downloaded just to draw a wave) and kept for the next search.
import { Add01Icon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { stopTileDoubleClick, tileActivation } from "@/components/editor/panels/assets/tile-activation";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { jobCenter } from "@/jobs/store";
import { barsOf } from "@/library/bars";
import { peaksNow, rememberPeaks, useRowPeaks } from "@/library/peaks";
import { processMediaAssets } from "@/media/processing";
import { registerAudioPreview } from "@/preview/audio-focus";
import { preview, usePreviewId, usePreviewProgress } from "@/sounds/preview";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { generateUUID } from "@/utils/id";
import { cn } from "@/utils/ui";
import { mediaTimeFromSeconds } from "@/wasm";
import { WaveStrip } from "./wave-strip";

interface WebAudioItem {
	id: string;
	source: string;
	title: string;
	author: string;
	license: string;
	sourceUrl: string;
	url: string;
	seconds: number;
}

const SITE: Record<string, string> = { jamendo: "Jamendo", ccmixter: "ccMixter", freesound: "Freesound", wikimedia_audio: "Wikimedia" };
const fileUrl = (url: string) => `/api/images/audio-file?u=${encodeURIComponent(url)}`;
const fmt = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);

/** The files of the rows listened to lately: one download serves ▶, every jump along the wave and «+». */
const FILES_KEPT = 8;
/** A bigger file still plays; its wave is not read (the page would hold the whole decoded sound for a moment). */
const WAVE_MAX_BYTES = 25 * 1024 * 1024;
const files = new Map<string, Promise<{ blob: Blob; url: string }>>();

/** The row's real bars, read from its file (8 kHz mono, as the library's own). */
async function readWave(id: string, blob: Blob) {
	if (peaksNow(id) || blob.size > WAVE_MAX_BYTES || typeof OfflineAudioContext === "undefined") return;
	try {
		const bytes = await blob.arrayBuffer();
		let context: OfflineAudioContext;
		try {
			context = new OfflineAudioContext(1, 1, 8000);
		} catch {
			context = new OfflineAudioContext(1, 1, 44100);
		}
		const sound = await context.decodeAudioData(bytes);
		const mono = new Float32Array(sound.length);
		for (let c = 0; c < sound.numberOfChannels; c++) {
			const data = sound.getChannelData(c);
			for (let i = 0; i < data.length; i++) mono[i] += data[i] / sound.numberOfChannels;
		}
		if (mono.length) rememberPeaks(id, barsOf(mono), true);
	} catch {
		// a file the browser cannot decode keeps the placeholder strip; it still plays if the player can
	}
}

function fileOf(item: WebAudioItem): Promise<{ blob: Blob; url: string }> {
	const kept = files.get(item.id);
	if (kept) {
		files.delete(item.id);
		files.set(item.id, kept);
		return kept;
	}
	const job = (async () => {
		const res = await fetch(fileUrl(item.url));
		if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "The sound didn't download.");
		const blob = await res.blob();
		void readWave(item.id, blob);
		return { blob, url: URL.createObjectURL(blob) };
	})();
	files.set(item.id, job);
	job.catch(() => {
		if (files.get(item.id) === job) files.delete(item.id);
	});
	for (const [id, old] of files) {
		if (files.size <= FILES_KEPT) break;
		if (id === item.id || id === preview.id) continue;
		files.delete(id);
		void old.then((f) => URL.revokeObjectURL(f.url)).catch(() => {});
	}
	return job;
}

/** The row asked for whose file is still coming, and the point of it to start at. */
let wanted: { id: string; at: number } | null = null;
const wantedListeners = new Set<() => void>();
function want(next: typeof wanted) {
	wanted = next;
	for (const fn of wantedListeners) fn();
}
const subscribeWanted = (fn: () => void) => {
	wantedListeners.add(fn);
	return () => wantedListeners.delete(fn);
};
// Another sound started, or the timeline: the row that was still coming stays silent.
preview.listeners.add(() => {
	if (wanted && preview.id && preview.id !== wanted.id) want(null);
});
registerAudioPreview(() => {
	if (wanted) want(null);
});

/** ▶ (`fraction` null: play from the start, or stop) and the wave (a point of the sound, 0…1). */
function listen(item: WebAudioItem, fraction: number | null, pauseTimeline: () => void) {
	if (preview.id === item.id) {
		if (fraction === null) preview.stop();
		else preview.seek({ id: item.id, url: preview.audio?.src ?? "", dur: item.seconds }, fraction);
		return;
	}
	if (wanted?.id === item.id) {
		if (fraction === null) want(null);
		else wanted.at = fraction;
		return;
	}
	// one sound at a time, from the press on (the file may take a moment)
	preview.stop();
	pauseTimeline();
	const mine = { id: item.id, at: fraction ?? 0 };
	want(mine);
	fileOf(item).then(
		(file) => {
			if (wanted !== mine) return;
			want(null);
			preview.seek({ id: item.id, url: file.url, dur: item.seconds }, mine.at);
		},
		() => {
			if (wanted === mine) want(null);
		},
	);
}

export function WebAudioRows({ kind, query, pick, grow }: { kind: "music" | "sound"; query: string; pick: string; grow: boolean }) {
	const t = useT();
	const editor = useEditor();
	const q = query.trim();
	const [items, setItems] = useState<WebAudioItem[] | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const req = useRef(0);
	const shown = useRef<WebAudioItem[]>([]);
	shown.current = items ?? [];

	// Leaving the list stops a row of it that plays or is coming (a library row playing is not this block's to stop).
	useEffect(
		() => () => {
			if (wanted && shown.current.some((i) => i.id === wanted?.id)) want(null);
			if (preview.id && shown.current.some((i) => i.id === preview.id)) preview.stop();
		},
		[],
	);

	useEffect(() => {
		if (q.length < 2 || pick === "library") {
			setItems(null);
			setError(null);
			return;
		}
		const id = ++req.current;
		setLoading(true);
		const timer = window.setTimeout(async () => {
			try {
				const res = await fetch(`/api/images/audio?q=${encodeURIComponent(q)}&kind=${kind}&source=${pick}`);
				const data = (await res.json()) as { items?: WebAudioItem[]; error?: string };
				if (id !== req.current) return;
				setItems(data.items ?? []);
				setError(res.ok ? null : (data.error ?? null));
			} catch {
				if (id === req.current) setError(t("The free music search can't be reached: check the internet connection."));
			} finally {
				if (id === req.current) setLoading(false);
			}
		}, 600);
		return () => window.clearTimeout(timer);
	}, [q, kind, pick, t]);

	const pauseTimeline = () => {
		try {
			const playback = editor.playback;
			if (playback.getIsPlaying()) playback.pause();
		} catch {}
	};

	const add = async (item: WebAudioItem, assetId = generateUUID()) => {
		const project = editor.project.getActiveOrNull();
		if (!project) return;
		const projectId = project.metadata.id;
		const at = editor.playback.getCurrentTime();
		const site = SITE[item.source] ?? item.source;
		const jobId = jobCenter.start({ id: `web-audio:${assetId}`, kind: "other", title: item.title, tab: "media", progress: 0 });
		try {
			// the file it was listened from, if it was (one download for ▶ and «+»)
			const { blob } = await fileOf(item);
			const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("wav") ? "wav" : blob.type.includes("flac") ? "flac" : "mp3";
			const name = `${item.title.slice(0, 60).replace(/[/\\:]/g, " ")}.${ext}`;
			const [processed] = await processMediaAssets({ files: [new File([blob], name, { type: blob.type || "audio/mpeg" })] });
			if (!processed) throw new Error("The editor couldn't read this sound.");
			const asset = await editor.media.addMediaAsset({ projectId, asset: { ...processed, id: assetId, origin: "source", attribution: { title: item.title, author: item.author, license: item.license, sourceUrl: item.sourceUrl } } });
			if (!asset) throw new Error("Not enough editor storage space — free some disk space and retry.");
			if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
				editor.timeline.insertElement({
					element: buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, duration: mediaTimeFromSeconds({ seconds: asset.duration ?? item.seconds ?? 3 }), startTime: at }),
					placement: { mode: "auto" },
				});
			}
			jobCenter.finish(jobId, `${item.title} — ${item.author} · ${item.license} · ${site}`);
		} catch (e) {
			jobCenter.fail(jobId, e instanceof Error && e.message ? e.message : "The sound didn't download.");
			jobCenter.update(jobId, { retry: () => { jobCenter.remove(jobId); void add(item, assetId); } });
		}
	};

	if (q.length < 2 || pick === "library") return null;
	return (
		<div className={cn("flex min-h-0 flex-col gap-1", grow ? "flex-1" : "max-h-[45%] shrink-0")} data-web-audio={kind}>
			<h4 className="text-muted-foreground text-[11px] font-medium">{kind === "music" ? t("Music from the web") : t("Sounds from the web")}</h4>
			{error && <p className="text-destructive text-xs">{error}</p>}
			{loading && !items?.length && (
				<div className="text-muted-foreground flex items-center gap-2 text-xs">
					<Spinner className="size-3.5" /> {t("Searching…")}
				</div>
			)}
			{!loading && !error && items?.length === 0 && <p className="text-muted-foreground text-xs">{t("Nothing found")}</p>}
			<div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto">
				{items?.map((item) => (
					<WebRow key={item.id} item={item} onAdd={(it) => void add(it)} onListen={(it, fraction) => listen(it, fraction, pauseTimeline)} />
				))}
			</div>
		</div>
	);
}

/** One found sound: the library row's layout (▶, name and author, the wave strip, length, +). */
function WebRow({ item, onAdd, onListen }: { item: WebAudioItem; onAdd: (item: WebAudioItem) => void; onListen: (item: WebAudioItem, fraction: number | null) => void }) {
	const playingId = usePreviewId();
	const waitingFor = useSyncExternalStore(
		subscribeWanted,
		() => wanted?.id ?? null,
		() => null,
	);
	const progress = usePreviewProgress(item.id);
	// kept from an earlier listen, else the placeholder until it is listened to
	const wave = useRowPeaks(item.id, undefined, true);
	const playing = playingId === item.id;
	const waiting = waitingFor === item.id;
	const site = SITE[item.source] ?? item.source;
	return (
		<div
			className="hover:bg-accent/60 group flex h-[39px] items-center gap-2 rounded-md px-1.5"
			title="Double-click to add at the playhead"
			data-web-audio-row={item.id}
			{...tileActivation(() => onAdd(item))}
		>
			<button
				type="button"
				aria-label={playing || waiting ? "Pause" : "Play"}
				className="bg-accent grid size-6 shrink-0 place-items-center rounded-full"
				onClick={(e) => {
					e.stopPropagation();
					onListen(item, null);
				}}
				onDoubleClick={stopTileDoubleClick}
			>
				{waiting ? <Spinner className="size-3" /> : <HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3" />}
			</button>
			{/* a found sound's name, author and licence are content, not interface text (the Russian scan skips them) */}
			<div className="min-w-[6rem] flex-[1.6] basis-0" title={`${item.title} — ${item.author} · ${item.license}`} data-no-translate>
				<div className="truncate text-xs">{item.title}</div>
				<div className="text-muted-foreground truncate text-[10px]">
					{item.author} · <span data-source-mark={site}>{site}</span>
				</div>
			</div>
			<WaveStrip peaks={wave} progress={waiting ? (wanted?.at ?? 0) : progress} playing={playing} onSeek={(fraction) => onListen(item, fraction)} onAdd={() => onAdd(item)} />
			{item.seconds > 0 && <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">{fmt(item.seconds)}</span>}
			<button
				type="button"
				aria-label="Add"
				className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md opacity-0 group-hover:opacity-100"
				onClick={(e) => {
					e.stopPropagation();
					onAdd(item);
				}}
				onDoubleClick={stopTileDoubleClick}
			>
				<HugeiconsIcon icon={Add01Icon} className="size-3.5" />
			</button>
		</div>
	);
}

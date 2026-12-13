"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { requestTileWaveform } from "./tile-waveforms";
import type { MediaAsset } from "@/media/types";
import { useSourceMarks, type SourceMarks } from "@/media/source-marks";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { waveformCache } from "@/services/waveform-cache/service";
import { createSourceRangeDragController, type SourceRangeDragController } from "./source-controller";
import { clearSkim, setSkim, useSourceStore } from "./source-store";

/** A playable URL for a media item (its own blob URL, else one allocated & revoked strictly inside useEffect for React 19 StrictMode safety). */
export function useAssetUrl(asset: MediaAsset | null | undefined): string | null {
	const [made, setMade] = useState<{ file: File; url: string } | null>(null);
	const externalUrl = asset?.url ?? null;
	const file = asset?.file ?? null;
	useEffect(() => {
		if (externalUrl || !file) {
			setMade(null);
			return;
		}
		const next = URL.createObjectURL(file);
		setMade({ file, url: next });
		return () => URL.revokeObjectURL(next);
	}, [externalUrl, file]);
	return externalUrl ?? (made && made.file === file ? made.url : null);
}

/** The source monitor gets immediate demand. Only Media tiles use a visibility gate. */
export function useWaveformPeaks(asset: MediaAsset | null | undefined, count: number, tile?: RefObject<Element | null>): number[] | null {
	const [result, setResult] = useState<{ id: string; file: File; count: number; peaks: number[] } | null>(null);
	const id = asset?.id;
	const file = asset?.type === "image" ? undefined : asset?.file;
	useEffect(() => {
		if (!id || !file) return;
		let cancelled = false;
		const target = tile?.current;
		let timeout: number | undefined;
		const load = async () => {
			// A long decode can finish later. Stop the decorative loading indicator
			// without interrupting a cache request shared with the timeline.
			timeout = window.setTimeout(() => {
				if (!cancelled) setResult({ id, file, count, peaks: [] });
			}, 30_000);
			target?.setAttribute("data-reading", "");
			try {
				const summary = await waveformCache.getSourceSummary({
					sourceKey: buildWaveformSourceKey({ kind: "media", id }),
					sourceFile: file,
				});
				if (cancelled) return;
				const amps = summary.amplitudes;
				const out: number[] = [];
				let max = 0;
				for (let i = 0; i < count; i++) {
					const a = Math.floor((i * amps.length) / count);
					const b = Math.max(a + 1, Math.floor(((i + 1) * amps.length) / count));
					let peak = 0;
					for (let j = a; j < b && j < amps.length; j++) peak = Math.max(peak, amps[j] ?? 0);
					out.push(peak);
					max = Math.max(max, peak);
				}
				setResult({ id, file, count, peaks: out.map((v) => (max > 0 ? v / max : 0)) });
			} catch {
				if (!cancelled) setResult({ id, file, count, peaks: [] });
			} finally {
				window.clearTimeout(timeout);
				if (!cancelled) target?.removeAttribute("data-reading");
			}
		};
		const remove = target ? requestTileWaveform(target, load) : undefined;
		if (!remove) void load();
		return () => {
			cancelled = true;
			window.clearTimeout(timeout);
			target?.removeAttribute("data-reading");
			remove?.();
		};
	}, [id, file, count, tile]);
	if (!file) return [];
	return result && result.id === id && result.file === file && result.count === count ? result.peaks : null;
}

export function WaveformBars({ peaks, className }: { peaks: number[] | null; className?: string }) {
	if (!peaks?.length) return null;
	const w = 100 / peaks.length;
	return (
		<svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
			{peaks.map((p, i) => {
				const h = Math.max(2, p * 92);
				// biome-ignore lint/suspicious/noArrayIndexKey: a bar per position of the waveform
				return <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={50 - h / 2} height={h} rx={0.4} fill="currentColor" />;
			})}
		</svg>
	);
}

/**
 * In/Out of a media item as a bar along the bottom of its tile. The marked part slides as a whole by its middle,
 * committing once on release and rolling back cleanly on pointercancel, lost capture, or Escape (EDIT-13).
 */
export function MarksBar({ asset }: { asset: MediaAsset }) {
	const persistedMarks = useSourceMarks((state) => state.marks[asset.id]);
	// Unmarked tiles need neither a drag controller nor a window-level Escape listener.
	if (!persistedMarks || !asset.duration || (persistedMarks.in === undefined && persistedMarks.out === undefined)) return null;
	return <MarkedRange key={asset.id} asset={asset} persistedMarks={persistedMarks} />;
}

function MarkedRange({ asset, persistedMarks }: { asset: MediaAsset; persistedMarks: SourceMarks }) {
	const [previewMarks, setPreviewMarks] = useState<SourceMarks | undefined>(undefined);
	const track = useRef<HTMLDivElement>(null);
	const assetRef = useRef(asset);
	assetRef.current = asset;

	const dragControllerRef = useRef<SourceRangeDragController | null>(null);
	if (!dragControllerRef.current) {
		dragControllerRef.current = createSourceRangeDragController({
			getAsset: () => assetRef.current,
			getDuration: () => assetRef.current.duration ?? 0,
			getTime: () => 0,
			onPreviewMarksChange: setPreviewMarks,
		});
	}

	useEffect(() => {
		const ctrl = dragControllerRef.current;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !ctrl?.isDragging()) return;
			if (ctrl.escape()) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			ctrl?.abort();
		};
	}, []);

	const marks = previewMarks ?? persistedMarks;
	if (!asset.duration) return null;
	const duration = asset.duration;
	const from = Math.max(0, Math.min(duration, marks.in ?? 0));
	const to = Math.max(from, Math.min(duration, marks.out ?? duration));
	const start = from / duration;
	const end = to / duration;

	const getTrackRect = () => {
		const r = track.current?.getBoundingClientRect();
		return { left: r?.left ?? 0, width: Math.max(1, r?.width ?? 1) };
	};

	const slide = (event: React.PointerEvent<HTMLDivElement>) => {
		const ctrl = dragControllerRef.current;
		if (!ctrl) return;
		if (ctrl.isDragging()) {
			event.preventDefault();
			return;
		}
		// the tile under it is draggable and opens the item on a click: this press is the bar's alone
		event.preventDefault();
		event.stopPropagation();
		try {
			event.currentTarget.setPointerCapture(event.pointerId);
		} catch {
			// Synthetic test pointer events may omit browser capture registration.
		}
		ctrl.pointerDown({
			pointerId: event.pointerId,
			clientX: event.clientX,
			barRect: getTrackRect(),
			kind: "move-range",
		});
	};
	const quiet = (event: React.SyntheticEvent) => {
		event.preventDefault();
		event.stopPropagation();
	};
	return (
		<div ref={track} className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/50" data-marks-bar>
			<div
				className="pointer-events-auto absolute inset-y-0 cursor-grab bg-yellow-400 active:cursor-grabbing"
				style={{ left: `${start * 100}%`, width: `${(end - start) * 100}%` }}
				title="Drag to move the marked part"
				data-marks-range
				draggable={false}
				onPointerDown={slide}
				onPointerMove={(event) => {
					dragControllerRef.current?.pointerMove({
						pointerId: event.pointerId,
						clientX: event.clientX,
						barRect: getTrackRect(),
					});
				}}
				onPointerUp={(event) => {
					dragControllerRef.current?.pointerUp({
						pointerId: event.pointerId,
						clientX: event.clientX,
						barRect: getTrackRect(),
					});
				}}
				onPointerCancel={(event) => {
					dragControllerRef.current?.pointerCancel({ pointerId: event.pointerId });
				}}
				onLostPointerCapture={(event) => {
					dragControllerRef.current?.lostPointerCapture({ pointerId: event.pointerId });
				}}
				onMouseDown={quiet}
				onClick={quiet}
				onDragStart={quiet}
			>
				{/* a taller place to grab than the 4-px line */}
				<span className="absolute inset-x-0 -top-2 bottom-0" />
			</div>
			<button
				type="button"
				aria-label="Clear In / Out"
				title="Clear In / Out"
				data-marks-clear
				draggable={false}
				className="pointer-events-auto absolute -top-3.5 hidden size-3.5 -translate-x-1/2 items-center justify-center rounded-full bg-black/70 text-[9px] leading-none text-white group-hover:flex"
				style={{ left: `${Math.min(96, Math.max(4, end * 100))}%` }}
				onPointerDown={quiet}
				onMouseDown={quiet}
				onClick={(event) => {
					quiet(event);
					useSourceMarks.getState().clear({ id: asset.id });
				}}
			>
				×
			</button>
		</div>
	);
}

/** Video tile: moving the pointer across it scrubs through the clip (FCP / Premiere hover scrub). */
export function HoverScrubVideo({ asset }: { asset: MediaAsset }) {
	const [x, setX] = useState<number | null>(null);
	const video = useRef<HTMLVideoElement>(null);
	const pending = useRef<number | null>(null);
	const url = useAssetUrl(x === null ? null : asset);
	const playhead = useSourceStore((state) => (state.assetId === asset.id && asset.duration ? state.time / asset.duration : null));
	useEffect(() => () => clearSkim(asset.id), [asset.id]);

	const seek = (fraction: number) => {
		const v = video.current;
		const d = asset.duration ?? v?.duration ?? 0;
		if (!v || !d) return;
		const t = Math.max(0, Math.min(d - 0.05, fraction * d));
		if (v.seeking) {
			pending.current = t; // only the latest position matters
			return;
		}
		v.currentTime = t;
	};

	return (
		<div
			className="absolute inset-0"
			data-hover-scrub
			onPointerMove={(event) => {
				const r = event.currentTarget.getBoundingClientRect();
				const fraction = Math.max(0, Math.min(1, (event.clientX - r.left) / r.width));
				setX(fraction);
				seek(fraction);
				// one playhead with the source monitor: it goes where the line is, and I / O mark there (source-store.ts)
				const d = asset.duration ?? video.current?.duration ?? 0;
				if (d > 0) setSkim({ assetId: asset.id, seconds: Math.min(Math.max(0, d - 0.05), fraction * d), duration: d, fps: (asset as { fps?: number }).fps });
			}}
			onPointerLeave={() => {
				setX(null);
				pending.current = null;
				clearSkim(asset.id);
			}}
		>
			{/* the pointer away: the source monitor's playhead, when it shows this item — the same line */}
			{x === null && playhead !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${Math.min(1, playhead) * 100}%` }} data-source-playhead />}
			{x !== null && url && (
				<>
					<video
						ref={video}
						src={url}
						muted
						playsInline
						preload="auto"
						className="pointer-events-none absolute inset-0 size-full rounded bg-black object-cover"
						onLoadedMetadata={() => seek(x)}
						onSeeked={(event) => {
							const t = pending.current;
							pending.current = null;
							if (t !== null) event.currentTarget.currentTime = t;
						}}
					/>
					<div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${x * 100}%` }} />
				</>
			)}
		</div>
	);
}

/** Audio tile: the waveform, a hover line, and the source playhead while the source preview plays it. */
export function AudioTileWaveform({ asset }: { asset: MediaAsset }) {
	const tile = useRef<HTMLDivElement>(null);
	const peaks = useWaveformPeaks(asset, 40, tile);
	const [x, setX] = useState<number | null>(null);
	useEffect(() => () => clearSkim(asset.id), [asset.id]);
	const playhead = useSourceStore((state) => (state.assetId === asset.id && asset.duration ? state.time / asset.duration : null));
	return (
		<div
			ref={tile}
			aria-busy={peaks === null}
			className="group/wave text-primary/80 relative flex size-full items-center overflow-hidden rounded border bg-muted/30 px-1"
			onPointerMove={(event) => {
				const r = event.currentTarget.getBoundingClientRect();
				const fraction = Math.max(0, Math.min(1, (event.clientX - r.left) / r.width));
				setX(fraction);
				if (asset.duration) setSkim({ assetId: asset.id, seconds: fraction * asset.duration, duration: asset.duration });
			}}
			onPointerLeave={() => {
				setX(null);
				clearSkim(asset.id);
			}}
		>
			{peaks?.length ? (
				<WaveformBars peaks={peaks} className="h-3/5 w-full" />
			) : (
				<>
					<span className="text-muted-foreground w-full text-center text-xs">Audio</span>
					{peaks === null && (
						<span aria-hidden="true" className="bg-primary/10 absolute inset-x-3 top-[64%] hidden h-0.5 overflow-hidden rounded-full group-data-[reading]/wave:block">
							<span className="gaziyav-progress-wait bg-primary/60 absolute inset-y-0 w-1/3 rounded-full" />
						</span>
					)}
				</>
			)}
			{x !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${x * 100}%` }} />}
			{playhead !== null && (
				<div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white" style={{ left: `${Math.min(1, playhead) * 100}%` }} />
			)}
		</div>
	);
}

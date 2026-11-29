"use client";

import { useMemo, useRef } from "react";
import { BARS, barHeights } from "@/library/bars";
import { cn } from "@/utils/ui";
import { createScrub } from "./wave-scrub";

/** The quiet shape a row shows until its real bars are known: a low even line of bars. */
const PLACEHOLDER = new Array<number>(BARS).fill(0.1);

/** One bar of the wave as a closed shape (2 wide, round ends) in the strip's own units: 3 per bar, 24 high. */
export function barPath(index: number, height: number) {
	const h = Math.max(2, Math.min(1, Math.max(0, height)) * 22);
	const y = 12 - h / 2;
	return `M${index * 3} ${+(y + 1).toFixed(2)}a1 1 0 0 1 2 0v${+(h - 2).toFixed(2)}a1 1 0 0 1-2 0z`;
}

/**
 * A sound's wave as the row's own strip: symmetric bars across the free width of the row, the part already played in
 * the accent colour, a thin playhead line while it plays. Every row has one from the moment it is drawn — `peaks` null
 * draws the quiet placeholder, and the strip works the same. A click plays the sound from that point; the pointer held
 * down and moved along the strip scrubs through it (it never picks the row up: the rest of the row drags to the
 * timeline); a double-click adds the sound like the rest of the row.
 */
export function WaveStrip({ peaks, progress = 0, playing = false, onSeek, onAdd, className }: { peaks: string | null; progress?: number; playing?: boolean; onSeek?: (fraction: number) => void; onAdd?: () => void; className?: string }) {
	const { bars, real } = useMemo(() => {
		const heights = peaks ? barHeights(peaks) : [];
		return { bars: (heights.length ? heights : PLACEHOLDER).map((h, i) => barPath(i, h)), real: heights.length > 0 };
	}, [peaks]);
	const at = Math.max(0, Math.min(1, progress));
	const played = Math.round(bars.length * at);
	// two shapes for the whole wave (played, not played): a list of rows stays light however many are on screen
	const [done, rest] = useMemo(() => [bars.slice(0, played).join(""), bars.slice(played).join("")], [bars, played]);

	// The pointer on the strip (wave-scrub.ts): a press plays from there, a press that moves scrubs.
	const strip = useRef<HTMLDivElement | null>(null);
	const seek = useRef(onSeek);
	seek.current = onSeek;
	const scrubbing = useRef<ReturnType<typeof createScrub> | null>(null);
	if (!scrubbing.current) {
		scrubbing.current = createScrub({
			rect: () => strip.current?.getBoundingClientRect() ?? { left: 0, width: 0 },
			seek: (fraction) => seek.current?.(fraction),
			capture: (pointer) => {
				try {
					strip.current?.setPointerCapture(pointer);
				} catch {}
			},
			frame: (run) => requestAnimationFrame(run),
			cancelFrame: (id) => cancelAnimationFrame(id),
			later: (run) => {
				setTimeout(run, 0);
			},
		});
	}
	const scrub = scrubbing.current;

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the ▶ button is the keyboard way to play; the wave is a pointer shortcut
		// biome-ignore lint/a11y/noStaticElementInteractions: same — a pointer surface beside the row's own ▶ button
		<div
			ref={strip}
			className={cn("relative h-6 max-w-[45%] min-w-10 flex-1 basis-0 cursor-pointer touch-pan-y select-none", className)}
			data-library-wave-seek=""
			title="Click to listen from here, double-click to add at the playhead"
			// The strip is its own drag source and refuses the drag: a press that moves along the wave scrubs, it does not
			// take the row to the timeline (the row around it stays draggable).
			draggable
			onDragStart={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onPointerDown={scrub.down}
			onPointerMove={scrub.move}
			onPointerUp={scrub.up}
			onPointerCancel={scrub.up}
			onLostPointerCapture={scrub.up}
			onClick={(event) => {
				event.stopPropagation();
				scrub.click(event);
			}}
			// A double-click on the wave adds the song like the rest of the row (final-A A2: it only listened).
			onDoubleClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				onAdd?.();
			}}
		>
			<svg viewBox={`0 0 ${BARS * 3} 24`} preserveAspectRatio="none" className="pointer-events-none size-full" aria-hidden="true" data-library-wave={real ? (played > 0 ? "playing" : "still") : "pending"}>
				<title>Sound wave</title>
				{done && <path d={done} className="fill-primary" />}
				{rest && <path d={rest} className={real ? "fill-muted-foreground/45" : "fill-muted-foreground/25"} />}
			</svg>
			{playing && (
				<div
					className="bg-primary pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 rounded-full"
					style={{ left: `${at * 100}%` }}
					data-library-wave-playhead={Math.round(at * 1000)}
				/>
			)}
		</div>
	);
}

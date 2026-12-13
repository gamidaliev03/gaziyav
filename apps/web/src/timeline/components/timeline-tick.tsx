"use client";

import { memo } from "react";
import type { FrameRate } from "opencut-wasm";
import { timelineTimeToSnappedPixels } from "@/timeline";
import { formatRulerLabel } from "@/timeline/ruler-utils";

interface TimelineTickProps {
	time: number;
	timeInSeconds: number;
	zoomLevel: number;
	fps: FrameRate;
	showLabel: boolean;
	isMidpoint?: boolean;
}

/** Memoized: the ruler re-renders on zoom and scroll; ticks that keep their place skip it. */
export const TimelineTick = memo(function TimelineTick({
	time,
	timeInSeconds,
	zoomLevel,
	fps,
	showLabel,
	isMidpoint = false,
}: TimelineTickProps) {
	const leftPosition = timelineTimeToSnappedPixels({ time, zoomLevel });

	if (showLabel) {
		const label = formatRulerLabel({ timeInSeconds, fps });
		// A taller tick with its label just after it: a label without its own tick read as belonging to the small tick
		// right after it («00:01|»).
		return (
			<>
				<div
					className="border-muted-foreground/60 absolute bottom-px h-[17px] border-l"
					style={{ left: `${leftPosition}px` }}
				/>
				<span
					data-timecode=""
					className="text-muted-foreground absolute top-[3px] text-[11px] leading-[11px] font-medium tabular-nums select-none"
					// «00:00» clears the playhead's cap (10 px wide, centred on 0) when the playhead rests at the start.
					style={{ left: `${leftPosition + (timeInSeconds === 0 ? 8 : 3)}px` }}
				>
					{label}
				</span>
			</>
		);
	}

	return (
		<div
			className={
				isMidpoint
					? "border-muted-foreground/45 absolute bottom-px h-[7px] border-l"
					: "border-muted-foreground/30 absolute bottom-px h-[4px] border-l"
			}
			style={{ left: `${leftPosition}px` }}
		/>
	);
});

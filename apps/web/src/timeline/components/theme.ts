import type { TrackType } from "@/timeline";

export const TIMELINE_AUDIO_WAVEFORM_COLOR = "rgba(255, 255, 255, 0.7)";

export const TIMELINE_TRACK_THEME: Record<
	TrackType,
	{
		elementClassName: string;
		waveformColor?: string;
	}
> = {
	// Opaque clip colours keep white labels legible in both editor themes.
	video: { elementClassName: "bg-[#394c61]" },
	text: { elementClassName: "bg-[#695aaa]" },
	audio: {
		elementClassName: "bg-[#236f69]",
		waveformColor: TIMELINE_AUDIO_WAVEFORM_COLOR,
	},
	graphic: { elementClassName: "bg-[#924969]" },
	effect: { elementClassName: "bg-[#34678d]" },
} as const;

export const SELECTED_TRACK_ROW_CLASS = "bg-primary/[0.08]";
export const DEFAULT_TIMELINE_BOOKMARK_COLOR = "#009dff";

export function getTimelineElementClassName({
	type,
}: {
	type: TrackType;
}): string {
	return TIMELINE_TRACK_THEME[type].elementClassName.trim();
}

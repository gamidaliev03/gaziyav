"use client";

// Project settings' quiet rows (WISHES 98: «при смене разрешения в настройках проекта предлагать энханс, как при
// рендере 60 fps — оптикал флоу с 30»). Each is drawn from the project itself, so it shows for EVERY way the frame
// grows (Resolution, a custom size, an aspect preset, the chat), stays while the gap is there and starts nothing by
// itself — only its button does:
//   ResolutionQualityRow  «2 clips are smaller than the frame · Improve» → Picture quality for those clips
//   FrameRateSmoothRow    «1 clip is below 60 fps · Smooth frames» → optical flow for those clips
// Mounted by the settings view under its Resolution and Frame rate rows; each renders nothing when there is nothing
// to offer. The export's own «AI upscale» and «Smooth frames» checkboxes stay where they are.
import { useMemo, useState } from "react";
import { smoothClips } from "@/components/editor/panels/assets/views/settings/upgrade-prompts";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditor } from "@/editor/use-editor";
import { frameRateToFloat } from "@/fps/utils";
import { useT } from "@/i18n";
import { useJobsStore } from "@/jobs/store";
import type { TimelineElement } from "@/timeline";
import { jobIdsOfClip } from "../apply";
import { slowClips, stretchedClips } from "../stretch";
import { QualityForm } from "./quality";

function useProjectClips() {
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull(), ["scenes", "timeline"]);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const settings = useEditor((e) => e.project.getActiveOrNull()?.settings ?? null, ["project"]);
	const tracks = useMemo(() => (scene ? ([scene.tracks.main, ...scene.tracks.overlay] as Array<{ id: string; elements: TimelineElement[] }>) : []), [scene]);
	return { tracks, assets, settings };
}

function OfferRow({ text, children, mark }: { text: string; children: React.ReactNode; mark: Record<string, string> }) {
	return (
		<div className="text-muted-foreground flex items-center justify-between gap-2 px-3 pb-2 text-xs" {...mark}>
			<span className="min-w-0 truncate">{text}</span>
			{children}
		</div>
	);
}

/** Under Resolution: clips and photos the frame draws bigger than their files; «Improve» opens Picture quality for them. */
export function ResolutionQualityRow() {
	const t = useT();
	const { tracks, assets, settings } = useProjectClips();
	const jobs = useJobsStore((s) => s.jobs);
	const [open, setOpen] = useState(false);
	const clips = useMemo(() => {
		if (!settings?.canvasSize) return [];
		const busy = (id: string) => jobs.some((j) => j.status === "running" && j.title.startsWith("Picture quality") && jobIdsOfClip(id).includes(j.id));
		return stretchedClips(tracks, assets, settings.canvasSize).filter((c) => !busy(c.elementId));
	}, [tracks, assets, settings, jobs]);
	const targets = useMemo(() => clips.map(({ trackId, elementId }) => ({ trackId, elementId })), [clips]);
	if (clips.length === 0 && !open) return null;
	const n = clips.length;
	return (
		<OfferRow text={n === 1 ? t("1 clip is smaller than the frame") : t("{n} clips are smaller than the frame", { n })} mark={{ "data-quality-offer": String(n) }}>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<Button size="sm" variant="secondary" className="h-6 shrink-0 px-2 text-[11px]" data-quality-offer-open>
						{t("Improve")}
					</Button>
				</PopoverTrigger>
				<PopoverContent align="end" className="w-72 p-0 pt-3" data-quality-offer-tool>
					<QualityForm targets={targets} onStarted={() => setOpen(false)} />
				</PopoverContent>
			</Popover>
		</OfferRow>
	);
}

/** Under Frame rate: clips with fewer frames than the project; «Smooth frames» makes the in-between ones (optical flow). */
export function FrameRateSmoothRow() {
	const t = useT();
	const { tracks, assets, settings } = useProjectClips();
	const fps = settings?.fps ? frameRateToFloat(settings.fps) : 0;
	const clips = useMemo(() => {
		if (!(fps > 0)) return [];
		const smoothed = new Set(
			tracks.flatMap((track) => track.elements.filter((e) => e.type === "video" && (e as { retime?: { smooth?: boolean } }).retime?.smooth).map((e) => e.id)),
		);
		return slowClips(tracks, assets, fps).filter((c) => !smoothed.has(c.elementId));
	}, [tracks, assets, fps]);
	if (clips.length === 0) return null;
	const n = clips.length;
	const rate = Math.round(fps * 100) / 100;
	return (
		<OfferRow text={n === 1 ? t("1 clip is below {fps} fps", { fps: rate }) : t("{n} clips are below {fps} fps", { n, fps: rate })} mark={{ "data-smooth-offer": String(n) }}>
			<Button size="sm" variant="secondary" className="h-6 shrink-0 px-2 text-[11px]" title={t("In-between frames made on this Mac (optical flow)")} onClick={() => void smoothClips(clips, fps)} data-smooth-offer-run>
				{t("Smooth frames")}
			</Button>
		</OfferRow>
	);
}

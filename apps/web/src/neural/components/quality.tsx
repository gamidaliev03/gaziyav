"use client";

// Effects → Quality → «Picture quality» (WISHES 98): ONE tool instead of Enhance picture, Upscale and Reduce noise.
// Clean-up (noise), Detail (sharpening and tone) and Size (as is, 2×, 4×, to the project's frame) go into one pass of
// the helper on this Mac (neural/catalog.ts qualityRequest → neuralfx), one new file in Media, the clip switched to it in
// one undo step, the original kept. A photo gets the same tool (one PNG). Steps the clip already carries — this tool's
// or the old three's — keep their switches here; pressing the button again replaces them with one step made from the
// user's own picture. Project settings opens the same form for every clip the frame draws bigger than its file
// (./quality-offer.tsx).
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { InspectorRow, Segmented } from "@/components/editor/panels/properties/components/inspector-ui";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { DEMO } from "@/demo/flag";
import { useT } from "@/i18n";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { MediaAsset } from "@/media/types";
import type { ParamValues } from "@/params";
import type { TimelineElement } from "@/timeline";
import { aiStepsOf, applyToClip, jobIdsOfClip } from "../apply";
import { type NeuralFamilyId, qualityFactor, qualityRequest, qualityValuesOf } from "../catalog";
import { enlargement, frameFactor, type QualitySize, scaledSize, STRETCH_LIMIT } from "../stretch";
import { ToolStatus } from "./ai-tools";

/** The families whose steps «Picture quality» shows and replaces (old results keep their switch here). */
export const QUALITY_FAMILIES: readonly NeuralFamilyId[] = ["quality", "enhance", "denoise", "upscale"];

type Clean = "off" | "light" | "strong";
type Detail = "off" | "on";

export interface QualityTarget {
	trackId: string;
	elementId: string;
}

interface Resolved {
	trackId: string;
	element: TimelineElement;
	/** The user's picture before any quality step (what the tool works from and measures). */
	asset: MediaAsset;
	/** How much bigger than that picture the frame draws the clip. */
	stretch: number;
}

const scaleOf = (element: TimelineElement) => {
	const v = Number((element as { params?: Record<string, unknown> }).params?.["transform.scaleX"] ?? 1);
	return Number.isFinite(v) && v !== 0 ? v : 1;
};

/** The picture a quality step was made from (walks back over quality steps). */
function basePicture(assets: MediaAsset[], asset: MediaAsset): MediaAsset {
	let current = asset;
	for (let hops = 0; current.neural && hops < 16; hops++) {
		if (!/^ai\.(quality|enhance|denoise|upscale[24]x)$/.test(current.neural.effect)) break;
		const from = assets.find((a) => a.id === current.neural?.sourceId);
		if (!from) break;
		current = from;
	}
	return current;
}

function useResolved(targets: readonly QualityTarget[]): Resolved[] {
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull(), ["scenes", "timeline"]);
	return useMemo(() => {
		if (!scene) return [];
		const tracks = [scene.tracks.main, ...scene.tracks.overlay] as Array<{ id: string; elements: TimelineElement[] }>;
		const out: Resolved[] = [];
		for (const target of targets) {
			const track = tracks.find((t) => t.id === target.trackId);
			const element = track?.elements.find((e) => e.id === target.elementId);
			if (!element || (element.type !== "video" && element.type !== "image")) continue;
			const shown = assets.find((a) => a.id === element.mediaId);
			if (!shown) continue;
			const asset = basePicture(assets, shown);
			const stretch = canvas && asset.width && asset.height ? enlargement({ width: asset.width, height: asset.height }, canvas, scaleOf(element)) : 1;
			out.push({ trackId: target.trackId, element, asset, stretch });
		}
		return out;
	}, [targets, assets, canvas, scene]);
}

/** The inspector's section: the selected clip or photo. */
export function PictureQuality({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const targets = useMemo(() => [{ trackId, elementId: element.id }], [trackId, element.id]);
	return <QualityForm targets={targets} element={element} trackId={trackId} />;
}

/**
 * The form: one clip (the inspector: its status and step switches under the button) or several (Project settings'
 * offer: each clip gets its own factor when the size is «To frame»).
 */
export function QualityForm({ targets, element, trackId, onStarted }: { targets: readonly QualityTarget[]; element?: TimelineElement; trackId?: string; onStarted?: () => void }) {
	const t = useT();
	const clips = useResolved(targets);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	// What the clip already carries presets the controls (the old tools' results included); else a clip the frame
	// stretches opens on «To frame».
	const carried = useMemo(() => {
		if (!element || (element.type !== "video" && element.type !== "image")) return null;
		return qualityValuesOf(aiStepsOf(assets, element));
	}, [assets, element]);
	const stretched = clips.some((c) => c.stretch > STRETCH_LIMIT);
	const [clean, setClean] = useState<Clean>(() => (carried?.clean as Clean) ?? "light");
	const [detail, setDetail] = useState<Detail>(() => (carried?.detail as Detail) ?? "on");
	const [size, setSize] = useState<QualitySize>(() => (carried?.size as QualitySize) ?? (stretched ? "frame" : "same"));
	const canFrame = clips.some((c) => frameFactor(c.stretch) > 1);
	const valuesFor = (clip: Resolved): ParamValues => ({ clean, detail, size, factor: size === "frame" ? frameFactor(clip.stretch) : 1 });
	const doable = clips.filter((clip) => !!qualityRequest(valuesFor(clip)));
	const jobs = useJobsStore((s) => s.jobs);
	const busy = clips.some((clip) => jobs.some((j) => j.status === "running" && jobIdsOfClip(clip.element.id).includes(j.id) && j.title.startsWith("Picture quality")));
	const one = clips.length === 1 ? clips[0] : null;
	const caption = (() => {
		if (!one?.asset.width || !one.asset.height) return null;
		const f = qualityFactor(valuesFor(one));
		const to = scaledSize({ width: one.asset.width, height: one.asset.height }, f);
		return f > 1 ? `${one.asset.width}×${one.asset.height} → ${to.width}×${to.height}` : `${one.asset.width}×${one.asset.height}`;
	})();
	const run = () => {
		let started = 0;
		for (const clip of doable) {
			jobCenter.markSeen((j) => jobIdsOfClip(clip.element.id).includes(j.id));
			if (applyToClip(clip.trackId, clip.element.id, "quality", valuesFor(clip))) started++;
		}
		if (started === 0) toast.error(t("Select a video or a photo first"));
		else onStarted?.();
	};
	const sizeOptions: Array<{ value: QualitySize; label: string; title?: string }> = [
		{ value: "same", label: t("As is") },
		{ value: "2", label: "2×" },
		{ value: "4", label: "4×" },
		...(canFrame || size === "frame" ? [{ value: "frame" as const, label: t("To frame"), title: t("As large as the project's frame shows it") }] : []),
	];
	return (
		<div className="flex flex-col gap-2 px-4 pb-3" data-ai-tool="quality" data-quality-clips={clips.length}>
			<InspectorRow rowId="quality.clean" label={t("Clean-up")} stackWhenNarrow>
				<Segmented
					label={t("Clean-up")}
					value={clean}
					options={[
						{ value: "off", label: t("Off") },
						{ value: "light", label: t("Mild") },
						{ value: "strong", label: t("Heavy") },
					]}
					onChange={setClean}
				/>
			</InspectorRow>
			<InspectorRow rowId="quality.detail" label={t("Detail")}>
				<Segmented
					label={t("Detail")}
					value={detail}
					options={[
						{ value: "off", label: t("Off") },
						{ value: "on", label: t("On") },
					]}
					onChange={setDetail}
				/>
			</InspectorRow>
			<InspectorRow rowId="quality.size" label={t("Size")} stackWhenNarrow>
				<Segmented label={t("Size")} value={size} options={sizeOptions} onChange={setSize} />
			</InspectorRow>
			{caption && (
				<span className="text-muted-foreground self-end text-[11px] tabular-nums" data-no-translate data-quality-size>
					{caption}
				</span>
			)}
			{element && trackId && <ToolStatus element={element} trackId={trackId} tools={["quality"]} steps={QUALITY_FAMILIES} />}
			<Button size="sm" disabled={doable.length === 0 || busy} title={DEMO ? t("Upscale and enhance via your WaveSpeed API key; original is kept.") : t("Less noise, more detail, more pixels: a new file made on this Mac, the original is kept.")} onClick={run} data-ai-tool-run="quality">
				{t("Improve")}
			</Button>
		</div>
	);
}


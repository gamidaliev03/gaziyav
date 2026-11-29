"use client";

// and every adjustment layer, in timeline order, as thumbnails. A click hops there without leaving the workspace: the
// clip is selected (the workspace follows the selection) and the playhead goes to its first frame unless it is already
// inside it. The one being graded is marked; adjustment layers carry their own mark.
import { useEffect, useMemo, useRef } from "react";
import { WsHint } from "@/components/ui/workspace-window";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { useT } from "@/i18n";
import { isVisualElement } from "@/timeline/element-utils";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { cn } from "@/utils/ui";

export interface StripItem {
	id: string;
	trackId: string;
	kind: "clip" | "layer";
	name: string;
	start: number;
	duration: number;
	mediaId: string | null;
}

/** The gradable things of the timeline in the order they play (ties: the lower track first). */
export function stripItems(tracks: SceneTracks | null): StripItem[] {
	if (!tracks) return [];
	const items: StripItem[] = [];
	const rows = [tracks.main, ...[...tracks.overlay].reverse()];
	rows.forEach((track) => {
		for (const element of track.elements as TimelineElement[]) {
			const layer = element.type === "effect" && (element as { effectType?: string }).effectType === COLOR_EFFECT_TYPE;
			if (!layer && !isVisualElement(element)) continue;
			if (!layer && element.type !== "video" && element.type !== "image") continue;
			items.push({
				id: element.id,
				trackId: track.id,
				kind: layer ? "layer" : "clip",
				name: element.name,
				start: Number(element.startTime),
				duration: Number(element.duration),
				mediaId: (element as { mediaId?: string }).mediaId ?? null,
			});
		}
	});
	return items.sort((a, b) => a.start - b.start);
}

/** Selects the item and brings the playhead into it (its first frame) when it is elsewhere. */
export function hopTo(item: StripItem): void {
	const editor = EditorCore.getInstance();
	editor.selection.setSelectedElements({ elements: [{ trackId: item.trackId, elementId: item.id }] });
	const now = Number(editor.playback.getCurrentTime());
	if (now < item.start || now >= item.start + item.duration) editor.playback.seek({ time: item.start as never });
}

export function ClipStrip({ current }: { current: string | null }) {
	const t = useT();
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["timeline", "scenes"]);
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const items = useMemo(() => stripItems(tracks), [tracks]);
	const list = useRef<HTMLDivElement>(null);

	// the one being graded stays in view
	useEffect(() => {
		if (!current) return;
		list.current?.querySelector<HTMLElement>(`[data-grade-clip="${CSS.escape(current)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [current]);

	if (items.length === 0) return null;
	return (
		<div ref={list} className="scrollbar-thin flex h-[68px] shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden border-t px-3" data-grade-clips="" role="listbox" aria-label={t("Clips")}>
			{items.map((item, i) => {
				const asset = item.mediaId ? assets.find((a) => a.id === item.mediaId) : null;
				const picture = asset?.thumbnailUrl ?? (asset?.type === "image" ? asset.url : undefined);
				const on = item.id === current;
				return (
					<WsHint key={item.id} label={item.kind === "layer" ? `${t("Adjustment layer")} · ${item.name}` : item.name} side="top">
						<button
							type="button"
							role="option"
							aria-selected={on}
							aria-label={item.name}
							data-grade-clip={item.id}
							data-grade-clip-kind={item.kind}
							data-grade-clip-index={i}
							data-grade-clip-current={on ? "1" : "0"}
							className={cn(
								"relative h-12 w-[84px] shrink-0 cursor-pointer overflow-hidden rounded-[6px] border-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
								on ? "border-primary" : "hover:border-foreground/30 border-transparent",
							)}
							style={{ background: "#2a2a2c" }}
							onClick={() => hopTo(item)}
						>
							{item.kind === "layer" ? (
								<span aria-hidden className="absolute inset-0" style={{ background: "linear-gradient(135deg, #3a6df0 0%, #c04ad8 50%, #f0a23a 100%)", opacity: 0.55 }} />
							) : (
								picture && (
									// biome-ignore lint/performance/noImgElement: a media thumbnail (an object URL or data URL)
									<img src={picture} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
								)
							)}
							<span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-1.5 pt-2 pb-0.5 text-left text-[10px] leading-3 font-medium text-white">
								<span className="block truncate" data-ws-truncate="" data-no-translate>
									{item.kind === "layer" ? t("Adjustment") : `${i + 1} · ${item.name}`}
								</span>
							</span>
						</button>
					</WsHint>
				);
			})}
		</div>
	);
}

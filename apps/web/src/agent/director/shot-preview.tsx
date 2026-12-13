"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MediaAsset } from "@/media/types";
import { scrollBehavior } from "@/utils/scroll";
import type { Shot } from "./plan";
import { localFrame } from "./sequence";
import "./shot-preview.css";

type Source = Pick<MediaAsset, "id" | "name" | "type" | "thumbnailUrl" | "file">;
type Props = {
	draft: {
		fps: number;
		plan: { shots: readonly Shot[] };
		byId: ReadonlyMap<string, Source>;
		sources: readonly { id: string }[];
	};
	assets?: readonly Source[];
	ru: boolean;
};

function clock(frame: number, fps: number) {
	const digits = fps > 100 ? 3 : 2;
	const scale = 10 ** digits;
	const ticks = Math.round((scale * frame) / fps);
	const seconds = Math.floor(ticks / scale);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${String(ticks % scale).padStart(digits, "0")}`;
}

/** One strip for the chosen cut. The pictures are source thumbnails, not
 * decoded frames. The source range distinguishes two cuts of the same take. */
export function ShotPreview({ draft, assets, ru }: Props) {
	const { fps, plan: { shots }, byId } = draft;
	const row = useRef<HTMLDivElement>(null);
	const id = useId();
	const [index, setIndex] = useState(0);
	const [near, setNear] = useState<Set<number> | null>(null);
	const sources = useMemo(() => {
		if (!assets) return byId;
		// A thumbnail may have arrived since planning. Never borrow a picture
		// from a replacement file that happens to have the same asset id.
		const latest = new Map(byId);
		for (const item of assets) {
			if (byId.get(item.id)?.file === item.file && localFrame(item)) latest.set(item.id, item);
		}
		return latest;
	}, [assets, byId]);

	useEffect(() => {
		const root = row.current;
		setIndex(0);
		setNear(null);
		if (!root) return;
		root.scrollLeft = 0;
		// Native lazy loading can eagerly decode local data URLs. Keep the full
		// keyboard-accessible strip but attach only nearby images in long cuts.
		if (shots.length <= 8) return;
		if (typeof IntersectionObserver === "undefined") {
			setNear(new Set(shots.keys()));
			return;
		}
		const observer = new IntersectionObserver((entries) => {
			setNear((previous) => {
				const next = new Set(previous);
				for (const entry of entries) {
					const n = Number((entry.target as HTMLElement).dataset.shot);
					if (entry.isIntersecting) next.add(n);
					else next.delete(n);
				}
				return next;
			});
		}, { root, rootMargin: "0px 124px" });
		for (const tile of root.children) observer.observe(tile);
		return () => observer.disconnect();
	}, [shots]);

	const active = shots[index] ? index : 0;
	const shot = shots[active];
	if (!shot || !(fps > 0)) return null;
	const source = sources.get(shot.id);
	const number = draft.sources.findIndex((item) => item.id === shot.id) + 1;
	const label = ru ? "Источник" : "Source";
	const range = (start: number) => `${clock(start, fps)}–${clock(start + shot.frames, fps)}`;
	const select = (n: number, focus = false) => {
		const strip = row.current;
		const tile = strip?.children[n] as HTMLElement | undefined;
		if (!strip || !tile) return;
		setIndex(n);
		if (focus) tile.focus({ preventScroll: true });
		// Avoid scrollIntoView moving the editor behind the sheet.
		const x = tile.offsetLeft - strip.scrollLeft;
		if (x < 0 || x + tile.offsetWidth > strip.clientWidth) {
			strip.scrollTo({ left: tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2, behavior: scrollBehavior() });
		}
	};

	return (
		<div data-shot-preview="" data-no-translate="">
			<div
				ref={row}
				role="tablist"
				aria-label={ru ? "Раскадровка" : "Storyboard"}
				onKeyDown={(event) => {
					let n = active;
					if (event.key === "ArrowRight") n = (n + 1) % shots.length;
					else if (event.key === "ArrowLeft") n = (n + shots.length - 1) % shots.length;
					else if (event.key === "Home") n = 0;
					else if (event.key === "End") n = shots.length - 1;
					else return;
					event.preventDefault();
					event.stopPropagation();
					select(n, true);
				}}
			>
				{shots.map((item, i) => {
					const asset = sources.get(item.id);
					const title = ru ? `Фрагмент ${i + 1} из ${shots.length}` : `Shot ${i + 1} of ${shots.length}`;
					const seconds = item.frames / fps;
					const duration = `${seconds.toFixed(seconds < 0.1 ? 3 : 1)} ${ru ? "с" : "s"}`;
					const visible = near ? near.has(i) : i < 8;
					return (
						<button
							key={item.id + "/" + item.at}
							id={id + "-" + i}
							type="button"
							role="tab"
							data-shot={i}
							aria-label={[title, asset?.name, duration].filter(Boolean).join(" · ")}
							aria-controls={id}
							aria-selected={active === i}
							tabIndex={active === i ? 0 : -1}
							title={asset?.name}
							onClick={() => select(i)}
						>
							{visible && asset && localFrame(asset) && (
								<img
									alt=""
									src={asset.thumbnailUrl}
									loading="lazy"
									decoding="async"
									draggable={false}
									onError={(e) => { e.currentTarget.hidden = true; }}
									onLoad={(e) => { e.currentTarget.hidden = false; }}
								/>
							)}
							<span>{String(i + 1).padStart(2, "0")}</span>
							<strong>{duration}</strong>
						</button>
					);
				})}
			</div>
			<div role="tabpanel" id={id} aria-labelledby={id + "-" + active}>
				<div title={source?.name}>
					{number > 0 && <strong data-shot-source={number} aria-label={label + " " + number}>#{number} </strong>}
					<bdi>{source?.name}</bdi>
				</div>
				<span>{range(shot.at)}</span>
				{source?.type === "video" && (
					<>
						<span>{label}</span>
						<span>{range(shot.from)}</span>
					</>
				)}
			</div>
		</div>
	);
}

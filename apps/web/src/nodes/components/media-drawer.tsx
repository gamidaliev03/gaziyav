"use client";

// The project's Media beside the board (the editor's Media panel is under the canvas): a tile dragged onto the board
// becomes a node of its kind holding that item; a click puts it in the middle of the view. The drag is the pointer's
// own (not the browser's drag and drop), so it follows the hand exactly and a real mouse in a test drives it the same.
import { AudioWave01Icon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import { useAssetUrl } from "@/components/editor/panels/assets/source/tile-media";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { cn } from "@/utils/ui";

export type DropAsset = (assetId: string, client: { x: number; y: number } | null) => void;

function Thumb({ asset }: { asset: MediaAsset }) {
	const url = useAssetUrl(asset.type === "image" ? asset : null);
	const src = asset.type === "image" ? url : asset.thumbnailUrl;
	if (asset.type === "audio" || !src) {
		return (
			<span className="bg-muted/60 text-muted-foreground grid aspect-video w-full place-items-center rounded-md">
				<HugeiconsIcon icon={AudioWave01Icon} className="size-4" />
			</span>
		);
	}
	return <img src={src} alt="" draggable={false} className="bg-muted/60 aspect-video w-full rounded-md object-cover" />;
}

function Tile({ asset, onDrop }: { asset: MediaAsset; onDrop: DropAsset }) {
	const start = useRef<{ x: number; y: number; id: number } | null>(null);
	const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
	return (
		<>
			<button
				type="button"
				title={asset.name}
				className="hover:bg-accent flex cursor-grab touch-none flex-col gap-1 rounded-lg p-1 text-left transition-colors active:cursor-grabbing"
				data-canvas-media-tile={asset.id}
				data-canvas-media-type={asset.type}
				onPointerDown={(e) => {
					if (e.button !== 0) return;
					start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
					e.currentTarget.setPointerCapture(e.pointerId);
				}}
				onPointerMove={(e) => {
					const s = start.current;
					if (!s || (!ghost && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4)) return;
					setGhost({ x: e.clientX, y: e.clientY });
				}}
				onPointerUp={(e) => {
					const dragged = !!ghost;
					start.current = null;
					setGhost(null);
					onDrop(asset.id, dragged ? { x: e.clientX, y: e.clientY } : null);
				}}
				onPointerCancel={() => {
					start.current = null;
					setGhost(null);
				}}
			>
				<Thumb asset={asset} />
				<span className="truncate px-0.5 text-[11px]" data-no-translate>
					{asset.name}
				</span>
			</button>
			{ghost && (
				<div className="pc-glass pointer-events-none fixed z-50 max-w-40 truncate rounded-md px-2 py-1 text-[11px] shadow-lg" style={{ left: ghost.x + 10, top: ghost.y + 10 }} data-no-translate>
					{asset.name}
				</div>
			)}
		</>
	);
}

export function MediaDrawer({ onDrop }: { onDrop: DropAsset }) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets().filter((a) => !a.ephemeral && !a.motionProxy && (a.type === "image" || a.type === "video" || a.type === "audio")), ["media"]);
	return (
		<aside className="flex w-44 shrink-0 flex-col border-r" data-canvas-media>
			<div className="text-muted-foreground flex h-8 shrink-0 items-center px-3 text-[11px] font-medium">{t("Media")}</div>
			<div className={cn("scrollbar-hidden grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-1 overflow-y-auto px-1.5 pb-2")}>
				{assets.length === 0 && <span className="text-muted-foreground col-span-2 px-1.5 py-1 text-[11px]">{t("Media is empty")}</span>}
				{assets.map((a) => (
					<Tile key={a.id} asset={a} onDrop={onDrop} />
				))}
			</div>
		</aside>
	);
}

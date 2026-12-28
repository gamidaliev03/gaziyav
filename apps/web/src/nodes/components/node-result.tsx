"use client";

// What a node has: the picture, a player, or the sound's wave with ▶ — drawn from the Media item itself, so what shows
// is what is in Media. «Add to timeline» puts it at the playhead by the editor's own insert (the Media «+» rule); nothing
// lands on the timeline unasked. Earlier takes sit under it as small numbers.
import type { DragEvent } from "react";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import type { TimelineDragData } from "@/timeline/drag";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useAssetUrl } from "@/components/editor/panels/assets/source/tile-media";
import { useEditor } from "@/editor/use-editor";
import { GenCard } from "@/generate/components/gen-card";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { type BoardNode, canPickTake, modeOf, type NodeOutput, replacementSource } from "../model";
import { addToTimeline, replaceSourceClip, sourceClipOf } from "../run";
import { shownBoard, useNodesStore } from "../store";
import { FIELD } from "./node-body";

const SMALL = cn(FIELD, "border-border/80 bg-accent/40 hover:bg-accent h-7 shrink-0 rounded-lg border px-2.5 text-[11px] font-medium transition-colors");

/**
 * What a result carries when it is dragged out of the canvas (also into another window or onto the second display):
 * the editor's own drag of a Media item (application/x-timeline-drag, what Media's tiles carry: dropped on the timeline
 * it lands at the drop point, in Media it is there, with ⌘ on a clip it takes its place) and this one, which names the
 * project and the piece for a window that has to find it (agreed with the displays engineer: design-owners.md).
 */
export const RESULT_MIME = "application/x-gaziyav-result";

function dragOut(e: DragEvent, out: NodeOutput, asset: { id: string; name: string; type: string }) {
	const s = useNodesStore.getState();
	const mediaType = asset.type === "audio" ? "audio" : asset.type === "image" ? "image" : "video";
	e.dataTransfer.setData(
		RESULT_MIME,
		JSON.stringify({ from: "canvas", projectId: s.projectId, boardId: s.doc?.shown ?? null, mediaId: asset.id, mediaType, name: asset.name, ...(out.seconds ? { seconds: out.seconds } : {}), ...(out.trim ? { trim: out.trim } : {}) }),
	);
}

/** The editor's drag of a Media item, for a result of the canvas (Media's own tiles carry the same). */
const mediaDrag = (asset: { id: string; name: string; type: string }): TimelineDragData => ({ id: asset.id, type: "media", name: asset.name, mediaType: asset.type === "audio" ? "audio" : asset.type === "image" ? "image" : "video" });

/**
 * An earlier take, to compare and pick: a picture or a clip shows its own small frame (the number under it), a sound
 * its number. A press makes it the card's result — the one that flows on down the chain.
 */
function TakeButton({ take, n, onPick }: { take: NodeOutput; n: number; onPick: () => void }) {
	const asset = useEditor((e) => (take.mediaId ? (e.media.getAssets().find((a) => a.id === take.mediaId) ?? null) : null), ["media"]);
	const url = useAssetUrl(asset);
	const still = asset?.type === "image" ? url : asset?.type === "video" ? ((asset as { thumbnailUrl?: string }).thumbnailUrl ?? null) : null;
	return (
		<button
			type="button"
			onClick={onPick}
			draggable={!!asset}
			onDragStart={(e) => {
				if (!asset) return;
				EditorCore.getInstance().timeline.dragSource.begin({ dataTransfer: e.dataTransfer, dragData: mediaDrag(asset) });
				dragOut(e, take, asset);
			}}
			onDragEnd={() => EditorCore.getInstance().timeline.dragSource.end()}
			title={take.name}
			className={cn(
				FIELD,
				"border-border/70 bg-background/60 text-muted-foreground hover:border-primary/50 hover:bg-accent hover:text-foreground relative grid place-items-center overflow-hidden rounded-lg border text-[11px] tabular-nums transition-colors",
				still ? "size-10" : "size-6.5 px-1",
			)}
			data-node-take={n}
		>
			{still ? <img src={still} alt="" className="size-full object-cover" draggable={false} /> : n}
			{still && <span className="bg-background/85 text-foreground absolute right-0 bottom-0 rounded-tl px-1 text-[10px] leading-3.5 font-medium">{n}</span>}
		</button>
	);
}

function TakeList({ node }: { node: BoardNode }) {
	const t = useT();
	const takes = node.takes ?? [];
	if (!canPickTake(node) || !takes.length) return null;
	return (
		<div className="flex flex-wrap items-center gap-1.5 px-0.5" data-node-takes={takes.length}>
			<span className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">{t("Takes")}</span>
			{node.output && (
				<span className="bg-primary/15 text-primary ring-primary/40 grid size-6.5 place-items-center rounded-lg px-1 text-[11px] font-semibold tabular-nums ring-1" aria-current="true">
					{takes.length + 1}
				</span>
			)}
			{takes.map((take, i) => (
				<TakeButton key={`${take.madeAt}-${i}`} take={take} n={takes.length - i} onPick={() => useNodesStore.getState().pickTake(node.id, i)} />
			))}
		</div>
	);
}

export function NodeResult({ node }: { node: BoardNode }) {
	const t = useT();
	const out = node.output;
	const asset = useEditor((e) => (out?.mediaId ? (e.media.getAssets().find((a) => a.id === out.mediaId) ?? null) : null), ["media"]);
	const board = useNodesStore(shownBoard);
	const source = replacementSource(board, node.id, out);
	const canReplace = useEditor(() => !!sourceClipOf(source), ["timeline", "scenes", "media"]);
	const mode = modeOf(node);
	const url = useAssetUrl(asset);
	const takeList = <TakeList node={node} />;
	if (!out) return takeList;
	const add = () => {
		if (addToTimeline(out)) toast(t("Added to the timeline"), { description: out.type === "text" ? out.text?.slice(0, 60) : asset?.name });
	};
	if (out.type === "text") {
		// typed words are the field itself; a made text shows here. A text taken from the timeline is there already.
		if (mode === "timeline" || !out.text?.trim()) return takeList;
		const button = (
			<button type="button" onClick={add} className={cn(SMALL, "self-start")} data-node-add-timeline>
				{t("Add as a title")}
			</button>
		);
		if (mode === "typed") return button;
		return (
			<div className="flex flex-col gap-2" data-node-result="text">
				<p className={cn(FIELD, "border-border/70 bg-muted/30 max-h-40 overflow-y-auto rounded-xl border px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap select-text")} data-node-text-out>
					{out.text}
				</p>
				{button}
				{takeList}
			</div>
		);
	}
	if (!asset) return takeList;
	const replace = () => {
		const current = shownBoard(useNodesStore.getState());
		if (replaceSourceClip(out, replacementSource(current, node.id, out))) toast(t("The clip on the timeline is replaced"), { description: asset.name });
	};
	// the one result card of every generator (generate/components/gen-card.tsx); a piece taken from the timeline is on
	// the timeline already (no «Add to timeline»); made of a timeline clip, it can take that clip's place in ⋯
	return (
		<div className="flex flex-col gap-2" data-node-result={asset.id} onDragStartCapture={(e) => dragOut(e, out, asset)}>
			<div className="border-border/75 bg-background/55 overflow-hidden rounded-xl border p-1.5 shadow-xs">
				<GenCard
					className={cn(FIELD, "border-0 bg-transparent p-0")}
					kind={asset.type === "audio" ? "audio" : asset.type === "image" ? "image" : "video"}
					state="done"
					name={asset.name}
					// a piece of a clip plays only that piece (a media fragment)
					url={url && out.trim && asset.type !== "image" ? `${url}#t=${out.trim.from.toFixed(2)},${(out.trim.from + out.trim.length).toFixed(2)}` : url}
					mediaAttrs={asset.type === "image" ? { "data-node-picture": "" } : asset.type === "video" ? { "data-node-video": "" } : undefined}
					onAdd={mode !== "timeline" ? add : undefined}
					addAttrs={{ "data-node-add-timeline": "" }}
					onReveal={() => useAssetsPanelStore.getState().requestRevealMedia(asset.id)}
					moreItems={canReplace ? [{ label: "Replace the clip", onSelect: replace, attrs: { "data-node-replace-clip": "" } }] : []}
					download={url ? { url, name: asset.name } : undefined}
					dragData={mediaDrag(asset)}
				/>
			</div>
			{takeList}
		</div>
	);
}

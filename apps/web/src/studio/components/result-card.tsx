"use client";

// The finished lipsync on the timeline, on the one result card of every generator (generate/components/gen-card.tsx):
// a small player with a Before / After switch (the same piece of the clip), «Watch» in the edit as the primary act,
// ⋯ for another model, the original take and Hide.
import { useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { useEditor } from "@/editor/use-editor";
import { GenCard } from "@/generate/components/gen-card";
import { useT } from "@/i18n";
import type { Run } from "@/studio/client/studio-store";

/** 0:01.6 on the timeline. */
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function ResultCard({ run, meta, onTryAnother, onShowOriginal, onWatch, onHide }: { run: Run; meta?: string[]; onTryAnother: () => void; onShowOriginal?: () => void; onWatch: () => void; onHide: () => void }) {
	const t = useT();
	const editor = useEditor();
	const result = run.result;
	const after = result ? editor.media.getAssets().find((a) => a.id === result.assetId) : undefined;
	const before = result?.beforeAssetId ? editor.media.getAssets().find((a) => a.id === result.beforeAssetId) : undefined;
	const [side, setSide] = useState<"before" | "after">("after");
	const len = result?.length ?? 0;
	// the same piece on both sides: the clip's own stretch for Before (a media fragment), the whole result for After
	const url = side === "before" && before?.url ? `${before.url}#t=${(result?.beforeStart ?? 0).toFixed(2)},${((result?.beforeStart ?? 0) + len).toFixed(2)}` : after?.url;
	return (
		<GenCard
			kind="video"
			state="done"
			name={after?.name ?? t("Lipsync done")}
			meta={meta}
			url={url}
			attrs={{ "data-lipsync-card": "" }}
			hand={side === "after" && after ? () => Promise.resolve(after) : undefined}
			onAdd={onWatch}
			addLabel="Watch"
			onAnother={onTryAnother}
			anotherLabel="Choose another model"
			moreItems={onShowOriginal ? [{ label: "Show the original take", onSelect: onShowOriginal }] : undefined}
			onRemove={onHide}
			removeLabel="Hide result"
			extra={
				<>
					{before && (
						<Segmented
							aria-label={t("Compare")}
							size="sm"
							className="mt-1 self-start"
							value={side}
							onValueChange={setSide}
							items={[
								{ value: "before", label: t("Before") },
								{ value: "after", label: t("After") },
							]}
						/>
					)}
					{!!result?.kept?.length && (
						<div className="text-muted-foreground flex flex-col gap-0.5 text-[11px] leading-4" data-testid="kept-original">
							<span>{t("The original face was kept where lipsync would look wrong:")}</span>
							{result.kept.map((k) => (
								<span key={`${k.from}-${k.reason}`} className="tabular-nums">
									{clock(k.from)}–{clock(k.to)} — {k.reason}
								</span>
							))}
						</div>
					)}
				</>
			}
		/>
	);
}

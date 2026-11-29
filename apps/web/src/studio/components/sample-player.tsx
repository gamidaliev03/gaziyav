"use client";

// The sample's answer (lip5, rule E): ~3 s of the real face, played in the panel with Before / After — nothing on the
// timeline, no undo step. From it: the whole at its price (the sample is reused only when the server says so), or
// another model.

import { useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { useEditor } from "@/editor/use-editor";
import { GenCard } from "@/generate/components/gen-card";
import { useT } from "@/i18n";
import { studioApi } from "@/studio/client/api";
import type { Run } from "@/studio/client/studio-store";
import { falModel, usd } from "@/fal/models";

export function SamplePlayer({
	run,
	wholePrice,
	reuse,
	onWhole,
	onOtherModel,
	onHide,
	wholeModel,
}: {
	run: Run;
	/** The model the whole run uses: a sample made by another one says so. */
	wholeModel: string;
	/** «≈ 20 ¢» from the pre-flight; empty while it answers. */
	wholePrice: string;
	/** The server says the whole run takes the sample's seconds from here. */
	reuse: boolean;
	onWhole: () => void;
	onOtherModel: () => void;
	onHide: () => void;
}) {
	const t = useT();
	const editor = useEditor();
	const s = run.sample;
	const before = s?.beforeAssetId ? editor.media.getAssets().find((a) => a.id === s.beforeAssetId) : undefined;
	const [side, setSide] = useState<"before" | "after">("after");
	if (!s) return null;
	const from = (s.beforeStart ?? 0) + s.from;
	const url = side === "before" && before?.url ? `${before.url}#t=${from.toFixed(2)},${(from + Math.max(0.1, s.to - s.from)).toFixed(2)}` : studioApi.fileUrl(s.fileId);
	const title = falModel(s.model)?.title ?? s.model;
	// the sample on the one result card (gen-card.tsx): the primary act is the whole run with its price
	return (
		<GenCard
			kind="video"
			state="done"
			name={t("Sample")}
			meta={[<span key="m" data-no-translate>{title}</span>, s.cost ? usd(s.cost) : ""].filter((x) => x !== "")}
			url={url}
			attrs={{ "data-lipsync-sample": "" }}
			onAdd={onWhole}
			addLabel={wholePrice ? `${t("Make the whole")} · ${wholePrice}` : t("Make the whole")}
			addAttrs={{ "data-sample-whole": "" }}
			playAttrs={{ "data-sample-play": "" }}
			moreItems={[{ label: "Another model", onSelect: onOtherModel, attrs: { "data-sample-other": "" } }]}
			onRemove={onHide}
			removeAttrs={{ "data-sample-hide": "" }}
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
					{title !== wholeModel && (
						<span className="text-muted-foreground text-[11px] leading-4" data-sample-model-note>
							{t("The sample is made by")} <span data-no-translate>{title}</span>; {t("the whole by")} <span data-no-translate>{wholeModel}</span>
						</span>
					)}
					{reuse && (
						<span className="text-muted-foreground text-[11px] leading-4" data-sample-reuse>
							{t("Sample seconds aren’t paid twice")}
						</span>
					)}
				</>
			}
		/>
	);
}

"use client";

// A node's qualifier: the picker (a click or a drag on the player picks the colours the node gets; ⇧ adds to them,
// ⌥ takes them out), the Hue / Saturation / Luminance ranges, Invert, Matte blur, Black and White clip, and the key's
// views on the player (Matte, Highlight — the player only, never the file).
import { ColorPickerIcon } from "@hugeicons/core-free-icons";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { type ColorEdit, ColorSlider } from "@/effects/components/color-controls";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { useMotionStore } from "@/motion/store";
import { isTrackLocked } from "@/timeline/track-lock";
import type { ParamValues } from "@/params";
import { cn } from "@/utils/ui";
import type { GradeTarget } from "../edit";
import { QUALIFIER_NUMBERS, qualifierOn, VIEW_HIGHLIGHT, VIEW_MATTE, VIEW_OFF } from "./params";
import { RangeBar } from "./range-bar";
import { useSecondaries } from "./view";
import { COLOR_MASK_TRACK_KEY, colorMaskJob, colorMaskTrack } from "./tracked-mask";

export const iconButton = (active: boolean) =>
	cn(
		"grid size-6 shrink-0 cursor-pointer place-items-center rounded-[4px]",
		active ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
	);

export function Qualifier({ target, nodeId, params, edit }: { target: GradeTarget; nodeId: string; params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const pick = useSecondaries((s) => s.pick);
	const setPick = useSecondaries((s) => s.setPick);
	const view = useSecondaries((s) => (s.view && s.view.nodeId === nodeId ? s.view.view : VIEW_OFF));
	const setView = useSecondaries((s) => s.setView);
	const on = qualifierOn(params);
	const locked = useEditor((editor) => isTrackLocked(editor.timeline.getTrackById({ trackId: target.trackId })), ["timeline", "scenes"]);
	const running = useMotionStore((state) => state.jobs[colorMaskJob(target.element.id, nodeId)]);
	const hasTrack = !!colorMaskTrack(params);
	const video = target.element.type === "video";
	const tracking = pick === "track";
	const selecting = video && on && !locked;
	// leaving the palette (or the node) ends the picking and the view: nothing stays on the player unseen
	useEffect(
		() => () => {
			const s = useSecondaries.getState();
			if (s.pick === "qualifier" || s.pick === "track") s.setPick(null);
			if (s.view?.nodeId === nodeId) s.setView(null);
		},
		[nodeId],
	);
	const slider = (key: string, label: string) => {
		const [neutral, min, max, step] = QUALIFIER_NUMBERS[key];
		return <ColorSlider label={t(label)} paramKey={key} params={params} edit={edit} min={min} max={max} step={step} neutral={neutral} />;
	};
	return (
		<div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto py-2" data-grade-qualifier>
			<div className="flex h-7 items-center gap-2 px-4">
				<Switch checked={on} aria-label={t("Color Mask")} data-grade-qualifier-on={on ? "on" : "off"} onCheckedChange={(checked) => edit.apply({ qOn: checked })} />
				<button
					type="button"
					data-grade-pick="qualifier"
					aria-pressed={pick === "qualifier"}
					title={t("Pick a colour in the player")}
					aria-label={t("Pick a colour in the player")}
					className={iconButton(pick === "qualifier")}
					onClick={() => setPick(pick === "qualifier" ? null : "qualifier")}
				>
					<HugeiconsIcon icon={ColorPickerIcon} className="size-3.5" />
				</button>
				<span className="min-w-0 flex-1" />
				<Segmented<string>
					aria-label={t("View")}
					value={String(view)}
					onValueChange={(v) => setView({ elementId: target.element.id, nodeId, view: Number(v) })}
					items={[
						{ value: String(VIEW_OFF), label: t("Off") },
						{ value: String(VIEW_MATTE), label: t("Matte") },
						{ value: String(VIEW_HIGHLIGHT), label: t("Highlight") },
					]}
					itemProps={(v) => ({ "data-grade-view": v })}
				/>
				<button
					type="button"
					data-grade-qualifier-invert
					aria-pressed={params.qInvert === true}
					className={cn("h-6 shrink-0 cursor-pointer rounded-[4px] px-1.5 text-[11px]", params.qInvert === true ? "bg-primary/20 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}
					onClick={() => edit.apply({ qInvert: params.qInvert !== true, qOn: true })}
				>
					{t("Invert")}
				</button>
			</div>
			{video && (
				<div className="flex flex-wrap items-center gap-2 px-4 pb-1" data-grade-mask-tracking>
					<Button type="button" size="sm" variant={tracking ? "secondary" : "outline"} disabled={!selecting || running?.status === "running"} aria-pressed={tracking} data-grade-track-color-mask onClick={() => setPick(tracking ? null : "track")}>
						{t(hasTrack ? "Track Color Mask Again" : "Track Color Mask")}
					</Button>
					{running?.status === "running" && <Button type="button" size="sm" variant="ghost" onClick={running.cancel}>{t("Cancel")}</Button>}
					{hasTrack && running?.status !== "running" && <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => edit.apply({ [COLOR_MASK_TRACK_KEY]: "" })}>{t("Remove mask tracking")}</Button>}
					<span role="status" className="text-muted-foreground text-[11px]">
						{running?.status === "running" ? t(running.stage ?? "Tracking") : tracking ? t("Drag a box around the subject in the viewer.") : !on ? t("Pick a colour or enable the mask to track it.") : hasTrack ? t("Mask tracking is applied") : ""}
					</span>
				</div>
			)}
			<RangeBar kind="hue" label={t("Hue")} params={params} edit={edit} />
			<RangeBar kind="sat" label={t("Saturation")} params={params} edit={edit} />
			<RangeBar kind="lum" label={t("Luminance")} params={params} edit={edit} />
			{slider("qBlur", "Matte blur")}
			{slider("qBlackClip", "Black clip")}
			{slider("qWhiteClip", "White clip")}
		</div>
	);
}

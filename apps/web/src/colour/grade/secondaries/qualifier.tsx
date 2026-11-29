"use client";

// A node's qualifier: the picker (a click or a drag on the player picks the colours the node gets; ⇧ adds to them,
// ⌥ takes them out), the Hue / Saturation / Luminance ranges, Invert, Matte blur, Black and White clip, and the key's
// views on the player (Matte, Highlight — the player only, never the file).
import { ColorPickerIcon } from "@hugeicons/core-free-icons";
import { useEffect } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { type ColorEdit, ColorSlider } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import type { ParamValues } from "@/params";
import { cn } from "@/utils/ui";
import type { GradeTarget } from "../edit";
import { QUALIFIER_NUMBERS, qualifierOn, VIEW_HIGHLIGHT, VIEW_MATTE, VIEW_OFF } from "./params";
import { RangeBar } from "./range-bar";
import { useSecondaries } from "./view";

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
	// leaving the palette (or the node) ends the picking and the view: nothing stays on the player unseen
	useEffect(
		() => () => {
			const s = useSecondaries.getState();
			if (s.pick === "qualifier") s.setPick(null);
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
				<Switch checked={on} aria-label={t("Qualifier")} data-grade-qualifier-on={on ? "on" : "off"} onCheckedChange={(checked) => edit.apply({ qOn: checked })} />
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
			<RangeBar kind="hue" label={t("Hue")} params={params} edit={edit} />
			<RangeBar kind="sat" label={t("Saturation")} params={params} edit={edit} />
			<RangeBar kind="lum" label={t("Luminance")} params={params} edit={edit} />
			{slider("qBlur", "Matte blur")}
			{slider("qBlackClip", "Black clip")}
			{slider("qWhiteClip", "White clip")}
		</div>
	);
}

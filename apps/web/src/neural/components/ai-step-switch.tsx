"use client";

// The on/off of an AI step on a clip, in that tool's own section (docs/EDITOR-MAP.md: a modification never silently
// replaces the clip). An AI step makes a new file from the clip's media; the clip keeps the media it was made from, so
// the switch shows the result (on) or the clip as it was (off). Removing an earlier step recomputes every later step
// from the nearest kept source in the same order (one ⌘Z restores the previous chain).
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { TimelineElement } from "@/timeline";
import { aiStepsOf, removeAiStep, toggleAiResult } from "../apply";
import { FAMILIES, type NeuralFamilyId, neuralEffect } from "../catalog";

export function AiStepSwitch({ element, trackId, families }: { element: TimelineElement; trackId: string; families: readonly NeuralFamilyId[] }) {
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	if (element.type !== "video" && element.type !== "image" && !(element.type === "audio" && element.sourceType === "upload")) return null;
	const steps = aiStepsOf(assets, element);
	// every step of these families (an old Enhance → Upscale chain shows both in «Picture quality»)
	const mine = steps.flatMap((step, index) => {
		const family = step.neural ? neuralEffect(step.neural.effect)?.family : undefined;
		return family && families.includes(family) ? [index] : [];
	});
	if (mine.length === 0) return null;
	return (
		<>
			{mine.map((index) => (
				<StepSwitch key={steps[index].id} element={element} trackId={trackId} steps={steps} index={index} />
			))}
		</>
	);
}

function StepSwitch({ element, trackId, steps, index }: { element: Parameters<typeof aiStepsOf>[1]; trackId: string; steps: ReturnType<typeof aiStepsOf>; index: number }) {
	const t = useT();
	const step = steps[index];
	const last = index === steps.length - 1;
	const on = !(last && element.aiOff === step.id);
	const later = steps.length - 1 - index;
	const effect = step.neural && neuralEffect(step.neural.effect);
	const onSound = effect && FAMILIES[effect.family].tool === "audio";
	const remove = () => void removeAiStep(trackId, element.id, step.id);
	const flip = () => {
		if (last) toggleAiResult(trackId, element.id);
		else remove();
	};
	return (
		<div className="bg-accent/50 flex flex-col gap-1 rounded-md px-2.5 py-1.5" data-ai-step={step.neural?.effect} data-ai-step-on={on ? "on" : "off"}>
			<div className="flex items-center justify-between gap-2">
				<span className="min-w-0 truncate text-xs font-medium">{t(step.neural?.label ?? step.name)}</span>
				<div className="flex shrink-0 items-center gap-2">
					<Switch aria-label={t("Show the result")} checked={on} onCheckedChange={flip} data-ai-step-switch="" />
					{onSound && (
						<button type="button" className="text-muted-foreground hover:text-foreground text-[11px]" onClick={remove} data-ai-step-remove="">
							{t("Remove")}
						</button>
					)}
				</div>
			</div>
			<span className="text-muted-foreground text-[11px] leading-snug">
				{later > 0
					? t("Made as a new file. Off recomputes the {n} later AI step(s) without it (⌘Z restores the chain).", { n: later })
					: on
						? t("Made as a new file; your original is kept. Switch off to see the clip without it.")
						: t("Off: the clip shows your original. Switch on to see the result again.")}
			</span>
		</div>
	);
}

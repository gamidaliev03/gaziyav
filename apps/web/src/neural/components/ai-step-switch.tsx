"use client";

import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { TimelineElement } from "@/timeline";
import { aiStepsOf, removeAiStep, toggleAiResult } from "../apply";
import { type NeuralFamilyId, neuralEffect } from "../catalog";

export function RemoveBakedEffectButton({ name, earlier, disabled, onRemove }: {
	name: string;
	earlier: boolean;
	disabled?: boolean;
	onRemove: () => void;
}) {
	const t = useT();
	return (
		<button
			type="button"
			className="text-muted-foreground hover:text-foreground shrink-0 px-1 text-[11px] disabled:opacity-40"
			aria-label={t("Remove {name}", { name })}
			title={t(earlier ? "Remove and recalculate later effects" : "Remove this effect")}
			disabled={disabled}
			onClick={onRemove}
			data-ai-step-remove=""
		>
			{t("Remove")}
		</button>
	);
}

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
	const on = element.aiOff !== step.id;
	const name = t(step.neural?.label ?? step.name);
	const [updating, setUpdating] = useState(false);
	const remove = async () => {
		setUpdating(true);
		try {
			await removeAiStep(trackId, element.id, step.id);
		} finally {
			setUpdating(false);
		}
	};
	return (
		<div className="bg-accent/50 flex flex-col gap-1 rounded-md px-2.5 py-1.5" data-ai-step={step.neural?.effect} data-ai-step-on={on ? "on" : "off"}>
			<div className="flex items-center justify-between gap-2">
				<span className="min-w-0 truncate text-xs font-medium">{name}</span>
				<div className="flex shrink-0 items-center gap-2">
					{last && <Switch aria-label={t("Show the result")} title={t(on ? "Show the clip without it (the result is kept)" : "Show the result")} checked={on} disabled={updating} onCheckedChange={() => toggleAiResult(trackId, element.id)} data-ai-step-switch="" />}
					<RemoveBakedEffectButton name={name} earlier={!last} disabled={updating} onRemove={() => void remove()} />
				</div>
			</div>
		</div>
	);
}

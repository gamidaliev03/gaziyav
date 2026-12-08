"use client";

// The Stabilize level renders a clip-local motion copy. Removing an earlier level rebuilds the later effects.
import { toast } from "sonner";
import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/i18n";
import { setStabilize, stabilizeOf, type StabilizeLevel } from "@/motion/client";
import { MotionJobLine } from "@/motion/components/speed-sections";
import { jobFor, useMotionStore } from "@/motion/store";
import { removeAiStep } from "@/neural/apply";
import { RemoveBakedEffectButton } from "@/neural/components/ai-step-switch";
import type { VideoElement } from "@/timeline";
import { InspectorGroup, InspectorRow, Segmented } from "../components/inspector-ui";

const LEVELS: Array<{ value: StabilizeLevel; label: string; title: string }> = [
	{ value: "recommended", label: "Recommended", title: "Recommended: smooth camera, a little zoom" },
	{ value: "mincrop", label: "Min crop", title: "Minimum crop: keeps most of the picture, smooths less" },
	{ value: "most", label: "Most stable", title: "Most stable: the steadiest picture, zooms in more" },
];

export function StabilizeSection({ element, trackId }: { element: VideoElement; trackId: string }) {
	const t = useT();
	const jobs = useMotionStore((s) => s.jobs);
	const job = jobFor(jobs, element.id, "stabilize");
	const [updating, setUpdating] = useState(false);
	const busy = updating || job?.status === "running";
	const link = stabilizeOf(element);
	const update = async (action: () => Promise<boolean>) => {
		setUpdating(true);
		try {
			await action();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setUpdating(false);
		}
	};
	const run = (level: StabilizeLevel | null) => void update(() => setStabilize(element.id, level));
	const name = t("Stabilize");
	const hint = link ? t(link.enabled ? "Show the clip without it (the result is kept)" : "Show the result") : t("Smooth camera movement");
	return (
		<InspectorGroup
			id="stabilize"
			title={name}
			defaultOpen={false}
			trailing={
				<div className="flex items-center gap-2">
					{!link?.earlier && (
						<Switch aria-label={name} title={hint} data-stabilize={link?.enabled ? link.level : "off"} checked={link?.enabled ?? false} disabled={busy}
							onCheckedChange={(on) => run(on ? link?.level ?? "recommended" : null)} />
					)}
					{link && <RemoveBakedEffectButton name={name} earlier={link.earlier} disabled={busy}
						onRemove={() => void update(() => removeAiStep(trackId, element.id, link.step.id))} />}
				</div>
			}
		>
			<div className="flex flex-col gap-2" data-stabilize-section>
				<InspectorRow rowId="stabilize.level" label="Level" isDefault={link?.level !== "mincrop" && link?.level !== "most"} onReset={!busy ? () => run("recommended") : undefined} stackWhenNarrow>
					<Segmented<StabilizeLevel | "">
						label="Stabilization level"
						value={link?.level ?? ""}
						options={LEVELS}
						onChange={(level) => {
							if (level && !busy) run(level);
						}}
					/>
				</InspectorRow>
				{(job?.status === "running" || job?.status === "error") && <MotionJobLine job={job} onRetry={() => run(link?.level ?? "recommended")} />}
			</div>
		</InspectorGroup>
	);
}

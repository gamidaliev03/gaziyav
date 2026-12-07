"use client";

// The generation that is running now, in one line right under Generate: its model, the progress (or «Queued») and Stop —
// where the person is looking after the press. The card with the same job lies among the results under the form, often
// below the panel's edge (check-ai D6, 06.11: after Generate nothing seemed to happen).
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { modelPreparationStage } from "@/modal/preparation-stage";
import { jobModelId, modelName, usePoint } from "../client";

export function preparationStatus(stage: string | undefined, t: ReturnType<typeof useT>) {
	const info = modelPreparationStage(stage);
	if (!info) return;
	const detail = info.total != null && info.ready != null ? t("{ready}/{total} files ready", { ready: info.ready, total: info.total }) : undefined;
	return { label: t(info.label), detail };
}

export function ActiveJobLine({ kind }: { kind?: "video" | "image" | "audio" }) {
	const t = useT();
	const job = usePoint((s) => s.jobs.find((j) => (j.state === "queued" || j.state === "running") && (!kind || j.kind === kind)));
	if (!job) return null;
	const stop = () => void usePoint.getState().cancel(job.id).catch((e) => toast.error((e as Error).message));
	const preparation = preparationStatus(job.stage, t);
	const label = preparation?.label ?? (job.stage ? t(job.stage) : t(job.state === "queued" ? "Queued" : "Generating"));
	const percent = job.state === "queued" ? job.startPct : job.progress;
	const detail = preparation
		? preparation.detail
		: typeof percent === "number" && percent > 0 && !label.includes("%") ? `${percent}%` : undefined;
	const model = modelName(jobModelId(job));
	return (
		<div className="flex items-start gap-2 text-[11px]" data-point-active={job.id}>
			<Spinner className="mt-0.5 size-3 shrink-0" />
			<div className="min-w-0 flex-1">
				<div role="status" className="flex flex-wrap items-baseline gap-x-1.5 leading-4" data-point-active-progress data-point-active-stage={job.stage ?? ""}>
					<span className="min-w-0 break-words">{label}</span>
					{detail && <span className="text-muted-foreground whitespace-nowrap tabular-nums">{detail}</span>}
				</div>
				<div className="text-muted-foreground truncate" title={model}>{model}</div>
			</div>
			<button type="button" className="text-muted-foreground hover:text-foreground shrink-0 underline underline-offset-2" onClick={stop} data-point-active-stop>
				{t("Stop")}
			</button>
		</div>
	);
}

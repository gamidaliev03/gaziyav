"use client";

// The generation that is running now, in one line right under Generate: its model, the progress (or «Queued») and Stop —
// where the person is looking after the press. The card with the same job lies among the results under the form, often
// below the panel's edge (check-ai D6, 06.11: after Generate nothing seemed to happen).
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { modelPreparationStage } from "@/modal/preparation-stage";
import { cn } from "@/utils/ui";
import { jobModelId, type Kind, modelName, type PointJob, usePoint } from "../client";

export function preparationStatus(stage: string | undefined, t: ReturnType<typeof useT>) {
	const info = modelPreparationStage(stage);
	if (!info) return;
	const detail = info.total != null && info.ready != null ? t("{ready}/{total} files ready", { ready: info.ready, total: info.total }) : undefined;
	return { label: t(info.label), detail };
}

/** A stopped local wait may still have an accepted receipt; keep the card so Retry can follow it. */
export function dismissStoppedPointJob(job: PointJob | undefined): boolean {
	if (job?.state !== "failed" || job.error !== "Cancelled" || job.canResume) return false;
	const modal = (job.backend ?? job.input?.backend) === "modal";
	return !(modal && (job.chargePending || (job.chargedUsd ?? 0) > 0));
}

export function pointJobActivity(job: PointJob, t: ReturnType<typeof useT>) {
	const preparation = preparationStatus(job.stage, t);
	const queued = job.state === "queued" || !!preparation;
	const label = preparation?.label ?? (job.stage ? t(job.stage) : t(queued ? "Queued" : "Generating"));
	const percent = queued ? (jobModelId(job).startsWith("own/") ? job.startPct : undefined) : job.progress;
	const detail = preparation
		? preparation.detail
		: typeof percent === "number" && percent > 0 && !label.includes("%") ? `${percent}%` : undefined;
	return { queued, label, detail };
}

export function pointProjectActivity(jobs: PointJob[], projectId: string, kind: Kind | undefined, t: ReturnType<typeof useT>) {
	const active = jobs
		.filter((j) => j.projectId === projectId && (!kind || j.kind === kind) && (j.state === "queued" || j.state === "running"))
		.map((job) => ({ job, ...pointJobActivity(job, t) }));
	const running = active.filter((job) => !job.queued);
	return { lead: running[0] ?? active[0], running: running.length, queued: active.length - running.length };
}

export function ActiveJobLine({ kind }: { kind?: Kind }) {
	const t = useT();
	const projectId = useEditor((editor) => editor.project.getActiveOrNull()?.metadata.id ?? "", ["project"]);
	const jobs = usePoint((s) => s.jobs);
	const { lead, running, queued } = pointProjectActivity(jobs, projectId, kind, t);
	if (!lead) return null;
	const { job, label, detail, queued: isQueued } = lead;
	const stop = () => void usePoint.getState().cancel(job.id).catch((e) => toast.error((e as Error).message));
	const counts = running + queued > 1
		? [running ? t("{count} generating", { count: running }) : "", queued ? t("{count} queued", { count: queued }) : ""].filter(Boolean).join(" · ")
		: "";
	const model = modelName(jobModelId(job));
	return (
		<div
			className={cn(
				"flex items-start gap-2 rounded-xl border px-2.5 py-1.5 text-[11px]",
				isQueued
					? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]"
					: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]",
			)}
			data-point-active={job.id}
			data-point-active-state={isQueued ? "queued" : "running"}
		>
			<Spinner className={cn("mt-0.5 size-3.5 shrink-0", isQueued ? "text-caution" : "text-[var(--gz-ai)]")} />
			<div className="min-w-0 flex-1">
				<div role="status" className="flex flex-wrap items-baseline gap-x-1.5 leading-4" data-point-active-progress data-point-active-stage={job.stage ?? ""}>
					<span className="text-foreground min-w-0 font-medium break-words">{label}</span>
					{detail && <span className={cn("font-medium whitespace-nowrap tabular-nums", isQueued ? "text-caution" : "text-[var(--gz-ai)]")}>{detail}</span>}
				</div>
				<div className="text-muted-foreground truncate" title={model}>{model}</div>
				{counts && <div className="text-muted-foreground tabular-nums" data-point-active-counts>{counts}</div>}
			</div>
			<button
				type="button"
				className="text-muted-foreground hover:text-destructive shrink-0 cursor-pointer rounded px-1 font-medium underline underline-offset-2 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none"
				onClick={stop}
				data-point-active-stop
			>
				{t("Stop")}
			</button>
		</div>
	);
}

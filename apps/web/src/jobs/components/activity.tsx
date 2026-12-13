"use client";

// The top bar's one activity icon and its list (docs/CRAFT.md §9): a ring that is the running jobs' aggregate progress
// (the same figure as the Dock bar), breathing while nothing is measured, one tick when something finishes, a clear
// error indicator on failure. Uses D1 semantic tokens (--gz-ai for AI jobs, --primary for render/media, --constructive
// for verified completion, --caution for verifying/unverified, --destructive for failed) and respects reduced motion.
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	AiMagicIcon,
	Alert02Icon,
	Cancel01Icon,
	Download04Icon,
	Image02Icon,
	Mic01Icon,
	MusicNote01Icon,
	RefreshIcon,
	Tick02Icon,
	Upload04Icon,
	Video01Icon,
} from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Spinner } from "@/components/ui/spinner";
import { isExportVerifiedDone, resolveExportStage } from "@/export/stage";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { aggregateProgress, type Job, jobCenter, useJobsStore } from "../store";
import { Still } from "./pending-media";

const AI_JOB_KINDS = new Set<Job["kind"]>(["lipsync", "voice", "montage", "transcribe"]);

/** True when a job represents an AI operation (uses D1 calm --gz-ai accent rather than render/media --primary). */
export function isAiJob(job: Pick<Job, "kind" | "by">): boolean {
	return job.by === "claude" || AI_JOB_KINDS.has(job.kind);
}

/** True when a finished job genuinely completed (never true for unverified/verifying/inconclusive/invalid/awaiting-Save exports). */
export function isTruthfulDone(job: Job): boolean {
	if (job.status !== "done") return false;
	if (job.verification === "verifying" || job.verification === "inconclusive" || job.verification === "invalid") return false;
	if (job.kind === "export") return isExportVerifiedDone(job);
	return true;
}

/** Retries a job row without deleting inconclusive verification jobs that update in-place via `runId`. */
export function retryJobRow(job: Job): void {
	if (job.verification !== "inconclusive") jobCenter.remove(job.id);
	job.retry?.();
}

/** The ring: idle shows `idle` (the bar's own quiet glyph) with zero infinite motion. */
export function ActivityRing({
	busy,
	failed,
	idle,
	tone,
}: {
	busy: boolean;
	failed: boolean;
	idle: ReactNode;
	tone?: "primary" | "ai";
}) {
	const p = useJobsStore((s) => aggregateProgress(s.jobs));
	const inferredTone = useJobsStore((s) => {
		const runningJobs = s.jobs.filter((j) => j.status === "running");
		return runningJobs.length > 0 && runningJobs.every(isAiJob) ? ("ai" as const) : ("primary" as const);
	});
	const done = useJobsStore((s) => s.jobs.filter(isTruthfulDone).length);
	const [tick, setTick] = useState(0);
	const seen = useRef(done);
	useEffect(() => {
		if (done > seen.current) setTick((n) => n + 1);
		seen.current = done;
	}, [done]);
	// the tick takes the idle glyph's place for its 900 ms, then the bar is quiet again
	const [ticking, setTicking] = useState(false);
	useEffect(() => {
		if (!tick) return;
		setTicking(true);
		const timer = setTimeout(() => setTicking(false), 900);
		return () => clearTimeout(timer);
	}, [tick]);
	const running = p !== null || busy;
	const measured = p !== null && p >= 0;
	const ringTone = tone ?? inferredTone;

	return (
		<span
			className="relative grid size-4 place-items-center"
			data-activity-ring={measured ? Math.round((p ?? 0) * 100) : running ? "" : "idle"}
			data-activity-tone={ringTone}
		>
			{running ? (
				<svg
					viewBox="0 0 16 16"
					className={cn(
						"size-4 -rotate-90",
						!measured &&
							"animate-[gz-breathe_1.6s_ease-in-out_infinite] motion-reduce:animate-none! [[data-gz-motion=reduced]_&]:animate-none!",
					)}
					aria-hidden="true"
				>
					<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
					<circle
						cx="8"
						cy="8"
						r="6"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						pathLength={1}
						strokeDasharray="1"
						// paint only, no layout (CRAFT.md §8)
						style={{
							strokeDashoffset: measured ? 1 - Math.max(0.02, p ?? 0) : 0.75,
							transition: "stroke-dashoffset var(--gz-t3) var(--gz-ease)",
						}}
						className={cn(
							"motion-reduce:transition-none! [[data-gz-motion=reduced]_&]:transition-none!",
							ringTone === "ai" ? "text-[var(--gz-ai)]" : "text-primary",
						)}
					/>
				</svg>
			) : ticking ? null : (
				idle
			)}
			{ticking && !running && (
				<span
					key={tick}
					className="text-constructive absolute inset-0 grid animate-[gz-tick_900ms_cubic-bezier(0.22,1,0.36,1)_1_forwards] place-items-center motion-reduce:animate-none! [[data-gz-motion=reduced]_&]:animate-none!"
					data-activity-tick
				>
					<HugeiconsIcon icon={Tick02Icon} className="size-3.5" />
				</span>
			)}
			{failed && (
				<span
					className="bg-destructive absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-1 ring-background"
					data-activity-failed
				/>
			)}
		</span>
	);
}

const KIND_ICON = {
	voice: Mic01Icon,
	export: Upload04Icon,
	lipsync: AiMagicIcon,
	montage: AiMagicIcon,
	youtube: Video01Icon,
	transcribe: Mic01Icon,
	other: AiMagicIcon,
} as const;

/** Shows where a job's result lives: its Media item (on its way or landed), its panel, or its own reveal. */
export function revealJob(job: Job) {
	if (job.reveal) return job.reveal();
	const media = job.place?.media;
	const panel = useAssetsPanelStore.getState();
	if (media) {
		if (job.status === "done") return panel.requestRevealMedia(media.assetId);
		panel.setActiveTab("media");
		requestAnimationFrame(() => document.querySelector(`[data-pending-media="${media.assetId}"]`)?.scrollIntoView({ block: "nearest" }));
		return;
	}
	if (job.tab) panel.setActiveTab(job.tab);
}

/** One job in the list, as its object: a mini tile with semantic D1 tone, tabular-nums progress, and immediate stop/retry controls. */
export function JobObjectRow({ job, onReveal, children }: { job: Job; onReveal: () => void; children?: ReactNode }) {
	const t = useT();
	const media = job.place?.media;
	const ai = isAiJob(job);
	const running = job.status === "running";
	const cancelled = job.status === "cancelled";
	const failed = job.status === "error" || (job.status === "done" && job.verification === "invalid");
	const verifying =
		(running && (job.verification === "verifying" || job.stage === "Checking the file")) ||
		(job.status === "done" && job.verification === "verifying");
	const inconclusive = job.status === "done" && job.verification === "inconclusive";
	const exportStage = job.kind === "export" ? resolveExportStage({ job }) : null;
	const saving = exportStage?.kind === "saving";
	const downloadStarted = exportStage?.kind === "download-started";
	const unverified = exportStage?.kind === "unverified";
	const verifiedDone = isTruthfulDone(job);
	const known = running && !verifying && job.progress != null && Number.isFinite(job.progress);
	const p = verifiedDone ? 1 : failed ? 0 : known ? Math.max(0, Math.min(1, job.progress as number)) : 0;
	const glyph = media
		? media.type === "audio"
			? MusicNote01Icon
			: media.type === "image"
				? Image02Icon
				: Video01Icon
		: (KIND_ICON[job.kind] ?? AiMagicIcon);

	const tone = failed
		? "error"
		: inconclusive || unverified || verifying || cancelled
			? "caution"
			: verifiedDone
				? "done"
				: ai
					? "ai"
					: "primary";

	const tileSurface =
		tone === "error"
			? "border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] text-destructive"
			: tone === "caution"
				? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution"
				: tone === "done"
					? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive"
					: tone === "ai"
						? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
						: "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary";

	const barFill = ai ? "bg-[var(--gz-ai)]" : "bg-primary";
	const stageLabel = verifying ? t(job.stage || "Checking the file") : running && job.stage ? t(job.stage) : null;

	return (
		<div
			className={cn(
				"group flex flex-col gap-1 px-3 py-2 transition-colors hover:bg-[var(--gz-hover)]",
				failed && "bg-[var(--gz-err-soft)]/50",
			)}
			data-job={job.id}
			data-job-status={job.status}
			data-job-tone={tone}
		>
			<div className="flex items-center gap-2.5">
				<button
					type="button"
					className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:ring-2 focus-visible:outline-hidden"
					title={failed && job.message ? job.message : job.stage ? `${job.title} — ${t(job.stage)}` : job.messageTitle ?? job.title}
					onClick={() => {
						revealJob(job);
						onReveal();
					}}
				>
					<span className={cn("relative size-7 shrink-0 overflow-hidden rounded-md border", media ? "border-[var(--gz-line-in)] bg-[var(--gz-well)]" : tileSurface)}>
						<span
							className={cn(
								"absolute inset-0 motion-reduce:transition-none! [[data-gz-motion=reduced]_&]:transition-none!",
								running &&
									!known &&
									!verifying &&
									"animate-[gz-breathe_1.6s_ease-in-out_infinite] motion-reduce:animate-none! [[data-gz-motion=reduced]_&]:animate-none!",
								failed && "opacity-55",
							)}
							style={media ? { filter: `grayscale(${1 - p})`, transition: "filter var(--gz-t3) var(--gz-ease)" } : undefined}
						>
							{media ? (
								<Still still={media.still} type={media.type} />
							) : (
								<span className="absolute inset-0 grid place-items-center">
									<HugeiconsIcon icon={glyph} className="size-3.5" />
								</span>
							)}
						</span>
						{known && (
							<span
								className={cn(
									"absolute inset-x-0 bottom-0 h-0.5 origin-left motion-reduce:transition-none! [[data-gz-motion=reduced]_&]:transition-none!",
									barFill,
								)}
								style={{ transform: `scaleX(${p})`, transition: "transform var(--gz-t3) var(--gz-ease)" }}
							/>
						)}
					</span>
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className={cn("flex min-w-0 items-center gap-1.5 text-sm leading-tight", !running && !failed && "text-foreground/85")} data-no-translate>
							<span className="truncate font-medium">{job.title}</span>
							{job.by === "claude" && (
								<span
									className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]"
									data-job-by="claude"
								>
									{t("by Claude")}
								</span>
							)}
						</span>
						{stageLabel && (
							<span
								className={cn("truncate text-xs tabular-nums", verifying ? "text-caution font-medium" : "text-muted-foreground")}
								data-job-stage
							>
								{stageLabel}
							</span>
						)}
						{failed && job.message && (
							<span className="text-destructive line-clamp-2 text-xs leading-snug break-words" data-job-why>
								{job.message}
							</span>
						)}
						{!running && !verifying && !failed && job.message && (
							<span
								className={cn("truncate text-xs leading-snug tabular-nums", inconclusive || unverified ? "text-caution font-medium" : "text-muted-foreground")}
								data-job-message
							>
								{job.message}
							</span>
						)}
					</span>
					{known && (
						<span
							className={cn("shrink-0 text-xs font-medium tabular-nums", ai ? "text-[var(--gz-ai)]" : "text-primary")}
							data-job-percent
						>
							{Math.min(99, Math.floor(p * 100))}%
						</span>
					)}
					{verifying && (
						<span className="text-caution grid size-5 shrink-0 place-items-center" data-job-verifying aria-label={t("Checking the file")}>
							<Spinner className="size-3.5" />
						</span>
					)}
					{verifiedDone && (
						<span
							className="text-constructive grid size-5 shrink-0 place-items-center rounded-full bg-[var(--gz-ok-soft)]"
							data-job-done-badge
							aria-label={t("Done")}
						>
							<HugeiconsIcon icon={Tick02Icon} className="size-3.5" />
						</span>
					)}
					{(inconclusive || unverified) && (
						<span
							className="text-caution grid size-5 shrink-0 place-items-center rounded-full bg-[var(--gz-warn-soft)]"
							data-job-warn-badge
							aria-label={t(unverified ? "Not verified" : "Saved (not verified)")}
						>
							<HugeiconsIcon icon={Alert02Icon} className="size-3.5" />
						</span>
					)}
					{cancelled && (
						<span
							className="text-caution grid size-5 shrink-0 place-items-center rounded-full bg-[var(--gz-warn-soft)]"
							data-job-cancelled-badge
							aria-label={t("Cancelled")}
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
						</span>
					)}
					{(saving || downloadStarted) && (
						<span
							className="text-primary grid size-5 shrink-0 place-items-center rounded-full bg-[var(--gz-accent-soft)]"
							data-job-saving-badge={saving ? "" : undefined}
							data-job-download-badge={downloadStarted ? "" : undefined}
							aria-label={t(downloadStarted ? "Download started" : "Rendered")}
						>
							<HugeiconsIcon icon={Download04Icon} className="size-3.5" />
						</span>
					)}
					{failed && (
						<span
							className="text-destructive grid size-5 shrink-0 place-items-center rounded-full bg-[var(--gz-err-soft)]"
							data-job-error-badge
							aria-label={t("Failed")}
						>
							<HugeiconsIcon icon={Alert02Icon} className="size-3.5" />
						</span>
					)}
				</button>
				{(failed || inconclusive) && job.retry && (
					<button
						type="button"
						aria-label={job.retryLabel ?? t("Retry")}
						title={job.message ? `${job.retryLabel ?? t("Retry")} — ${job.message}` : (job.retryLabel ?? t("Retry"))}
						className="text-foreground focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-full transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:outline-hidden"
						onClick={() => retryJobRow(job)}
						data-job-retry
					>
						<HugeiconsIcon icon={RefreshIcon} className="size-3.5" />
					</button>
				)}
				{(running ? !!job.cancel : true) && (
					<button
						type="button"
						aria-label={running ? t("Cancel") : t("Remove")}
						title={running ? t("Cancel") : t("Remove")}
						className={cn(
							"text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-full transition-opacity hover:bg-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-hidden",
							running ? "opacity-80 group-hover:opacity-100" : "opacity-0 group-hover:opacity-100",
						)}
						onClick={() => {
							// instant to the eye (CRAFT.md §6)
							if (running) job.cancel?.();
							jobCenter.remove(job.id);
						}}
						data-job-close
					>
						<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
					</button>
				)}
			</div>
			{children}
		</div>
	);
}

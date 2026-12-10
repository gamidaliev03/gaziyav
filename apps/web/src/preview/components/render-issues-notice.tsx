"use client";

import type { RenderIssue } from "@/services/renderer/compositor/types";
import { t } from "@/i18n";

export function previewIssuesSignature(issues: readonly RenderIssue[]): string {
	if (issues.length === 0) return "";
	return issues
		.map(
			(i) =>
				`${i.kind}|${i.effectType ?? ""}|${i.effectId ?? ""}|${i.clipId ?? ""}|${i.shader ?? ""}|${i.resource ?? ""}|${i.reason ?? ""}|${i.textureId ?? ""}|${i.message}`,
		)
		.join("\n");
}

/**
 * Non-blocking preview diagnostic badge shown when the current preview frame encountered
 * degraded/invalid render resources (e.g. missing/corrupt custom LUT in RF-02, unavailable
 * transition in RF-04, or shader compile failure in RF-05).
 * Strict exports refuse to proceed with the same typed issue.
 */
export function PreviewRenderIssuesNotice({
	issues,
	onRetry,
	canRetry = true,
	retryAttempts = 0,
	maxRetries = 3,
}: {
	issues: readonly RenderIssue[];
	onRetry?: () => void;
	canRetry?: boolean;
	retryAttempts?: number;
	maxRetries?: number;
}) {
	if (issues.length === 0) return null;
	const primary = issues[0];
	const extra = issues.length - 1;
	const hasShaderFailure = issues.some((issue) => issue.kind === "shader-compile-failed");
	const interactive = hasShaderFailure && Boolean(onRetry);
	return (
		<div
			role="status"
			aria-live="polite"
			data-preview-render-issues=""
			data-issue-kind={primary.kind}
			data-degraded-preview="true"
			className={`${interactive ? "pointer-events-auto" : "pointer-events-none"} bg-background/90 text-foreground border-amber-500/40 absolute bottom-3 left-1/2 z-30 flex max-w-[min(92%,40rem)] -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-1.5 text-xs shadow-md`}
		>
			<span className="size-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
			<span className="truncate" title={primary.message}>
				{primary.message}
			</span>
			{extra > 0 && (
				<span className="text-muted-foreground shrink-0 font-medium">+{extra}</span>
			)}
			{hasShaderFailure && onRetry && canRetry && (
				<button
					type="button"
					data-preview-retry-shader=""
					onClick={onRetry}
					className="bg-primary text-primary-foreground shrink-0 rounded px-2 py-0.5 text-xs font-medium hover:opacity-90"
				>
					{retryAttempts > 0 ? `${t("Retry")} (${retryAttempts}/${maxRetries})` : t("Retry")}
				</button>
			)}
			{hasShaderFailure && onRetry && !canRetry && (
				<span
					data-preview-retry-exhausted=""
					className="text-muted-foreground shrink-0 text-[11px]"
				>
					{t("Disable effect or fix shader")}
				</span>
			)}
		</div>
	);
}

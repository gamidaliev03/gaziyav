"use client";

import type { RenderIssue } from "@/services/renderer/compositor/types";

export function previewIssuesSignature(issues: readonly RenderIssue[]): string {
	if (issues.length === 0) return "";
	return issues
		.map(
			(i) =>
				`${i.kind}|${i.effectType ?? ""}|${i.effectId ?? ""}|${i.clipId ?? ""}|${i.resource ?? ""}|${i.reason ?? ""}|${i.textureId ?? ""}|${i.message}`,
		)
		.join("\n");
}

/**
 * Non-blocking preview diagnostic badge shown when the current preview frame encountered
 * degraded/invalid render resources (e.g. missing or damaged custom LUT data in RF-02).
 * Strict exports refuse to proceed with the same typed issue.
 */
export function PreviewRenderIssuesNotice({ issues }: { issues: readonly RenderIssue[] }) {
	if (issues.length === 0) return null;
	const primary = issues[0];
	const extra = issues.length - 1;
	return (
		<div
			role="status"
			aria-live="polite"
			data-preview-render-issues=""
			data-issue-kind={primary.kind}
			className="pointer-events-none bg-background/90 text-foreground border-amber-500/40 absolute bottom-3 left-1/2 z-30 flex max-w-[min(92%,36rem)] -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-1.5 text-xs shadow-md"
		>
			<span className="size-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
			<span className="truncate" title={primary.message}>
				{primary.message}
			</span>
			{extra > 0 && (
				<span className="text-muted-foreground shrink-0 font-medium">+{extra}</span>
			)}
		</div>
	);
}

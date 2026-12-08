"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";

export function GenerationActions({ onReset, busy, compact, children }: { onReset: () => void; busy: boolean; compact?: boolean; children: ReactNode }) {
	const t = useT();
	return (
		<div className="flex flex-wrap items-center gap-2">
			<div className={compact ? "min-w-0 flex-1 basis-28" : "min-w-0 flex-1 basis-40"}>{children}</div>
			<Button type="button" variant="outline" size="sm" disabled={busy} onClick={onReset} data-point-reset>
				{t("Reset form")}
			</Button>
		</div>
	);
}

export function GenerationProblem({ message, missingReference }: { message: string; missingReference?: boolean }) {
	const t = useT();
	if (!missingReference) return <p className="text-caution text-[11px] leading-4" data-video-problem>{message}</p>;
	return (
		<button
			type="button"
			className="text-caution min-h-6 self-start rounded-sm text-left text-[11px] leading-4 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
			title={message}
			data-video-problem
			data-show-missing-reference
			onClick={(event) => {
				const remove = event.currentTarget.closest("[data-tool-layout]")?.querySelector<HTMLButtonElement>("[data-reference-missing] [data-remove-reference]");
				remove?.focus({ preventScroll: true });
				remove?.scrollIntoView({ block: "center", inline: "nearest" });
			}}
		>
			{t("Show missing reference")}
		</button>
	);
}

export function revealGeneration(id: string) {
	requestAnimationFrame(() => {
		const card = [...document.querySelectorAll<HTMLElement>("[data-point-result]")].find((el) => el.dataset.pointResult === id && el.getClientRects().length);
		card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	});
}

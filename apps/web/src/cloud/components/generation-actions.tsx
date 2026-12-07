"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";

export function GenerationActions({ onReset, busy, children }: { onReset: () => void; busy: boolean; children: ReactNode }) {
	const t = useT();
	return (
		<div className="flex flex-wrap items-center gap-2">
			<div className="min-w-0 flex-1 basis-40">{children}</div>
			<Button type="button" variant="outline" size="sm" disabled={busy} onClick={onReset} data-point-reset>
				{t("Reset form")}
			</Button>
		</div>
	);
}

export function revealGeneration(id: string) {
	requestAnimationFrame(() => {
		const card = [...document.querySelectorAll<HTMLElement>("[data-point-result]")].find((el) => el.dataset.pointResult === id && el.getClientRects().length);
		card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	});
}

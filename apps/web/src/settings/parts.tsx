"use client";

// The house row system of Settings, shared by its tabs and by Settings → Services' two lists.
import { HelpCircleIcon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/i18n";
import { useServices } from "./services-store";

export function ServicesLoadState() {
	const t = useT();
	const failed = useServices((s) => s.loadFailed);
	if (!failed) return <Spinner className="mx-auto my-3" />;
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 py-2" role="status">
			<p className="text-muted-foreground text-sm">{t("Couldn't load service settings.")}</p>
			<Button variant="outline" size="sm" onClick={() => void useServices.getState().load()}>{t("Try again")}</Button>
		</div>
	);
}

/** CapCut's (?) beside a setting: what it does, on hover. */
export function Help({ children }: { children: string }) {
	return (
		<span className="text-muted-foreground inline-flex cursor-help" role="img" title={children} aria-label={children} data-settings-help>
			<HugeiconsIcon icon={HelpCircleIcon} className="size-3.5" />
		</span>
	);
}

/** One CapCut settings row: the name on the left, the control (and CapCut's grey line under it) on the right. */
export function SettingRow({ label, children, note, help }: { label: string; children: ReactNode; note?: ReactNode; help?: string }) {
	const t = useT();
	return (
		// 13rem: CapCut's longest label («Step forward or back many», RU «Большой шаг вперёд или назад») on one line.
		// Lack of room (the rule, 28.11): under 34rem the name stands over its control (one column), never sideways.
		<div className="@container/row">
		<div className="grid grid-cols-[13rem_minmax(0,1fr)] items-start gap-4 py-2.5 @max-[34rem]/row:grid-cols-1 @max-[34rem]/row:gap-1.5" data-setting-row={label}>
			<span className="text-muted-foreground flex items-center gap-1 pt-1.5 text-sm">
				{t(label)}
				{help && <Help>{t(help)}</Help>}
			</span>
			<div className="flex min-w-0 flex-col gap-1.5">
				{children}
				{note && <p className="text-muted-foreground text-xs leading-snug">{note}</p>}
			</div>
		</div>
		</div>
	);
}

/** A headed group of rows on its own card (S3: an object on the sheet), the way General and AI draw theirs: a tab never
 */
export function Group({ title, id, children, aside, className }: { title: string; id: string; children: ReactNode; aside?: ReactNode; className?: string }) {
	const t = useT();
	return (
		<section className="flex flex-col gap-2.5" data-settings-group={id}>
			<div className="flex items-baseline justify-between gap-3">
				<h3 className="text-[13px] font-semibold">{t(title)}</h3>
				{aside}
			</div>
			<div className={className ?? "bg-foreground/[0.04] flex flex-col rounded-lg px-3 py-1"}>{children}</div>
		</section>
	);
}


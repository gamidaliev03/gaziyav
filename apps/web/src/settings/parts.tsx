"use client";

// The house row system of Settings, shared by its tabs and by Settings → Services' two lists.
import { HelpCircleIcon } from "@hugeicons/core-free-icons";
import { Popover as PopoverPrimitive } from "radix-ui";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { useDisplayPortalContainer } from "@/displays/host";
import { useLang, useT } from "@/i18n";
import { currentCode } from "@/i18n/lookup";
import { ru } from "@/i18n/ru";
import { useServices } from "./services-store";

const SettingHelpIdContext = createContext<string | undefined>(undefined);
const SettingLabelIdContext = createContext<string | undefined>(undefined);

/** Settings translation hook using useT(), with SSR snapshot support for renderToStaticMarkup tests. */
export function useSettingsT() {
	const t = useT();
	const lang = useLang((s) => s.lang);
	return (en: string, vars?: Record<string, string | number>) => {
		if (lang === "ru" && currentCode() === "en") {
			const text = ru(en);
			return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
		}
		return t(en, vars);
	};
}

/** Returns the visible label id of the enclosing SettingRow. */
export function useSettingLabelId(): string | undefined {
	return useContext(SettingLabelIdContext);
}

/** Returns the aria-describedby target id of the enclosing SettingRow's help text, if any. */
export function useSettingHelpId(): string | undefined {
	return useContext(SettingHelpIdContext);
}

/** Inline label marking sections/actions whose changes take effect immediately rather than waiting for Save/Cancel (QA-04). */
export function ImmediateBadge({ id }: { id?: string }) {
	const t = useSettingsT();
	return (
		<span
			data-settings-immediate-badge={id ?? ""}
			className="bg-foreground/[0.06] text-muted-foreground inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
		>
			{t("Applied now")}
		</span>
	);
}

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

/**
 * Keyboard-focusable help disclosure trigger (24x24 CSS px target) + popover positioned inside the visible
 * Settings dialog body. Escape dismisses only this help popover, never the enclosing Settings dialog (QA-05).
 */
export function Help({ children, label }: { children: string; label?: string }) {
	const t = useSettingsT();
	const lang = useLang((s) => s.lang);
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const portalContainer = useDisplayPortalContainer();
	const popoverId = useId();

	// Reopening after a language change always renders the active language cleanly.
	useEffect(() => {
		setOpen(false);
	}, [lang]);

	const triggerLabel = label ? t("Help: {label}", { label }) : t("Help");

	const boundary = triggerRef.current?.closest<HTMLElement>("[data-settings-body]") ?? undefined;

	return (
		<PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
			<PopoverPrimitive.Trigger asChild>
				<button
					ref={triggerRef}
					type="button"
					aria-label={triggerLabel}
					aria-expanded={open}
					aria-controls={open ? popoverId : undefined}
					data-settings-help=""
					data-settings-help-open={open ? "true" : "false"}
					onKeyDown={(event) => {
						if (open && event.key === "Escape") {
							event.preventDefault();
							event.stopPropagation();
							setOpen(false);
						}
					}}
					className="text-muted-foreground hover:text-foreground hover:bg-foreground/10 focus-visible:ring-ring inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-hidden"
				>
					<HugeiconsIcon icon={HelpCircleIcon} className="size-3.5" aria-hidden="true" />
				</button>
			</PopoverPrimitive.Trigger>
			<PopoverPrimitive.Portal container={portalContainer}>
				<PopoverPrimitive.Content
					id={popoverId}
					side="bottom"
					align="start"
					sideOffset={6}
					collisionBoundary={boundary}
					collisionPadding={8}
					avoidCollisions
					data-settings-help-popover=""
					onEscapeKeyDown={(event) => {
						// Innermost-first Escape: close only the help popover, never the Settings dialog.
						event.stopPropagation();
						setOpen(false);
						triggerRef.current?.focus();
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							event.preventDefault();
							event.stopPropagation();
							setOpen(false);
							triggerRef.current?.focus();
						}
					}}
					className="bg-popover text-popover-foreground z-[300] max-h-[var(--radix-popover-content-available-height)] w-64 max-w-[min(18rem,calc(100vw-2rem))] overflow-y-auto rounded-md border p-3 text-xs leading-relaxed shadow-[0_4px_16px_rgba(0,0,0,0.18)] outline-hidden"
				>
					<p>{children}</p>
				</PopoverPrimitive.Content>
			</PopoverPrimitive.Portal>
		</PopoverPrimitive.Root>
	);
}

/** One CapCut settings row: the name on the left, the control (and CapCut's grey line under it) on the right. */
export function SettingRow({ label, children, note, help }: { label: string; children: ReactNode; note?: ReactNode; help?: string }) {
	const t = useT();
	const helpId = useId();
	const labelId = useId();
	const translatedLabel = t(label);
	const translatedHelp = help ? t(help) : undefined;
	return (
		// 13rem: CapCut's longest label («Step forward or back many», RU «Большой шаг вперёд или назад») on one line.
		// Lack of room (the rule, 28.11): under 34rem the name stands over its control (one column), never sideways.
		<div className="@container/row">
		<div className="grid grid-cols-[13rem_minmax(0,1fr)] items-start gap-4 py-2.5 @max-[34rem]/row:grid-cols-1 @max-[34rem]/row:gap-1.5" data-setting-row={label}>
			<div className="text-muted-foreground flex min-w-0 items-start gap-1.5 pt-1 text-sm leading-snug">
				<span id={labelId} className="min-w-0 break-words">{translatedLabel}</span>
				{translatedHelp && <Help label={translatedLabel}>{translatedHelp}</Help>}
			</div>
			<div className="flex min-w-0 flex-col gap-1.5">
				{translatedHelp && (
					<span id={helpId} className="sr-only" data-settings-help-desc="">
						{translatedHelp}
					</span>
				)}
				<SettingLabelIdContext.Provider value={labelId}>
					<SettingHelpIdContext.Provider value={translatedHelp ? helpId : undefined}>
						{children}
					</SettingHelpIdContext.Provider>
				</SettingLabelIdContext.Provider>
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
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="text-[13px] font-semibold">{t(title)}</h3>
				{aside}
			</div>
			<div className={className ?? "bg-foreground/[0.04] flex flex-col rounded-xl px-3.5 py-1"}>{children}</div>
		</section>
	);
}

"use client";

// The layout of CapCut's Captions forms (Auto captions, Auto lyrics): the fields at the top, no title, and a footer
// pinned to the panel's bottom with «☐ Delete current …» on the left and «Generate» on the right.
import type { HTMLAttributes, ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/utils/ui";

export function CaptionsForm({ children, footer, status, notice, ...rest }: { children: ReactNode; footer: ReactNode; status?: string | null; notice?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
	return (
		<div className="@container/captions flex h-full min-h-0 flex-col" {...rest}>
			<div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
				<div className={cn("flex min-h-full flex-col gap-3.5 px-3 py-3", notice && "@max-[250px]/captions:pt-1")}>{children}</div>
			</div>
			{/* Progress has its own bounded space: long stages cannot widen the buttons or push them below a short panel. */}
			<div className={cn(
				"border-[var(--gz-divider)] flex max-h-full min-h-0 min-w-0 shrink-0 flex-col gap-2 border-t px-3 py-2",
				notice && "@max-[250px]/captions:gap-1 @max-[250px]/captions:py-1",
			)} data-captions-footer>
				{notice}
				{status && (
					<div
						role="status"
						aria-live="polite"
						aria-atomic="true"
						data-captions-status
						className="scrollbar-thin border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground animate-in fade-in flex max-h-16 min-h-0 min-w-0 items-start gap-2 overflow-y-auto rounded-lg border px-2 py-1.5 text-xs leading-snug duration-[var(--gz-dur-micro)] motion-reduce:animate-none [[data-gz-motion=reduced]_&]:animate-none"
					>
						<Spinner aria-hidden="true" role="presentation" aria-label={undefined} className="text-primary mt-0.5 size-3.5 shrink-0 motion-reduce:animate-none [[data-gz-motion=reduced]_&]:animate-none" />
						<span className="min-w-0 [overflow-wrap:anywhere]">{status}</span>
					</div>
				)}
				<div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">{footer}</div>
			</div>
		</div>
	);
}

/** A field: its name above the control, as in CapCut («Spoken language», «Lyrics language»…). */
export function CaptionsField({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<span className="text-foreground/90 min-w-0 text-[12px] leading-snug font-medium break-words">{label}</span>
			{children}
		</div>
	);
}

/** The footer's checkbox («Delete current captions» / «Delete current lyrics»). */
export function FooterCheck({ id, checked, onChange, children, compact, ...data }: { id: string; compact?: boolean; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode } & Record<`data-${string}`, string | boolean>) {
	return (
		<div className={cn("flex min-w-0 flex-1 items-start gap-2", compact ? "basis-[5.25rem]" : "basis-[8.5rem]")}>
			<Checkbox id={id} className="mt-0.5 shrink-0" checked={checked} onCheckedChange={(value) => onChange(value === true)} {...data} />
			<Label htmlFor={id} className="min-w-0 cursor-pointer text-xs leading-snug font-normal break-words">
				{children}
			</Label>
		</div>
	);
}

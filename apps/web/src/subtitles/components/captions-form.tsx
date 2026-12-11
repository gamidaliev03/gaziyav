"use client";

// The layout of CapCut's Captions forms (Auto captions, Auto lyrics): the fields at the top, no title, and a footer
// pinned to the panel's bottom with «☐ Delete current …» on the left and «Generate» on the right.
import type { HTMLAttributes, ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export function CaptionsForm({ children, footer, ...rest }: { children: ReactNode; footer: ReactNode } & HTMLAttributes<HTMLDivElement>) {
	return (
		<div className="@container/captions flex h-full min-h-0 flex-col" {...rest}>
			<div className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 pt-3 pb-3">{children}</div>
			<div className="border-[var(--gz-divider)] flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t px-3 py-2" data-captions-footer>
				{footer}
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
export function FooterCheck({ id, checked, onChange, children, ...data }: { id: string; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode } & Record<`data-${string}`, string | boolean>) {
	return (
		<div className="flex min-w-0 flex-1 basis-[8.5rem] items-start gap-2">
			<Checkbox id={id} className="mt-0.5 shrink-0" checked={checked} onCheckedChange={(value) => onChange(value === true)} {...data} />
			<Label htmlFor={id} className="min-w-0 cursor-pointer text-xs leading-snug font-normal break-words">
				{children}
			</Label>
		</div>
	);
}

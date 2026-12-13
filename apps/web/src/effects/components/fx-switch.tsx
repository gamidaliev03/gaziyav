"use client";

import { Hint } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

export function FxSwitch({ on, name, onToggle }: { on: boolean; name: string; onToggle: () => void }) {
	const t = useT();
	return (
		<Hint label={on ? t("Disable") : t("Enable")}>
			<button
				type="button"
				aria-label={t("Toggle {effect}", { effect: name })}
				aria-pressed={on}
				data-effect-toggle=""
				data-active={on ? "true" : undefined}
				onClick={onToggle}
				className={cn(
					"focus-visible:ring-[var(--ring)] flex h-5 min-w-6 items-center justify-center gap-1 rounded-[5px] border px-1.5 font-serif text-[11px] italic leading-none outline-none transition-colors focus-visible:ring-2",
					on
						? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground font-medium"
						: "border-[var(--gz-input-border)] bg-[var(--gz-s2)] text-muted-foreground hover:border-[var(--gz-input-border-hover)] hover:text-foreground",
				)}
			>
				{on && <span data-applied-badge="" aria-hidden="true" className="bg-primary size-1.5 shrink-0 rounded-full not-italic" />}
				<span>fx</span>
			</button>
		</Hint>
	);
}

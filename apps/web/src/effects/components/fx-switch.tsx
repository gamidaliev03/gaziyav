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
				onClick={onToggle}
				className={cn(
					"focus-visible:ring-ring flex h-5 min-w-6 items-center justify-center rounded-[5px] px-1 font-serif text-[11px] italic leading-none outline-none focus-visible:ring-1",
					on ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground bg-foreground/[0.06]",
				)}
			>
				fx
			</button>
		</Hint>
	);
}

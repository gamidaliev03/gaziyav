"use client";

// The Color section's «Color grading» button: opens and closes the grading window (src/colour/grade) on the selected clip
// or adjustment layer. The one entry the main interface gets (besides ⌘K).
import { useGrading } from "@/colour/grade/store";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

export function GradingButton({ className }: { className?: string }) {
	const t = useT();
	const open = useGrading((s) => s.open);
	return (
		<button
			type="button"
			data-colour-grading={open ? "on" : "off"}
			aria-pressed={open}
			onClick={() => useGrading.getState().toggle()}
			className={cn(
				"flex h-7 shrink-0 items-center rounded-full px-3 text-xs font-medium",
				open ? "bg-primary/20 text-foreground" : "bg-foreground/[0.07] hover:bg-foreground/[0.1]",
				className,
			)}
		>
			{t("Color grading")}
		</button>
	);
}

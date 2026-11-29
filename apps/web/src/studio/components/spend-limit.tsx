"use client";

// Settings → Services → Defaults, the last row «Confirm spending above»: under this sum a paid step runs on its button alone
// (rule B: the button is the consent); a total above it asks once. Default 1 $.
import { Input } from "@/components/ui/input";
import { useStudioStore } from "@/studio/client/studio-store";

/** The help line of the row (a tooltip, not a paragraph). */
export const SPEND_LIMIT_HELP = "Lipsync and voices: below this the button is the consent, above it one question";

export function SpendLimitInput() {
	const usd = useStudioStore((s) => s.confirmAbove);
	return (
		<span className="flex items-center gap-2" data-settings-spend-limit>
			<Input
				type="number"
				min={0}
				step={0.1}
				className="h-8 w-20 text-right tabular-nums"
				value={usd}
				data-spend-limit-input
				onChange={(e) => useStudioStore.getState().setConfirmAbove(Number(e.target.value))}
			/>
			<span className="text-muted-foreground text-xs">$</span>
		</span>
	);
}

/** The old stand-alone row (kept for any caller outside Settings). */
export const SpendLimit = SpendLimitInput;

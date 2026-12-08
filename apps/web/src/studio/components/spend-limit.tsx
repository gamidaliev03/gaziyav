"use client";

// Settings → Services → Defaults, the last row «Confirm spending above»: under this sum a paid step runs on its button alone
// (rule B: the button is the consent); a total above it asks once. Default 1 $.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { listAllowances, revokeAllowance, type SpendAllowance } from "@/cloud/allowance";
import { usd } from "@/fal/models";
import { Button } from "@/components/ui/button";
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

export function SpendPermissions() {
	const t = useT();
	const [grants, setGrants] = useState<SpendAllowance[]>([]);
	useEffect(() => {
		let active = true;
		const refresh = () => { void listAllowances().then(items => { if (active) setGrants(items); }).catch(() => {}); };
		refresh();
		window.addEventListener("focus", refresh);
		window.addEventListener("gaziyav:allowance", refresh);
		return () => {
			active = false;
			window.removeEventListener("focus", refresh);
			window.removeEventListener("gaziyav:allowance", refresh);
		};
	}, []);
	return grants.length > 0 && <div className="grid gap-2 py-2">
		<span className="text-xs font-medium">{t("Saved spending permissions")}</span>
		{grants.map(grant => <div key={grant.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
			<span>{grant.backend === "modal" ? "Modal" : "WaveSpeed"} · {grant.account.slice(-6)} · {t("{left} of {total} left", { left: usd(grant.left), total: usd(grant.total) })}</span>
			<Button variant="outline" size="sm" onClick={async () => {
				try {
					await revokeAllowance(grant);
					setGrants(await listAllowances());
				} catch { toast.error(t("Could not revoke permission. Try again.")); }
			}}>{t("Revoke permission")}</Button>
		</div>)}
	</div>;
}

/** The old stand-alone row (kept for any caller outside Settings). */
export const SpendLimit = SpendLimitInput;

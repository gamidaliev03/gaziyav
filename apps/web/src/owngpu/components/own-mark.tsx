"use client";

// The own card's small mark on a row of its model list (beside the price): «own card», a quiet «not yet measured» for a
// row no flight or real job has proven yet, and — for a licence with limits — its name as information, the limits in its
// tooltip (§2 «Licences»: information, never a gate).
import { useT } from "@/i18n";

export function OwnMark({ model }: { model: { own?: { measured?: boolean; licence?: { name: string; url?: string; limits?: string } } } }) {
	const t = useT();
	const lic = model.own?.licence;
	return (
		<>
			<span className="text-muted-foreground/70 ml-1" data-model-api="own">
				{t("own card")}
			</span>
			{lic?.limits && (
				<span className="text-muted-foreground/60 ml-1" title={t(lic.limits)} data-own-licence={lic.name}>
					· {t("licence {name}", { name: lic.name })}
				</span>
			)}
			{model.own?.measured === false && (
				<span className="text-muted-foreground/50 ml-1" data-own-unproven>
					· {t("not yet measured")}
				</span>
			)}
		</>
	);
}

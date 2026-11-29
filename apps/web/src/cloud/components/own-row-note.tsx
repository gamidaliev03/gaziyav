"use client";

// What an own card's model row carries beside its «≈» price, inside a list that is the own card's alone (WISHES 122: the
// service is said once, beside the list, never as a mark on its rows): the licence as one quiet word when it has limits,
// and «not yet measured» while its time is an estimate.
import { useT } from "@/i18n";
import { useOwn } from "@/owngpu/components/own-status";
import { openFalSettings } from "@/fal/client";

export function OwnRowNote({
	model,
}: {
	model: {
		own?: {
			measured?: boolean;
			eachSeconds?: number;
			gated?: boolean;
			card?: string;
			slow?: boolean;
			licence?: { name: string; url?: string; limits?: string };
		};
	};
}) {
	const t = useT();
	const st = useOwn((x) => x.status);
	const lic = model.own?.licence;
	const s = model.own?.eachSeconds ?? 0;
	// the own card is paid by its time: a row says how long a result takes on the card; the licence only in the hover
	return (
		<span
			className="text-muted-foreground/70 ml-1"
			title={lic ? (lic.limits ? `${lic.name}: ${t(lic.limits)}` : lic.name) : undefined}
			data-own-licence={lic?.name ?? ""}
		>
			{/* wish 163: the time on the card it runs on («на RTX 4090 ≈ 14 мин»), and «long» past the sensible time */}
			{s > 0
				? `${model.own?.card ? `${t("on {card}", { card: model.own.card })} ` : ""}≈ ${s < 90 ? t("{n} s", { n: Math.max(1, Math.round(s)) }) : t("{n} min", { n: Math.max(1, Math.round(s / 60)) })}${model.own?.slow ? ` · ${t("long")}` : ""}`
				: ""}
			{model.own?.gated && !st?.hfKey && (
				<>
					{" · "}
					{/* one press: Settings → Services, where the free key goes (its row has the link to make it) */}
					<button
						type="button"
						className="underline underline-offset-2"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => {
							e.stopPropagation();
							openFalSettings();
						}}
						data-own-hf-key
					>
						{t("needs a Hugging Face key — free")}
					</button>
				</>
			)}
		</span>
	);
}

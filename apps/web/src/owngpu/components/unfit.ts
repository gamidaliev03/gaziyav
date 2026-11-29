"use client";

// A model the picked card cannot run: its row is shown dark and cannot be chosen, with the reason (the owner, 29.11:
// «если что-то не влезет или не поддерживается на карте — пусть тёмным будет в списке, невозможно нажать»; «но карту
// взять можно любую»). «Auto» picks a card that runs it, so nothing is dark then.
// A model that runs too long on the picked card (a video model on a 24 GB card) is dark the same way: «take a stronger
// And one model at a time on the card: while one own model loads or generates, the other own models are dark until it
// the next one then replaces it on the disk.
import { usePoint } from "@/cloud/client";
import { ownCatalog } from "@/owngpu/catalog";
import { useT } from "@/i18n";
import { useOwnStatus } from "./own-status";

/** The reason a model cannot be chosen now, or null (it runs, it is not an own-card model, or nothing blocks it). */
export function useOwnUnfit(): (modelId: string) => string | null {
	const t = useT();
	const status = useOwnStatus();
	const busy = usePoint((s) =>
		s.jobs.find((j) => (j.state === "running" || j.state === "queued") && typeof j.model === "string" && j.model.startsWith("own/")),
	);
	return (modelId: string) => {
		if (!modelId.startsWith("own/")) return null;
		// its authors' files open only with his own Hugging Face key (FLUX 3 Klein, LTX-2.5): dark, never a failed run
		if (status && !status.hfKey && ownCatalog().find((x) => x.ws.id === modelId)?.meta.gated) return t("Needs your Hugging Face key: Settings → Services");
		if (busy && busy.model !== modelId) return t("The card is busy with {model}: one model at a time", { model: busy.title || busy.model.replace(/^own\//, "") });
		if (!status) return null;
		const card = status.cardName ?? null;
		if (!card) return null;
		const row = status.cards?.find((c) => c.card === card);
		const m = row?.models.find((x) => x.id === modelId);
		if (!m || m.fit === "full") return null;
		if (m.fit === "slow") {
			// only on a weak card (24 GB and less): a video model, or one a stronger card on offer runs in a sensible time —
			// pictures, voices and lipsync stay on it. On a 5090 and up nothing is dark for being slow: every promised model
			if (row?.cls !== "light") return null;
			const video = ownCatalog().find((x) => x.ws.id === modelId)?.ws.kind === "video";
			const stronger = status.cards?.some((c) => c.cls !== "light" && c.models.some((x) => x.id === modelId && x.fit === "full"));
			return video || stronger ? t("Too slow on {card}: take a stronger card", { card }) : null;
		}
		return m.needGb ? t("Doesn't fit on {card}: needs {gb} GB", { card, gb: m.needGb }) : t("Doesn't run on {card}", { card });
	};
}

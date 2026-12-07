"use client";

// Settings → «Сервисы» (id "ai": every old link lands here): one Modal connection for every generative model, the
// stock/search keys, and model-only defaults. Claude's connection is in General, the models on this Mac in Performance.
import { useT } from "@/i18n";
import { DefaultsList } from "./defaults-list";
import { KeysList } from "./keys-list";
import { ModalConnection } from "./modal-connection";
import { GenerationSettings } from "./generation-settings";

const destinations = [
	["generation-backend", "AI generation"], ["modal", "Modal"], ["wavespeed", "WaveSpeed"],
	["keys", "API keys"], ["defaults", "Defaults"],
] as const;

export function AiSection() {
	const t = useT();
	return (
		<div className="flex flex-col gap-6" data-settings-ai>
			<nav aria-label={t("Services")} className="bg-popover sticky top-0 z-10 flex flex-wrap gap-1 border-b py-1">
				{destinations.map(([id, label]) => (
					<button type="button" key={id} data-service-jump={id}
						className="text-muted-foreground hover:bg-foreground/5 hover:text-foreground rounded-md px-2 py-1 text-xs"
						onClick={(e) => {
							const group = e.currentTarget.closest("[data-settings-ai]")?.querySelector<HTMLElement>(`[data-settings-group="${id}"]`);
							const scroll = e.currentTarget.closest<HTMLElement>("[data-settings-body]");
							if (group && scroll) {
								scroll.scrollTop += group.getBoundingClientRect().top - e.currentTarget.parentElement!.getBoundingClientRect().bottom - 8;
								group.tabIndex = -1;
								group.focus({ preventScroll: true });
							}
						}}>{t(label)}</button>
				))}
			</nav>
			<GenerationSettings />
			<ModalConnection />
			<KeysList />
			<DefaultsList scope="app" />
		</div>
	);
}

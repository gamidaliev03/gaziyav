"use client";

// Settings → «Сервисы» (id "ai": every old link lands here): one Modal connection for every generative model, the
// stock/search keys, and model-only defaults. Claude's connection is in General, the models on this Mac in Performance.
import { useState } from "react";
import type { GenerationBackend, GenerationBackendView } from "@/ai/generation-backend";
import { useLang, useT } from "@/i18n";
import { DefaultsList } from "./defaults-list";
import { KeysList } from "./keys-list";
import { GenerationSettings } from "./generation-settings";

const labels = { modal: "Modal", wavespeed: "WaveSpeed" } as const;

export function AiSection() {
	const [view, setView] = useState<GenerationBackendView | null>(null);
	const t = useT();
	const lang = useLang((s) => s.lang);
	const providers: GenerationBackend[] = view?.backend === "wavespeed" ? ["wavespeed", "modal"] : ["modal", "wavespeed"];
	const destinations = [
		["generation-backend", "AI generation"], ...providers.map((id) => [id, labels[id]]),
		["keys", "API keys"], ["defaults", "Defaults"],
	];
	return (
		<div className="flex flex-col gap-6" data-settings-ai>
			<div className="bg-popover sticky top-0 z-10 flex flex-col gap-1 border-b py-1">
				<nav aria-label={t("Services")} className="flex flex-wrap gap-1">
					{destinations.map(([id, label]) => (
						<button type="button" key={id} data-service-jump={id}
							className="text-muted-foreground hover:bg-foreground/5 hover:text-foreground rounded-md px-2 py-1 text-xs"
							onClick={(e) => {
								const group = e.currentTarget.closest("[data-settings-ai]")?.querySelector<HTMLElement>(`[data-settings-group="${id}"]`);
								const scroll = e.currentTarget.closest<HTMLElement>("[data-settings-body]");
								if (group && scroll) {
									scroll.scrollTop += group.getBoundingClientRect().top - e.currentTarget.closest("div")!.getBoundingClientRect().bottom - 8;
									group.tabIndex = -1;
									group.focus({ preventScroll: true });
								}
							}}>{t(label)}</button>
					))}
				</nav>
				<p className="text-muted-foreground px-2 text-[11px] leading-snug" data-settings-commit-scope="immediate">
					{lang === "ru"
						? "Выбор сервиса, подключения и ключи API применяются сразу — «Отмена» не откатывает их и не удаляет сохранённые ключи."
						: "Provider selection, account connections, and API keys apply immediately — Cancel does not undo them or delete saved keys."}
				</p>
			</div>
			<GenerationSettings view={view} setView={setView} providers={providers} />
			<KeysList />
			<DefaultsList scope="app" />
		</div>
	);
}

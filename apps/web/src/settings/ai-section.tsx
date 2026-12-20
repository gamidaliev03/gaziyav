"use client";

// Settings → «Сервисы» (id "ai"): WaveSpeed connection, stock/search API keys, and model defaults.
import { useState } from "react";
import type { GenerationBackendView } from "@/ai/generation-backend";
import { DEMO } from "@/demo/flag";
import { useLang } from "@/i18n";
import { KeyPanel } from "@/web/lipsync/key-panel";
import { DefaultsList } from "./defaults-list";
import { KeysList } from "./keys-list";
import { GenerationSettings } from "./generation-settings";
import { useSettingsT } from "./parts";

export function AiSection() {
	const [view, setView] = useState<GenerationBackendView | null>(null);
	const t = useSettingsT();
	const lang = useLang((s) => s.code);
	if (DEMO) {
		return (
			<div className="flex flex-col gap-5" data-settings-ai>
				<KeyPanel lang={lang === "en" ? "en" : "ru"} />
			</div>
		);
	}
	const destinations = [
		["wavespeed", "WaveSpeed"],
		["keys", "API keys"],
		["defaults", "Defaults"],
	];
	return (
		<div className="flex flex-col gap-6" data-settings-ai>
			<div className="bg-popover sticky top-0 z-10 flex flex-col gap-1.5 border-b pb-2 pt-1">
				<nav aria-label={t("Services")} className="flex flex-wrap gap-1.5">
					{destinations.map(([id, label]) => (
						<button type="button" key={id} data-service-jump={id}
							className="bg-foreground/[0.04] text-muted-foreground hover:border-border hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-ring rounded-lg border border-transparent px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2"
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
				<p className="text-muted-foreground px-1 text-[11px] leading-snug" data-settings-commit-scope="immediate">
					{t("Account connections and API keys apply immediately — Cancel does not undo them or delete saved keys.")}
				</p>
			</div>
			<GenerationSettings view={view} setView={setView} />
			<KeysList />
			<DefaultsList scope="app" />
		</div>
	);
}

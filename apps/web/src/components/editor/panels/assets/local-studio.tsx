"use client";

import { lazy, Suspense } from "react";
import { useLang, useT } from "@/i18n";
import type { LocalTask } from "@/web/studio-panel";
import { smartFilter } from "@/search/smart";
import "./local-studio.css";

const StudioPanel = lazy(() => import("@/web/studio-panel"));

export function renderLocalStudio(query: string) {
	const matches = smartFilter({
		items: ["voice", "cutout"] as const,
		query,
		fields: (task) => [
			"на устройстве локально без ключа on this device local",
			task === "voice" ? "озвучить текст озвучка речь голос russian voice-over tts" :
				"убрать фон на фото вырезать remove photo background cutout png",
		],
	});
	return matches.length ? <LocalStudio tasks={matches} /> : null;
}

function LocalStudio({ tasks }: { tasks: readonly LocalTask[] }) {
	const ru = useLang((s) => s.lang === "ru");
	const t = useT();
	return (
		<div data-local-studio="" className="mb-2.5 text-xs">
			<Suspense fallback={<span role="status">{t("Loading…")}</span>}>
				<StudioPanel ru={ru} initial="" empty={false} localTasks={tasks} />
			</Suspense>
		</div>
	);
}

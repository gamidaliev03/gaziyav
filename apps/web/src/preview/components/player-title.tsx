"use client";

import { useT } from "@/i18n";

/** «Player» (VoiceOver, full screen). Subscribes via useT so live RU↔EN changes update without re-rendering PreviewCanvas. */
export function PlayerTitle() {
	const tr = useT();
	return <span data-player-title-text="">{tr("Player")}</span>;
}

"use client";

import { useEffect, useState } from "react";
import { t } from "@/i18n";
import { toast } from "sonner";
import { useSettingsStore } from "@/settings/settings-store";

type Dialog = typeof import("@/settings/settings-dialog").SettingsDialog;

// The dialog owns its key binding and draft cleanup after the first open.
// The desktop SettingsHost also runs native cache maintenance, which doesn't apply here.
export function BrowserSettings() {
	const open = useSettingsStore((s) => s.open);
	const [Dialog, setDialog] = useState<Dialog | null>(null);
	useEffect(() => {
		if (Dialog) return;
		function onKey(event: KeyboardEvent) {
			if ((event.metaKey || event.ctrlKey) && event.key === ",") {
				event.preventDefault();
				useSettingsStore.getState().setOpen(true);
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [Dialog]);

	useEffect(() => {
		if (Dialog || !open) return;
		let current = true;
		const id = "browser-settings";
		const timer = setTimeout(() => {
			toast.loading(t("Loading settings…"), {
				id,
				action: {
					label: t("Cancel"),
					onClick: () => useSettingsStore.getState().setOpen(false),
				},
			});
		}, 350);
		void import("@/settings/settings-dialog").then(
			(module) => {
				if (current) setDialog(() => module.SettingsDialog);
			},
			() => {
				if (!current) return;
				useSettingsStore.getState().setOpen(false);
				toast.error(t("Couldn't load settings. Check your connection."));
			},
		);
		return () => {
			current = false;
			clearTimeout(timer);
			toast.dismiss(id);
		};
	}, [Dialog, open]);
	return Dialog ? <Dialog /> : null;
}

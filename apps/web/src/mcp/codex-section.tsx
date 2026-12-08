"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";

type CodexStatus = { status: "checking" | "missing" | "sign-in" | "ready" };
type ChatBridge = {
	codexStatus?(): Promise<CodexStatus | null>;
	connectCodex?(): Promise<{ ok: boolean; status?: CodexStatus["status"]; error?: string }>;
	state?(): Promise<{ open: boolean } | null>;
};

function sidebar(): ChatBridge | undefined {
	return (window as unknown as { studioApp?: { chat?: ChatBridge } }).studioApp?.chat;
}

export function CodexSection({ onOpenChat }: { onOpenChat: () => boolean }) {
	const t = useT();
	const [available, setAvailable] = useState(false);
	const [status, setStatus] = useState<CodexStatus | null>(null);
	const [checking, setChecking] = useState(true);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	useEffect(() => {
		const bridge = sidebar();
		if (!bridge?.codexStatus || !bridge.connectCodex) return;
		setAvailable(true);
		let active = true;
		let revision = 0;
		const refresh = () => {
			const latest = ++revision;
			const current = () => active && latest === revision;
			void bridge.codexStatus?.().then((result) => {
				if (current()) setStatus(result);
			}).catch(() => {
				if (current()) setStatus(null);
			}).finally(() => {
				if (current()) setChecking(false);
			});
		};
		refresh();
		window.addEventListener("focus", refresh);
		return () => { active = false; window.removeEventListener("focus", refresh); };
	}, []);
	if (!available) return null;

	const connect = async () => {
		setNotice("");
		setBusy(true);
		try {
			const bridge = sidebar();
			const result = await bridge?.connectCodex?.();
			if (!result?.ok) setNotice(result?.error ?? t("Could not connect Codex."));
			else if (result.status === "ready") {
				const chat = await bridge?.state?.();
				if (chat?.open) {
					if (!onOpenChat()) setNotice(t("The sidebar is open. Close Settings to use it."));
				} else setNotice(t("Open a project to use the right sidebar."));
			}
		} catch {
			setNotice(t("Could not connect Codex."));
		} finally {
			setBusy(false);
		}
	};
	const label = status?.status === "ready" ? t("Open Codex in the sidebar")
		: status?.status === "missing" ? t("Install ChatGPT for Mac") : t("Connect Codex through ChatGPT");
	const line = status?.status === "ready" ? t("Connected through ChatGPT")
		: status?.status === "missing" ? t("ChatGPT for Mac is required for this connection.")
			: checking ? t("Checking the ChatGPT connection…")
				: status ? t("Sign in to ChatGPT to use Codex in the right sidebar.") : t("Could not check the ChatGPT connection.");
	return (
		<div className="mt-2 flex flex-col gap-2.5" data-settings-codex>
			<h3 className="text-[0.95rem] font-medium">Codex · ChatGPT</h3>
			<div className="flex flex-wrap items-center gap-3">
				<Button onClick={connect} disabled={busy || checking} data-codex-connect>{label}</Button>
				<span className="text-muted-foreground text-sm" aria-live="polite">{notice || line}</span>
			</div>
		</div>
	);
}

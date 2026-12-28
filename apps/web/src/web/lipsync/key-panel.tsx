"use client";

// Browser WaveSpeed BYOK connection card (used in Settings → Services and inline inside the floating AI Editor chat).
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useFal } from "@/fal/client";
import { usePoint } from "@/cloud/client";
import { refreshServer } from "@/studio/client/actions";
import { browserWaveProvider } from "./adapter";
import { BROWSER_LLM_MODELS, forgetKey, keyHint, onKeyChange, readBrowserLlm, readKey, saveBrowserLlm, saveKey } from "./key";
import type { Lang } from "./sentences";

async function syncAllAiStores() {
	await Promise.allSettled([
		useFal.getState().refresh(),
		usePoint.getState().refresh(true),
		refreshServer(),
	]);
}

export function KeyPanel({ lang = "ru", compact = false, onConnected }: { lang?: Lang; compact?: boolean; onConnected?: () => void }) {
	const ru = lang !== "en";
	const savedKey = useSyncExternalStore(onKeyChange, () => readKey(), () => null);
	const llmModel = useSyncExternalStore(onKeyChange, () => readBrowserLlm(), () => BROWSER_LLM_MODELS[0].id);
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [balance, setBalance] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!savedKey) {
			setBalance(null);
			return;
		}
		let alive = true;
		void browserWaveProvider()
			.balance()
			.then((b) => {
				if (alive) setBalance(b);
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [savedKey]);

	const handleConnect = async () => {
		const raw = draft.trim();
		if (busy || !raw) return;
		if (raw.length < 8 || /\s/.test(raw)) {
			setError(ru ? "Это не похоже на API-ключ WaveSpeed. Скопируйте ключ целиком." : "That doesn't look like a valid WaveSpeed API key.");
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const check = await browserWaveProvider().checkConnection(raw);
			if (!check.ok) {
				setError(check.error || (ru ? "WaveSpeed не принял этот ключ." : "WaveSpeed rejected this key."));
				return;
			}
			if (!saveKey(raw)) {
				setError(ru ? "Браузер не сохранил ключ. Проверьте разрешение на хранение данных сайта и повторите." : "Your browser did not save the key. Allow site storage and try again.");
				return;
			}
			setDraft("");
			setBalance(check.balance ?? null);
			await syncAllAiStores();
			toast.success(ru ? "WaveSpeed подключён" : "WaveSpeed connected");
			onConnected?.();
		} finally {
			setBusy(false);
		}
	};

	const handleDisconnect = async () => {
		if (!forgetKey()) {
			setError(ru ? "Не удалось удалить ключ из хранилища браузера." : "The key could not be removed from browser storage.");
			return;
		}
		setBalance(null);
		setError(null);
		await syncAllAiStores();
		toast.success(ru ? "Ключ WaveSpeed удалён из браузера" : "WaveSpeed key removed from this browser");
	};

	const handleRefreshBalance = async () => {
		setBusy(true);
		setError(null);
		try {
			const check = await browserWaveProvider().checkConnection();
			if (check.ok) setBalance(check.balance ?? null);
			else setError(check.error || (ru ? "Не удалось проверить баланс." : "Could not check balance."));
		} finally {
			setBusy(false);
		}
	};

	const hint = keyHint(savedKey);

	return (
		<div className={compact ? "flex flex-col gap-2.5 text-[12px]" : "flex flex-col gap-4"} data-web-wavespeed-panel>
			<div className="rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] p-3.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<span className={`size-2 rounded-full ${savedKey ? "bg-constructive" : "bg-caution"}`} />
						<span className="text-foreground text-[13px] font-semibold">WaveSpeed API</span>
						{hint && (
							<span className="text-muted-foreground rounded bg-[var(--gz-well)] px-1.5 py-0.5 font-mono text-[11px]" data-web-key-hint>
								{hint}
							</span>
						)}
					</div>
					{savedKey && (
						<div className="flex items-center gap-2">
							{typeof balance === "number" && (
								<span className="text-constructive text-[12px] font-medium tabular-nums" data-web-wavespeed-balance>
									${balance.toFixed(2)}
								</span>
							)}
							<Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={busy} onClick={() => void handleRefreshBalance()} data-web-key-check>
								{ru ? "Проверить" : "Check"}
							</Button>
							<Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={busy} onClick={() => void handleDisconnect()} data-web-key-disconnect>
								{ru ? "Отключить" : "Disconnect"}
							</Button>
						</div>
					)}
				</div>

				<p className="text-muted-foreground mt-1.5 text-[11.5px] leading-relaxed">
					{ru
						? "Ключ хранится только в вашем браузере и обращается напрямую к api.wavespeed.ai. Один ключ открывает ИИ-картинки, ИИ-видео, озвучку, липсинк, сценарии и чат ИИ-монтажёра."
						: "Your key stays strictly in your browser and talks directly to api.wavespeed.ai. One key unlocks AI Image, AI Video, Voice-over, Lipsync, Scripts and the floating AI Editor chat."}
				</p>

				{!savedKey && (
					<div className="mt-3 flex flex-col gap-2">
						<div className="flex gap-2">
							<Input
								type="password"
								aria-label={ru ? "API-ключ WaveSpeed" : "WaveSpeed API key"}
								value={draft}
								onChange={(e) => {
									setDraft(e.target.value);
									setError(null);
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										void handleConnect();
									}
								}}
								placeholder={ru ? "Вставьте API-ключ WaveSpeed…" : "Paste your WaveSpeed API key…"}
								containerClassName="min-w-0 flex-1"
								className="h-8 w-full text-[12px]"
								data-web-key-input
								autoComplete="off"
								spellCheck={false}
							/>
							<Button type="button" size="sm" className="h-8 shrink-0 px-3 text-[12px]" disabled={busy || !draft.trim()} onClick={() => void handleConnect()} data-web-key-save>
								{busy ? (ru ? "Проверка…" : "Checking…") : ru ? "Подключить" : "Connect"}
							</Button>
						</div>
						<div className="text-muted-foreground flex items-center justify-between text-[11px]">
							<a
								href="https://wavespeed.ai/accesskey"
								target="_blank"
								rel="noreferrer"
								className="text-primary underline-offset-2 hover:underline"
							>
								{ru ? "Получить ключ на wavespeed.ai →" : "Get a key at wavespeed.ai →"}
							</a>
						</div>
					</div>
				)}

				{error && (
					<p className="text-destructive mt-2 text-[11.5px] leading-snug" role="alert" data-web-key-error>
						{error}
					</p>
				)}
			</div>

			{!compact && (
				<div className="rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] p-3.5">
					<div className="flex flex-col gap-2">
						<div>
							<div className="text-foreground text-[13px] font-semibold">
								{ru ? "Модель ИИ-монтажёра (WaveSpeed LLM)" : "AI Editor model (WaveSpeed LLM)"}
							</div>
							<p className="text-muted-foreground mt-0.5 text-[11.5px] leading-snug">
								{ru
									? "Используется во всплывающем чате ИИ-монтажёра и для генерации сценариев, титров и описаний."
									: "Used by the floating AI Editor chat as well as script, title and prompt writing."}
							</p>
						</div>
						<Select value={llmModel} onValueChange={(v) => saveBrowserLlm(v)}>
							<SelectTrigger aria-label={ru ? "Модель ИИ-монтажёра" : "AI Editor model"} className="h-8 text-[12px]" data-web-llm-select>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{BROWSER_LLM_MODELS.map((m) => (
									<SelectItem key={m.id} value={m.id}>
										{m.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
			)}
		</div>
	);
}

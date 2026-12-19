"use client";

import { useEffect, useRef, useState } from "react";
import { useLang, useT } from "@/i18n";
import type { GenerationBackendView } from "@/ai/generation-backend";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useCredentialDrafts } from "./credential-drafts";
import { Group, ImmediateBadge } from "./parts";
import { RemoveKeyButton } from "./keys-list";
import { serviceCredential } from "./modal-shared";
import { servicesCall, useServices } from "./services-store";

type Account = { balance: number | null; error?: string };
type BalanceQuery = { hint: string };
type KeyBridge = { invoke: (channel: string, ...args: string[]) => Promise<{ ok: boolean; error?: string }> };
const bridge = () => (window as unknown as { studioApp?: { gz?: KeyBridge } }).studioApp?.gz;
const accountInfo = () => servicesCall<Account>("/wavespeed-account", undefined, 12_000);
const fetchMode = () => servicesCall<GenerationBackendView>("/generation");
const amount = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 5 }).format(n);

export function GenerationSettings({ view, setView }: {
	view: GenerationBackendView | null;
	setView: (view: GenerationBackendView) => void;
}) {
	const t = useT();
	const lang = useLang((s) => s.lang);
	const alive = useRef(true);
	const opSeq = useRef(0);
	const [balanceQuery, setBalanceQuery] = useState<BalanceQuery | null>(null);
	const [balanceResult, setBalanceResult] = useState<{ query: BalanceQuery; account: Account } | null>(null);
	const account = balanceQuery && balanceResult?.query === balanceQuery ? balanceResult.account : null;
	const key = useCredentialDrafts((s) => s.waveSpeedKey);
	const setKey = useCredentialDrafts((s) => s.setWaveSpeedKey);
	const [busy, setBusy] = useState(true);
	const [error, setError] = useState("");
	const [keyNotice, setKeyNotice] = useState("");

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			opSeq.current += 1;
		};
	}, []);

	const load = async (seq: number) => {
		const current = await fetchMode();
		if (!alive.current || seq !== opSeq.current) return;
		setView(current);
		setBalanceQuery(current.waveSpeedKeyHint ? { hint: current.waveSpeedKeyHint } : null);
	};

	useEffect(() => {
		if (!balanceQuery) return;
		let active = true;
		const publish = (account: Account) => {
			if (active) setBalanceResult({ query: balanceQuery, account });
		};
		void accountInfo().then(publish, (err) => {
			publish({ balance: null, error: err instanceof Error ? err.message : String(err) });
		});
		return () => { active = false; };
	}, [balanceQuery]);

	const run = async (action: (seq: number) => Promise<void>) => {
		const seq = ++opSeq.current;
		setKeyNotice("");
		setBusy(true);
		setError("");
		try {
			await action(seq);
		} catch (err) {
			if (!alive.current || seq !== opSeq.current) return;
			setKeyNotice("");
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			if (alive.current && seq === opSeq.current) setBusy(false);
		}
	};
	useEffect(() => { void run(load); }, []);

	const refreshViews = async () => {
		const [{ useFal }, { usePoint }, { refreshServer }] = await Promise.all([
			import("@/fal/client"), import("@/cloud/client"), import("@/studio/client/actions"),
		]);
		await Promise.allSettled([useFal.getState().refresh(), usePoint.getState().refresh(), useServices.getState().load(), refreshServer()]);
		window.dispatchEvent(new Event("gaziyav-generation-backend"));
	};

	const saveKey = (remove = false) => void run(async (seq) => {
		const mac = bridge();
		if (!mac) throw new Error(t("The key can only be saved in the Mac app."));
		const currentKey = useCredentialDrafts.getState().waveSpeedKey;
		const draftToken = {
			session: useCredentialDrafts.getState().session,
			revision: useCredentialDrafts.getState().waveSpeedRevision,
		};
		const candidate = remove ? "" : serviceCredential(currentKey);
		if (candidate === null) throw new Error(t("That doesn't look like a whole key. Copy it again."));
		if (candidate) {
			await servicesCall("/wavespeed-account", { key: candidate });
			if (!alive.current || seq !== opSeq.current) return;
		}
		const result = candidate
			? await mac.invoke("gz:keys:set", "wavespeed", candidate)
			: await mac.invoke("gz:keys:clear", "wavespeed");
		if (!alive.current || seq !== opSeq.current) return;
		if (!result.ok) throw new Error(result.error || t("The key couldn't be saved."));
		useCredentialDrafts.getState().clearWaveSpeed(draftToken);
		setBalanceQuery(null);
		for (let attempt = 0; attempt < 8; attempt++) {
			const current = await fetchMode();
			if (!alive.current || seq !== opSeq.current) return;
			if (remove ? !current.waveSpeedKeyHint : current.waveSpeedKeyHint?.endsWith(candidate.slice(-4))) break;
			await new Promise((resolve) => window.setTimeout(resolve, 150));
		}
		if (!remove) {
			await servicesCall("/generation", { action: "first-wavespeed-key" });
			if (!alive.current || seq !== opSeq.current) return;
		}
		await load(seq);
		if (!alive.current || seq !== opSeq.current) return;
		setKeyNotice(
			remove
				? (lang === "ru" ? "Ключ WaveSpeed удалён — применено сразу." : "WaveSpeed key removed — applied now.")
				: (lang === "ru" ? "Ключ WaveSpeed сохранён — применено сразу." : "WaveSpeed key saved — applied now."),
		);
		void refreshViews().catch(() => {});
	});

	return (
		<Group key="wavespeed" title="WaveSpeed" id="wavespeed" aside={<ImmediateBadge id="wavespeed" />}>
			<div className="flex flex-col gap-2.5 py-2.5" data-wavespeed-connection>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="text-sm">{t("Available credit")}</span>
					<span className="text-sm font-medium tabular-nums" data-wavespeed-balance aria-busy={Boolean(balanceQuery && !account)}>{balanceQuery && !account ? <Spinner className="size-3.5" /> : account?.balance == null ? "—" : amount(account.balance)}</span>
				</div>
				<form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (!busy && key.trim()) saveKey(); }}>
					<Input
						type="password" value={key} onChange={(event) => setKey(event.target.value)}
						data-keep-enter="" data-wavespeed-key=""
						aria-label={t("WaveSpeed API key")} autoComplete="off" spellCheck={false}
						placeholder={view?.waveSpeedKeyHint ?? t("WaveSpeed API key")}
						containerClassName="min-w-44 flex-1"
						className="h-8 text-xs"
					/>
					<Button size="sm" type="submit" disabled={busy || !key.trim()}>{t("Save key")}</Button>
					{view?.waveSpeedKeyHint && <RemoveKeyButton provider="WaveSpeed" site="wavespeed.ai" disabled={busy} onConfirm={() => saveKey(true)} attrs={{ "data-wavespeed-remove": "" }} />}
				</form>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<a className="text-muted-foreground hover:text-foreground text-xs underline-offset-2 hover:underline" href="https://wavespeed.ai/top-up" target="_blank" rel="noreferrer">{t("Invoices and payments")}</a>
					<Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(load)}>{t("Refresh")}</Button>
				</div>
				{keyNotice && !error && (
					<p role="status" className="text-constructive text-xs" data-wavespeed-status>
						{keyNotice}
					</p>
				)}
				{(error || account?.error) && (
					<p
						role={error ? "alert" : "status"}
						data-wavespeed-error={error ? "" : undefined}
						className="text-caution text-xs"
					>
						{t(error || account?.error || "")}
					</p>
				)}
			</div>
		</Group>
	);
}

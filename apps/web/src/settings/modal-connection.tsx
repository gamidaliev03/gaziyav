"use client";

// Settings → Services → Modal: the ONE cloud connection for every generative model. The two tokens go through the same
// encrypted Mac key channel as the other service keys. A replacement is verified locally before saving it.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useLang, useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { useCredentialDrafts } from "./credential-drafts";
import { Group, ImmediateBadge } from "./parts";
import {
	DEFAULT_MODAL_DAILY_LIMIT,
	MODAL_TOKEN_ID_KEY,
	MODAL_TOKEN_SECRET_KEY,
	modalLimitDraft,
	type ModalPhase,
	type ModalSetupStage,
	type ModalView,
	parseModalDailyLimit,
	serviceCredential,
} from "./modal-shared";
import { servicesCall } from "./services-store";

type GzBridge = {
	invoke: (
		channel: string,
		...args: unknown[]
	) => Promise<{ ok: boolean; error?: string; pending?: string }>;
};
const gz = () =>
	typeof window === "undefined"
		? undefined
		: (window as unknown as { studioApp?: { gz?: GzBridge } }).studioApp?.gz;
const money = (value: number | null): string =>
	value === null || !Number.isFinite(value)
		? "$—"
		: value > 0 && value < 0.01
			? "< $0.01"
			: `$${value.toFixed(2)}`;
const message = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);
const setupLabels = {
	runtime: "Preparing the bundled Modal runtime…",
	workspace: "Connecting to your Modal workspace…",
	deploy: "Deploying model workers on Modal…",
	verify: "Checking the deployment and model catalog…",
} as const satisfies Record<ModalSetupStage, string>;
type ModalBilling = { account?: string; metered: number | null; billed: number | null; error?: string };

async function clearTokens(bridge: GzBridge): Promise<boolean> {
	const results = await Promise.all([
		bridge.invoke("gz:modal:clear"),
		bridge.invoke("gz:keys:clear", MODAL_TOKEN_ID_KEY),
		bridge.invoke("gz:keys:clear", MODAL_TOKEN_SECRET_KEY),
	]);
	return results.every((result) => result.ok);
}

export function ModalConnection() {
	const t = useT();
	const lang = useLang((s) => s.lang);
	const alive = useRef(true);
	const opSeq = useRef(0);
	const [view, setView] = useState<ModalView | null>(null);
	const [phase, setPhase] = useState<ModalPhase>("checking");
	const [setupStage, setSetupStage] = useState<ModalSetupStage>();
	const [followingSetup, setFollowingSetup] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const tokenId = useCredentialDrafts((s) => s.modalTokenId);
	const tokenSecret = useCredentialDrafts((s) => s.modalTokenSecret);
	const setTokenId = useCredentialDrafts((s) => s.setModalTokenId);
	const setTokenSecret = useCredentialDrafts((s) => s.setModalTokenSecret);
	const [limit, setLimit] = useState(String(DEFAULT_MODAL_DAILY_LIMIT));
	const [billingResult, setBillingResult] = useState<ModalBilling | null>(null);
	const billingAccount = view?.billingAccount;
	const billing = billingAccount && billingResult?.account === billingAccount ? billingResult : null;
	const billingRevision = useRef(0);
	const [checkingBilling, setCheckingBilling] = useState(false);
	const savingLimit = useRef(false);
	const [limitBusy, setLimitBusy] = useState(false);
	const busy = phase === "checking" || phase === "deploying";
	const reloadBilling = useCallback(async () => {
		if (!billingAccount) return;
		const revision = ++billingRevision.current;
		const current = () => alive.current && revision === billingRevision.current;
		setCheckingBilling(true);
		try {
			const summary = await servicesCall<ModalBilling>("/modal-billing");
			if (current() && summary.account === billingAccount) setBillingResult(summary);
		} catch (error) {
			if (current()) setBillingResult({ account: billingAccount, metered: null, billed: null, error: message(error) });
		} finally {
			if (current()) setCheckingBilling(false);
		}
	}, [billingAccount]);
	useEffect(() => {
		if (view?.ready && billingAccount) void reloadBilling();
		else setCheckingBilling(false);
		return () => { billingRevision.current++; };
	}, [view?.ready, billingAccount, reloadBilling]);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			opSeq.current += 1;
		};
	}, []);

	const verify = useCallback(
		async (
			action: "check" | "connect",
			nextPhase: "checking" | "deploying",
			redeploy = false,
			dailyLimit?: number,
		) => {
			if (!alive.current) return;
			const seq = ++opSeq.current;
			setPhase(nextPhase);
			if (nextPhase === "deploying") setSetupStage("runtime");
			setError("");
			setNotice("");
			try {
				const next = await servicesCall<ModalView>("/modal", {
					action,
					redeploy,
					dailyLimit,
				}, action === "connect" ? 46 * 60_000 : 95_000);
				if (!alive.current || seq !== opSeq.current) return;
				setView(next);
				setLimit(modalLimitDraft(next));
				setPhase(next.ready ? "ready" : "disconnected");
			} catch (cause) {
				if (!alive.current || seq !== opSeq.current) return;
				setPhase("error");
				setError(message(cause));
			}
		},
		[],
	);

	useEffect(() => {
		let canceled = false;
		void (async () => {
			try {
				const current = await servicesCall<ModalView>("/modal");
				if (canceled) return;
				setView(current);
				setLimit(modalLimitDraft(current));
				if (current.setupStage) {
					setSetupStage(current.setupStage);
					setFollowingSetup(true);
					setPhase("deploying");
				} else if (current.configured && current.deployed !== false) await verify("check", "checking");
				else setPhase("disconnected");
			} catch (cause) {
				if (canceled) return;
				setPhase("error");
				setError(message(cause));
			}
		})();
		return () => { canceled = true; };
	}, [verify]);

	useEffect(() => {
		if (phase !== "deploying") return;
		let stopped = false;
		let next: ReturnType<typeof setTimeout>;
		const check = async () => {
			try {
				const current = await servicesCall<ModalView>("/modal", undefined, 5000);
				if (stopped) return;
				if (current.setupStage) setSetupStage(current.setupStage);
				else if (followingSetup) {
					setFollowingSetup(false);
					setView(current);
					setLimit(modalLimitDraft(current));
					if (current.deployed) void verify("check", "checking");
					else setPhase("disconnected");
					return;
				}
			} catch { /* The in-flight setup still controls the result of a transient status failure. */ }
			if (!stopped) next = setTimeout(check, 900);
		};
		void check();
		return () => { stopped = true; clearTimeout(next); };
	}, [phase, followingSetup, verify]);

	const fail = useCallback((cause: unknown) => {
		if (!alive.current) return;
		setPhase("error");
		setError(message(cause));
	}, []);

	const connect = async () => {
		const dailyLimit = parseModalDailyLimit(limit);
		const drafts = useCredentialDrafts.getState();
		const draftToken = { session: drafts.session, revision: drafts.modalRevision };
		const id = serviceCredential(drafts.modalTokenId);
		const secret = serviceCredential(drafts.modalTokenSecret);
		if (!id || !secret) return setError(t("That doesn't look like a whole key. Copy it again."));
		if (dailyLimit === null)
			return setError(t("Enter 0 or a daily limit of at least $0.01."));
		const bridge = gz();
		if (!bridge)
			return fail(new Error(t("The key can only be saved in the Mac app.")));
		const seq = ++opSeq.current;
		setError("");
		setNotice("");
		setSetupStage("runtime");
		setPhase("deploying");
		try {
			const staged = await bridge.invoke("gz:modal:stage", id, secret, dailyLimit);
			if (!alive.current || seq !== opSeq.current) return;
			if (!staged.ok || !staged.pending) throw new Error(t("Modal setup could not be saved. Try again."));
			useCredentialDrafts.getState().clearModal(draftToken);
			const pendingPairing = staged.pending;
			setView(current => ({
				...(current ?? { configured: false, credentials: false, ready: false, spent: null, limit: DEFAULT_MODAL_DAILY_LIMIT }),
				pendingPairing, pendingDailyLimit: dailyLimit,
			}));
			await finishPairing(pendingPairing, dailyLimit, true, seq);
		} catch (cause) {
			if (!alive.current || seq !== opSeq.current) return;
			fail(cause);
		}
	};

	const finishPairing = async (pending: string, dailyLimit = parseModalDailyLimit(limit), alreadySaved = dailyLimit === view?.pendingDailyLimit, existingSeq?: number) => {
		if (dailyLimit === null) return setError(t("Enter 0 or a daily limit of at least $0.01."));
		const seq = existingSeq ?? ++opSeq.current;
		setPhase("deploying");
		setSetupStage("runtime");
		setError("");
		setNotice("");
		try {
			if (!alreadySaved) {
				const bridge = gz();
				if (!bridge) throw new Error(t("The key can only be saved in the Mac app."));
				const staged = await bridge.invoke("gz:modal:stage-limit", pending, dailyLimit);
				if (!staged.ok) throw new Error(t("Modal setup could not be saved. Try again."));
				if (!alive.current || seq !== opSeq.current) return;
				setView(current => current?.pendingPairing === pending ? { ...current, pendingDailyLimit: dailyLimit } : current);
			}
			const next = await servicesCall<ModalView>("/modal", { action: "pair", pending, dailyLimit }, 46 * 60_000);
			if (!alive.current || seq !== opSeq.current) return;
			setView(next);
			setLimit(String(next.limit));
			setPhase("ready");
			setNotice(lang === "ru" ? "Modal подключён — применено сразу." : "Modal connected — applied now.");
		} catch (cause) {
			if (!alive.current || seq !== opSeq.current) return;
			setPhase(view?.ready ? "ready" : "error");
			setError(message(cause));
		}
	};

	const disconnect = async () => {
		const bridge = gz();
		if (!bridge)
			return fail(new Error(t("The key can only be saved in the Mac app.")));
		const seq = ++opSeq.current;
		const drafts = useCredentialDrafts.getState();
		const draftToken = { session: drafts.session, revision: drafts.modalRevision };
		setPhase("checking");
		setError("");
		setNotice("");
		try {
			const cleared = await clearTokens(bridge);
			if (!alive.current || seq !== opSeq.current) return;
			if (!cleared)
				throw new Error(t("Modal could not be disconnected. Try again."));
			useCredentialDrafts.getState().clearModal(draftToken);
			const next = await servicesCall<ModalView>("/modal", {
				action: "disconnect",
			});
			if (!alive.current || seq !== opSeq.current) return;
			// The shell announces cleared keys a moment later; the user's Disconnect takes effect in this view immediately.
			setView({
				...next,
				pendingPairing: undefined,
				pendingDailyLimit: undefined,
				configured: false,
				credentials: false,
				billingAccount: undefined,
				ready: false,
				spent: null,
				tokenIdHint: null,
				tokenSecretHint: null,
			});
			setPhase("disconnected");
			setNotice(lang === "ru" ? "Modal отключён — применено сразу." : "Modal disconnected — applied now.");
		} catch (cause) {
			if (!alive.current || seq !== opSeq.current) return;
			fail(cause);
		}
	};

	const saveLimit = async () => {
		if (!view?.deployed || busy || savingLimit.current || tokenId.trim() || tokenSecret.trim() || view.pendingPairing) return;
		const dailyLimit = parseModalDailyLimit(limit);
		if (dailyLimit === null)
			return setError(t("Enter 0 or a daily limit of at least $0.01."));
		if (dailyLimit === view.limit) {
			setError("");
			return setLimit(String(view.limit));
		}
		savingLimit.current = true;
		setLimitBusy(true);
		try {
			const next = await servicesCall<ModalView>("/modal", {
				action: "limit",
				dailyLimit,
			});
			if (!alive.current) return;
			setView(current => ({ ...current, ...next }));
			setLimit(String(next.limit));
			setError("");
			setPhase(next.ready ? "ready" : "disconnected");
		} catch (cause) {
			if (alive.current) setError(message(cause));
		} finally {
			savingLimit.current = false;
			if (alive.current) setLimitBusy(false);
		}
	};

	const status =
		phase === "checking"
			? "Checking…"
			: phase === "deploying"
				? "Deploying…"
				: phase === "ready"
					? "Ready"
					: phase === "error"
						? view?.configured ? "Connection check failed · keys saved" : "Connection error"
						: view?.credentials ? "Setup pending · keys saved" : "Not connected";
	const dailyLimit = view?.limit ?? DEFAULT_MODAL_DAILY_LIMIT;
	const tone =
		phase === "ready"
			? "bg-emerald-500"
			: phase === "error"
				? "bg-amber-500"
				: "bg-muted-foreground/40";
	return (
		<Group title="Modal" id="modal" aside={<ImmediateBadge id="modal" />}>
			<div
				className="flex flex-col gap-3 py-3"
				data-modal-connection
				data-modal-state={phase}
			>
				<div className="flex items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2 text-sm">
						<span className={cn("size-2 shrink-0 rounded-full", tone)} />
						<span className="font-medium">Modal</span>
						<span
							className="text-muted-foreground truncate text-xs"
							data-modal-status
						>
							{busy && <Spinner className="mr-1 inline size-3" />}
							{t(status)}
						</span>
					</div>
					<span
						className="text-muted-foreground shrink-0 text-xs tabular-nums"
						data-modal-spent
					>
						{t("Spent today: {spent} / {limit}", {
							spent: money(view?.spent ?? null),
						limit: dailyLimit === 0 ? t("No daily limit") : money(dailyLimit),
						})}
					</span>
				</div>
				<p className="text-muted-foreground text-xs leading-snug">
					{t(
						"One private deployment for every AI model. Tokens are stored by the Mac app and are never shown.",
					)}
				</p>
			{phase === "deploying" && setupStage && (
				<p className="text-muted-foreground text-xs" role="status" data-modal-setup={setupStage}>
					{t(setupLabels[setupStage])}
				</p>
			)}
			{notice && !error && (
				<p className="text-emerald-600 dark:text-emerald-400 text-xs" role="status" data-modal-notice>
					{notice}
				</p>
			)}
			{phase === "ready" && !!view?.modelReadiness?.length && (
				<details className="border-border/60 border-t pt-2 text-xs" data-modal-models>
					<summary className="cursor-pointer py-1 font-medium" data-modal-model-count={view.modelReadiness.length}>
						{t("Available models ({count})", { count: view.modelReadiness.length })}
					</summary>
					<ul className="mt-2 flex flex-col gap-2">
						{view.modelReadiness.map(model => (
							<li key={model.id} data-modal-model={model.id} data-modal-weights={model.weights}
								className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-md bg-muted/40 px-2 py-1.5">
								<span>{model.title}{model.gpu && <span className="text-muted-foreground ml-2">{model.gpu}</span>}</span>
								<span className={cn("shrink-0", model.weights === "cached" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
									{t(model.weights === "cached" ? "Weights cached" : model.weights === "first-run" ? "Weights load on first use" : "Model available")}
								</span>
							</li>
						))}
					</ul>
				</details>
			)}
			<div className="flex flex-col gap-1 border-t border-border/60 pt-2 text-xs" data-modal-billing>
				<div className="flex items-center justify-between gap-2">
					<a href="https://modal.com/settings/usage" target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground hover:underline">{t("Modal balance and invoices")}</a>
					{billingAccount && <Button variant="ghost" size="sm" onClick={() => void reloadBilling()} disabled={checkingBilling}>{t("Refresh")}</Button>}
				</div>
				{billing?.metered != null && <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
					<span>{t("This month: {amount}", { amount: money(billing.metered) })}</span>
					<span>{t("Billed by Modal: {amount}", { amount: money(billing.billed) })}</span>
				</div>}
				{billing?.error && <span className="text-muted-foreground">{t(billing.error)}</span>}
			</div>
				<div className="grid grid-cols-2 gap-3 @max-[34rem]:grid-cols-1">
					<label
						className="flex min-w-0 flex-col gap-1 text-xs"
						htmlFor="modal-token-id"
					>
						<span className="text-muted-foreground">{t("Modal token ID")}</span>
						<Input
							id="modal-token-id"
							type="password"
							autoComplete="off"
							spellCheck={false}
							value={tokenId}
							onChange={(event) => setTokenId(event.target.value)}
							placeholder={view?.tokenIdHint ?? t("Paste token ID")}
							disabled={busy}
							className="h-8 text-xs"
							data-modal-token-id
							data-keep-enter=""
						/>
					</label>
					<label
						className="flex min-w-0 flex-col gap-1 text-xs"
						htmlFor="modal-token-secret"
					>
						<span className="text-muted-foreground">
							{t("Modal token secret")}
						</span>
						<Input
							id="modal-token-secret"
							type="password"
							autoComplete="off"
							spellCheck={false}
							value={tokenSecret}
							onChange={(event) => setTokenSecret(event.target.value)}
							placeholder={view?.tokenSecretHint ?? t("Paste token secret")}
							disabled={busy}
							className="h-8 text-xs"
							data-modal-token-secret
							data-keep-enter=""
						/>
					</label>
				</div>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<label
						className="flex flex-col gap-1 text-xs"
						htmlFor="modal-daily-limit"
					>
						<span className="text-muted-foreground">
						{t(view?.pendingPairing ? "Daily spend limit for this setup" : "Daily spend limit")}
						</span>
						<span className="flex items-center gap-2">
							<Input
								id="modal-daily-limit"
								type="number"
								min={0}
								step={0.01}
								value={limit}
								onChange={(event) => setLimit(event.target.value)}
								onBlur={() => void saveLimit()}
								onKeyDown={(event) => {
									if (event.key !== "Enter") return;
									event.preventDefault();
									event.stopPropagation();
									event.currentTarget.blur();
								}}
								disabled={busy || limitBusy}
								className="h-8 w-24 text-right tabular-nums"
								data-modal-limit
								data-keep-enter=""
								aria-describedby="modal-daily-limit-help"
							/>
							<span className="text-muted-foreground">$</span>
						</span>
						<span id="modal-daily-limit-help" className="text-muted-foreground">{t("0 means no daily limit.")}</span>
					</label>
					<div className="flex items-center gap-1">
						<Button
							size="sm"
							onClick={() => void connect()}
							disabled={busy || limitBusy || !tokenId.trim() || !tokenSecret.trim()}
							data-modal-connect
						>
							{t("Connect")}
						</Button>
						{view?.pendingPairing && (
							<Button size="sm" variant="ghost" disabled={busy} onClick={() => void finishPairing(view.pendingPairing!)} data-modal-finish>{t("Finish setup")}</Button>
						)}
						{view?.configured && (
							<Button
								size="sm"
								variant="ghost"
								onClick={() => void (view.credentials && (view.updateAvailable || view.deployed === false) ? verify("connect", "deploying", !!view.updateAvailable) : verify("check", "checking"))}
								disabled={busy}
								data-modal-retry
							>
								{t(view.updateAvailable && view.credentials ? "Update Modal" : view.credentials && view.deployed === false ? "Finish setup" : "Retry")}
							</Button>
						)}
						{phase === "error" && view?.deployed && view.credentials && !view.pendingPairing && (
							<Button size="sm" variant="ghost" onClick={() => void verify("connect", "deploying", true)} data-modal-restore>
								{t("Redeploy Modal")}
							</Button>
						)}
						{(view?.configured || view?.pendingPairing) && (
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button size="sm" variant="ghost" disabled={busy} data-modal-disconnect>{t("Disconnect")}</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>{t("Disconnect Modal?")}</AlertDialogTitle>
										<AlertDialogDescription>{t("This removes the saved Modal keys from this Mac. Your downloaded results stay in the project.")}</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
										<AlertDialogAction data-modal-disconnect-confirm onClick={() => void disconnect()}>{t("Disconnect")}</AlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						)}
					</div>
				</div>
				{error && (
					<p
						className="text-xs leading-snug text-amber-500"
						role="alert"
						data-modal-error
					>
						{t(error)}
					</p>
				)}
			</div>
		</Group>
	);
}

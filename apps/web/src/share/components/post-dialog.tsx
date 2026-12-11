"use client";

// Share → Post: YouTube Shorts, Instagram Reels and TikTok at once or one by one, one description and one hashtag
// line, Post now or Schedule, and the list of posts (progress, link, Retry, Cancel). The ticked accounts get the video
// through Late's API — no window, nothing to press on a site. Without a Late key the sheet's one step is pasting it
// (checked with Late, then the accounts appear in place): no site window to post through any more (docs/SHARE.md).
import { Alert02Icon, Cancel01Icon, SparklesIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { captionFor, isVertical, LIMITS, parseHashtags, PLATFORM_LABEL, type Platform, type PostText, textIssues } from "../caption";
import {
	canUseLate,
	computeProjectMediaRevision,
	connectLate,
	mainVideoIds,
	needsLateKey,
	PostCancelled,
	prepareStagedPostMedia,
	resolveTikTokPreviewArtifacts,
	shareApi,
	type StagedVideoArtifact,
	startPost,
	stripTikTokConsent,
	type TikTokOptions,
	tiktokOptions,
	timelineSeconds,
	usePostDraft,
	useShare,
	watchShare,
	writeWithAgent,
} from "../client";
import { openSettings } from "@/settings/settings-store";
import { KEY_REFUSED, LATE_KEYS_URL, LATE_PLATFORMS, type LateAccount, reconcileTikTokChoice, type TikTokChoice, tiktokConsentDigest, validateTikTokTarget } from "../late";
import type { ArtworkIntent } from "../smm/types";
import type { Post, PublishIntent, StoreHealth } from "../types";
import { Avatar, LateKeyForm } from "./share-settings";
import { uiLocale } from "@/i18n/locale";
import { SmmButton, SmmEditor, SmmTimingLines } from "./smm-panel";
import { uploadCover, useSmm } from "../smm/client";
import { postedDescription, tableIdOf } from "../smm/rules";
import { smmTargets } from "../client";

const NO_TIKTOK: TikTokChoice = {
	privacyLevel: "",
	allowComment: false,
	allowDuet: false,
	allowStitch: false,
};

const EMPTY: PostText = { title: "", description: "", hashtags: "" };

/** «2026-11-04T09:30» for a datetime-local field, in this Mac's time zone. */
function localValue(ms: number): string {
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const inAnHour = () => Math.ceil((Date.now() + 3600_000) / 300_000) * 300_000;
const when = (ms: number) =>
	new Date(ms).toLocaleString(uiLocale(), {
		weekday: "short",
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	});

export function PostDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			{open && <PostSheet close={() => onOpenChange(false)} />}
		</Dialog>
	);
}

function PostSheet({ close }: { close: () => void }) {
	const t = useT();
	const editor = useEditor();
	const project = editor.project.getActive();
	const projectId = project.metadata.id;
	const canvas = useEditor(
		(e) =>
			e.project.getActiveOrNull()?.settings.canvasSize ?? {
				width: 1080,
				height: 1920,
			},
	);
	const seconds = useEditor((e) => timelineSeconds(e));
	const share = useShare((s) => s.state);
	const draft = usePostDraft();
	const [text, setTextState] = useState<PostText>(() => draft.texts[projectId] ?? { ...EMPTY, title: project.metadata.name });
	const [privacy, setPrivacy] = useState<"public" | "unlisted" | "private">("public");
	// Explicit YouTube audience choice (null until explicitly selected; never silently defaulted to false).
	const [madeForKids, setMadeForKidsState] = useState<boolean | null>(() => draft.youtubeMadeForKids);
	const setMadeForKids = (value: boolean) => {
		setMadeForKidsState(value);
		usePostDraft.getState().setYoutubeMadeForKids(value);
	};
	// Explicit YouTube artwork intent (auto | frame | custom) + local preview URL allocated strictly inside useEffect.
	const [artworkMode, setArtworkMode] = useState<"auto" | "custom">("auto");
	const [customCover, setCustomCover] = useState<{ id: string; file: File; name: string } | null>(null);
	const [customCoverPreviewUrl, setCustomCoverPreviewUrl] = useState<string | null>(null);
	const [coverUploading, setCoverUploading] = useState(false);
	const [mode, setMode] = useState<"now" | "schedule">("now");
	const [at, setAt] = useState(inAnHour);
	// Not 9:16: the posted file is made vertical (the existing reframe, outside ⌘Z) when Post is pressed, unless unticked.
	const [makeVertical, setMakeVertical] = useState(true);
	const [busy, setBusy] = useState<null | Platform | "post" | "write">(null);
	const [progress, setProgress] = useState<{
		value: number;
		stage: string;
	} | null>(null);
	const [needsAi, setNeedsAi] = useState(false);
	/** Cancel while the post is made vertical / exported / handed over. */
	const run = useRef<AbortController | null>(null);
	const [cancelling, setCancelling] = useState(false);
	// While Post makes the posted file vertical the project is 9:16 for a moment: the sheet keeps showing its own size.
	const [postCanvas, setPostCanvas] = useState<typeof canvas | null>(null);
	const shownCanvas = postCanvas ?? canvas;

	useEffect(() => {
		const stop = watchShare(true);
		// Late's accounts asked again, not the server's minute of cache: an expired sign-in shows Reconnect at once.
		void useShare.getState().refresh(true);
		return stop;
	}, []);

	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		const file = customCover?.file;
		if (!file) {
			setCustomCoverPreviewUrl(null);
			return;
		}
		const next = URL.createObjectURL(file);
		setCustomCoverPreviewUrl(next);
		return () => {
			URL.revokeObjectURL(next);
			setCustomCoverPreviewUrl((current) => (current === next ? null : current));
		};
	}, [customCover?.file]);

	const setText = (patch: Partial<PostText>) =>
		setTextState((prev) => {
			const next = { ...prev, ...patch };
			usePostDraft.getState().setText(projectId, next);
			return next;
		});

	// The ticked Late accounts (every connected one until the person chooses). No key yet (or Late refused it): the key step.
	const keyStep = !!share && needsLateKey(share);
	const lateOn = !!share && !keyStep;
	const lateAccounts = lateOn ? (share?.late?.accounts ?? []) : [];
	const [picked, setPicked] = useState<string[] | null>(() => draft.accounts);
	const pickedIds = picked ?? lateAccounts.map((a) => a.id);
	const lateTargets = lateAccounts.filter((a) => !a.reconnect && pickedIds.includes(a.id));
	const pick = (id: string, on: boolean) => {
		const next = on ? [...new Set([...pickedIds, id])] : pickedIds.filter((x) => x !== id);
		setPicked(next);
		usePostDraft.getState().setAccounts(next);
	};
	const targets: Platform[] = LATE_PLATFORMS.filter((p) => lateTargets.some((a) => a.platform === p));
	const shown = targets;

	const vertical = isVertical(shownCanvas);
	// «Оптимизировать (Claude)»: each ticked account's platform (Shorts / Reels / TikTok / YouTube) with its own post
	const plan = useSmm((s) => s.plans[projectId]);
	const postsVertical = vertical || makeVertical;
	const tableIds = [...new Set(lateTargets.map((a) => tableIdOf(a.platform, postsVertical, seconds)))];
	const smmOn = !!plan && tableIds.some((id) => plan.entries.some((e) => e.platform === id));

	// Per-account TikTok capabilities, selections, invalidated-privacy flags, and artifact-bound consent digests indexed strictly by account ID.
	const tiktokAccounts = lateTargets.filter((a) => a.platform === "tiktok");
	const tiktokKey = tiktokAccounts.map((a) => a.id).sort().join(",");
	const [tkByAccount, setTkByAccount] = useState<Record<string, TikTokOptions | { error: string } | null>>({});
	// Never inherit TikTok preview/express consent from persisted drafts.
	const [tiktokByAccount, setTiktokByAccount] = useState<Record<string, TikTokChoice>>(() =>
		Object.fromEntries(Object.entries(draft.tiktokByAccount ?? {}).map(([id, choice]) => [id, stripTikTokConsent(choice)])),
	);
	const [tkInvalidated, setTkInvalidated] = useState<Record<string, boolean>>({});
	const tiktokByAccountRef = useRef(tiktokByAccount);
	tiktokByAccountRef.current = tiktokByAccount;

	const renderScopeKey = `${!vertical && makeVertical ? "vertical-9:16" : "project"}|${smmOn && plan ? `smm:${plan.made}:${tableIds.join(",")}` : "direct"}`;
	const projectFingerprint = useEditor(
		(e) => computeProjectMediaRevision(e, renderScopeKey),
		["project", "scenes", "timeline", "media"],
	);
	const [stagedPreview, setStagedPreview] = useState<{
		fingerprint: string;
		clientIntentId: string;
		byVariant: Record<string, StagedVideoArtifact>;
	} | null>(null);
	const stagedPreviewRef = useRef(stagedPreview);
	stagedPreviewRef.current = stagedPreview;

	// Any edit to the timeline/media/render config immediately invalidates the staged preview and resets TikTok consent.
	useEffect(() => {
		const cur = stagedPreviewRef.current;
		if (cur && cur.fingerprint !== projectFingerprint) {
			const oldIds = Object.values(cur.byVariant).map((a) => a.id);
			if (oldIds.length) void shareApi.releaseVideoLeases(oldIds).catch(() => {});
			setStagedPreview(null);
			setTiktokByAccount((prev) =>
				Object.fromEntries(Object.entries(prev).map(([id, c]) => [id, stripTikTokConsent(c)])),
			);
		}
	}, [projectFingerprint]);

	// Release uncommitted staged preview leases if the dialog closes without posting.
	useEffect(() => {
		return () => {
			const cur = stagedPreviewRef.current;
			if (cur) {
				const ids = Object.values(cur.byVariant).map((a) => a.id);
				if (ids.length) void shareApi.releaseVideoLeases(ids).catch(() => {});
			}
		};
	}, []);

	useEffect(() => {
		if (!tiktokAccounts.length) return;
		let live = true;
		for (const acc of tiktokAccounts) {
			setTkByAccount((prev) => ({ ...prev, [acc.id]: prev[acc.id] ?? null }));
			tiktokOptions(acc.id)
				.then((o) => {
					if (!live) return;
					setTkByAccount((prev) => ({ ...prev, [acc.id]: o }));
					const prevChoice = tiktokByAccountRef.current[acc.id];
					// Reconcile against live capabilities — NEVER silently widen a removed privacy option!
					const { choice, invalidated } = reconcileTikTokChoice(prevChoice, o);
					setTkInvalidated((prev) => ({ ...prev, [acc.id]: invalidated }));
					usePostDraft.getState().setTiktokFor(acc.id, stripTikTokConsent(choice));
					setTiktokByAccount((prev) => ({ ...prev, [acc.id]: choice }));
				})
				.catch((e) => live && setTkByAccount((prev) => ({ ...prev, [acc.id]: { error: (e as Error).message } })));
		}
		return () => {
			live = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [tiktokKey]);

	const setTiktokFor = (accountId: string, patch: Partial<TikTokChoice>) =>
		setTiktokByAccount((prev) => {
			const cur = prev[accountId] ?? NO_TIKTOK;
			const next: TikTokChoice = { ...cur, ...patch };
			// Changing privacy or interactions invalidates prior consent until re-confirmed for the new digest.
			if (
				patch.privacyLevel !== undefined ||
				patch.allowComment !== undefined ||
				patch.allowDuet !== undefined ||
				patch.allowStitch !== undefined
			) {
				next.consent = undefined;
				if (patch.privacyLevel) setTkInvalidated((inv) => ({ ...inv, [accountId]: false }));
			}
			// Never persist TikTok consent into localStorage drafts; only persist privacy/interaction preferences.
			usePostDraft.getState().setTiktokFor(accountId, stripTikTokConsent(next));
			return { ...prev, [accountId]: next };
		});

	const smmResolved = useMemo(
		() => (smmOn && plan ? smmTargets(editor, lateTargets, plan.entries, makeVertical) : []),
		[smmOn, plan, editor, lateTargets, makeVertical],
	);

	const activeStagedByVariant = stagedPreview?.fingerprint === projectFingerprint ? stagedPreview.byVariant : null;

	const caption = captionFor(text);
	const tiktokAccountStates = useMemo(() => {
		const map: Record<
			string,
			{
				info: TikTokOptions | { error: string } | null;
				choice: TikTokChoice;
				digest: string;
				mediaRevision: string;
				artifact: StagedVideoArtifact | null;
				validation: ReturnType<typeof validateTikTokTarget> | null;
			}
		> = {};
		for (const acc of tiktokAccounts) {
			const info = tkByAccount[acc.id] ?? null;
			const choice = tiktokByAccount[acc.id] ?? NO_TIKTOK;
			const smmTarget = smmResolved.find((x) => x.account.id === acc.id);
			const targetCaption = smmTarget?.entry
				? captionFor({ title: smmTarget.entry.title, description: postedDescription(smmTarget.entry, seconds), hashtags: smmTarget.entry.hashtags.join(" ") })
				: caption;
			const renderVariant = smmTarget?.spec.key ?? (!vertical && makeVertical ? "vertical-9:16" : "project");
			const artifact = activeStagedByVariant?.[renderVariant] ?? null;
			const mediaRevision = artifact?.mediaRevision ?? "";
			const effectiveSeconds = artifact?.durationSec ?? seconds;
			const digest = mediaRevision
				? tiktokConsentDigest({
						accountId: acc.id,
						mediaRevision,
						renderVariant,
						caption: targetCaption,
						privacyLevel: choice.privacyLevel,
						allowComment: choice.allowComment,
						allowDuet: choice.allowDuet,
						allowStitch: choice.allowStitch,
					})
				: "";
			const caps = info && "privacyLevels" in info ? info : null;
			const validation = caps
				? validateTikTokTarget(choice, caps, effectiveSeconds, {
						accountId: acc.id,
						mediaRevision,
						renderVariant,
						caption: targetCaption,
					})
				: null;
			map[acc.id] = { info, choice, digest, mediaRevision, artifact, validation };
		}
		return map;
	}, [tiktokAccounts, tkByAccount, tiktokByAccount, smmResolved, activeStagedByVariant, seconds, caption, vertical, makeVertical]);

	const tiktokPreviewGroups = useMemo(
		() => resolveTikTokPreviewArtifacts(tiktokAccounts, tiktokAccountStates),
		[tiktokAccounts, tiktokAccountStates],
	);

	const tiktokBlocked = tiktokAccounts.some((acc) => {
		const st = tiktokAccountStates[acc.id];
		return !st?.validation?.ok;
	});

	const youtubeSelected = targets.includes("youtube");
	const youtubeAudienceMissing = youtubeSelected && madeForKids === null;
	const youtubeCustomCoverMissing = youtubeSelected && artworkMode === "custom" && !customCover;
	const youtubeArtwork: ArtworkIntent | undefined = youtubeSelected
		? artworkMode === "custom" && customCover
			? { kind: "custom", coverImage: customCover.id }
			: { kind: "auto" }
		: undefined;

	const smmProblems = useMemo(() => {
		if (!smmOn || !plan) return [];
		const out: string[] = [];
		for (const x of smmResolved) {
			const name = PLATFORM_LABEL[x.account.platform];
			if (x.spec.blocked) out.push(t(x.spec.blocked.text, x.spec.blocked.vars));
			else if (!x.entry) out.push(t("{name}: not optimized yet — press Optimize with AI again.", { name }));
			else {
				const n = [postedDescription(x.entry, seconds), x.entry.hashtags.join(" ")].filter(Boolean).join("\n\n").length;
				if (n > LIMITS[x.account.platform].caption) out.push(t("{name}: the text is {n} characters, {max} at most.", { name, n, max: LIMITS[x.account.platform].caption }));
			}
		}
		return [...new Set(out)];
	}, [smmOn, plan, smmResolved, seconds, t]);
	const issues = useMemo(() => (smmOn ? textIssues(targets, EMPTY, seconds) : textIssues(targets, text, seconds)), [smmOn, targets, text, seconds]);
	const blocked = issues.some((i) => i.blocking) || smmProblems.length > 0;
	const tagCount = parseHashtags(text.hashtags).length;
	const publishIntent: PublishIntent = mode === "schedule" ? { kind: "schedule", scheduledFor: at } : { kind: "now" };
	const scheduleAt = publishIntent.kind === "schedule" ? publishIntent.scheduledFor : null;
	const tooSoon = mode === "schedule" && at < Date.now() + 2 * 60_000;
	const storageBlocked = share?.storageHealth?.status === "corrupt" || share?.storageHealth?.status === "unreadable";
	const postable =
		targets.length > 0 &&
		!blocked &&
		!busy &&
		!coverUploading &&
		!tooSoon &&
		!tiktokBlocked &&
		!youtubeAudienceMissing &&
		!youtubeCustomCoverMissing &&
		!storageBlocked;

	const write = async () => {
		setBusy("write");
		setNeedsAi(false);
		const before = text;
		try {
			const r = await writeWithAgent(editor, targets.length ? targets : LATE_PLATFORMS, before);
			setText({
				title: r.title || before.title,
				description: r.description || before.description,
				hashtags: r.hashtags || before.hashtags,
			});
			toast.success(t("Gaziyav AI wrote the title, description and hashtags"), {
				action: { label: t("Undo"), onClick: () => setText(before) },
			});
		} catch (error) {
			if ((error as { setup?: boolean }).setup) setNeedsAi(true);
			else toast.error((error as Error).message);
		} finally {
			setBusy(null);
		}
	};

	const onPickCustomCover = async (file: File | undefined) => {
		if (!file) return;
		setCoverUploading(true);
		try {
			const id = await uploadCover(file);
			if (!mountedRef.current) return;
			setCustomCover({ id, file, name: file.name });
			setArtworkMode("custom");
		} catch (error) {
			if (mountedRef.current) toast.error((error as Error).message);
		} finally {
			if (mountedRef.current) setCoverUploading(false);
		}
	};

	const prepareTikTokPreview = async () => {
		const toVertical = !vertical && makeVertical;
		if (toVertical && !mainVideoIds(editor).length) return toast.error(t("Put a video clip on the main track first."));
		setBusy("post");
		setPostCanvas(canvas);
		setCancelling(false);
		const controller = new AbortController();
		run.current = controller;
		const prior = stagedPreviewRef.current;
		if (prior) {
			const priorIds = Object.values(prior.byVariant).map((a) => a.id);
			if (priorIds.length) void shareApi.releaseVideoLeases(priorIds).catch(() => {});
			setStagedPreview(null);
		}
		setTiktokByAccount((prev) =>
			Object.fromEntries(Object.entries(prev).map(([id, c]) => [id, stripTikTokConsent(c)])),
		);
		try {
			setProgress({ value: 0, stage: toVertical ? t("Making it vertical…") : t("Exporting the video") });
			const prepared = await prepareStagedPostMedia(editor, {
				targets: lateTargets,
				vertical: toVertical,
				...(youtubeArtwork ? { youtubeArtwork } : {}),
				...(smmOn && plan ? { smm: { entries: plan.entries } } : {}),
				signal: controller.signal,
				onProgress: (value, stage) => setProgress({ value, stage }),
			});
			setStagedPreview({
				fingerprint: projectFingerprint,
				clientIntentId: prepared.clientIntentId,
				byVariant: prepared.byVariant,
			});
		} catch (error) {
			if (error instanceof PostCancelled) toast(error.message);
			else toast.error((error as Error).message);
		} finally {
			run.current = null;
			setPostCanvas(null);
			setBusy(null);
			setProgress(null);
			setCancelling(false);
		}
	};

	/** Export the timeline (its posted file made vertical when asked) and hand it to the ticked accounts: one press. */
	const submit = async () => {
		const toVertical = !vertical && makeVertical;
		if (toVertical && !mainVideoIds(editor).length) return toast.error(t("Put a video clip on the main track first."));
		setBusy("post");
		setPostCanvas(canvas);
		setCancelling(false);
		const controller = new AbortController();
		run.current = controller;
		const perAccountTikTok: Record<string, TikTokChoice> = {};
		for (const acc of tiktokAccounts) {
			const st = tiktokAccountStates[acc.id];
			if (st?.validation?.ok) perAccountTikTok[acc.id] = st.validation.effective;
		}
		const reusablePreview = stagedPreview?.fingerprint === projectFingerprint ? stagedPreview : null;
		try {
			setProgress({ value: 0, stage: reusablePreview ? t("Handing the video over") : toVertical ? t("Making it vertical…") : t("Exporting the video") });
			await startPost(editor, {
				platforms: targets,
				targets: lateTargets,
				tiktokByAccount: Object.keys(perAccountTikTok).length ? perAccountTikTok : undefined,
				...(youtubeSelected && madeForKids !== null ? { madeForKids } : {}),
				...(youtubeArtwork ? { youtubeArtwork } : {}),
				...(reusablePreview ? { stagedVideos: reusablePreview.byVariant, clientIntentId: reusablePreview.clientIntentId } : {}),
				text,
				...(smmOn && plan ? { smm: { entries: plan.entries } } : {}),
				privacy,
				intent: publishIntent,
				at: scheduleAt,
				vertical: toVertical,
				signal: controller.signal,
				onProgress: (value, stage) => setProgress({ value, stage }),
			});
			// Leases are now committed to persisted rows; clear local reference without releasing them.
			stagedPreviewRef.current = null;
			setStagedPreview(null);
			setTiktokByAccount((prev) =>
				Object.fromEntries(Object.entries(prev).map(([id, c]) => [id, stripTikTokConsent(c)])),
			);
			// Never claim "Scheduled" before provider confirms remote schedule ID + UTC instant.
			toast.success(
				publishIntent.kind === "schedule"
					? t("Uploading for schedule — confirmation will appear in the list below")
					: t("Posting — progress is in the list below and in the header"),
			);
		} catch (error) {
			if (error instanceof PostCancelled) {
				if (error.partial) toast.error(error.message);
				else toast(error.message);
			} else toast.error((error as Error).message);
		} finally {
			run.current = null;
			setPostCanvas(null);
			setBusy(null);
			setProgress(null);
			setCancelling(false);
		}
	};
	const cancelRun = () => {
		setCancelling(true);
		run.current?.abort();
	};

	/** Connect (or Reconnect: the same account, `reconnect` its id — without it Late made a second account). */
	const connectTo = async (p: Platform, reconnect?: string) => {
		setBusy(p);
		try {
			await connectLate(p, reconnect);
		} catch (error) {
			const detail = (error as { detail?: string }).detail;
			toast.error((error as Error).message, detail ? { description: detail } : undefined);
		} finally {
			setBusy(null);
		}
	};

	const posts = share?.posts ?? [];

	return (
		<DialogContent data-post-sheet className="flex max-h-[min(46rem,92vh)] w-[min(36rem,calc(var(--gz-editor-w,100vw)-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0">
			<DialogHeader>
				<DialogTitle>{t("Post")}</DialogTitle>
				<DialogDescription className="text-xs">{t("Shorts, Reels and TikTok: all at once or the ones you tick.")}</DialogDescription>
			</DialogHeader>
			<DialogBody className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
				{share?.storageHealth && (share.storageHealth.status === "corrupt" || share.storageHealth.status === "unreadable") && (
					<StorageRecoveryBanner health={share.storageHealth} />
				)}
				{keyStep && <LateKeyStep refused={share?.late?.error === KEY_REFUSED} />}
				{lateOn && <LateWhere accounts={lateAccounts} picked={pickedIds} pick={pick} busy={busy} connectTo={(p, reconnect) => void connectTo(p, reconnect)} />}

				{!vertical && (
					<div className="flex items-start gap-2.5 rounded-xl border border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] px-3 py-2.5 text-xs" data-post-not-vertical>
						<Checkbox id="post-make-vertical" checked={makeVertical} onCheckedChange={(v) => setMakeVertical(!!v)} className="mt-0.5" data-post-make-vertical />
						<label htmlFor="post-make-vertical" className="min-w-0 leading-relaxed break-words">
							{makeVertical
								? t("Make it vertical (9:16) when posting: this project is {w}×{h}. Only the posted video is made vertical, the face or subject kept in the frame; the project stays as it is.", { w: shownCanvas.width, h: shownCanvas.height })
								: t("Posting as it is ({w}×{h}): Shorts, Reels and TikTok will show it with bars.", { w: shownCanvas.width, h: shownCanvas.height })}
						</label>
					</div>
				)}

				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="text-muted-foreground text-xs">{smmOn ? t("Each platform's own post") : t("Title, description, hashtags (for every site)")}</span>
					<span className="flex flex-wrap items-center gap-2">
						<SmmButton platforms={tableIds} disabled={!!busy} />
						{!smmOn && (
							<Button
								size="sm"
								variant="secondary"
								className="h-7 gap-1 border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-2 text-xs text-[var(--gz-ai)] hover:opacity-90"
								disabled={!!busy}
								onClick={() => void write()}
								data-post-write
								title={t("Gaziyav AI writes them from the project: its speech, the text on screen, the clips")}
							>
								<HugeiconsIcon icon={SparklesIcon} className="size-3.5" aria-hidden="true" />
								{busy === "write" ? t("Writing…") : t("✨ Write with Gaziyav AI").replace(/^✨\s*/, "")}
							</Button>
						)}
					</span>
				</div>
				{needsAi && (
					<p className="text-muted-foreground -mt-2 flex items-center gap-2 text-xs" data-post-needs-ai>
						{t("Gaziyav AI is not connected: open the chat on the right and press Connect.")}
					</p>
				)}

				{smmOn && plan && <SmmEditor plan={plan} only={tableIds} onDrop={() => useSmm.getState().drop(projectId)} />}
				{smmProblems.map((line) => (
					<p key={line} className="text-destructive text-xs" data-smm-problem>
						{line}
					</p>
				))}
				<section className={cn("flex flex-col gap-2", smmOn && "hidden")}>
					{shown.includes("youtube") && (
						<div className="flex flex-col gap-1">
							<label className="text-muted-foreground text-xs" htmlFor="post-title">
								{t("Title (YouTube)")}{" "}
								<span className="tabular-nums">
									· {text.title.trim().length}/{LIMITS.youtube.title}
								</span>
							</label>
							<Input id="post-title" value={text.title} maxLength={140} onChange={(e) => setText({ title: e.target.value })} data-post-title />
						</div>
					)}
					<div className="flex flex-col gap-1">
						<label className="text-muted-foreground text-xs" htmlFor="post-description">
							{t("Description")}
						</label>
						<Textarea id="post-description" rows={4} value={text.description} onChange={(e) => setText({ description: e.target.value })} placeholder={t("What the video is about")} data-post-description />
					</div>
					<div className="flex flex-col gap-1">
						<label className="text-muted-foreground text-xs" htmlFor="post-hashtags">
							{t("Hashtags")}
						</label>
						<Input id="post-hashtags" value={text.hashtags} onChange={(e) => setText({ hashtags: e.target.value })} placeholder="#shorts #reels #travel" data-post-hashtags />
					</div>
					<div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums" data-post-counters>
						{(["youtube", "instagram", "tiktok"] as const).map((p) => (
							<span key={p} className={cn(caption.length > LIMITS[p].caption && "text-destructive")} data-post-counter={p}>
								{PLATFORM_LABEL[p].split(" ").pop()} {caption.length}/{LIMITS[p].caption}
								{LIMITS[p].hashtags ? ` · # ${tagCount}/${LIMITS[p].hashtags}` : ""}
							</span>
						))}
					</div>
					{issues.map((i) => (
						<p key={i.message} className={cn("text-xs", i.blocking ? "text-destructive" : "text-muted-foreground")} data-post-issue={i.platform}>
							{t(i.message, i.vars)}
						</p>
					))}
				</section>

				{youtubeSelected && (
					<section className="flex flex-col gap-2.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] px-3.5 py-3" data-post-youtube-settings>
						<div className="flex flex-wrap items-center gap-3">
							<div className="flex items-center gap-2">
								<span className="text-muted-foreground text-xs">{t("Visibility (YouTube)")}</span>
								<Select value={privacy} onValueChange={(v) => setPrivacy(v as typeof privacy)}>
									<SelectTrigger className="h-7 w-32 text-xs" data-post-privacy>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="public">{t("Public")}</SelectItem>
										<SelectItem value="unlisted">{t("Unlisted")}</SelectItem>
										<SelectItem value="private">{t("Private")}</SelectItem>
									</SelectContent>
								</Select>
							</div>
							<div className="flex items-center gap-2">
								<span className="text-muted-foreground text-xs">{t("Audience (YouTube)")}</span>
								<Select
									value={madeForKids === null ? undefined : madeForKids ? "kids" : "not_kids"}
									onValueChange={(v) => setMadeForKids(v === "kids")}
								>
									<SelectTrigger className="h-7 w-44 text-xs" data-post-youtube-audience>
										<SelectValue placeholder={t("Choose audience…")} />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="not_kids" data-post-youtube-audience-option="not_kids">
											{t("Not made for kids")}
										</SelectItem>
										<SelectItem value="kids" data-post-youtube-audience-option="kids">
											{t("Made for kids")}
										</SelectItem>
									</SelectContent>
								</Select>
							</div>
						</div>
						{youtubeAudienceMissing && (
							<p className="text-destructive flex items-start gap-1.5 text-xs" role="alert" data-post-youtube-audience-required>
								<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
								<span className="min-w-0 break-words">{t("YouTube: choose the audience (Made for kids or Not made for kids).")}</span>
							</p>
						)}
						<div className="flex flex-wrap items-center gap-2 text-xs" data-post-youtube-artwork>
							<span className="text-muted-foreground">{t("YouTube artwork")}</span>
							<div className="flex gap-0.5 rounded-lg border border-[var(--gz-line-in)] bg-[var(--gz-well)] p-0.5">
								{(["auto", "custom"] as const).map((k) => (
									<button
										key={k}
										type="button"
										onClick={() => setArtworkMode(k)}
										aria-pressed={artworkMode === k}
										data-post-youtube-artwork-mode={k}
										className={cn(
											"focus-visible:ring-ring h-6 rounded-md px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
											artworkMode === k ? "bg-background text-foreground font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
										)}
									>
										{k === "auto" ? t("Automatic") : t("Custom JPEG")}
									</button>
								))}
							</div>
							{artworkMode === "custom" && (
								<label className="text-primary focus-within:ring-ring cursor-pointer rounded-sm text-xs underline focus-within:ring-2">
									{coverUploading ? t("Uploading cover…") : customCover ? t("Replace JPEG") : t("Choose JPEG…")}
									<input
										type="file"
										accept="image/jpeg,.jpg,.jpeg"
										className="sr-only"
										disabled={coverUploading}
										onChange={(e) => void onPickCustomCover(e.target.files?.[0])}
										data-post-youtube-cover-input
									/>
								</label>
							)}
						</div>
						{youtubeCustomCoverMissing && (
							<p className="text-destructive flex items-start gap-1.5 text-xs" role="alert">
								<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
								<span className="min-w-0 break-words">{t("Choose a JPEG cover image or switch artwork to Automatic.")}</span>
							</p>
						)}
						<div className="flex items-center gap-3 rounded-lg border border-[var(--gz-line-in)] bg-[var(--gz-well)] px-2.5 py-2 text-[11px]" data-post-youtube-review>
							{artworkMode === "custom" && customCoverPreviewUrl && (
								// biome-ignore lint/performance/noImgElement: local object URL preview of selected JPEG cover
								<img src={customCoverPreviewUrl} alt="" className="h-12 w-9 shrink-0 rounded border border-[var(--gz-line-in)] object-cover" data-post-youtube-cover-preview />
							)}
							<div className="flex min-w-0 flex-col gap-0.5">
								<span className="font-medium">{t("YouTube review")}</span>
								<span className="text-muted-foreground break-words">
									{t("Visibility")}: {privacy} · {t("Audience")}:{" "}
									{madeForKids === null ? t("Not chosen") : madeForKids ? t("Made for kids") : t("Not made for kids")}
								</span>
								<span className="text-muted-foreground break-words">
									{t("Artwork")}: {artworkMode === "custom" ? (customCover?.name ?? t("Custom JPEG required")) : t("Automatic")}
								</span>
							</div>
						</div>
					</section>
				)}

				{tiktokAccounts.length > 0 && (
					<section className="flex flex-col gap-2.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] px-3.5 py-3" data-post-tiktok-artifact>
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-medium">{t("Finalized TikTok video preview")}</span>
							<Button
								size="sm"
								variant="secondary"
								className="h-7 px-2.5 text-xs"
								disabled={!!busy}
								onClick={() => void prepareTikTokPreview()}
								data-post-tiktok-prepare
							>
								{tiktokPreviewGroups.length > 0 ? t("Re-render preview") : t("Prepare final preview")}
							</Button>
						</div>
						{tiktokPreviewGroups.length > 0 ? (
							<div className="flex flex-col gap-2">
								{tiktokPreviewGroups.map(({ artifact, accountNames }) => (
									<div key={artifact.id} className="flex flex-col gap-1.5" data-post-tiktok-preview-group={artifact.id}>
										{tiktokPreviewGroups.length > 1 && (
											<span className="text-muted-foreground text-[11px] font-medium">
												{accountNames.join(", ")} · {artifact.renderVariant}
											</span>
										)}
										{/* biome-ignore lint/a11y/useMediaCaption: local user-authored video preview before TikTok consent */}
										<video
											key={artifact.id}
											src={artifact.previewUrl}
											controls
											playsInline
											preload="metadata"
											className="max-h-40 w-full rounded bg-black object-contain"
											data-post-tiktok-preview-video
											data-post-tiktok-artifact-id={artifact.id}
											data-post-tiktok-media-revision={artifact.mediaRevision}
										/>
										<span className="text-muted-foreground text-[11px] tabular-nums" data-post-tiktok-artifact-meta>
											SHA-256: {artifact.checksum.slice(0, 12)} · {Math.round((artifact.durationSec ?? seconds) * 10) / 10} s
										</span>
									</div>
								))}
							</div>
						) : (
							<p className="text-muted-foreground text-xs">
								{t("Prepare and review the finalized video before confirming TikTok consent. Any timeline edit invalidates prior approval.")}
							</p>
						)}
					</section>
				)}

				{tiktokAccounts.map((acc) => {
					const st = tiktokAccountStates[acc.id];
					return (
						<TikTokOptionsBox
							key={acc.id}
							account={acc}
							info={st?.info ?? null}
							choice={st?.choice ?? NO_TIKTOK}
							digest={st?.digest ?? ""}
							mediaRevision={st?.mediaRevision ?? ""}
							validation={st?.validation ?? null}
							privacyInvalidated={!!tkInvalidated[acc.id]}
							set={(patch) => setTiktokFor(acc.id, patch)}
							seconds={st?.artifact?.durationSec ?? seconds}
						/>
					);
				})}

				<section className="flex flex-col gap-2" data-post-when>
					<div className="flex w-fit gap-0.5 rounded-lg border border-[var(--gz-line-in)] bg-[var(--gz-well)] p-0.5">
						{(["now", "schedule"] as const).map((m) => (
							<button
								key={m}
								type="button"
								onClick={() => setMode(m)}
								data-post-mode={m}
								aria-pressed={mode === m}
								className={cn(
									"focus-visible:ring-ring h-7 rounded-md px-3 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
									mode === m ? "bg-background text-foreground font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
								)}
							>
								{m === "now" ? t("Now") : t("Schedule")}
							</button>
						))}
					</div>
					{mode === "schedule" && (
						<>
							<Input type="datetime-local" className="h-8 w-56 text-sm tabular-nums" value={localValue(at)} min={localValue(Date.now() + 2 * 60_000)} onChange={(e) => e.target.value && setAt(new Date(e.target.value).getTime())} data-post-at />
							{tooSoon && (
								<p className="text-destructive flex items-start gap-1.5 text-xs" role="alert">
									<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
									<span>{t("Pick a time at least 2 minutes from now.")}</span>
								</p>
							)}
							<p className="text-muted-foreground text-[11px] leading-snug" data-post-local-note>
								{t("Late posts it at that time, even while Gaziyav is closed.")}
							</p>
						</>
					)}
					{smmOn && (
						<SmmTimingLines
							accounts={lateTargets}
							onPick={(time) => {
								setMode("schedule");
								setAt(time);
							}}
						/>
					)}
				</section>

				{posts.length > 0 && <PostList posts={posts} />}
			</DialogBody>
			<DialogFooter className="shrink-0 flex-wrap gap-3 border-t border-[var(--gz-divider)]">
			{progress && (
				<div className="flex basis-full flex-col gap-1.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] p-2.5" data-post-progress>
					<div className="text-muted-foreground flex items-center gap-2 text-xs">
						<Spinner className="text-primary size-3.5 shrink-0" />
						<span className="text-foreground min-w-0 flex-1 truncate font-medium" data-post-progress-stage>
							{cancelling ? t("Cancelling…") : progress.stage}
						</span>
						<span className="text-foreground shrink-0 font-medium tabular-nums">{Math.min(99, Math.round(progress.value * 100))}%</span>
						{/* Stops the export (or the hand-over); nothing is posted. */}
						<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={cancelling} onClick={cancelRun} data-post-cancel-run="export">
							{t("Cancel")}
						</Button>
					</div>
					<Progress value={Math.min(99, progress.value * 100)} className="h-1.5" />
				</div>
			)}
				<p className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{keyStep ? t("Paste your Late key first") : lateTargets.length ? lateTargets.map((a) => a.name).join(" · ") : t("Tick where to post")}</p>
				<Button variant="ghost" onClick={close}>
					{t("Close")}
				</Button>
				<Button disabled={!postable} onClick={() => void submit()} data-post-submit>
					{busy === "post" ? t("Exporting…") : mode === "schedule" ? t("Schedule") : t("Post now")}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}

function StorageRecoveryBanner({ health }: { health: StoreHealth }) {
	const t = useT();
	const [recovering, setRecovering] = useState(false);
	const restore = async (action: "restore-backup" | "reset") => {
		setRecovering(true);
		try {
			await shareApi.recover(action);
			toast.success(action === "restore-backup" ? t("Queue restored from last-good backup and reconciling with provider") : t("Queue reset"));
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setRecovering(false);
		}
	};
	return (
		<section className="flex flex-col gap-2 rounded-xl border border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] px-3.5 py-3 text-xs" role="alert" data-post-storage-recovery>
			<div className="text-caution flex items-start gap-2 font-medium">
				<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
				<span className="min-w-0 break-words">
					{t("Post queue storage needs recovery (automatic cleanup is paused so no media is deleted)")}
				</span>
			</div>
			{"error" in health && <p className="text-muted-foreground break-words">{health.error}</p>}
			<div className="flex flex-wrap gap-2">
				{health.status === "corrupt" && health.backupAvailable && (
					<Button size="sm" variant="secondary" className="h-7 text-xs" disabled={recovering} onClick={() => void restore("restore-backup")} data-post-restore-backup>
						{t("Restore backup ({n} posts) & reconcile", { n: health.backupCount ?? 0 })}
					</Button>
				)}
				<Button size="sm" variant="ghost" className="h-7 text-xs" disabled={recovering} onClick={() => void restore("reset")} data-post-reset-store>
					{t("Start clean queue")}
				</Button>
			</div>
		</section>
	);
}

function PausedScheduleActions({ post }: { post: Post }) {
	const t = useT();
	const [nextAt, setNextAt] = useState(() => Math.ceil((Date.now() + 10 * 60_000) / 60_000) * 60_000);
	const [busy, setBusy] = useState(false);
	const run = async (fn: () => Promise<unknown>) => {
		setBusy(true);
		try {
			await fn();
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="mt-1 flex flex-wrap items-center gap-2" data-post-paused-schedule={post.id}>
			<Input
				type="datetime-local"
				className="h-7 w-48 text-xs"
				value={localValue(nextAt)}
				min={localValue(Date.now() + 2 * 60_000)}
				onChange={(e) => e.target.value && setNextAt(new Date(e.target.value).getTime())}
				data-post-reschedule-input
			/>
			<Button size="sm" variant="secondary" className="h-6 px-2 text-xs" disabled={busy} onClick={() => void run(() => shareApi.reschedule(post.id, nextAt))} data-post-reschedule>
				{t("Reschedule")}
			</Button>
			<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy} onClick={() => void run(() => shareApi.publishNow(post.id, true))} data-post-publish-now>
				{t("Publish now")}
			</Button>
		</div>
	);
}

function PostList({ posts }: { posts: Post[] }) {
	const t = useT();
	const apply = (run: Promise<unknown>) => void run.catch((e) => toast.error((e as Error).message));
	// Only show in Scheduled once remote schedule ID + UTC instant are confirmed (or local queue schedule).
	const isConfirmedScheduled = (p: Post) => p.state === "scheduled" && (p.via !== "late" || (Boolean(p.remoteId) && Boolean(p.confirmedScheduledFor ?? p.at)));
	const scheduled = posts.filter(isConfirmedScheduled);
	const paused = posts.filter((p) => p.state === "paused");
	const rest = posts.filter((p) => !isConfirmedScheduled(p) && p.state !== "paused").slice(0, 12);
	const row = (p: Post) => {
		const isErr = p.state === "failed" || p.state === "paused";
		const isDone = p.state === "done";
		const isBusy = p.state === "uploading" || p.state === "cancelling";
		return (
			<div
				key={p.id}
				className={cn(
					"flex flex-col gap-1.5 rounded-xl border bg-[var(--gz-s4-card)] px-3 py-2.5",
					isErr ? "border-[var(--gz-err-border)]" : isDone ? "border-[var(--gz-ok-border)]" : "border-[var(--gz-line-in)]",
				)}
				data-post-row={p.id}
				data-post-state={p.state}
				data-post-row-platform={p.platform}
			>
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-xs font-medium">{PLATFORM_LABEL[p.platform]}</span>
					{p.accountName && (
						<span className="text-muted-foreground max-w-[9rem] truncate text-xs" data-no-translate data-post-row-account>
							{p.accountName}
						</span>
					)}
					<span className="text-muted-foreground min-w-0 flex-1 truncate text-xs" data-no-translate>
						{p.title || p.project}
					</span>
					{p.url && (
						<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => window.open(p.url, "_blank")} data-post-open>
							{t("Open the post")}
						</Button>
					)}
					{p.state === "failed" && (
						<Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.retry(p.id))} data-post-retry>
							{t("Retry")}
						</Button>
					)}
					{p.state === "paused" && p.pauseReason === "cover_failed" && (
						<>
							<Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.retryCover(p.id))} data-post-retry-cover>
								{t("Retry cover")}
							</Button>
							<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.continueWithoutCover(p.id, true))} data-post-continue-no-cover>
								{t("Continue without cover")}
							</Button>
						</>
					)}
					{p.state === "manual" && (
						<Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.show(p.id))} data-post-show>
							{t("Show the window")}
						</Button>
					)}
					{(p.state === "scheduled" || p.state === "queued" || p.state === "paused" || (p.state === "cancelling" && p.cancelState === "confirmation_unknown")) && (
						<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.cancel(p.id))} data-post-cancel>
							{p.state === "cancelling" ? t("Retry cancel") : t("Cancel")}
						</Button>
					)}
					{/* While its video or cover is still going up to Late: Cancel stops it, nothing is posted. */}
					{p.state === "uploading" && p.cancellable && (
						<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => apply(shareApi.cancel(p.id))} data-post-cancel-run={p.id}>
							{t("Cancel")}
						</Button>
					)}
					{(p.state === "done" || p.state === "failed" || p.state === "cancelled") && (
						<button
							type="button"
							className="text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-6 shrink-0 place-items-center rounded-md text-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:outline-hidden"
							aria-label={t("Remove from the list")}
							title={t("Remove from the list")}
							onClick={() => apply(shareApi.remove(p.id))}
							data-post-remove
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" aria-hidden="true" />
						</button>
					)}
				</div>
				<div
					className={cn(
						"flex items-start gap-1.5 text-xs tabular-nums",
						isErr ? "text-destructive whitespace-pre-line" : isDone ? "text-constructive font-medium" : "text-muted-foreground",
					)}
					data-post-status
				>
					{isDone && <HugeiconsIcon icon={Tick02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
					{isErr && <HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
					{isBusy && <Spinner className="text-primary mt-0.5 size-3 shrink-0" />}
					{p.state === "cancelled" && <HugeiconsIcon icon={Cancel01Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
					<span className="min-w-0 flex-1 break-words">
						{p.state === "scheduled" && (p.confirmedScheduledFor ?? p.at) ? `${t("Posts at")} ${when((p.confirmedScheduledFor ?? p.at) as number)}` : null}
						{p.state === "queued" ? t("Opening the site") : null}
						{p.state === "uploading" ? `${p.stage ? t(p.stage) : t("Uploading")}${p.progress > 0 ? ` · ${Math.min(99, Math.round(p.progress * 100))}%` : ""}` : null}
						{p.state === "cancelling" ? (p.stage ? t(p.stage) : t("Cancelling")) : null}
						{p.state === "paused" ? (p.error ? t(p.error) : p.stage ? t(p.stage) : t("Action required")) : null}
						{p.state === "manual" ? p.stage : null}
						{p.state === "done" ? t("Posted") : null}
						{p.state === "cancelled" ? t("Cancelled") : null}
						{p.state === "failed" ? (p.error ? t(p.error) : t("The post failed.")) : null}
					</span>
				</div>
				{p.cancelWarning && (
					<div className="text-caution flex items-start gap-1.5 text-xs" data-post-cancel-warning>
						<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
						<span className="min-w-0 break-words">{t(p.cancelWarning)}</span>
					</div>
				)}
				{p.state === "paused" && p.pauseReason === "schedule_lead_time" && <PausedScheduleActions post={p} />}
				{(p.state === "failed" || p.state === "paused") && p.errorDetail && (
					<div className="text-muted-foreground text-[11px] break-words" data-no-translate data-post-error-detail>
						{p.errorDetail}
					</div>
				)}
				{p.state === "uploading" && <Progress value={Math.min(99, p.progress * 100)} className="h-1" />}
				{p.stage && p.state === "done" && <div className="text-muted-foreground text-[11px]">{t(p.stage)}</div>}
			</div>
		);
	};
	return (
		<section className="flex flex-col gap-1.5" data-post-list>
			{paused.length > 0 && <div className="text-destructive text-xs font-medium">{t("Needs attention")}</div>}
			{paused.map(row)}
			{scheduled.length > 0 && <div className="text-muted-foreground text-xs font-medium">{t("Scheduled")}</div>}
			{scheduled.map(row)}
			{rest.length > 0 && <div className="text-muted-foreground mt-1 text-xs font-medium">{t("Posts")}</div>}
			{rest.map(row)}
		</section>
	);
}

/** Where to post through Late: every connected account, ticked or not; a platform with none offers Connect. */
function LateWhere({ accounts, picked, pick, busy, connectTo }: { accounts: LateAccount[]; picked: string[]; pick: (id: string, on: boolean) => void; busy: string | null; connectTo: (p: Platform, reconnect?: string) => void }) {
	const t = useT();
	return (
		<section className="flex flex-col gap-1.5" data-post-platforms data-post-late>
			<span className="text-muted-foreground text-xs">{t("Where to post")}</span>
			{LATE_PLATFORMS.map((p) => {
				const mine = accounts.filter((a) => a.platform === p);
				if (!mine.length)
					return (
						<div key={p} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] px-3 py-2" data-post-platform={p} data-post-ready="0">
							<Avatar platform={p} size="size-6" />
							<span className="min-w-0 flex-1">
								<span className="block text-sm font-medium">{PLATFORM_LABEL[p]}</span>
								<span className="text-muted-foreground block text-xs">{t("Not connected")}</span>
							</span>
							{canUseLate() && (
								<Button size="sm" variant="secondary" disabled={!!busy} onClick={() => connectTo(p)} data-post-connect={p}>
									{busy === p ? t("Signing in…") : t("Connect…")}
								</Button>
							)}
						</div>
					);
				return mine.map((a) => (
					<div
						key={a.id}
						className={cn(
							"flex flex-wrap items-center gap-2.5 rounded-xl border px-3 py-2",
							a.reconnect ? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]/70" : "border-[var(--gz-line-in)] bg-[var(--gz-s4-card)]",
						)}
						data-post-platform={p}
						data-post-account-row={a.id}
						data-post-ready={a.reconnect ? "0" : "1"}
					>
						<Checkbox id={`post-acc-${a.id}`} checked={!a.reconnect && picked.includes(a.id)} disabled={!!a.reconnect} onCheckedChange={(v) => pick(a.id, !!v)} data-post-check={p} data-post-check-account={a.id} />
						<label htmlFor={`post-acc-${a.id}`} className="flex min-w-0 flex-1 items-center gap-2">
							<Avatar platform={p} src={a.avatar} size="size-6" />
							<span className="min-w-0">
								<span className="block text-sm font-medium">{PLATFORM_LABEL[p]}</span>
								<span className={cn("flex items-center gap-1 text-xs", a.reconnect ? "text-caution" : "text-muted-foreground")} data-post-account={p}>
									{a.reconnect && <HugeiconsIcon icon={Alert02Icon} className="size-3 shrink-0" aria-hidden="true" />}
									<span className="min-w-0 truncate">{a.reconnect ? t("The sign-in has expired: connect it again.") : a.name}</span>
								</span>
							</span>
						</label>
						{/* The same account renewed (its id): without it Late connected a second, duplicate account. */}
						{a.reconnect && canUseLate() && (
							<Button size="sm" variant="secondary" disabled={!!busy} onClick={() => connectTo(p, a.id)} data-post-connect={p} data-post-reconnect={a.id}>
								{busy === p ? t("Signing in…") : t("Reconnect")}
							</Button>
						)}
					</div>
				));
			})}
			{!accounts.length && (
				<button
					type="button"
					className="text-primary focus-visible:ring-ring w-fit rounded-sm text-xs underline focus-visible:ring-2 focus-visible:outline-hidden"
					onClick={() => openSettings("share")}
					data-post-open-settings
				>
					{t("Settings → Share")}
				</button>
			)}
		</section>
	);
}

/** No Late key yet (or Late refused the saved one): the one step before the first post, right here — Save checks it
 *  with Late and the accounts appear in place. (It fell back to posting through the sites in a Share window.) */
function LateKeyStep({ refused }: { refused: boolean }) {
	const t = useT();
	return (
		<section className="flex flex-col gap-2.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] px-3.5 py-3" data-post-key-step>
			<span className="text-sm font-medium">{t("Connect your accounts once: paste your Late key")}</span>
			<p className="text-muted-foreground text-xs leading-relaxed">{t("Late posts to YouTube, Instagram and TikTok through their official APIs. After the key, connect each account with the platform's own sign-in; then one press posts.")}</p>
			{refused && (
				<div className="text-caution flex items-start gap-1.5 rounded-lg border border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] px-2.5 py-1.5 text-xs" role="alert" data-post-key-refused>
					<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
					<span className="min-w-0 break-words">{t(KEY_REFUSED)}</span>
				</div>
			)}
			<LateKeyForm replacing={refused} />
			<button
				type="button"
				className="text-primary focus-visible:ring-ring relative w-fit rounded-sm text-xs underline after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-[''] focus-visible:ring-2 focus-visible:outline-hidden"
				onClick={() => window.open(LATE_KEYS_URL, "_blank")}
				data-late-get-key
			>
				{t("Get a key at zernio.com")}
			</button>
		</section>
	);
}

/** Per-account TikTok post settings: independent capabilities, no silent widening, and artifact-bound preview/consent. */
function TikTokOptionsBox({
	account,
	info,
	choice,
	digest,
	mediaRevision,
	validation,
	privacyInvalidated,
	set,
	seconds,
}: {
	account: LateAccount;
	info: TikTokOptions | { error: string } | null;
	choice: TikTokChoice;
	digest: string;
	mediaRevision: string;
	validation: ReturnType<typeof validateTikTokTarget> | null;
	privacyInvalidated: boolean;
	set: (patch: Partial<TikTokChoice>) => void;
	seconds: number;
}) {
	const t = useT();
	if (!info)
		return (
			<p className="text-muted-foreground text-xs" data-post-tiktok-loading={account.id}>
				{t("Asking TikTok for {name}'s options…", { name: account.name })}
			</p>
		);
	if ("error" in info)
		return (
			<p className="text-destructive text-xs" data-post-tiktok-error={account.id}>
				{account.name}: {info.error}
			</p>
		);
	const toggles = [
		["allowComment", "comment", "Comments"],
		["allowDuet", "duet", "Duets"],
		["allowStitch", "stitch", "Stitches"],
	] as const;
	const validPrivacy = info.privacyLevels.some((l) => l.value === choice.privacyLevel) ? choice.privacyLevel : "";
	const consentValid =
		Boolean(mediaRevision) &&
		Boolean(digest) &&
		choice.consent?.contentPreviewConfirmed === true &&
		choice.consent?.expressConsentGiven === true &&
		choice.consent?.mediaRevision === mediaRevision &&
		choice.consent?.digest === digest;
	const consentId = `post-tiktok-consent-${account.id}`;
	return (
		<section className="flex flex-col gap-2 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] px-3.5 py-3" data-post-tiktok={account.id}>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-medium" data-no-translate>
					TikTok · {account.name}
				</span>
				{info.maxSeconds != null && (
					<span className="text-muted-foreground text-[11px] tabular-nums">
						{t("Max {max} s", { max: info.maxSeconds })}
					</span>
				)}
			</div>
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground text-xs">{t("Who can watch (TikTok)")}</span>
				<Select value={validPrivacy || undefined} onValueChange={(v) => set({ privacyLevel: v })}>
					<SelectTrigger className="h-7 w-48 text-xs" data-post-tiktok-privacy={account.id}>
						<SelectValue placeholder={t("Choose…")} />
					</SelectTrigger>
					<SelectContent>
						{info.privacyLevels.map((l) => (
							<SelectItem key={l.value} value={l.value} data-post-tiktok-level={l.value}>
								{t(l.label)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			{privacyInvalidated && (
				<p className="text-destructive text-xs" data-post-tiktok-invalidated={account.id}>
					{t("Your previously selected privacy option is no longer available for this account. Choose a new option.")}
				</p>
			)}
			<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
				<span className="text-muted-foreground">{t("Allow")}</span>
				{toggles.map(([field, allow, label]) => (
					<label key={field} htmlFor={`post-tiktok-${account.id}-${allow}`} className={cn("flex items-center gap-1.5", !info.allow[allow] && "opacity-50")}>
						<Checkbox
							id={`post-tiktok-${account.id}-${allow}`}
							checked={info.allow[allow] && !!choice[field]}
							disabled={!info.allow[allow]}
							onCheckedChange={(v) => set({ [field]: !!v })}
							data-post-tiktok-allow={allow}
						/>
						{t(label)}
					</label>
				))}
			</div>
			{!validPrivacy && <p className="text-muted-foreground text-xs">{t("TikTok: choose who can watch.")}</p>}
			{!info.canPostMore && <p className="text-destructive text-xs">{t("TikTok says this account can't post more right now. Try again later.")}</p>}
			{!!info.maxSeconds && seconds > info.maxSeconds && (
				<p className="text-destructive text-xs" data-post-tiktok-duration-error={account.id}>
					{t("TikTok: this account can post videos up to {max} s.", {
						max: info.maxSeconds,
					})}
				</p>
			)}
			<label htmlFor={consentId} className="flex items-start gap-2 text-[11px] leading-snug" data-post-tiktok-consent={account.id}>
				<Checkbox
					id={consentId}
					checked={consentValid}
					disabled={!validPrivacy || !mediaRevision || !digest}
					onCheckedChange={(v) =>
						set({
							consent: v && mediaRevision && digest
								? { contentPreviewConfirmed: true, expressConsentGiven: true, mediaRevision, digest }
								: undefined,
						})
					}
					className="mt-0.5"
					data-post-tiktok-consent-check={account.id}
				/>
				<span className="text-muted-foreground">
					{t("I reviewed this video, caption and audience for {name} and agree to TikTok's Music Usage Confirmation.", { name: account.name })}
				</span>
			</label>
			{validation && !validation.ok && (
				<p className="text-destructive text-[11px]" data-post-tiktok-blocked={account.id}>
					{validation.reasons[0]}
				</p>
			)}
			{validPrivacy === "SELF_ONLY" && <p className="text-muted-foreground text-[11px]">{t("Only you will see it on TikTok.")}</p>}
		</section>
	);
}

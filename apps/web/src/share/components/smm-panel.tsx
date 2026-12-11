"use client";

// «Оптимизировать (Claude)»: the button, each platform's post to edit (title, description, hashtags, tags, chapters,
// cover, language, the AI label, the file it gets), the best hour from the account's own numbers, and the Export
// window's own SMM window (one file per platform file, its texts and cover beside it). The Post sheet shows the same
// editor in place of its one shared text.
import { Alert02Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { useLang, useT } from "@/i18n";
import { uiLocale } from "@/i18n/locale";
import { DELIVERY, renderGroups, renderSpec, specLine } from "@/platforms/delivery";
import { PLATFORMS, type PlatformId, platformSpec } from "@/platforms/table";
import { platformsFor } from "@/export/defaults";
import { readExportPrefs } from "@/components/editor/export-prefs";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm";
import { parseHashtags } from "../caption";
import { chapterLines, hasAi, parseChapterLines, TITLE_MAX, validChapters, YT_CATEGORIES } from "../smm/rules";
import { exportForPlatforms, frameJpeg, optimize, projectFacts, smmTiming, useSmm } from "../smm/client";
import type { SmmEntry, SmmPlan, SmmTiming } from "../smm/types";

const label = (id: PlatformId) => platformSpec(id)?.label ?? id;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The platform's own name for its AI label, the words its app shows. */
const AI_NAME: Record<string, string> = {
	containsSyntheticMedia: "YouTube: «Altered or synthetic content»",
	videoMadeWithAi: "TikTok: «AI-generated content»",
	isAiGenerated: "Instagram: «AI info»",
};

// ───────────────────────── the button ─────────────────────────

/** «Оптимизировать (Claude)» for these platforms; `done` gets the plan. */
export function SmmButton({ platforms, disabled, onDone, className }: { platforms: PlatformId[]; disabled?: boolean; onDone?: (plan: SmmPlan) => void; className?: string }) {
	const t = useT();
	const editor = useEditor();
	const [stage, setStage] = useState<string | null>(null);
	const run = useRef<AbortController | null>(null);
	useEffect(() => () => run.current?.abort(), []);
	const go = async () => {
		const abort = new AbortController();
		run.current = abort;
		setStage(t("Starting…"));
		try {
			const plan = await optimize(editor, platforms, setStage, abort.signal);
			toast.success(t("Review the generated copy before posting"));
			onDone?.(plan);
		} catch (error) {
			if (abort.signal.aborted) return;
			const setup = (error as { setup?: boolean }).setup;
			toast.error(setup ? t("Gaziyav AI is not connected: open the chat on the right and press Connect.") : (error as Error).message);
		} finally {
			if (run.current === abort) run.current = null;
			setStage(null);
		}
	};
	return (
		<span className={cn("flex min-w-0 items-center gap-2", className)}>
			<Button
				size="sm"
				variant="secondary"
				className="h-7 gap-1 border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-2.5 text-xs text-[var(--gz-ai)] hover:opacity-90"
				disabled={disabled || !platforms.length || !!stage}
				onClick={() => void go()}
				data-smm-optimize
				title={t("The editing assistant uses frames and speech to write the titles, descriptions and hashtags for each platform")}
			>
				<HugeiconsIcon icon={SparklesIcon} className="size-3.5" aria-hidden="true" />
				{stage ? t("Optimizing…") : t("Optimize with AI")}
			</Button>
			{stage && (
				<>
					<span className="text-muted-foreground min-w-0 truncate text-xs" data-smm-stage>
						{stage}
					</span>
					<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => run.current?.abort()} data-smm-cancel>
						{t("Cancel")}
					</Button>
				</>
			)}
		</span>
	);
}

// ───────────────────────── the per-platform editor ─────────────────────────

function aiFound(plan: SmmPlan, t: ReturnType<typeof useT>): string {
	const a = plan.ai;
	const parts = [a.videos && t("{n} AI video", { n: a.videos }), a.pictures && t("{n} AI picture", { n: a.pictures }), a.sounds && t("{n} AI sound", { n: a.sounds })].filter(Boolean);
	return parts.length ? t("Found: {parts}", { parts: parts.join(", ") }) : t("No AI-made parts found on the timeline");
}

/** One platform's post, every field editable; `blocked` lines and the file it gets under it. */
function EntryForm({ plan, entry }: { plan: SmmPlan; entry: SmmEntry }) {
	const t = useT();
	const editor = useEditor();
	const edit = (patch: Partial<SmmEntry>) => useSmm.getState().edit(plan.projectId, entry.platform, patch);
	const d = DELIVERY[entry.platform];
	const titleMax = TITLE_MAX[entry.platform];
	const facts = projectFacts(editor);
	const spec = useMemo(() => renderSpec(entry.platform, facts), [entry.platform, facts.canvas.width, facts.canvas.height, facts.fps, facts.seconds]);
	const [tags, setTags] = useState(entry.hashtags.join(" "));
	const [ytTags, setYtTags] = useState(entry.tags.join(", "));
	const [chapters, setChapters] = useState(chapterLines(entry.chapters));
	useEffect(() => setTags(entry.hashtags.join(" ")), [entry.hashtags]);
	useEffect(() => setYtTags(entry.tags.join(", ")), [entry.tags]);
	useEffect(() => setChapters(chapterLines(entry.chapters)), [entry.chapters]);
	const chapterCheck = validChapters(entry.chapters, facts.seconds);
	const [preview, setPreview] = useState<string | null>(null);
	useEffect(() => {
		if (entry.cover === null) return setPreview(null);
		let url: string | null = null;
		let live = true;
		void frameJpeg(editor, entry.cover, { width: 108, height: Math.round((108 * facts.canvas.height) / facts.canvas.width / 2) * 2 })
			.then((b) => {
				if (!live) return;
				url = URL.createObjectURL(b);
				setPreview(url);
			})
			.catch(() => {});
		return () => {
			live = false;
			if (url) URL.revokeObjectURL(url);
		};
	}, [entry.cover, editor, facts.canvas.width, facts.canvas.height]);
	const max = platformSpec(entry.platform)?.text.caption ?? 2200;
	const id = `smm-${entry.platform}`;
	return (
		<div className="flex flex-col gap-2" data-smm-entry={entry.platform}>
			{titleMax && (
				<div className="flex flex-col gap-1">
					<label className="text-muted-foreground text-xs" htmlFor={`${id}-title`}>
						{t("Title")} <span className="tabular-nums">· {entry.title.length}/{titleMax}</span>
					</label>
					<Input id={`${id}-title`} value={entry.title} maxLength={titleMax} onChange={(e) => edit({ title: e.target.value })} data-smm-title />
				</div>
			)}
			<div className="flex flex-col gap-1">
				<label className="text-muted-foreground text-xs" htmlFor={`${id}-desc`}>
					{t("Description")} <span className="tabular-nums">· {entry.description.length}/{max}</span>
				</label>
				<Textarea id={`${id}-desc`} rows={4} value={entry.description} onChange={(e) => edit({ description: e.target.value })} data-smm-description />
			</div>
			<div className="flex flex-col gap-1">
				<label className="text-muted-foreground text-xs" htmlFor={`${id}-tags`}>
					{t("Hashtags")} <span className="tabular-nums">· {parseHashtags(tags).length}/{d.hashtags}</span>
				</label>
				<Input id={`${id}-tags`} value={tags} onChange={(e) => setTags(e.target.value)} onBlur={() => edit({ hashtags: parseHashtags(tags).slice(0, Math.max(d.hashtags, 30)) })} data-smm-hashtags />
				{parseHashtags(tags).length > d.hashtags && <p className="text-muted-foreground text-[11px]">{t("{platform}: {max} hashtags work best.", { platform: label(entry.platform), max: d.hashtags })}</p>}
			</div>
			{d.tags && (
				<div className="flex flex-col gap-1">
					<label className="text-muted-foreground text-xs" htmlFor={`${id}-yt`}>
						{t("Tags (YouTube search)")} <span className="tabular-nums">· {ytTags.length}/500</span>
					</label>
					<Input id={`${id}-yt`} value={ytTags} onChange={(e) => setYtTags(e.target.value)} onBlur={() => edit({ tags: ytTags.split(",").map((x) => x.trim()).filter(Boolean) })} data-smm-tags />
				</div>
			)}
			{d.chapters && (
				<div className="flex flex-col gap-1">
					<label className="text-muted-foreground text-xs" htmlFor={`${id}-ch`}>
						{t("Chapters")}
					</label>
					<Textarea id={`${id}-ch`} rows={3} className="font-mono text-xs" value={chapters} placeholder="0:00 …" onChange={(e) => setChapters(e.target.value)} onBlur={() => edit({ chapters: parseChapterLines(chapters) })} data-smm-chapters />
					{chapterCheck.problem && (
						<p className="text-muted-foreground text-[11px]" data-smm-chapters-problem>
							{chapterCheck.problem === "fewer" ? t("YouTube shows chapters only when there are at least three.") : t("YouTube needs every chapter to be at least 10 seconds long.")}
						</p>
					)}
				</div>
			)}
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<span className="text-muted-foreground text-xs">{t("Cover")}</span>
				{preview && <img src={preview} alt="" className="h-12 rounded-sm border object-cover" data-smm-cover-preview />}
				<div className="flex flex-wrap gap-1">
					{plan.frameTimes.map((at) => (
						<button
							key={at}
							type="button"
							onClick={() => edit({ cover: at })}
							aria-pressed={entry.cover === at}
							className={cn(
								"focus-visible:ring-ring h-6 rounded-md border px-1.5 text-[11px] tabular-nums transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
								entry.cover === at
									? "border-primary bg-primary text-primary-foreground"
									: "border-[var(--gz-line-in)] bg-[var(--gz-well)] text-muted-foreground hover:text-foreground",
							)}
							data-smm-cover={at}
						>
							{clock(at)}
						</button>
					))}
					<button
						type="button"
						onClick={() => edit({ cover: null })}
						aria-pressed={entry.cover === null}
						className={cn(
							"focus-visible:ring-ring h-6 rounded-md border px-1.5 text-[11px] transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
							entry.cover === null
								? "border-primary bg-primary text-primary-foreground"
								: "border-[var(--gz-line-in)] bg-[var(--gz-well)] text-muted-foreground hover:text-foreground",
						)}
						data-smm-cover="none"
					>
						{t("The platform's own")}
					</button>
				</div>
				{d.cover === "hand" && entry.cover !== null && <span className="text-muted-foreground text-[11px]">{t("A picture beside the file: upload it as the cover")}</span>}
				{d.cover === "picture" && entry.cover !== null && <span className="text-muted-foreground text-[11px]">{t("YouTube sets a custom cover on verified channels only")}</span>}
			</div>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
				<span className="text-muted-foreground text-xs">{t("Language")}</span>
				<Input className="h-7 w-16 text-xs" value={entry.language} maxLength={8} onChange={(e) => edit({ language: e.target.value.trim() })} data-smm-language />
				{(entry.platform === "youtube" || entry.platform === "shorts") && (
					<Select value={entry.category ?? "none"} onValueChange={(v) => edit({ category: v === "none" ? null : v })}>
						<SelectTrigger className="h-7 w-44 text-xs" data-smm-category>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="none">{t("Category: YouTube's default")}</SelectItem>
							{Object.entries(YT_CATEGORIES).map(([k, v]) => (
								<SelectItem key={k} value={k}>
									{t(v)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}
			</div>
			<div className="flex items-start gap-2.5">
				<Checkbox id={`${id}-ai`} checked={entry.ai} onCheckedChange={(v) => edit({ ai: !!v })} className="mt-0.5" data-smm-ai />
				<label htmlFor={`${id}-ai`} className="text-xs leading-snug">
					{t("Made with AI label")}
					<span className="text-muted-foreground block text-[11px]" data-smm-ai-note>
						{d.aiField ? t(AI_NAME[d.aiField]) : t("Its API has no such field: set it on the site when uploading.")} · {aiFound(plan, t)}
					</span>
				</label>
			</div>
			<p className="text-muted-foreground text-[11px] tabular-nums" data-smm-file>
				{t("File")}: {specLine(spec, facts.canvas)}
			</p>
			{spec.notes.map((n) => (
				<p key={n.text} className="text-muted-foreground text-[11px]">
					{t(n.text, n.vars)}
				</p>
			))}
			{spec.blocked && (
				<p className="text-destructive flex items-start gap-1.5 rounded-lg border border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] px-2.5 py-1.5 text-xs" role="alert" data-smm-blocked>
					<HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
					<span className="min-w-0 break-words">{t(spec.blocked.text, spec.blocked.vars)}</span>
				</p>
			)}
		</div>
	);
}

/** Each optimised platform in its own tab; `only` limits it to these platforms. */
export function SmmEditor({ plan, only, onDrop }: { plan: SmmPlan; only?: PlatformId[]; onDrop?: () => void }) {
	const t = useT();
	const entries = plan.entries.filter((e) => !only || only.includes(e.platform));
	const [tab, setTab] = useState<PlatformId | null>(entries[0]?.platform ?? null);
	const current = entries.find((e) => e.platform === tab) ?? entries[0];
	const seconds = useEditor((e) => e.timeline.getTotalDuration());
	const stale = Math.abs(projectFactsSeconds(seconds) - plan.seconds) > 0.05;
	if (!current) return null;
	return (
		<section className="flex flex-col gap-2.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] p-3" data-smm-editor>
			<div className="flex flex-wrap items-center gap-2">
				<div className="flex min-w-0 flex-wrap gap-0.5 rounded-lg border border-[var(--gz-line-in)] bg-[var(--gz-well)] p-0.5">
					{entries.map((e) => (
						<button
							key={e.platform}
							type="button"
							onClick={() => setTab(e.platform)}
							aria-pressed={current.platform === e.platform}
							className={cn(
								"focus-visible:ring-ring h-7 rounded-md px-3 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
								current.platform === e.platform ? "bg-background text-foreground font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
							)}
							data-smm-tab={e.platform}
						>
							{label(e.platform)}
						</button>
					))}
				</div>
				<span className="min-w-0 flex-1" />
				{onDrop && (
					<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onDrop} data-smm-drop title={t("Back to one text for every platform")}>
						{t("One text")}
					</Button>
				)}
			</div>
			{plan.summary && (
				<p className="text-muted-foreground text-xs" data-smm-summary data-no-translate>
					{plan.summary}
				</p>
			)}
			<p className="text-muted-foreground text-[11px]" data-smm-heard>
				{plan.heard === "captions" ? t("Read the captions and looked at {n} frames", { n: plan.frames }) : plan.heard === "speech" ? t("Listened to the speech and looked at {n} frames", { n: plan.frames }) : t("No speech heard: reviewed {n} frames", { n: plan.frames })}
				{stale ? ` · ${t("made for an earlier cut: press Optimize again")}` : ""}
			</p>
			<EntryForm key={current.platform} plan={plan} entry={current} />
		</section>
	);
}

const projectFactsSeconds = (ticks: number) => ticks / TICKS_PER_SECOND;

// ───────────────────────── the best hour (the account's own numbers) ─────────────────────────

const when = (ms: number) => new Date(ms).toLocaleString(uiLocale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The best hour of each ticked account from its past posts (Late's analytics); «Set» puts it into Schedule. */
export function SmmTimingLines({ accounts, onPick }: { accounts: Array<{ id: string; platform: "youtube" | "instagram" | "tiktok"; name: string }>; onPick: (at: number) => void }) {
	const t = useT();
	const [timing, setTiming] = useState<SmmTiming[] | null>(null);
	const key = accounts.map((a) => a.id).join(",");
	useEffect(() => {
		if (!accounts.length) return;
		let live = true;
		setTiming(null);
		smmTiming(accounts.map((a) => ({ id: a.id, platform: a.platform })))
			.then((r) => live && setTiming(r))
			.catch(() => live && setTiming([]));
		return () => {
			live = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key]);
	if (!accounts.length) return null;
	if (!timing) return <p className="text-muted-foreground text-[11px]">{t("Asking Late for your accounts' numbers…")}</p>;
	return (
		<div className="flex flex-col gap-1" data-smm-timing>
			{timing.map((x) => {
				const name = accounts.find((a) => a.id === x.accountId)?.name ?? x.platform;
				return (
					<div key={x.accountId} className="flex items-center gap-2 text-[11px]" data-smm-timing-row={x.platform} data-smm-timing-at={x.at ?? ""}>
						<span className="text-muted-foreground min-w-0 flex-1">
							{x.at !== null
								? t("{name}: best {when}, by {n} of your posts", { name, when: when(x.at), n: x.posts })
								: x.why === "addon"
									? t("{name}: no numbers — Late's analytics is not on for your plan", { name })
									: x.why === "few"
										? t("{name}: too few posts yet to pick an hour", { name })
										: t("{name}: Late didn't give the numbers", { name })}
						</span>
						{x.at !== null && (
							<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => onPick(x.at as number)} data-smm-timing-pick={x.platform}>
								{t("Set")}
							</Button>
						)}
					</div>
				);
			})}
		</div>
	);
}

// ───────────────────────── the Export window's SMM window ─────────────────────────

/** The Export window's «Оптимизировать (Claude)»: opens the SMM window with the window's platform ticked. */
export function SmmExportButton({ platform, disabled }: { platform?: string; disabled?: boolean }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="ghost" onClick={() => setOpen(true)} disabled={disabled} data-smm-open-export>
				{t("Optimize with AI")}
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				{open && <SmmExportSheet first={platform} close={() => setOpen(false)} />}
			</Dialog>
		</>
	);
}

function SmmExportSheet({ first, close }: { first?: string; close: () => void }) {
	const t = useT();
	const editor = useEditor();
	const lang = useLang((s) => s.lang);
	const projectId = editor.project.getActive().metadata.id;
	const plan = useSmm((s) => s.plans[projectId]);
	const offered = useMemo(() => {
		const mine = platformsFor(lang === "ru" ? "ru" : "en").map((p) => p.id as PlatformId);
		return [...mine, ...PLATFORMS.map((p) => p.id as PlatformId).filter((id) => !mine.includes(id))];
	}, [lang]);
	const [picked, setPicked] = useState<PlatformId[]>(() => {
		const kept = plan?.entries.map((e) => e.platform) ?? [];
		if (kept.length) return kept;
		return first && offered.includes(first as PlatformId) ? [first as PlatformId] : [];
	});
	const toggle = (id: PlatformId) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
	const facts = projectFacts(editor);
	const ready = plan ? picked.filter((id) => plan.entries.some((e) => e.platform === id)) : [];
	const files = renderGroups(ready.map((id) => renderSpec(id, facts))).length;
	const [progress, setProgress] = useState<{ value: number; stage: string } | null>(null);
	const run = useRef<AbortController | null>(null);
	const exportAll = async () => {
		if (!plan) return;
		const abort = new AbortController();
		run.current = abort;
		setProgress({ value: 0, stage: t("Exporting the video") });
		try {
			// the Export window's own «Export to» folder, else ~/Movies/Gaziyav
			const folder = readExportPrefs().folder;
			const out = await exportForPlatforms(editor, plan, ready, { signal: abort.signal, onProgress: (value, stage) => setProgress({ value, stage }), ...(folder ? { folder } : {}) });
			toast.success(t("{n} files exported, each with its texts and cover", { n: out.length }), { description: out.map((o) => o.path.split("/").pop()).join("\n") });
		} catch (error) {
			if (!abort.signal.aborted) toast.error((error as Error).message);
		} finally {
			run.current = null;
			setProgress(null);
		}
	};
	return (
		<DialogContent data-smm-sheet className="flex max-h-[min(46rem,92vh)] w-[min(36rem,calc(var(--gz-editor-w,100vw)-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0">
			<DialogHeader>
				<DialogTitle>{t("Optimize with AI")}</DialogTitle>
				<DialogDescription className="text-xs">{t("Each platform gets its own texts and its own file.")}</DialogDescription>
			</DialogHeader>
			<DialogBody className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
				<section className="flex flex-col gap-1.5">
					<span className="text-muted-foreground text-xs">{t("Where it goes")}</span>
					<div className="flex flex-wrap gap-1.5" data-smm-platforms>
						{offered.map((id) => (
							<button
								key={id}
								type="button"
								onClick={() => toggle(id)}
								aria-pressed={picked.includes(id)}
								className={cn(
									"focus-visible:ring-ring h-7 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
									picked.includes(id)
										? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-primary"
										: "border-[var(--gz-line-in)] bg-[var(--gz-well)] text-muted-foreground hover:text-foreground",
								)}
								data-smm-platform={id}
							>
								{label(id)}
							</button>
						))}
					</div>
				</section>
				<SmmButton platforms={picked} disabled={!!progress} />
				{plan && ready.length > 0 && <SmmEditor plan={plan} only={ready} />}
				{plan && hasAi(plan.ai) && ready.some((id) => !DELIVERY[id].aiField) && <p className="text-muted-foreground text-[11px]">{t("VK, Telegram, Dzen and RuTube: set the AI label on the site when uploading.")}</p>}
			</DialogBody>
			<DialogFooter className="shrink-0 flex-wrap gap-3 border-t border-[var(--gz-divider)]">
				{progress && (
					<div className="flex basis-full flex-col gap-1.5 rounded-xl border border-[var(--gz-line-in)] bg-[var(--gz-s4-card)] p-2.5" data-smm-progress>
						<div className="text-muted-foreground flex items-center gap-2 text-xs">
							<span className="text-foreground min-w-0 flex-1 truncate font-medium">{progress.stage}</span>
							<span className="text-foreground shrink-0 font-medium tabular-nums">{Math.min(99, Math.round(progress.value * 100))}%</span>
							<Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => run.current?.abort()}>
								{t("Cancel")}
							</Button>
						</div>
						<Progress value={Math.min(99, progress.value * 100)} className="h-1.5" />
					</div>
				)}
				<p className="text-muted-foreground min-w-0 flex-1 truncate text-xs" data-smm-files={files}>
					{ready.length ? t("{n} files for {m} platforms", { n: files, m: ready.length }) : t("Tick where it goes, then Optimize")}
				</p>
				<Button variant="ghost" onClick={close}>
					{t("Close")}
				</Button>
				<Button disabled={!files || !!progress} onClick={() => void exportAll()} data-smm-export>
					{t("Export")}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}

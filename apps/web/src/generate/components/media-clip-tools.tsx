"use client";

// A Media clip's Lipsync / Translate creation surface. The chosen Media asset is already the video input: there is no
// second clip picker or upload step. The existing media-tools pipeline performs the real work; this component owns only
// the form, compatible model choice, progress and local takes/history. Nothing runs until words / translated speech exist.
import { useEffect, useMemo, useRef, useState } from "react";
import { Video01Icon, VolumeHighIcon } from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import { formatShortDuration } from "@/cloud/components/source-picker-popover";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { useFal, useKeys } from "@/fal/client";
import { modelsFor } from "@/fal/models";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { chosenModel } from "@/studio/client/actions";
import { placeOnTimeline } from "@/studio/client/editor-bridge";
import { lipsyncMediaClip, translateMediaClip } from "@/studio/client/media-tools";
import { TICKS_PER_SECOND } from "@/wasm";
import { useDraft } from "../run";
import { GenCard, GenList } from "./gen-card";
import { ToolLayout } from "./tool-layout";

const LANGUAGES = DUB_LANGUAGES.filter((l) => l.local);

function useMediaObjectUrl(asset: MediaAsset): string | null {
	const [objectUrl, setObjectUrl] = useState<string | null>(null);
	const externalUrl = asset.url ?? null;
	const file = asset.file ?? null;
	useEffect(() => {
		if (externalUrl || !file) {
			setObjectUrl(null);
			return;
		}
		const next = URL.createObjectURL(file);
		setObjectUrl(next);
		return () => {
			URL.revokeObjectURL(next);
			setObjectUrl((current) => (current === next ? null : current));
		};
	}, [externalUrl, file]);
	return externalUrl ?? objectUrl;
}

function MediaTake({
	made,
	model,
	onReveal,
	onRemove,
}: {
	made: MediaAsset;
	model: string;
	onReveal: () => void;
	onRemove: () => void;
}) {
	const editor = useEditor();
	const url = useMediaObjectUrl(made);
	return (
		<GenCard
			kind={made.type === "audio" ? "audio" : "video"}
			state="done"
			name={made.name}
			meta={[model]}
			url={url ?? undefined}
			onAdd={() => placeOnTimeline(editor, made, editor.playback.getCurrentTime() / TICKS_PER_SECOND)}
			onReveal={onReveal}
			download={url ? { url, name: made.name } : undefined}
			onRemove={onRemove}
			dragData={{ id: made.id, type: "media", name: made.name, mediaType: made.type }}
			hand={made.type !== "audio" ? async () => made : undefined}
		/>
	);
}

export function MediaClipToolDialog({
	asset,
	kind,
	onClose,
}: {
	asset: MediaAsset;
	kind: "lipsync" | "translate";
	onClose: () => void;
}) {
	const t = useT();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const [text, setText] = useState("");
	const [language, setLanguage] = useState("en");
	const [lips, setLips] = useState(asset.type === "video");
	const [busy, setBusy] = useState<string | null>(null);
	const [takes, setTakes] = useState<MediaAsset[]>([]);
	const activeRun = useRef<AbortController | null>(null);
	useEffect(() => {
		setBusy(null);
		setTakes([]);
		return () => {
			activeRun.current?.abort();
			activeRun.current = null;
		};
	}, [projectId, asset.id, kind]);
	// The Voice-over tool's own voice (its draft): the same voice the tool would speak with.
	const [speaker] = useDraft("voice.speaker", "");
	const seconds = Math.max(1, asset.duration ?? 1);
	const connected = useFal((s) => (s.status ? s.status.key : null));
	useEffect(() => {
		if (!useFal.getState().status) void useFal.getState().refresh();
	}, []);
	const keys = useKeys();
	const lipsyncModels = useMemo(() => modelsFor("lipsync", keys), [keys]);
	const models = useMemo(() => lipsyncModels.filter((m) => !m.maxSeconds || seconds <= m.maxSeconds), [lipsyncModels, seconds]);
	const longest = useMemo(() => Math.max(0, ...lipsyncModels.map((m) => m.maxSeconds ?? 0)), [lipsyncModels]);
	const [model, setModel] = useState(() => chosenModel(projectId, seconds).id);
	const compatible = models.some((m) => m.id === model);
	const activeModel = compatible ? model : (models[0]?.id ?? "");
	const wantsLips = kind === "lipsync" || (asset.type === "video" && lips);
	const problem = !wantsLips
		? ""
		: connected === false
			? keys?.backend === "wavespeed"
				? t("Connect {api} in Settings → Services first.", { api: "WaveSpeed" })
				: t("Connect Modal in Settings → Services first.")
			: lipsyncModels.length === 0
				? t("No lipsync model is available in this build.")
				: !models.length
					? t("This clip is too long for the available lipsync models ({seconds} s; the longest takes {max} s).", {
							seconds: Math.round(seconds),
							max: Math.round(longest),
						})
					: "";
	const sourceUrl = useMediaObjectUrl(asset);
	const isVideo = asset.type === "video";
	const hasResults = takes.length > 0;

	const go = async () => {
		if (activeRun.current || busy || problem || (kind === "lipsync" && !text.trim())) return;
		const ctl = new AbortController();
		activeRun.current = ctl;
		const current = () => activeRun.current === ctl && !ctl.signal.aborted && editor.project.getActiveOrNull()?.metadata.id === projectId;
		try {
			setBusy(t("Starting"));
			const stage = (s: string) => { if (current()) setBusy(t(s)); };
			const options = { speaker, modelId: wantsLips ? activeModel : undefined, signal: ctl.signal };
			const made = kind === "lipsync"
				? await lipsyncMediaClip(asset, { text: text.trim(), lang: "auto", ...options }, stage)
				: await translateMediaClip(asset, { language, lips, ...options }, stage);
			if (!current()) return;
			toast.success(made ? t("{name} added to Media", { name: made.name }) : t("The voice is in Media"));
			if (made) setTakes((current) => [made, ...current.filter((take) => take.id !== made.id)]);
			else onClose();
		} catch (e) {
			if (current()) toast.error((e instanceof Error ? e.message : String(e)).split("\n\nDetails:")[0]);
		} finally {
			if (activeRun.current === ctl) {
				activeRun.current = null;
				setBusy(null);
			}
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
			<DialogContent
				layout="custom"
				className="flex h-[min(46rem,calc(100dvh-2rem))] max-w-5xl flex-col overflow-hidden p-0"
				data-media-clip-tool={kind}
			>
				<DialogHeader className="shrink-0 p-3">
					<DialogTitle>{t(kind === "lipsync" ? "Lipsync" : "Translate")}</DialogTitle>
					<span className="text-muted-foreground truncate text-xs" data-no-translate title={asset.name}>
						{asset.name}
					</span>
				</DialogHeader>
				<div className="min-h-0 min-w-0 flex-1" data-tool-window>
					<ToolLayout
						composerMode="unified"
						resultsState={hasResults ? "populated" : "empty"}
						resultsCount={takes.length}
						keepFooterVisible={!!busy}
						form={
							<div className="flex shrink-0 grow flex-col gap-3 p-3 @[40rem]/composer:p-4" data-media-clip-form>
								{/* Compact source asset header chip + clean preview */}
								<section className="flex min-w-0 flex-col gap-2" aria-label={t("Source")}>
									<div
										className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))] flex min-h-[46px] min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5"
										data-media-clip-source-chip=""
									>
										<span
											aria-hidden="true"
											className="border-border/60 bg-muted/40 grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border"
										>
											{isVideo && asset.thumbnailUrl ? (
												// eslint-disable-next-line @next/next/no-img-element
												<img src={asset.thumbnailUrl} alt="" className="size-full object-cover" draggable={false} />
											) : (
												<HugeiconsIcon
													icon={isVideo ? Video01Icon : VolumeHighIcon}
													className="size-4 text-[var(--gz-ai)]"
												/>
											)}
										</span>
										<div className="flex min-w-0 flex-1 flex-col gap-0.5">
											<div className="flex min-w-0 items-center gap-1.5">
												<span className="text-foreground truncate text-xs font-medium" data-no-translate title={asset.name}>
													{asset.name}
												</span>
												<span className="bg-accent/85 text-muted-foreground shrink-0 rounded px-1 py-px text-[10px] font-medium">
													{t(isVideo ? "Video" : "Audio")}
												</span>
												{asset.duration != null && asset.duration > 0 && (
													<span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
														{formatShortDuration(asset.duration)}
													</span>
												)}
											</div>
											<span className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] w-fit rounded border px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
												{t("Media pool")}
											</span>
										</div>
									</div>

									<div className="bg-muted overflow-hidden rounded-xl border border-[var(--gz-panel-edge,var(--border))]">
										{isVideo ? (
											// biome-ignore lint/a11y/useMediaCaption: source preview of the user's own clip
											<video
												src={sourceUrl ?? undefined}
												poster={asset.thumbnailUrl}
												controls
												playsInline
												preload="metadata"
												className="aspect-video max-h-52 w-full object-contain"
												data-media-clip-preview
											>
												<track kind="captions" />
											</video>
										) : (
											// biome-ignore lint/a11y/useMediaCaption: source preview of the user's own sound
											<audio
												src={sourceUrl ?? undefined}
												controls
												preload="metadata"
												className="h-10 w-full p-1"
												data-media-clip-preview
											>
												<track kind="captions" />
											</audio>
										)}
									</div>
								</section>

								{wantsLips && (
									<label className="flex min-w-0 flex-col gap-1">
										<span className="text-muted-foreground text-[11px]">{t("Model")}</span>
										<Select value={activeModel} onValueChange={setModel} disabled={!!busy || !models.length}>
											<SelectTrigger className="h-8 w-full min-w-0 text-xs" data-media-clip-model>
												<SelectValue placeholder={t("Model")} />
											</SelectTrigger>
											<SelectContent>
												{models.map((m) => (
													<SelectItem key={m.id} value={m.id} className="text-xs" data-media-clip-model-option={m.id}>
														{m.title}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</label>
								)}

								{kind === "lipsync" ? (
									<label className="flex min-h-0 flex-1 flex-col gap-1">
										<span className="text-muted-foreground text-[11px]">{t("What they say")}</span>
										<Textarea
											value={text}
											onChange={(e) => setText(e.target.value)}
											placeholder={t("What they say")}
											className="field-sizing-content min-h-24 max-h-56 flex-1 resize-none text-sm"
											data-media-clip-tool-text
										/>
										<span className="text-muted-foreground h-4 self-end text-[11px] tabular-nums">
											{text.trim() ? t("{n} characters", { n: text.trim().length }) : ""}
										</span>
									</label>
								) : (
									<>
										<Select value={language} onValueChange={setLanguage} disabled={!!busy}>
											<SelectTrigger aria-label={t("Translate into")} className="h-8 w-full text-xs">
												<SelectValue />
											</SelectTrigger>
											<SelectContent>
												{LANGUAGES.map((l) => (
													<SelectItem key={l.code} value={l.code} className="text-xs">
														{t(l.name)}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										{isVideo && (
											<label htmlFor="media-tool-lips" className="flex h-8 cursor-pointer items-center gap-2 text-xs">
												<Switch id="media-tool-lips" checked={lips} onCheckedChange={setLips} disabled={!!busy} />
												{t("With lipsync")}
											</label>
										)}
									</>
								)}
								{problem && (
									<p
										role="alert"
										className="text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] rounded-lg border px-2.5 py-1.5 text-[11px] leading-4"
									>
										{problem}
									</p>
								)}
							</div>
						}
						results={
							<div className="flex flex-col gap-2 p-3 empty:hidden" data-media-clip-results>
								{takes.length > 0 && (
									<GenList kind={asset.type === "audio" ? "audio" : "video"}>
										{takes.map((made) => (
											<MediaTake
												key={made.id}
												made={made}
												model={models.find((m) => m.id === activeModel)?.title ?? ""}
												onReveal={() => {
													useAssetsPanelStore.getState().requestRevealMedia(made.id);
													onClose();
												}}
												onRemove={() => setTakes((current) => current.filter((take) => take.id !== made.id))}
											/>
										))}
									</GenList>
								)}
							</div>
						}
						foot={(() => {
							const disabledReason = !busy ? problem || (kind === "lipsync" && !text.trim() ? t("What they say") : "") : "";
							return (
								<div
									className="bg-background border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-t p-3"
									data-media-clip-footer
								>
									{disabledReason && (
										<p id="media-clip-disabled-reason" className="text-muted-foreground text-[11px] leading-snug" data-cta-disabled-reason="media-clip">
											{disabledReason}
										</p>
									)}
									<div className="flex flex-wrap items-center justify-end gap-2">
										{busy && (
											<span role="status" aria-live="polite" className="text-[var(--gz-ai)] mr-auto flex min-w-0 flex-1 items-center gap-2 text-xs font-medium">
												<Spinner className="size-3.5 shrink-0" role="presentation" aria-hidden="true" />
												<span className="truncate">{busy}</span>
											</span>
										)}
										<Button
											variant="ghost"
											className="h-8 shrink-0"
											onClick={() => {
												if (!busy) return onClose();
												activeRun.current?.abort();
												activeRun.current = null;
												setBusy(null);
											}}
											data-media-clip-cancel={busy ? "" : undefined}
										>
											{t(busy ? "Cancel" : "Close")}
										</Button>
										<Button
											className="h-8"
											disabled={!!busy || !!problem || (kind === "lipsync" && !text.trim())}
											title={disabledReason || undefined}
											aria-describedby={disabledReason ? "media-clip-disabled-reason" : undefined}
											onClick={() => void go()}
											data-media-clip-tool-run
										>
											{busy && <Spinner className="size-3" role="presentation" aria-hidden="true" />}
											{takes.length ? t("Another take") : t(kind === "lipsync" ? "Lipsync" : "Translate")}
										</Button>
									</div>
								</div>
							);
						})()}
					/>
				</div>
			</DialogContent>
		</Dialog>
	);
}

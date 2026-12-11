"use client";

// A Media clip's Lipsync / Translate creation surface. The chosen Media asset is already the video input: there is no
// second clip picker or upload step. The existing media-tools pipeline performs the real work; this component owns only
// the form, compatible model choice, progress and local takes/history. Nothing runs until words / translated speech exist.
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { useStudioStore } from "@/studio/client/studio-store";
import { TICKS_PER_SECOND } from "@/wasm";
import { GenCard, GenList } from "./gen-card";
import { ToolLayout } from "./tool-layout";
import { useDraft } from "../run";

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

function MediaTake({ made, model, onReveal, onRemove }: { made: MediaAsset; model: string; onReveal: () => void; onRemove: () => void }) {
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

export function MediaClipToolDialog({ asset, kind, onClose }: { asset: MediaAsset; kind: "lipsync" | "translate"; onClose: () => void }) {
	const t = useT();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const [text, setText] = useState("");
	const [language, setLanguage] = useState("en");
	const [lips, setLips] = useState(asset.type === "video");
	const [busy, setBusy] = useState<string | null>(null);
	const [takes, setTakes] = useState<MediaAsset[]>([]);
	// The Voice-over tool's own voice (its draft): the same voice the tool would speak with.
	const [speaker] = useDraft("voice.speaker", "");
	const seconds = Math.max(1, asset.duration ?? 1);
	// The model list's emptiness has causes a person must be told apart: no Modal connection, no lipsync row in this
	// build, or a clip longer than every model takes. One "too long" sentence for all three sent the user hunting a
	// shorter clip while the real cause was Settings.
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
			? keys?.backend === "wavespeed" ? t("Connect {api} in Settings → Services first.", { api: "WaveSpeed" }) : t("Connect Modal in Settings → Services first.")
			: lipsyncModels.length === 0
				? t("No lipsync model is available in this build.")
				: !models.length
					? t("This clip is too long for the available lipsync models ({seconds} s; the longest takes {max} s).", { seconds: Math.round(seconds), max: Math.round(longest) })
					: "";
	const sourceUrl = useMediaObjectUrl(asset);

	const go = async () => {
		if (busy || problem || (kind === "lipsync" && !text.trim())) return;
		try {
			setBusy(t("Starting"));
			const stage = (s: string) => setBusy(t(s));
			if (wantsLips && activeModel) useStudioStore.getState().patch(projectId, { model: activeModel });
			const made =
				kind === "lipsync"
					? await lipsyncMediaClip(asset, { text: text.trim(), speaker, lang: "auto" }, stage)
					: await translateMediaClip(asset, { language, speaker, lips }, stage);
			toast.success(made ? t("{name} added to Media", { name: made.name }) : t("The voice is in Media"));
			if (made) setTakes((current) => [made, ...current.filter((take) => take.id !== made.id)]);
			else onClose();
		} catch (e) {
			toast.error((e instanceof Error ? e.message : String(e)).split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
			<DialogContent layout="custom" className="flex h-[min(46rem,calc(100dvh-2rem))] max-w-5xl flex-col overflow-hidden p-0" data-media-clip-tool={kind}>
				<DialogHeader className="shrink-0 p-3">
					<DialogTitle>{t(kind === "lipsync" ? "Lipsync" : "Translate")}</DialogTitle>
					<span className="text-muted-foreground truncate text-xs" data-no-translate title={asset.name}>
						{asset.name}
					</span>
				</DialogHeader>
				<div className="min-h-0 min-w-0 flex-1" data-tool-window>
					<ToolLayout
						form={
							<div className="flex shrink-0 grow flex-col gap-3 p-3" data-media-clip-form>
								<section className="flex min-w-0 flex-col gap-2" aria-label={t("Source")}>
									<span className="text-muted-foreground text-[11px]">{t("Source")}</span>
									<div className="bg-muted overflow-hidden rounded-lg border">
										{asset.type === "video" ? (
											// biome-ignore lint/a11y/useMediaCaption: source preview of the user's own clip
											<video src={sourceUrl ?? undefined} poster={asset.thumbnailUrl} controls playsInline preload="metadata" className="aspect-video max-h-48 w-full object-contain" data-media-clip-preview><track kind="captions" /></video>
										) : (
											// biome-ignore lint/a11y/useMediaCaption: source preview of the user's own sound
											<audio src={sourceUrl ?? undefined} controls preload="metadata" className="h-9 w-full" data-media-clip-preview><track kind="captions" /></audio>
										)}
									</div>
									<span className="text-muted-foreground truncate text-[11px]" data-no-translate>{asset.name}</span>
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
										<Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What they say")} className="field-sizing-content min-h-24 max-h-56 flex-1 resize-none text-sm" data-media-clip-tool-text />
										<span className="text-muted-foreground h-4 self-end text-[11px] tabular-nums">{text.trim() ? t("{n} characters", { n: text.trim().length }) : ""}</span>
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
														{l.name}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										{asset.type === "video" && (
											<label htmlFor="media-tool-lips" className="flex h-8 cursor-pointer items-center gap-2 text-xs">
												<Switch id="media-tool-lips" checked={lips} onCheckedChange={setLips} disabled={!!busy} />
												{t("With lipsync")}
											</label>
										)}
									</>
								)}
								{problem && (
									<p role="alert" className="text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] rounded-lg border px-2.5 py-1.5 text-[11px] leading-4">
										{problem}
									</p>
								)}
							</div>
						}
						results={
							<div className="p-3 empty:hidden" data-media-clip-results>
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
							</div>
						}
						foot={(() => {
							const disabledReason = !busy ? (problem || (kind === "lipsync" && !text.trim() ? t("What they say") : "")) : "";
							return (
								<div className="bg-background border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-t p-3" data-media-clip-footer>
									{disabledReason && (
										<p id="media-clip-disabled-reason" className="text-muted-foreground text-[11px] leading-snug" data-cta-disabled-reason="media-clip">
											{disabledReason}
										</p>
									)}
									<div className="flex flex-wrap items-center justify-end gap-2">
										{busy && (
											<span className="text-[var(--gz-ai)] mr-auto flex min-w-0 items-center gap-2 text-xs font-medium">
												<Spinner className="size-3.5 shrink-0" />
												<span className="truncate">{busy}</span>
											</span>
										)}
										<Button variant="ghost" className="h-8" disabled={!!busy} onClick={onClose}>
											{t("Close")}
										</Button>
										<Button
											className="h-8"
											disabled={!!busy || !!problem || (kind === "lipsync" && !text.trim())}
											title={disabledReason || undefined}
											aria-describedby={disabledReason ? "media-clip-disabled-reason" : undefined}
											onClick={() => void go()}
											data-media-clip-tool-run
										>
											{busy && <Spinner className="size-3" />}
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

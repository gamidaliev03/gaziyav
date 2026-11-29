"use client";

// «My voices» (the owner, 27.11: «в строчку списка голосов плюсик адд войс, это отдельный процесс: нажимаешь плюсик, он
// списывает сумму за клон голоса и делает клон либо из файла либо с таймлайна»). A voice is never cloned by itself. Where
// the picked voice model's platform can clone, a picker's list ends with «＋ Add voice», and that row opens ONE small
// dialog: the source (a file, or the clip selected on the timeline — its own sound), the name, the consent tick, the
// price on this platform said before the button, and the button that spends it. A voice belongs to one platform and
// shows only in the lists of that platform's models, in every picker. Kept for good on this Mac
// (Application Support/Gaziyav/Voices).
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Spinner } from "@/components/ui/spinner";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useChoice } from "@/fal/client";
import { usd } from "@/fal/models";
import { useT } from "@/i18n";
import { refreshServer } from "@/studio/client/actions";
import { followJob, type JobState, type SavedVoice, studioApi, uploadOnce } from "@/studio/client/api";
import { useStudioStore } from "@/studio/client/studio-store";
import { ownSoundFile, selectedOwnSound } from "@/studio/client/voice-timeline";
import { platformOf, sharesVoices } from "@/wavespeed/voice-platforms";

const NO_VOICES: never[] = [];

/** Every voice added on this Mac, of any platform (read once from the server when nothing is there yet). */
export function useAllSavedVoices(): SavedVoice[] {
	// One empty list for «no server yet»: a fresh [] on every read made the store re-render forever.
	const voices = useStudioStore((s) => s.server?.voices ?? NO_VOICES);
	const hasServer = useStudioStore((s) => !!s.server);
	useEffect(() => {
		if (!hasServer) void refreshServer();
	}, [hasServer]);
	return voices;
}

/** «My voices» of the picked voice model's platform only: a voice of another platform is never offered. */
export function useSavedVoices(): SavedVoice[] {
	const all = useAllSavedVoices();
	const platform = platformOf(useChoice("tts").id)?.id;
	return useMemo(() => all.filter((v) => sharesVoices(v.platform, platform)), [all, platform]);
}

/** Asks, then removes one of «My voices»; true when it was removed. */
export async function removeSavedVoice(id: string, t: (s: string) => string): Promise<boolean> {
	if (!window.confirm(t("Remove this voice from My voices?"))) return false;
	useStudioStore.getState().setServer(await studioApi.deleteVoice(id));
	return true;
}

/**
 * Clones the voice of the clip selected on the timeline (its own sound) on the picked voice model's platform — the
 * same request as «＋ Add voice» → «From the timeline» (consent given by the person, the price said before it); the new
 * voice's id. Used by the clip's small Lipsync / Translate windows.
 */
export async function cloneSelectedClipVoice(editor: EditorCore, platformId: string, cloneUsd: number, name: string, onStage?: (s: string | null) => void): Promise<string> {
	const sound = selectedOwnSound(editor);
	if (!sound || sound.silent) throw new Error("Select the clip on the timeline first");
	const piece = await ownSoundFile(sound);
	const job = await studioApi.startVoiceClone({ ...piece, name, platform: platformId, consent: true, ...(cloneUsd > 0 ? { confirmUsd: cloneUsd } : {}) });
	const show = (s: JobState) => onStage?.(s.stages.find((x) => x.status === "running")?.title ?? null);
	show(job);
	const end = await followJob(job.id, show);
	onStage?.(null);
	if (end.status !== "done") throw new Error(end.error ?? "The voice wasn't added.");
	await refreshServer();
	return (end.result as { voice: SavedVoice }).voice.id;
}

type Source = { kind: "file"; file: File } | { kind: "timeline" };

/** The price of adding a voice on a platform, as the line before the button says it. */
export function addVoicePriceLine(t: ReturnType<typeof useT>, platform: string, cloneUsd: number): string {
	if (cloneUsd <= 0) return t("On {platform} adding a voice is free.", { platform });
	return cloneUsd >= 1
		? t("A clone on {platform} costs {price}, more than a dollar, once per voice.", { platform, price: usd(cloneUsd) })
		: t("A clone on {platform} costs {price}, once per voice.", { platform, price: usd(cloneUsd) });
}

/**
 * «＋ Add voice»: where the sample comes from (a file, or the clip selected on the timeline — its own sound), the name,
 * the consent, and what it costs on the picked model's platform — said before the button that spends it.
 */
export function AddVoiceDialog({ open, onOpenChange, onAdded, file }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded: (id: string) => void; /** A sound from Media: the sample is that file. */ file?: File }) {
	const t = useT();
	const editor = useEditor();
	const model = useChoice("tts");
	const platform = platformOf(model.id);
	const clone = platform?.clone ?? null;
	const fileInput = useRef<HTMLInputElement>(null);
	const [source, setSource] = useState<Source | null>(null);
	const [name, setName] = useState("");
	const [consent, setConsent] = useState(false);
	const [stage, setStage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// the clip selected on the timeline right now: a video or an audio clip with its own sound
	const selected = open ? selectedOwnSound(editor) : null;
	const fromTimeline = !!selected && !selected.silent;

	// opened on a Media sound: that file is the sample, its name the voice's
	useEffect(() => {
		if (open && file) {
			setSource({ kind: "file", file });
			setName((n) => n || file.name.replace(/\.[^.]+$/, ""));
		}
	}, [open, file]);
	useEffect(() => {
		if (!open) {
			setSource(null);
			setName("");
			setConsent(false);
			setError(null);
		}
	}, [open]);

	// the model changed under the open dialog to one whose platform can't clone: nothing to add here
	useEffect(() => {
		if (open && !clone) onOpenChange(false);
	}, [open, clone, onOpenChange]);

	if (!platform || !clone) return null;
	const label = source?.kind === "file" ? source.file.name : source?.kind === "timeline" ? (selected?.name ?? "") : "";

	const add = async () => {
		if (!source || !consent || stage) return;
		setError(null);
		setStage("Sending the recording");
		try {
			let piece: { fileId: string; start?: number; length?: number };
			if (source.kind === "file") {
				piece = { fileId: (await uploadOnce(`voice-sample:${source.file.name}:${source.file.size}:${source.file.lastModified}`, source.file)).fileId };
			} else {
				const sound = selectedOwnSound(editor);
				if (!sound) throw new Error("Select the clip on the timeline first");
				piece = await ownSoundFile(sound);
			}
			// the price the dialog showed goes with the request: the server spends it only when it is still the price
			const job = await studioApi.startVoiceClone({ ...piece, name: name.trim() || undefined, platform: platform.id, consent: true, ...(clone.usd > 0 ? { confirmUsd: clone.usd } : {}) });
			const show = (s: JobState) => setStage(s.stages.find((x) => x.status === "running")?.title ?? null);
			show(job);
			const end = await followJob(job.id, show);
			if (end.status !== "done") throw new Error(end.error ?? "The voice wasn't added.");
			const voice = (end.result as { voice: SavedVoice }).voice;
			await refreshServer();
			onAdded(voice.id);
			onOpenChange(false);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setStage(null);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(o) => !stage && onOpenChange(o)}>
			<DialogContent className="max-w-sm" data-testid="add-voice" data-add-voice-platform={platform.id}>
				<DialogHeader>
					<DialogTitle>{t("Add voice")}</DialogTitle>
					<DialogDescription data-testid="add-voice-platform">{t("For {platform} voice models", { platform: platform.title })}</DialogDescription>
				</DialogHeader>
				{/* one anatomy (header / body / footer, one inset): the way in is a two-way choice, the hint and the
				    fields lie inside the body, the actions on one line at the foot, the primary last */}
				<DialogBody className="gap-3">
					<input
						ref={fileInput}
						type="file"
						accept="audio/*,video/*"
						hidden
						data-testid="my-voices-file"
						onChange={(e) => {
							const f = e.target.files?.[0];
							e.target.value = "";
							if (!f) return;
							setSource({ kind: "file", file: f });
							setName((n) => n || f.name.replace(/\.[^.]+$/, ""));
							setError(null);
						}}
					/>
					<div className="flex flex-col gap-1.5">
						<Segmented
							aria-label={t("Where the voice comes from")}
							size="md"
							className="w-full"
							value={source?.kind ?? ("" as "file" | "timeline")}
							onValueChange={(v) => {
								if (v === "timeline") {
									setSource({ kind: "timeline" });
									setName((n) => n || selected?.name.replace(/\.[^.]+$/, "") || "");
									setError(null);
								}
							}}
							items={[
								{ value: "file", label: t("From a file…"), disabled: !!stage },
								{ value: "timeline", label: t("From the timeline"), disabled: !!stage || !fromTimeline, title: fromTimeline ? undefined : t(selected?.silent ? "This clip has no sound of its own." : "Select the clip on the timeline first") },
							]}
							itemProps={(v) =>
								v === "file"
									? { "data-testid": "add-voice-file", onClick: () => fileInput.current?.click() }
									: { "data-testid": "add-voice-timeline" }
							}
						/>
						<span className="text-muted-foreground min-h-4 truncate text-[11px]" data-testid="add-voice-source" data-no-translate>
							{label || t("10–30 s of one person talking")}
						</span>
					</div>
					<input
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder={t("Name of the voice")}
						aria-label={t("Name of the voice")}
						data-testid="add-voice-name"
						className="border-input placeholder:text-muted-foreground h-8 w-full rounded-md border bg-transparent px-2.5 text-xs outline-none focus:border-primary"
					/>
					<label htmlFor="add-voice-consent" className="flex items-start gap-2 text-xs leading-snug">
						<Checkbox id="add-voice-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-px" />
						{t("This is my voice, or the person agreed to have it cloned")}
					</label>
					<p className="text-xs leading-snug" data-testid="add-voice-price" data-add-voice-usd={clone.usd}>
						{addVoicePriceLine(t, platform.title, clone.usd)}
					</p>
					{stage && (
						<span className="text-muted-foreground text-xs" data-testid="add-voice-stage">
							{t(stage)}
						</span>
					)}
					{error && (
						<p className="text-destructive text-xs whitespace-pre-wrap" data-testid="add-voice-error">
							{t(error.split("\n\nDetails:")[0])}
						</p>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="ghost" disabled={!!stage} onClick={() => onOpenChange(false)}>
						{t("Cancel")}
					</Button>
					<Button disabled={!source || !consent || !!stage} onClick={() => void add()} data-testid="my-voices-run">
						{stage && <Spinner className="size-3" />}
						{clone.usd > 0 ? t("Clone for {price}", { price: usd(clone.usd) }) : t("Add voice")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

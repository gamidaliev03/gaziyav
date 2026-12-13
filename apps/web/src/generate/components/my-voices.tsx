"use client";

// «My voices» (the owner, 27.11): a voice is NEVER cloned automatically when attaching a sample. Where the picked voice
// model's platform can clone, a picker's list ends with «＋ Add voice», opening ONE deliberate dialog: unified `+`
// sample picker (Timeline / Media pool / Computer + drag-drop), the voice name, the explicit consent checkbox, the
// platform price said before the button, and the button that spends it.
import { useEffect, useMemo, useState } from "react";
import { AttachmentComposer } from "@/cloud/components/attachment-composer";
import {
	type AttachedItem,
	type AttachmentRoleSpec,
	makeAttachmentUid,
	sourceMetadataOf,
} from "@/cloud/components/attachment-roles";
import { fileSeconds, type Source } from "@/cloud/components/source-pick";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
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

const VOICE_SAMPLE_ROLES: AttachmentRoleSpec[] = [
	{ id: "sample", label: "Voice audio", accept: ["audio"], max: 1, required: true },
];

/** Every voice added on this Mac, of any platform (read once from the server when nothing is there yet). */
export function useAllSavedVoices(): SavedVoice[] {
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
 * same request as «＋ Add voice» (consent given by the person, the price said before it); returns the new voice's id.
 */
export async function cloneSelectedClipVoice(
	editor: EditorCore,
	platformId: string,
	cloneUsd: number,
	name: string,
	onStage?: (s: string | null) => void,
): Promise<string> {
	const sound = selectedOwnSound(editor);
	if (!sound || sound.silent) throw new Error("Select the clip on the timeline first");
	const piece = await ownSoundFile(sound);
	const job = await studioApi.startVoiceClone({
		...piece,
		name,
		platform: platformId,
		consent: true,
		...(cloneUsd > 0 ? { confirmUsd: cloneUsd } : {}),
	});
	const show = (s: JobState) => onStage?.(s.stages.find((x) => x.status === "running")?.title ?? null);
	show(job);
	const end = await followJob(job.id, show);
	onStage?.(null);
	if (end.status !== "done") throw new Error(end.error ?? "The voice wasn't added.");
	await refreshServer();
	return (end.result as { voice: SavedVoice }).voice.id;
}

/** The price of adding a voice on a platform, as the line before the button says it. */
export function addVoicePriceLine(t: ReturnType<typeof useT>, platform: string, cloneUsd: number): string {
	if (cloneUsd <= 0) return t("On {platform} adding a voice is free.", { platform });
	return cloneUsd >= 1
		? t("A clone on {platform} costs {price}, more than a dollar, once per voice.", { platform, price: usd(cloneUsd) })
		: t("A clone on {platform} costs {price}, once per voice.", { platform, price: usd(cloneUsd) });
}

/**
 * Resolves any unified `Source` (Computer file, Media pool audio/video, or Timeline clip with trim range)
 * to the uploaded `{ fileId, start?, length? }` payload for `studioApi.startVoiceClone`.
 */
export async function resolveVoiceCloneSample(
	editor: EditorCore,
	source: Source,
): Promise<{ fileId: string; start?: number; length?: number }> {
	if (source.from === "file") {
		if (!(source.file instanceof File)) throw new Error("This file is not available any more. Import it again.");
		const up = await uploadOnce(
			`voice-sample:${source.file.name}:${source.file.size}:${source.file.lastModified}`,
			source.file,
		);
		if (up.hasAudio === false) throw new Error("This file has no sound");
		return { fileId: up.fileId };
	}
	if (source.from === "media") {
		const asset = editor.media.getAssets().find((a) => a.id === source.id);
		if (!asset?.file) throw new Error("This file is not available any more. Import it again.");
		const up = await uploadOnce(`media:${asset.id}`, asset.file);
		if (up.hasAudio === false) throw new Error("This file has no sound");
		return {
			fileId: up.fileId,
			...(source.trim ? { start: source.trim.from, length: source.trim.length } : {}),
		};
	}
	if (source.from === "clip") {
		const asset = editor.media.getAssets().find((a) => a.id === source.mediaId);
		if (!asset?.file) throw new Error("This file is not available any more. Import it again.");
		const up = await uploadOnce(`media:${asset.id}`, asset.file);
		if (up.hasAudio === false) throw new Error("This clip has no sound of its own.");
		return {
			fileId: up.fileId,
			...(source.trim ? { start: source.trim.from, length: source.trim.length } : {}),
		};
	}
	throw new Error("Choose an audio or video sample with speech.");
}

/**
 * «＋ Add voice»: unified `+` sample picker (Timeline / Media pool / Computer + drag-drop), voice name, explicit
 * consent checkbox, exact platform price, and explicit Clone/Add primary button. Adding audio NEVER auto-clones.
 */
export function AddVoiceDialog({
	open,
	onOpenChange,
	onAdded,
	file,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onAdded: (id: string) => void;
	/** A sound from Media: pre-attaches that file as the voice sample. */
	file?: File;
}) {
	const t = useT();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const model = useChoice("tts");
	const platform = platformOf(model.id);
	const clone = platform?.clone ?? null;
	const [items, setItems] = useState<AttachedItem[]>([]);
	const [name, setName] = useState("");
	const [consent, setConsent] = useState(false);
	const [stage, setStage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	// Opened on a Media sound: attach that file cleanly (reading its duration for the compact chip).
	useEffect(() => {
		if (!open || !file) return;
		let alive = true;
		const uid = makeAttachmentUid();
		setItems([{ uid, source: { from: "file", file }, roleId: "sample", status: "ready" }]);
		setName((n) => n || file.name.replace(/\.[^.]+$/, ""));
		void fileSeconds(file).then((seconds) => {
			if (!alive || seconds === undefined) return;
			setItems((prev) =>
				prev.map((item) =>
					item.uid === uid && item.source.from === "file"
						? { ...item, source: { ...item.source, seconds } }
						: item,
				),
			);
		});
		return () => {
			alive = false;
		};
	}, [open, file]);

	useEffect(() => {
		if (!open) {
			setItems([]);
			setName("");
			setConsent(false);
			setError(null);
		}
	}, [open]);

	// The model changed under the open dialog to one whose platform can't clone: close cleanly.
	useEffect(() => {
		if (open && !clone) onOpenChange(false);
	}, [open, clone, onOpenChange]);

	if (!platform || !clone) return null;

	const sampleItem = items[0] ?? null;
	const sampleMeta = sampleItem ? sourceMetadataOf(sampleItem.source, assets) : null;
	const label = sampleMeta?.name ?? "";

	const handleItemsChange = (next: AttachedItem[]) => {
		setItems(next.slice(0, 1));
		setError(null);
		const chosen = next[0];
		if (chosen) {
			const meta = sourceMetadataOf(chosen.source, assets);
			if (meta?.name) {
				setName((cur) => cur || meta.name.replace(/\.[^.]+$/, ""));
			}
		}
	};

	const add = async () => {
		if (!sampleItem || !consent || stage) return;
		setError(null);
		setStage("Sending the recording");
		try {
			const piece = await resolveVoiceCloneSample(editor, sampleItem.source);
			// The price the dialog showed goes with the request: the server spends it only when it is still the price.
			const job = await studioApi.startVoiceClone({
				...piece,
				name: name.trim() || undefined,
				platform: platform.id,
				consent: true,
				...(clone.usd > 0 ? { confirmUsd: clone.usd } : {}),
			});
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
					<DialogDescription data-testid="add-voice-platform">
						{t("For {platform} voice models", { platform: platform.title })}
					</DialogDescription>
				</DialogHeader>
				<DialogBody className="gap-3">
					<div className="flex flex-col gap-1.5" data-add-voice-picker="">
						<span className="text-muted-foreground text-[11px] font-medium">{t("Where the voice comes from")}</span>
						<AttachmentComposer
							roles={VOICE_SAMPLE_ROLES}
							items={items}
							onChange={handleItemsChange}
							disabled={!!stage}
							compact
						/>
						<span className="text-muted-foreground min-h-4 truncate text-[11px]" data-testid="add-voice-source" data-no-translate={label ? true : undefined}>
							{label || t("10–30 s of one person talking")}
						</span>
					</div>
					<input
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder={t("Name of the voice")}
						aria-label={t("Name of the voice")}
						data-testid="add-voice-name"
						className="border-input placeholder:text-muted-foreground h-8 w-full rounded-md border bg-transparent px-2.5 text-xs outline-none focus:border-[var(--gz-ai)]"
					/>
					<label htmlFor="add-voice-consent" className="flex cursor-pointer items-start gap-2 text-xs leading-snug">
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
					<Button
						type="button"
						variant="ghost"
						data-dialog-cancel=""
						disabled={!!stage}
						onClick={() => onOpenChange(false)}
					>
						{t("Cancel")}
					</Button>
					<Button
						type="button"
						disabled={!sampleItem || !consent || !!stage}
						onClick={() => void add()}
						data-testid="my-voices-run"
					>
						{stage && <Spinner className="size-3" />}
						{clone.usd > 0 ? t("Clone for {price}", { price: usd(clone.usd) }) : t("Add voice")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

"use client";

// The clip's small windows for Lipsync and Translate (the owner, 28.11: «сюда неплохо бы добавить липсинк тоже — такое
// же маленькое окошко: выбранная модель и всё, вводишь текст, и делается липсинк … это по сути маленькое окно, которое
// управляет большим липсинком, шлёт ему команды»; «Перевести выделенный клип — с липсинком и без, по клону голоса»).
// Like Extend clip's window: at the clip, the model in use, one field, one button with its price. They only send the job
// to the MAIN tool — the Lipsync tool's own pipeline (studio/client/actions.ts voiceover → lipsync, the Translator's
// assist/dub.ts): the run shows in that tool, lands as its «Where» says, its result in Media like every generation.
// The voice is cloned from the clip's own sound with the person's consent, as «＋ Add voice» → «From the timeline».
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { toast } from "sonner";
import { applyDubText, translateClipSpeech } from "@/assist/dub";
import { DUB_LANGUAGES } from "@/assist/languages";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EditorCore } from "@/core";
import { unitPrice, useChoice } from "@/fal/client";
import { falModel, price, usd } from "@/fal/models";
import { cloneSelectedClipVoice } from "@/generate/components/my-voices";
import { useT } from "@/i18n";
import { chosenModel, lipsync, voiceOnly, voiceover } from "@/studio/client/actions";
import { currentClip } from "@/studio/client/editor-bridge";
import { useStudioStore } from "@/studio/client/studio-store";
import { openLipsync } from "@/studio/components/lipsync-inspector";
import { estimateSpeechSeconds, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { platformOf, speechUsd } from "@/wavespeed/voice-platforms";
import { useAnchor } from "./on-clip";
import { isOwnId } from "@/owngpu/catalog";
import { OwnResumeLine } from "@/owngpu/components/machine-line";

type ToolKind = "lipsync" | "translate" | "clone" | "talk" | "translate-sound";

export const useClipTool = create<{ open: { kind: ToolKind; trackId: string; elementId: string } | null }>(() => ({ open: null }));
export const openClipTool = (kind: ToolKind, trackId: string, elementId: string) => useClipTool.setState({ open: { kind, trackId, elementId } });
const close = () => useClipTool.setState({ open: null });

const LANGUAGES = DUB_LANGUAGES.filter((l) => l.local);

type AnyElement = { id: string; name?: string; mediaId?: string };
/** A clip of the open scene by its id (any track). */
function elementOf(elementId: string): AnyElement | undefined {
	const tracks = EditorCore.getInstance().scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return undefined;
	const all = [tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])] as unknown as Array<{ elements: AnyElement[] }>;
	for (const t of all) for (const e of t.elements) if (e.id === elementId) return e;
	return undefined;
}

/** The clip chosen as the Lipsync tool's clip (selected and pinned), as ⌥L leaves it. */
function chooseClip(trackId: string, elementId: string): string {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id ?? "";
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
	useStudioStore.getState().pin(projectId, elementId);
	return projectId;
}

/** The prices said before the press: the voice (by its characters), the lipsync (up to the clip's length), the clone. */
function usePrices(chars: number, seconds: number, cloning: boolean, withLips: boolean) {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id ?? "";
	const tts = useChoice("tts");
	const platform = platformOf(tts.id);
	const lipModel = chosenModel(projectId, seconds);
	const lipCatalog = falModel(lipModel.id);
	const speech = chars ? estimateSpeechSeconds(chars, useStudioStore.getState().server?.settings.speechSpeed ?? 1) : seconds;
	const bill = Math.min(lipCatalog?.maxSeconds ?? Number.POSITIVE_INFINITY, Math.max(1, speech + LIPSYNC_TAIL_SECONDS));
	const voiceUsd = chars ? speechUsd(tts, chars, unitPrice(tts)) : 0;
	const lipUsd = withLips && lipCatalog ? price(lipCatalog, bill, unitPrice(lipCatalog)) : 0;
	const cloneUsd = cloning ? (platform?.clone?.usd ?? 0) : 0;
	// all on the own card: time, never money (the own-card rule)
	const own = isOwnId(tts.id) && (!withLips || isOwnId(lipModel.id));
	return { platform, lipModel, voiceUsd, lipUsd, cloneUsd, total: voiceUsd + lipUsd + cloneUsd, own };
}

/** The window's frame at the clip (as Extend clip's): Esc or a press outside closes it. */
function Shell({ elementId, label, data, children, onSubmit }: { elementId: string; label: string; data: string; children: React.ReactNode; onSubmit: () => void }) {
	const pos = useAnchor(elementId);
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const down = (e: PointerEvent) => {
			const el = e.target as HTMLElement | null;
			if (!el || box.current?.contains(el) || el.closest("[data-radix-popper-content-wrapper], [role=listbox]")) return;
			close();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !document.querySelector("[role=listbox]")) {
				e.stopPropagation();
				close();
			}
		};
		window.addEventListener("pointerdown", down, true);
		window.addEventListener("keydown", key, true);
		return () => {
			window.removeEventListener("pointerdown", down, true);
			window.removeEventListener("keydown", key, true);
		};
	}, []);
	// the caret in the words: the menu that opened this gives the focus back to its trigger as it closes, after the
	// field's own autoFocus — so the first field is focused once that is over (the checker, 28.11: no caret)
	const shown = !!pos;
	useEffect(() => {
		if (!shown) return;
		const focus = () => {
			const el = box.current?.querySelector<HTMLElement>("textarea, input:not([type=hidden])");
			if (el && !box.current?.contains(document.activeElement)) el.focus();
		};
		const timers = [40, 160, 400].map((ms) => setTimeout(focus, ms));
		return () => timers.forEach(clearTimeout);
	}, [shown]);
	if (!pos || typeof document === "undefined") return null;
	return createPortal(
		<div
			ref={box}
			role="dialog"
			aria-label={label}
			data-clip-tool={data}
			className="bg-popover text-popover-foreground fixed z-[290] flex w-80 flex-col gap-2 rounded-md border p-2 shadow-xl"
			style={{ left: pos.left, ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }) }}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			onContextMenu={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSubmit();
				e.stopPropagation();
			}}
		>
			{children}
		</div>,
		document.body,
	);
}

/** «Clone the clip's voice» with the consent the big tool asks (only where the voice model's platform clones). */
function CloneRow({ on, setOn, consent, setConsent, price: cloneUsd, can }: { on: boolean; setOn: (v: boolean) => void; consent: boolean; setConsent: (v: boolean) => void; price: number; can: boolean }) {
	const t = useT();
	if (!can) return null;
	return (
		<div className="flex flex-col gap-1">
			<label htmlFor="clip-tool-clone" className="flex h-7 cursor-pointer items-center gap-2 text-xs">
				<Switch id="clip-tool-clone" checked={on} onCheckedChange={setOn} data-clip-tool-clone />
				{t("The clip's own voice")}
				{on && cloneUsd > 0 && <span className="text-muted-foreground tabular-nums">· {usd(cloneUsd)}</span>}
			</label>
			{on && (
				<label htmlFor="clip-tool-consent" className="flex min-h-7 cursor-pointer items-start gap-2 text-[11px] leading-snug">
					<Checkbox id="clip-tool-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-px" data-clip-tool-consent />
					{t("This is my voice, or the person agreed to have it cloned")}
				</label>
			)}
		</div>
	);
}

function LipsyncTool({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const [text, setText] = useState("");
	const [clone, setClone] = useState(true);
	const [consent, setConsent] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const clip = currentClip(EditorCore.getInstance());
	const p = usePrices(text.trim().length, clip?.length ?? 0, clone, true);
	const canClone = !!p.platform?.clone;
	const cloning = canClone && clone;
	const go = async () => {
		if (busy) return;
		if (!text.trim()) return setProblem(t("Type what they say"));
		if (cloning && !consent) return setProblem(t("This is my voice, or the person agreed to have it cloned"));
		setProblem(null);
		const editor = EditorCore.getInstance();
		const projectId = chooseClip(trackId, elementId);
		try {
			const patch = useStudioStore.getState().patch;
			if (cloning) {
				setBusy(t("Cloning the voice"));
				const voice = await cloneSelectedClipVoice(editor, p.platform?.id ?? "", p.cloneUsd, `${clip?.asset.name.replace(/\.[^.]+$/, "") ?? "Clip"} · voice`, (s) => s && setBusy(t(s)));
				patch(projectId, { voice });
			}
			// typed words (not the timeline's or a file's sound): the voice says them
			if (!cloning && ["timeline", "file"].includes(useStudioStore.getState().draft(projectId).voice)) patch(projectId, { voice: "" });
			patch(projectId, { text: text.trim() });
			close();
			// the Lipsync tool's own run (it shows there, lands as its «Where» says, its result in Media)
			const voiced = await voiceover(editor, projectId);
			if (voiced?.error) throw new Error(voiced.error);
			await lipsync(editor, projectId, undefined, { maxUsd: p.lipUsd });
		} catch (e) {
			toast.error((e as Error).message.split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};
	return (
		<Shell elementId={elementId} label={t("Lipsync")} data="lipsync" onSubmit={() => void go()}>
			<Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What they say")} className="min-h-14 resize-none text-xs" maxLength={2000} data-clip-tool-text />
			<span className="text-muted-foreground truncate px-0.5 text-[11px]" data-clip-tool-model>
				{p.lipModel.title}
			</span>
			<CloneRow on={clone} setOn={setClone} consent={consent} setConsent={setConsent} price={p.cloneUsd} can={canClone} />
			{problem && <p className="text-destructive text-[11px] leading-snug">{problem}</p>}
			<OwnResumeLine job="lipsync" />
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={!!busy} onClick={() => void go()} data-clip-tool-run data-clip-tool-usd={p.total}>
				<span>{busy ?? t("Lipsync")}</span>
				<span className="tabular-nums opacity-80">{busy ? <Spinner className="size-3" /> : text.trim() && !p.own ? t("up to {price}", { price: usd(p.total) }) : ""}</span>
			</Button>
			<button type="button" className="text-muted-foreground hover:text-foreground inline-flex h-6 items-center self-start text-[11px] underline-offset-2 hover:underline" onClick={() => { close(); openLipsync({ trackId, elementId }); }} data-clip-tool-more>
				{t("More settings")}
			</button>
		</Shell>
	);
}

function TranslateTool({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const [language, setLanguage] = useState("en");
	const [lips, setLips] = useState(true);
	const [clone, setClone] = useState(true);
	const [consent, setConsent] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const clip = currentClip(EditorCore.getInstance());
	// the words are not known before they are heard: priced by the clip's length (about 15 characters a second)
	const p = usePrices(Math.round((clip?.length ?? 0) * 15), clip?.length ?? 0, clone, lips);
	const canClone = !!p.platform?.clone;
	const cloning = canClone && clone;
	const go = async () => {
		if (busy) return;
		if (cloning && !consent) return setProblem(t("This is my voice, or the person agreed to have it cloned"));
		setProblem(null);
		const editor = EditorCore.getInstance();
		const projectId = chooseClip(trackId, elementId);
		const now = currentClip(editor);
		if (!now) return setProblem(t("Select a clip with speech"));
		try {
			const patch = useStudioStore.getState().patch;
			if (cloning) {
				setBusy(t("Cloning the voice"));
				const voice = await cloneSelectedClipVoice(editor, p.platform?.id ?? "", p.cloneUsd, `${now.asset.name.replace(/\.[^.]+$/, "")} · voice`, (s) => s && setBusy(t(s)));
				patch(projectId, { voice });
			}
			// the Translator's own pipeline: heard → translated → spoken → (lips)
			const heard = await translateClipSpeech({ editor, clip: now, language, signal: new AbortController().signal, onStage: (s) => setBusy(t(s)) });
			patch(projectId, { source: "clip", audioOnly: !lips });
			applyDubText(projectId, heard);
			close();
			const voiced = await voiceover(editor, projectId);
			if (voiced?.error) throw new Error(voiced.error);
			if (lips) await lipsync(editor, projectId, undefined, { maxUsd: p.lipUsd });
			else voiceOnly(editor, projectId);
		} catch (e) {
			toast.error((e as Error).message.split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};
	return (
		<Shell elementId={elementId} label={t("Translate")} data="translate" onSubmit={() => void go()}>
			<Select value={language} onValueChange={setLanguage} disabled={!!busy}>
				<SelectTrigger aria-label={t("Translate into")} className="h-8 w-full text-xs" data-clip-tool-language>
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
			<label htmlFor="clip-tool-lips" className="flex h-7 cursor-pointer items-center gap-2 text-xs">
				<Switch id="clip-tool-lips" checked={lips} onCheckedChange={setLips} data-clip-tool-lips />
				{t("With lipsync")}
			</label>
			<CloneRow on={clone} setOn={setClone} consent={consent} setConsent={setConsent} price={p.cloneUsd} can={canClone} />
			{problem && <p className="text-destructive text-[11px] leading-snug">{problem}</p>}
			<OwnResumeLine job="tts" />
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={!!busy} onClick={() => void go()} data-clip-tool-run data-clip-tool-usd={p.total}>
				<span className="truncate">{busy ?? t("Translate")}</span>
				<span className="tabular-nums opacity-80">{busy ? <Spinner className="size-3" /> : p.own ? "" : t("about {price}", { price: usd(p.total) })}</span>
			</Button>
		</Shell>
	);
}

/** «Clone voice…» on a clip with speech: a voice made from its sound (the «＋ Add voice» request), then in every list. */
function CloneTool({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const tts = useChoice("tts");
	const platform = platformOf(tts.id);
	const [name, setName] = useState(() => elementOf(elementId)?.name?.replace(/\.[^.]+$/, "") ?? "");
	const [consent, setConsent] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const cloneUsd = platform?.clone?.usd ?? 0;
	const go = async () => {
		if (busy) return;
		if (!platform?.clone) return setProblem(t("This voice model makes no voices: pick Qwen3 TTS or MiniMax in Settings → Services"));
		if (!consent) return setProblem(t("This is my voice, or the person agreed to have it cloned"));
		setProblem(null);
		const editor = EditorCore.getInstance();
		editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
		try {
			setBusy(t("Cloning the voice"));
			await cloneSelectedClipVoice(editor, platform.id, cloneUsd, name.trim() || t("My voice"), (st) => st && setBusy(t(st)));
			toast.success(t("The voice is in My voices"));
			close();
		} catch (e) {
			setProblem((e as Error).message.split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};
	return (
		<Shell elementId={elementId} label={t("Clone voice")} data="clone" onSubmit={() => void go()}>
			<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Name of the voice")} aria-label={t("Name of the voice")} className="border-input placeholder:text-muted-foreground h-8 w-full rounded-md border bg-transparent px-2.5 text-xs outline-none focus:border-primary" data-clip-tool-name />
			<span className="text-muted-foreground text-[11px]">{t("10–30 s of one person talking")}</span>
			<label htmlFor="clip-tool-consent2" className="flex min-h-7 cursor-pointer items-start gap-2 text-[11px] leading-snug">
				<Checkbox id="clip-tool-consent2" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-px" data-clip-tool-consent />
				{t("This is my voice, or the person agreed to have it cloned")}
			</label>
			{problem && <p className="text-destructive text-[11px] leading-snug">{problem}</p>}
			<OwnResumeLine job="tts" />
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={!!busy} onClick={() => void go()} data-clip-tool-run data-clip-tool-usd={cloneUsd}>
				<span className="truncate">{busy ?? t("Clone voice")}</span>
				<span className="tabular-nums opacity-80">{busy ? <Spinner className="size-3" /> : cloneUsd > 0 ? usd(cloneUsd) : ""}</span>
			</Button>
		</Shell>
	);
}

/** «Make it talk…» on a picture: the words in the Voice-over tool's voice, then AI video's Avatar tab with the picture
 * and that voice set — its model, its price, its Generate (the main tools; nothing runs on its own here but the voice). */
function TalkTool({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const [text, setText] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const tts = useChoice("tts");
	const chars = text.trim().length;
	const voiceUsd = chars ? speechUsd(tts, chars, unitPrice(tts)) : 0;
	const go = async () => {
		if (busy || !text.trim()) return;
		const editor = EditorCore.getInstance();
		const element = elementOf(elementId);
		const picture = element?.mediaId ? editor.media.getAssets().find((a) => a.id === element.mediaId) : undefined;
		if (!picture) return;
		setBusy(t("Voicing the words"));
		const { generate } = await import("@/generate/run");
		let voice: import("@/media/types").MediaAsset | null = null;
		const made = await generate("voice", { text: text.trim(), speaker: "", lang: "auto" }, { toMedia: (a) => (voice = a) });
		setBusy(null);
		if (!made || !voice) return;
		close();
		const { handOver } = await import("@/generate/handover");
		await handOver("talk", [picture], [voice]);
	};
	return (
		<Shell elementId={elementId} label={t("Make it talk")} data="talk" onSubmit={() => void go()}>
			<Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What should the voice say?")} className="min-h-14 resize-none text-xs" maxLength={2000} data-clip-tool-text />
			<span className="text-muted-foreground truncate px-0.5 text-[11px]">{tts.title}</span>
			<OwnResumeLine job="tts" />
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={!!busy || !chars} onClick={() => void go()} data-clip-tool-run data-clip-tool-usd={voiceUsd}>
				<span className="truncate">{busy ?? t("Voice it, then the avatar")}</span>
				<span className="tabular-nums opacity-80">{busy ? <Spinner className="size-3" /> : chars && !isOwnId(tts.id) ? t("from {price}", { price: usd(voiceUsd) }) : ""}</span>
			</Button>
		</Shell>
	);
}

/** «Translate…» on a SOUND clip (an audio clip, a detached sound): heard, translated, spoken in the cloned voice (or the
 * Voice-over tool's voice) and put in the clip's place at its start — one ⌘Z back. No lipsync: there is no face. */
function TranslateSoundTool({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const [language, setLanguage] = useState("en");
	const [clone, setClone] = useState(true);
	const [consent, setConsent] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const tts = useChoice("tts");
	const platform = platformOf(tts.id);
	const canClone = !!platform?.clone;
	const cloning = canClone && clone;
	const cloneUsd = cloning ? (platform?.clone?.usd ?? 0) : 0;
	const go = async () => {
		if (busy) return;
		if (cloning && !consent) return setProblem(t("This is my voice, or the person agreed to have it cloned"));
		setProblem(null);
		const editor = EditorCore.getInstance();
		editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
		try {
			let speaker = "";
			if (cloning) {
				setBusy(t("Cloning the voice"));
				speaker = await cloneSelectedClipVoice(editor, platform?.id ?? "", cloneUsd, `${elementOf(elementId)?.name?.replace(/\.[^.]+$/, "") ?? "Clip"} · voice`, (st) => st && setBusy(t(st)));
			}
			const { translateSoundSpeech } = await import("@/assist/dub");
			const heard = await translateSoundSpeech({ editor, ref: { trackId, elementId }, language, signal: new AbortController().signal, onStage: (st) => setBusy(t(st)) });
			setBusy(t("Voicing the words"));
			const { generate } = await import("@/generate/run");
			let voice: import("@/media/types").MediaAsset | null = null;
			const ok = await generate("voice", { text: heard.text, speaker, lang: language }, { toMedia: (a) => (voice = a) });
			if (!ok || !voice) return;
			const { replaceSoundInPlace } = await import("@/studio/client/editor-bridge");
			replaceSoundInPlace(editor, { trackId, elementId }, voice);
			close();
		} catch (e) {
			setProblem((e as Error).message.split("\n\nDetails:")[0]);
		} finally {
			setBusy(null);
		}
	};
	return (
		<Shell elementId={elementId} label={t("Translate")} data="translate-sound" onSubmit={() => void go()}>
			<Select value={language} onValueChange={setLanguage} disabled={!!busy}>
				<SelectTrigger aria-label={t("Translate into")} className="h-8 w-full text-xs" data-clip-tool-language>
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
			<CloneRow on={clone} setOn={setClone} consent={consent} setConsent={setConsent} price={cloneUsd} can={canClone} />
			{problem && <p className="text-destructive text-[11px] leading-snug">{problem}</p>}
			<OwnResumeLine job="tts" />
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={!!busy} onClick={() => void go()} data-clip-tool-run>
				<span className="truncate">{busy ?? t("Translate")}</span>
				{busy && <Spinner className="size-3" />}
			</Button>
		</Shell>
	);
}

/** «Subtitles from speech» on a clip: Auto captions for that clip (the Captions tab's own recognizer and track). */
export async function subtitlesFromSpeech(trackId: string, elementId: string): Promise<void> {
	const editor = EditorCore.getInstance();
	const kept = editor.selection.getSelectedElements();
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
	const { generateLocalCaptions } = await import("@/transcribe/captions");
	const { insertCaptionChunksAsTextTrack } = await import("@/subtitles/insert");
	const id = toast.loading("…");
	try {
		const chunks = await generateLocalCaptions({ editor, language: "auto", signal: new AbortController().signal });
		if (!chunks?.length) throw new Error("No speech found in this clip — pick a clip where the person talks.");
		insertCaptionChunksAsTextTrack({ editor, captions: chunks });
		toast.dismiss(id);
	} catch (e) {
		toast.error((e as Error).message, { id });
	} finally {
		editor.selection.setSelectedElements({ elements: kept });
	}
}

/** Mounted with a clip (timeline-element's ExtendOnClip): the small window open at it, if any. */
export function ClipToolOn({ trackId, elementId }: { trackId: string; elementId: string }) {
	const open = useClipTool((s) => (s.open?.elementId === elementId && s.open.trackId === trackId ? s.open.kind : null));
	if (open === "lipsync") return <LipsyncTool trackId={trackId} elementId={elementId} />;
	if (open === "translate") return <TranslateTool trackId={trackId} elementId={elementId} />;
	if (open === "clone") return <CloneTool trackId={trackId} elementId={elementId} />;
	if (open === "talk") return <TalkTool trackId={trackId} elementId={elementId} />;
	if (open === "translate-sound") return <TranslateSoundTool trackId={trackId} elementId={elementId} />;
	return null;
}

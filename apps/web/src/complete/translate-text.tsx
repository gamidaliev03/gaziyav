"use client";

// «Translate…» on a text on the timeline (WISHES 150, the w150 walk: «text has no Перевести»; a clip and a sound have
// theirs): the small window at the clip, as the clip's other small windows — the language and one button. Gaziyav AI
// translates the words through the same service path as Captions → Translate (subtitles/translate.ts translateLines,
// app/api/captions/translate); the text's words become the translation, its style, timing and keyframes stay, and it
// stays an editable text. One ⌘Z.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { EditorCore } from "@/core";
import { useAnchor } from "@/extend/on-clip";
import { useT } from "@/i18n";
import { TRANSLATE_LANGUAGES, translateLines } from "@/subtitles/translate";
import type { TextElement } from "@/timeline/types";

export const useTextTranslate = create<{ open: { trackId: string; elementId: string } | null; language: string }>(() => ({ open: null, language: "" }));
export const openTextTranslate = (trackId: string, elementId: string) => useTextTranslate.setState({ open: { trackId, elementId } });
const close = () => useTextTranslate.setState({ open: null });

function textOf(trackId: string, elementId: string): TextElement | null {
	const track = EditorCore.getInstance().timeline.getTrackById({ trackId });
	const element = track?.elements.find((e) => e.id === elementId);
	return element?.type === "text" ? (element as TextElement) : null;
}

/** The words of a text: Cyrillic ones go to English first, the rest to Russian (the last pick wins after that). */
function startLanguage(words: string): string {
	const last = useTextTranslate.getState().language;
	if (last) return last;
	return /[а-яё]/i.test(words) ? "English" : "Russian";
}

/** Translates the text's words in place (one ⌘Z). */
export async function translateTextElement(trackId: string, elementId: string, to: string, signal?: AbortSignal): Promise<boolean> {
	const element = textOf(trackId, elementId);
	const words = String(element?.params.content ?? "");
	if (!element || !words.trim()) return false;
	const [line] = await translateLines([words], to, signal);
	if (signal?.aborted || !line || line === words) return false;
	// the element as it is now (the person may have typed meanwhile): only its words change
	const now = textOf(trackId, elementId);
	if (!now) return false;
	EditorCore.getInstance().timeline.updateElements({
		updates: [{ trackId, elementId, patch: { params: { ...now.params, content: line, ...("caption.words" in now.params ? { "caption.words": "" } : {}) } } }],
	});
	return true;
}

/** Mounted with every clip (extend/on-clip.tsx): the window when it is open at this text. */
export function TextTranslateOn({ trackId, elementId }: { trackId: string; elementId: string }) {
	const open = useTextTranslate((s) => s.open?.elementId === elementId && s.open.trackId === trackId);
	return open ? <TranslateWindow trackId={trackId} elementId={elementId} /> : null;
}

function TranslateWindow({ trackId, elementId }: { trackId: string; elementId: string }) {
	const t = useT();
	const pos = useAnchor(elementId);
	const box = useRef<HTMLDivElement>(null);
	const [language, setLanguage] = useState(() => startLanguage(String(textOf(trackId, elementId)?.params.content ?? "")));
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const abort = useRef<AbortController | null>(null);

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
			abort.current?.abort();
		};
	}, []);

	const go = async () => {
		if (busy) return;
		setBusy(true);
		setProblem(null);
		useTextTranslate.setState({ language });
		abort.current = new AbortController();
		try {
			await translateTextElement(trackId, elementId, language, abort.current.signal);
			close();
		} catch (e) {
			setProblem(t((e as Error).message || "Couldn't translate. Try again."));
		} finally {
			setBusy(false);
		}
	};

	if (!pos || typeof document === "undefined") return null;
	return createPortal(
		<div
			ref={box}
			role="dialog"
			aria-label={t("Translate")}
			data-clip-tool="translate-text"
			className="bg-popover text-popover-foreground fixed z-[290] flex w-80 flex-col gap-2 rounded-md border p-2 shadow-xl"
			style={{ left: pos.left, ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }) }}
			// a portal still passes React's events up to the clip: none of them may pick up, select or open the clip
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			onContextMenu={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void go();
				e.stopPropagation();
			}}
		>
			<Select value={language} onValueChange={setLanguage} disabled={busy}>
				<SelectTrigger aria-label={t("Translate into")} className="h-8 w-full text-xs" data-clip-tool-language>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{TRANSLATE_LANGUAGES.map((l) => (
						<SelectItem key={l} value={l} className="text-xs" data-translate-language={l}>
							{t(l)}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			{problem && <p className="text-destructive text-[11px] leading-snug">{problem}</p>}
			<Button size="sm" className="h-7 w-full justify-between text-xs" disabled={busy} onClick={() => void go()} data-clip-tool-run>
				<span className="truncate">{t("Translate")}</span>
				{busy && <Spinner className="size-3" />}
			</Button>
		</div>,
		document.body,
	);
}

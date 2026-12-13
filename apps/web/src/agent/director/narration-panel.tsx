"use client";

import { t } from "@/i18n";
import { TTS_APP_FILES_ERROR } from "@/web/local/tts-models";
import { useEditor } from "@/editor/use-editor";
import { registerAudioPreview, stopPreviews } from "@/preview/audio-focus";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { narrationLines, narrationTiming, voiceTakes, type Narration } from "./narration";

export type VoiceState = { script: string; takes?: Narration; speaker: 0 | 1 };

function Audition({ takes, ru }: { takes: Narration; ru: boolean }) {
	const editor = useEditor();
	const player = useRef<HTMLAudioElement>(null);
	const cancel = useRef<(() => void) | null>(null);
	const [state, setState] = useState<"idle" | "playing" | "failed">("idle");
	useLayoutEffect(() => () => cancel.current?.(), [takes]);

	function toggle() {
		if (cancel.current) return cancel.current();
		if (!player.current || !takes.length) return;
		const audio = player.current;
		stopPreviews();
		editor.playback.pause();

		let index = 0;
		let next: ReturnType<typeof setTimeout> | undefined;
		const urls = takes.map(take => URL.createObjectURL(take.wav));
		// Stop in the same turn, including during the gap before the next line.
		function finish(result: "idle" | "failed") {
			if (cancel.current !== stop) return;
			cancel.current = null;
			clearTimeout(next);
			unregister();
			document.removeEventListener("visibilitychange", hide);
			window.removeEventListener("pagehide", stop);
			audio.onended = null;
			audio.onerror = null;
			audio.pause();
			audio.removeAttribute("src");
			audio.load();
			urls.forEach(url => URL.revokeObjectURL(url));
			setState(result);
		}
		const stop = () => finish("idle");
		const hide = () => { if (document.hidden) stop(); };
		const unregister = registerAudioPreview(stop);
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", stop);
		cancel.current = stop;
		function start() {
			if (cancel.current !== stop) return;
			next = undefined;
			const line = index;
			const failed = () => { if (line === index) finish("failed"); };
			audio.onerror = failed;
			audio.onended = () => {
				if (cancel.current !== stop || line !== index) return;
				if (++index === urls.length) stop();
				else next = setTimeout(start, 160);
			};
			audio.src = urls[line];
			void audio.play().catch(failed);
		}
		setState("playing");
		start();
	}
	return <>
		<audio ref={player} />
		<Button type="button" variant="outline" data-narration-play="" className="min-h-10" onClick={toggle}>
			{state === "playing" ? (ru ? "Стоп" : "Stop") : (ru ? "Прослушать" : "Listen")}
		</Button>
		{state === "failed" && <p role="alert">{t("Couldn’t play the voice-over.")}</p>}
	</>;
}

export function NarrationPanel({ ru, voice, change, fps, frames }: {
	ru: boolean; voice: VoiceState | null;
	change: (next: VoiceState | null) => void;
	fps: number; frames: number;
}) {
	const run = useRef<AbortController | null>(null);
	const [progress, report] = useState<number | null>(null);
	const [error, warn] = useState("");
	const busy = progress !== null;
	const input = useRef<HTMLTextAreaElement>(null);
	useEffect(() => () => run.current?.abort(), []);
	function stop() {
		run.current?.abort();
		run.current = null;
		report(null);
		warn("");
	}
	if (!voice) return <button type="button" data-narration-add=""
		className="text-primary min-h-10 rounded-md text-left text-xs font-medium pointer-coarse:min-h-11"
		onClick={() => {
			change({ script: "", speaker: 0 });
			requestAnimationFrame(() => input.current?.focus());
		}}>{t("Add voice-over and captions")}</button>;

	const { script, takes, speaker } = voice;
	const length = takes ? narrationTiming(takes, fps).frames : 0;
	const needed = (Math.ceil(length / fps * 10) / 10).toFixed(1);
	async function generate() {
		if (run.current || !script.trim()) return;
		const controller = new AbortController();
		const { signal } = controller;
		run.current = controller;
		warn("");
		report(0);
		try {
			const lines = narrationLines(script);
			const { speakLines } = await import("@/web/local/tts");
			const wavs = await speakLines(lines, {
				signal, readings: lines.map(() => speaker),
				progress: value => { if (!signal.aborted) report(value); },
			});
			if (!signal.aborted) change({ script, speaker, takes: voiceTakes(lines, wavs) });
		} catch (e) {
			if (signal.aborted) return;
			const code = e instanceof Error ? e.message : "";
			if (code === "lines" || code === "length")
				warn(t("Use up to eight lines of 72 characters each. Separate them with a period or a line break."));
			else if (code === TTS_APP_FILES_ERROR) warn(t(TTS_APP_FILES_ERROR));
			else if (ru && /^[А-ЯЁ]/u.test(code)) warn(code);
			else warn(t("Check the model download and use Russian text. Spell out numbers."));
		} finally {
			if (run.current === controller) { run.current = null; report(null); }
		}
	}
	return <section data-narration="" aria-busy={busy} className="grid min-w-0 gap-2 text-xs">
		<div className="flex items-center justify-between gap-2">
			<strong>{t("Voice and captions")}</strong>
			<button className="text-primary min-h-9 pointer-coarse:min-h-11" type="button" data-narration-remove=""
				onClick={() => { stop(); change(null); }}>{ru ? "Убрать" : "Remove"}</button>
		</div>
		<textarea data-narration-script="" ref={input} rows={3} value={script} disabled={busy}
			className="bg-background min-w-0 rounded-lg border p-2 text-sm leading-normal pointer-coarse:text-base"
			aria-label={t("Voice-over script")}
			placeholder={t("Enter Russian text. Each sentence gets its own caption.")}
			onChange={e => { warn(""); change({ script: e.target.value, speaker }); }} />
		<div className="grid grid-cols-2 items-center gap-1.5">
			<select aria-label={ru ? "Голос" : "Voice"} className="bg-background min-h-10 min-w-0 rounded-lg border px-1.5 pointer-coarse:min-h-11"
				value={speaker} disabled={busy} onChange={e => { warn(""); change({ script, speaker: e.target.value === "1" ? 1 : 0 }); }}>
				<option value="0">{ru ? "Женский" : "Female"}</option>
				<option value="1">{ru ? "Мужской" : "Male"}</option>
			</select>
			{takes ? <Audition takes={takes} ru={ru} /> : <Button type="button" data-narration-generate="" variant="outline"
				className="min-h-10 min-w-0 px-1 text-xs pointer-coarse:min-h-11" disabled={!busy && !script.trim()} onClick={busy ? stop : generate}>
				{busy ? ru ? "Отмена" : "Cancel" : ru ? "Озвучить" : "Generate"}
			</Button>}
		</div>
		{busy && <Progress value={progress * 100} aria-label={t("Generating voice")} />}
		{error && <p className="text-destructive" role="alert">{error}</p>}
		{length > frames ? <p role="alert" className="text-destructive">{ru
			? `Голосу нужно ${needed} с. Сократите текст или удлините ролик.`
			: `The voice needs ${needed}s. Shorten the script or extend the cut.`}</p>
			: <p role="status" className="text-muted-foreground">{busy
				? t("Generating voice on this device…")
				: takes
					? ru ? `Голос · ${needed} с. Остальной звук будет тише.` : `Voice · ${needed}s. Other audio will be quieter.`
					: t("Russian only. First use downloads up to 44 MB.")}</p>}
	</section>;
}

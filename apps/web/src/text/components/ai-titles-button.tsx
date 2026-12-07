"use client";

import { useEffect, useRef, useState } from "react";
import { BatchCommand, InsertElementCommand } from "@/commands";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { DEMO } from "@/demo/flag";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { openSettings } from "@/settings/settings-store";
import { isCaptionElement } from "@/subtitles/apply-style";
import { captionCues } from "@/subtitles/export-file";
import { buildPresetElement } from "@/text/insert-preset";
import { TEXT_PRESETS } from "@/text/presets";
import { TICKS_PER_SECOND } from "@/wasm";

export function AiTitlesButton() {
	const t = useT();
	const editor = useEditor();
	const sceneId = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id, ["scenes"]);
	const hasSpeech = useEditor((e) => {
		const tracks = e.scenes.getActiveSceneOrNull()?.tracks;
		return !!tracks && [...tracks.overlay, tracks.main].some((track) => track.elements.some(isCaptionElement));
	}, ["timeline", "scenes"]);
	const request = useRef<AbortController | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		setBusy(false);
		setError("");
		return () => {
			request.current?.abort();
			request.current = null;
		};
	}, [sceneId]);

	if (DEMO) return null;

	const generate = async () => {
		const scene = editor.scenes.getActiveSceneOrNull();
		const project = editor.project.getActiveOrNull();
		if (request.current || !scene || !project) return;
		const speech = captionCues(scene.tracks).map((cue) => cue.text).join(" ");
		if (speech.split(/\s+/).filter(Boolean).length < 3) {
			setError("Not enough speech to write titles. Add captions or a clip with a voice first.");
			return;
		}
		const controller = new AbortController();
		request.current = controller;
		setBusy(true);
		setError("");
		const stillHere = () => !controller.signal.aborted && editor.project.getActiveOrNull()?.metadata.id === project.metadata.id && editor.scenes.getActiveSceneOrNull()?.id === scene.id;
		try {
			const response = await fetch("/api/text/titles", {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-Studio": "1" },
				body: JSON.stringify({ speech }),
				signal: controller.signal,
			});
			const answer = await response.json() as { hook?: string; cta?: string; error?: string };
			if (!response.ok || !answer.hook || !answer.cta) throw new Error(answer.error ?? "Couldn't write the titles. Try again.");
			if (!stillHere()) return;
			const total = editor.timeline.getTotalDuration() / TICKS_PER_SECOND;
			const first = TEXT_PRESETS.find((preset) => preset.id === "hook");
			const last = TEXT_PRESETS.find((preset) => preset.id === "cta");
			if (!first || !last || total <= 0) return;
			const duration = Math.min(first.duration, last.duration, total / 2);
			const titles = await Promise.all([
				buildPresetElement({ editor, preset: { ...first, duration }, content: answer.hook, at: 0 }),
				buildPresetElement({ editor, preset: { ...last, duration }, content: answer.cta, at: total - duration }),
			]);
			if (!stillHere()) return;
			editor.command.execute({ command: new BatchCommand(titles.map(({ element }) => new InsertElementCommand({ element, placement: { mode: "auto" } }))) });
		} catch (reason) {
			if (stillHere()) setError(reason instanceof Error ? reason.message : "Couldn't write the titles. Try again.");
		} finally {
			if (request.current === controller) {
				request.current = null;
				setBusy(false);
			}
		}
	};

	return (
		<div className="mb-3 flex flex-col items-start gap-1.5" data-ai-titles>
			<Button size="sm" variant="outline" disabled={busy || !hasSpeech} onClick={() => void generate()} data-ai-titles-generate>
				{busy && <Spinner className="size-3.5" />}
				{t(busy ? "Writing titles…" : "Add AI titles from captions")}
			</Button>
			{busy && <Button size="sm" variant="ghost" onClick={() => request.current?.abort()}>{t("Cancel")}</Button>}
			{!hasSpeech && <span className="text-muted-foreground text-xs">{t("Add captions to write an opening and a closing title.")}</span>}
			{error && <p role="alert" className="text-destructive text-xs">{t(error)}</p>}
			{/isn't connected|sign in to the ai account/i.test(error) && (
				<Button size="sm" variant="ghost" onClick={() => openSettings("general")}>{t("Open Settings")}</Button>
			)}
		</div>
	);
}

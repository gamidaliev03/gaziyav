"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { downloadBuffer } from "@/export";
import { renderStillFrame } from "@/export/still-frame";
import { publication } from "@/i18n/publication";
import { TICKS_PER_SECOND } from "@/wasm";
import { coverSize, publicationSeed, publicationZip } from "./package";

type Frame = { url: string; data: ArrayBuffer; time: number };

// Keep edits through a dialog dismissal, within this editor session only.
// The key includes the project, scene and the media session generation.
const drafts = new Map<string, { text: string; at: number }>();

export default function Kit({ lang, scene }: { lang: "ru" | "en"; scene: string }) {
	const w = publication[lang];
	const editor = useEditor();
	const [initial] = useState(() => {
		const t = editor.playback.getCurrentTime();
		const settings = editor.project.getActiveOrNull()?.settings;
		const fps = settings?.fps;
		const step = Math.max(1, Math.round(TICKS_PER_SECOND * (fps ? fps.denominator / fps.numerator : 1 / 30)));
		const total = editor.timeline.getTotalDuration();
		const last = total > 0 ? editor.timeline.getLastFrameTime() : 0;
		return {
			seed: publicationSeed(editor.scenes.getActiveSceneOrNull()?.tracks),
			at: Math.min(last, Math.round((t || Math.min(total / 2, TICKS_PER_SECOND * 0.65)) / step) * step),
			step,
			total, last,
			revision: editor.command.getRevision(), session: editor.media.getSessionToken(),
			size: coverSize(settings?.canvasSize ?? { width: 1280, height: 720 }),
		};
	});
	const [post, setPost] = useState(() => drafts.get(scene)?.text ?? initial.seed);
	const [at, setAt] = useState(() => Math.min(initial.last, drafts.get(scene)?.at ?? initial.at));
	const [cover, setCover] = useState<Frame | null>(null);
	const [failed, fail] = useState(false);
	const [retry, refresh] = useState(0);
	const [copied, copy] = useState(false);
	const [error, setError] = useState("");
	const jobs = useRef(Promise.resolve());
	useEffect(() => {
		if (!initial.total || (post === initial.seed && at === initial.at)) {
			drafts.delete(scene);
			return;
		}
		drafts.delete(scene);
		drafts.set(scene, { text: post, at });
		if (drafts.size > 32) drafts.delete(drafts.keys().next().value!);
	}, [post, at, scene, initial]);
	const input = useRef<HTMLTextAreaElement>(null);
	const shown = cover?.time === at && !failed;
	const stale = () => initial.revision !== editor.command.getRevision() || initial.session !== editor.media.getSessionToken();
	useEffect(() => {
		if (!initial.total) return;
		editor.playback.pause();
		let alive = true;
		const timer = setTimeout(() => {
			// Serialize renders and discard pending seeks. Only the final slider position matters.
			jobs.current = jobs.current.then(async () => {
				if (!alive) return;
				if (stale()) { setError(w.stale); fail(true); return; }
				const frame = await renderStillFrame(editor, initial.size, at, { includeMotionGraphics: true, readPixels: true });
				const data = await frame.blob.arrayBuffer();
				if (!alive) return;
				if (stale()) { setError(w.stale); fail(true); return; }
				setCover({ url: URL.createObjectURL(frame.blob), data, time: at });
			}).catch(() => { if (alive) fail(true); });
		}, 160);
		return () => { alive = false; clearTimeout(timer); };
	}, [initial, at, editor, retry]);
	useEffect(() => () => { if (cover) URL.revokeObjectURL(cover.url); }, [cover]);
	async function copyText() {
		try { await navigator.clipboard.writeText(post.trim()); copy(true); }
		catch { input.current?.focus(); input.current?.select(); }
	}
	function save(pack: boolean) {
		if (!cover || !shown || (pack && !post.trim())) return;
		if (stale()) { setError(w.stale); return; }
		try {
			downloadBuffer({
				buffer: pack ? publicationZip(new Uint8Array(cover.data), post) : cover.data,
				filename: pack ? "Gaziyav-post.zip" : "Gaziyav-cover.png",
				mimeType: pack ? "application/zip" : "image/png",
			});
		} catch { setError(w.fail); }
	}
	if (!initial.total) return <p className="p-3 text-sm">{w.empty}</p>;
	const hundredths = Math.round(at * 100 / TICKS_PER_SECOND);
	const timecode = `${Math.floor(hundredths / 6000)}:${(hundredths / 100 % 60).toFixed(2).padStart(5, "0")}`;
	return <div className="grid min-w-0 gap-3 pb-2 text-sm">
		<div className="relative flex h-[clamp(110px,26dvh,235px)] w-full items-center justify-center overflow-hidden rounded-xl bg-black/90 text-white" aria-busy={!shown && !failed}>
			{cover && <img data-post-cover="" src={cover.url} alt={w.cover} className={`size-full object-contain motion-safe:transition-opacity motion-safe:duration-150 [[data-gz-motion=reduced]_&]:transition-none ${shown ? "" : "opacity-25"}`} />}
			{!shown && <div role="status" className="absolute inset-x-3 text-center text-sm">
				{failed ? <>{error || w.error} <button type="button" className="underline" onClick={() => { fail(false); setError(""); refresh(n => n+1); }}>{w.retry}</button></> :
					<span className="motion-safe:animate-pulse [[data-gz-motion=reduced]_&]:animate-none">{w.rendering}</span>}
			</div>}
		</div>
		<div className="grid gap-1">
			<div className="text-muted-foreground flex justify-between text-xs tabular-nums">
				<span>{w.position} · {timecode}</span>
				<span>{initial.size.width} × {initial.size.height}</span>
			</div>
			<input type="range" min={0} max={initial.last} step={initial.step} aria-label={w.position} aria-valuetext={timecode} value={at}
				className="accent-primary h-7 w-full cursor-pointer pointer-coarse:h-11" data-post-range=""
				onChange={e => { fail(false); setError(""); setAt(Number(e.currentTarget.value)); }} />
		</div>
		<label>{w.post}
			<textarea ref={input} rows={3} maxLength={5000} data-post-text="" value={post} placeholder={w.hint}
				onChange={e => { setPost(e.currentTarget.value); copy(false); }}
				className="bg-background focus:border-primary mt-1 block max-h-52 w-full resize-y rounded-lg border p-2.5 text-sm outline-none pointer-coarse:text-base"/>
		</label>
		<div className="flex flex-wrap items-center justify-between gap-1 text-xs">
			{initial.seed && !post.trim() && <button type="button" className="text-muted-foreground hover:text-foreground py-2 underline-offset-2 hover:underline pointer-coarse:min-h-11"
				onClick={() => { setPost(initial.seed); copy(false); input.current?.focus(); }}>{w.seed}</button>}
			<Button variant="outline" size="sm" type="button" className="pointer-coarse:min-h-11" disabled={!shown} onClick={() => save(false)}>{w.png}</Button>
			<Button variant="outline" size="sm" type="button" className="pointer-coarse:min-h-11" disabled={!post.trim()} onClick={copyText}>{copied ? w.copied : w.copy}</Button>
		</div>
		{error && shown && <p role="alert">{error}</p>}
		<Button data-save-pack="" type="button" className="pointer-coarse:min-h-11" disabled={!post.trim() || !shown} onClick={() => save(true)}>{w.pack}</Button>
		<p className="text-muted-foreground text-center text-xs">{w.files}</p>
	</div>;
}

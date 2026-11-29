"use client";

// The inputs of a generation, picked the same way in every form (the fixed kie.ai forms and the forms built from a
// WaveSpeed model's schema): the selected timeline clip (its piece), a file in Media, or a file from the Mac.
import { useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

export type SourceType = "image" | "video" | "audio";

/** An input of a generation: a Media file, the selected timeline clip (its piece, taken when picked) or a file from the Mac. */
export type Source =
	| { from: "media"; id: string }
	| { from: "clip"; elementId: string; trackId?: string; mediaId: string; name: string; type: SourceType; trim?: { from: number; length: number } }
	| { from: "file"; file: File; seconds?: number };

/** One input, as a double click would send it again (the same file, clip piece or Media item). */
export const sourceSig = (x: Source | null | undefined): string =>
	!x ? "" : x.from === "media" ? `m:${x.id}` : x.from === "clip" ? `c:${x.elementId}:${x.trim?.from ?? ""}:${x.trim?.length ?? ""}` : `f:${x.file.name}:${x.file.size}:${x.file.lastModified}`;

/** The selected clip of the timeline that has a file (video, picture or sound), with the piece the timeline plays. */
export function selectedClip(editor: EditorCore): { element: TimelineElement & { mediaId: string }; trackId: string; type: SourceType; from: number; length: number } | null {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const picked = new Set(editor.selection.getSelectedElements().map((s) => s.elementId));
	if (!picked.size) return null;
	for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
		for (const element of track.elements as TimelineElement[]) {
			const mediaId = (element as { mediaId?: unknown }).mediaId;
			if (!picked.has(element.id) || typeof mediaId !== "string") continue;
			if (element.type !== "video" && element.type !== "image" && element.type !== "audio") continue;
			return { element: element as TimelineElement & { mediaId: string }, trackId: track.id, type: element.type, from: element.trimStart / TICKS_PER_SECOND, length: element.duration / TICKS_PER_SECOND };
		}
	}
	return null;
}

/** Whether a source of `type` can be taken from a file of `kind` (a sound also comes from a clip's own sound). */
export const fits = (type: SourceType, kind: string) => kind === type || (type === "audio" && kind === "video");

/** A source's name and seconds now (the price before anything is uploaded). */
export function describe(editor: EditorCore, s: Source | null, type: SourceType): { name: string; seconds?: number } | null {
	if (!s) return null;
	if (s.from === "file") return { name: s.file.name, seconds: s.seconds };
	if (s.from === "media") {
		const a = editor.media.getAssets().find((x) => x.id === s.id);
		return a ? { name: a.name, seconds: a.duration || undefined } : null;
	}
	if (!fits(type, s.type) || !editor.media.getAssets().some((a) => a.id === s.mediaId)) return null;
	return { name: s.name, seconds: s.trim?.length };
}

/** A file's length in seconds, read by the browser (a clip or a sound picked from the Mac). */
function fileSeconds(file: File): Promise<number | undefined> {
	return new Promise((resolve) => {
		const el = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
		const url = URL.createObjectURL(file);
		const done = (v?: number) => {
			URL.revokeObjectURL(url);
			resolve(v);
		};
		el.preload = "metadata";
		el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : undefined);
		el.onerror = () => done(undefined);
		el.src = url;
		window.setTimeout(() => done(undefined), 8000);
	});
}

const ACCEPT: Record<SourceType, string> = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm", audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac" };

/** Picks an input: the selected clip, a file in Media, or a file from the Mac. */
export function SourcePick({ type, value, onChange, placeholder, field, optional = false }: { type: SourceType; value: Source | null; onChange: (s: Source | null) => void; placeholder: string; field: string; optional?: boolean }) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets().filter((a) => fits(type, a.type) && !a.ephemeral), ["media"]);
	const clipKey = useEditor((e) => {
		const c = selectedClip(e);
		return c && fits(type, c.type) ? `${c.element.id}|${c.element.name}|${c.type}` : "";
	});
	const fileInput = useRef<HTMLInputElement>(null);
	const [clipId, clipName, clipType] = clipKey.split("|");
	const current = value?.from === "media" ? `media:${value.id}` : value?.from === "clip" ? `clip:${value.elementId}` : value?.from === "file" ? "file" : "none";
	const soundOf = (kind: string, name: string) => (type === "audio" && kind === "video" ? t("Sound of {name}", { name }) : name);
	return (
		<>
			<Select
				value={current}
				onValueChange={(v) => {
					if (v === "pick-file") return fileInput.current?.click();
					if (v === "none") return onChange(null);
					if (v.startsWith("clip:")) {
						// The piece the timeline plays now (selecting something else later doesn't change it).
						const c = selectedClip(EditorCore.getInstance());
						if (c && c.element.id === v.slice(5)) onChange({ from: "clip", elementId: c.element.id, trackId: c.trackId, mediaId: c.element.mediaId, name: c.element.name, type: c.type, ...(c.type === "image" ? {} : { trim: { from: c.from, length: c.length } }) });
						return;
					}
					if (v.startsWith("media:")) return onChange({ from: "media", id: v.slice(6) });
				}}
			>
				<SelectTrigger className="h-8 w-full min-w-0 overflow-hidden text-xs [&>span]:min-w-0 [&>span]:truncate" data-video-field={field}>
					<SelectValue placeholder={placeholder} />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="none" className="text-muted-foreground text-xs">
						{optional ? t("{what}: none", { what: placeholder }) : placeholder}
					</SelectItem>
					{clipId && (
						<SelectItem value={`clip:${clipId}`} className="text-xs" data-video-option="clip">
							{t("Selected clip: {name}", { name: soundOf(clipType, clipName) })}
						</SelectItem>
					)}
					{value?.from === "clip" && value.elementId !== clipId && (
						<SelectItem value={`clip:${value.elementId}`} className="text-xs">
							{t("Selected clip: {name}", { name: soundOf(value.type, value.name) })}
						</SelectItem>
					)}
					{assets.map((a) => (
						<SelectItem key={a.id} value={`media:${a.id}`} className="text-xs" data-video-option={`media:${a.name}`}>
							{soundOf(a.type, a.name)}
						</SelectItem>
					))}
					{value?.from === "file" && (
						<SelectItem value="file" className="text-xs">
							{value.file.name}
						</SelectItem>
					)}
					<SelectItem value="pick-file" className="text-xs" data-video-option="file">
						{t("From a file…")}
					</SelectItem>
				</SelectContent>
			</Select>
			<input
				ref={fileInput}
				type="file"
				accept={ACCEPT[type]}
				className="hidden"
				data-video-file={field}
				onChange={async (e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (!file) return;
					onChange({ from: "file", file, seconds: type === "image" ? undefined : await fileSeconds(file) });
				}}
			/>
		</>
	);
}

/** Small select for a setting (shape, length, resolution). */
export function Choice({ value, options, onChange, label, field, title }: { value: string; options: string[]; onChange: (v: string) => void; label?: (v: string) => string; field: string; title: string }) {
	return (
		<Select value={value} onValueChange={onChange}>
			{/* never wider than the panel: a long choice is cut with «…» (at 294 px one stuck out) */}
			<SelectTrigger className="h-8 min-w-[4.5rem] max-w-full flex-auto overflow-hidden px-2 text-xs [&>span]:min-w-0 [&>span]:truncate" data-video-field={field} title={title}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => (
					<SelectItem key={o} value={o} className="text-xs" data-video-option={o}>
						{label ? label(o) : o}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export const sourceKey = (s: Source | null) => (!s ? "" : s.from === "media" ? `m:${s.id}` : s.from === "clip" ? `c:${s.mediaId}:${s.trim ? `${s.trim.from.toFixed(2)}+${s.trim.length.toFixed(2)}` : ""}` : `f:${s.file.name}:${s.file.size}:${s.file.lastModified}`);

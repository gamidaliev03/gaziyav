// «Оптимизировать (Claude)» in the page: what the video shows and says (six frames, the captions or the speech the
// app's own recogniser hears, the text on screen, the scenes, the AI-made parts), sent to the connected Claude through
// the server (share/server/smm.ts); the answer kept per project, every field editable; the best hour from the
// account's own numbers; and one render per platform file (renderGroups: platforms whose files would be identical
// share one) for the Export window, each with its texts and cover beside it.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { currentChapters } from "@/chapters/commands";
import type { EditorCore } from "@/core";
import { saveToFolder } from "@/export/deliver";
import { openDiskExport } from "@/export/disk";
import { renderStillFrame } from "@/export/still-frame";
import { floatToFrameRate, frameRateToFloat } from "@/fps/utils";
import { t, useLang } from "@/i18n";
import { DELIVERY, type RenderSpec, renderGroups, renderSpec } from "@/platforms/delivery";
import { type PlatformId, platformSpec } from "@/platforms/table";
import { appPrefs } from "@/settings/app-prefs";
import { captionCues } from "@/subtitles/export-file";
import { TICKS_PER_SECOND } from "@/wasm";
import { verticalForExport } from "../client";
import { isAiMade, postedDescription, TITLE_MAX } from "./rules";
import type { AiParts, SmmChapter, SmmEntry, SmmPlan, SmmTiming } from "./types";

const HEADERS = { "X-Studio": "1", "Content-Type": "application/json" };

async function call<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`/api/share/${path}`, { method: "POST", headers: HEADERS, body: JSON.stringify(body), signal });
	} catch (error) {
		if (signal?.aborted) throw error;
		throw new Error(t("Gaziyav's local server is not responding. Restart Gaziyav."));
	}
	const data = (await res.json().catch(() => ({}))) as T & { error?: string; setup?: boolean };
	if (!res.ok || data.error) throw Object.assign(new Error(data.error ? t(data.error) : `Request failed (HTTP ${res.status})`), { setup: data.setup === true });
	return data;
}

// ───────────────────────── the plans, per project ─────────────────────────

interface SmmStore {
	plans: Record<string, SmmPlan>;
	set: (plan: SmmPlan) => void;
	/** One field of one platform changed by the person. */
	edit: (projectId: string, platform: PlatformId, patch: Partial<SmmEntry>) => void;
	drop: (projectId: string) => void;
}

export const useSmm = create<SmmStore>()(
	persist(
		(set) => ({
			plans: {},
			set: (plan) => set((s) => ({ plans: { ...s.plans, [plan.projectId]: plan } })),
			edit: (projectId, platform, patch) =>
				set((s) => {
					const plan = s.plans[projectId];
					if (!plan) return s;
					return { plans: { ...s.plans, [projectId]: { ...plan, entries: plan.entries.map((e) => (e.platform === platform ? { ...e, ...patch } : e)) } } };
				}),
			drop: (projectId) =>
				set((s) => {
					const { [projectId]: _gone, ...rest } = s.plans;
					return { plans: rest };
				}),
		}),
		// (plans only: a frame or a transcript is never kept here)
		{ name: "gaziyav-smm", partialize: (s) => ({ plans: Object.fromEntries(Object.entries(s.plans).slice(-20)) }) },
	),
);

/** This project's plan's entry for a platform, when there is one. */
export const smmEntry = (projectId: string, platform: PlatformId): SmmEntry | undefined => useSmm.getState().plans[projectId]?.entries.find((e) => e.platform === platform);

// ───────────────────────── what the video shows and says ─────────────────────────

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The AI-made pictures, videos and sounds on the timeline (each Media item once). */
export function aiPartsOf(editor: EditorCore): AiParts {
	const tracks = editor.scenes.getActiveScene().tracks;
	const used = new Set(
		[tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])].flatMap((tr) => (tr.elements as Array<{ mediaId?: string }>).map((e) => e.mediaId).filter((id): id is string => !!id)),
	);
	const parts: AiParts = { pictures: 0, videos: 0, sounds: 0, names: [] };
	for (const a of editor.media.getAssets()) {
		if (!used.has(a.id) || !isAiMade(a)) continue;
		if (a.type === "image") parts.pictures++;
		else if (a.type === "video") parts.videos++;
		else if (a.type === "audio") parts.sounds++;
		else continue;
		if (parts.names.length < 6) parts.names.push(a.name.replace(/\.[a-z0-9]{2,4}$/i, ""));
	}
	return parts;
}

/** Six moments: the first second (the hook), then evenly through the video. */
export function frameTimes(seconds: number): number[] {
	if (seconds <= 0) return [];
	const last = Math.max(0, seconds - 0.1);
	const out = [Math.min(0.8, seconds * 0.1), ...[1, 2, 3, 4, 5].map((i) => (seconds * i) / 6)].map((s) => Math.round(Math.min(last, s) * 10) / 10);
	return [...new Set(out)];
}

async function jpeg(blob: Blob, quality = 0.82): Promise<Blob> {
	const bmp = await createImageBitmap(blob);
	const canvas = document.createElement("canvas");
	canvas.width = bmp.width;
	canvas.height = bmp.height;
	canvas.getContext("2d")?.drawImage(bmp, 0, 0);
	bmp.close();
	const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
	if (!out) throw new Error(t("Couldn't make the picture."));
	return out;
}

const base64 = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(String(r.result).replace(/^data:[^,]+,/, ""));
		r.onerror = () => reject(r.error);
		r.readAsDataURL(blob);
	});

/** A frame of the timeline as a JPEG at `size`. */
export async function frameJpeg(editor: EditorCore, seconds: number, size: { width: number; height: number }): Promise<Blob> {
	const { blob } = await renderStillFrame(editor, size, Math.round(seconds * TICKS_PER_SECOND));
	return jpeg(blob);
}

const small = (canvas: { width: number; height: number }) => {
	const k = Math.min(1, 768 / Math.max(canvas.width, canvas.height));
	return { width: Math.max(2, Math.round((canvas.width * k) / 2) * 2), height: Math.max(2, Math.round((canvas.height * k) / 2) * 2) };
};

/** The speech heard once per cut (the recogniser is on this Mac: nothing is paid, nothing leaves it). */
const heardCache = new Map<string, { lines: string; language: string | null }>();

async function heardSpeech(editor: EditorCore, seconds: number, signal?: AbortSignal): Promise<{ lines: string; language: string | null } | null> {
	const key = `${editor.project.getActive().metadata.id}:${Math.round(seconds * 10)}`;
	const kept = heardCache.get(key);
	if (kept) return kept;
	const { engineStatus } = await import("@/transcribe/client");
	if (!(await engineStatus().catch(() => ({ available: false }))).available) return null;
	const { transcribeTimeline } = await import("@/transcribe/timeline");
	const heard = await transcribeTimeline({ editor, wholeTimeline: true, signal, title: t("Listening to the video") }).catch(() => null);
	if (!heard?.words.length) return null;
	// a line every sentence or ~8 s, with its time (chapters land where the topic changes)
	const lines: string[] = [];
	let line: string[] = [];
	let at = heard.words[0].start;
	for (const w of heard.words) {
		if (!line.length) at = w.start;
		line.push(w.text.trim());
		if (/[.!?…]$/.test(w.text.trim()) || w.end - at > 8) {
			lines.push(`${clock(at)} ${line.join(" ")}`);
			line = [];
		}
	}
	if (line.length) lines.push(`${clock(at)} ${line.join(" ")}`);
	const out = { lines: lines.join("\n").slice(0, 14_000), language: /^[a-z]{2,3}$/.test(heard.language) ? heard.language : null };
	heardCache.set(key, out);
	return out;
}

export interface Gathered {
	material: string;
	seconds: number;
	frames: Array<{ at: number; data: string }>;
	ai: AiParts;
	heard: "captions" | "speech" | "none";
	heardLanguage: string | null;
	scenes: SmmChapter[];
}

export async function gather(editor: EditorCore, onStage?: (stage: string) => void, signal?: AbortSignal): Promise<Gathered> {
	const project = editor.project.getActive();
	const tracks = editor.scenes.getActiveScene().tracks;
	const seconds = editor.timeline.getTotalDuration() / TICKS_PER_SECOND;
	if (seconds <= 0) throw new Error(t("The timeline is empty."));
	const canvas = project.settings.canvasSize;
	const fps = frameRateToFloat(project.settings.fps);
	const cues = captionCues(tracks);
	let speech = cues.map((c) => `${clock(c.start / TICKS_PER_SECOND)} ${c.text.replace(/\s+/g, " ")}`).join("\n");
	let heard: Gathered["heard"] = speech ? "captions" : "none";
	let heardLanguage: string | null = null;
	if (!speech) {
		onStage?.(t("Listening to the video…"));
		const got = await heardSpeech(editor, seconds, signal);
		if (got) {
			speech = got.lines;
			heard = "speech";
			heardLanguage = got.language;
		}
	}
	if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
	onStage?.(t("Looking at the frames…"));
	const frames: Gathered["frames"] = [];
	for (const at of frameTimes(seconds)) {
		if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
		const blob = await frameJpeg(editor, at, small(canvas)).catch(() => null);
		if (blob) frames.push({ at, data: await base64(blob) });
	}
	const all = [tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])].flatMap((tr) => tr.elements as unknown as Array<{ type: string; name: string; params?: { content?: unknown } }>);
	const onScreen = [...new Set(all.filter((e) => e.type === "text").map((e) => String(e.params?.content ?? "").replace(/\s+/g, " ").trim()).filter(Boolean))];
	const clips = [...new Set(all.filter((e) => e.type === "video" || e.type === "audio" || e.type === "image").map((e) => e.name.replace(/\.[a-z0-9]{2,4}$/i, "")))].slice(0, 30);
	const marks = currentChapters().filter((c) => c.mark !== null || c.index === 0);
	const scenes = marks.length >= 2 ? marks.map((c) => ({ at: c.start / TICKS_PER_SECOND, title: c.title ?? "" })) : [];
	const ai = aiPartsOf(editor);
	const material = [
		`Video: «${project.metadata.name}», ${Math.round(seconds * 10) / 10} s, ${canvas.width}×${canvas.height}, ${Math.round(fps * 100) / 100} fps.`,
		speech ? `${heard === "captions" ? "Captions" : `Speech (recognised${heardLanguage ? `, ${heardLanguage}` : ""})`}, with times:\n${speech}` : "No speech or captions: judge by the frames and the text on screen.",
		onScreen.length ? `Text on screen: ${onScreen.slice(0, 40).join(" | ").slice(0, 3000)}` : "",
		clips.length ? `Clips: ${clips.join(", ")}` : "",
		scenes.length ? `The author's scene marks (YouTube chapters keep these times; name the untitled ones): ${scenes.map((s) => `${clock(s.at)}${s.title ? ` «${s.title}»` : ""}`).join(", ")}` : "",
		ai.pictures + ai.videos + ai.sounds ? `AI-made parts: ${[ai.videos && `${ai.videos} video`, ai.pictures && `${ai.pictures} picture`, ai.sounds && `${ai.sounds} sound`].filter(Boolean).join(", ")}.` : "",
	]
		.filter(Boolean)
		.join("\n\n");
	return { material, seconds, frames, ai, heard, heardLanguage, scenes };
}

/** «Оптимизировать (Claude)»: each platform's post, kept for this project (the old one for these platforms replaced). */
export async function optimize(editor: EditorCore, platforms: PlatformId[], onStage?: (stage: string) => void, signal?: AbortSignal): Promise<SmmPlan> {
	const project = editor.project.getActive();
	const g = await gather(editor, onStage, signal);
	onStage?.(t("Writing post text…"));
	const { summary, entries } = await call<{ summary: string; entries: SmmEntry[] }>(
		"smm",
		{ platforms, material: g.material, seconds: g.seconds, frames: g.frames, ai: g.ai, heard: g.heard, heardLanguage: g.heardLanguage, lang: useLang.getState().lang, scenes: g.scenes },
		signal,
	);
	const old = useSmm.getState().plans[project.metadata.id];
	// platforms not asked this time keep what they had
	const kept = old && Math.abs(old.seconds - g.seconds) < 0.05 ? old.entries.filter((e) => !platforms.includes(e.platform)) : [];
	const plan: SmmPlan = { projectId: project.metadata.id, made: Date.now(), seconds: g.seconds, summary, heard: g.heard, frames: g.frames.length, frameTimes: g.frames.map((f) => f.at), ai: g.ai, entries: [...entries, ...kept] };
	useSmm.getState().set(plan);
	return plan;
}

/** The best hour of each ticked account from its own posts (Late's analytics). */
export const smmTiming = (accounts: Array<{ id: string; platform: "youtube" | "instagram" | "tiktok" }>) => call<{ timing: SmmTiming[] }>("smm/timing", { accounts }).then((r) => r.timing);

/** A cover picture for a post (YouTube's thumbnail), kept by the server; its id and checksum. */
export async function uploadCoverWithChecksum(blob: Blob): Promise<{ id: string; checksum?: string }> {
	const res = await fetch("/api/share/cover", { method: "POST", headers: { "X-Studio": "1", "Content-Type": "image/jpeg" }, body: blob });
	const data = (await res.json().catch(() => ({}))) as { id?: string; checksum?: string; error?: string };
	if (!res.ok || !data.id) throw new Error(data.error ? t(data.error) : t("Couldn't make the picture."));
	return { id: data.id, ...(typeof data.checksum === "string" && data.checksum ? { checksum: data.checksum } : {}) };
}

/** A cover picture for a post (YouTube's thumbnail), kept by the server; its id. */
export async function uploadCover(blob: Blob): Promise<string> {
	return (await uploadCoverWithChecksum(blob)).id;
}

// ───────────────────────── one render per platform file ─────────────────────────

export const projectFacts = (editor: EditorCore) => {
	const p = editor.project.getActive();
	return { canvas: p.settings.canvasSize, fps: frameRateToFloat(p.settings.fps), seconds: editor.timeline.getTotalDuration() / TICKS_PER_SECOND };
};

/** Renders the timeline for one group of platforms (made vertical for this file only when it asks); the file on disk. */
export async function renderFor(editor: EditorCore, spec: RenderSpec, onProgress: (p: number) => void, signal: AbortSignal, before?: () => Promise<void>) {
	if (editor.project.getExportState().isExporting) throw new Error(t("An export is running. Wait for it to finish, then post."));
	let restore: (() => void) | null = null;
	const disk = await openDiskExport();
	const stop = editor.project.subscribe(() => {
		const s = editor.project.getExportState();
		if (s.isExporting) onProgress(s.progress);
	});
	const cancel = () => editor.project.cancelExport();
	signal.addEventListener("abort", cancel, { once: true });
	let kept = false;
	try {
		if (spec.vertical) restore = await verticalForExport(editor, () => signal.aborted);
		await before?.();
		const prefs = appPrefs();
		const project = editor.project.getActive();
		const result = await editor.project.export({
			options: {
				toFile: disk?.writer,
				format: "mp4",
				quality: spec.quality,
				includeAudio: true,
				normalizeLoudness: true,
				targetLufs: spec.lufs,
				hardwareEncoding: prefs.hardwareEncoding,
				...(Math.abs(spec.fps - frameRateToFloat(project.settings.fps)) > 0.01 ? { fps: floatToFrameRate(spec.fps) } : {}),
				...(spec.size ? { size: spec.size } : {}),
				...(spec.bitrate ? { bitrate: spec.bitrate } : {}),
			},
		});
		editor.project.clearExportState();
		if (result.cancelled || signal.aborted) throw new DOMException("Cancelled", "AbortError");
		if (!result.success || !(result.buffer || result.bytes)) throw new Error(result.error || t("The video couldn't be exported."));
		// (a file written to disk is handed on; one that came back in memory leaves the disk copy unused)
		kept = !result.buffer;
		return { buffer: result.buffer, disk: result.buffer ? null : disk };
	} finally {
		restore?.();
		if (!kept) disk?.discard();
		stop();
		signal.removeEventListener("abort", cancel);
	}
}

const safeName = (s: string) => s.replace(/[/:\\*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Gaziyav";

/** The post's words as a text file beside the video (for the platforms the person uploads to by hand). */
export function postFileText(e: SmmEntry, seconds: number): string {
	const label = platformSpec(e.platform)?.label ?? e.platform;
	const d = DELIVERY[e.platform];
	return [
		label,
		TITLE_MAX[e.platform] && e.title ? `\n${t("Title")}:\n${e.title}` : "",
		`\n${t("Description")}:\n${postedDescription(e, seconds)}`,
		e.hashtags.length ? `\n${t("Hashtags")}:\n${e.hashtags.join(" ")}` : "",
		e.tags.length ? `\n${t("Tags")}:\n${e.tags.join(", ")}` : "",
		e.ai ? `\n${d.aiField ? t("AI label: on") : t("AI label: set it on the site when uploading")}` : "",
	]
		.filter(Boolean)
		.join("\n");
}

async function defaultFolder(): Promise<string> {
	const r = await fetch("/api/mcp/movies", { headers: { "X-Studio": "1" } });
	const j = (await r.json().catch(() => ({}))) as { folder?: string };
	if (!j.folder) throw new Error(t("Give a folder to export to."));
	return j.folder;
}

/** One file per distinct platform file, its texts and cover beside it; the paths written. */
export async function exportForPlatforms(
	editor: EditorCore,
	plan: SmmPlan,
	platforms: PlatformId[],
	{ onProgress, signal, folder }: { onProgress?: (p: number, stage: string) => void; signal: AbortSignal; folder?: string },
): Promise<Array<{ platforms: PlatformId[]; path: string }>> {
	const facts = projectFacts(editor);
	const groups = renderGroups(platforms.map((id) => renderSpec(id, facts)));
	if (!groups.length) throw new Error(t("None of the ticked platforms takes this video."));
	const where = folder ?? (await defaultFolder());
	const base = safeName(editor.project.getActive().metadata.name);
	const out: Array<{ platforms: PlatformId[]; path: string }> = [];
	for (const [i, group] of groups.entries()) {
		const labels = group.map((s) => platformSpec(s.platform)?.label ?? s.platform).join(", ");
		const stage = t("Rendering for {platforms}", { platforms: labels });
		const covers: Array<{ id: PlatformId; blob: Blob }> = [];
		const file = await renderFor(
			editor,
			group[0],
			(p) => onProgress?.((i + p) / groups.length, stage),
			signal,
			async () => {
				// the cover from the file as the platform gets it (made vertical for it when it is)
				const project = editor.project.getActive();
				for (const s of group) {
					const e = plan.entries.find((x) => x.platform === s.platform);
					if (e?.cover === null || e?.cover === undefined) continue;
					const blob = await frameJpeg(editor, e.cover, s.size ?? project.settings.canvasSize).catch(() => null);
					if (blob) covers.push({ id: s.platform, blob });
				}
			},
		);
		const name = `${base} — ${group.map((s) => platformSpec(s.platform)?.label ?? s.platform).join(", ")}.mp4`;
		const path = file.buffer ? await saveToFolder({ data: file.buffer, folder: where, name }) : await (file.disk as NonNullable<typeof file.disk>).moveTo(where, name);
		out.push({ platforms: group.map((s) => s.platform), path });
		for (const s of group) {
			const e = plan.entries.find((x) => x.platform === s.platform);
			const label = platformSpec(s.platform)?.label ?? s.platform;
			if (e) await saveToFolder({ data: new Blob([postFileText(e, facts.seconds)], { type: "text/plain" }), folder: where, name: `${base} — ${label}.txt` }).catch(() => {});
			const cover = covers.find((c) => c.id === s.platform);
			if (cover) await saveToFolder({ data: cover.blob, folder: where, name: `${base} — ${label} — ${t("cover")}.jpg` }).catch(() => {});
		}
	}
	void import("@/platform/desktop-sections").then((m) => out.forEach((o) => m.noteExport(o.path))).catch(() => {});
	return out;
}

import type { EditorCore } from "@/core";
import { type CompositionSnapshot, playbackTracks } from "@/montage/compositions";
import type { RootNode } from "@/services/renderer/nodes/root-node";
import type { ExportOptions, ExportResult } from "@/export";
import { renderStillFrame } from "@/export/still-frame";
import { SceneExporter } from "@/services/renderer/scene-exporter";
import { type BuildAudio, BuildExporter, BuildFallback } from "@/export/build/exporter";
import { KEY_VERSION } from "@/export/build/key";
import { planBuild } from "@/export/build/plan";
import { buildScene } from "@/services/renderer/scene-builder";
import { unavailableVisualMediaForExport } from "@/services/renderer/visual-media";
import { pictureRangeDependencies, type PictureRange } from "@/services/renderer/picture-range";
import { offlineExportError } from "@/relink/offline";
import { originalFallbackCandidates, usedOriginalFallbackNames } from "@/media/export-original-warning";
import { t } from "@/i18n";
import { toast } from "sonner";
import { waitForNeuralExportQuality } from "@/neural/pending";
import { cloudPause } from "@/content/client/pause";
import { waitForLibraryFiles } from "@/library/export-wait";
import { requireFonts } from "@/fonts/bundled";
import { getElementFontFamilies } from "@/timeline/element-utils";
import { createTimelineAudioBuffer, isAudioAbortError, timelineExpectsExportAudio } from "@/media/audio";
import { formatTimecode } from "opencut-wasm";
import { downloadBlob } from "@/utils/browser";
import { calculateTotalDuration, type SceneTracks, type TimelineElement } from "@/timeline";

type SnapshotResult =
	| { success: true; blob: Blob; filename: string }
	| { success: false; error: string };

export class RendererManager {
	private renderTree: RootNode | null = null;
	private _isDegraded = false;
	private listeners = new Set<() => void>();

	constructor(private editor: EditorCore) {}

	get isDegraded(): boolean {
		return this._isDegraded;
	}

	setDegraded(degraded: boolean): void {
		if (this._isDegraded === degraded) return;
		this._isDegraded = degraded;
		this.notify();
	}

	setRenderTree({ renderTree }: { renderTree: RootNode | null }): void {
		this.renderTree = renderTree;
		this.notify();
	}

	getRenderTree(): RootNode | null {
		return this.renderTree;
	}

	async saveSnapshot(): Promise<{ success: boolean; error?: string }> {
		const snapshot = await this.createSnapshot();
		if (!snapshot.success) {
			return snapshot;
		}

		downloadBlob({ blob: snapshot.blob, filename: snapshot.filename });
		return { success: true };
	}

	async copySnapshot(): Promise<{ success: boolean; error?: string }> {
		if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
			return {
				success: false,
				error: "Clipboard image copy is not supported in this browser",
			};
		}

		const snapshot = await this.createSnapshot();
		if (!snapshot.success) {
			return snapshot;
		}

		try {
			await navigator.clipboard.write([
				new ClipboardItem({
					[snapshot.blob.type || "image/png"]: snapshot.blob,
				}),
			]);
			return { success: true };
		} catch (error) {
			console.error("Copy snapshot failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : "Unknown error",
			};
		}
	}

	private async createSnapshot(): Promise<SnapshotResult> {
		try {
			const renderTree = this.getRenderTree();
			const activeProject = this.editor.project.getActive();

			if (!renderTree || !activeProject) {
				return { success: false, error: "No project or scene to capture" };
			}

			const duration = this.editor.timeline.getTotalDuration();
			if (duration === 0) {
				return { success: false, error: "Project is empty" };
			}

			const { fps } = activeProject.settings;
			const renderTime = Math.min(
				this.editor.playback.getCurrentTime(),
				this.editor.timeline.getLastFrameTime(),
			);

			const { blob } = await renderStillFrame(this.editor, undefined, renderTime, { includeMotionGraphics: true });

			const timecode = formatTimecode({ time: renderTime, rate: fps })!.replace(/:/g, "-");
			const safeName =
				activeProject.metadata.name.replace(/[<>:"/\\|?*]/g, "-").trim() ||
				"snapshot";
			const filename = `${safeName}-${timecode}.png`;

			return { success: true, blob, filename };
		} catch (error) {
			console.error("Snapshot capture failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : "Unknown error",
			};
		}
	}

	async exportProject({
		options,
		base,
		picture,
		snapshot,
		onProgress,
		onCancel,
	}: {
		options: ExportOptions;
		base: SceneTracks;
		/** Uncut authored graph for a marked picture render; the mix still uses base. */
		picture?: { tracks: SceneTracks; range: PictureRange };
		snapshot: CompositionSnapshot;
		/** `etaSeconds`: the time left by the measured speed (null: nothing measured yet); absent: not known this way. */
		onProgress?: ({ progress, etaSeconds }: { progress: number; etaSeconds?: number | null }) => void;
		onCancel?: () => boolean;
	}): Promise<ExportResult> {
		const { format, quality, fps, includeAudio } = options;
		const { settings } = snapshot;

		try {
			const stopped: ExportResult = { success: false, cancelled: true };
			if (onCancel?.()) return stopped;
			const alpha = options.alphaToFile;
			if (options.alphaCodec && !alpha) return { success: false, error: "The transparent export encoder is unavailable." };
			// The project manager has already cut the requested range on its captured timeline.
			const sceneTracks = playbackTracks(this.editor, base, snapshot);
			const tracks = options.elements
				? onlyElements(sceneTracks, options.elements)
				: options.mainTrackOnly
					? { main: sceneTracks.main, overlay: [], audio: [] }
					: sceneTracks;
			// Text is drawn with its real fonts: a font that comes from the internet is fetched first, and the export stops
			// with a readable error rather than draw its stand-in.
			const pictureTracks = picture ? playbackTracks(this.editor, picture.tracks, snapshot) : tracks;
			const fontTracks = picture ? pictureRangeDependencies(pictureTracks, picture.range) : tracks;
			await requireFonts(getElementFontFamilies({ tracks: fontTracks }));
			// Effects → AI: accurate Remove Background copies still being made are finished first.
			if (!(await waitForNeuralExportQuality(() => !!onCancel?.()))) {
				return stopped;
			}
			// Library sounds still in the cloud come down first (offline: it waits and says so; never a missing sound).
			if (!(await waitForLibraryFiles(tracks, () => !!onCancel?.()))) {
				return stopped;
			}
			// An editing copy (a smooth H.264 for the preview) gives way to the user's own file: the export renders the
			// original picture and sound, not another generation of compression (or 10 → 8 bits).
			if (onCancel?.()) return stopped;
			const sourceProjectId = this.editor.project.getActiveOrNull()?.metadata.id;
			const sourceSession = this.editor.media.getSessionToken();
			const previewAssets = this.editor.media.getAssets();
			const previewFiles = new Map(previewAssets.map(asset => [asset.id, asset.file]));
			const fallbackCandidates = originalFallbackCandidates(previewAssets, id => this.editor.media.getEditingOriginal(id), sourceProjectId);
			const mediaAssets = await this.editor.media.withExportOriginals(previewAssets);
			if (onCancel?.()) return stopped;
			const expectedAudio = !!includeAudio && (await timelineExpectsExportAudio({ tracks, mediaAssets }));
			if (onCancel?.()) return stopped;

			const duration = picture
				? picture.range.end - picture.range.start
				: options.mainTrackOnly
				? sceneTracks.main.elements.reduce(
						(end, element) => Math.max(end, element.startTime + element.duration),
						0,
					)
				: options.range
					? options.range.end - options.range.start
					: calculateTotalDuration({ tracks: base });
			if (duration === 0) {
				return { success: false, error: "Project is empty" };
			}
			const missingVisual = unavailableVisualMediaForExport({ tracks: pictureTracks, mediaAssets, duration, pictureRange: picture?.range });
			if (missingVisual.length) return { success: false, error: offlineExportError(missingVisual) };
			const fromCopy = usedOriginalFallbackNames({ candidates: fallbackCandidates, previewFiles, mediaAssets,
				visualTracks: fontTracks, audioTracks: tracks, includeAudio: expectedAudio, duration, authoredPicture: !!picture });
			if (fromCopy.length && !onCancel?.() && this.editor.project.getActiveOrNull()?.metadata.id === sourceProjectId &&
				this.editor.media.getSessionToken() === sourceSession) {
				const names = fromCopy.slice(0, 3).join(", ") + (fromCopy.length > 3 ? ` +${fromCopy.length - 3}` : "");
				toast.warning(t("Original unavailable: {names}. Export uses editing copies.", { names }), {
					id: "export-from-copy", duration: 12_000,
					description: t("Relink a readable original for full export quality."),
				});
			}

			const exportFps = fps ?? settings.fps;
			// H.264 takes even sizes only (a project saved with an odd custom size failed at Export).
			const set = settings.canvasSize;
			const canvasSize = { width: Math.max(2, set.width - (set.width % 2)), height: Math.max(2, set.height - (set.height % 2)) };

			// Export as a build (export/build): the film's stretches, each with a key of everything that can change its
			// pixels, and what the app's work folder already holds of them. Null: this export is made the old way.
			let plan: Awaited<ReturnType<typeof planBuild>> = null;
			// Segment fingerprints currently use a zero-origin sliced scene. An authored
			// picture graph has a different time origin and dependencies: don't reuse those
			// cached packets until that cache has an explicit source-range identity.
			if (!alpha && !picture) {
				const planAbort = new AbortController();
				const planWatch = onCancel
					? setInterval(() => {
							if (onCancel()) planAbort.abort();
						}, 100)
					: undefined;
				try {
					plan = await planBuild({ options: { ...options, includeAudio: expectedAudio }, tracks, mediaAssets, duration, canvasSize, background: settings.background, fps: exportFps, signal: planAbort.signal }).catch(() => null);
				} finally {
					clearInterval(planWatch);
				}
			}

			// (held in an object: it is set from inside mixSound and let go of by the build exporter)
			if (onCancel?.()) return stopped;
			const mix: { buffer: AudioBuffer | null } = { buffer: null };
			/** Mixes the soundtrack; false when the export was cancelled meanwhile. */
			const mixSound = async (): Promise<boolean> => {
				if (onCancel?.()) return false;
				// The soundtrack of a long timeline takes a while to decode and mix: the bar keeps moving (5 → 14 %)
				// and Cancel works during it too (the unfinished mix is aborted and its contexts/decoders disposed).
				// (no time left is said while the sound is mixed: its speed is not measured)
				onProgress?.({ progress: 0.05, etaSeconds: null });
				const mixAbort = new AbortController();
				const mixing = createTimelineAudioBuffer({
					tracks,
					mediaAssets,
					duration,
					normalize: options.normalizeLoudness ?? false,
					targetLufs: options.targetLufs,
					signal: mixAbort.signal,
				});
				void mixing.catch(() => {});
				let cancelledWhileMixing = false;
				const started = performance.now();
				let watch: ReturnType<typeof setInterval> | undefined;
				const cancelled = new Promise<null>((resolve) => {
					watch = setInterval(() => {
						if (onCancel?.()) {
							cancelledWhileMixing = true;
							mixAbort.abort();
							resolve(null);
							return;
						}
						if (mixAbort.signal.aborted) return;
						const seconds = (performance.now() - started) / 1000;
						onProgress?.({ progress: 0.05 + 0.09 * (1 - Math.exp(-seconds / 20)), etaSeconds: null });
					}, 200);
				});
				try {
					const result = await Promise.race([mixing, cancelled]);
					if (cancelledWhileMixing || mixAbort.signal.aborted || onCancel?.()) {
						cancelledWhileMixing = true;
						mixAbort.abort();
						mix.buffer = null;
						await mixing.catch(() => null);
						return false;
					}
					mix.buffer = result;
				} catch (error) {
					if (cancelledWhileMixing || mixAbort.signal.aborted || isAudioAbortError(error) || onCancel?.()) {
						mix.buffer = null;
						return false;
					}
					throw error;
				} finally {
					clearInterval(watch);
				}
				return !cancelledWhileMixing;
			};
			// The mix an earlier export of the same sound encoded is used as it is: nothing is mixed or encoded again.
			let keptSound: BuildAudio | null = null;
			// The header probe is authoritative for older clips missing hasAudio.
			// Do not mix/carry a phantom silent track that the final verifier rejects.
			if (expectedAudio) {
				if (plan?.audioKey && plan.kept.has(plan.audioKey)) {
					const cacheReadAbort = new AbortController();
					const cacheReadWatch = onCancel ? setInterval(() => { if (onCancel()) cacheReadAbort.abort(); }, 100) : undefined;
					const entry = await (async () => {
						try {
							if (onCancel?.()) cacheReadAbort.abort();
							return await plan.cache.get(plan.audioKey!, cacheReadAbort.signal);
						} finally { clearInterval(cacheReadWatch); }
					})();
					if (onCancel?.()) return stopped;
					if (entry?.head.v === KEY_VERSION && entry.head.kind === "audio" && entry.head.key === plan.audioKey && entry.packets.length > 0) {
						keptSound = { key: plan.audioKey, head: entry.head, packets: entry.packets };
					}
				}
				if (!keptSound && !(await mixSound())) return stopped;
			}

			const scene = buildScene({
				tracks: pictureTracks,
				mediaAssets,
				duration,
				canvasSize,
				background: alpha ? { type: "color", color: "transparent" } : settings.background,
			});

			/** Runs one exporter to its end, with the bar, the time left and Cancel. */
			const run = async (exporter: SceneExporter | BuildExporter): Promise<ExportResult> => {
				if (onCancel?.()) return stopped;
				let last = 0;
				exporter.on("progress", (progress: number) => {
					last = expectedAudio ? 0.15 + progress * 0.85 : progress;
					onProgress?.({ progress: last });
				});
				exporter.on("eta", (seconds: number | null) => onProgress?.({ progress: last, etaSeconds: seconds }));
				let cancelled = false;
				const cancelInterval = setInterval(() => {
					if (onCancel?.()) {
						cancelled = true;
						exporter.cancel();
					}
				}, 100);
				try {
					const made = await exporter.export({ rootNode: scene });
					if (cancelled || onCancel?.()) return stopped;
					if (!made) return { success: false, error: "Export failed to produce buffer" };
					return made instanceof ArrayBuffer ? { success: true, buffer: made, expectedAudio } : { success: true, bytes: made.bytes, expectedAudio };
				} catch (error) {
					if (cancelled || onCancel?.()) return stopped;
					throw error;
				} finally {
					clearInterval(cancelInterval);
				}
			};

			if (plan && (format === "mp4" || format === "mov")) {
				const sound: BuildAudio | null = keptSound ?? (mix.buffer && plan.audioKey ? { key: plan.audioKey, buffer: mix.buffer } : null);
				// (the mix is the exporter's from here: it lets go of it once it is encoded — an hour of it is 1.4 GB; made the
				// old way after all, the sound is mixed again)
				const hadSound = !!mix.buffer;
				if (sound && "buffer" in sound) mix.buffer = null;
				const exporter = new BuildExporter({
					width: canvasSize.width,
					height: canvasSize.height,
					outputSize: options.size,
					cover: options.cover,
					master: options.master,
					bitrate: options.bitrate,
					toFile: options.toFile,
					hardwareEncoding: options.hardwareEncoding,
					fps: exportFps,
					format,
					quality,
					audio: sound,
					segments: plan.segments,
					cache: plan.cache,
					kept: plan.kept,
				});
				try {
					const result = await run(exporter);
					(globalThis as { __exportBuild?: unknown }).__exportBuild = { ...exporter.report, at: Date.now() };
					return result;
				} catch (error) {
					// Anything this way of exporting can't do is done the old way, from the start of the file.
					if (!(error instanceof BuildFallback)) throw error;
					console.warn(`[export] rendered the old way: ${error.message}`);
					(globalThis as { __exportBuild?: unknown }).__exportBuild = { fallback: error.message, at: Date.now() };
					await options.toFile?.reset?.();
					if (expectedAudio && (keptSound || hadSound) && !mix.buffer && !(await mixSound())) return stopped;
				}
			}

			const exporter = new SceneExporter({
				sourceTimeOffset: picture?.range.start,
				width: canvasSize.width,
				height: canvasSize.height,
				outputSize: options.size,
				cover: options.cover,
				master: options.master,
				bitrate: options.bitrate,
				toFile: options.toFile,
				alpha,
				hardwareEncoding: options.hardwareEncoding,
				fps: exportFps,
				format,
				quality,
				shouldIncludeAudio: expectedAudio,
				audioBuffer: mix.buffer || undefined,
			});
			mix.buffer = null;
			return await run(exporter);
		} catch (error) {
			console.error("Export failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : typeof error === "string" && error ? error : "Unknown export error",
			};
		} finally {
			// Background downloads of the content cloud may go on again.
			cloudPause("export", false);
		}
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}

/** Export selected clips: the scene with only these elements; `plain` drops effects, masks and animations (CapCut's
 * «Include all changes» off keeps position, size and speed). */
function onlyElements(tracks: SceneTracks, { ids, plain }: { ids: string[]; plain?: boolean }): SceneTracks {
	const keep = new Set(ids);
	const pick = <T extends { elements: readonly TimelineElement[] }>(track: T): T => ({
		...track,
		elements: track.elements
			.filter((element) => keep.has(element.id))
			.map((element) => (plain ? ({ ...element, effects: [], masks: [], animations: undefined } as TimelineElement) : element)),
	});
	return { ...tracks, main: pick(tracks.main), overlay: tracks.overlay.map(pick), audio: tracks.audio.map(pick) } as SceneTracks;
}

import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { TProjectSettings } from "@/project/types";
import { releaseImageSource } from "@/services/renderer/nodes/image-node";
import { buildScene } from "@/services/renderer/scene-builder";
import { buildElementFromMedia } from "@/timeline/element-utils";
import type { ImageElement } from "@/timeline/types";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { hasCompositionsOrLayers, playbackTracks, projectFps } from "./compositions";
import { coveredFrames } from "./layer-groups";
import { exportGroups, useLayerProxies, withLayerTrack, withProxies } from "./layer-proxies";
import type { MontageInput } from "./types";

/** Use the live canvas tree unless this still needs a Remotion layer raster. Temporary images never enter Media. */
export async function motionSnapshotTree(editor: EditorCore, settings: TProjectSettings, time: number) {
	const base = editor.timeline.getPreviewTracks() ?? editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!base || !hasCompositionsOrLayers(base)) return null;

	const scenes = editor.scenes.getScenes();
	const { canvasSize, background } = settings;
	const { width, height } = canvasSize;
	const fps = projectFps(settings.fps);
	const frame = Math.max(0, Math.floor(time * fps / TICKS_PER_SECOND + 1e-6));
	const duration = editor.timeline.getTotalDuration();
	const active = exportGroups(base, { settings, scenes }).filter((group) => group.items.some((item) => {
		const start = Math.round(item.from * fps);
		return frame >= start && frame < start + Math.max(1, Math.round(item.dur * fps));
	}));
	if (!active.length) return null;

	let tracks = playbackTracks(editor, base);
	const present = new Set(tracks.overlay.map((track) => track.id));
	const absent = active.filter(({ key }) => !present.has(`ai-proxy-track~${key}`));
	if (!absent.length) return null;

	const media = [...editor.media.getAssets()];
	const ids = new Set(media.map((asset) => asset.id));
	const ready = useLayerProxies.getState().ready;
	const cached = absent.filter(({ key }) => ids.has(ready[key]?.assetId));
	tracks = withProxies(tracks, cached);
	const pixels = absent.filter(({ key }) => !ids.has(ready[key]?.assetId));
	const urls: string[] = [];
	const release = () => {
		for (const url of urls) {
			releaseImageSource(url);
			URL.revokeObjectURL(url);
		}
	};
	try {
		for (const group of pixels) {
			const end = Math.max(...group.items.map((item) => item.from + item.dur));
			const input: MontageInput = {
				items: group.items, words: [], origin: window.location.origin, width, height, fps,
				durationInFrames: Math.max(frame + 1, Math.ceil(end * fps) + 1),
			};
			const response = await fetch("/api/montage/layer-still", {
				method: "POST",
				headers: { "X-Studio": "1", "Content-Type": "application/json" },
				body: JSON.stringify({ input, frame }),
			});
			if (!response.ok) {
				const body = await response.json().catch(() => null) as { error?: string } | null;
				throw new Error(body?.error || "Couldn't render the motion graphics frame.");
			}
			const file = new File([await response.blob()], "Motion graphics.png", { type: "image/png" });
			const url = URL.createObjectURL(file);
			urls.push(url);
			const id = `motion-still~${group.key}`;
			const asset: MediaAsset = { id, name: file.name, type: "image", file, url, width, height };
			media.push(asset);
			// Match the export proxy's span so an adjustment-layer transition above it sees the same layer extent.
			const [first, last] = coveredFrames(input);
			const element = {
				...buildElementFromMedia({
					mediaId: id, mediaType: "image", name: asset.name,
					startTime: mediaTimeFromSeconds({ seconds: Math.min(frame, first) / fps }),
					duration: mediaTimeFromSeconds({ seconds: (Math.max(frame, last) - Math.min(frame, first) + 1) / fps }),
				}),
				id,
			} as ImageElement;
			tracks = withLayerTrack(tracks, group.zTrack, {
				id: `motion-still-track~${group.key}`, name: asset.name, type: "video", hidden: false, muted: true, elements: [element],
			});
		}
		return { tree: buildScene({ tracks, mediaAssets: media, duration, canvasSize, background, isPreview: true }), release };
	} catch (error) {
		release();
		throw error;
	}
}

// Browser-edition Picture Quality (AI Upscale / Enhance) and Remove Background powered directly by WaveSpeed BYOK.
import type { ParamValues } from "@/params";
import { openSettings } from "@/settings/settings-store";
import { qualityFactor } from "@/neural/catalog";
import { createProvider } from "@/web/lipsync/provider";

export interface WaveSpeedNeuralResult {
	blob: Blob;
	mime: string;
	ext: string;
}

const provider = createProvider();

export async function runBrowserWaveSpeedNeural({
	file,
	family,
	values,
	isVideo,
	signal,
	onProgress,
}: {
	file: File;
	family: "quality" | "background";
	values: ParamValues;
	isVideo: boolean;
	signal?: AbortSignal;
	onProgress?: (stage: string, progress: number) => void;
}): Promise<WaveSpeedNeuralResult> {
	if (!provider.hasKey()) {
		openSettings("ai");
		throw new Error("Connect your WaveSpeed API key in Settings → Services.");
	}
	onProgress?.("Uploading to WaveSpeed…", 0.12);
	const uploadedUrl = await provider.upload(file, file.name || (isVideo ? "clip.mp4" : "photo.png"), signal);

	let endpoint: string;
	let input: Record<string, unknown>;
	if (family === "quality") {
		const factor = qualityFactor(values);
		if (isVideo) {
			endpoint = "wavespeed-ai/video-upscaler";
			input = {
				video: uploadedUrl,
				target_resolution: factor >= 4 ? "4k" : factor >= 2 ? "2k" : "1080p",
			};
		} else {
			endpoint = "wavespeed-ai/image-upscaler";
			input = {
				image: uploadedUrl,
				target_resolution: factor >= 4 ? "4k" : "2k",
				output_format: "png",
			};
		}
	} else {
		if (isVideo) {
			endpoint = "bria/video-background-remover";
			input = { video: uploadedUrl };
		} else {
			endpoint = "wavespeed-ai/image-background-remover";
			input = { image: uploadedUrl };
		}
	}

	onProgress?.("Processing on WaveSpeed…", 0.25);
	const req = await provider.submit(endpoint, input, signal, { output: isVideo ? "video" : "image" });
	const deadline = Date.now() + (isVideo ? 600_000 : 120_000);
	let attempt = 0;

	while (Date.now() < deadline) {
		if (signal?.aborted) {
			void provider.cancel(req);
			throw new DOMException("Cancelled", "AbortError");
		}
		const st = await provider.status(req, signal);
		if (st.state === "done") {
			onProgress?.("Downloading result…", 0.88);
			const ans = await provider.answer<{ urls?: string[]; video?: { url?: string }; image?: { url?: string } }>(req, signal);
			const outUrl = (isVideo ? ans.video?.url : ans.image?.url) ?? ans.urls?.[0];
			if (!outUrl) throw new Error("WaveSpeed finished without returning a result file.");
			const blob = await provider.download(outUrl, signal, isVideo ? "video" : "image");
			const mime = blob.type || (isVideo ? "video/mp4" : "image/png");
			const ext = isVideo ? (mime.includes("webm") ? "webm" : "mp4") : "png";
			return { blob, mime, ext };
		}
		if (st.state === "failed") {
			throw new Error(st.error || "WaveSpeed processing failed.");
		}
		if (st.state === "stopped") {
			throw new DOMException("Cancelled", "AbortError");
		}
		const pct = typeof st.state === "string" && st.state === "working" && typeof st.progress === "number"
			? Math.min(0.84, 0.25 + (st.progress > 1 ? st.progress / 100 : st.progress) * 0.6)
			: Math.min(0.82, 0.25 + attempt * 0.03);
		onProgress?.(st.state === "queued" ? "Queued on WaveSpeed…" : "Processing on WaveSpeed…", pct);
		attempt++;
		const delay = attempt < 5 ? 1500 : attempt < 15 ? 2500 : 4000;
		await new Promise<void>((resolve, reject) => {
			const stop = () => {
				clearTimeout(timer);
				reject(new DOMException("Cancelled", "AbortError"));
			};
			const timer = setTimeout(() => {
				signal?.removeEventListener("abort", stop);
				resolve();
			}, delay);
			signal?.addEventListener("abort", stop, { once: true });
		});
	}

	void provider.cancel(req);
	throw new Error("WaveSpeed processing timed out. Try again.");
}

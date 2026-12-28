// Browser-edition Picture Quality (AI Upscale / Enhance) and Remove Background powered directly by WaveSpeed BYOK.
import { approveSpend } from "@/cloud/spend";
import { useLang } from "@/i18n";
import type { ParamValues } from "@/params";
import { openSettings } from "@/settings/settings-store";
import { qualityFactor } from "@/neural/catalog";
import { predictionDelay, withPredictionLifetime } from "@/web/lipsync/prediction-lifetime";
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
	signal?.throwIfAborted();
	const ru = useLang.getState().code === "ru";
	const operation = family === "quality" ? (ru ? "Улучшение качества" : "Picture quality") : (ru ? "Удаление фона" : "Remove background");
	const description = ru
		? "Файл будет загружен в WaveSpeed для платной обработки по вашему API-ключу. Точная цена заранее неизвестна."
		: "This file will be uploaded to WaveSpeed and processed using your API key. The exact charge is not known in advance.";
	const approval = await approveSpend(`WaveSpeed · ${operation}`, null, file.name, "wavespeed", { description }, signal);
	signal?.throwIfAborted();
	if (!approval) throw new Error(ru ? "Оплата не разрешена. Файл не отправлен." : "Spending declined. The file was not uploaded.");
	return withPredictionLifetime(signal, isVideo ? 600_000 : 120_000, () => new Error("WaveSpeed processing timed out."), async (signal, track) => {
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
		track(() => provider.cancel(req));
		let attempt = 0;

		for (;;) {
			signal.throwIfAborted();
			const st = await provider.status(req, signal);
			if (st.state === "done") {
				track(null);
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
				track(null);
				throw new Error(st.error || "WaveSpeed processing failed.");
			}
			if (st.state === "stopped") {
				track(null);
				throw new DOMException("Cancelled", "AbortError");
			}
			const pct = typeof st.state === "string" && st.state === "working" && typeof st.progress === "number"
				? Math.min(0.84, 0.25 + (st.progress > 1 ? st.progress / 100 : st.progress) * 0.6)
				: Math.min(0.82, 0.25 + attempt * 0.03);
			onProgress?.(st.state === "queued" ? "Queued on WaveSpeed…" : "Processing on WaveSpeed…", pct);
			attempt++;
			await predictionDelay(attempt < 5 ? 1500 : attempt < 15 ? 2500 : 4000, signal);
		}
	});
}

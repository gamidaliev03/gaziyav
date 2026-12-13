import { TransferError } from "./format";

// Only local URLs. Do not hand a file to the editor on the strength of a MIME type or container signature.
export async function checkMedia(file: File, signal: AbortSignal): Promise<void> {
	signal.throwIfAborted();
	const image = file.type.startsWith("image/") ? new Image() : null;
	const video = image ? null : document.createElement("video");
	const element = image ?? video!;
	const url = URL.createObjectURL(file);
	let timer: number | undefined;
	let stop: () => void;
	try {
		await new Promise<void>((resolve, reject) => {
			const fail = () => reject(new TransferError("decode"));
			stop = () => reject(signal.reason);
			signal.addEventListener("abort", stop, { once: true });
			timer = window.setTimeout(fail, 15000);
			element.onerror = fail;
			if (image) image.onload = () => image.naturalWidth && image.naturalHeight ? resolve() : fail();
			if (video) {
				video.preload = "auto";
				video.muted = true;
				video.playsInline = true;
				video.onloadeddata = () => video.videoWidth && video.videoHeight && Number.isFinite(video.duration) && video.duration > 0 ? resolve() : fail();
			}
			element.src = url;
		});
	} finally {
		clearTimeout(timer);
		signal.removeEventListener("abort", stop!);
		element.onerror = element.onload = null;
		if (video) video.onloadeddata = null;
		element.removeAttribute("src");
		video?.load();
		URL.revokeObjectURL(url);
	}
}
